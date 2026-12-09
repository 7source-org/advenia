import { createHmac, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { locales, type Locale } from "@/i18n/config";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { createMetaTemplate, editMetaTemplate, findMetaTemplate, metaSenderNumber } from "@/lib/integrations/meta/client";
import { metaTemplateChanges, metaWebhookSchema, type MetaTemplateChange } from "@/lib/integrations/meta/schemas";
import { consumeRateLimit } from "@/lib/rate-limit";
import { META_SETTINGS_ID, initialMetaSettings, metaSettingsSelect, readMetaSettings, type MetaSettingsRow } from "./meta-settings";
import {
    META_LANGUAGES,
    META_TEMPLATES,
    metaPublicOrigin,
    metaTemplateComponents,
    metaTemplateName,
    metaTemplateNames,
    metaVariants,
    type MetaTemplateName,
} from "./meta-templates";
import type { MetaTemplateVariant, UpdateMetaSettings } from "./schemas";

type Tx = Prisma.TransactionClient;

/** WhatsApp settings are managed by a person: never through an API key. */
export function requireSession(actor: Actor) {
    if (actor.via !== "session") {
        throw ApiError.forbidden("WhatsApp settings require a signed-in session", "SESSION_REQUIRED");
    }
}

const webhookUrl = () => `${env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "")}/api/v1/webhooks/meta`;

function publicMetaSettings({ accessToken, appSecret, verifyToken, ...settings }: MetaSettingsRow) {
    return {
        ...settings,
        hasAccessToken: !!accessToken,
        hasAppSecret: !!appSecret,
        hasVerifyToken: !!verifyToken,
        webhookUrl: webhookUrl(),
    };
}

export async function getMetaSettings(actor: Actor) {
    authorize(actor, "instance:manage-whatsapp");
    requireSession(actor);
    return publicMetaSettings(await readMetaSettings());
}

const credentialFields = ["businessAccountId", "phoneNumberId", "accessToken", "appSecret", "verifyToken"] as const;

export async function updateMetaSettings(actor: Actor, input: UpdateMetaSettings, expected?: Date) {
    authorize(actor, "instance:manage-whatsapp");
    requireSession(actor);
    const current = await readMetaSettings();
    if (expected && expected.getTime() !== current.updatedAt.getTime()) throw ApiError.preconditionFailed();
    const next = { ...current };
    for (const field of credentialFields) if (input[field] !== undefined) next[field] = input[field];
    next.enabled = input.enabled ?? current.enabled;
    const changed = credentialFields.filter((field) => next[field] !== current[field]);
    if (next.enabled && credentialFields.some((field) => !next[field])) {
        throw ApiError.badRequest("Provide every Meta Cloud API credential before enabling it", "META_SETTINGS_INCOMPLETE");
    }
    const senderChanged = changed.some((field) => field === "phoneNumberId" || field === "accessToken");
    if (senderChanged) next.displayPhoneNumber = null;
    if (next.enabled && (senderChanged || !current.enabled)) {
        await consumeRateLimit("meta-settings", { points: 20, duration: 60 });
        next.displayPhoneNumber = await metaSenderNumber({ accessToken: next.accessToken!, phoneNumberId: next.phoneNumberId! });
    }

    return db.$transaction(async (tx) => {
        // The singleton may be unset on an existing installation. Create it atomically with the first write.
        await tx.metaSettings.createMany({ data: { id: META_SETTINGS_ID, ...initialMetaSettings }, skipDuplicates: true });
        const { updatedAt: _, ...data } = next;
        const rows = await tx.metaSettings.updateManyAndReturn({
            // Checked against the version read before the provider call, so the verified credentials are the ones saved
            where: { id: META_SETTINGS_ID, updatedAt: current.updatedAt },
            data: { ...data, updatedAt: nextUpdatedAt(current.updatedAt) },
            select: metaSettingsSelect,
        });
        if (!rows[0]) throw ApiError.preconditionFailed();
        await audit(
            {
                action: "instance.whatsapp-meta-settings-updated",
                userId: actor.userId,
                entity: "instance",
                metadata: { enabled: next.enabled, changed },
            },
            tx,
        );
        return publicMetaSettings(rows[0]);
    });
}

// ── Templates ───────────────────────────────────────────────────────────────

const variantSelect = {
    businessAccountId: true,
    metaName: true,
    metaLanguage: true,
    origin: true,
    metaTemplateId: true,
    status: true,
    category: true,
    providerReason: true,
    statusEventAt: true,
    categoryEventAt: true,
    submittedAt: true,
} satisfies Prisma.MetaTemplateSelect;
type VariantRow = Prisma.MetaTemplateGetPayload<{ select: typeof variantSelect }>;

/** Meta's template statuses, from its API and its status events; anything else leaves the recorded status. */
const metaStatuses: Record<string, Exclude<MetaTemplateVariant["status"], "notSubmitted">> = {
    APPROVED: "approved",
    REINSTATED: "approved",
    PENDING: "pending",
    IN_APPEAL: "pending",
    REJECTED: "rejected",
    PAUSED: "paused",
    LIMIT_EXCEEDED: "paused",
    DISABLED: "disabled",
    PENDING_DELETION: "disabled",
    DELETED: "disabled",
    ARCHIVED: "disabled",
};

function variantView(
    name: MetaTemplateName,
    locale: Locale,
    row: VariantRow | null,
    { origin, account, canSubmit }: { origin: string | null; account: string | null; canSubmit: boolean },
): MetaTemplateVariant {
    const { link } = META_TEMPLATES[name];
    // A submission to another business account was never reviewed by the current one
    if (row && row.businessAccountId !== account) row = null;
    const originChanged = !!row && link && row.origin !== origin;
    const reason: MetaTemplateVariant["reason"] = !row
        ? "notSubmitted"
        : originChanged
          ? "originChanged"
          : row.status !== "approved"
            ? (row.status as Exclude<MetaTemplateVariant["status"], "notSubmitted" | "approved">)
            : row.category !== "UTILITY"
              ? "marketing"
              : null;
    const resubmittable = reason === "notSubmitted" || reason === "originChanged" || reason === "rejected" || reason === "marketing";
    return {
        name,
        locale,
        metaLanguage: META_LANGUAGES[locale],
        link,
        status: (row?.status as MetaTemplateVariant["status"]) ?? "notSubmitted",
        category: row?.category ?? null,
        sendable: reason === null,
        reason,
        providerReason: row?.providerReason ?? null,
        submittable: canSubmit && resubmittable && (!link || !!origin),
        submittedAt: row?.submittedAt.toISOString() ?? null,
    };
}

const canSubmitWith = <T extends Pick<MetaSettingsRow, "businessAccountId" | "accessToken">>(
    settings: T,
): settings is T & { businessAccountId: string; accessToken: string } => !!settings.businessAccountId && !!settings.accessToken;

export async function listMetaTemplates(actor: Actor) {
    authorize(actor, "instance:manage-whatsapp");
    requireSession(actor);
    const [rows, settings] = await Promise.all([
        db.metaTemplate.findMany({ select: { ...variantSelect, name: true, locale: true } }),
        readMetaSettings(),
    ]);
    const origin = metaPublicOrigin();
    const byVariant = new Map(rows.map((row) => [`${row.name}:${row.locale}`, row]));
    return {
        origin,
        canSubmit: canSubmitWith(settings),
        variants: metaVariants.map(({ name, locale }) =>
            variantView(name, locale, byVariant.get(`${name}:${locale}`) ?? null, {
                origin,
                account: settings.businessAccountId,
                canSubmit: canSubmitWith(settings),
            }),
        ),
    };
}

/**
 * Whether new sends may use this variant now: approved, classified Utility and, with a link, approved for the current
 * public origin. Otherwise the reason the WhatsApp send is skipped.
 */
export async function metaTemplateAvailability(name: MetaTemplateName, locale: Locale, client: Tx = db) {
    const [row, { businessAccountId }] = await Promise.all([
        client.metaTemplate.findUnique({ where: { name_locale: { name, locale } }, select: variantSelect }),
        readMetaSettings(client),
    ]);
    const view = variantView(name, locale, row, { origin: metaPublicOrigin(), account: businessAccountId, canSubmit: false });
    return view.sendable && row
        ? { sendable: true as const, metaName: row.metaName, metaLanguage: row.metaLanguage, origin: row.origin }
        : { sendable: false as const, reason: view.reason! };
}

/** Serializes submissions and status events of one variant. */
const lockVariant = (tx: Tx, name: string, locale: string) =>
    tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`meta-template:${name}:${locale}`}))`;

export async function submitMetaTemplate(actor: Actor, { name, locale }: { name: MetaTemplateName; locale: Locale }) {
    authorize(actor, "instance:manage-whatsapp");
    requireSession(actor);
    const settings = await readMetaSettings();
    if (!canSubmitWith(settings)) {
        throw ApiError.conflict("Save the Meta business account and access token before submitting templates", "META_SETTINGS_INCOMPLETE");
    }
    const { link } = META_TEMPLATES[name];
    const origin = link ? metaPublicOrigin() : null;
    if (link && !origin) {
        throw ApiError.conflict("Template links need the Instance's public HTTPS address", "META_ORIGIN_NOT_HTTPS");
    }
    await consumeRateLimit("meta-templates", { points: 30, duration: 60 });
    const account = { accessToken: settings.accessToken, businessAccountId: settings.businessAccountId };

    return db.$transaction(
        async (tx) => {
            await lockVariant(tx, name, locale);
            const row = await tx.metaTemplate.findUnique({ where: { name_locale: { name, locale } }, select: variantSelect });
            if (
                !variantView(name, locale, row, { origin: metaPublicOrigin(), account: account.businessAccountId, canSubmit: true })
                    .submittable
            ) {
                throw ApiError.conflict("This template variant is already submitted", "META_TEMPLATE_NOT_SUBMITTABLE");
            }
            const metaName = metaTemplateName(name, origin);
            const metaLanguage = META_LANGUAGES[locale];
            const components = await metaTemplateComponents(name, locale, origin);
            // An earlier submission whose answer was lost is adopted instead of submitted twice.
            const remote = await findMetaTemplate(account, metaName, metaLanguage);
            let submitted: { id: string; status: string; category: string };
            if (!remote) {
                submitted = await createMetaTemplate(account, { name: metaName, language: metaLanguage, components });
            } else if (remote.status === "REJECTED" || (remote.status === "APPROVED" && remote.category !== "UTILITY")) {
                await editMetaTemplate(account, remote.id, components);
                submitted = { id: remote.id, status: "PENDING", category: "UTILITY" };
            } else {
                submitted = remote;
            }
            const now = new Date();
            // An edited or adopted template keeps its id, so Meta may still redeliver events from before this
            // submission: only later ones apply. The floor allows a minute of clock difference with Meta.
            const sameTemplate = row?.metaTemplateId === submitted.id;
            const floor = (applied: Date | null | undefined) =>
                new Date(Math.max(now.getTime() - 60_000, sameTemplate && applied ? applied.getTime() + 1 : 0));
            const data = {
                businessAccountId: account.businessAccountId,
                metaName,
                metaLanguage,
                origin,
                metaTemplateId: submitted.id,
                status: metaStatuses[submitted.status] ?? "pending",
                category: submitted.category,
                providerReason: null,
                statusEventAt: floor(row?.statusEventAt),
                categoryEventAt: floor(row?.categoryEventAt),
                submittedAt: now,
            };
            const saved = await tx.metaTemplate.upsert({
                where: { name_locale: { name, locale } },
                create: { name, locale, ...data },
                update: data,
                select: variantSelect,
            });
            await audit(
                {
                    action: "instance.whatsapp-template-submitted",
                    userId: actor.userId,
                    entity: "instance",
                    metadata: { template: name, locale, status: saved.status },
                },
                tx,
            );
            return variantView(name, locale, saved, {
                origin: metaPublicOrigin(),
                account: account.businessAccountId,
                canSubmit: canSubmitWith(settings),
            });
        },
        // The provider calls run inside the variant's lock: a concurrent submission waits instead of submitting twice.
        { timeout: 30_000, maxWait: 30_000 },
    );
}

// ── Webhook ─────────────────────────────────────────────────────────────────

const localeOfLanguage = new Map(locales.map((locale) => [META_LANGUAGES[locale], locale]));

/** The shipped variant a Meta template name and language stand for, if any. */
function shippedVariant(metaName: string, metaLanguage: string) {
    const locale = localeOfLanguage.get(metaLanguage);
    const name = metaTemplateNames.find((candidate) =>
        META_TEMPLATES[candidate].link
            ? new RegExp(`^advenia_${candidate}_[0-9a-f]{10}$`).test(metaName)
            : metaName === `advenia_${candidate}`,
    );
    return locale && name ? { name, locale } : null;
}

function signatureMatches(rawBody: string, signature: string | null, secret: string) {
    const provided = signature?.match(/^sha256=([0-9a-f]{64})$/i)?.[1];
    if (!provided) return false;
    const expected = createHmac("sha256", secret).update(rawBody).digest();
    return timingSafeEqual(Buffer.from(provided, "hex"), expected);
}

/** The subscription handshake Meta performs when the webhook is configured. Returns the challenge to echo. */
export async function verifyMetaWebhook(mode: string | null, token: string | null, challenge: string | null) {
    const { verifyToken } = await readMetaSettings();
    const expected = Buffer.from(verifyToken ?? "");
    const given = Buffer.from(token ?? "");
    const matches = !!verifyToken && expected.length === given.length && timingSafeEqual(expected, given);
    if (mode !== "subscribe" || !matches || !challenge) throw ApiError.forbidden("Invalid webhook verification", "META_WEBHOOK_REJECTED");
    return challenge;
}

async function applyTemplateChange(businessAccountId: string, change: MetaTemplateChange, eventAt: Date) {
    const value = change.value;
    const variant = shippedVariant(value.message_template_name, value.message_template_language);
    if (!variant) return;
    await db.$transaction(async (tx) => {
        await lockVariant(tx, variant.name, variant.locale);
        const row = await tx.metaTemplate.findFirst({
            where: {
                ...variant,
                businessAccountId,
                metaTemplateId: value.message_template_id,
                metaName: value.message_template_name,
                metaLanguage: value.message_template_language,
            },
            select: { id: true, statusEventAt: true, categoryEventAt: true },
        });
        if (!row) return;
        if (change.field === "message_template_status_update") {
            const status = metaStatuses[change.value.event];
            // Meta redelivers and may reorder: an event older than the one applied cannot replace it
            if (!status || (row.statusEventAt && eventAt < row.statusEventAt)) return;
            const reason = change.value.reason && change.value.reason !== "NONE" ? change.value.reason : null;
            await tx.metaTemplate.update({
                where: { id: row.id },
                data: { status, providerReason: status === "approved" || status === "pending" ? null : reason, statusEventAt: eventAt },
            });
        } else {
            const category = change.value.new_category;
            if (!category || (row.categoryEventAt && eventAt < row.categoryEventAt)) return;
            await tx.metaTemplate.update({ where: { id: row.id }, data: { category, categoryEventAt: eventAt } });
        }
    });
}

/**
 * Applies an authenticated Meta delivery: template approval, pause and category changes of this Instance's business
 * account. Signed with the app secret over the raw body; events of other accounts or unknown templates are ignored.
 */
export async function reconcileMetaWebhook(rawBody: string, signature: string | null, now = new Date()) {
    const { appSecret, businessAccountId } = await readMetaSettings();
    if (!appSecret || !signatureMatches(rawBody, signature, appSecret)) throw ApiError.unauthorized();
    let body: unknown;
    try {
        body = JSON.parse(rawBody);
    } catch {
        throw ApiError.badRequest("Invalid JSON body");
    }
    const delivery = metaWebhookSchema.parse(body);
    for (const entry of delivery.entry) {
        if (!businessAccountId || entry.id !== businessAccountId) continue;
        const eventAt = entry.time ? new Date(entry.time * 1000) : now;
        for (const change of metaTemplateChanges(entry.changes)) await applyTemplateChange(businessAccountId, change, eventAt);
    }
}

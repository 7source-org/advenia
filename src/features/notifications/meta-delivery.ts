// Notifications through the Instance's shared Meta Cloud API sender: one approved Utility template per Notification,
// whose button opens the details on this Instance. Correlated by a signed reference to the attempt that Meta echoes in
// every status, and by the message id once known; neither keeps the recipient.
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { createFormatter } from "next-intl";
import { effectiveIdentity } from "@/features/persons/service";
import { metaTemplateAvailability } from "@/features/whatsapp/meta-availability";
import { openMetaIncident } from "@/features/whatsapp/incidents";
import { META_SETTINGS_ID, metaAvailable, readMetaSettings } from "@/features/whatsapp/meta-settings";
import { META_TEMPLATES, type MetaTemplateName } from "@/features/whatsapp/meta-templates";
import { isLocale, type Locale } from "@/i18n/config";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { sendMetaTemplate } from "@/lib/integrations/meta/client";
import type { MetaMessageStatus } from "@/lib/integrations/meta/schemas";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { signedIds } from "@/lib/security/signed-id";
import { lockNotificationRecipient } from "./assignment-state";
import {
    MAX_DELIVERY_ATTEMPTS,
    type NotificationContent,
    type NotificationKind,
    isReminderKind,
    notificationContentSchema,
    notificationKindSchema,
} from "./schemas";
import { whatsAppActionSuffixOf, whatsAppDetailsToken } from "./whatsapp-action-token";
import {
    type ProviderStatus,
    confirmationDeadline,
    failPending,
    recordProviderStatus,
    replaces,
    retryDelaySeconds,
} from "./whatsapp-attempt";
import { whatsAppRecipients } from "./whatsapp-recipient";

type Tx = Prisma.TransactionClient;

const attemptTokens = signedIds("advenia:meta-attempt:v1");
const digest = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
/** Identifies the shared sender: a status reported for another account or number never applies to an attempt. */
const senderScope = (businessAccountId: string, phoneNumberId: string) => digest("meta", businessAccountId, phoneNumberId);
const messageKeyOf = (scope: string, messageId: string) => digest(scope, messageId);

/** Why a Meta send was skipped for its template: the Delivery log's reason. */
export const META_TEMPLATE_REASONS = {
    notSubmitted: "templateUnavailable",
    pending: "templateUnavailable",
    rejected: "templateUnavailable",
    disabled: "templateUnavailable",
    paused: "templatePaused",
    marketing: "templateMarketing",
    originChanged: "templateOriginChanged",
} as const;

/** The shipped template that carries a Notification kind; null: none does (the send is skipped). */
export function metaTemplateOf(kind: NotificationKind, content: Pick<NotificationContent, "assignments">): MetaTemplateName | null {
    if (kind === "consentRequest") return "consent_request";
    if (kind === "consentConfirmation") return "consent_recorded";
    if (kind === "privacyNotice" || !content.assignments.length) return null;
    return isReminderKind(kind) ? "reminder" : "assignments";
}

const attemptSelect = {
    id: true,
    scope: true,
    messageKey: true,
    number: true,
    delivery: {
        select: {
            id: true,
            notificationId: true,
            confirmationUntil: true,
            notification: { select: { personId: true, churchId: true } },
        },
    },
} satisfies Prisma.MetaDeliveryAttemptSelect;
type Attempt = Prisma.MetaDeliveryAttemptGetPayload<{ select: typeof attemptSelect }>;

const deliverySelect = {
    id: true,
    status: true,
    attempts: true,
    recipient: true,
    metaAttempts: { select: { id: true, scope: true, status: true }, orderBy: { number: "desc" }, take: 1 },
    notification: { select: { personId: true, churchId: true, kind: true, locale: true, content: true } },
} satisfies Prisma.NotificationDeliverySelect;
type Delivery = Prisma.NotificationDeliveryGetPayload<{ select: typeof deliverySelect }>;

function matchesPendingJob(delivery: Delivery | null, retryOf: string | undefined): delivery is Delivery {
    if (!delivery || delivery.status !== "pending") return false;
    if (!retryOf) return delivery.attempts === 0;
    const attempt = delivery.metaAttempts[0];
    return attempt?.id === retryOf && attempt.status === "rejected";
}

/** Whether a retry continues a Meta attempt: an attempt stays with the provider it was made through. */
export async function isMetaAttempt(attemptId: string) {
    return !!(await db.metaDeliveryAttempt.findUnique({ where: { id: attemptId }, select: { id: true } }));
}

type Destination = {
    phone: string;
    sender: { accessToken: string; phoneNumberId: string };
    scope: string;
    template: { metaName: string; metaLanguage: string; name: MetaTemplateName };
    locale: Locale;
    confirmationUntil: Date;
};

/** Where the delivery goes now and with which approved template, or why it cannot. */
async function destination(tx: Tx, delivery: Delivery, now: Date): Promise<Destination | string> {
    const { personId, churchId, kind, content, locale: stored } = delivery.notification;
    const confirmationUntil = confirmationDeadline(delivery.notification, now);
    if (confirmationUntil <= now) return "expired";
    if (!personId) return "ineligible";
    const identity = await effectiveIdentity(personId, tx);
    const parsedKind = notificationKindSchema.parse(kind);
    if (!identity || (isReminderKind(parsedKind) && !identity.receiveReminders)) return "ineligible";
    const consentMessage = parsedKind === "consentRequest" ? "open" : parsedKind === "consentConfirmation" ? "confirmation" : undefined;
    const church = await tx.church.findFirst({
        where: { id: churchId, ...notDeleted, active: true, whatsappProvider: "meta" },
        select: { id: true },
    });
    const settings = await readMetaSettings(tx);
    // An open incident makes the shared sender unavailable until working credentials are saved
    if (!church || !metaAvailable(settings) || !settings.accessToken || !settings.phoneNumberId || !settings.businessAccountId)
        return "ineligible";
    const phone = (await whatsAppRecipients(tx, churchId, [identity], { consentMessage }))
        .get(personId)
        ?.find(({ recipient }) => recipient === delivery.recipient)?.phone;
    if (!phone) return "ineligible";
    const name = metaTemplateOf(parsedKind, notificationContentSchema.parse(content));
    if (!name) return "templateMissing";
    const locale = isLocale(stored) ? stored : env.APP_DEFAULT_LOCALE;
    const available = await metaTemplateAvailability(name, locale, tx);
    if (!available.sendable) return META_TEMPLATE_REASONS[available.reason];
    return {
        phone,
        sender: { accessToken: settings.accessToken, phoneNumberId: settings.phoneNumberId },
        scope: senderScope(settings.businessAccountId, settings.phoneNumberId),
        template: { metaName: available.metaName, metaLanguage: available.metaLanguage, name },
        locale,
        confirmationUntil,
    };
}

/** "Saturday, November 4": the day of the earliest Assignment stated, in the Service's time zone. */
function firstDay(locale: Locale, assignments: NotificationContent["assignments"]) {
    const [first] = [...assignments].sort((a, b) => (a.startsAt ?? a.localDate ?? "").localeCompare(b.startsAt ?? b.localDate ?? ""));
    if (!first) return "";
    const when = first.startsAt ? new Date(first.startsAt) : new Date(`${first.localDate}T12:00:00Z`);
    const timeZone = first.startsAt ? first.timeZone : "UTC";
    return createFormatter({ locale, timeZone }).dateTime(when, { weekday: "long", day: "numeric", month: "long" });
}

/** The template's named parameters and button suffix for this delivery; null: the button has nothing to open. */
function messageOf(delivery: Delivery, target: Destination, url: string | undefined) {
    const content = notificationContentSchema.parse(delivery.notification.content);
    const values: Record<string, string> = {
        church: content.church.name,
        count: String(content.assignments.length),
        date: firstDay(target.locale, content.assignments),
    };
    const { params, link } = META_TEMPLATES[target.template.name];
    const named = Object.fromEntries(params.map((param) => [param, values[param]!]));
    if (!link) return { params: named };
    const buttonSuffix =
        target.template.name === "consent_request" ? url && whatsAppActionSuffixOf(url) : whatsAppDetailsToken(delivery.id);
    return buttonSuffix ? { params: named, buttonSuffix } : null;
}

/** Claims before sending, so a crashed worker or duplicate job cannot replay an uncertain submission. */
export async function deliverMetaNotification(deliveryId: string, retryOf: string | undefined, url: string | undefined) {
    const delivery = await db.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
    if (!matchesPendingJob(delivery, retryOf) || !delivery.notification.personId) return "skipped";
    const { churchId, personId } = delivery.notification;
    const target = await destination(db, delivery, new Date());
    if (typeof target === "string") return failPending(deliveryId, target, delivery.attempts);
    if (retryOf && delivery.metaAttempts[0]?.scope !== target.scope) return failPending(deliveryId, "providerChanged", delivery.attempts);
    const message = messageOf(delivery, target, url);
    if (!message) return failPending(deliveryId, "templateMissing", delivery.attempts);
    const claimed = await db.$transaction(async (tx) => {
        // Lock in the same order as settings and Removal; a preference edit or number change then wins before or after the claim.
        await tx.$executeRaw`SELECT 1 FROM "metaSettings" WHERE id = ${META_SETTINGS_ID} FOR SHARE`;
        await tx.$executeRaw`SELECT 1 FROM "church" WHERE id = ${churchId} FOR SHARE`;
        await lockNotificationRecipient(tx, churchId, personId);
        const now = new Date();
        const latest = await tx.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
        if (!matchesPendingJob(latest, retryOf) || latest.attempts !== delivery.attempts || latest.notification.personId !== personId)
            return null;
        await tx.$executeRaw`SELECT 1 FROM "person" WHERE id = ${personId} FOR SHARE`;
        const current = await destination(tx, latest, now);
        if (
            typeof current === "string" ||
            current.scope !== target.scope ||
            current.sender.accessToken !== target.sender.accessToken ||
            current.template.metaName !== target.template.metaName ||
            current.phone !== target.phone
        ) {
            const error = typeof current === "string" ? current : "ineligible";
            await tx.notificationDelivery.update({ where: { id: deliveryId }, data: { status: "failed", error } });
            return null;
        }
        await tx.notificationDelivery.update({
            where: { id: deliveryId },
            data: {
                status: "unknown",
                confirmationUntil: current.confirmationUntil,
                address: current.phone,
                attempts: { increment: 1 },
                error: null,
            },
        });
        const { id } = await tx.metaDeliveryAttempt.create({
            data: { deliveryId, scope: current.scope, number: latest.attempts + 1, status: "unknown" },
            select: { id: true },
        });
        return { ...current, attemptId: id };
    });
    if (!claimed) return "skipped";
    const { attemptId, scope } = claimed;
    const result = await sendMetaTemplate(claimed.sender, {
        to: claimed.phone,
        name: claimed.template.metaName,
        language: claimed.template.metaLanguage,
        ...message,
        callbackData: attemptTokens.tokenOf(attemptId),
    });
    if (result.status === "accepted") {
        await applyStatus(scope, messageKeyOf(scope, result.messageId), attemptId, "accepted", new Date());
        return "accepted";
    }
    if (result.status === "rejected") {
        // Refused credentials or account concern every Church on the shared sender: the Instance administrators act
        if (result.credentials) await openMetaIncident();
        return rejectAttempt(attemptId, result.transient);
    }
    return "unknown";
}

/** Records definite non-acceptance and schedules any retry, through the same provider, in the same transaction. */
async function rejectAttempt(attemptId: string, transient: boolean) {
    return db.$transaction(async (tx) => {
        const attempt = await tx.metaDeliveryAttempt.findUnique({ where: { id: attemptId }, select: attemptSelect });
        if (!attempt) return "skipped" as const;
        const { id, notification, confirmationUntil } = attempt.delivery;
        if (notification.personId) await lockNotificationRecipient(tx, notification.churchId, notification.personId);
        const { count } = await tx.metaDeliveryAttempt.updateMany({
            where: { id: attemptId, status: "unknown", messageKey: null },
            data: { status: "rejected" },
        });
        if (!count) return "skipped" as const;
        const recipient = await tx.notification.findUnique({ where: { id: attempt.delivery.notificationId }, select: { personId: true } });
        const startAfter = retryDelaySeconds(attempt.number);
        const retry =
            transient &&
            !!recipient?.personId &&
            attempt.number < MAX_DELIVERY_ATTEMPTS &&
            !!confirmationUntil &&
            Date.now() + startAfter * 1000 < confirmationUntil.getTime();
        const changed = await tx.notificationDelivery.updateMany({
            where: { id, attempts: attempt.number, status: "unknown" },
            data: { status: retry ? "pending" : "failed", error: retry ? "retryScheduled" : "rejected" },
        });
        if (retry && changed.count) {
            await enqueue(
                "notification.deliver",
                { deliveryId: id, whatsAppRetryOf: attemptId },
                { ...transactionJobOptions(tx), startAfter },
            );
            return "pending" as const;
        }
        return changed.count ? ("failed" as const) : ("skipped" as const);
    });
}

const lockMessage = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`meta-message:${key}`}))`;

/**
 * Binds the message to its attempt (by the message id, or the echoed attempt reference when the response was lost or
 * is still on its way) and transitions only that attempt. Duplicates and late statuses converge.
 */
async function applyStatus(scope: string, messageKey: string, attemptId: string | null, status: ProviderStatus, now: Date) {
    await db.$transaction(async (tx) => {
        await lockMessage(tx, messageKey);
        let attempt: Attempt | null = await tx.metaDeliveryAttempt.findUnique({ where: { messageKey }, select: attemptSelect });
        if (!attempt && attemptId) {
            const referenced = await tx.metaDeliveryAttempt.findUnique({ where: { id: attemptId }, select: attemptSelect });
            if (!referenced || referenced.scope !== scope || referenced.messageKey) return;
            const { count } = await tx.metaDeliveryAttempt.updateMany({ where: { id: attemptId, messageKey: null }, data: { messageKey } });
            if (!count) return;
            attempt = referenced;
        }
        if (!attempt || (attemptId && attempt.id !== attemptId)) return;
        const { churchId, personId } = attempt.delivery.notification;
        if (personId) await lockNotificationRecipient(tx, churchId, personId);
        const { count } = await tx.metaDeliveryAttempt.updateMany({
            where: { id: attempt.id, status: { in: replaces[status] } },
            data: { status },
        });
        if (count) await recordProviderStatus(tx, attempt, status, now);
    });
}

/** Meta's message statuses: `sent` left Meta's servers (acceptance only), delivery or reading confirms it. */
const statusOf: Record<string, ProviderStatus> = { sent: "accepted", delivered: "sent", read: "sent", failed: "failed" };

/** Applies an authenticated status of a message sent from the business account's number (`reconcileMetaWebhook`). */
export async function reconcileMetaStatus(businessAccountId: string, event: MetaMessageStatus, now = new Date()) {
    const status = statusOf[event.status];
    if (!status) return;
    const scope = senderScope(businessAccountId, event.phoneNumberId);
    const attemptId = event.biz_opaque_callback_data ? attemptTokens.idOf(event.biz_opaque_callback_data) : null;
    await applyStatus(scope, messageKeyOf(scope, event.id), attemptId, status, now);
}

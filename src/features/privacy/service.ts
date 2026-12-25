import { assistantForPrivacy, closeAssistant, eraseRemovedAssistant } from "@/features/assistant/lifecycle";
import { personPrivacyHistories } from "@/features/audit/service";
import { enqueue, enqueueMany, transactionJobOptions } from "@/lib/jobs";
import type { JobPayloads } from "@/lib/jobs/definitions";
import { can } from "@/lib/auth/permissions";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Actor } from "@/lib/auth";
import { env } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";
import type { EmailJob } from "@/lib/email";
import {
    type PrivacyNotificationInput,
    discardPendingNotifications,
    eraseRemovedFromNotifications,
    personNotificationsAcrossChurches,
    myChurchUrl,
    recordPrivacyNotifications,
    releaseHeldNotifications,
} from "@/features/notifications/service";
import { isWhatsAppNumber, whatsAppRecipients } from "@/features/notifications/whatsapp-recipient";
import { lockNotificationRecipient } from "@/features/notifications/assignment-state";
import { announceEndedLeaderships, endLinkLeaderships, servingPositionsForPrivacy } from "@/features/ministries/service";
import { churchUnavailabilitiesForPrivacy } from "@/features/unavailability/service";
import { freeFutureAssignmentsForLinks, personAssignmentsAcrossChurches } from "@/features/schedules/links";
import { handleSwapsForRemovedLinks, voidSwapsForUnavailableLinks } from "@/features/swaps/void";
import { personSwapsAcrossChurches, type PrivacySwapViewer } from "@/features/swaps/export";
import { consentOf, consentSelect, consentRequestExpiresAt, consentRequestExpired } from "./consent-state";
import { Prisma } from "@prisma/client";
import { type ChurchContext, churchContextOfAsker } from "@/features/churches/service";
import type { EffectiveIdentity, PersonRemoved } from "@/features/persons/schemas";
import {
    getPerson,
    personAcrossChurchesForPrivacy,
    effectiveIdentities,
    personsForWebhook,
    effectiveIdentity,
    deactivatedBy,
    personForWebhook,
    assertAnotherAdministrator,
    effectiveNames,
    lockChurch,
    lockLoginForDeletion,
    personNotFound,
} from "@/features/persons/service";
import { contactFromColumns, contactSelect } from "./contact";
import { type Locale, isLocale, locales, matchLocale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, type PaginationQuery, toPrismaPage } from "@/lib/api/pagination";
import { audit, auditMany } from "@/lib/audit";
import { authorize, authorizeInSession } from "@/lib/auth/authorize";
import { db, notDeleted } from "@/lib/db";
import { getLogger } from "@/lib/logger";
import { deleteFile } from "@/lib/storage";
import { emitEvent, emitEvents } from "@/lib/webhooks";
import { noticeTextLength, sanitizeNoticeHtml } from "./notice-html";
import { clearedRetentionWarning, RETENTION_WARNING_MS, removalDateOf } from "./retention-date";
import { readyTextFor } from "./ready-texts";
import {
    churchDataBlockSchema,
    retentionWarningReceiptSchema,
    type RetentionWarningReceipt,
    type ChurchDataBlock,
    type Consent,
    type ConsentPage,
    type ConsentAnswer,
    type ConsentManagement,
    type ConsentRecipients,
    type ConsentRequestScope,
    type ChooseWhatsAppDestinations,
    type WhatsAppDestinations,
    type AuthorizeWhatsApp,
    type RecordWhatsAppAuthorization,
    type WhatsAppAuthorization,
    type PersonWhatsAppAuthorization,
    type MyChurch,
    type MyChurchDetails,
    type DataProtectionContact,
    type ListNoticeVersionsQuery,
    NOTICE_TEXT_MAX_LENGTH,
    NOTICE_SUMMARY_MAX_LENGTH,
    type NoticeTexts,
    type PrivacyNotice,
    type PrivacyNoticeDraft,
    type PrivacyNoticeVersion,
    type PublishNoticeInput,
    type RetentionPreview,
    type RemovalReason,
    type RemovePersonInput,
    type SaveNoticeDraftInput,
    noticeTextsSchema,
} from "./schemas";

// The privacy feature: what a Church does with the personal data it keeps. Removal: one operation that erases a Link
// for good, whoever triggers it (a Church administrator, leaving, retention, a login or a Church deleted). The Privacy
// notice: its draft, its immutable published versions and the public current one.

type Tx = Prisma.TransactionClient;

/** A Link removed: what `afterRemoval` tells and cleans once its transaction commits. */
export type Removal = PersonRemoved & {
    /** The photo file of a Person without a login that went with the Link */
    photoKey: string | null;
};

/**
 * "Remove a Link", for each Link given, in the caller's transaction (which holds the Churches' locks): erases the Link
 * and everything on it (serving and leader marks, the Unavailabilities that Church recorded, the Church administrator
 * role, church office, notes, the Guest mark, the pending Invitation and its token) and that Church's webhook deliveries naming the Person. A Person without a
 * login goes too (their photo file once the transaction commits, by `afterRemoval`); a login's Person keeps their other
 * Links. The marks that fall emit no events of their own. Each is audited as `link.remove` with its reason and no
 * personal data: the entries where the person acted or was the target stay, resolving to "Removed person".
 * `actorUserId` null: no one (retention). Set-based, so a Church's every Link costs a few statements. Not found when
 * one of the Links doesn't exist.
 */
export async function removeLinks(
    tx: Tx,
    targets: readonly PersonRemoved[],
    reason: RemovalReason,
    actorUserId: string | null,
): Promise<Removal[]> {
    if (targets.length === 0) return [];
    const pairs = targets.map(({ personId, churchId }) => ({ personId, churchId }));
    const links = await tx.link.findMany({
        where: { OR: pairs },
        select: { id: true, personId: true, churchId: true, person: { select: { userId: true, photoKey: true } } },
    });
    if (links.length !== pairs.length) throw personNotFound();
    const linkIds = links.map(({ id }) => id);
    await handleSwapsForRemovedLinks(tx, links, { userId: actorUserId, notify: reason !== "churchDeletion" });
    // Every Assignment each Link held, removed ones too (adr-0004: allow-deleted): the Notifications that name them
    const held = await tx.assignment.findMany({ where: { linkId: { in: linkIds } }, select: { id: true, linkId: true } });
    await eraseRemovedFromNotifications(
        tx,
        links.map(({ id, personId, churchId }) => ({
            personId,
            churchId,
            assignmentIds: held.filter(({ linkId }) => linkId === id).map(({ id: assignmentId }) => assignmentId),
        })),
    );

    await freeFutureAssignmentsForLinks(tx, linkIds, "linkRemoved", actorUserId);
    await tx.ministryPerson.deleteMany({ where: { linkId: { in: linkIds } } });
    await tx.ministryLeader.deleteMany({ where: { linkId: { in: linkIds } } });
    await tx.unavailability.deleteMany({ where: { linkId: { in: linkIds } } });
    await tx.invitation.deleteMany({ where: { OR: pairs } });
    await tx.whatsAppAuthorization.deleteMany({ where: { linkId: { in: linkIds } } });
    await eraseRemovedAssistant(tx, linkIds);
    await tx.webhookDelivery.deleteMany({ where: { OR: pairs.map(({ personId, churchId }) => ({ personId, endpoint: { churchId } })) } });
    await tx.link.deleteMany({ where: { id: { in: linkIds } } });
    // A Person without a login is the Church's alone: it goes with its only Link
    const withoutLogin = [...new Set(links.flatMap(({ personId, person }) => (person.userId === null ? [personId] : [])))];
    const stillLinked = new Set(
        withoutLogin.length
            ? (await tx.link.findMany({ where: { personId: { in: withoutLogin } }, select: { personId: true } })).map(
                  ({ personId }) => personId,
              )
            : [],
    );
    const ownedByChurch = new Set(withoutLogin.filter((personId) => !stillLinked.has(personId)));
    if (ownedByChurch.size) await tx.person.deleteMany({ where: { id: { in: [...ownedByChurch] }, userId: null } });

    await auditMany(
        links.map(({ personId, churchId }) => ({
            action: "link.remove",
            userId: actorUserId,
            entity: "person",
            entityId: personId,
            churchId,
            metadata: { reason },
        })),
        tx,
    );
    return links.map(({ personId, churchId, person }) => ({
        personId,
        churchId,
        photoKey: ownedByChurch.has(personId) ? person.photoKey : null,
    }));
}

/**
 * Deleting a login, in its transaction: every Link of its Person removed (reason `accountDeletion`), then the Person
 * with their own Unavailabilities.
 * Refused while the person is the last active administrator of a Church (`409 LAST_CHURCH_ADMINISTRATOR`, naming the
 * Churches). The login itself, its avatar and the rest of the account are the caller's to delete; `afterRemoval` tells
 * each Church once the transaction commits.
 */
export async function removeLoginPerson(tx: Tx, userId: string): Promise<Removal[]> {
    const login = await lockLoginForDeletion(userId, tx);
    if (!login) return [];
    const { personId, churchIds } = login;
    const removals = await removeLinks(
        tx,
        churchIds.map((churchId) => ({ personId, churchId })),
        "accountDeletion",
        userId,
    );
    await tx.person.delete({ where: { id: personId }, select: { id: true } });
    return removals;
}

/**
 * Deleting a Church (logical, ADR 0004), in its transaction: every Link in it removed (reason `churchDeletion`). The
 * Church row, its Ministries and its audit log stay. A deleted Church delivers no events: call `afterRemoval` with
 * `announce: false`.
 */
export async function removeChurchLinks(tx: Tx, churchId: string, actorUserId: string): Promise<Removal[]> {
    const links = await tx.link.findMany({ where: { churchId }, select: { personId: true } });
    return removeLinks(
        tx,
        links.map(({ personId }) => ({ personId, churchId })),
        "churchDeletion",
        actorUserId,
    );
}

/**
 * After the removals committed: `person.removed` in each Church (unless `announce` is false: a deleted Church delivers
 * nothing anyway), telling its integrations to erase what they hold, and the photo files deleted. A storage failure
 * is only logged: the file is orphaned, never served, and the maintenance cleanup collects it.
 */
export async function afterRemoval(removals: readonly Removal[], { announce = true }: { announce?: boolean } = {}) {
    for (const { personId, churchId, photoKey } of removals) {
        if (announce) await emitEvent({ churchId, type: "person.removed", data: { personId, churchId }, personId });
        if (photoKey) {
            await deleteFile(photoKey).catch(async (error: unknown) =>
                (await getLogger()).warn({ err: error, key: photoKey }, "failed to delete a removed Person's photo file"),
            );
        }
    }
}

/**
 * A Church administrator removes a Person's data from the Church, active or not, without deactivating them first:
 * "remove a Link" with the reason `administrator`, confirmed by the Person's name typed (`400 CONFIRMATION_MISMATCH`).
 * Removing another administrator drops the role with the Link; the last active one is never removed
 * (`409 LAST_CHURCH_ADMINISTRATOR`). Only from a signed-in session (`403 SESSION_REQUIRED`): a leaked API key must
 * not erase people. Ministry leaders never remove, nor does the Instance administrator until named the Church's
 * administrator.
 */
export async function removePerson(context: ChurchContext, personId: string, input: RemovePersonInput): Promise<void> {
    authorize(context, "church:manage-people");
    const { actor, church } = context;
    if (actor.via !== "session") {
        throw ApiError.forbidden("Removing a Person's data requires a signed-in session", "SESSION_REQUIRED");
    }

    const removals = await db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        const link = await tx.link.findUnique({
            where: { personId_churchId: { personId, churchId: church.id } },
            select: { id: true, active: true, churchAdministrator: true },
        });
        // Read under the Church's lock, in this transaction: the name confirmed is the one removed
        if (!link) throw personNotFound();
        const name = (await effectiveNames([personId], tx)).get(personId) ?? "";
        if (input.confirmation.trim() !== name.trim()) {
            throw ApiError.badRequest("The name typed isn't the Person's: nothing was removed", "CONFIRMATION_MISMATCH");
        }
        if (link.active && link.churchAdministrator) await assertAnotherAdministrator(tx, link.id, church.id);
        return removeLinks(tx, [{ personId, churchId: church.id }], "administrator", actor.userId);
    });
    await afterRemoval(removals);
}

// ── Privacy notice ───────────────────────────────────────────────────────────

const draftSelect = {
    texts: true,
    readyTextId: true,
    readyTextVersion: true,
    retentionMonths: true,
    updatedAt: true,
} satisfies Prisma.PrivacyNoticeDraftSelect;

type DraftRow = Prisma.PrivacyNoticeDraftGetPayload<{ select: typeof draftSelect }>;

/** The stored texts, only the shipped languages with a text (a JSON column: never trusted blindly). */
const textsOf = (value: Prisma.JsonValue): NoticeTexts => {
    const parsed = noticeTextsSchema.safeParse(value);
    if (!parsed.success) return {};
    return Object.fromEntries(Object.entries(parsed.data).filter(([, html]) => html)) as NoticeTexts;
};

const nextVersionOf = async (churchId: string, tx: Tx | typeof db = db) =>
    ((await tx.privacyNoticeVersion.aggregate({ where: { churchId }, _max: { number: true } }))._max.number ?? 0) + 1;

const toDraft = async (row: DraftRow, church: ChurchContext["church"], nextVersion: number): Promise<PrivacyNoticeDraft> => {
    const current = await noticeChurchOf(church.id);
    const ready = readyTextFor(current, current.retentionMonths);
    const published = await db.privacyNoticeVersion.findFirst({
        where: { churchId: church.id },
        orderBy: { number: "desc" },
        select: { retentionMonths: true, fromReadyText: true },
    });
    return {
        retentionMismatch:
            published?.fromReadyText && published.retentionMonths !== current.retentionMonths
                ? { publishedMonths: published.retentionMonths, currentMonths: current.retentionMonths }
                : null,
        texts: textsOf(row.texts),
        defaultLanguage: current.defaultLanguage,
        readyText:
            row.readyTextId !== null && row.readyTextVersion !== null ? { id: row.readyTextId, version: row.readyTextVersion } : null,
        newerReadyTextAvailable: row.readyTextId !== null && (row.readyTextId !== ready.id || (row.readyTextVersion ?? 0) < ready.version),
        retentionMonths: row.retentionMonths,
        nextVersion,
        updatedAt: row.updatedAt,
    };
};

/** Notice defaults always come from the current Church settings, even if the request's context predates a change. */
async function noticeChurchOf(churchId: string, tx: Tx | typeof db = db) {
    const church = await tx.church.findFirst({
        where: { id: churchId, ...notDeleted },
        select: { name: true, country: true, defaultLanguage: true, retentionMonths: true },
    });
    if (!church) throw churchNotFound();
    if (!isLocale(church.defaultLanguage)) throw new Error("Unsupported Church default language");
    return { ...church, defaultLanguage: church.defaultLanguage };
}

/**
 * The Church's draft row, created from the ready text on first read (its country and default language, its name and
 * retention period filled in). Two first reads at once create one row.
 */
async function draftRowOf(church: ChurchContext["church"]): Promise<DraftRow> {
    const existing = await db.privacyNoticeDraft.findUnique({ where: { churchId: church.id }, select: draftSelect });
    if (existing) return existing;
    const retentionMonths = (
        await db.church.findFirstOrThrow({ where: { id: church.id, ...notDeleted }, select: { retentionMonths: true } })
    ).retentionMonths;
    const readyText = readyTextFor(church, retentionMonths);
    await db.privacyNoticeDraft.createMany({
        data: [
            {
                churchId: church.id,
                texts: { [readyText.locale]: sanitizeNoticeHtml(readyText.html) },
                readyTextId: readyText.id,
                readyTextVersion: readyText.version,
                retentionMonths,
            },
        ],
        skipDuplicates: true,
    });
    return db.privacyNoticeDraft.findUniqueOrThrow({ where: { churchId: church.id }, select: draftSelect });
}

/**
 * The one editable draft of the Church's Privacy notice: on first read, the ready text for its country and default
 * language (Brazil in pt-BR: the LGPD text; else the generic one), filled with its name and retention period. Its
 * administrators and the Instance administrator read it.
 */
export async function getNoticeDraft(context: ChurchContext): Promise<PrivacyNoticeDraft> {
    authorize(context, "church:privacy-notice");
    const row = await draftRowOf(context.church);
    return toDraft(row, context.church, await nextVersionOf(context.church.id));
}

const noticeTooLong = (language: string) =>
    ApiError.badRequest(
        `The ${language} text is longer than ${NOTICE_TEXT_MAX_LENGTH} characters: shorten it before saving`,
        "NOTICE_TOO_LONG",
    );

/**
 * Saves the draft: each language sent replaces its text, sanitised against the notice's allowlist (a blank text drops
 * that translation); the others stay. At most about 20,000 characters of text per language (`400 NOTICE_TOO_LONG`).
 * The Church's administrators only (their API keys included); audited as `privacyNotice.draft-update` with the
 * languages changed. `expectedUpdatedAt` (If-Match) fails with 412 when someone saved meanwhile.
 */
export async function saveNoticeDraft(
    context: ChurchContext,
    input: SaveNoticeDraftInput,
    expectedUpdatedAt?: Date,
): Promise<PrivacyNoticeDraft> {
    authorize(context, "church:administer");
    const { church, actor } = context;
    const current = await draftRowOf(church);
    const texts = textsOf(current.texts);
    const changed: Locale[] = [];
    for (const language of locales) {
        const sent = input.texts[language];
        if (sent === undefined) continue;
        const html = sanitizeNoticeHtml(sent);
        if (noticeTextLength(html) > NOTICE_TEXT_MAX_LENGTH) throw noticeTooLong(language);
        if (html === (texts[language] ?? "")) continue;
        changed.push(language);
        if (html) texts[language] = html;
        else delete texts[language];
    }
    if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== current.updatedAt.getTime()) throw ApiError.preconditionFailed();
    if (changed.length === 0) return toDraft(current, church, await nextVersionOf(church.id));

    await db.$transaction(async (tx) => {
        const { count } = await tx.privacyNoticeDraft.updateMany({
            where: { churchId: church.id, updatedAt: current.updatedAt },
            data: { texts },
        });
        if (!count) throw ApiError.preconditionFailed();
        await audit(
            {
                action: "privacyNotice.draft-update",
                userId: actor.userId,
                entity: "church",
                entityId: church.id,
                churchId: church.id,
                metadata: { languages: changed },
            },
            tx,
        );
    });
    return getNoticeDraft(context);
}

const versionSelect = {
    number: true,
    publishedAt: true,
    publishedById: true,
    summary: true,
    texts: true,
    retentionMonths: true,
    fromReadyText: true,
} satisfies Prisma.PrivacyNoticeVersionSelect;

type VersionRow = Prisma.PrivacyNoticeVersionGetPayload<{ select: typeof versionSelect }>;

/** The versions as the contract shows them, their publishers' names read in one query. */
async function toVersions(rows: readonly VersionRow[]): Promise<PrivacyNoticeVersion[]> {
    const publisherIds = [...new Set(rows.flatMap(({ publishedById }) => (publishedById ? [publishedById] : [])))];
    const names = new Map(
        publisherIds.length
            ? (await db.user.findMany({ where: { id: { in: publisherIds } }, select: { id: true, name: true } })).map(({ id, name }) => [
                  id,
                  name,
              ])
            : [],
    );
    return rows.map(({ publishedById, texts, ...row }) => ({
        ...row,
        texts: textsOf(texts),
        publishedBy: publishedById ? { id: publishedById, name: names.get(publishedById) ?? null } : null,
    }));
}

const churchNotFound = () => ApiError.notFound("Church not found", "CHURCH_NOT_FOUND");

const toVersion = async (row: VersionRow): Promise<PrivacyNoticeVersion> => (await toVersions([row]))[0]!;

const versionNotFound = () => ApiError.notFound("The Privacy notice has no such version", "PRIVACY_NOTICE_VERSION_NOT_FOUND");

/**
 * Publishes the draft as the Church's next version: immutable, numbered 1, 2, 3… per Church, with its date, publisher
 * and the retention period it states (when the text came from the ready text). Needs a text in the Church's default
 * language (`400 NOTICE_TEXT_REQUIRED`) and, for version 1, the Data protection contact
 * (`409 DATA_PROTECTION_CONTACT_REQUIRED`). The draft stays as the published text. The Church's administrators only,
 * their API keys included; audited as `privacyNotice.publish` with the number. Nothing is ever published for them.
 */
export async function publishNotice(context: ChurchContext, input: PublishNoticeInput): Promise<PrivacyNoticeVersion> {
    authorize(context, "church:administer");
    const { church, actor } = context;
    // The draft as it stands now (created from the ready text if nobody opened it yet)
    await draftRowOf(church);

    const row = await db.$transaction(async (tx) => {
        // One publication at a time per Church: two at once get consecutive numbers
        await lockChurch(tx, church.id);
        const draft = await tx.privacyNoticeDraft.findUniqueOrThrow({ where: { churchId: church.id }, select: draftSelect });
        const current = await tx.church.findFirst({
            where: { id: church.id, ...notDeleted },
            select: { defaultLanguage: true, ...contactSelect },
        });
        if (!current) throw churchNotFound();
        const texts = textsOf(draft.texts);
        // Its default language as it stands now (a Church may change it after the context was read)
        if (!isLocale(current.defaultLanguage) || !texts[current.defaultLanguage]) {
            throw ApiError.badRequest("The notice needs a text in the Church's default language before publishing", "NOTICE_TEXT_REQUIRED");
        }
        const number = await nextVersionOf(church.id, tx);
        if (number === 1 && !contactFromColumns(current)) {
            throw ApiError.conflict(
                "Set the Church's Data protection contact before publishing its first Privacy notice",
                "DATA_PROTECTION_CONTACT_REQUIRED",
            );
        }
        const summary = input.summary?.trim();
        if (number > 1 && (!summary || summary.length > NOTICE_SUMMARY_MAX_LENGTH)) {
            throw ApiError.badRequest("Describe what changed in one to 300 characters before publishing", "CHANGE_SUMMARY_REQUIRED");
        }
        const fromReadyText = draft.readyTextId !== null;
        const created = await tx.privacyNoticeVersion.create({
            data: {
                churchId: church.id,
                number,
                publishedById: actor.userId,
                // "What changed" means nothing for the first version
                summary: number === 1 ? null : summary!,
                texts,
                fromReadyText,
                retentionMonths: fromReadyText ? draft.retentionMonths : null,
            },
            select: versionSelect,
        });
        await audit(
            {
                action: "privacyNotice.publish",
                userId: actor.userId,
                entity: "church",
                entityId: church.id,
                churchId: church.id,
                metadata: { version: number },
            },
            tx,
        );
        if (number > 1) {
            await consumeRateLimit(`privacy-notice:${church.id}`, { points: 5, duration: 3600 });
            const mailing = await tx.privacyNoticeMailing.create({ data: { churchId: church.id, number }, select: { id: true } });
            await enqueue("privacy.notice-changed", { mailingId: mailing.id }, transactionJobOptions(tx));
        }
        return created;
    });
    return toVersion(row);
}

/** Whether the Church has published its Privacy notice (version 1 or later): its privacy setup card goes away then. */
export async function noticePublished(context: ChurchContext): Promise<boolean> {
    authorize(context, "church:view");
    return (await db.privacyNoticeVersion.count({ where: { churchId: context.church.id }, take: 1 })) > 0;
}

/** Every published version, newest first: the Church's administrators and the Instance administrator. */
export async function listNoticeVersions(context: ChurchContext, query: ListNoticeVersionsQuery): Promise<Paginated<PrivacyNoticeVersion>> {
    authorize(context, "church:privacy-notice");
    const where = { churchId: context.church.id };
    const [rows, total] = await Promise.all([
        db.privacyNoticeVersion.findMany({ where, select: versionSelect, orderBy: { number: "desc" }, ...toPrismaPage(query) }),
        db.privacyNoticeVersion.count({ where }),
    ]);
    return { data: await toVersions(rows), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

/** One published version by its number (`404 PRIVACY_NOTICE_VERSION_NOT_FOUND`), for the same readers as the list. */
export async function getNoticeVersion(context: ChurchContext, number: number): Promise<PrivacyNoticeVersion> {
    authorize(context, "church:privacy-notice");
    const row = await db.privacyNoticeVersion.findUnique({
        where: { churchId_number: { churchId: context.church.id, number } },
        select: versionSelect,
    });
    if (!row) throw versionNotFound();
    return toVersion(row);
}

/** What a Church's public privacy page shows: the Church and its current notice (null: no version 1 yet). */
export type PrivacyPage = { church: PrivacyNotice["church"]; notice: PrivacyNotice | null };

/**
 * Public, no Actor: a Church's current Privacy notice in the reader's language (`language`: one the version has, else
 * the Church's default), with its Data protection contact as it stands now. A deleted Church is not found
 * (`404 CHURCH_NOT_FOUND`); before version 1, `notice` is null.
 */
export async function getPrivacyPage(where: { slug: string } | { id: string }, language?: string): Promise<PrivacyPage> {
    const row = await db.church.findFirst({
        where: { ...where, ...notDeleted },
        select: {
            id: true,
            name: true,
            slug: true,
            defaultLanguage: true,
            ...contactSelect,
            privacyNoticeVersions: {
                orderBy: { number: "desc" },
                take: 1,
                select: { number: true, publishedAt: true, summary: true, texts: true },
            },
        },
    });
    if (!row) throw churchNotFound();
    const church = { id: row.id, name: row.name, slug: row.slug };
    const [current] = row.privacyNoticeVersions;
    if (!current) return { church, notice: null };

    const texts = textsOf(current.texts);
    const languages = locales.filter((locale) => texts[locale]);
    // The reader's language, else the default; a default changed after publishing falls back to a language it has
    const shown =
        languages.find((locale) => locale === language) ??
        languages.find((locale) => locale === row.defaultLanguage) ??
        languages[0] ??
        "en";
    return {
        church,
        notice: {
            church,
            version: current.number,
            publishedAt: current.publishedAt,
            language: shown,
            languages,
            html: texts[shown] ?? "",
            summary: current.summary,
            dataProtectionContact: contactFromColumns(row),
        },
    };
}

/** Public: `getPrivacyPage` for the API, where a Church without version 1 has no notice (`404 PRIVACY_NOTICE_NOT_FOUND`). */
export async function getPrivacyNotice(churchId: string, language?: string): Promise<PrivacyNotice> {
    const { notice } = await getPrivacyPage({ id: churchId }, language);
    if (!notice) throw ApiError.notFound("The Church hasn't published its Privacy notice yet", "PRIVACY_NOTICE_NOT_FOUND");
    return notice;
}

// ── Consent ────────────────────────────────────────────────────────────────

const consentTokenPayload = z.object({ id: z.string(), nonce: z.string(), channel: z.string(), kind: z.enum(["request", "manage"]) });
type ConsentToken = z.infer<typeof consentTokenPayload>;
const invalidConsentLink = () =>
    ApiError.notFound("This consent link is no longer valid: ask the Church for a new one", "CONSENT_LINK_NOT_FOUND");
const consentKey = () => createHmac("sha256", env.BETTER_AUTH_SECRET).update("advenia:consent:v1").digest();
const signatureOf = (payload: string) => createHmac("sha256", consentKey()).update(payload).digest();
const signedConsentToken = (input: ConsentToken) => {
    const payload = Buffer.from(JSON.stringify(input)).toString("base64url");
    return `${payload}.${signatureOf(payload).toString("base64url")}`;
};
function parseConsentToken(token: string): ConsentToken {
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra || token.length > 2000) throw invalidConsentLink();
    const received = Buffer.from(signature, "base64url");
    const expected = signatureOf(payload);
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw invalidConsentLink();
    try {
        return consentTokenPayload.parse(JSON.parse(Buffer.from(payload, "base64url").toString()));
    } catch {
        throw invalidConsentLink();
    }
}
const guardianSelect = { guardianName: true, guardianPhone: true, guardianEmail: true } as const;
const consentLinkSelect = {
    ...guardianSelect,
    whatsAppToMinor: true,
    whatsAppToGuardian: true,
    id: true,
    personId: true,
    person: { select: { userId: true, email: true, phone: true } },
    churchId: true,
    active: true,
    churchAdministrator: true,
    ...consentSelect,
    consentNonce: true,
    consentManageNonce: true,
    consentRecipient: true,
    church: {
        select: {
            id: true,
            name: true,
            slug: true,
            deletedAt: true,
            active: true,
            defaultLanguage: true,
            requireConsent: true,
            whatsappProvider: true,
            ...contactSelect,
        },
    },
} satisfies Prisma.LinkSelect;
type ConsentLink = Prisma.LinkGetPayload<{ select: typeof consentLinkSelect }>;

function refuseConsentApiKey(actor: Actor | null) {
    if (actor?.via === "apiKey") throw ApiError.forbidden("Consent is the person's own act, never an API key's", "SESSION_REQUIRED");
}
async function heldConsent(token: string, tx: Tx = db) {
    const parsed = parseConsentToken(token);
    const link = await tx.link.findUnique({ where: { id: parsed.id }, select: consentLinkSelect });
    if (
        !link ||
        link.church.deletedAt ||
        !link.active ||
        parsed.kind !== "request" ||
        !["pending", "given"].includes(link.consentState) ||
        parsed.nonce !== link.consentNonce
    )
        throw invalidConsentLink();
    if (link.consentRecipient) {
        // A request sent to a number holds while that number is still the Person's
        const current = isPhoneRecipient(link.consentRecipient)
            ? link.guardianName
                ? link.guardianPhone
                : link.person.phone
            : link.guardianName
              ? link.guardianEmail
              : link.person.userId
                ? (await tx.user.findUnique({ where: { id: link.person.userId }, select: { email: true } }))?.email
                : link.person.email;
        if (current !== link.consentRecipient) throw invalidConsentLink();
    }
    if (!link.consentExpiresAt || consentRequestExpired(link.consentExpiresAt))
        throw ApiError.conflict("This consent link has expired: ask the Church for a new one", "CONSENT_LINK_EXPIRED");
    return { link, parsed };
}

/** The footer uses the current contact and the Church's public notice address. */
export function privacyEmailFooter(church: { slug: string; dataProtectionContact: DataProtectionContact | null }) {
    return { privacyUrl: `${env.NEXT_PUBLIC_APP_URL}/${church.slug}/privacy`, contact: church.dataProtectionContact };
}
type PrivacyEmailChurch = Pick<ChurchContext["church"], "name" | "slug" | "defaultLanguage" | "dataProtectionContact">;
/**
 * Who a Consent or Privacy notice Notification for a Link goes to and what it opens: a minor's go to their Guardian
 * (no in-app copy: their Consent is the Guardian's) with the token's page; a login's to "My Churches".
 */
function privacyTarget(
    churchId: string,
    identity: Pick<EffectiveIdentity, "userId" | "language">,
    minor: boolean,
    tokenUrl: () => string,
): Pick<PrivacyNotificationInput, "userId" | "language" | "recipient" | "minor" | "url"> {
    const login = identity.userId !== null && !minor;
    return {
        userId: login ? identity.userId : null,
        language: identity.language,
        recipient: minor ? "guardian" : "person",
        minor,
        url: login ? myChurchUrl(churchId) : tokenUrl(),
    };
}
/** A Consent Notification (request or confirmation) for one Link: to its recipient, with the page it opens. */
function consentNotification({
    kind,
    churchId,
    personId,
    identity,
    recipient,
    token,
    whatsAppToken,
    minor = false,
}: {
    kind: "consentRequest" | "consentConfirmation";
    churchId: string;
    personId: string;
    identity: Pick<EffectiveIdentity, "userId" | "language">;
    /** The e-mail copy's address; null: WhatsApp only */
    recipient: string | null;
    /** null only for a login's own confirmation, which links to "My Churches" instead */
    token: string | null;
    /** The WhatsApp copy's token, when the recipient may get one */
    whatsAppToken?: string | null;
    minor?: boolean;
}): PrivacyNotificationInput {
    const page = kind === "consentRequest" ? "consent" : "consent-management";
    const target = privacyTarget(churchId, identity, minor, () => `${env.NEXT_PUBLIC_APP_URL}/${page}/${token}`);
    const whatsApp =
        whatsAppToken === undefined
            ? undefined
            : privacyTarget(churchId, identity, minor, () => `${env.NEXT_PUBLIC_APP_URL}/${page}/${whatsAppToken}`).url;
    return { personId, kind, address: recipient, ...target, ...(whatsApp && { whatsAppUrl: whatsApp }) };
}

/** Where a Consent request can go: an e-mail and, when EvolutionAPI may reach the Person (or a minor's Guardian), a WhatsApp number. */
type ConsentDestination = { email: string | null; phone: string | null };
const isPhoneRecipient = (recipient: string | null) => recipient?.startsWith("+") ?? false;
/** The request's recorded recipient: the e-mail when there is one, otherwise the WhatsApp number. */
const consentRecipientOf = ({ email, phone }: ConsentDestination) => email ?? phone;
async function consentDestinations(
    tx: Tx,
    churchId: string,
    links: readonly Pick<ConsentLink, "personId" | "guardianName" | "guardianEmail">[],
    identities: ReadonlyMap<string, EffectiveIdentity>,
): Promise<Map<string, ConsentDestination>> {
    // A minor's request goes to the Guardian's number, an adult's to their own
    const phones = await whatsAppRecipients(tx, churchId, [...identities.values()], { consentMessage: "new" });
    return new Map(
        links.map(({ personId, guardianName, guardianEmail }) => [
            personId,
            {
                email: (guardianName ? guardianEmail : identities.get(personId)?.email) ?? null,
                phone: phones.get(personId)?.[0]?.phone ?? null,
            },
        ]),
    );
}
async function consentDestination(tx: Tx, link: Pick<ConsentLink, "churchId" | "personId" | "guardianName" | "guardianEmail">) {
    const identity = await effectiveIdentity(link.personId, tx);
    const identities = new Map(identity ? [[link.personId, identity]] : []);
    return { identity, ...(await consentDestinations(tx, link.churchId, [link], identities)).get(link.personId)! };
}
/** The request tokens of each copy: the channel records how the answer arrived. */
function consentRequestTokens(linkId: string, nonce: string, { email, phone }: ConsentDestination) {
    return {
        token: email ? signedConsentToken({ id: linkId, nonce, channel: "email", kind: "request" }) : null,
        whatsAppToken: phone ? signedConsentToken({ id: linkId, nonce, channel: "whatsapp", kind: "request" }) : undefined,
    };
}
/** Audited per request: the channels it went to, never the address. */
const requestChannels = ({ email, phone }: ConsentDestination) => ({ channel: email ? "email" : "whatsapp", whatsapp: phone !== null });

async function recordConsentConfirmation(link: ConsentLink, token: string | null, channel: string, tx: Tx) {
    if (!link.consentRecipient) return;
    const identity = await effectiveIdentity(link.personId, tx);
    if (!identity) return;
    const byWhatsApp = channel === "whatsapp" || isPhoneRecipient(link.consentRecipient);
    const minor = link.guardianName !== null;
    const whatsApp =
        byWhatsApp && (await whatsAppRecipients(tx, link.churchId, [identity], { consentMessage: "confirmation" })).has(link.personId);
    const email = isPhoneRecipient(link.consentRecipient) ? null : link.consentRecipient;
    if (!email && !whatsApp) return;
    await recordPrivacyNotifications(tx, link.church, [
        consentNotification({
            kind: "consentConfirmation",
            churchId: link.churchId,
            personId: link.personId,
            identity,
            recipient: email,
            token,
            whatsAppToken: whatsApp ? token : undefined,
            minor,
        }),
    ]);
}
function newConsentRequest(consentSentAt = new Date()) {
    return { consentNonce: randomBytes(24).toString("hex"), consentSentAt, consentExpiresAt: consentRequestExpiresAt(consentSentAt) };
}
/** A former minor keeps the Guardian's proof while answering a request of their own. */
const awaitingPersonAfterGuardian = (link: Pick<ConsentLink, "guardianName" | "consentState" | "consentGivenBy">) =>
    link.guardianName === null && link.consentState === "given" && link.consentGivenBy === "guardian";
async function consentTarget(tx: Tx, churchId: string, personId: string, allowGiven = false) {
    const link = await tx.link.findUnique({ where: { personId_churchId: { personId, churchId } }, select: consentLinkSelect });
    if (!link || link.church.deletedAt) throw personNotFound();
    if (!link.active) throw ApiError.conflict("Reactivate this Person before requesting consent", "PERSON_INACTIVE");
    if (link.consentState === "given" && !allowGiven && !awaitingPersonAfterGuardian(link))
        throw ApiError.conflict("This Person has already given consent", "CONSENT_ALREADY_GIVEN");
    const notice = await tx.privacyNoticeVersion.findFirst({ where: { churchId }, orderBy: { number: "desc" }, select: { number: true } });
    if (!notice) throw ApiError.conflict("Publish the Church's Privacy notice before requesting consent", "PRIVACY_NOTICE_REQUIRED");
    return { ...link, noticeVersion: notice.number };
}

/** Church administrators send or resend; all senders share their own budget between UI and API keys. */
export async function requestConsent(context: ChurchContext, personId: string): Promise<Consent> {
    await authorizeConsentRequest(context, personId);
    const consent = await sendConsentRequest(context, personId);
    return can(context, "church:manage-people") ? consent : { state: consent.state, sentAt: consent.sentAt, expiresAt: consent.expiresAt };
}
async function writeConsentRequest(
    tx: Tx,
    sender: { churchId: string; userId: string },
    personId: string,
    { consumeBudget = true, preserveGiven = false } = {},
) {
    const church = { id: sender.churchId };
    const actor = { userId: sender.userId };
    const link = await consentTarget(tx, church.id, personId, preserveGiven);
    const { identity, ...destination } = await consentDestination(tx, link);
    const recipient = consentRecipientOf(destination);
    // Meta reaches nobody without their WhatsApp authorization: the Church shares the audited Consent link instead
    if (
        identity &&
        !recipient &&
        link.church.whatsappProvider === "meta" &&
        isWhatsAppNumber(link.guardianName ? link.guardianPhone : identity.phone)
    ) {
        throw ApiError.conflict(
            "Without a WhatsApp authorization, copy the Consent link and share it with the recipient",
            "CONSENT_MANUAL_LINK_REQUIRED",
        );
    }
    if (!identity || !recipient) {
        throw ApiError.badRequest(
            "An e-mail address or a WhatsApp number is required to send a Consent request",
            "CONSENT_RECIPIENT_REQUIRED",
        );
    }
    if (consumeBudget) await consumeRateLimit(`consent:${actor.userId}`, { points: 30, duration: 3600 });
    const keepingProof = (preserveGiven && link.consentState === "given") || awaitingPersonAfterGuardian(link);
    const request = newConsentRequest();
    const updated = await tx.link.update({
        where: { id: link.id },
        data: {
            consentState: keepingProof ? "given" : "pending",
            consentRecipient: recipient,
            ...request,
            // The old giver keeps their manage link until this proof is replaced or refused.
            consentManageNonce: keepingProof ? link.consentManageNonce : null,
            consentBatchId: null,
        },
        select: consentLinkSelect,
    });
    await audit(
        {
            action: "consent.request",
            userId: actor.userId,
            entity: "person",
            entityId: personId,
            churchId: church.id,
            metadata: {
                ...requestChannels(destination),
                version: link.noticeVersion,
                recipient: link.guardianName ? "guardian" : "person",
                resend: link.consentState === "pending",
                bulk: false,
            },
        },
        tx,
    );
    await recordPrivacyNotifications(tx, link.church, [
        consentNotification({
            kind: "consentRequest",
            churchId: link.churchId,
            personId,
            identity,
            recipient: destination.email,
            ...consentRequestTokens(link.id, request.consentNonce, destination),
            minor: link.guardianName !== null,
        }),
    ]);
    return updated;
}
async function sendConsentRequest(context: ChurchContext, personId: string) {
    const updated = await db.$transaction(async (tx) => {
        await lockChurch(tx, context.church.id);
        return writeConsentRequest(tx, { churchId: context.church.id, userId: context.actor.userId }, personId);
    });
    await announceConsentChange(updated, "person.updated");
    return consentOf(updated);
}
/** Registration and reactivation prepare the request and its e-mail inside their own transaction. */
export async function automaticallyRequestConsent(tx: Tx, context: ChurchContext, personId: string): Promise<void> {
    const church = await tx.church.findFirst({
        where: { id: context.church.id, ...notDeleted },
        select: { requireConsent: true, privacyNoticeVersions: { take: 1, select: { number: true } } },
    });
    if (!church?.requireConsent || !church.privacyNoticeVersions.length) return;
    const link = await tx.link.findUniqueOrThrow({
        where: { personId_churchId: { personId, churchId: context.church.id } },
        select: { ...guardianSelect, churchId: true, personId: true },
    });
    if (!consentRecipientOf(await consentDestination(tx, link))) return;
    await writeConsentRequest(tx, { churchId: context.church.id, userId: context.actor.userId }, personId);
}

/**
 * On Schedule publication, triggers the existing consent workflow in batch for active scheduled people who need a
 * consent request (not yet requested, pending without a link that works, or former minor awaiting own consent) and have
 * an e-mail recipient.
 * Caller holds the Church lock and calls `announceConsentRequests` after committing.
 */
export async function requestConsentForScheduledPeople(tx: Tx, context: ChurchContext, personIds: readonly string[]): Promise<string[]> {
    const unique = [...new Set(personIds)];
    if (!unique.length) return [];
    const church = await tx.church.findFirst({
        where: { id: context.church.id, ...notDeleted },
        select: {
            ...consentLinkSelect.church.select,
            privacyNoticeVersions: { orderBy: { number: "desc" }, take: 1, select: { number: true } },
        },
    });
    const notice = church?.privacyNoticeVersions[0];
    if (!church?.requireConsent || !notice) return [];
    const links = await tx.link.findMany({
        where: { churchId: context.church.id, active: true, personId: { in: unique } },
        select: {
            id: true,
            personId: true,
            consentState: true,
            consentExpiresAt: true,
            consentGivenBy: true,
            consentNonce: true,
            consentManageNonce: true,
            guardianName: true,
            guardianEmail: true,
        },
        orderBy: { personId: "asc" },
    });
    const eligible = links.filter(
        (link) =>
            link.consentState === "notRequested" || isPendingWithoutLink(link) || (awaitingPersonAfterGuardian(link) && !link.consentNonce),
    );
    if (!eligible.length) return [];
    const identities = await effectiveIdentities(
        eligible.map(({ personId }) => personId),
        tx,
    );
    const requestedAt = new Date();
    const destinations = await consentDestinations(tx, church.id, eligible, identities);
    const records = eligible.flatMap((link) => {
        const identity = identities.get(link.personId);
        const destination = destinations.get(link.personId)!;
        const recipient = consentRecipientOf(destination);
        if (!identity || !recipient) return [];
        const keepingProof = awaitingPersonAfterGuardian(link);
        return [
            {
                ...link,
                identity,
                destination,
                recipient,
                nextState: keepingProof ? "given" : "pending",
                manageNonce: keepingProof ? link.consentManageNonce : null,
                request: newConsentRequest(requestedAt),
            },
        ];
    });
    if (!records.length) return [];
    const values = Prisma.join(
        records.map((row) => Prisma.sql`(${row.id}, ${row.nextState}, ${row.request.consentNonce}, ${row.recipient}, ${row.manageNonce})`),
    );
    const expiresAt = consentRequestExpiresAt(requestedAt);
    await tx.$executeRaw`UPDATE "link" AS l
        SET "consentState" = r."state",
            "consentNonce" = r."nonce",
            "consentRecipient" = r."email",
            "consentSentAt" = ${requestedAt},
            "consentExpiresAt" = ${expiresAt},
            "consentManageNonce" = r."manageNonce",
            "consentBatchId" = NULL,
            "updatedAt" = ${requestedAt}
        FROM (VALUES ${values}) AS r("id", "state", "nonce", "email", "manageNonce")
        WHERE l."id" = r."id"`;
    await auditMany(
        records.map((row) => ({
            action: "consent.request",
            userId: context.actor.userId,
            entity: "person",
            entityId: row.personId,
            churchId: context.church.id,
            metadata: {
                ...requestChannels(row.destination),
                version: notice.number,
                recipient: row.guardianName ? "guardian" : "person",
                resend: row.consentState === "pending",
                bulk: false,
            },
        })),
        tx,
    );
    await recordPrivacyNotifications(
        tx,
        church,
        records.map((row) =>
            consentNotification({
                kind: "consentRequest",
                churchId: church.id,
                personId: row.personId,
                identity: row.identity,
                minor: row.guardianName !== null,
                recipient: row.destination.email,
                ...consentRequestTokens(row.id, row.request.consentNonce, row.destination),
            }),
        ),
    );
    return records.map((row) => row.personId);
}

/** Emits `person.updated` in batch for consent requests created inside a Schedule publication transaction. */
export async function announceConsentRequests(churchId: string, personIds: readonly string[]): Promise<void> {
    if (!personIds.length) return;
    await emitEvents(
        (await personsForWebhook(churchId, personIds)).map((data) => ({
            churchId,
            type: "person.updated",
            data,
            personId: data.id,
        })),
    );
}

/** Public, the signed token is the proof; API keys cannot read or answer on someone's behalf. */
export async function getConsentPage(actor: Actor | null, token: string, language?: string, acceptLanguage?: string): Promise<ConsentPage> {
    refuseConsentApiKey(actor);
    const { link } = await heldConsent(token);
    const identity = await effectiveIdentity(link.personId);
    if (!identity) throw invalidConsentLink();
    const preference = actor ? (await db.user.findUnique({ where: { id: actor.userId }, select: { locale: true } }))?.locale : null;
    const readerLanguage = language ?? (isLocale(preference) ? preference : (matchLocale(acceptLanguage) ?? undefined));
    return {
        minor: link.guardianName !== null,
        person: { name: identity.name },
        notice: await getPrivacyNotice(link.churchId, readerLanguage),
        state: "pending",
    };
}
async function answerConsent(actor: Actor | null, token: string, input: ConsentAnswer, give: boolean) {
    refuseConsentApiKey(actor);
    const held = await heldConsent(token);
    const result = await db.$transaction(async (tx) => {
        await lockChurch(tx, held.link.churchId);
        const { link, parsed } = await heldConsent(token, tx);
        if (give && link.guardianName && input.guardianConfirmed !== true)
            throw ApiError.badRequest("Confirm you are the minor’s Guardian", "GUARDIAN_CONFIRMATION_REQUIRED");
        const notice = await getPrivacyNotice(link.churchId, input.language);
        if (notice.version !== input.version || notice.language !== input.language)
            throw ApiError.conflict("The Privacy notice changed: read it again before answering", "CONSENT_NOTICE_CHANGED");
        if (!give && link.churchAdministrator) await assertAnotherAdministrator(tx, link.id, link.churchId);
        const manageNonce = give && (!link.person.userId || link.guardianName) ? randomBytes(24).toString("hex") : null;
        const updated = await tx.link.update({
            where: { id: link.id },
            data: {
                consentState: give ? "given" : "refused",
                consentDate: new Date(),
                consentVersion: notice.version,
                consentLanguage: notice.language,
                consentGivenBy: link.guardianName ? "guardian" : "person",
                consentChannel: parsed.channel,
                consentNonce: null,
                consentBatchId: null,
                consentManageNonce: manageNonce,
                ...(!give && { active: false, churchAdministrator: false, ...deactivatedBy("consentRefused") }),
            },
            select: consentLinkSelect,
        });
        const ended = give
            ? (await releaseHeldNotifications(tx, link.churchId, link.personId), [])
            : await deactivateLinkForConsentChange(tx, link, null);
        await audit(
            {
                action: give ? "consent.give" : "consent.refuse",
                userId: null,
                entity: "person",
                entityId: link.personId,
                churchId: link.churchId,
                metadata: { channel: parsed.channel, version: notice.version },
            },
            tx,
        );
        const manageToken = manageNonce
            ? signedConsentToken({ id: link.id, nonce: manageNonce, channel: parsed.channel, kind: "manage" })
            : null;
        if (give) await recordConsentConfirmation(updated, manageToken, parsed.channel, tx);
        return { updated, ended, manageToken };
    });
    await announceConsentOutcome(result, give ? "person.updated" : "person.deactivated");
    return result.manageToken;
}
/** Shared side effects inside a transaction when Consent refusal or revocation deactivates a Link. */
async function deactivateLinkForConsentChange(tx: Tx, link: { id: string; personId: string; churchId: string }, userId: string | null) {
    const ended = await endLinkLeaderships(tx, { id: link.id, personId: link.personId, churchId: link.churchId }, userId);
    await discardPendingNotifications(tx, link.churchId, link.personId);
    await freeFutureAssignmentsForLinks(tx, [link.id], "linkDeactivated", userId);
    await voidSwapsForUnavailableLinks(tx, link.churchId, [link.id], { userId });
    await tx.invitation.deleteMany({ where: { churchId: link.churchId, personId: link.personId } });
    await closeAssistant(tx, [link.id], link.churchId);
    return ended;
}

/** After the transaction: the Person's new standing, then the Ministries whose leadership the change ended. */
async function announceConsentOutcome(
    { updated, ended }: { updated: Pick<ConsentLink, "churchId" | "personId">; ended: Parameters<typeof announceEndedLeaderships>[2] },
    type: "person.updated" | "person.deactivated",
) {
    await announceConsentChange(updated, type);
    if (ended.length) await announceEndedLeaderships(updated.churchId, updated.personId, ended);
}
/** Emits the same public Person contract as ordinary person edits, without notes. */
async function announceConsentChange(link: Pick<ConsentLink, "churchId" | "personId">, type: "person.updated" | "person.deactivated") {
    const person = await personForWebhook(link.churchId, link.personId);
    await emitEvent({ churchId: link.churchId, type, data: person, personId: link.personId });
}
export async function giveConsent(actor: Actor | null, token: string, input: ConsentAnswer) {
    return { manageToken: await answerConsent(actor, token, input, true) };
}
export async function refuseConsent(actor: Actor | null, token: string, input: ConsentAnswer): Promise<void> {
    await answerConsent(actor, token, input, false);
}

const clearedConsentProof = { consentDate: null, consentVersion: null, consentLanguage: null, consentGivenBy: null, consentChannel: null };

/** In the Person edit's transaction, invalidate proof when a refused/revoked Link returns or its pending recipient changes. */
export async function prepareConsentAfterEdit(
    tx: Tx,
    linkId: string,
    change: {
        reactivated: boolean;
        emailChanged: boolean;
        /** The Person's own phone: it renews a pending request only when the request went to that number */
        phoneChanged?: boolean;
        guardianChanged?: boolean;
        guardianRemoved?: boolean;
        guardianContactChanged?: boolean;
    },
): Promise<"automatic" | "recipient" | "guardian" | "unmarked" | null> {
    if (!change.reactivated && !change.emailChanged && !change.phoneChanged && !change.guardianChanged && !change.guardianContactChanged)
        return null;
    const link = await tx.link.findUniqueOrThrow({
        where: { id: linkId },
        select: {
            consentState: true,
            consentNonce: true,
            consentManageNonce: true,
            consentGivenBy: true,
            consentRecipient: true,
            guardianName: true,
            active: true,
        },
    });
    // The destinations are the former Guardian's choice: a new Guardian (or none) starts from neither
    if (change.guardianChanged || change.guardianRemoved) {
        await tx.link.update({ where: { id: linkId }, data: { whatsAppToMinor: false, whatsAppToGuardian: false }, select: { id: true } });
        // Only the Person's own authorization outlives the Guardian who gave or recorded the others
        await tx.whatsAppAuthorization.deleteMany({ where: { linkId, grantedBy: { not: "person" } } });
    }
    const sentToPhone = change.phoneChanged === true && isPhoneRecipient(link.consentRecipient);
    const renewingOwnRequest = awaitingPersonAfterGuardian(link) && (change.emailChanged || (change.reactivated && !link.consentNonce));
    if (change.guardianRemoved || renewingOwnRequest) {
        await tx.link.update({
            where: { id: linkId },
            data: {
                consentNonce: null,
                consentManageNonce: link.consentState === "given" ? link.consentManageNonce : null,
                consentRecipient: null,
                consentSentAt: null,
                consentExpiresAt: null,
                ...(link.consentState !== "given" && {
                    consentState: link.active ? link.consentState : "pending",
                    ...clearedConsentProof,
                }),
            },
            select: { id: true },
        });
        return link.active ? "unmarked" : null;
    }
    const reset = change.guardianChanged || (change.reactivated && ["refused", "revoked"].includes(link.consentState));
    const recipient =
        link.consentState === "pending" &&
        (change.emailChanged || sentToPhone || change.guardianContactChanged || (change.reactivated && !link.consentNonce));
    if (!reset && !recipient) return null;
    await tx.link.update({
        where: { id: linkId },
        data: {
            // A pending request without a nonce is deferred until reactivation.
            consentState: link.active ? "notRequested" : "pending",
            consentNonce: null,
            consentManageNonce: null,
            consentRecipient: null,
            consentSentAt: null,
            consentExpiresAt: null,
            ...clearedConsentProof,
        },
        select: { id: true },
    });
    return link.active ? (change.guardianChanged ? "guardian" : reset ? "automatic" : "recipient") : null;
}
export async function renewConsentAfterEdit(
    tx: Tx,
    context: ChurchContext,
    personId: string,
    reason: "automatic" | "recipient" | "guardian" | "unmarked",
) {
    if (reason === "automatic") return automaticallyRequestConsent(tx, context, personId);
    const link = await tx.link.findUniqueOrThrow({
        where: { personId_churchId: { personId, churchId: context.church.id } },
        select: { ...guardianSelect, consentState: true },
    });
    const recipient = consentRecipientOf(await consentDestination(tx, { ...link, churchId: context.church.id, personId }));
    const published = await tx.privacyNoticeVersion.count({ where: { churchId: context.church.id }, take: 1 });
    if (!published) return;
    if (recipient) {
        await writeConsentRequest(tx, { churchId: context.church.id, userId: context.actor.userId }, personId, {
            preserveGiven: reason === "unmarked",
        });
    } else {
        await tx.link.update({
            where: { personId_churchId: { personId, churchId: context.church.id } },
            data: {
                ...(!(reason === "unmarked" && link.consentState === "given") && { consentState: "pending" }),
                ...newConsentRequest(),
                consentRecipient: null,
            },
            select: { id: true },
        });
    }
}

/** A staff member reaches only the people whose contacts they may read. */
async function authorizeConsentRequest(context: ChurchContext, personId: string) {
    authorize(context, "church:register-people");
    if (can(context, "church:manage-people")) return;
    const person = await getPerson(context, personId);
    if (person.email === undefined) throw ApiError.forbidden("This Person is outside the Ministries you lead");
}

/** Copy the current request without invalidating its e-mailed token. A copy records the copier's Link in its channel. */
export async function copyConsentLink(context: ChurchContext, personId: string) {
    await authorizeConsentRequest(context, personId);
    const { church, actor } = context;
    const result = await db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        const link = await consentTarget(tx, church.id, personId);
        const fresh =
            !["pending", "given"].includes(link.consentState) ||
            !link.consentNonce ||
            !link.consentExpiresAt ||
            consentRequestExpired(link.consentExpiresAt);
        const request = fresh
            ? newConsentRequest()
            : { consentNonce: link.consentNonce!, consentSentAt: link.consentSentAt!, consentExpiresAt: link.consentExpiresAt! };
        if (fresh)
            await tx.link.update({
                where: { id: link.id },
                data: {
                    consentState: awaitingPersonAfterGuardian(link) ? "given" : "pending",
                    ...request,
                    consentBatchId: null,
                    consentRecipient: link.guardianName ? link.guardianEmail : ((await effectiveIdentity(personId, tx))?.email ?? null),
                },
                select: { id: true },
            });
        const channel = `link:${context.link!.id}`;
        await audit(
            {
                action: "consent.link-copy",
                userId: actor.userId,
                entity: "person",
                entityId: personId,
                churchId: church.id,
                metadata: { channel, version: link.noticeVersion, copierLinkId: context.link!.id },
            },
            tx,
        );
        return {
            url: `${env.NEXT_PUBLIC_APP_URL}/consent/${signedConsentToken({ id: link.id, nonce: request.consentNonce, kind: "request", channel })}`,
            expiresAt: request.consentExpiresAt,
            fresh,
        };
    });
    if (result.fresh) await announceConsentChange({ churchId: church.id, personId }, "person.updated");
    return { url: result.url, expiresAt: result.expiresAt };
}

/** The Church's hourly bulk operation snapshots eligible recipients and queues their requests together. */
const CONSENT_BATCH_SIZE = 100;
/** Asked already, with no link left to answer by: it expired, or stayed at the Instance the Church was imported from. */
const pendingWithoutLink = (): Prisma.LinkWhereInput => ({
    consentState: "pending",
    OR: [{ consentNonce: null }, { consentExpiresAt: { lte: new Date() } }],
});
/** `pendingWithoutLink`, of a Link already read. */
const isPendingWithoutLink = (link: Pick<ConsentLink, "consentState" | "consentNonce" | "consentExpiresAt">) =>
    link.consentState === "pending" && (link.consentNonce === null || consentRequestExpired(link.consentExpiresAt));
/** Snapshot of who may be asked, among those in `state`; the job then checks each recipient, WhatsApp eligibility included. */
const eligibleConsent = (churchId: string, whatsApp: boolean, state: Prisma.LinkWhereInput): Prisma.LinkWhereInput => ({
    churchId,
    active: true,
    AND: [
        state,
        {
            OR: [
                { guardianName: { not: null }, guardianEmail: { not: null } },
                ...(whatsApp ? [{ guardianName: { not: null }, guardianPhone: { not: null } }] : []),
                {
                    guardianName: null,
                    OR: [
                        { person: { userId: { not: null } } },
                        { person: { userId: null, email: { not: null } } },
                        ...(whatsApp ? [{ person: { phone: { not: null } } }] : []),
                    ],
                },
            ],
        },
    ],
});
const allConsentStates = (): Prisma.LinkWhereInput => ({ OR: [{ consentState: "notRequested" }, pendingWithoutLink()] });
const recipientDigest = (rows: { id: string }[]) =>
    createHash("sha256")
        .update(
            rows
                .map(({ id }) => id)
                .sort()
                .join(","),
        )
        .digest("hex");

/** The same recipients the bulk operation marks, without exposing their contact details. */
export async function previewConsentRecipients(context: ChurchContext, scope: ConsentRequestScope): Promise<ConsentRecipients> {
    authorizeInSession(context, "church:manage-people");
    const id = context.church.id;
    const whatsApp = await db.church.count({ where: { id, ...notDeleted, whatsappProvider: "evolution" } });
    const rows = await db.link.findMany({
        where: eligibleConsent(id, whatsApp > 0, scope === "all" ? allConsentStates() : pendingWithoutLink()),
        select: { id: true },
    });
    return { count: rows.length, digest: recipientDigest(rows) };
}

export async function requestAllConsent(context: ChurchContext, expectedRecipients?: string) {
    return requestConsentInBulk(context, allConsentStates(), { limit: "consent-all", action: "consent.request-all" }, expectedRecipients);
}

/**
 * Sends a new request to everyone whose Consent is pending without a link that works, as all are after a Church import;
 * never to who wasn't asked yet. From a session, once an hour for each Church.
 */
export async function resendPendingConsent(context: ChurchContext, expectedRecipients?: string) {
    authorizeInSession(context, "church:manage-people");
    return requestConsentInBulk(
        context,
        pendingWithoutLink(),
        { limit: "consent-resend", action: "consent.resend-pending" },
        expectedRecipients,
    );
}

async function requestConsentInBulk(
    context: ChurchContext,
    state: Prisma.LinkWhereInput,
    { limit, action }: { limit: string; action: string },
    expectedRecipients?: string,
) {
    authorize(context, "church:manage-people");
    const { church, actor } = context;
    return db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        if (!(await tx.privacyNoticeVersion.count({ where: { churchId: church.id }, take: 1 })))
            throw ApiError.conflict("Publish the Privacy notice before requesting consent", "PRIVACY_NOTICE_REQUIRED");
        const batchId = randomBytes(24).toString("hex");
        const whatsApp = await tx.church.count({ where: { id: church.id, ...notDeleted, whatsappProvider: "evolution" } });
        const batch = {
            where: eligibleConsent(church.id, whatsApp > 0, state),
            data: { consentBatchId: batchId },
        };
        const { count } = await tx.link.updateMany(batch);
        if (expectedRecipients !== undefined) {
            const recipients = await tx.link.findMany({ where: { churchId: church.id, consentBatchId: batchId }, select: { id: true } });
            if (recipientDigest(recipients) !== expectedRecipients) throw ApiError.preconditionFailed();
        }
        // No one to ask spends nothing of the hour; a refusal takes the marks back with it
        if (!count) return { count };
        await consumeRateLimit(`${limit}:${church.id}`, { points: 1, duration: 3600 });
        await enqueue("privacy.consent-requests", { churchId: church.id, userId: actor.userId, batchId }, transactionJobOptions(tx));
        await audit(
            {
                action,
                userId: actor.userId,
                entity: "church",
                entityId: church.id,
                churchId: church.id,
                metadata: { count },
            },
            tx,
        );
        return { count };
    });
}

/** One bounded page per job: snapshot markers, identity reads, writes and queue inserts are all batched. */
export async function runConsentRequests(raw: unknown): Promise<void> {
    const parsed = z.object({ churchId: z.string().min(1), userId: z.string().min(1), batchId: z.string().min(1) }).safeParse(raw);
    if (!parsed.success) return;
    const input = parsed.data;
    const context = await churchContextOfAsker(input);
    if (!context || !can(context, "church:manage-people")) return;
    const personIds = await db.$transaction(async (tx) => {
        await lockChurch(tx, input.churchId);
        const links = await tx.link.findMany({
            where: { churchId: input.churchId, consentBatchId: input.batchId },
            orderBy: { id: "asc" },
            take: CONSENT_BATCH_SIZE,
            select: { id: true, personId: true, active: true, consentNonce: true, ...guardianSelect, ...consentSelect },
        });
        if (!links.length) return [];
        const currentChurch = await tx.church.findFirstOrThrow({
            where: { id: input.churchId, ...notDeleted },
            select: consentLinkSelect.church.select,
        });
        const identities = await effectiveIdentities(
            links.map((link) => link.personId),
            tx,
        );
        const requestedAt = new Date();
        const destinations = await consentDestinations(tx, input.churchId, links, identities);
        const records = links.flatMap((link) => {
            const identity = identities.get(link.personId);
            const destination = destinations.get(link.personId)!;
            const recipient = consentRecipientOf(destination);
            return link.active && (link.consentState === "notRequested" || isPendingWithoutLink(link)) && identity && recipient
                ? [{ ...link, identity, destination, recipient, request: newConsentRequest(requestedAt) }]
                : [];
        });
        const notice = await tx.privacyNoticeVersion.findFirstOrThrow({
            where: { churchId: input.churchId },
            orderBy: { number: "desc" },
            select: { number: true },
        });
        if (records.length) {
            const values = Prisma.join(records.map((row) => Prisma.sql`(${row.id}, ${row.request.consentNonce}, ${row.recipient})`));
            const sentAt = records[0]!.request.consentSentAt;
            const expiresAt = consentRequestExpiresAt(sentAt);
            await tx.$executeRaw`UPDATE "link" AS l SET "consentState" = 'pending', "consentNonce" = r.nonce, "consentRecipient" = r.email, "consentSentAt" = ${sentAt}, "consentExpiresAt" = ${expiresAt}, "consentManageNonce" = NULL, "updatedAt" = ${sentAt} FROM (VALUES ${values}) AS r(id, nonce, email) WHERE l.id = r.id`;
            await auditMany(
                records.map((row) => ({
                    action: "consent.request",
                    userId: input.userId,
                    entity: "person",
                    entityId: row.personId,
                    churchId: input.churchId,
                    metadata: {
                        ...requestChannels(row.destination),
                        version: notice.number,
                        recipient: row.guardianName ? "guardian" : "person",
                        resend: row.consentState === "pending",
                        bulk: true,
                    },
                })),
                tx,
            );
            await recordPrivacyNotifications(
                tx,
                currentChurch,
                records.map((row) =>
                    consentNotification({
                        kind: "consentRequest",
                        churchId: currentChurch.id,
                        personId: row.personId,
                        identity: row.identity,
                        minor: row.guardianName !== null,
                        recipient: row.destination.email,
                        ...consentRequestTokens(row.id, row.request.consentNonce, row.destination),
                    }),
                ),
            );
        }
        await tx.link.updateMany({
            where: { id: { in: links.map((link) => link.id) }, consentBatchId: input.batchId },
            data: { consentBatchId: null },
        });
        if (links.length === CONSENT_BATCH_SIZE) await enqueue("privacy.consent-requests", input, transactionJobOptions(tx));
        return records.map((row) => row.personId);
    });
    if (personIds.length)
        await emitEvents(
            (await personsForWebhook(input.churchId, personIds)).map((data) => ({
                churchId: input.churchId,
                type: "person.updated",
                data,
                personId: data.id,
            })),
        );
}

/** Auth's verified e-mail-change hook invalidates all old requests and durably queues their replacement. */
export async function renewLoginConsentRecipient(userId: string): Promise<void> {
    const login = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!login) return;
    await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "church" WHERE "id" IN (SELECT l."churchId" FROM "link" l JOIN "person" p ON p.id = l."personId" WHERE p."userId" = ${userId}) ORDER BY "id" FOR UPDATE`;
        const { count } = await tx.link.updateMany({
            where: {
                person: { userId },
                guardianName: null,
                church: notDeleted,
                AND: [
                    { OR: [{ consentState: "pending" }, { consentState: "given", consentGivenBy: "guardian" }] },
                    { OR: [{ consentRecipient: null }, { consentRecipient: { not: login.email } }] },
                ],
            },
            data: { consentNonce: null, consentRecipient: null, consentBatchId: `recipient:${userId}` },
        });
        if (count) await enqueue("privacy.consent-recipient", { userId }, transactionJobOptions(tx));
    });
}
/** Renew one of the owner's Links per job, including in an inactive Church; a retry never replaces a newer request. */
export async function runConsentRecipientRequests(input: JobPayloads["privacy.consent-recipient"]): Promise<void> {
    const updated = await db.$transaction(async (tx) => {
        const marker = `recipient:${input.userId}`;
        const link = await tx.link.findFirst({
            where: { person: { userId: input.userId }, consentBatchId: marker, church: notDeleted },
            select: { id: true, churchId: true, personId: true },
        });
        if (!link) return null;
        await lockChurch(tx, link.churchId);
        const current = await tx.link.findFirst({
            where: { id: link.id, consentBatchId: marker },
            select: { active: true, consentState: true, consentGivenBy: true, guardianName: true },
        });
        const changed =
            current?.active && current.guardianName === null && (current.consentState === "pending" || awaitingPersonAfterGuardian(current))
                ? await writeConsentRequest(tx, { userId: input.userId, churchId: link.churchId }, link.personId, { consumeBudget: false })
                : null;
        await tx.link.updateMany({ where: { id: link.id, consentBatchId: marker }, data: { consentBatchId: null } });
        await enqueue("privacy.consent-recipient", input, transactionJobOptions(tx));
        return changed;
    });
    if (updated) await announceConsentChange(updated, "person.updated");
}

/** Internal builder shared by staff and self-service exports; entry points authorize their respective proof first. */
async function buildChurchDataBlock(churchId: string, personId: string, viewer: PrivacySwapViewer): Promise<ChurchDataBlock> {
    const [block] = await buildChurchDataBlocks([churchId], personId, viewer);
    if (!block) throw personNotFound();
    return block;
}
async function buildChurchDataBlocks(
    churchIds: readonly string[],
    personId: string,
    viewer: PrivacySwapViewer,
): Promise<ChurchDataBlock[]> {
    if (!churchIds.length) return [];
    const [
        churches,
        persons,
        assignments,
        histories,
        notifications,
        unavailabilities,
        swaps,
        authorizations,
        servingPositionsByChurch,
        assistants,
    ] = await Promise.all([
        db.church.findMany({
            where: { id: { in: [...churchIds] }, ...notDeleted },
            select: { id: true, name: true, slug: true },
            orderBy: [{ name: "asc" }, { id: "asc" }],
        }),
        personAcrossChurchesForPrivacy(churchIds, personId),
        personAssignmentsAcrossChurches(churchIds, personId),
        personPrivacyHistories(churchIds, personId),
        personNotificationsAcrossChurches(churchIds, personId),
        churchUnavailabilitiesForPrivacy(churchIds, personId),
        personSwapsAcrossChurches(churchIds, personId, viewer),
        db.whatsAppAuthorization.findMany({
            where: { link: { personId, churchId: { in: [...churchIds] } } },
            select: {
                recipient: true,
                phone: true,
                grantedBy: true,
                authorizedAt: true,
                source: true,
                link: { select: { churchId: true } },
            },
            orderBy: [{ recipient: "asc" }],
        }),
        servingPositionsForPrivacy(churchIds, personId),
        assistantForPrivacy(churchIds, personId),
    ]);
    return churches.flatMap((church) => {
        const person = persons.get(church.id);
        if (!person) return [];
        const byMinistry = servingPositionsByChurch.get(church.id);
        return [
            churchDataBlockSchema.parse({
                personId,
                church,
                identity: {
                    name: person.name,
                    email: person.email ?? null,
                    phone: person.phone ?? null,
                    birthDate: person.birthDate ?? null,
                    language: person.language ?? null,
                    photo: person.photo,
                },
                link: {
                    churchOffice: person.churchOffice,
                    guest: person.guest,
                    guestFrom: person.guestFrom,
                    active: person.active,
                    churchAdministrator: person.churchAdministrator,
                    minor: person.minor,
                    deactivatedAt: person.deactivatedAt,
                    deactivationCause: person.deactivationCause,
                    linkedAt: person.createdAt,
                    removalAt: person.removalDate ?? null,
                },
                ministries: person.ministries.map((ministry) => {
                    const scope = ministry.serving ? byMinistry?.get(ministry.id) : undefined;
                    return {
                        ...ministry,
                        allPositions: ministry.serving ? (scope?.allPositions ?? true) : null,
                        positions: ministry.serving ? (scope?.positions ?? []) : [],
                    };
                }),
                assignments: assignments.get(church.id) ?? [],
                consent: person.consent,
                guardian: person.guardian,
                invitation: person.invitation,
                notes: person.notes,
                history: histories.get(church.id) ?? [],
                notifications: notifications.get(church.id) ?? [],
                unavailabilities: unavailabilities.get(church.id) ?? [],
                swaps: swaps.get(church.id) ?? [],
                whatsAppAuthorizations: authorizations
                    .filter(({ link }) => link.churchId === church.id)
                    .map(({ link: _link, ...authorization }) => authorization),
                assistant: assistants.get(church.id) ?? null,
            }),
        ];
    });
}

/** Church administrators only, including their keys. Every format calls this entry point and records an export. */
export async function exportPersonData(context: ChurchContext, personId: string): Promise<ChurchDataBlock> {
    authorize(context, "church:people-notes");
    await consumeRateLimit(`person-export:${context.actor.userId}`, { points: 10, duration: 3600 });
    const data = await buildChurchDataBlock(context.church.id, personId, {
        kind: "churchContext",
        churchRoles: context.churchRoles,
    });
    await audit({
        action: "person.export",
        userId: context.actor.userId,
        entity: "person",
        entityId: personId,
        churchId: context.church.id,
    });
    return data;
}

/** A manage link has no expiry and survives administrative deactivation while its proof stands. */
async function heldManagement(token: string, tx: Tx = db) {
    const parsed = parseConsentToken(token);
    const link = await tx.link.findUnique({ where: { id: parsed.id }, select: consentLinkSelect });
    if (
        !link ||
        link.church.deletedAt ||
        parsed.kind !== "manage" ||
        (link.person.userId !== null && link.consentGivenBy !== "guardian") ||
        link.consentState !== "given" ||
        !link.consentManageNonce ||
        parsed.nonce !== link.consentManageNonce
    )
        throw invalidConsentLink();
    return link;
}

export async function getConsentManagement(
    actor: Actor | null,
    token: string,
    language?: string,
    acceptLanguage?: string,
): Promise<ConsentManagement> {
    refuseConsentApiKey(actor);
    const link = await heldManagement(token);
    const identity = await effectiveIdentity(link.personId);
    if (!identity || !link.consentVersion) throw invalidConsentLink();
    const preference = actor ? (await db.user.findUnique({ where: { id: actor.userId }, select: { locale: true } }))?.locale : null;
    const readerLanguage = language ?? (isLocale(preference) ? preference : (matchLocale(acceptLanguage) ?? undefined));
    const notice = await getPrivacyNotice(link.churchId, readerLanguage);
    const consentedNotice = await consentedNoticeOf(link, notice);
    if (!consentedNotice) throw invalidConsentLink();
    return {
        person: { name: identity.name },
        consent: consentOf(link),
        notice,
        consentedNotice,
        whatsAppDestinations: destinationsOf(link),
    };
}

const destinationsOf = (link: Pick<ConsentLink, "guardianName" | "whatsAppToMinor" | "whatsAppToGuardian">): WhatsAppDestinations | null =>
    link.guardianName === null ? null : { minor: link.whatsAppToMinor, guardian: link.whatsAppToGuardian };

/**
 * The Guardian holding the manage link chooses where the minor's WhatsApp Notifications go, confirming each time that
 * they are the Guardian. A number must exist (and be a valid E.164 one) for each destination chosen; queued messages
 * follow the new choice when they are sent.
 */
export async function chooseWhatsAppDestinations(
    actor: Actor | null,
    token: string,
    input: ChooseWhatsAppDestinations,
): Promise<WhatsAppDestinations> {
    refuseConsentApiKey(actor);
    const held = await heldManagement(token);
    return db.$transaction(async (tx) => {
        await lockChurch(tx, held.churchId);
        const link = await heldManagement(token, tx);
        if (link.guardianName === null || link.consentGivenBy !== "guardian")
            throw ApiError.conflict("Only a minor's Guardian chooses where their WhatsApp messages go", "WHATSAPP_DESTINATIONS_MINOR_ONLY");
        if (input.guardianConfirmed !== true)
            throw ApiError.badRequest("Confirm you are the minor’s Guardian", "GUARDIAN_CONFIRMATION_REQUIRED");
        if ((input.minor && !isWhatsAppNumber(link.person.phone)) || (input.guardian && !isWhatsAppNumber(link.guardianPhone)))
            throw ApiError.badRequest("There is no WhatsApp number for a destination chosen", "WHATSAPP_DESTINATION_UNAVAILABLE");
        await lockNotificationRecipient(tx, link.churchId, link.personId);
        const updated = await tx.link.update({
            where: { id: link.id },
            data: { whatsAppToMinor: input.minor, whatsAppToGuardian: input.guardian },
            select: { guardianName: true, whatsAppToMinor: true, whatsAppToGuardian: true },
        });
        await audit(
            {
                action: "person.whatsapp-destinations",
                userId: null,
                entity: "person",
                entityId: link.personId,
                churchId: link.churchId,
                metadata: { via: "consentManagement", minor: input.minor, guardian: input.guardian },
            },
            tx,
        );
        return destinationsOf(updated)!;
    });
}

// ── WhatsApp authorization (Meta Cloud API) ──────────────────────────────────

type AuthorizationGrant = {
    grantedBy: "person" | "guardian" | "administrator";
    via: "consentRequest" | "consentManagement" | "session" | "administrator";
    userId: string | null;
    authorizedAt?: Date;
    source?: string;
};

/** The numbers a Link may authorize now: the Person's own and, on a minor's Link, also the Guardian's. */
function authorizableNumbers(link: Pick<ConsentLink, "guardianName" | "guardianPhone" | "person">) {
    const own = isWhatsAppNumber(link.person.phone) ? link.person.phone : null;
    const numbers: Partial<Record<AuthorizeWhatsApp["recipient"], string | null>> = { person: own };
    if (link.guardianName !== null) numbers.guardian = isWhatsAppNumber(link.guardianPhone) ? link.guardianPhone : null;
    return numbers;
}

async function whatsAppAuthorizationOf(tx: Tx, link: ConsentLink): Promise<WhatsAppAuthorization> {
    const rows = await tx.whatsAppAuthorization.findMany({
        where: { linkId: link.id },
        select: { recipient: true, phone: true, grantedBy: true, authorizedAt: true },
    });
    return {
        required: link.church.whatsappProvider === "meta",
        destinations: Object.entries(authorizableNumbers(link)).map(([recipient, phone]) => {
            // An authorization of an earlier number does not carry over to the current one
            const row = phone ? rows.find((candidate) => candidate.recipient === recipient && candidate.phone === phone) : undefined;
            return {
                recipient: recipient as AuthorizeWhatsApp["recipient"],
                numberEnding: phone?.slice(-4) ?? null,
                authorized: !!row,
                authorizedAt: row?.authorizedAt.toISOString() ?? null,
                grantedBy: (row?.grantedBy as AuthorizationGrant["grantedBy"] | undefined) ?? null,
            };
        }),
    };
}

/**
 * Authorizes the current number of one destination for this Link, or withdraws it. Serialized with queued WhatsApp
 * sends, which check the authorization again when they are claimed.
 */
async function writeWhatsAppAuthorization(
    tx: Tx,
    link: ConsentLink,
    { recipient, authorized }: Pick<AuthorizeWhatsApp, "recipient" | "authorized">,
    grant: AuthorizationGrant,
): Promise<WhatsAppAuthorization> {
    const numbers = authorizableNumbers(link);
    if (!(recipient in numbers))
        throw ApiError.conflict("Only a minor's Guardian authorizes the Guardian's number", "WHATSAPP_DESTINATIONS_MINOR_ONLY");
    const phone = numbers[recipient];
    if (authorized && !phone)
        throw ApiError.badRequest("There is no WhatsApp number for a destination chosen", "WHATSAPP_DESTINATION_UNAVAILABLE");
    await lockNotificationRecipient(tx, link.churchId, link.personId);
    if (authorized) {
        const data = {
            phone: phone!,
            grantedBy: grant.grantedBy,
            authorizedAt: grant.authorizedAt ?? new Date(),
            source: grant.source ?? null,
        };
        await tx.whatsAppAuthorization.upsert({
            where: { linkId_recipient: { linkId: link.id, recipient } },
            create: { linkId: link.id, recipient, ...data },
            update: data,
            select: { id: true },
        });
    } else {
        await tx.whatsAppAuthorization.deleteMany({ where: { linkId: link.id, recipient } });
    }
    await audit(
        {
            action: authorized ? "person.whatsapp-authorized" : "person.whatsapp-authorization-withdrawn",
            userId: grant.userId,
            entity: "person",
            entityId: link.personId,
            churchId: link.churchId,
            metadata: { via: grant.via, recipient },
        },
        tx,
    );
    return whatsAppAuthorizationOf(tx, link);
}

/** The manage link's holder: the Person without a login, or the minor's Guardian. */
export async function getManagedWhatsAppAuthorization(actor: Actor | null, token: string): Promise<WhatsAppAuthorization> {
    refuseConsentApiKey(actor);
    return whatsAppAuthorizationOf(db, await heldManagement(token));
}

export async function authorizeManagedWhatsApp(
    actor: Actor | null,
    token: string,
    input: AuthorizeWhatsApp,
): Promise<WhatsAppAuthorization> {
    refuseConsentApiKey(actor);
    const held = await heldManagement(token);
    return db.$transaction(async (tx) => {
        await lockChurch(tx, held.churchId);
        const link = await heldManagement(token, tx);
        if (link.guardianName !== null && link.consentGivenBy !== "guardian")
            throw ApiError.conflict("Only a minor's Guardian authorizes WhatsApp for them", "WHATSAPP_DESTINATIONS_MINOR_ONLY");
        return authorizeAsHolder(tx, link, input, "consentManagement");
    });
}

/**
 * The Consent request's holder (the Person, or a minor's Guardian) may authorize before answering, or apart from the
 * answer: authorization is independent of Consent, whose hold still applies to Assignment Notifications.
 */
export async function getRequestedWhatsAppAuthorization(actor: Actor | null, token: string): Promise<WhatsAppAuthorization> {
    refuseConsentApiKey(actor);
    return whatsAppAuthorizationOf(db, (await heldConsent(token)).link);
}

export async function authorizeRequestedWhatsApp(
    actor: Actor | null,
    token: string,
    input: AuthorizeWhatsApp,
): Promise<WhatsAppAuthorization> {
    refuseConsentApiKey(actor);
    const held = await heldConsent(token);
    return db.$transaction(async (tx) => {
        await lockChurch(tx, held.link.churchId);
        const { link } = await heldConsent(token, tx);
        return authorizeAsHolder(tx, link, input, "consentRequest");
    });
}

/** A link token's holder: a minor's Guardian confirms each time, and authorizes as the Guardian. */
function authorizeAsHolder(tx: Tx, link: ConsentLink, input: AuthorizeWhatsApp, via: "consentRequest" | "consentManagement") {
    const minor = link.guardianName !== null;
    if (minor && input.guardianConfirmed !== true)
        throw ApiError.badRequest("Confirm you are the minor’s Guardian", "GUARDIAN_CONFIRMATION_REQUIRED");
    return writeWhatsAppAuthorization(tx, link, input, { grantedBy: minor ? "guardian" : "person", via, userId: null });
}

/**
 * Erases the authorizations of a number that is no longer the Person's or the Guardian's on any of the Person's Links:
 * Meta needs a new authorization even when an earlier number comes back. Called with every edit of those numbers.
 */
export async function voidChangedWhatsAppAuthorizations(tx: Tx, personId: string) {
    const links = await tx.link.findMany({
        where: { personId, whatsAppAuthorizations: { some: {} } },
        select: {
            guardianPhone: true,
            person: { select: { phone: true } },
            whatsAppAuthorizations: { select: { id: true, recipient: true, phone: true } },
        },
    });
    const stale = links.flatMap((link) =>
        link.whatsAppAuthorizations
            .filter(({ recipient, phone }) => phone !== (recipient === "guardian" ? link.guardianPhone : link.person.phone))
            .map(({ id }) => id),
    );
    if (stale.length) await tx.whatsAppAuthorization.deleteMany({ where: { id: { in: stale } } });
}

/** A signed-in adult's own Link; a minor's Guardian decides through their manage link. */
export async function getOwnWhatsAppAuthorization(actor: Actor, churchId: string): Promise<WhatsAppAuthorization> {
    return whatsAppAuthorizationOf(db, await ownConsentLink(actor, churchId));
}

export async function authorizeOwnWhatsApp(actor: Actor, churchId: string, input: AuthorizeWhatsApp): Promise<WhatsAppAuthorization> {
    requireOwnSession(actor);
    return db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        const link = await ownConsentLink(actor, churchId, tx);
        assertAdultConsent(link);
        return writeWhatsAppAuthorization(tx, link, input, { grantedBy: "person", via: "session", userId: actor.userId });
    });
}

async function churchPersonLink(tx: Tx, context: ChurchContext, personId: string) {
    authorizeInSession(context, "church:manage-people");
    const link = await tx.link.findUnique({
        where: { personId_churchId: { personId, churchId: context.church.id } },
        select: consentLinkSelect,
    });
    if (!link || link.church.deletedAt) throw personNotFound();
    return link;
}

export async function getPersonWhatsAppAuthorization(context: ChurchContext, personId: string): Promise<PersonWhatsAppAuthorization> {
    const link = await churchPersonLink(db, context, personId);
    return { ...(await whatsAppAuthorizationOf(db, link)), recordable: !link.church.requireConsent };
}

/**
 * Records an authorization the Church obtained earlier, with its date and source, for the current number. Only while
 * Require consent is off: with it on, the Person or Guardian authorizes through Advenia.
 */
export async function recordWhatsAppAuthorization(
    context: ChurchContext,
    personId: string,
    input: RecordWhatsAppAuthorization,
): Promise<PersonWhatsAppAuthorization> {
    return db.$transaction(async (tx) => {
        await lockChurch(tx, context.church.id);
        const link = await churchPersonLink(tx, context, personId);
        if (link.church.requireConsent)
            throw ApiError.conflict(
                "With Require consent on, the Person or Guardian authorizes WhatsApp through Advenia",
                "WHATSAPP_AUTHORIZATION_CONSENT_REQUIRED",
            );
        const authorization = await writeWhatsAppAuthorization(
            tx,
            link,
            { recipient: input.recipient, authorized: true },
            {
                grantedBy: "administrator",
                via: "administrator",
                userId: context.actor.userId,
                authorizedAt: new Date(`${input.authorizedAt}T00:00:00Z`),
                source: input.source,
            },
        );
        return { ...authorization, recordable: true };
    });
}

async function consentedNoticeOf(link: ConsentLink, notice: PrivacyNotice): Promise<PrivacyNotice | null> {
    if (!link.consentVersion) return null;
    const version = await db.privacyNoticeVersion.findUnique({
        where: { churchId_number: { churchId: link.churchId, number: link.consentVersion } },
        select: { number: true, publishedAt: true, summary: true, texts: true },
    });
    if (!version) return null;
    const texts = noticeTextsSchema.parse(version.texts);
    const preferred = isLocale(link.consentLanguage) ? link.consentLanguage : notice.language;
    const originalLanguage = texts[preferred] ? preferred : notice.language;
    return {
        ...notice,
        version: version.number,
        publishedAt: version.publishedAt,
        language: originalLanguage,
        languages: locales.filter((locale) => Boolean(texts[locale])),
        html: sanitizeNoticeHtml(texts[originalLanguage] ?? ""),
        summary: version.summary,
    };
}

export async function getManagedData(actor: Actor | null, token: string): Promise<ChurchDataBlock> {
    refuseConsentApiKey(actor);
    const link = await heldManagement(token);
    await consumeRateLimit(`managed-export:${link.id}`, { points: 10, duration: 3600 });
    return buildChurchDataBlock(link.churchId, link.personId, { kind: "token" });
}

/** The holder acts for the Person (or as their Guardian), never as an authenticated administrator. */
export async function revokeConsent(actor: Actor | null, token: string): Promise<void> {
    refuseConsentApiKey(actor);
    const held = await heldManagement(token);
    const result = await db.$transaction(async (tx) => {
        await lockChurch(tx, held.churchId);
        const link = await heldManagement(token, tx);
        return revokeLinkConsent(tx, link, null);
    });
    await announceConsentOutcome(result, "person.deactivated");
}

async function revokeLinkConsent(tx: Tx, link: ConsentLink, userId: string | null) {
    if (link.active && link.churchAdministrator) await assertAnotherAdministrator(tx, link.id, link.churchId);
    const updated = await tx.link.update({
        where: { id: link.id },
        data: {
            active: false,
            churchAdministrator: false,
            ...deactivatedBy("consentRevoked"),
            consentState: "revoked",
            consentDate: new Date(),
            consentManageNonce: null,
            consentNonce: null,
            consentBatchId: null,
        },
        select: consentLinkSelect,
    });
    const ended = await deactivateLinkForConsentChange(tx, link, userId);
    await audit(
        {
            action: "consent.revoke",
            userId,
            entity: "person",
            entityId: link.personId,
            churchId: link.churchId,
            metadata: { channel: userId ? "app" : link.consentChannel, version: link.consentVersion },
        },
        tx,
    );
    return { updated, ended };
}

export async function removeManagedData(actor: Actor | null, token: string, input: RemovePersonInput): Promise<void> {
    refuseConsentApiKey(actor);
    const held = await heldManagement(token);
    const removals = await db.$transaction(async (tx) => {
        await lockChurch(tx, held.churchId);
        const link = await heldManagement(token, tx);
        return removeConfirmedLink(tx, link, input, null);
    });
    await afterRemoval(removals);
}

async function removeConfirmedLink(tx: Tx, link: ConsentLink, input: RemovePersonInput, userId: string | null) {
    if (input.confirmation.trim() !== link.church.name.trim())
        throw ApiError.badRequest("The name typed isn't the Church's: nothing was removed", "CONFIRMATION_MISMATCH");
    if (link.active && link.churchAdministrator) await assertAnotherAdministrator(tx, link.id, link.churchId);
    return removeLinks(tx, [{ churchId: link.churchId, personId: link.personId }], "left", userId);
}

/** Invitation acceptance owns the Church lock; minor and already-given proof stay untouched. */
export async function recordInvitationConsent(
    tx: Tx,
    churchId: string,
    personId: string,
    userId: string,
    answer?: ConsentAnswer,
): Promise<void> {
    const link = await tx.link.findUnique({ where: { personId_churchId: { churchId, personId } }, select: consentLinkSelect });
    if (!link || link.guardianName || link.consentState === "given") return;
    const version = await tx.privacyNoticeVersion.findFirst({
        where: { churchId },
        orderBy: { number: "desc" },
        select: { number: true, texts: true },
    });
    if (!version) return;
    const texts = noticeTextsSchema.parse(version.texts);
    const preference = answer?.language ?? (await tx.user.findUnique({ where: { id: userId }, select: { locale: true } }))?.locale;
    const consentLanguage = isLocale(preference) && texts[preference] ? preference : link.church.defaultLanguage;
    if (answer && (answer.version !== version.number || answer.language !== consentLanguage))
        throw ApiError.conflict("The Privacy notice changed: read it again before accepting", "CONSENT_NOTICE_CHANGED");
    const updated = await tx.link.update({
        where: { id: link.id },
        data: {
            consentState: "given",
            consentDate: new Date(),
            consentVersion: version.number,
            consentLanguage,
            consentGivenBy: "person",
            consentChannel: "invitation",
            consentNonce: null,
            consentBatchId: null,
            consentManageNonce: null,
        },
        select: consentLinkSelect,
    });
    await audit(
        {
            action: "consent.give",
            userId,
            entity: "person",
            entityId: personId,
            churchId,
            metadata: { channel: "invitation", version: version.number },
        },
        tx,
    );
    await releaseHeldNotifications(tx, churchId, personId);
    await queueLoginConfirmation(tx, userId, updated);
}

/** A login's confirmation goes to its own e-mail and points to "My Churches", not to a manage link. */
async function queueLoginConfirmation(tx: Tx, userId: string, link: ConsentLink) {
    const login = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (login) await recordConsentConfirmation({ ...link, consentRecipient: login.email }, null, "invitation", tx);
}

/** "My Churches" is the person's own act and view: a signed-in session, never an API key (a leaked key can't answer for them). */
function requireOwnSession(actor: Actor) {
    if (actor.via !== "session") throw ApiError.forbidden("This requires the person's own session", "SESSION_REQUIRED");
}
async function ownConsentLink(actor: Actor, churchId: string, tx: Tx = db) {
    requireOwnSession(actor);
    const link = await tx.link.findFirst({
        where: { churchId, church: notDeleted, person: { userId: actor.userId } },
        select: consentLinkSelect,
    });
    if (!link) throw personNotFound();
    return link;
}
function assertAdultConsent(link: ConsentLink) {
    if (link.guardianName) throw ApiError.forbidden("This Person's Guardian holds their consent", "GUARDIAN_HOLDS_CONSENT");
}
export function needsOwnConsent(link: Pick<ConsentLink, "active" | "guardianName" | "consentState" | "consentGivenBy">) {
    return (
        link.active && !link.guardianName && (["notRequested", "pending"].includes(link.consentState) || awaitingPersonAfterGuardian(link))
    );
}
export async function getOwnConsentPrompt(context: ChurchContext): Promise<ConsentPage | null> {
    requireOwnSession(context.actor);
    const link = await db.link.findFirst({
        where: { churchId: context.church.id, church: notDeleted, person: { userId: context.actor.userId } },
        select: consentLinkSelect,
    });
    if (!link || !needsOwnConsent(link)) return null;
    const identity = await effectiveIdentity(link.personId);
    const notice = (await getPrivacyPage({ id: link.churchId }, identity?.language ?? undefined)).notice;
    if (!notice) return null;
    return { person: { name: identity?.name ?? "" }, minor: false, state: consentOf(link).state, notice };
}

async function answerOwnConsent(actor: Actor, churchId: string, input: ConsentAnswer, give: boolean): Promise<void> {
    requireOwnSession(actor);
    const result = await db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        const link = await ownConsentLink(actor, churchId, tx);
        assertAdultConsent(link);
        if (!link.active) throw ApiError.conflict("This Person is inactive", "PERSON_INACTIVE");
        if (link.consentState === "given" && !awaitingPersonAfterGuardian(link))
            throw ApiError.conflict("Consent is already given", "CONSENT_ALREADY_GIVEN");
        const notice = (await getPrivacyPage({ id: churchId }, input.language)).notice;
        if (!notice) throw ApiError.conflict("Publish the Privacy notice first", "PRIVACY_NOTICE_REQUIRED");
        if (notice.version !== input.version || notice.language !== input.language)
            throw ApiError.conflict("The Privacy notice changed: read it again before answering", "CONSENT_NOTICE_CHANGED");
        if (!give && link.churchAdministrator) await assertAnotherAdministrator(tx, link.id, churchId);
        const updated = await tx.link.update({
            where: { id: link.id },
            data: {
                consentState: give ? "given" : "refused",
                consentDate: new Date(),
                consentVersion: notice.version,
                consentLanguage: notice.language,
                consentGivenBy: "person",
                consentChannel: "app",
                consentNonce: null,
                consentBatchId: null,
                consentManageNonce: null,
                ...(!give && { active: false, churchAdministrator: false, ...deactivatedBy("consentRefused") }),
            },
            select: consentLinkSelect,
        });
        const ended = give
            ? (await releaseHeldNotifications(tx, churchId, link.personId), [])
            : await deactivateLinkForConsentChange(tx, link, actor.userId);
        await audit(
            {
                action: give ? "consent.give" : "consent.refuse",
                userId: actor.userId,
                entity: "person",
                entityId: link.personId,
                churchId,
                metadata: { channel: "app", version: notice.version },
            },
            tx,
        );
        if (give) await queueLoginConfirmation(tx, actor.userId, updated);
        return { updated, ended };
    });
    await announceConsentOutcome(result, give ? "person.updated" : "person.deactivated");
}
export async function giveOwnConsent(actor: Actor, churchId: string, input: ConsentAnswer): Promise<void> {
    await answerOwnConsent(actor, churchId, input, true);
}
export async function refuseOwnConsent(actor: Actor, churchId: string, input: ConsentAnswer): Promise<void> {
    await answerOwnConsent(actor, churchId, input, false);
}

/** All of the person's Links, including inactive ones; no Church context or staff role is needed. */
export async function listMyChurches(actor: Actor, query: PaginationQuery): Promise<Paginated<MyChurch>> {
    requireOwnSession(actor);
    const where: Prisma.LinkWhereInput = { person: { userId: actor.userId }, church: notDeleted };
    const [rows, total] = await Promise.all([
        db.link.findMany({
            where,
            select: { church: { select: { id: true, name: true, slug: true } }, active: true, guardianName: true, ...consentSelect },
            orderBy: [{ church: { name: "asc" } }, { id: "asc" }],
            ...toPrismaPage(query),
        }),
        db.link.count({ where }),
    ]);
    return {
        data: rows.map((row) => ({ church: row.church, active: row.active, minor: row.guardianName !== null, consent: consentOf(row) })),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

export async function getMyChurch(actor: Actor, churchId: string): Promise<MyChurchDetails> {
    const link = await ownConsentLink(actor, churchId);
    const identity = await effectiveIdentity(link.personId);
    const data = await buildChurchDataBlock(churchId, link.personId, { kind: "self" });
    const notice = (await getPrivacyPage({ id: churchId }, identity?.language ?? undefined)).notice;
    return {
        data,
        notice,
        consentedNotice: notice ? await consentedNoticeOf(link, notice) : null,
        actions: {
            answerConsent: notice !== null && needsOwnConsent(link),
            revokeConsent: !link.guardianName && link.consentState === "given",
            leave: !link.guardianName,
        },
    };
}

/** The account export reads all Church blocks in a bounded number of queries, rather than a query loop per Link. */
export async function exportOwnChurchData(actor: Actor): Promise<ChurchDataBlock[]> {
    await consumeRateLimit(`account-export:${actor.userId}`, { points: 5, duration: 60 });
    const person = await db.person.findUnique({ where: { userId: actor.userId }, select: { id: true } });
    if (!person) return [];
    const links = await db.link.findMany({ where: { personId: person.id, church: notDeleted }, select: { churchId: true } });
    return buildChurchDataBlocks(
        links.map(({ churchId }) => churchId),
        person.id,
        { kind: "self" },
    );
}

export async function revokeOwnConsent(actor: Actor, churchId: string): Promise<void> {
    requireOwnSession(actor);
    const result = await db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        const link = await ownConsentLink(actor, churchId, tx);
        assertAdultConsent(link);
        if (link.consentState !== "given") throw ApiError.conflict("Consent is not given", "CONSENT_NOT_GIVEN");
        return revokeLinkConsent(tx, link, actor.userId);
    });
    await announceConsentOutcome(result, "person.deactivated");
}

export async function leaveChurch(actor: Actor, churchId: string, input: RemovePersonInput): Promise<void> {
    requireOwnSession(actor);
    const removals = await db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        const link = await ownConsentLink(actor, churchId, tx);
        assertAdultConsent(link);
        return removeConfirmedLink(tx, link, input, actor.userId);
    });
    await afterRemoval(removals);
}

// ── Inactive Link retention ──────────────────────────────────────────────────

type RetentionRecipient = { id: string; email: string; locale: string | null };
function retentionWarningJobs(
    churchId: string,
    church: PrivacyEmailChurch,
    recipients: readonly RetentionRecipient[],
    count: number,
    warningId: string,
): EmailJob[] {
    return recipients.map((user) => ({
        template: "retention-warning",
        to: user.email,
        locale: isLocale(user.locale) ? user.locale : church.defaultLanguage,
        props: {
            church: church.name,
            count,
            url: `${env.NEXT_PUBLIC_APP_URL}/${church.slug}/people?filter=removal-scheduled`,
            ...privacyEmailFooter(church),
            warning: { churchId, warningId, recipientId: user.id },
        },
    }));
}

async function retentionAdministrators(tx: Tx, churchId: string): Promise<RetentionRecipient[]> {
    const administrators = await tx.link.findMany({
        where: { churchId, active: true, churchAdministrator: true },
        select: { person: { select: { userId: true } } },
    });
    return tx.user.findMany({
        where: { id: { in: administrators.flatMap(({ person }) => (person.userId ? [person.userId] : [])) } },
        select: { id: true, email: true, locale: true },
        orderBy: { id: "asc" },
    });
}

/** Pending batches follow current administrators: departed recipients cannot stall them, and newcomers must be warned. */
async function reconcileRetentionRecipients(tx: Tx, churchId: string, recipients: readonly string[], now: Date): Promise<void> {
    if (!recipients.length) return;
    await tx.$executeRaw`WITH changes AS (
        SELECT l."id", ARRAY(
            SELECT required.id FROM unnest(${[...recipients]}::text[]) AS required(id)
            WHERE required.id = ANY(l."retentionWarningPending") OR NOT (required.id = ANY(l."retentionWarningRecipients"))
        ) AS pending,
        EXISTS (SELECT 1 FROM unnest(${[...recipients]}::text[]) AS required(id) WHERE NOT (required.id = ANY(l."retentionWarningRecipients"))) AS "hasNew"
        FROM "link" l WHERE l."churchId" = ${churchId} AND NOT l."active" AND l."retentionWarningId" IS NOT NULL
        AND cardinality(l."retentionWarningPending") > 0 AND l."retentionWarningRecipients" IS DISTINCT FROM ${[...recipients]}::text[]
    ) UPDATE "link" l SET "retentionWarningRecipients" = ${[...recipients]}::text[], "retentionWarningPending" = changes.pending,
        "retentionWarnedAt" = CASE WHEN cardinality(changes.pending) = 0 THEN ${now}::timestamp ELSE NULL END,
        "retentionWarningQueuedAt" = CASE WHEN changes."hasNew" THEN ${new Date(now.getTime() - 86400000)}::timestamp ELSE l."retentionWarningQueuedAt" END,
        "updatedAt" = ${now} FROM changes WHERE l."id" = changes."id"`;
}

/** Queue a warning atomically; the safety clock remains stopped until every delivery is acknowledged. */
async function warnRetention(tx: Tx, churchId: string, months: number, now: Date): Promise<void> {
    const current = await tx.church.findFirstOrThrow({
        where: { id: churchId, ...notDeleted },
        select: { name: true, slug: true, defaultLanguage: true, ...contactSelect },
    });
    const church: PrivacyEmailChurch = {
        name: current.name,
        slug: current.slug,
        defaultLanguage: isLocale(current.defaultLanguage) ? current.defaultLanguage : env.APP_DEFAULT_LOCALE,
        dataProtectionContact: contactFromColumns(current),
    };
    const users = await retentionAdministrators(tx, churchId);
    if (!users.length) return;
    const warningId = randomUUID();
    const recipients = users.map((user) => user.id);
    await reconcileRetentionRecipients(tx, churchId, recipients, now);
    const [warned] = await tx.$queryRaw<{ count: number }[]>`WITH warned AS (
        UPDATE "link" SET "retentionWarnedAt" = NULL, "retentionWarningId" = ${warningId}, "retentionWarningQueuedAt" = ${now}, "retentionWarningRecipients" = ${recipients}::text[], "retentionWarningPending" = ${recipients}::text[], "updatedAt" = ${now}
        WHERE "churchId" = ${churchId} AND NOT "active" AND "retentionWarningId" IS NULL
        AND "deactivatedAt" + make_interval(months => ${months}) <= ${new Date(now.getTime() + RETENTION_WARNING_MS)} RETURNING 1
    ) SELECT COUNT(*)::int AS count FROM warned`;
    if (warned?.count) {
        await consumeRateLimit(`retention-warning:${churchId}`, { points: 30, duration: 3600 });
        await enqueueMany("email.send", retentionWarningJobs(churchId, church, users, warned.count, warningId), transactionJobOptions(tx));
    }
    // Recover exhausted deliveries once a day. Only outstanding recipients are retried; acknowledged ones stay out.
    const pending = await tx.$queryRaw<{ warningId: string; recipients: string[]; count: number }[]>`
        SELECT "retentionWarningId" AS "warningId", "retentionWarningPending" AS recipients, COUNT(*)::int AS count
        FROM "link" WHERE "churchId" = ${churchId} AND NOT "active" AND cardinality("retentionWarningPending") > 0
        AND "retentionWarningId" IS NOT NULL AND "retentionWarningQueuedAt" <= ${new Date(now.getTime() - 86400000)}
        GROUP BY "retentionWarningId", "retentionWarningPending" ORDER BY MIN("retentionWarningQueuedAt"), "retentionWarningId" LIMIT 100`;
    if (!pending.length) return;
    const outstanding = await tx.user.findMany({
        where: { id: { in: [...new Set(pending.flatMap((batch) => batch.recipients))] } },
        select: { id: true, email: true, locale: true },
    });
    const jobs = pending.flatMap((batch) =>
        retentionWarningJobs(
            churchId,
            church,
            outstanding.filter((user) => batch.recipients.includes(user.id)),
            batch.count,
            batch.warningId,
        ),
    );
    await tx.link.updateMany({
        where: { churchId, retentionWarningId: { in: pending.map((batch) => batch.warningId) } },
        data: { retentionWarningQueuedAt: now },
    });
    await enqueueMany("email.send", jobs, transactionJobOptions(tx));
}

/** Internal email delivery receipt. Duplicate or cancelled receipts never restart the clock. */
export async function confirmRetentionWarning(raw: RetentionWarningReceipt): Promise<void> {
    const { churchId, warningId, recipientId } = retentionWarningReceiptSchema.parse(raw);
    await db.$transaction(async (tx) => {
        const church = await tx.church.findFirst({ where: { id: churchId, ...notDeleted }, select: { id: true } });
        if (!church) return;
        await lockChurch(tx, churchId);
        const now = new Date();
        const users = await retentionAdministrators(tx, churchId);
        if (!users.length) return;
        await reconcileRetentionRecipients(
            tx,
            churchId,
            users.map((user) => user.id),
            now,
        );

        await tx.$executeRaw`UPDATE "link" SET
            "retentionWarningPending" = array_remove("retentionWarningPending", ${recipientId}),
            "retentionWarnedAt" = CASE WHEN cardinality(array_remove("retentionWarningPending", ${recipientId})) = 0 THEN ${now}::timestamp ELSE NULL END,
            "updatedAt" = ${now}
            WHERE "churchId" = ${churchId} AND NOT "active" AND "retentionWarningId" = ${warningId}
            AND ${recipientId} = ANY("retentionWarningPending")`;
    });
}

/** Called by Church PATCH inside its transaction and lock: cancel distant warnings, then warn newly due Links. */
export async function applyRetentionPeriod(tx: Tx, churchId: string, months: number | null, previousMonths: number | null): Promise<void> {
    const now = new Date();
    if (months === null) {
        await tx.link.updateMany({ where: { churchId }, data: clearedRetentionWarning });
        return;
    }
    await tx.$executeRaw`UPDATE "link" SET "retentionWarnedAt" = NULL, "retentionWarningId" = NULL, "retentionWarningQueuedAt" = NULL, "retentionWarningRecipients" = ARRAY[]::text[], "retentionWarningPending" = ARRAY[]::text[], "updatedAt" = ${now}
        WHERE "churchId" = ${churchId} AND ("retentionWarnedAt" IS NOT NULL OR "retentionWarningId" IS NOT NULL)
        AND "deactivatedAt" + make_interval(months => ${months}) > ${new Date(now.getTime() + RETENTION_WARNING_MS)}`;
    if (previousMonths === null || months < previousMonths) {
        // A shorter period starts a fresh thirty-day warning for people already past it, as previewed.
        await tx.$executeRaw`UPDATE "link" SET "retentionWarnedAt" = NULL, "retentionWarningId" = NULL, "retentionWarningQueuedAt" = NULL, "retentionWarningRecipients" = ARRAY[]::text[], "retentionWarningPending" = ARRAY[]::text[], "updatedAt" = ${now}
            WHERE "churchId" = ${churchId} AND NOT "active"
            AND "deactivatedAt" + make_interval(months => ${months}) <= ${now}`;
    }
    await warnRetention(tx, churchId, months, now);
}

/** Before shortening retention, the Links entering the warning window and their earliest safe removal date. */
export async function previewRetention(context: ChurchContext, months: number | null): Promise<RetentionPreview> {
    authorize(context, "church:administer");
    if (months === null) return { count: 0, removalDate: null };
    const now = new Date();
    const [row] = await db.$queryRaw<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM "link"
        WHERE "churchId" = ${context.church.id} AND NOT "active"
        AND "deactivatedAt" + make_interval(months => ${months}) <= ${new Date(now.getTime() + RETENTION_WARNING_MS)}`;
    return { count: row?.count ?? 0, removalDate: row?.count ? new Date(now.getTime() + RETENTION_WARNING_MS) : null };
}

/** Daily domain job; inactive Churches still warn. One failed Link never prevents another Link's removal. */
export async function runRetention(): Promise<void> {
    const now = new Date();
    let cursor: string | undefined;
    for (;;) {
        // eslint-disable-next-line advenia/no-query-in-loop -- one page of Churches at a time
        const churches = await db.church.findMany({
            where: { ...notDeleted, ...(cursor && { id: { gt: cursor } }) },
            select: { id: true },
            orderBy: { id: "asc" },
            take: 100,
        });
        if (!churches.length) break;
        for (const church of churches) {
            try {
                // eslint-disable-next-line advenia/no-query-in-loop -- one transaction per Church: a failure never holds back the others
                await db.$transaction(async (tx) => {
                    await lockChurch(tx, church.id);
                    const current = await tx.church.findFirst({
                        where: { id: church.id, ...notDeleted },
                        select: { retentionMonths: true },
                    });
                    if (current?.retentionMonths != null) await warnRetention(tx, church.id, current.retentionMonths, now);
                });
                let linkCursor: string | undefined;
                for (;;) {
                    // eslint-disable-next-line advenia/no-query-in-loop -- one page of Links at a time
                    const links = await db.link.findMany({
                        where: {
                            churchId: church.id,
                            active: false,
                            retentionWarnedAt: { lte: new Date(now.getTime() - RETENTION_WARNING_MS) },
                            ...(linkCursor && { id: { gt: linkCursor } }),
                        },
                        select: { id: true },
                        orderBy: { id: "asc" },
                        take: 100,
                    });
                    if (!links.length) break;
                    for (const candidate of links) {
                        try {
                            // eslint-disable-next-line advenia/no-query-in-loop -- one transaction per Link: a failed removal never blocks another
                            const removals = await db.$transaction(async (tx) => {
                                await lockChurch(tx, church.id);
                                const current = await tx.church.findFirst({
                                    where: { id: church.id, ...notDeleted },
                                    select: { retentionMonths: true },
                                });
                                if (!current) return [];
                                const link = await tx.link.findUnique({
                                    where: { id: candidate.id },
                                    select: {
                                        active: true,
                                        deactivatedAt: true,
                                        retentionWarnedAt: true,
                                        retentionWarningId: true,
                                        retentionWarningPending: true,
                                        personId: true,
                                    },
                                });
                                const date = link && removalDateOf(link, current.retentionMonths);
                                return link && date && date <= now
                                    ? removeLinks(tx, [{ personId: link.personId, churchId: church.id }], "retention", null)
                                    : [];
                            });
                            await afterRemoval(removals);
                        } catch (error) {
                            (await getLogger()).error({ err: error, linkId: candidate.id }, "retention removal failed");
                        }
                    }
                    linkCursor = links.at(-1)!.id;
                }
            } catch (error) {
                (await getLogger()).error({ err: error, churchId: church.id }, "retention processing failed");
            }
        }
        cursor = churches.at(-1)!.id;
    }
}

/** One bounded page per job. Cursor advancement, mail jobs and continuation commit together, including on retries. */
export async function runNoticeChangeMailing(raw: JobPayloads["privacy.notice-changed"]): Promise<void> {
    const { mailingId } = z.object({ mailingId: z.string().min(1) }).parse(raw);
    const target = await db.privacyNoticeMailing.findUnique({ where: { id: mailingId }, select: { churchId: true } });
    if (!target) return;
    try {
        await db.$transaction(async (tx) => {
            await lockChurch(tx, target.churchId);
            await tx.$queryRaw`SELECT "id" FROM "privacyNoticeMailing" WHERE "id" = ${mailingId} FOR UPDATE`;
            const mailing = await tx.privacyNoticeMailing.findUniqueOrThrow({
                where: { id: mailingId },
                select: { cursor: true, number: true, complete: true },
            });
            if (mailing.complete) return;
            const church = await tx.church.findFirstOrThrow({
                where: { id: target.churchId, ...notDeleted },
                select: { id: true, name: true, slug: true, defaultLanguage: true },
            });
            const version = await tx.privacyNoticeVersion.findUniqueOrThrow({
                where: { churchId_number: { churchId: target.churchId, number: mailing.number } },
                select: { summary: true },
            });
            const links = await tx.link.findMany({
                where: {
                    churchId: target.churchId,
                    active: true,
                    consentState: "given",
                    consentVersion: { lt: mailing.number },
                    ...(mailing.cursor && { id: { gt: mailing.cursor } }),
                },
                select: {
                    id: true,
                    personId: true,
                    guardianName: true,
                    guardianEmail: true,
                    consentManageNonce: true,
                    consentChannel: true,
                },
                orderBy: { id: "asc" },
                take: 100,
            });
            const identities = await effectiveIdentities(
                links.map((link) => link.personId),
                tx,
            );
            const notifications = links.flatMap((link): PrivacyNotificationInput[] => {
                const identity = identities.get(link.personId);
                if (!identity) return [];
                const minor = link.guardianName !== null;
                const recipient = minor ? link.guardianEmail : identity.email;
                if (!recipient) return [];
                if (!(identity.userId !== null && !minor) && !link.consentManageNonce) return [];
                return [
                    {
                        personId: link.personId,
                        kind: "privacyNotice",
                        address: recipient,
                        summary: version.summary ?? "",
                        ...privacyTarget(target.churchId, identity, minor, () => {
                            const token = signedConsentToken({
                                id: link.id,
                                nonce: link.consentManageNonce!,
                                channel: link.consentChannel ?? "email",
                                kind: "manage",
                            });
                            return `${env.NEXT_PUBLIC_APP_URL}/consent-management/${token}`;
                        }),
                    },
                ];
            });
            await recordPrivacyNotifications(tx, church, notifications);
            await tx.privacyNoticeMailing.update({
                where: { id: mailingId },
                data: { cursor: links.at(-1)?.id ?? mailing.cursor, complete: links.length < 100 },
            });
            if (links.length === 100) await enqueue("privacy.notice-changed", { mailingId }, transactionJobOptions(tx));
        });
    } catch (error) {
        if (error instanceof ApiError && error.code === "CHURCH_NOT_FOUND") return;
        throw error;
    }
}

/** Replace only the default-language draft text with the shipped ready text, refreshing its placeholders. */
export async function pullNoticeReadyText(context: ChurchContext, expectedUpdatedAt?: Date): Promise<PrivacyNoticeDraft> {
    authorize(context, "church:administer");
    const { church, actor } = context;
    await draftRowOf(church);
    await db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        const current = await noticeChurchOf(church.id, tx);
        const draft = await tx.privacyNoticeDraft.findUniqueOrThrow({ where: { churchId: church.id }, select: draftSelect });
        if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== draft.updatedAt.getTime()) throw ApiError.preconditionFailed();
        const ready = readyTextFor(current, current.retentionMonths);
        const { count } = await tx.privacyNoticeDraft.updateMany({
            where: { churchId: church.id, updatedAt: draft.updatedAt },
            data: {
                texts: { ...textsOf(draft.texts), [current.defaultLanguage]: sanitizeNoticeHtml(ready.html) },
                readyTextId: ready.id,
                readyTextVersion: ready.version,
                retentionMonths: current.retentionMonths,
            },
        });
        if (!count) throw ApiError.preconditionFailed();
        await audit(
            {
                action: "privacyNotice.ready-text-pull",
                userId: actor.userId,
                churchId: church.id,
                entity: "church",
                entityId: church.id,
                metadata: { readyTextId: ready.id, version: ready.version },
            },
            tx,
        );
    });
    return getNoticeDraft(context);
}

/** A cancelled, already acknowledged or removed warning is not sent by a delayed/retried email job. */
export async function shouldDeliverRetentionWarning(raw: RetentionWarningReceipt): Promise<boolean> {
    const { churchId, warningId, recipientId } = retentionWarningReceiptSchema.parse(raw);
    return (
        (await db.link.count({
            where: {
                churchId,
                active: false,
                church: { ...notDeleted, links: { some: { active: true, churchAdministrator: true, person: { userId: recipientId } } } },
                retentionWarningId: warningId,
                retentionWarningPending: { has: recipientId },
            },
        })) > 0
    );
}

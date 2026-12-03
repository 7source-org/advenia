// Notifications (GLOSSARY.md): written with the change that causes them (ADR 0008), grouped per Person and Church
// after a quiet window, then delivered per channel by background jobs that record the outcome.
import type { Prisma } from "@prisma/client";
import { effectiveIdentities, effectiveIdentity } from "@/features/persons/service";
import { contactFromColumns, contactSelect } from "@/features/privacy/contact";
import { responseLinkUrl } from "@/features/response-links/token";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { communicatedPositionName } from "@/features/schedules/schemas";
import { isLocale, type Locale } from "@/i18n/config";
import { db, notDeleted } from "@/lib/db";
import { type EmailJob, deliverEmail, emailConfigured } from "@/lib/email";
import { buildEmail } from "@/lib/email/templates";
import { env } from "@/lib/env";
import { enqueue, enqueueMany, transactionJobOptions } from "@/lib/jobs";
import { logger } from "@/lib/logger";
import type { Actor } from "@/lib/auth";
import type { JobPayloads } from "@/lib/jobs/definitions";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import {
    type AssignmentChange,
    type MyNotification,
    type MyNotificationsQuery,
    type NotificationContent,
    type NotifiedAssignment,
    type NotificationRecipient,
    type PrivacyNotificationKind,
    MAX_DELIVERY_ATTEMPTS,
    isPrivacyKind,
    myChurchPath,
    notificationContentSchema,
    notificationKindSchema,
} from "./schemas";

type Tx = Prisma.TransactionClient;

/** The person's own page for a Church ("My Churches"), as a link in an e-mail. */
export const myChurchUrl = (churchId: string) => `${env.NEXT_PUBLIC_APP_URL}${myChurchPath(churchId)}`;

/** How long a Person's pending changes wait for more before going out (10 minutes): a newer change restarts it. */
const quietWindowMs = () => env.NOTIFICATION_QUIET_WINDOW_SECONDS * 1000;
/** A delivery still pending this long after its last attempt was lost (expired job, crashed worker): it failed. */
const STALLED_DELIVERY_MS = 2 * 60 * 60_000;
/** Groups handled per dispatcher run; the next run (every minute) takes the rest. */
const DISPATCH_BATCH = 200;

/**
 * What a pending change asks for: `assignments` (published, edited or rescheduled: the net effect after the quiet
 * window), `cancellation` (a cancelled Service or removed Schedule: at once) and `declines` (to the Ministry's leaders,
 * after the quiet window).
 */
type PendingKind = "assignments" | "cancellation" | "declines";
type PendingEntry = { personId: string; assignmentIds: readonly string[] };

function byPerson(entries: readonly PendingEntry[]) {
    const grouped = new Map<string, Set<string>>();
    for (const { personId, assignmentIds } of entries) {
        if (!assignmentIds.length) continue;
        const ids = grouped.get(personId) ?? new Set<string>();
        for (const id of assignmentIds) ids.add(id);
        grouped.set(personId, ids);
    }
    return grouped;
}

async function recordPending(
    tx: Tx,
    churchId: string,
    kind: PendingKind,
    entries: readonly PendingEntry[],
    now: Date,
    { immediate = kind === "cancellation" } = {},
) {
    const grouped = byPerson(entries);
    if (!grouped.size) return;
    const personIds = [...grouped.keys()];
    const dueAt = immediate ? now : new Date(now.getTime() + quietWindowMs());
    if (kind === "cancellation") {
        // A cancellation supersedes the edits still waiting about the same Assignments
        const waiting = await tx.pendingNotification.findMany({
            where: { churchId, personId: { in: personIds }, kind: "assignments" },
            select: { id: true, personId: true, assignmentIds: true },
        });
        const emptied: string[] = [];
        for (const row of waiting) {
            const cancelled = grouped.get(row.personId)!;
            const remaining = row.assignmentIds.filter((id) => !cancelled.has(id));
            if (remaining.length === row.assignmentIds.length) continue;
            // Each row keeps its own remaining ids: one statement per Person whose window is still open
            if (remaining.length) await tx.pendingNotification.update({ where: { id: row.id }, data: { assignmentIds: remaining } });
            else emptied.push(row.id);
        }
        if (emptied.length) await tx.pendingNotification.deleteMany({ where: { id: { in: emptied } } });
    } else {
        await tx.pendingNotification.updateMany({ where: { churchId, personId: { in: personIds }, kind }, data: { dueAt } });
    }
    await tx.pendingNotification.createMany({
        data: personIds.map((personId) => ({ churchId, personId, kind, assignmentIds: [...grouped.get(personId)!], dueAt })),
    });
    // Runs when the window closes; the every-minute run catches up if this one is lost
    await enqueue("notifications.dispatch", {}, { ...transactionJobOptions(tx), startAfter: dueAt });
}

/**
 * Records, in the transaction of the change, that these Persons must hear about these Assignments (ADR 0008): a
 * publication, an edit to a published Schedule or a reschedule. Opens each Person's quiet window in the Church, or
 * restarts it when one is open; what goes out is the net effect against what each Person was last told.
 */
export async function recordAssignmentNotifications(tx: Tx, churchId: string, entries: readonly PendingEntry[], now = new Date()) {
    await recordPending(tx, churchId, "assignments", entries, now);
}

/**
 * Records that these Persons must hear at once that these Assignments are gone (their Service cancelled or their
 * Schedule removed), dropping the edits still waiting about them.
 */
export async function recordCancellationNotifications(tx: Tx, churchId: string, entries: readonly PendingEntry[], now = new Date()) {
    await recordPending(tx, churchId, "cancellation", entries, now);
}

/** Records that these leaders (or Church administrators) must hear that this Assignment was declined. */
export async function recordDeclineNotifications(
    tx: Tx,
    churchId: string,
    recipientPersonIds: readonly string[],
    assignmentId: string,
    now = new Date(),
) {
    await recordPending(
        tx,
        churchId,
        "declines",
        recipientPersonIds.map((personId) => ({ personId, assignmentIds: [assignmentId] })),
        now,
    );
}

/**
 * On Consent given in a Church that requires it: what was held while the Person was awaiting it goes out at once, as
 * one Notification with their published Assignments that still apply (the net effect against what they were told
 * before, if anything). Called in the transaction that records the Consent.
 */
export async function releaseHeldNotifications(tx: Tx, churchId: string, personId: string, now = new Date()) {
    const church = await tx.church.findFirst({ where: { id: churchId, ...notDeleted }, select: { requireConsent: true } });
    if (!church?.requireConsent) return;
    const told = await tx.communicatedAssignment.findMany({ where: { personId }, select: { assignmentId: true } });
    const assignments = await tx.assignment.findMany({
        where: {
            OR: [
                {
                    ...notDeleted,
                    link: { personId, churchId },
                    schedule: { ...notDeleted, status: "published", service: { ...notDeleted, churchId, endsAt: { gt: now } } },
                },
                // What they were told before the hold, even since removed (adr-0004: allow-deleted): they hear what changed
                // about the Services still ahead
                { id: { in: told.map(({ assignmentId }) => assignmentId) }, schedule: { service: { churchId, endsAt: { gt: now } } } },
            ],
        },
        select: { id: true },
    });
    await recordPending(tx, churchId, "assignments", [{ personId, assignmentIds: assignments.map(({ id }) => id) }], now, {
        immediate: true,
    });
}

/** On Consent refused or revoked: the Person's changes still waiting in the Church are dropped, never sent. */
export async function discardPendingNotifications(tx: Tx, churchId: string, personId: string) {
    await tx.pendingNotification.deleteMany({ where: { churchId, personId } });
}

/**
 * Job handler (every minute): sends every Person whose quiet window has passed one Notification per kind with the net
 * effect of their pending changes, and erases those changes. Returns how many Notifications it created.
 */
export async function runDueNotifications(now = new Date()): Promise<number> {
    const groups = await db.pendingNotification.groupBy({
        by: ["churchId", "personId", "kind"],
        having: { dueAt: { _max: { lte: now } } },
        orderBy: [{ churchId: "asc" }, { personId: "asc" }, { kind: "asc" }],
        take: DISPATCH_BATCH,
    });
    let created = 0;
    for (const { churchId, personId, kind } of groups) {
        // One group failing (it is retried next run) never holds back the others
        try {
            if (await dispatchGroup(churchId, personId, kind as PendingKind, now)) created += 1;
        } catch (error) {
            logger.error({ err: error, churchId, personId, kind }, "notification dispatch failed");
        }
    }
    await failStalledDeliveries(now);
    return created;
}

/** Records as failed the deliveries whose job was lost before their last attempt could record an outcome. */
async function failStalledDeliveries(now: Date) {
    await db.notificationDelivery.updateMany({
        where: { status: "pending", attempts: { gt: 0 }, updatedAt: { lt: new Date(now.getTime() - STALLED_DELIVERY_MS) } },
        data: { status: "failed", error: "The delivery did not complete" },
    });
}

const assignmentSelect = {
    id: true,
    scheduleId: true,
    positionId: true,
    status: true,
    deletedAt: true,
    declinedPositionName: true,
    link: { select: { personId: true, churchId: true, active: true, consentState: true } },
    schedule: {
        select: {
            status: true,
            deletedAt: true,
            publishedAt: true,
            publishedPositions: true,
            ministry: { select: { name: true } },
            service: {
                select: { churchId: true, name: true, startsAt: true, endsAt: true, timeZone: true, cancelledAt: true, deletedAt: true },
            },
        },
    },
} satisfies Prisma.AssignmentSelect;
type AssignmentRow = Prisma.AssignmentGetPayload<{ select: typeof assignmentSelect }>;
type Told = Prisma.CommunicatedAssignmentGetPayload<object>;
type Church = { name: string; slug: string; defaultLanguage: string; requireConsent: boolean };

/** What is decided for one Assignment: the line of the Notification and how what the Person was told changes. */
type Outcome = {
    /** null: nothing to say (an Assignment removed and added back as it was) */
    item: NotifiedAssignment | null;
    told:
        | { kind: "create"; row: AssignmentRow }
        | { kind: "update"; id: string; row: AssignmentRow }
        | { kind: "delete"; id: string }
        /** The record follows the Assignment that took the told one's place, unchanged */
        | { kind: "move"; id: string; assignmentId: string }
        | null;
};

async function dispatchGroup(churchId: string, personId: string, kind: PendingKind, now: Date): Promise<boolean> {
    return db.$transaction(async (tx) => {
        // Serialises every dispatcher of this Person in the Church (each reads and writes what they were told) and a
        // change extending the window: the rows are read and erased under this lock
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`notifications:${churchId}:${personId}`}))`;
        const locked = await tx.$queryRaw<{ id: string; dueAt: Date; assignmentIds: string[] }[]>`
            SELECT "id", "dueAt", "assignmentIds" FROM "pendingNotification"
            WHERE "churchId" = ${churchId} AND "personId" = ${personId} AND "kind" = ${kind}
            FOR UPDATE`;
        if (!locked.length || locked.some(({ dueAt }) => dueAt.getTime() > now.getTime())) return false;
        await tx.pendingNotification.deleteMany({ where: { id: { in: locked.map(({ id }) => id) } } });

        const church = await tx.church.findFirst({
            where: { id: churchId, active: true, ...notDeleted },
            select: { name: true, slug: true, defaultLanguage: true, requireConsent: true },
        });
        if (!church) return false;
        // A Person awaiting Consent hears only the Consent request: what they would hear is held until they consent
        // (`releaseHeldNotifications`), and dropped if they refuse
        const recipientLink = await tx.link.findUnique({
            where: { personId_churchId: { personId, churchId } },
            select: { consentState: true, guardianName: true, guardianEmail: true },
        });
        // Their own Assignments only: a leader awaiting Consent still hears of others' declines
        if (kind !== "declines" && recipientLink && isAwaitingConsent(church.requireConsent, recipientLink.consentState)) return false;
        // Pending changes are erased whatever happens next: what each Person was told is kept per Assignment
        // (CommunicatedAssignment), so whatever is not sent now (a Person awaiting Consent, hours under review) is
        // found again from the Assignments themselves. A deactivated Church takes no changes while it is so; one that
        // was deactivated during the quiet window announces nothing.
        const assignmentIds = [...new Set(locked.flatMap(({ assignmentIds }) => assignmentIds))];
        // Deleted Assignments too, on purpose (adr-0004: allow-deleted): a Person told about one hears it was removed
        const rows = await tx.assignment.findMany({
            where: { id: { in: assignmentIds }, schedule: { service: { churchId } } },
            select: assignmentSelect,
        });
        const outcomes =
            kind === "declines"
                ? await declineOutcomes(tx, rows, personId)
                : await assignmentOutcomes(tx, church, rows, personId, kind === "cancellation", now);
        const items = outcomes.flatMap(({ item }) => (item ? [item] : []));
        if (!items.length) {
            await recordTold(tx, personId, null, outcomes, now);
            return false;
        }
        items.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.ministry.localeCompare(b.ministry));

        const identity = await effectiveIdentity(personId, tx);
        if (!identity) return false;
        const locale = notificationLocale(identity.language, church.defaultLanguage);
        const content: NotificationContent = { church: { name: church.name, slug: church.slug }, assignments: items };
        const notification = await tx.notification.create({
            data: {
                churchId,
                personId,
                userId: identity.userId,
                kind: kind === "declines" ? "declines" : "assignments",
                locale,
                content,
            },
            select: { id: true },
        });
        await recordTold(tx, personId, notification.id, outcomes, now);
        // A minor's Notification is copied to their Link's Guardian e-mail, in the minor's language; none without one
        const recipients = [
            ...(identity.email ? [{ recipient: "person" as const, address: identity.email }] : []),
            ...(recipientLink?.guardianName && recipientLink.guardianEmail
                ? [{ recipient: "guardian" as const, address: recipientLink.guardianEmail }]
                : []),
        ];
        // Each Assignment it asks an answer for gets a Response link per recipient, tied to the publication it states
        const answerable = outcomes.flatMap(({ item, told }) =>
            item && (item.change === "added" || item.change === "changed") && (told?.kind === "create" || told?.kind === "update")
                ? [told.row]
                : [],
        );
        if (answerable.length && recipients.length) {
            await tx.responseLink.createMany({
                data: recipients.flatMap(({ recipient }) =>
                    answerable.map((row) => ({
                        assignmentId: row.id,
                        personId,
                        recipient,
                        notificationId: notification.id,
                        publishedAt: row.schedule.publishedAt!,
                        expiresAt: row.schedule.service.endsAt!,
                    })),
                ),
            });
        }
        if (recipients.length) {
            const deliveries = await tx.notificationDelivery.createManyAndReturn({
                data: recipients.map(({ recipient, address }) => ({
                    notificationId: notification.id,
                    channel: "email",
                    address: address.toLowerCase(),
                    recipient,
                })),
                select: { id: true },
            });
            await enqueueMany(
                "notification.deliver",
                deliveries.map(({ id }) => ({ deliveryId: id })),
                transactionJobOptions(tx),
            );
        }
        return true;
    });
}

/** Writes what the Person was told by this Notification, Assignment by Assignment. */
async function recordTold(tx: Tx, personId: string, notificationId: string | null, outcomes: readonly Outcome[], now: Date) {
    const state = (row: AssignmentRow, notificationId: string) => ({
        assignmentId: row.id,
        startsAt: row.schedule.service.startsAt!,
        endsAt: row.schedule.service.endsAt!,
        positionId: row.positionId,
        status: row.status,
        notificationId,
        communicatedAt: now,
    });
    const deleted = outcomes.flatMap(({ told }) => (told?.kind === "delete" ? [told.id] : []));
    if (deleted.length) await tx.communicatedAssignment.deleteMany({ where: { id: { in: deleted } } });
    // Moves and updates write each row's own values: one statement per row, a handful per Notification
    for (const { told } of outcomes) {
        if (told?.kind === "move")
            await tx.communicatedAssignment.update({ where: { id: told.id }, data: { assignmentId: told.assignmentId } });
    }
    if (!notificationId) return;
    for (const { told } of outcomes) {
        if (told?.kind === "update")
            await tx.communicatedAssignment.update({ where: { id: told.id }, data: state(told.row, notificationId) });
    }
    const created = outcomes.flatMap(({ told }) => (told?.kind === "create" ? [{ ...state(told.row, notificationId), personId }] : []));
    if (created.length) await tx.communicatedAssignment.createMany({ data: created });
}

/** Whether the Person may hear about this Assignment as it stands now. */
function announceable(row: AssignmentRow, personId: string, church: Church, now: Date): boolean {
    const { schedule, link } = row;
    const { service } = schedule;
    return (
        !row.deletedAt &&
        row.status !== "declined" &&
        link !== null &&
        link.personId === personId &&
        link.active &&
        // A Person awaiting Consent hears only the Consent request; their Assignments stay untold until they consent
        !isAwaitingConsent(church.requireConsent, link.consentState) &&
        !schedule.deletedAt &&
        schedule.status === "published" &&
        !service.deletedAt &&
        !service.cancelledAt &&
        service.startsAt !== null &&
        service.endsAt !== null &&
        service.endsAt.getTime() > now.getTime()
    );
}

/** The Assignment as it stands, in a Notification's words. */
function stated(row: AssignmentRow, change: AssignmentChange, told?: Told): NotifiedAssignment {
    const { schedule } = row;
    const { service } = schedule;
    const startsAt = (told?.startsAt ?? service.startsAt)!;
    const endsAt = (told?.endsAt ?? service.endsAt)!;
    return {
        assignmentId: row.id,
        service: service.name,
        ministry: schedule.ministry.name,
        position: communicatedPositionName(schedule.publishedPositions, told?.positionId ?? row.positionId),
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        timeZone: service.timeZone,
        change,
    };
}

/** Whether what the Person was told differs from the Assignment now: hours, Position or a new confirmation asked. */
function differs(told: Told, row: AssignmentRow): boolean {
    const { service } = row.schedule;
    return (
        told.startsAt.getTime() !== service.startsAt!.getTime() ||
        told.endsAt.getTime() !== service.endsAt!.getTime() ||
        told.positionId !== row.positionId ||
        (told.status === "confirmed" && row.status === "pending")
    );
}

function changedItem(told: Told, row: AssignmentRow): NotifiedAssignment {
    const before = stated(row, "changed", told);
    return {
        ...stated(row, "changed"),
        previous: { position: before.position, startsAt: before.startsAt, endsAt: before.endsAt },
    };
}

/**
 * The net effect of a Person's pending changes against what they were last told. A told Assignment that is gone is
 * removed, unless another of theirs in the same Schedule took its place (removed and added back): that one is compared
 * instead. With `cancellation`, a told Assignment whose Service was cancelled or whose Schedule was removed is gone.
 */
async function assignmentOutcomes(
    tx: Tx,
    church: Church,
    rows: readonly AssignmentRow[],
    personId: string,
    cancellation: boolean,
    now: Date,
): Promise<Outcome[]> {
    const toldRows = await tx.communicatedAssignment.findMany({ where: { personId, assignmentId: { in: rows.map(({ id }) => id) } } });
    const toldOf = new Map(toldRows.map((told) => [told.assignmentId, told]));
    const outcomes: Outcome[] = [];

    if (cancellation) {
        for (const row of rows) {
            const told = toldOf.get(row.id);
            const { schedule } = row;
            const cancelled = schedule.service.cancelledAt !== null;
            // Reopened before this went out: the republication tells them again
            if (!told || !(cancelled || row.deletedAt || schedule.deletedAt)) continue;
            outcomes.push({ item: stated(row, cancelled ? "cancelled" : "removed", told), told: { kind: "delete", id: told.id } });
        }
        return outcomes;
    }

    const current = rows.filter((row) => announceable(row, personId, church, now));
    const untold = current.filter(({ id }) => !toldOf.has(id));
    const paired = new Set<string>();
    for (const row of rows) {
        const told = toldOf.get(row.id);
        if (!told) continue;
        if (current.includes(row)) {
            if (differs(told, row)) outcomes.push({ item: changedItem(told, row), told: { kind: "update", id: told.id, row } });
            continue;
        }
        // Its Service cancelled since they were told (a cancellation held while they awaited Consent)
        const { schedule } = row;
        if (schedule.service.cancelledAt && !row.deletedAt && !schedule.deletedAt && row.status !== "declined") {
            outcomes.push({ item: stated(row, "cancelled", told), told: { kind: "delete", id: told.id } });
            continue;
        }
        const gone = (row.deletedAt || schedule.deletedAt) && row.status !== "declined";
        if (!gone) continue;
        const replacement =
            untold.find((other) => !paired.has(other.id) && other.scheduleId === row.scheduleId && other.positionId === told.positionId) ??
            untold.find((other) => !paired.has(other.id) && other.scheduleId === row.scheduleId);
        if (replacement) {
            paired.add(replacement.id);
            outcomes.push(
                differs(told, replacement)
                    ? { item: changedItem(told, replacement), told: { kind: "update", id: told.id, row: replacement } }
                    : { item: null, told: { kind: "move", id: told.id, assignmentId: replacement.id } },
            );
            continue;
        }
        outcomes.push({ item: stated(row, "removed", told), told: { kind: "delete", id: told.id } });
    }
    for (const row of untold) {
        if (!paired.has(row.id)) outcomes.push({ item: stated(row, "added"), told: { kind: "create", row } });
    }
    return outcomes;
}

/** The declines a leader hears about: still declined, by someone else, in a Service that still stands. */
async function declineOutcomes(tx: Tx, rows: readonly AssignmentRow[], recipientId: string): Promise<Outcome[]> {
    const standing = rows.filter(({ deletedAt, status, link, schedule: { deletedAt: scheduleDeletedAt, service } }) =>
        Boolean(
            !deletedAt &&
            status === "declined" &&
            link &&
            link.personId !== recipientId &&
            !scheduleDeletedAt &&
            !service.deletedAt &&
            !service.cancelledAt &&
            service.startsAt &&
            service.endsAt,
        ),
    );
    const decliners = await effectiveIdentities(
        standing.map(({ link }) => link!.personId),
        tx,
    );
    const outcomes: Outcome[] = [];
    for (const row of standing) {
        const decliner = decliners.get(row.link!.personId);
        if (!decliner) continue;
        const item = stated(row, "declined");
        outcomes.push({
            item: { ...item, position: row.declinedPositionName ?? item.position, person: decliner.name },
            told: null,
        });
    }
    return outcomes;
}

/** The Person's language, else the Church's default, else the Instance's. */
export function notificationLocale(personLanguage: string | null, churchLanguage: string): Locale {
    if (personLanguage && isLocale(personLanguage)) return personLanguage;
    return isLocale(churchLanguage) ? churchLanguage : env.APP_DEFAULT_LOCALE;
}

/** One Consent or Privacy notice Notification: to whom it goes, where, and the link the e-mail carries. */
export type PrivacyNotificationInput = {
    personId: string;
    kind: PrivacyNotificationKind;
    /** The login that sees it in the app; null: none (no login, or a minor, whose Guardian holds their Consent) */
    userId: string | null;
    /** The Person's own language, if any */
    language: string | null;
    /** The e-mail it goes to: the Person's, or a minor's Guardian's */
    address: string;
    recipient: NotificationRecipient;
    /** The page the e-mail opens (a Consent link carries its token: it stays in the delivery job, never stored) */
    url: string;
    minor?: boolean;
    /** `privacyNotice`: the Church's summary of what changed */
    summary?: string;
};

/**
 * Records, in the transaction of the change, the Consent requests, consent confirmations and Privacy notice changes
 * of a Church: one Notification per Person, sent at once, in the app for a login and by e-mail with its delivery
 * recorded. Recipients and links are the caller's, unchanged.
 */
export async function recordPrivacyNotifications(
    tx: Tx,
    church: { id: string; name: string; slug: string; defaultLanguage: string },
    inputs: readonly PrivacyNotificationInput[],
) {
    if (!inputs.length) return;
    const rows = inputs.map((input) => ({
        churchId: church.id,
        personId: input.personId,
        userId: input.userId,
        kind: input.kind,
        locale: notificationLocale(input.language, church.defaultLanguage),
        content: {
            church: { name: church.name, slug: church.slug },
            assignments: [],
            ...(input.minor !== undefined && { minor: input.minor }),
            ...(input.summary !== undefined && { summary: input.summary }),
        } satisfies NotificationContent,
    }));
    // Every Person once per call (each caller lists a Person once): their Notification is found by their id
    const urlOf = new Map(inputs.map(({ personId, url }) => [personId, url]));
    if (urlOf.size !== inputs.length) throw new Error("A Person is listed twice in one call");
    const created = await tx.notification.createManyAndReturn({ data: rows, select: { id: true, personId: true } });
    const notificationOf = new Map(created.map(({ id, personId }) => [personId, id]));
    const deliveries = await tx.notificationDelivery.createManyAndReturn({
        data: inputs.map((input) => ({
            notificationId: notificationOf.get(input.personId)!,
            channel: "email",
            address: input.address.toLowerCase(),
            recipient: input.recipient,
        })),
        select: { id: true, notification: { select: { personId: true } } },
    });
    await enqueueMany(
        "notification.deliver",
        deliveries.map(({ id, notification }) => ({ deliveryId: id, url: urlOf.get(notification.personId!)! })),
        transactionJobOptions(tx),
    );
}

const deliverySelect = {
    status: true,
    attempts: true,
    address: true,
    recipient: true,
    notificationId: true,
    notification: {
        select: {
            churchId: true,
            personId: true,
            userId: true,
            kind: true,
            locale: true,
            content: true,
            church: { select: { slug: true, ...contactSelect } },
        },
    },
} satisfies Prisma.NotificationDeliverySelect;
type DeliveryRow = Prisma.NotificationDeliveryGetPayload<{ select: typeof deliverySelect }>;

/** The e-mail of one delivery, as it goes out now: its template, address, language and texts. */
async function emailOf(delivery: DeliveryRow, url: string | undefined): Promise<EmailJob> {
    const { notification } = delivery;
    const locale: Locale = isLocale(notification.locale) ? notification.locale : env.APP_DEFAULT_LOCALE;
    const content = notificationContentSchema.parse(notification.content);
    const kind = notificationKindSchema.parse(notification.kind);
    const identity = notification.personId ? await effectiveIdentity(notification.personId) : null;
    const name = identity?.name ?? "";
    const church = content.church.name;
    const to = delivery.address;
    if (isPrivacyKind(kind)) {
        const footer = {
            privacyUrl: `${env.NEXT_PUBLIC_APP_URL}/${notification.church.slug}/privacy`,
            contact: contactFromColumns(notification.church),
        };
        const target = url ?? myChurchUrl(notification.churchId);
        if (kind === "privacyNotice")
            return {
                template: "privacy-notice-changed",
                to,
                locale,
                props: { church, summary: content.summary ?? "", url: target, ...footer },
            };
        return {
            template: kind === "consentRequest" ? "consent-request" : "consent-confirmation",
            to,
            locale,
            props: { name, minor: content.minor ?? false, church, url: target, ...footer },
        };
    }
    const links = await db.responseLink.findMany({
        where: { notificationId: delivery.notificationId, recipient: delivery.recipient },
        select: { id: true, assignmentId: true },
    });
    const linkOf = new Map(links.map(({ id, assignmentId }) => [assignmentId, id]));
    const guardian = delivery.recipient === "guardian";
    return {
        template: kind,
        to,
        locale,
        props: {
            name,
            church,
            guardian,
            items: content.assignments.map((item) => {
                const link = linkOf.get(item.assignmentId);
                return link ? { ...item, responseUrl: responseLinkUrl(link) } : item;
            }),
            // The app link is the login's own: never in the Guardian's copy
            url:
                notification.userId && !guardian
                    ? `${env.NEXT_PUBLIC_APP_URL}/${content.church.slug}${kind === "declines" ? "/schedules" : ""}`
                    : null,
        },
    };
}

/** The e-mail a queued delivery job sends, as the worker would build it now (null: no such delivery). */
export async function notificationEmailOf({ deliveryId, url }: JobPayloads["notification.deliver"]): Promise<EmailJob | null> {
    const delivery = await db.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
    return delivery ? emailOf(delivery, url) : null;
}

export type DeliveryOutcome = "sent" | "failed" | "skipped";

/**
 * Job handler: sends one channel of a Notification. A provider error is rethrown for the queue to retry, until the
 * last attempt records the delivery as failed with that error. A delivery no longer pending is skipped (idempotent).
 */
export async function deliverNotification({ deliveryId, url }: JobPayloads["notification.deliver"]): Promise<DeliveryOutcome> {
    const delivery = await db.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
    if (!delivery || delivery.status !== "pending") return "skipped";
    // Counted before anything else can fail, so the last attempt is always the one that records the failure
    const attempt = delivery.attempts + 1;
    const claimed = await db.notificationDelivery.updateMany({
        where: { id: deliveryId, status: "pending", attempts: delivery.attempts },
        data: { attempts: attempt },
    });
    if (!claimed.count) return "skipped";
    try {
        if (!emailConfigured()) throw new Error("SMTP is not configured");
        const email = await emailOf(delivery, url);
        const { subject, element } = await buildEmail(email.template, email.locale, email.props as never);
        await deliverEmail({ to: email.to, locale: email.locale, subject, element });
        await db.notificationDelivery.update({ where: { id: deliveryId }, data: { status: "sent", sentAt: new Date(), error: null } });
        return "sent";
    } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
        const last = attempt >= MAX_DELIVERY_ATTEMPTS;
        await db.notificationDelivery.update({ where: { id: deliveryId }, data: { error: message, ...(last && { status: "failed" }) } });
        if (last) return "failed";
        // The provider's message may quote the address: it stays in the delivery, never in the job's logs (no cause)
        // eslint-disable-next-line preserve-caught-error -- the cause would carry the address into the logs
        throw new Error("The e-mail provider did not accept the Notification; it will be retried");
    }
}

/** How long a Notification is kept, read or not (its in-app copy and its Delivery log entries). */
export const NOTIFICATION_RETENTION_DAYS = 90;

/** The person's own in-app Notifications: theirs by login, in Churches that are not deleted or deactivated. */
const mine = (actor: Actor) => ({ userId: actor.userId, church: { ...notDeleted, active: true } }) satisfies Prisma.NotificationWhereInput;

const myNotificationSelect = {
    id: true,
    kind: true,
    content: true,
    readAt: true,
    createdAt: true,
    church: { select: { id: true, slug: true, name: true } },
} satisfies Prisma.NotificationSelect;

function toMyNotification(row: Prisma.NotificationGetPayload<{ select: typeof myNotificationSelect }>): MyNotification {
    const content = notificationContentSchema.parse(row.content);
    return {
        id: row.id,
        kind: notificationKindSchema.parse(row.kind),
        church: row.church,
        assignments: content.assignments,
        summary: content.summary ?? null,
        readAt: row.readAt,
        createdAt: row.createdAt,
    };
}

/** A page of the signed-in person's Notifications across their Churches, newest first. */
export async function listMyNotifications(actor: Actor, query: MyNotificationsQuery): Promise<Paginated<MyNotification>> {
    const where: Prisma.NotificationWhereInput = {
        ...mine(actor),
        ...(query.unread !== undefined && { readAt: query.unread ? null : { not: null } }),
    };
    const [rows, total] = await Promise.all([
        db.notification.findMany({
            where,
            select: myNotificationSelect,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            ...toPrismaPage(query),
        }),
        db.notification.count({ where }),
    ]);
    return { data: rows.map(toMyNotification), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

/** How many of the signed-in person's Notifications are unread (the bell's count). */
export async function countUnreadNotifications(actor: Actor): Promise<{ unread: number }> {
    return { unread: await db.notification.count({ where: { ...mine(actor), readAt: null } }) };
}

/** Marks one of the signed-in person's Notifications as read (already read: unchanged). */
export async function markNotificationRead(actor: Actor, id: string): Promise<MyNotification> {
    const where = { ...mine(actor), id };
    await db.notification.updateMany({ where: { ...where, readAt: null }, data: { readAt: new Date() } });
    const row = await db.notification.findFirst({ where, select: myNotificationSelect });
    if (!row) throw ApiError.notFound("Notification not found", "NOTIFICATION_NOT_FOUND");
    return toMyNotification(row);
}

/** Marks every unread Notification of the signed-in person as read. */
export async function markAllNotificationsRead(actor: Actor): Promise<{ updated: number }> {
    const { count } = await db.notification.updateMany({ where: { ...mine(actor), readAt: null }, data: { readAt: new Date() } });
    return { updated: count };
}

/** Maintenance: erases Notifications older than the retention period, with their deliveries. Returns how many. */
export async function expireNotifications(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60_000);
    const { count } = await db.notification.deleteMany({ where: { createdAt: { lt: before } } });
    return count;
}

// Notifications (GLOSSARY.md): written with the change that causes them (ADR 0008), grouped per Person and Church
// after a quiet window, then delivered per channel by background jobs that record the outcome.
import { render } from "@react-email/render";
import { createTranslator } from "next-intl";
import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { effectiveIdentities, effectiveIdentity, effectiveNames } from "@/features/persons/service";
import { contactFromColumns, contactSelect } from "@/features/privacy/contact";
import { responseLinkUrl } from "@/features/response-links/token";
import { stopRemindersPostUrl, stopRemindersUrl } from "./stop-token";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { communicatedPositionName } from "@/features/schedules/schemas";
import { standaloneVerse } from "@/features/welcome-phrases/service";
import { messagesFor } from "@/i18n/messages";
import { applyAssignmentNotification, isNewerState, lockNotificationRecipient } from "./assignment-state";
import { deliverEvolutionNotification, expireEvolutionReceipts } from "./evolution-delivery";
import { CONFIRMATION_WINDOW_MS } from "./whatsapp-attempt";
import { isLocale, type Locale } from "@/i18n/config";
import { ministryNotes, notificationLocale, recordInAppDeliveries, writeNotification } from "./send";
import { deliverMetaNotification, isMetaAttempt } from "./meta-delivery";
import { countingWhatsAppCopy } from "./whatsapp-recipient";
import { welcomeSubjectOf } from "./welcome-subject";
import { db, notDeleted } from "@/lib/db";
import { type EmailJob, deliverEmail, emailConfigured } from "@/lib/email";
import { buildEmail } from "@/lib/email/templates";
import { env } from "@/lib/env";
import { enqueue, enqueueMany, transactionJobOptions } from "@/lib/jobs";
import { ResendSendError } from "@/lib/integrations/resend/client";
import { logger } from "@/lib/logger";
import type { Actor } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { consumeRateLimit } from "@/lib/rate-limit";
import type { JobPayloads } from "@/lib/jobs/definitions";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import {
    type AssignmentChange,
    type DeliveryLogEntry,
    type DeliveryLogQuery,
    type MyNotification,
    type ResendResult,
    type MyNotificationsQuery,
    type PersonNotificationExport,
    type NotificationContent,
    type NotifiedAssignment,
    type NotificationRecipient,
    type PrivacyNotificationKind,
    MAX_DELIVERY_ATTEMPTS,
    DELIVERY_STATUSES,
    NOTIFICATION_CHANNELS,
    PRIVACY_NOTIFICATION_KINDS,
    SWAP_NOTIFICATION_KINDS,
    isPrivacyKind,
    isLeaderKind,
    isSwapKind,
    LEADER_NOTIFICATION_KINDS,
    isResendableKind,
    isReminderKind,
    myChurchPath,
    notificationContentSchema,
    notificationKindSchema,
    type NotifiedSwap,
    type StoredNotifiedSwap,
    whatsAppAttemptStatusSchema,
    churchExportPath,
    emailDeliveryStatusSchema,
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
 * window), `cancellation` (a cancelled Service or removed Schedule: at once), and, to the Ministry's leaders after the
 * quiet window, `declines` and `kept` (an Assignment kept over an Unavailability its Person declared). A leader's
 * `declines` and `kept` share one window and go out together.
 */
type PendingKind = "assignments" | "cancellation" | "declines" | "kept";

/** The kinds that share a window with this one (and are dispatched with it). */
const windowKinds = (kind: PendingKind): PendingKind[] => (kind === "declines" || kind === "kept" ? ["declines", "kept"] : [kind]);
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
            // eslint-disable-next-line advenia/no-query-in-loop -- each row keeps its own remaining ids
            if (remaining.length) await tx.pendingNotification.update({ where: { id: row.id }, data: { assignmentIds: remaining } });
            else emptied.push(row.id);
        }
        if (emptied.length) await tx.pendingNotification.deleteMany({ where: { id: { in: emptied } } });
    } else {
        await tx.pendingNotification.updateMany({
            where: { churchId, personId: { in: personIds }, kind: { in: windowKinds(kind) } },
            data: { dueAt },
        });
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
 * Records, in the transaction that saves a person's own Unavailability, that these leaders (or Church administrators)
 * must hear about these Assignments of theirs kept over it: in the leaders' window shared with declines. One declined
 * meanwhile is reported only as a decline.
 */
export async function recordKeptNotifications(tx: Tx, churchId: string, entries: readonly PendingEntry[], now = new Date()) {
    await recordPending(tx, churchId, "kept", entries, now);
}

/** Removes `assignmentIds` from matching `PendingNotification` rows and drops any row left empty. */
async function stripAssignmentIdsFromPending(
    tx: Tx,
    assignmentIds: readonly string[],
    scope: { kind: PendingKind } | { churchId: string },
) {
    if (!assignmentIds.length) return;
    const ids = [...assignmentIds];
    if ("kind" in scope) {
        await tx.$executeRaw`
            UPDATE "pendingNotification"
            SET "assignmentIds" = ARRAY(SELECT id FROM unnest("assignmentIds") AS id WHERE id <> ALL(${ids}::TEXT[])),
                "updatedAt" = now()
            WHERE "kind" = ${scope.kind} AND "assignmentIds" && ${ids}::TEXT[]`;
        await tx.pendingNotification.deleteMany({ where: { kind: scope.kind, assignmentIds: { isEmpty: true } } });
    } else {
        await tx.$executeRaw`
            UPDATE "pendingNotification"
            SET "assignmentIds" = ARRAY(SELECT id FROM unnest("assignmentIds") AS id WHERE id <> ALL(${ids}::TEXT[])),
                "updatedAt" = now()
            WHERE "churchId" = ${scope.churchId} AND "assignmentIds" && ${ids}::TEXT[]`;
        await tx.pendingNotification.deleteMany({ where: { churchId: scope.churchId, assignmentIds: { isEmpty: true } } });
    }
}

/**
 * Takes Assignments out of the kept intents still waiting, for every leader: the Unavailability that covered them was
 * deleted or narrowed within the window, so nobody hears of them. Called in the transaction of that change.
 */
export async function withdrawKeptNotifications(tx: Tx, assignmentIds: readonly string[]) {
    await stripAssignmentIdsFromPending(tx, assignmentIds, { kind: "kept" });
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

/** A newly confirmed Assignment created by accepting a Swap or Handover. */
export type AcceptedAssignmentHandoff = {
    assignmentId: string;
    personId: string;
    startsAt: Date;
    endsAt: Date;
    positionId: string;
    /** Null for the accepter (acknowledged directly in-app); the requester's `swapAccepted` Notification id for a Swap */
    notificationId: string | null;
};

/**
 * Hands off Reminders, quiet-window pending edits and `CommunicatedAssignment` state inside a Swap or Handover
 * acceptance transaction: acquires the per-Person notification locks in deterministic order, removes the replaced
 * Assignment(s)' `CommunicatedAssignment` rows, strips their ids from any open `PendingNotification` rows, and
 * inserts `CommunicatedAssignment` (`status = "confirmed"`, `communicatedAt = now`) for each newly created Assignment.
 */
export async function handoffAcceptedAssignments(
    tx: Tx,
    churchId: string,
    {
        removedAssignmentIds,
        created,
        partyPersonIds,
        now,
    }: {
        removedAssignmentIds: readonly string[];
        created: readonly AcceptedAssignmentHandoff[];
        partyPersonIds: readonly string[];
        now: Date;
    },
): Promise<void> {
    const sortedPersonIds = [...new Set(partyPersonIds)].toSorted();
    for (const personId of sortedPersonIds) {
        // eslint-disable-next-line advenia/no-query-in-loop -- one advisory lock per party in deterministic order
        await lockNotificationRecipient(tx, churchId, personId);
    }
    if (removedAssignmentIds.length) {
        await tx.communicatedAssignment.deleteMany({ where: { assignmentId: { in: [...removedAssignmentIds] } } });
        await stripAssignmentIdsFromPending(tx, removedAssignmentIds, { churchId });
    }
    if (created.length) {
        await tx.communicatedAssignment.createMany({
            data: created.map((entry) => ({
                assignmentId: entry.assignmentId,
                personId: entry.personId,
                startsAt: entry.startsAt,
                endsAt: entry.endsAt,
                positionId: entry.positionId,
                status: "confirmed",
                notificationId: entry.notificationId,
                communicatedAt: now,
            })),
        });
    }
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
    const seen = new Set<string>();
    for (const group of groups) {
        const { churchId, personId } = group;
        // Kinds sharing a window go out together, under the first one's name
        const kind = windowKinds(group.kind as PendingKind)[0]!;
        const key = `${churchId}:${personId}:${kind}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // One group failing (it is retried next run) never holds back the others
        try {
            if (await dispatchGroup(churchId, personId, kind, now)) created += 1;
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
        where: {
            channel: "email",
            status: "pending",
            attempts: { gt: 0 },
            updatedAt: { lt: new Date(now.getTime() - STALLED_DELIVERY_MS) },
        },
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
            ministryId: true,
            ministry: { select: { name: true, note: true } },
            service: {
                select: {
                    churchId: true,
                    name: true,
                    localDate: true,
                    startsAt: true,
                    endsAt: true,
                    timeZone: true,
                    cancelledAt: true,
                    deletedAt: true,
                },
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

/** The rows a Notification states, by its items. */
const statedRows = (rows: readonly AssignmentRow[], items: readonly NotifiedAssignment[]) => {
    const stated = new Set(items.map(({ assignmentId }) => assignmentId));
    return rows.filter(({ id }) => stated.has(id));
};

async function dispatchGroup(churchId: string, personId: string, kind: PendingKind, now: Date): Promise<boolean> {
    return db.$transaction(async (tx) => {
        // Serialises every dispatcher of this Person in the Church (each reads and writes what they were told) and a
        // change extending the window: the rows are read and erased under this lock
        await lockNotificationRecipient(tx, churchId, personId);
        const locked = await tx.$queryRaw<{ id: string; kind: PendingKind; dueAt: Date; assignmentIds: string[] }[]>`
            SELECT "id", "kind", "dueAt", "assignmentIds" FROM "pendingNotification"
            WHERE "churchId" = ${churchId} AND "personId" = ${personId} AND "kind" = ANY(${windowKinds(kind)}::TEXT[])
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
        // Their own Assignments only: a leader awaiting Consent still hears of others' declines and kept Assignments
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
        const idsOf = (of: PendingKind) => new Set(locked.flatMap((row) => (row.kind === of ? row.assignmentIds : [])));
        const outcomes =
            kind === "declines"
                ? await leaderOutcomes(tx, rows, { declined: idsOf("declines"), kept: idsOf("kept") }, personId, now)
                : await assignmentOutcomes(tx, church, rows, personId, kind === "cancellation", now);
        if (kind === "declines") await deferUnderReview(tx, churchId, personId, rows, idsOf("kept"), now);
        const items = outcomes.flatMap(({ item }) => (item ? [item] : []));
        if (!items.length) {
            await recordTold(tx, personId, null, outcomes, now);
            return false;
        }
        items.sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? "") || a.ministry.localeCompare(b.ministry));

        const identity = await effectiveIdentity(personId, tx);
        if (!identity) return false;
        // Each Assignment it asks an answer for gets a Response link, tied to the publication it states
        const answerable = outcomes.flatMap(({ item, told }) =>
            item && (item.change === "added" || item.change === "changed") && (told?.kind === "create" || told?.kind === "update")
                ? [told.row]
                : [],
        );
        const notes = kind === "declines" ? [] : ministryNotes(answerable.map(({ schedule }) => schedule.ministry));
        const notification = await writeNotification(tx, {
            churchId,
            identity,
            guardian: recipientLink,
            kind:
                kind !== "declines" ? "assignments" : items.some(({ change }) => change === "declined") ? "declines" : "unavailabilityKept",
            locale: notificationLocale(identity.language, church.defaultLanguage),
            content: { church: { name: church.name, slug: church.slug }, assignments: items, ...(notes.length ? { notes } : {}) },
            ministryIds: statedRows(rows, items).map(({ schedule }) => schedule.ministryId),
            answerable,
        });
        await recordNotificationStates(tx, personId, notification, outcomes, now);
        return true;
    });
}

/** A WhatsApp submission waits for qualifying delivery before changing the communicated state. */
async function recordNotificationStates(
    tx: Tx,
    personId: string,
    notification: { id: string; whatsapp: boolean },
    outcomes: readonly Outcome[],
    now: Date,
) {
    if (!notification.whatsapp) return recordTold(tx, personId, notification.id, outcomes, now);
    const previousIds = outcomes.flatMap(({ told }) => (told && told.kind !== "create" ? [told.id] : []));
    const previous = await tx.communicatedAssignment.findMany({
        where: { id: { in: previousIds } },
        select: { id: true, assignmentId: true, startsAt: true, endsAt: true, positionId: true, status: true },
    });
    const byId = new Map(previous.map((row) => [row.id, row]));
    const snapshots = outcomes.flatMap(({ told }): Prisma.NotificationAssignmentStateCreateManyInput[] => {
        if (!told || told.kind === "move") return [];
        const before = told.kind === "create" ? undefined : byId.get(told.id);
        const base = { notificationId: notification.id, createdAt: now };
        if (told.kind === "delete") return before ? [{ ...base, assignmentId: before.assignmentId }] : [];
        const {
            id,
            positionId,
            status,
            schedule: { service },
        } = told.row;
        return [
            {
                ...base,
                assignmentId: id,
                positionId,
                status,
                startsAt: service.startsAt,
                endsAt: service.endsAt,
                replacesAssignmentId: before && before.assignmentId !== id ? before.assignmentId : null,
            },
        ];
    });
    if (snapshots.length) await tx.notificationAssignmentState.createMany({ data: snapshots });
    await recordTold(
        tx,
        personId,
        null,
        outcomes.filter(({ told }) => told?.kind === "move"),
        now,
    );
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
            // eslint-disable-next-line advenia/no-query-in-loop -- each row moves to its own Assignment
            await tx.communicatedAssignment.update({ where: { id: told.id }, data: { assignmentId: told.assignmentId } });
    }
    if (!notificationId) return;
    for (const { told } of outcomes) {
        if (told?.kind === "update")
            // eslint-disable-next-line advenia/no-query-in-loop -- each row records its own values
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

/**
 * What a leader hears about others' Assignments: those declined (still declined, in a Service that still stands) and
 * those kept over an Unavailability (still Pending or Confirmed in a published Schedule, on an active Link, in a
 * Service neither cancelled nor ended). One kept and then declined is told only as declined. Never the reason.
 */
/**
 * The kept Assignments a leader can't hear of yet, their Service's hours under review (a Notification states the
 * hours): waiting again, a window at a time, until the hours resolve or the date passes everywhere.
 */
async function deferUnderReview(
    tx: Tx,
    churchId: string,
    recipientId: string,
    rows: readonly AssignmentRow[],
    kept: ReadonlySet<string>,
    now: Date,
) {
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const waiting = rows.filter(
        ({ id, deletedAt, status, link, schedule: { service, ...schedule } }) =>
            kept.has(id) &&
            !deletedAt &&
            (status === "pending" || status === "confirmed") &&
            link?.active === true &&
            link.personId !== recipientId &&
            schedule.status === "published" &&
            !schedule.deletedAt &&
            !service.deletedAt &&
            !service.cancelledAt &&
            (service.startsAt === null || service.endsAt === null) &&
            service.localDate >= yesterday,
    );
    if (waiting.length)
        await recordPending(tx, churchId, "kept", [{ personId: recipientId, assignmentIds: waiting.map(({ id }) => id) }], now);
}

async function leaderOutcomes(
    tx: Tx,
    rows: readonly AssignmentRow[],
    ids: { declined: ReadonlySet<string>; kept: ReadonlySet<string> },
    recipientId: string,
    now: Date,
): Promise<Outcome[]> {
    const others = rows.filter(
        ({ id, deletedAt, link, schedule }) =>
            !deletedAt &&
            link !== null &&
            link.personId !== recipientId &&
            !schedule.deletedAt &&
            !schedule.service.deletedAt &&
            !schedule.service.cancelledAt &&
            schedule.service.startsAt !== null &&
            schedule.service.endsAt !== null &&
            (ids.declined.has(id) || ids.kept.has(id)),
    );
    const changeOf = ({ id, status, link, schedule }: AssignmentRow): AssignmentChange | null => {
        if (status === "declined") return ids.declined.has(id) ? "declined" : null;
        const live = schedule.status === "published" && link!.active && schedule.service.endsAt!.getTime() > now.getTime();
        return ids.kept.has(id) && live && (status === "pending" || status === "confirmed") ? "kept" : null;
    };
    const told = others.flatMap((row) => {
        const change = changeOf(row);
        return change ? [{ row, change }] : [];
    });
    const people = await effectiveIdentities(
        told.map(({ row }) => row.link!.personId),
        tx,
    );
    return told.flatMap(({ row, change }) => {
        const person = people.get(row.link!.personId);
        if (!person) return [];
        const item = stated(row, change);
        const position = change === "declined" ? (row.declinedPositionName ?? item.position) : item.position;
        return [{ item: { ...item, position, person: person.name }, told: null }];
    });
}

/** One Consent or Privacy notice Notification: to whom it goes, where, and the link the e-mail carries. */
export type PrivacyNotificationInput = {
    personId: string;
    kind: PrivacyNotificationKind;
    /** The login that sees it in the app; null: none (no login, or a minor, whose Guardian holds their Consent) */
    userId: string | null;
    /** The Person's own language, if any */
    language: string | null;
    /** The e-mail it goes to: the Person's, or a minor's Guardian's; null: no e-mail copy */
    address: string | null;
    recipient: NotificationRecipient;
    /** The page the e-mail opens (a Consent link carries its token: it stays in the delivery job, never stored) */
    url: string;
    /** The page a WhatsApp copy opens; set only when the caller found the recipient eligible for WhatsApp */
    whatsAppUrl?: string;
    minor?: boolean;
    /** `privacyNotice`: the Church's summary of what changed */
    summary?: string;
};

/**
 * Records, in the transaction of the change, the Consent requests, consent confirmations and Privacy notice changes
 * of a Church: one Notification per Person, sent at once, in the app for a login, by e-mail and, when the caller gives
 * a WhatsApp link, on WhatsApp, each with its delivery recorded. Recipients and links are the caller's, unchanged.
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
    if (new Set(inputs.map(({ personId }) => personId)).size !== inputs.length) throw new Error("A Person is listed twice in one call");
    // A new Consent request voids the former one's token: its WhatsApp copies still waiting (a first attempt or a
    // scheduled retry) never go out. A claimed attempt has left `pending` and is not touched.
    const requested = inputs.flatMap(({ kind, personId }) => (kind === "consentRequest" ? [personId] : []));
    if (requested.length)
        await tx.notificationDelivery.updateMany({
            where: {
                channel: "whatsapp",
                status: "pending",
                notification: { churchId: church.id, kind: "consentRequest", personId: { in: requested } },
            },
            data: { status: "failed", error: "superseded" },
        });
    const created = await tx.notification.createManyAndReturn({
        data: rows,
        select: { id: true, personId: true, userId: true, createdAt: true },
    });
    await recordInAppDeliveries(
        tx,
        created.filter(({ userId }) => userId !== null),
    );
    const notificationOf = new Map(created.map(({ id, personId }) => [personId, id]));
    const copies = inputs.flatMap((input) =>
        [
            ...(input.address
                ? [{ channel: "email" as const, address: input.address.toLowerCase(), recipient: input.recipient, url: input.url }]
                : []),
            // The destination is resolved and rechecked when the job runs
            ...(input.whatsAppUrl
                ? [{ channel: "whatsapp" as const, address: null, recipient: input.recipient, url: input.whatsAppUrl }]
                : []),
        ].map((copy) => ({ ...copy, notificationId: notificationOf.get(input.personId)! })),
    );
    if (!copies.length) return;
    const deliveries = await tx.notificationDelivery.createManyAndReturn({
        data: copies.map(({ url: _url, ...copy }) => copy),
        select: { id: true, channel: true, notificationId: true },
    });
    const urlOf = new Map(copies.map(({ notificationId, channel, url }) => [`${notificationId}:${channel}`, url]));
    await enqueueMany(
        "notification.deliver",
        deliveries.map(({ id, channel, notificationId }) => ({ deliveryId: id, url: urlOf.get(`${notificationId}:${channel}`)! })),
        transactionJobOptions(tx),
    );
}

const deliverySelect = {
    channel: true,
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
            updatedAt: true,
            locale: true,
            content: true,
            church: { select: { slug: true, timeZone: true, ...contactSelect } },
        },
    },
} satisfies Prisma.NotificationDeliverySelect;
type DeliveryRow = Prisma.NotificationDeliveryGetPayload<{ select: typeof deliverySelect }>;

/** The e-mail of one delivery, as it goes out now: its template, address, language and texts. */
async function emailOf(delivery: DeliveryRow, to: string, url: string | undefined, verseText = (text: string) => text): Promise<EmailJob> {
    const { notification } = delivery;
    const locale: Locale = isLocale(notification.locale) ? notification.locale : env.APP_DEFAULT_LOCALE;
    const content = notificationContentSchema.parse(notification.content);
    const kind = notificationKindSchema.parse(notification.kind);
    const identity = notification.personId ? await effectiveIdentity(notification.personId) : null;
    const name = identity?.name ?? "";
    const church = content.church.name;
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
    if (kind === "whatsappDisconnected")
        return {
            template: "whatsapp-disconnected",
            to,
            locale,
            props: { church, url: `${env.NEXT_PUBLIC_APP_URL}/${content.church.slug}/settings` },
        };
    if (kind === "assistantBudget")
        return {
            template: "assistant-budget-alert",
            to,
            locale,
            props: {
                church,
                event: content.assistantBudget?.event ?? "threshold",
                percent: content.assistantBudget?.percent,
                url: `${env.NEXT_PUBLIC_APP_URL}/${content.church.slug}/assistant/usage`,
            },
        };
    if (kind === "churchExportReady") {
        const { id, expiresAt } = content.churchExport!;
        return {
            template: "church-export-ready",
            to,
            locale,
            props: {
                church,
                expiresAt,
                timeZone: identity?.timeZone ?? notification.church.timeZone,
                url: `${env.NEXT_PUBLIC_APP_URL}${churchExportPath(content.church.slug, id)}`,
            },
        };
    }
    const guardian = delivery.recipient === "guardian";
    // Drawn from the Notification itself: every copy, channel and attempt carries the same one
    const subject = welcomeSubjectOf(kind, content);
    const verse = subject && standaloneVerse(subject, delivery.notificationId, locale);
    const verseProps = verse ? { verse: { ...verse, text: verseText(verse.text) } } : {};
    if (isSwapKind(kind)) {
        const swap = content.swap!;
        return {
            template: kind,
            to,
            locale,
            props: {
                name,
                church,
                guardian,
                items: content.assignments,
                swap,
                // Authenticated app link only (no login-free action token); never included on Guardian copies
                url:
                    notification.userId && !guardian
                        ? `${env.NEXT_PUBLIC_APP_URL}/${content.church.slug}/swaps?request=${swap.requestId}`
                        : null,
                ...verseProps,
            },
        };
    }
    const links = await db.responseLink.findMany({
        where: { notificationId: delivery.notificationId, recipient: delivery.recipient },
        select: { id: true, assignmentId: true },
    });
    const linkOf = new Map(links.map(({ id, assignmentId }) => [assignmentId, id]));
    const props = {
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
                ? `${env.NEXT_PUBLIC_APP_URL}/${content.church.slug}${isLeaderKind(kind) ? "/schedules" : ""}`
                : null,
        ...(content.notes && { notes: content.notes }),
    };
    if (isReminderKind(kind))
        return {
            template: "reminder",
            to,
            locale,
            props: {
                ...props,
                ...(content.days !== undefined && { days: content.days }),
                ...(content.deadline !== undefined && { deadline: content.deadline }),
                stopUrl: stopRemindersUrl(notification.personId!),
                ...verseProps,
            },
        };
    return { template: kind, to, locale, props };
}

/**
 * The headers of a reminder: `List-Unsubscribe` to the one-click "stop reminders" action (RFC 8058), so a mail client
 * offers it; essential Notifications carry none, since they cannot be turned off.
 */
function headersOf(delivery: DeliveryRow): Record<string, string> | undefined {
    const { kind, personId } = delivery.notification;
    if (!personId || !isReminderKind(notificationKindSchema.parse(kind))) return undefined;
    return { "List-Unsubscribe": `<${stopRemindersPostUrl(personId)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

/**
 * The WhatsApp text of a delivery: the e-mail's subject and plain-text body, in the same locale and with the same links,
 * its verse in WhatsApp's italics.
 */
async function whatsAppTextOf(delivery: DeliveryRow, to: string, url: string | undefined) {
    const message = await emailOf(delivery, to, url, (text) => `_${text}_`);
    const { subject, element } = await buildEmail(message.template, message.locale, message.props as never);
    const text = await render(element, { plainText: true });
    const t = createTranslator({ locale: message.locale, messages: await messagesFor(message.locale), namespace: "WhatsAppDelivery" });
    return { text: `${subject}\n\n${text}`, optOutLabel: t("optOut") };
}

/** The e-mail a queued delivery job sends, as the worker would build it now (null: no such delivery). */
export async function notificationEmailOf({ deliveryId, url }: JobPayloads["notification.deliver"]): Promise<EmailJob | null> {
    const delivery = await db.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
    return delivery?.channel === "email" && delivery.address ? emailOf(delivery, delivery.address, url) : null;
}

export type DeliveryOutcome = "pending" | "sent" | "failed" | "skipped" | "accepted" | "unknown";

export { getWhatsAppAction } from "./whatsapp-action";

/**
 * Job handler: sends one channel of a Notification. A provider error is rethrown for the queue to retry, until the
 * last attempt records the delivery as failed with that error. A delivery no longer pending is skipped (idempotent).
 */

export async function deliverNotification({
    deliveryId,
    url,
    whatsAppRetryOf,
}: JobPayloads["notification.deliver"]): Promise<DeliveryOutcome> {
    const delivery = await db.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
    // No address: an in-app copy, or the Person was removed while it waited
    if (delivery?.channel === "whatsapp") {
        // The first attempt goes through the Church's provider at that moment; a retry stays with its attempt's provider
        const meta = whatsAppRetryOf
            ? await isMetaAttempt(whatsAppRetryOf)
            : (
                  await db.church.findFirst({
                      where: { id: delivery.notification.churchId, ...notDeleted },
                      select: { whatsappProvider: true },
                  })
              )?.whatsappProvider === "meta";
        if (meta) return deliverMetaNotification(deliveryId, whatsAppRetryOf, url);
        return deliverEvolutionNotification(deliveryId, whatsAppRetryOf, (to) => whatsAppTextOf(delivery, to, url));
    }
    if (!delivery?.address || delivery.status !== "pending") return "skipped";
    const to = delivery.address;
    // Counted before anything else can fail, so the last attempt is always the one that records the failure
    const attempt = delivery.attempts + 1;
    const claimed = await db.notificationDelivery.updateMany({
        where: { id: deliveryId, status: "pending", attempts: delivery.attempts },
        data: { attempts: attempt },
    });
    if (!claimed.count) return "skipped";
    try {
        if (!emailConfigured()) throw new Error("E-mail transport is not configured");
        const email = await emailOf(delivery, to, url);
        const { subject, element } = await buildEmail(email.template, email.locale, email.props as never);
        const { resendMessageId } = await deliverEmail(
            { to: email.to, locale: email.locale, subject, element },
            {
                headers: headersOf(delivery),
                send: { kind: "notification", id: deliveryId, notificationUpdatedAt: delivery.notification.updatedAt },
            },
        );
        const now = new Date();
        if (resendMessageId) {
            await db.notificationDelivery.updateMany({
                where: { id: deliveryId, resendStatus: null },
                data: { resendStatus: "accepted", resendStatusAt: now },
            });
        }
        const { personId, churchId } = delivery.notification;
        const activeAttempt = { id: deliveryId, status: "pending", attempts: attempt, address: { not: null } };
        const sent = { status: "sent", sentAt: now, error: null };
        if (personId && delivery.recipient === "person") {
            // Awaited here so a failure to store the outcome reaches the catch below
            return await db.$transaction(async (tx) => {
                await lockNotificationRecipient(tx, churchId, personId);
                const changed = await tx.notificationDelivery.updateMany({ where: activeAttempt, data: sent });
                if (!changed.count) return "skipped";
                await applyAssignmentNotification(tx, delivery.notificationId, personId, now);
                return "sent";
            });
        }
        const changed = await db.notificationDelivery.updateMany({ where: activeAttempt, data: sent });
        return changed.count ? "sent" : "skipped";
    } catch (error) {
        const message =
            error instanceof ResendSendError
                ? error.retryable
                    ? "resendUnavailable"
                    : "resendRejected"
                : (error instanceof Error ? error.message : String(error)).slice(0, 500);
        const last = attempt >= MAX_DELIVERY_ATTEMPTS || (error instanceof ResendSendError && !error.retryable);
        const changed = await db.notificationDelivery.updateMany({
            where: { id: deliveryId, status: "pending", attempts: attempt, address: { not: null } },
            data: { error: message, ...(last && { status: "failed" }) },
        });
        if (!changed.count) return "skipped";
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

function publicSwapOf(swap: StoredNotifiedSwap | undefined): NotifiedSwap | null {
    if (!swap) return null;
    return {
        requestId: swap.requestId,
        kind: swap.kind,
        ministry: swap.ministry,
        ...(swap.counterpart !== undefined && { counterpart: swap.counterpart }),
        ...(swap.requester !== undefined && { requester: swap.requester }),
        ...(swap.recipient !== undefined && { recipient: swap.recipient }),
        ...(swap.voidReason !== undefined && { voidReason: swap.voidReason }),
    };
}

function toMyNotification(row: Prisma.NotificationGetPayload<{ select: typeof myNotificationSelect }>): MyNotification {
    const content = notificationContentSchema.parse(row.content);
    return {
        id: row.id,
        kind: notificationKindSchema.parse(row.kind),
        church: row.church,
        assignments: content.assignments,
        summary: content.summary ?? null,
        notes: content.notes ?? [],
        days: content.days ?? null,
        deadline: content.deadline ?? null,
        swap: publicSwapOf(content.swap),
        churchExport: content.churchExport ?? null,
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
    await expireEvolutionReceipts(now);
    const { count } = await db.notification.deleteMany({ where: { createdAt: { lt: before } } });
    return count;
}

// ── Delivery log, not notified and resend ────────────────────────────────────

/** The latest Notification about each Assignment needs a qualifying delivery to the Person. */
export async function notNotifiedAssignmentIds(tx: Tx, assignmentIds: readonly string[], now = new Date()): Promise<Set<string>> {
    if (!assignmentIds.length) return new Set();
    const where = { assignmentId: { in: [...assignmentIds] } };
    const [told, snapshots] = await Promise.all([
        tx.communicatedAssignment.findMany({ where, select: { assignmentId: true, notificationId: true, communicatedAt: true } }),
        tx.notificationAssignmentState.findMany({
            where,
            select: { assignmentId: true, notificationId: true, createdAt: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            distinct: ["assignmentId"],
        }),
    ]);
    const latest = new Map(told.map(({ assignmentId, ...state }) => [assignmentId, state]));
    for (const { assignmentId, notificationId, createdAt } of snapshots) {
        const current = latest.get(assignmentId);
        if (current && isNewerState(current, notificationId, createdAt)) continue;
        latest.set(assignmentId, { notificationId, communicatedAt: createdAt });
    }
    const linked = [...latest].flatMap(([assignmentId, { notificationId }]) => (notificationId ? [{ assignmentId, notificationId }] : []));
    if (!linked.length) return new Set();
    const whatsAppReaching: Prisma.NotificationDeliveryWhereInput[] = [
        { channel: "whatsapp", status: "sent" },
        // Not yet attempted: a lost job stops counting after the confirmation window, as an attempt would
        {
            channel: "whatsapp",
            status: "pending",
            confirmationUntil: null,
            createdAt: { gt: new Date(now.getTime() - CONFIRMATION_WINDOW_MS) },
        },
        { channel: "whatsapp", status: { in: ["pending", "accepted", "unknown"] }, confirmationUntil: { gt: now } },
    ];
    const reached = await tx.notificationDelivery.findMany({
        where: {
            notificationId: { in: [...new Set(linked.map(({ notificationId }) => notificationId))] },
            OR: [
                { recipient: "person", channel: "email", status: { in: ["pending", "sent"] } },
                { AND: [countingWhatsAppCopy, { OR: whatsAppReaching }] },
            ],
        },
        select: { notificationId: true },
    });
    const reachedIds = new Set(reached.map(({ notificationId }) => notificationId));
    return new Set(linked.filter(({ notificationId }) => !reachedIds.has(notificationId)).map(({ assignmentId }) => assignmentId));
}

const nothingToResend = () => ApiError.conflict("None of its Assignments still applies: nothing to resend", "NOTHING_TO_RESEND");

/**
 * Sends the Person at once, without the quiet window, one Notification with these Assignments as they stand now (those
 * that still apply), and records it as what they were last told. Returns how many it states.
 */
async function resendTo(tx: Tx, churchId: string, personId: string, assignmentIds: readonly string[], now: Date): Promise<number> {
    await lockNotificationRecipient(tx, churchId, personId);
    const church = await tx.church.findFirst({
        where: { id: churchId, active: true, ...notDeleted },
        select: { name: true, slug: true, defaultLanguage: true, requireConsent: true },
    });
    if (!church) throw nothingToResend();
    // Removed ones too, read to be left out (adr-0004: allow-deleted): `announceable` checks every `deletedAt`
    const rows = await tx.assignment.findMany({
        where: { id: { in: [...assignmentIds] }, schedule: { service: { churchId } } },
        select: assignmentSelect,
    });
    const current = rows.filter((row) => announceable(row, personId, church, now));
    const identity = current.length ? await effectiveIdentity(personId, tx) : null;
    if (!identity) throw nothingToResend();
    const recipientLink = await tx.link.findUnique({
        where: { personId_churchId: { personId, churchId } },
        select: { guardianName: true, guardianEmail: true },
    });
    const items = current
        .map((row) => stated(row, "added"))
        .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? "") || a.ministry.localeCompare(b.ministry));
    const notes = ministryNotes(current.map(({ schedule }) => schedule.ministry));
    const notification = await writeNotification(tx, {
        churchId,
        identity,
        guardian: recipientLink,
        kind: "assignments",
        locale: notificationLocale(identity.language, church.defaultLanguage),
        content: { church: { name: church.name, slug: church.slug }, assignments: items, ...(notes.length ? { notes } : {}) },
        ministryIds: current.map(({ schedule }) => schedule.ministryId),
        answerable: current,
    });
    const told = await tx.communicatedAssignment.findMany({
        where: { assignmentId: { in: current.map(({ id }) => id) } },
        select: { id: true, assignmentId: true },
    });
    const toldOf = new Map(told.map(({ id, assignmentId }) => [assignmentId, id]));
    await recordNotificationStates(
        tx,
        personId,
        notification,
        current.map((row): Outcome => {
            const id = toldOf.get(row.id);
            return { item: null, told: id ? { kind: "update", id, row } : { kind: "create", row } };
        }),
        now,
    );
    return current.length;
}

/** Resending sends e-mails at once: one budget per actor, whichever way they resend. */
const consumeResend = (context: ChurchContext) =>
    consumeRateLimit(`notification-resend:${context.actor.userId}`, { points: 60, duration: 3600 });

/**
 * Resends the Notification of one published Assignment of the Church to its Person, as the Assignment stands now (`409
 * NOTHING_TO_RESEND` when it no longer applies: declined, removed, its Service ended or cancelled, its Person awaiting
 * Consent). The caller checked the actor may manage the Assignment's Ministry; audited as `notification.resend`.
 */
export async function resendAssignment(tx: Tx, context: ChurchContext, assignmentId: string, now = new Date()): Promise<void> {
    await consumeResend(context);
    const row = await tx.assignment.findFirst({
        where: { id: assignmentId, ...notDeleted, schedule: { ...notDeleted, service: { churchId: context.church.id } } },
        select: { link: { select: { personId: true } } },
    });
    if (!row?.link) throw nothingToResend();
    const count = await resendTo(tx, context.church.id, row.link.personId, [assignmentId], now);
    await audit(
        {
            action: "notification.resend",
            userId: context.actor.userId,
            entity: "assignment",
            entityId: assignmentId,
            churchId: context.church.id,
            metadata: { assignments: count },
        },
        tx,
    );
}

/** The Ministries of the Church the actor leads (an active Link's, Ministries not deleted). */
async function ledMinistryIds(context: ChurchContext): Promise<string[]> {
    if (!context.link) return [];
    const rows = await db.ministryLeader.findMany({
        where: { ...notDeleted, linkId: context.link.id, link: { active: true }, ministry: { ...notDeleted, churchId: context.church.id } },
        select: { ministryId: true },
    });
    return rows.map(({ ministryId }) => ministryId);
}

/**
 * What of the Delivery log the actor reads: everything for whoever reads people's contacts (Church administrators,
 * the Instance administrator), else (a Ministry leader) only the entries about the Ministries they lead, never the
 * Consent and Privacy notice ones.
 */
async function logScope(context: ChurchContext, now = new Date()) {
    authorize(context, "church:delivery-log");
    const everything = can(context, "church:people-details");
    const led = everything ? null : await ledMinistryIds(context);
    const where: Prisma.NotificationWhereInput = {
        churchId: context.church.id,
        createdAt: { gte: new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60_000) },
        ...(led && { ministryIds: { hasSome: led }, kind: { notIn: [...PRIVACY_NOTIFICATION_KINDS] } }),
    };
    return { everything, led: led ? new Set(led) : null, where, resends: can(context, "church:resend-notifications") };
}

/** An unknown outcome whose confirmation window closed: the log says the provider never confirmed it. */
const unconfirmed = (row: { status: string; confirmationUntil: Date | null }, now: Date) =>
    row.status === "unknown" && row.confirmationUntil !== null && row.confirmationUntil <= now;

/** A delivery's channel, status and recipient as the contracts state them. */
function deliveryFacts(row: { channel: string; status: string; recipient: string }) {
    return {
        channel: NOTIFICATION_CHANNELS.find((channel) => channel === row.channel) ?? "email",
        status: DELIVERY_STATUSES.find((status) => status === row.status) ?? "pending",
        recipient: row.recipient === "guardian" ? ("guardian" as const) : ("person" as const),
    };
}

const logEntrySelect = {
    id: true,
    channel: true,
    status: true,
    error: true,
    confirmationUntil: true,
    address: true,
    recipient: true,
    createdAt: true,
    sentAt: true,
    resendStatus: true,
    resendStatusAt: true,
    notification: { select: { id: true, kind: true, personId: true, content: true, ministryIds: true } },
} satisfies Prisma.NotificationDeliverySelect;

/**
 * A page of the Church's Delivery log, newest first: one entry per Notification and channel, filtered by period,
 * status and Ministry. A Ministry leader sees the entries about their Ministries, other Ministries' Assignments in them
 * hidden; addresses only to those who read people's contacts.
 */
export async function listDeliveryLog(context: ChurchContext, query: DeliveryLogQuery): Promise<Paginated<DeliveryLogEntry>> {
    const now = new Date();
    const scope = await logScope(context, now);
    // A leader filters only by the Ministries they lead: another's entries are not theirs to read
    if (query.ministryId && scope.led && !scope.led.has(query.ministryId)) {
        return { data: [], pagination: { page: query.page, pageSize: query.pageSize, total: 0 } };
    }
    const where: Prisma.NotificationDeliveryWhereInput = {
        notification: { ...scope.where, ...(query.ministryId && { AND: [{ ministryIds: { has: query.ministryId } }] }) },
        ...(query.status && { status: query.status }),
        ...((query.from || query.to) && { createdAt: { ...(query.from && { gte: query.from }), ...(query.to && { lt: query.to }) } }),
    };
    const [rows, total] = await Promise.all([
        db.notificationDelivery.findMany({
            where,
            select: logEntrySelect,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            ...toPrismaPage(query),
        }),
        db.notificationDelivery.count({ where }),
    ]);
    const assignmentIds = rows.flatMap(({ notification }) =>
        notificationContentSchema.parse(notification.content).assignments.map(({ assignmentId }) => assignmentId),
    );
    // The Ministry of each Assignment stated, removed ones too: it is what was sent (adr-0004: allow-deleted)
    const [assignments, ministries, names] = await Promise.all([
        db.assignment.findMany({
            where: { id: { in: [...new Set(assignmentIds)] } },
            select: { id: true, schedule: { select: { ministryId: true } } },
        }),
        // The names of the Ministries involved, deleted ones too (adr-0004: allow-deleted)
        db.ministry.findMany({
            where: { id: { in: [...new Set(rows.flatMap(({ notification }) => notification.ministryIds))] }, churchId: context.church.id },
            select: { id: true, name: true },
        }),
        effectiveNames(rows.flatMap(({ notification }) => (notification.personId ? [notification.personId] : []))),
    ]);
    const ministryOf = new Map(assignments.map(({ id, schedule }) => [id, schedule.ministryId]));
    const nameOf = new Map(ministries.map(({ id, name }) => [id, name]));
    const visible = (ministryId: string | undefined) => !scope.led || (ministryId !== undefined && scope.led.has(ministryId));
    return {
        data: rows.map(({ notification, ...row }) => {
            const kind = notificationKindSchema.parse(notification.kind);
            const content = notificationContentSchema.parse(notification.content);
            const facts = deliveryFacts(row);
            return {
                id: row.id,
                notificationId: notification.id,
                kind,
                channel: facts.channel,
                status: facts.status,
                error: row.error ?? (unconfirmed(row, now) ? "confirmationMissing" : null),
                recipient: {
                    personId: notification.personId,
                    name: notification.personId ? (names.get(notification.personId) ?? null) : null,
                    kind: facts.recipient,
                    address: scope.everything ? row.address : null,
                },
                ministries: notification.ministryIds
                    .filter((id) => visible(id))
                    .flatMap((id) => (nameOf.has(id) ? [{ id, name: nameOf.get(id)! }] : []))
                    .sort((a, b) => a.name.localeCompare(b.name)),
                assignments: content.assignments.filter(({ assignmentId }) => visible(ministryOf.get(assignmentId))),
                canResend: scope.resends && isResendableKind(kind) && notification.personId !== null,
                createdAt: row.createdAt,
                sentAt: row.sentAt,
                emailDeliveryStatus: emailDeliveryStatusSchema.nullable().parse(row.resendStatus),
                emailDeliveryStatusAt: row.resendStatusAt,
            } satisfies DeliveryLogEntry;
        }),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

/**
 * Resends a Delivery log entry: a new Notification to its Person, at once, with its Assignments that the actor may see
 * as they stand now (`409 NOT_RESENDABLE` for an entry not about the recipient's own Assignments, or whose Person was
 * removed; `409 NOTHING_TO_RESEND` when none still applies). Audited as `notification.resend`.
 */
export async function resendDeliveryLogEntry(context: ChurchContext, deliveryId: string, now = new Date()): Promise<ResendResult> {
    const scope = await logScope(context, now);
    authorize(context, "church:resend-notifications");
    const row = await db.notificationDelivery.findFirst({
        where: { id: deliveryId, notification: scope.where },
        select: { notification: { select: { id: true, kind: true, personId: true, content: true } } },
    });
    if (!row) throw ApiError.notFound("Delivery log entry not found", "DELIVERY_NOT_FOUND");
    const { notification } = row;
    const personId = notification.personId;
    if (!isResendableKind(notificationKindSchema.parse(notification.kind)) || !personId) {
        throw ApiError.conflict("This entry is not about its recipient's Assignments", "NOT_RESENDABLE");
    }
    await consumeResend(context);
    const statedIds = notificationContentSchema.parse(notification.content).assignments.map(({ assignmentId }) => assignmentId);
    // A leader resends only their Ministries' Assignments (removed ones too, to be left out: adr-0004: allow-deleted)
    const allowed = scope.led
        ? (
              await db.assignment.findMany({
                  where: { id: { in: statedIds }, schedule: { ministryId: { in: [...scope.led] } } },
                  select: { id: true },
              })
          ).map(({ id }) => id)
        : statedIds;
    const resent = await db.$transaction(async (tx) => {
        const count = await resendTo(tx, context.church.id, personId, allowed, now);
        await audit(
            {
                action: "notification.resend",
                userId: context.actor.userId,
                entity: "notification",
                entityId: notification.id,
                churchId: context.church.id,
                metadata: { assignments: count },
            },
            tx,
        );
        return count;
    });
    return { resent };
}

/** The Ministries the actor may filter the Delivery log by: every one of the Church's, or a leader's own. */
export async function deliveryLogMinistries(context: ChurchContext): Promise<{ id: string; name: string }[]> {
    const scope = await logScope(context);
    return db.ministry.findMany({
        where: { churchId: context.church.id, ...notDeleted, ...(scope.led && { id: { in: [...scope.led] } }) },
        select: { id: true, name: true },
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
    });
}

// ── Privacy: Removal and exports ─────────────────────────────────────────────

/** A Link being removed: its Person, its Church and every Assignment it held (removed ones too). */
export type RemovedFromNotifications = { personId: string; churchId: string; assignmentIds: readonly string[] };

/**
 * Removal of Links, in their transaction (before the Links go): the Person's pending Notifications, Response links,
 * what they were told and their reminder records in that Church are erased; their Notifications stay for the
 * Delivery log as a removed person's (no Person, no login, no address), and an e-mail still waiting never goes out.
 * Other Persons' Notifications that named them (a leader's declines) read "Removed person". Under each Person's
 * Notifications lock, so a dispatcher finishing now is either seen here or finds nothing left to send.
 */
export async function eraseRemovedFromNotifications(tx: Tx, removed: readonly RemovedFromNotifications[]): Promise<void> {
    for (const { personId, churchId } of removed) {
        // eslint-disable-next-line advenia/no-query-in-loop -- one lock per Person
        await lockNotificationRecipient(tx, churchId, personId);
    }
    const pairs = removed.map(({ personId, churchId }) => ({ personId, churchId }));
    if (!pairs.length) return;
    await tx.pendingNotification.deleteMany({ where: { OR: pairs } });
    const notifications = await tx.notification.findMany({ where: { OR: pairs }, select: { id: true } });
    const notificationIds = notifications.map(({ id }) => id);
    const assignmentIds = removed.flatMap(({ assignmentIds }) => assignmentIds);
    await tx.responseLink.deleteMany({
        where: { OR: [{ notificationId: { in: notificationIds } }, { assignmentId: { in: assignmentIds } }] },
    });
    await tx.sentReminder.deleteMany({ where: { notificationId: { in: notificationIds } } });
    await tx.notificationAssignmentState.deleteMany({ where: { notificationId: { in: notificationIds } } });
    await tx.communicatedAssignment.deleteMany({
        where: { OR: [{ notificationId: { in: notificationIds } }, { assignmentId: { in: assignmentIds } }] },
    });
    await tx.notificationDelivery.updateMany({
        where: { notificationId: { in: notificationIds }, status: "pending", channel: { not: "whatsapp" } },
        data: { status: "failed", error: "The person was removed before it went out" },
    });
    await tx.notificationDelivery.updateMany({
        where: { notificationId: { in: notificationIds }, status: "pending", channel: "whatsapp" },
        data: { status: "failed", error: "ineligible" },
    });
    await tx.notificationDelivery.updateMany({ where: { notificationId: { in: notificationIds } }, data: { address: null } });
    await clearPreparedResendMail(tx, notificationIds);

    await tx.notification.updateMany({ where: { id: { in: notificationIds } }, data: { personId: null, userId: null, readAt: null } });
    await anonymiseInLeaderNotifications(tx, removed);
    await anonymiseInSwapNotifications(tx, removed);
}

async function clearPreparedResendMail(tx: Tx, notificationIds: readonly string[]) {
    if (!notificationIds.length) return;
    await tx.resendSubmission.updateMany({
        where: { notificationDelivery: { notificationId: { in: [...notificationIds] } }, sealedMail: { not: null } },
        data: { sealedMail: null },
    });
}

/**
 * The leaders' Notifications that named a removed Person (who declined or kept an Assignment) read "Removed person" (`person: null`): one
 * statement for every Church, each item keeping its place.
 */
async function anonymiseInLeaderNotifications(tx: Tx, removed: readonly RemovedFromNotifications[]) {
    const assignmentIds = [...new Set(removed.flatMap(({ assignmentIds }) => assignmentIds))];
    if (!assignmentIds.length) return;
    const churchIds = [...new Set(removed.map(({ churchId }) => churchId))];
    const anonymised = await tx.$queryRaw<{ id: string }[]>`
        UPDATE "notification" SET "updatedAt" = clock_timestamp(), "content" = jsonb_set("content", '{assignments}', (
            SELECT jsonb_agg(
                CASE WHEN item->>'assignmentId' = ANY(${assignmentIds}::TEXT[]) THEN item || '{"person": null}'::JSONB ELSE item END
                ORDER BY position
            )
            FROM jsonb_array_elements("content"->'assignments') WITH ORDINALITY AS items(item, position)
        ))
        WHERE "churchId" = ANY(${churchIds}::TEXT[]) AND "kind" = ANY(${LEADER_NOTIFICATION_KINDS}::TEXT[])
          AND EXISTS (
              SELECT 1 FROM jsonb_array_elements("content"->'assignments') AS item
              WHERE item->>'assignmentId' = ANY(${assignmentIds}::TEXT[])
          ) RETURNING id`;
    await clearPreparedResendMail(
        tx,
        anonymised.map(({ id }) => id),
    );
}

/**
 * Other Persons' Swap/Handover Notifications that named a removed Person read "Removed person" (`null` name) for
 * whichever party (`counterpart`, `requester`, `recipient`) matches a removed `(churchId, personId)`.
 */
async function anonymiseInSwapNotifications(tx: Tx, removed: readonly RemovedFromNotifications[]) {
    if (!removed.length) return;
    const byChurch = new Map<string, string[]>();
    for (const { churchId, personId } of removed) {
        const list = byChurch.get(churchId);
        if (list) list.push(personId);
        else byChurch.set(churchId, [personId]);
    }
    const swapKinds = [...SWAP_NOTIFICATION_KINDS];
    const notificationIds: string[] = [];
    for (const [churchId, personIds] of byChurch) {
        // eslint-disable-next-line advenia/no-query-in-loop -- one statement per Church whose Links are being removed
        const anonymised = await tx.$queryRaw<{ id: string }[]>`
            UPDATE "notification"
            SET "updatedAt" = clock_timestamp(), "content" = jsonb_set(
                "content",
                '{swap}',
                ("content"->'swap')
                    || CASE WHEN "content"->'swap'->>'counterpartPersonId' = ANY(${personIds}::TEXT[])
                            THEN '{"counterpart": null, "counterpartPersonId": null}'::JSONB ELSE '{}'::JSONB END
                    || CASE WHEN "content"->'swap'->>'requesterPersonId' = ANY(${personIds}::TEXT[])
                            THEN '{"requester": null, "requesterPersonId": null}'::JSONB ELSE '{}'::JSONB END
                    || CASE WHEN "content"->'swap'->>'recipientPersonId' = ANY(${personIds}::TEXT[])
                            THEN '{"recipient": null, "recipientPersonId": null}'::JSONB ELSE '{}'::JSONB END
            )
            WHERE "churchId" = ${churchId}
              AND "kind" = ANY(${swapKinds}::TEXT[])
              AND "content" ? 'swap'
              AND (
                  "content"->'swap'->>'counterpartPersonId' = ANY(${personIds}::TEXT[])
                  OR "content"->'swap'->>'requesterPersonId' = ANY(${personIds}::TEXT[])
                  OR "content"->'swap'->>'recipientPersonId' = ANY(${personIds}::TEXT[])
              ) RETURNING id`;
        notificationIds.push(...anonymised.map(({ id }) => id));
    }
    await clearPreparedResendMail(tx, notificationIds);
}

/**
 * The Notifications a Person was sent in these Churches, newest first, with each channel's delivery (time, address,
 * status, error): for the Person's own export and the Church's export about them.
 */
export async function personNotificationsAcrossChurches(
    churchIds: readonly string[],
    personId: string,
): Promise<Map<string, PersonNotificationExport[]>> {
    const result = new Map<string, PersonNotificationExport[]>(churchIds.map((churchId) => [churchId, []]));
    if (!churchIds.length) return result;
    const rows = await db.notification.findMany({
        where: { personId, churchId: { in: [...churchIds] } },
        select: {
            id: true,
            churchId: true,
            kind: true,
            content: true,
            readAt: true,
            createdAt: true,
            deliveries: {
                select: {
                    channel: true,
                    recipient: true,
                    address: true,
                    status: true,
                    error: true,
                    createdAt: true,
                    sentAt: true,
                    evolutionAttempts: { select: attemptExportSelect, orderBy: { number: "asc" } },
                    metaAttempts: { select: attemptExportSelect, orderBy: { number: "asc" } },
                },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    for (const row of rows) {
        const content = notificationContentSchema.parse(row.content);
        result.get(row.churchId)?.push({
            id: row.id,
            kind: notificationKindSchema.parse(row.kind),
            createdAt: row.createdAt,
            read: row.readAt !== null,
            assignments: content.assignments,
            summary: content.summary ?? null,
            deliveries: row.deliveries.map((delivery) => ({
                ...deliveryFacts(delivery),
                address: delivery.address,
                error: delivery.error,
                createdAt: delivery.createdAt,
                sentAt: delivery.sentAt,
                attempts: [
                    ...delivery.evolutionAttempts.map((attempt) => exportedAttempt("evolution", attempt)),
                    ...delivery.metaAttempts.map((attempt) => exportedAttempt("meta", attempt)),
                ].toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.number - b.number),
            })),
        });
    }
    return result;
}

const attemptExportSelect = { number: true, status: true, createdAt: true, updatedAt: true } as const;
const exportedAttempt = (
    provider: "evolution" | "meta",
    attempt: { number: number; status: string; createdAt: Date; updatedAt: Date },
) => ({ provider, ...attempt, status: whatsAppAttemptStatusSchema.parse(attempt.status) });

export { upcomingReminders } from "./reminders";

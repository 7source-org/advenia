// Reminders (GLOSSARY.md): worked out when they fall due from the Assignments as they stand, never stored ahead, so a
// reschedule, a change to the Church's reminder days, a cancellation, a removal or a decline needs nothing recomputed.
// What went out is recorded (SentReminder) and never goes out again.
import { createHash } from "node:crypto";
import type { Actor } from "@/lib/auth";
import { ApiError } from "@/lib/api/errors";
import { Temporal } from "@js-temporal/polyfill";
import type { Prisma } from "@prisma/client";
import { effectiveIdentity } from "@/features/persons/service";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { communicatedPositionName } from "@/features/schedules/schemas";
import { db, notDeleted } from "@/lib/db";
import { logger } from "@/lib/logger";
import { lockNotificationRecipient } from "./assignment-state";
import type { NotificationContent, NotifiedAssignment, ReminderKind, UpcomingReminders } from "./schemas";
import { ministryNotes, notificationLocale, writeNotification } from "./send";

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/**
 * How late a reminder may still go out: the dispatcher runs every minute, and one that missed its moment by more (the
 * worker was down) is dropped rather than sent out of place.
 */
const CATCH_UP_MS = 30 * 60_000;
/** A reminder due less than this after the Person was told about the Assignment would follow it too closely. */
const AFTER_NOTIFICATION_MS = 12 * HOUR_MS;
/** The local hour of the day before a confirmation deadline when its reminder is due. */
const DEADLINE_REMINDER_TIME = "09:00";

/** When the reminder `days` before a Service is due: the same local clock time on the earlier date (across DST too). */
export function reminderDueAt(startsAt: Date, timeZone: string, days: number): Date {
    const start = Temporal.Instant.fromEpochMilliseconds(startsAt.getTime()).toZonedDateTimeISO(timeZone);
    return new Date(start.subtract({ days }).epochMilliseconds);
}

/** When the reminder of a confirmation deadline is due: 09:00 in the Service's time zone on the day before the date. */
export function deadlineReminderDueAt(deadlineDate: string, timeZone: string): Date {
    const day = Temporal.PlainDate.from(deadlineDate).subtract({ days: 1 });
    return new Date(day.toPlainDateTime(DEADLINE_REMINDER_TIME).toZonedDateTime(timeZone).epochMilliseconds);
}

type ReminderWindow = { since: number; through: number };

const candidateSelect = <Delivery extends boolean>(delivery: Delivery) =>
    ({
        id: true,
        positionId: true,
        status: true,
        link: {
            select: {
                church: {
                    select: { id: true, name: true, slug: true, requireConsent: true, reminderDays: true, defaultLanguage: delivery },
                },
                personId: true,
                consentState: true,
                guardianName: delivery,
                guardianEmail: delivery,
            },
        },
        schedule: {
            select: {
                publishedAt: delivery,
                publishedPositions: true,
                confirmationDeadlineDate: true,
                ministryId: true,
                ministry: { select: { name: true, note: delivery } },
                service: { select: { id: true, name: true, startsAt: true, endsAt: true, timeZone: true } },
            },
        },
    }) as const satisfies Prisma.AssignmentSelect;
const snapshotSelect = candidateSelect(false);
const deliverySelect = candidateSelect(true);
type Candidate = Prisma.AssignmentGetPayload<{ select: typeof snapshotSelect }>;
type DeliveryCandidate = Prisma.AssignmentGetPayload<{ select: typeof deliverySelect }>;
type ReminderChurch = NonNullable<DeliveryCandidate["link"]>["church"];

/** One reminder: a Person, a Service and the moment it was due for, with the Assignments it lists. */
type Due<Row extends Candidate = Candidate> = {
    dueAt: number;
    kind: ReminderKind;
    key: string;
    personId: string;
    serviceId: string;
    rows: Row[];
    days?: number;
    deadline?: string;
};

/**
 * The dates, as `YYYY-MM-DD`, from `before` days before `now`'s UTC date to `after` days after it: with a day of margin
 * on each side, they hold the local date of `now` in every time zone (UTC-12 to UTC+14).
 */
function datesAround(now: Date, before: number, after: number): string[] {
    const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO("UTC").toPlainDate();
    const dates: string[] = [];
    for (let offset = -before; offset <= after; offset += 1) dates.push(today.add({ days: offset }).toString());
    return dates;
}

/**
 * The published Assignments that a reminder may be due in the window, in every active Church: not declined, of an active
 * Person who keeps reminders on, in a Service that stands and is still ahead. One query, narrowed in SQL around each reminder day in use (a few hours either side for DST), then
 * checked exactly per Church.
 */
function candidateWhere(
    reminderDays: readonly number[],
    now: Date,
    { since, through }: ReminderWindow,
    scope: "dispatcher" | { userId: string },
): Prisma.AssignmentWhereInput {
    const slack = 3 * HOUR_MS;
    const byDays: Prisma.AssignmentWhereInput[] = reminderDays.map((days) => ({
        schedule: {
            service: {
                startsAt: { gt: new Date(since + days * DAY_MS - slack), lte: new Date(through + days * DAY_MS + slack) },
            },
        },
    }));
    // The day before a deadline date, in any time zone, falls in these dates
    const byDeadline: Prisma.AssignmentWhereInput = {
        status: "pending",
        schedule: { confirmationDeadlineDate: { in: datesAround(now, 1, 2 + Math.ceil((through - now.getTime()) / DAY_MS)) } },
    };
    return {
        status: { in: ["pending", "confirmed"] },
        link: {
            active: true,
            person: { ...(scope === "dispatcher" ? {} : scope), receiveReminders: true },
            church: { active: true, ...notDeleted },
        },
        schedule: {
            ...notDeleted,
            status: "published",
            ministry: notDeleted,
            service: { ...notDeleted, cancelledAt: null, pausedAt: null, startsAt: { gt: now } },
        },
        OR: [...byDays, byDeadline],
    };
}

/**
 * The reminders due in the window for these Assignments: only about what the Person was told (the Service's current hours and
 * Position), never one due before they were told nor within 12 hours after (the deadline's: only not before), and never
 * one already sent.
 */
async function dueReminders<Row extends Candidate>(
    tx: Prisma.TransactionClient,
    rows: readonly Row[],
    { since, through }: ReminderWindow,
): Promise<Due<Row>[]> {
    if (!rows.length) return [];
    const toldRows = await tx.communicatedAssignment.findMany({
        where: { assignmentId: { in: rows.map(({ id }) => id) } },
        select: { assignmentId: true, personId: true, startsAt: true, endsAt: true, positionId: true, communicatedAt: true },
    });
    const toldOf = new Map(toldRows.map((told) => [told.assignmentId, told]));
    const groups = new Map<string, Due<Row>>();
    const add = (row: Row, due: Omit<Due, "rows" | "personId" | "serviceId">) => {
        const personId = row.link!.personId;
        const serviceId = row.schedule.service.id;
        const id = `${personId}|${serviceId}|${due.key}`;
        const group: Due<Row> = groups.get(id) ?? { ...due, personId, serviceId, rows: [] };
        group.rows.push(row);
        groups.set(id, group);
    };
    for (const row of rows) {
        const { link, schedule } = row;
        const { service } = schedule;
        const told = toldOf.get(row.id);
        if (!link || !service.startsAt || !service.endsAt || !told || told.personId !== link.personId) continue;
        const church = link.church;
        if (isAwaitingConsent(church.requireConsent, link.consentState)) continue;
        // A change they have not been told about yet: its Notification comes first
        if (
            told.startsAt.getTime() !== service.startsAt.getTime() ||
            told.endsAt.getTime() !== service.endsAt.getTime() ||
            told.positionId !== row.positionId
        )
            continue;
        const toldAt = told.communicatedAt.getTime();
        const inWindow = (dueAt: number) => dueAt > since && dueAt <= through;
        for (const days of church.reminderDays) {
            const dueAt = reminderDueAt(service.startsAt, service.timeZone, days).getTime();
            // Keyed by the Service's start too: a Service moved after its reminder went out is reminded of its new time
            const key = `days:${days}@${service.startsAt.toISOString()}`;
            if (inWindow(dueAt) && dueAt >= toldAt + AFTER_NOTIFICATION_MS) add(row, { dueAt, kind: "reminder", key, days });
        }
        const deadline = schedule.confirmationDeadlineDate;
        if (row.status === "pending" && deadline) {
            const dueAt = deadlineReminderDueAt(deadline, service.timeZone).getTime();
            if (inWindow(dueAt) && dueAt > toldAt) add(row, { dueAt, kind: "deadlineReminder", key: `deadline:${deadline}`, deadline });
        }
    }
    const due = [...groups.values()];
    if (!due.length) return [];
    const sent = await tx.sentReminder.findMany({
        where: { OR: due.map(({ personId, serviceId, key }) => ({ personId, serviceId, key })) },
        select: { personId: true, serviceId: true, key: true },
    });
    const sentKeys = new Set(sent.map(({ personId, serviceId, key }) => `${personId}|${serviceId}|${key}`));
    return due.filter(({ personId, serviceId, key }) => !sentKeys.has(`${personId}|${serviceId}|${key}`));
}

/** One reminder's line for an Assignment: as the Person was told it, and whether it still awaits their answer. */
function reminded(row: Candidate): NotifiedAssignment {
    const { schedule } = row;
    const { service } = schedule;
    return {
        assignmentId: row.id,
        service: service.name,
        ministry: schedule.ministry.name,
        position: communicatedPositionName(schedule.publishedPositions, row.positionId),
        startsAt: service.startsAt!.toISOString(),
        endsAt: service.endsAt!.toISOString(),
        timeZone: service.timeZone,
        change: "added",
        status: row.status === "pending" ? "pending" : "confirmed",
    };
}

/** Sends one reminder and records it, under the Person's lock so two dispatchers never both send it. */
async function sendReminder(church: ReminderChurch, due: Due<DeliveryCandidate>): Promise<boolean> {
    return db.$transaction(async (tx) => {
        await lockNotificationRecipient(tx, church.id, due.personId);
        const sent = await tx.sentReminder.findUnique({
            where: { personId_serviceId_key: { personId: due.personId, serviceId: due.serviceId, key: due.key } },
            select: { id: true },
        });
        if (sent) return false;
        // Removed from the Church since the reminders were worked out: nothing goes out
        const link = await tx.link.findUnique({
            where: { personId_churchId: { personId: due.personId, churchId: church.id } },
            select: { active: true },
        });
        if (!link?.active) return false;
        const identity = await effectiveIdentity(due.personId, tx);
        if (!identity) return false;
        const rows = [...due.rows].sort((a, b) => a.schedule.ministry.name.localeCompare(b.schedule.ministry.name));
        const notes = ministryNotes(rows.map(({ schedule }) => schedule.ministry));
        // Left out of this one, as they were told of it too recently or not at all: still theirs to answer
        const othersPending =
            due.kind === "reminder" &&
            (await tx.assignment.count({
                where: {
                    ...notDeleted,
                    id: { notIn: rows.map(({ id }) => id) },
                    status: "pending",
                    link: { personId: due.personId, churchId: church.id },
                    schedule: { ...notDeleted, status: "published", serviceId: due.serviceId, ministry: notDeleted },
                },
            })) > 0;
        const content: NotificationContent = {
            church: { name: church.name, slug: church.slug },
            assignments: rows.map(reminded),
            ...(notes.length ? { notes } : {}),
            ...(due.days !== undefined && { days: due.days }),
            ...(othersPending && { othersPending }),
            ...(due.deadline !== undefined && { deadline: due.deadline }),
        };
        const { id: notificationId } = await writeNotification(tx, {
            churchId: church.id,
            identity,
            guardian: rows[0]!.link,
            kind: due.kind,
            locale: notificationLocale(identity.language, church.defaultLanguage),
            content,
            ministryIds: rows.map(({ schedule }) => schedule.ministryId),
            // Pending ones ask for confirmation, with a Response link each
            answerable: rows.filter(({ status }) => status === "pending"),
        });
        await tx.sentReminder.create({
            data: { notificationId, personId: due.personId, serviceId: due.serviceId, key: due.key },
            select: { id: true },
        });
        return true;
    });
}

/**
 * Job handler (every minute): sends the reminders that fell due since the last run, before each Service on its Church's
 * reminder days and before each confirmation deadline. Returns how many it sent.
 */
export async function runDueReminders(now = new Date()): Promise<number> {
    // The reminder days in use by any active Church, then only the Churches with an Assignment possibly due
    const inUse = await db.$queryRaw<{ days: number }[]>`
        SELECT DISTINCT unnest("reminderDays") AS "days" FROM "church" WHERE "active" AND "deletedAt" IS NULL`;
    const window = { since: now.getTime() - CATCH_UP_MS, through: now.getTime() };
    const rows = await db.assignment.findMany({
        where: {
            ...notDeleted,
            ...candidateWhere(
                inUse.map(({ days }) => days),
                now,
                window,
                "dispatcher",
            ),
        },
        select: deliverySelect,
    });
    if (!rows.length) return 0;
    const byChurch = Map.groupBy(rows, (row) => row.link!.church.id);
    let sent = 0;
    for (const [churchId, churchRows] of byChurch) {
        const church = churchRows[0]!.link!.church;
        // One Church (or one reminder) failing, retried next run while still due, never holds back the others
        try {
            // eslint-disable-next-line advenia/no-query-in-loop -- isolate dispatcher failures per Church so others still receive reminders
            for (const due of await dueReminders(db, churchRows, window)) {
                try {
                    if (await sendReminder(church, due)) sent += 1;
                } catch (error) {
                    logger.error({ err: error, churchId, personId: due.personId }, "reminder failed");
                }
            }
        } catch (error) {
            logger.error({ err: error, churchId }, "reminders failed");
        }
    }
    return sent;
}

function occurrence(due: Due): UpcomingReminders["reminders"][number] {
    const first = due.rows[0]!;
    const { id, name, slug } = first.link!.church;
    const service = first.schedule.service;
    return {
        id: createHash("sha256")
            .update(JSON.stringify([due.personId, due.serviceId, due.key]))
            .digest("base64url"),
        dueAt: new Date(due.dueAt).toISOString(),
        kind: due.kind,
        days: due.days ?? null,
        deadline: due.deadline ?? null,
        church: { id, name, slug },
        service: { ...service, startsAt: service.startsAt!.toISOString(), endsAt: service.endsAt!.toISOString() },
        assignments: due.rows
            .toSorted((a, b) => a.id.localeCompare(b.id))
            .map((row) => {
                const { assignmentId, ministry, position, status } = reminded(row);
                return { assignmentId, ministryId: row.schedule.ministryId, ministry, position, status: status! };
            }),
    };
}

/** All Churches share one database snapshot. Any failed read aborts the whole response. */
export async function upcomingReminders(actor: Actor): Promise<UpcomingReminders> {
    if (actor.via !== "session") throw ApiError.forbidden("Upcoming Reminders require a signed-in session", "SESSION_REQUIRED");
    return db.$transaction(
        async (tx) => {
            const now = new Date();
            const window = { since: now.getTime(), through: now.getTime() + 7 * DAY_MS };
            const churches = await tx.church.findMany({
                where: { ...notDeleted, active: true, links: { some: { active: true, person: { userId: actor.userId } } } },
                select: { reminderDays: true },
            });
            const days = [...new Set(churches.flatMap((c) => c.reminderDays))];
            const rows = await tx.assignment.findMany({
                where: { ...notDeleted, ...candidateWhere(days, now, window, { userId: actor.userId }) },
                select: snapshotSelect,
            });
            const due = await dueReminders(tx, rows, window);
            return {
                asOf: now.toISOString(),
                through: new Date(window.through).toISOString(),
                complete: true,
                reminders: due.map(occurrence).sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id)),
            };
        },
        { isolationLevel: "RepeatableRead" },
    );
}

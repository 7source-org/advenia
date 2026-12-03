// Notifications (GLOSSARY.md): written with the change that causes them (ADR 0008), grouped per Person and Church
// after a quiet window, then delivered per channel by background jobs that record the outcome.
import type { Prisma } from "@prisma/client";
import { effectiveIdentity } from "@/features/persons/service";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { communicatedPositionName } from "@/features/schedules/schemas";
import { isLocale, type Locale } from "@/i18n/config";
import { db, notDeleted } from "@/lib/db";
import { deliverEmail, emailConfigured } from "@/lib/email";
import { buildEmail } from "@/lib/email/templates";
import { env } from "@/lib/env";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { logger } from "@/lib/logger";
import type { Actor } from "@/lib/auth";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import {
    type MyNotification,
    type MyNotificationsQuery,
    type NotificationContent,
    type NotifiedAssignment,
    MAX_DELIVERY_ATTEMPTS,
    notificationContentSchema,
    notificationKindSchema,
} from "./schemas";

type Tx = Prisma.TransactionClient;

/** How long a Person's pending changes wait for more before going out (10 minutes): a newer change restarts it. */
const quietWindowMs = () => env.NOTIFICATION_QUIET_WINDOW_SECONDS * 1000;
/** A delivery still pending this long after its last attempt was lost (expired job, crashed worker): it failed. */
const STALLED_DELIVERY_MS = 2 * 60 * 60_000;
/** Groups handled per dispatcher run; the next run (every minute) takes the rest. */
const DISPATCH_BATCH = 200;

/**
 * Records, in the transaction of the change, that these Persons must hear about these Assignments (ADR 0008). Opens
 * each Person's quiet window in the Church, or restarts it when one is open.
 */
export async function recordAssignmentNotifications(
    tx: Tx,
    churchId: string,
    entries: readonly { personId: string; assignmentIds: readonly string[] }[],
    now = new Date(),
): Promise<void> {
    const byPerson = new Map<string, Set<string>>();
    for (const { personId, assignmentIds } of entries) {
        if (!assignmentIds.length) continue;
        const ids = byPerson.get(personId) ?? new Set<string>();
        for (const id of assignmentIds) ids.add(id);
        byPerson.set(personId, ids);
    }
    if (!byPerson.size) return;
    const dueAt = new Date(now.getTime() + quietWindowMs());
    const personIds = [...byPerson.keys()];
    await tx.pendingNotification.updateMany({ where: { churchId, personId: { in: personIds } }, data: { dueAt } });
    await tx.pendingNotification.createMany({
        data: personIds.map((personId) => ({
            churchId,
            personId,
            kind: "assignments",
            assignmentIds: [...byPerson.get(personId)!],
            dueAt,
        })),
    });
    // Runs when the window closes; the every-minute run catches up if this one is lost
    await enqueue("notifications.dispatch", {}, { ...transactionJobOptions(tx), startAfter: dueAt });
}

/**
 * Job handler (every minute): sends every Person whose quiet window has passed one Notification with the net effect
 * of their pending changes, and erases those changes. Returns how many Notifications it created.
 */
export async function runDueNotifications(now = new Date()): Promise<number> {
    const groups = await db.pendingNotification.groupBy({
        by: ["churchId", "personId"],
        having: { dueAt: { _max: { lte: now } } },
        orderBy: [{ churchId: "asc" }, { personId: "asc" }],
        take: DISPATCH_BATCH,
    });
    let created = 0;
    for (const { churchId, personId } of groups) {
        // One group failing (it is retried next run) never holds back the others
        try {
            if (await dispatchGroup(churchId, personId, now)) created += 1;
        } catch (error) {
            logger.error({ err: error, churchId, personId }, "notification dispatch failed");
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
    positionId: true,
    status: true,
    link: { select: { consentState: true } },
    schedule: {
        select: {
            publishedPositions: true,
            ministry: { select: { name: true } },
            service: { select: { name: true, startsAt: true, endsAt: true, timeZone: true } },
        },
    },
} satisfies Prisma.AssignmentSelect;

async function dispatchGroup(churchId: string, personId: string, now: Date): Promise<boolean> {
    return db.$transaction(async (tx) => {
        // Serialises dispatchers and a change extending the window: the rows are read and erased under this lock
        const locked = await tx.$queryRaw<{ id: string; dueAt: Date; assignmentIds: string[] }[]>`
            SELECT "id", "dueAt", "assignmentIds" FROM "pendingNotification"
            WHERE "churchId" = ${churchId} AND "personId" = ${personId}
            FOR UPDATE`;
        if (!locked.length || locked.some(({ dueAt }) => dueAt.getTime() > now.getTime())) return false;
        await tx.pendingNotification.deleteMany({ where: { id: { in: locked.map(({ id }) => id) } } });

        const church = await tx.church.findFirst({
            where: { id: churchId, active: true, ...notDeleted },
            select: { name: true, slug: true, defaultLanguage: true, requireConsent: true },
        });
        if (!church) return false;
        // Pending changes are erased whatever happens next: what each Person was told is kept per Assignment
        // (CommunicatedAssignment), so whatever is not sent now (a Person awaiting Consent) is found again from the
        // Assignments themselves. A deactivated Church takes no changes while it is so; one that was deactivated during
        // the quiet window announces nothing.
        const assignmentIds = [...new Set(locked.flatMap(({ assignmentIds }) => assignmentIds))];
        const assignments = await tx.assignment.findMany({
            where: {
                id: { in: assignmentIds },
                ...notDeleted,
                status: { not: "declined" },
                link: { personId, churchId, active: true },
                schedule: {
                    ...notDeleted,
                    status: "published",
                    service: { ...notDeleted, churchId, cancelledAt: null, endsAt: { gt: now }, startsAt: { not: null } },
                },
            },
            select: assignmentSelect,
        });
        // A Person awaiting Consent hears only the Consent request; their Assignments stay untold until they consent
        const eligible = assignments.filter(({ link }) => link && !isAwaitingConsent(church.requireConsent, link.consentState));
        const told = new Set(
            (
                await tx.communicatedAssignment.findMany({
                    where: { assignmentId: { in: eligible.map(({ id }) => id) } },
                    select: { assignmentId: true },
                })
            ).map(({ assignmentId }) => assignmentId),
        );
        const added = eligible.filter(({ id }) => !told.has(id)).map(toNotified);
        if (!added.length) return false;
        added.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.ministry.localeCompare(b.ministry));

        const identity = await effectiveIdentity(personId, tx);
        if (!identity) return false;
        const locale = notificationLocale(identity.language, church.defaultLanguage);
        const content: NotificationContent = { church: { name: church.name, slug: church.slug }, assignments: added };
        const notification = await tx.notification.create({
            data: { churchId, personId, userId: identity.userId, kind: "assignments", locale, content },
            select: { id: true },
        });
        const byId = new Map(eligible.map((assignment) => [assignment.id, assignment]));
        await tx.communicatedAssignment.createMany({
            data: added.map(({ assignmentId, startsAt, endsAt }) => ({
                assignmentId,
                personId,
                startsAt: new Date(startsAt),
                endsAt: new Date(endsAt),
                positionId: byId.get(assignmentId)!.positionId,
                status: byId.get(assignmentId)!.status,
                notificationId: notification.id,
                communicatedAt: now,
            })),
        });
        if (identity.email) {
            const delivery = await tx.notificationDelivery.create({
                data: { notificationId: notification.id, channel: "email", address: identity.email.toLowerCase() },
                select: { id: true },
            });
            await enqueue("notification.deliver", { deliveryId: delivery.id }, transactionJobOptions(tx));
        }
        return true;
    });
}

function toNotified(assignment: Prisma.AssignmentGetPayload<{ select: typeof assignmentSelect }>): NotifiedAssignment {
    const { schedule } = assignment;
    return {
        assignmentId: assignment.id,
        service: schedule.service.name,
        ministry: schedule.ministry.name,
        position: communicatedPositionName(schedule.publishedPositions, assignment.positionId),
        startsAt: schedule.service.startsAt!.toISOString(),
        endsAt: schedule.service.endsAt!.toISOString(),
        timeZone: schedule.service.timeZone,
    };
}

/** The Person's language, else the Church's default, else the Instance's. */
function notificationLocale(personLanguage: string | null, churchLanguage: string): Locale {
    if (personLanguage && isLocale(personLanguage)) return personLanguage;
    return isLocale(churchLanguage) ? churchLanguage : env.APP_DEFAULT_LOCALE;
}

export type DeliveryOutcome = "sent" | "failed" | "skipped";

/**
 * Job handler: sends one channel of a Notification. A provider error is rethrown for the queue to retry, until the
 * last attempt records the delivery as failed with that error. A delivery no longer pending is skipped (idempotent).
 */
export async function deliverNotification({ deliveryId }: { deliveryId: string }): Promise<DeliveryOutcome> {
    const delivery = await db.notificationDelivery.findUnique({
        where: { id: deliveryId },
        select: {
            status: true,
            attempts: true,
            address: true,
            notification: { select: { personId: true, userId: true, kind: true, locale: true, content: true } },
        },
    });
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
        const { notification } = delivery;
        const locale: Locale = isLocale(notification.locale) ? notification.locale : env.APP_DEFAULT_LOCALE;
        const content = notificationContentSchema.parse(notification.content);
        const identity = notification.personId ? await effectiveIdentity(notification.personId) : null;
        const { subject, element } = await buildEmail("assignments", locale, {
            name: identity?.name ?? "",
            church: content.church.name,
            items: content.assignments,
            url: notification.userId ? `${env.NEXT_PUBLIC_APP_URL}/${content.church.slug}` : null,
        });
        await deliverEmail({ to: delivery.address, locale, subject, element });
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
    return {
        id: row.id,
        kind: notificationKindSchema.parse(row.kind),
        church: row.church,
        assignments: notificationContentSchema.parse(row.content).assignments,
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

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
import { type NotificationContent, type NotifiedAssignment, notificationContentSchema } from "./schemas";

type Tx = Prisma.TransactionClient;

/** How long a Person's pending changes wait for more before going out (10 minutes): a newer change restarts it. */
const quietWindowMs = () => env.NOTIFICATION_QUIET_WINDOW_SECONDS * 1000;
/** E-mail attempts before a delivery is recorded as failed (the queue's retry limit plus the first try). */
export const MAX_DELIVERY_ATTEMPTS = 7;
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
        if (await dispatchGroup(churchId, personId, now)) created += 1;
    }
    return created;
}

const assignmentSelect = {
    id: true,
    positionId: true,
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
        const locale = recipientLocale(identity.language, church.defaultLanguage);
        const content: NotificationContent = { church: { name: church.name, slug: church.slug }, assignments: added };
        const notification = await tx.notification.create({
            data: { churchId, personId, userId: identity.userId, kind: "assignments", locale, content },
            select: { id: true },
        });
        await tx.communicatedAssignment.createMany({
            data: added.map(({ assignmentId, startsAt, endsAt }) => {
                const assignment = eligible.find(({ id }) => id === assignmentId)!;
                return {
                    assignmentId,
                    personId,
                    startsAt: new Date(startsAt),
                    endsAt: new Date(endsAt),
                    positionId: assignment.positionId,
                    notificationId: notification.id,
                    communicatedAt: now,
                };
            }),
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
function recipientLocale(personLanguage: string | null, churchLanguage: string): Locale {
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
        throw error;
    }
}

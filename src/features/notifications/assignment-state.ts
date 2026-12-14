import type { Prisma } from "@prisma/client";
import { notDeleted } from "@/lib/db";

type Tx = Prisma.TransactionClient;

/**
 * Whether the communicated state already reflects a Notification newer than this one. UUIDv7 Notification ids follow
 * creation order for one recipient, whose Notifications are written under `lockNotificationRecipient`; a state recorded
 * without a Notification (acknowledged in the app) compares by time.
 */
export function isNewerState(
    state: { notificationId: string | null; communicatedAt: Date },
    notificationId: string,
    notificationCreatedAt: Date,
) {
    return state.notificationId ? state.notificationId > notificationId : state.communicatedAt >= notificationCreatedAt;
}

/**
 * One writer at a time of what a Person is told in a Church. The Church's row comes first, as in every change made under
 * `lockChurch`, which then reaches the Person's pending Notifications: taken in the other order (the foreign key of a new
 * Notification takes it anyway), a change and a dispatcher would wait for each other.
 */
export async function lockNotificationRecipient(tx: Tx, churchId: string, personId: string): Promise<void> {
    await tx.$executeRaw`SELECT 1 FROM "church" WHERE "id" = ${churchId} FOR KEY SHARE`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`notifications:${churchId}:${personId}`}))`;
}

/** Applies the snapshot delivered by this Notification, serialized with dispatch, resend and Removal. */
export async function applyAssignmentNotification(tx: Tx, notificationId: string, personId: string, now: Date) {
    const snapshots = await tx.notificationAssignmentState.findMany({
        where: { notificationId, appliedAt: null, notification: { personId } },
        select: {
            id: true,
            assignmentId: true,
            replacesAssignmentId: true,
            startsAt: true,
            endsAt: true,
            positionId: true,
            status: true,
            createdAt: true,
            notification: { select: { createdAt: true } },
        },
    });
    if (!snapshots.length) return;
    const ids = snapshots.flatMap(({ assignmentId, replacesAssignmentId }) =>
        replacesAssignmentId ? [assignmentId, replacesAssignmentId] : [assignmentId],
    );
    const [states, qualified, current] = await Promise.all([
        tx.communicatedAssignment.findMany({
            where: { assignmentId: { in: ids } },
            select: { assignmentId: true, notificationId: true, communicatedAt: true },
        }),
        tx.notificationAssignmentState.findMany({
            where: { assignmentId: { in: ids }, appliedAt: { not: null }, notification: { personId } },
            select: { assignmentId: true, notificationId: true, createdAt: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            distinct: ["assignmentId"],
        }),
        tx.assignment.findMany({
            where: {
                id: { in: ids },
                ...notDeleted,
                status: { not: "declined" },
                link: { personId, active: true },
                schedule: { ...notDeleted, status: "published", service: { ...notDeleted, cancelledAt: null } },
            },
            select: { id: true },
        }),
    ]);
    const stateById = new Map(states.map((state) => [state.assignmentId, state]));
    const qualifiedById = new Map(qualified.map((state) => [state.assignmentId, state]));
    const currentIds = new Set(current.map(({ id }) => id));
    for (const snapshot of snapshots) {
        const { assignmentId, replacesAssignmentId, status, startsAt, endsAt, positionId } = snapshot;
        const superseded = (id: string) => {
            const state = stateById.get(id);
            const newer = qualifiedById.get(id);
            return (
                (state && isNewerState(state, notificationId, snapshot.notification.createdAt)) ||
                (newer && newer.notificationId > notificationId)
            );
        };
        if (superseded(assignmentId) || (replacesAssignmentId && superseded(replacesAssignmentId))) continue;
        if (!status || replacesAssignmentId) {
            // eslint-disable-next-line advenia/no-query-in-loop -- only some snapshots erase, each after its own superseded check, and before the upsert below
            await tx.communicatedAssignment.deleteMany({ where: { assignmentId: replacesAssignmentId ?? assignmentId, personId } });
        }
        if (status && startsAt && endsAt && positionId && currentIds.has(assignmentId)) {
            const data = { personId, notificationId, communicatedAt: now, startsAt, endsAt, positionId, status };
            // eslint-disable-next-line advenia/no-query-in-loop -- each Assignment has its own stated snapshot
            await tx.communicatedAssignment.upsert({ where: { assignmentId }, update: data, create: { assignmentId, ...data } });
        }
    }
    await tx.notificationAssignmentState.updateMany({
        where: { id: { in: snapshots.map(({ id }) => id) } },
        data: { appliedAt: now },
    });
}

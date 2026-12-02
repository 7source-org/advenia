import type { Prisma } from "@prisma/client";
import { serviceStart } from "@/features/services/local-time";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { auditMany } from "@/lib/audit";
import { notDeleted } from "@/lib/db";

type FreeReason = "linkDeactivated" | "linkRemoved";

/**
 * Logically removes active Assignments belonging to the given Links on Services that have not started yet, freeing
 * those places and advancing each affected Schedule's version. Started Services keep their historical Assignments.
 * Caller holds each affected Church's lock.
 */
export async function freeFutureAssignmentsForLinks(
    tx: Prisma.TransactionClient,
    linkIds: readonly string[],
    reason: FreeReason,
    actorUserId: string | null,
    now = new Date(),
): Promise<void> {
    if (!linkIds.length) return;
    const rows = await tx.assignment.findMany({
        where: {
            linkId: { in: [...linkIds] },
            ...notDeleted,
            schedule: { ...notDeleted, service: notDeleted },
        },
        select: {
            id: true,
            schedule: {
                select: {
                    id: true,
                    serviceId: true,
                    ministryId: true,
                    updatedAt: true,
                    service: {
                        select: {
                            churchId: true,
                            localDate: true,
                            startTime: true,
                            timeZone: true,
                            startsAt: true,
                            startOffsets: true,
                            startReviewUntil: true,
                        },
                    },
                },
            },
        },
    });
    const future = rows.filter(({ schedule }) => serviceStart(schedule.service).getTime() > now.getTime());
    if (!future.length) return;

    await tx.assignment.updateMany({
        where: { id: { in: future.map(({ id }) => id) }, ...notDeleted },
        data: { deletedAt: now },
    });

    const schedules = new Map<string, Date>();
    for (const { schedule } of future) {
        if (!schedules.has(schedule.id)) schedules.set(schedule.id, schedule.updatedAt);
    }
    const maxUpdatedAt = [...schedules.values()].reduce((max, date) => (date > max ? date : max), new Date(0));
    await tx.schedule.updateMany({
        where: { id: { in: [...schedules.keys()] }, ...notDeleted },
        data: { updatedAt: nextUpdatedAt(maxUpdatedAt) },
    });

    await auditMany(
        future.map(({ id, schedule }) => ({
            action: "assignment.remove",
            entity: "assignment",
            entityId: id,
            userId: actorUserId,
            churchId: schedule.service.churchId,
            metadata: {
                serviceId: schedule.serviceId,
                ministryId: schedule.ministryId,
                scheduleId: schedule.id,
                reason,
            },
        })),
        tx,
    );
}

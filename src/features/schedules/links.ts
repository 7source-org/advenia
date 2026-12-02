import type { Prisma } from "@prisma/client";
import type { PersonAssignmentExport } from "@/features/privacy/schemas";
import { serviceStart } from "@/features/services/local-time";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { auditMany } from "@/lib/audit";
import { db, notDeleted } from "@/lib/db";
import { publishedPositionsSchema } from "./schemas";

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

/**
 * Batched lookup of published Assignments a Person currently holds across the given Churches for privacy views
 * and exports. Excludes unpublished Drafts, logically deleted rows and anonymised historical rows (`linkId: null`).
 */
export async function personAssignmentsAcrossChurches(
    churchIds: readonly string[],
    personId: string,
): Promise<Map<string, PersonAssignmentExport[]>> {
    const result = new Map<string, PersonAssignmentExport[]>(churchIds.map((churchId) => [churchId, []]));
    if (!churchIds.length) return result;

    const rows = await db.assignment.findMany({
        where: {
            ...notDeleted,
            status: { in: ["pending", "confirmed", "declined"] },
            link: { personId, churchId: { in: [...churchIds] } },
            schedule: {
                ...notDeleted,
                status: "published",
                service: {
                    churchId: { in: [...churchIds] },
                    ...notDeleted,
                    pausedAt: null,
                },
            },
        },
        select: {
            id: true,
            scheduleId: true,
            positionId: true,
            status: true,
            respondedAt: true,
            schedule: {
                select: {
                    publishedPositions: true,
                    confirmationDeadlineDate: true,
                    ministry: { select: { id: true, name: true } },
                    service: {
                        select: {
                            id: true,
                            churchId: true,
                            name: true,
                            localDate: true,
                            startTime: true,
                            endTime: true,
                            endsNextDay: true,
                            timeZone: true,
                            cancelledAt: true,
                        },
                    },
                },
            },
        },
        orderBy: [
            { schedule: { service: { localDate: "asc" } } },
            { schedule: { service: { startTime: "asc" } } },
            { schedule: { serviceId: "asc" } },
            { schedule: { ministry: { nameKey: "asc" } } },
            { createdAt: "asc" },
            { id: "asc" },
        ],
    });

    for (const row of rows) {
        if (row.status === "draft") continue;
        const service = row.schedule.service;
        const communicated = publishedPositionsSchema.parse(row.schedule.publishedPositions);
        const positionName = communicated.find(({ positionId }) => positionId === row.positionId)?.name ?? null;
        result.get(service.churchId)?.push({
            id: row.id,
            scheduleId: row.scheduleId,
            status: row.status,
            respondedAt: row.respondedAt,
            confirmationDeadline: row.schedule.confirmationDeadlineDate,
            service: {
                id: service.id,
                name: service.name,
                localDate: service.localDate,
                startTime: service.startTime,
                endTime: service.endTime,
                endsNextDay: service.endsNextDay,
                timeZone: service.timeZone,
                status: service.cancelledAt ? "cancelled" : "scheduled",
            },
            ministry: {
                id: row.schedule.ministry.id,
                name: row.schedule.ministry.name,
            },
            position: {
                id: row.positionId,
                name: positionName,
            },
        });
    }
    return result;
}

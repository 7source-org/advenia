import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { ApiError } from "@/lib/api/errors";
import { auditMany } from "@/lib/audit";
import { notDeleted } from "@/lib/db";

const draftReference = { id: true, serviceId: true, ministryId: true } satisfies Prisma.ScheduleSelect;
type DraftReference = Prisma.ScheduleGetPayload<{ select: typeof draftReference }>;

export async function discardSchedules(
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    drafts: readonly DraftReference[],
    deletedAt = new Date(),
) {
    if (!drafts.length) return;
    const ids = drafts.map(({ id }) => id);
    await tx.assignment.updateMany({ where: { scheduleId: { in: ids }, ...notDeleted }, data: { deletedAt } });
    await tx.schedule.updateMany({ where: { id: { in: ids }, ...notDeleted }, data: { deletedAt } });
    await auditMany(
        drafts.map(({ id, ...metadata }) => ({
            action: "schedule.discard",
            entity: "schedule",
            entityId: id,
            userId: context.actor.userId,
            churchId: context.church.id,
            metadata,
        })),
        tx,
    );
}

export async function discardSchedulesForDeletedService(tx: Prisma.TransactionClient, context: ChurchContext, serviceId: string) {
    const drafts = await tx.schedule.findMany({ where: { serviceId, ...notDeleted }, select: draftReference });
    await discardSchedules(tx, context, drafts);
}

type PlanChange = { serviceId: string; next: readonly { ministryId: string }[] };

export async function requireDraftConfirmation(
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    changes: readonly PlanChange[],
    discardDraftIds: readonly string[] = [],
) {
    if (!changes.length) return;
    const plans = new Map(changes.map(({ serviceId, next }) => [serviceId, new Set(next.map(({ ministryId }) => ministryId))]));
    const drafts = await tx.schedule.findMany({
        where: { serviceId: { in: [...plans.keys()] }, ...notDeleted },
        select: draftReference,
    });
    const unlinked = drafts.filter(({ serviceId, ministryId }) => !plans.get(serviceId)?.has(ministryId));
    const confirmed = new Set(discardDraftIds);
    if (unlinked.some(({ id }) => !confirmed.has(id))) {
        throw ApiError.conflict(
            "Confirm discarding the Drafts for Ministries removed from the Service plan",
            "SERVICE_DRAFT_DISCARD_REQUIRED",
            {
                draftIds: unlinked.map(({ id }) => id).toSorted(),
            },
        );
    }
    await discardSchedules(tx, context, unlinked);
}

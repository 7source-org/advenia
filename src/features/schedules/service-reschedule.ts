import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import type { Service } from "@/features/services/schemas";
import { auditMany } from "@/lib/audit";
import { notDeleted } from "@/lib/db";
import type { WebhookEvent } from "@/lib/webhooks";
import { activeAssignmentAuditMetadata } from "./drafts";

type AnnouncedHours = Pick<Service, "localDate" | "startTime" | "endTime" | "endsNextDay">;

function announcedHoursOf({ localDate, startTime, endTime, endsNextDay }: AnnouncedHours) {
    return { localDate, startTime, endTime, endsNextDay };
}

/** The Service write has already refreshed the published schedules in this transaction. */
export async function recordPublishedServiceReschedule(
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    previous: AnnouncedHours,
    current: AnnouncedHours & { id: string },
): Promise<WebhookEvent[]> {
    const from = announcedHoursOf(previous);
    const to = announcedHoursOf(current);
    if (
        from.localDate === to.localDate &&
        from.startTime === to.startTime &&
        from.endTime === to.endTime &&
        from.endsNextDay === to.endsNextDay
    )
        return [];

    const schedules = await tx.schedule.findMany({
        where: { serviceId: current.id, status: "published", ...notDeleted },
        select: {
            id: true,
            ministryId: true,
            publishedAt: true,
            confirmationDeadlineDate: true,
            assignments: {
                where: { ...notDeleted, status: "pending" },
                select: { id: true, link: { select: { personId: true, consentState: true } } },
            },
        },
    });
    if (!schedules.length) return [];
    const church = await tx.church.findFirstOrThrow({
        where: { id: context.church.id, ...notDeleted },
        select: { requireConsent: true },
    });
    const changes = schedules.map(({ id, ministryId, publishedAt, confirmationDeadlineDate, assignments }) => ({
        id,
        assignments,
        data: {
            scheduleId: id,
            serviceId: current.id,
            ministryId,
            from,
            to,
            publishedAt: publishedAt?.toISOString() ?? null,
            confirmationDeadline: confirmationDeadlineDate,
        },
    }));
    await auditMany(
        changes.map(({ id, assignments, data }) => ({
            action: "schedule.reschedule",
            entity: "schedule",
            entityId: id,
            userId: context.actor.userId,
            churchId: context.church.id,
            metadata: { ...data, ...activeAssignmentAuditMetadata(assignments, church.requireConsent) },
        })),
        tx,
    );
    return changes.map(({ data }) => ({ churchId: context.church.id, type: "schedule.rescheduled", data }));
}

import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ChurchContext } from "@/features/churches/service";
import { recordAssignmentNotifications } from "@/features/notifications/service";
import type { Service } from "@/features/services/schemas";
import { auditMany } from "@/lib/audit";
import { notDeleted } from "@/lib/db";
import type { WebhookEvent } from "@/lib/webhooks";
import { activeAssignmentAuditMetadata, notifiedPersonsOf } from "./drafts";

export const announcedHoursSchema = z.object({
    localDate: z.string(),
    startTime: z.string(),
    endTime: z.string(),
    endsNextDay: z.boolean(),
});

type AnnouncedHours = z.infer<typeof announcedHoursSchema>;
type ServiceRescheduleSnapshot = Pick<Service, "localDate" | "startTime" | "endTime" | "endsNextDay" | "startsAt" | "endsAt"> & {
    cancelledAt: Date | null;
};

function announcedHoursOf({ localDate, startTime, endTime, endsNextDay }: AnnouncedHours): AnnouncedHours {
    return { localDate, startTime, endTime, endsNextDay };
}

export function sameAnnouncedHours(a: AnnouncedHours, b: AnnouncedHours): boolean {
    return a.localDate === b.localDate && a.startTime === b.startTime && a.endTime === b.endTime && a.endsNextDay === b.endsNextDay;
}

/** The Service write has already refreshed the published Schedules in this transaction. */
export async function recordPublishedServiceReschedule(
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    previous: ServiceRescheduleSnapshot,
    current: ServiceRescheduleSnapshot & { id: string },
): Promise<WebhookEvent[]> {
    if (current.cancelledAt || !current.startsAt || !current.endsAt) return [];
    const from = announcedHoursOf(previous);
    const to = announcedHoursOf(current);
    const hoursChanged = !sameAnnouncedHours(from, to);
    const resolvedFromPending = !previous.startsAt || !previous.endsAt;
    if (!hoursChanged && !resolvedFromPending) return [];

    const schedules = await tx.schedule.findMany({
        where: {
            serviceId: current.id,
            status: "published",
            ...notDeleted,
            ...(hoursChanged ? {} : { pendingRescheduleFrom: { not: Prisma.DbNull } }),
        },
        select: {
            id: true,
            ministryId: true,
            publishedAt: true,
            confirmationDeadlineDate: true,
            pendingRescheduleFrom: true,
            assignments: {
                where: { ...notDeleted, status: "pending" },
                select: { id: true, link: { select: { personId: true, consentState: true } } },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            },
        },
        orderBy: { id: "asc" },
    });
    if (!schedules.length) return [];

    const pendingIds = schedules.filter(({ pendingRescheduleFrom }) => pendingRescheduleFrom !== null).map(({ id }) => id);
    if (pendingIds.length) {
        await tx.schedule.updateMany({
            where: { id: { in: pendingIds }, ...notDeleted },
            data: { pendingRescheduleFrom: Prisma.DbNull },
        });
    }

    const church = await tx.church.findFirstOrThrow({
        where: { id: context.church.id, ...notDeleted },
        select: { requireConsent: true },
    });
    const changes = schedules.map(({ id, ministryId, publishedAt, confirmationDeadlineDate, pendingRescheduleFrom, assignments }) => {
        const parsedPending = announcedHoursSchema.safeParse(pendingRescheduleFrom);
        return {
            id,
            assignments,
            data: {
                scheduleId: id,
                serviceId: current.id,
                ministryId,
                from: parsedPending.success ? parsedPending.data : from,
                to,
                publishedAt: publishedAt?.toISOString() ?? null,
                confirmationDeadline: confirmationDeadlineDate,
            },
        };
    });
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
    // Everyone who did not decline is Pending again: they hear the new hours after the quiet window
    await recordAssignmentNotifications(tx, context.church.id, notifiedPersonsOf(schedules.flatMap(({ assignments }) => assignments)));
    return changes.map(({ data }) => ({ churchId: context.church.id, type: "schedule.rescheduled", data }));
}

// Answering an Assignment (confirm or decline): the one set of rules for the app, the API and Response links.
import type { Prisma } from "@prisma/client";
import type { NotificationRecipient } from "@/features/notifications/schemas";
import { recordDeclineNotifications } from "@/features/notifications/service";
import type { Service } from "@/features/services/schemas";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { notDeleted } from "@/lib/db";
import { type AssignmentResponse, communicatedPositionName } from "./schemas";

type Tx = Prisma.TransactionClient;

/** Why the Service takes no answers now (cancelled, hours under review, ended), or null when it does. */
export function responseUnavailableError(service: Pick<Service, "status" | "timeStatus" | "endsAt">, now = new Date()): ApiError | null {
    if (service.status === "cancelled") {
        return ApiError.conflict("Responses are closed because this Service was cancelled", "SCHEDULE_SERVICE_CANCELLED");
    }
    if (service.timeStatus !== "resolved" || service.endsAt === null) {
        return ApiError.conflict("Responses are suspended while this Service's hours are under review", "SCHEDULE_SERVICE_TIME_PENDING");
    }
    if (service.endsAt.getTime() <= now.getTime()) {
        return ApiError.conflict("This Service has already ended and no longer accepts responses", "SCHEDULE_SERVICE_ENDED");
    }
    return null;
}

export function serviceAcceptsResponses(service: Pick<Service, "status" | "timeStatus" | "endsAt">, now = new Date()): boolean {
    return responseUnavailableError(service, now) === null;
}

export function assertServiceAcceptsResponses(service: Pick<Service, "status" | "timeStatus" | "endsAt">, now = new Date()) {
    const error = responseUnavailableError(service, now);
    if (error) throw error;
}

/** Who hears about a decline: the Ministry's leaders, or the Church administrators when it has none. */
export async function declineRecipientsOf(tx: Tx, churchId: string, ministryId: string) {
    const leaders = await tx.ministryLeader.findMany({
        where: { ministryId, ...notDeleted, link: { churchId, active: true } },
        select: { link: { select: { personId: true } } },
        orderBy: { id: "asc" },
    });
    const leaderIds = [...new Set(leaders.map(({ link }) => link.personId))];
    if (leaderIds.length) {
        return { recipientRole: "ministryLeaders" as const, recipientPersonIds: leaderIds };
    }
    const admins = await tx.link.findMany({
        where: { churchId, active: true, churchAdministrator: true },
        select: { personId: true },
        orderBy: { id: "asc" },
    });
    return {
        recipientRole: "churchAdministrators" as const,
        recipientPersonIds: [...new Set(admins.map(({ personId }) => personId))],
    };
}

export type AnswerTarget = {
    churchId: string;
    service: Pick<Service, "status" | "timeStatus" | "endsAt" | "updatedAt">;
    schedule: {
        id: string;
        serviceId: string;
        ministryId: string;
        publishedAt: Date | null;
        requiresPublicationVersion: boolean;
        publishedPositions: Prisma.JsonValue;
        updatedAt: Date;
    };
    assignment: { id: string; status: string; positionId: string; personId: string };
};

/**
 * Confirms or declines a published Assignment for its Person, under the caller's planning and Church locks: the
 * Service must take answers and the answer must name the current publication (`publishedAt`; without it, only a
 * Schedule never republished or rescheduled). Answering as it stands changes nothing; a declined Assignment stays
 * declined. A decline tells the Ministry's leaders (or the Church administrators), never the decliner. Returns whether
 * the Assignment changed.
 */
export async function answerAssignment(
    tx: Tx,
    { churchId, service, schedule, assignment }: AnswerTarget,
    { response, publishedAt }: { response: AssignmentResponse; publishedAt?: string },
    { userId, via, answeredBy = "person" }: { userId: string | null; via: "app" | "responseLink"; answeredBy?: NotificationRecipient },
    now = new Date(),
): Promise<boolean> {
    assertServiceAcceptsResponses(service, now);
    if (publishedAt ? Date.parse(publishedAt) !== schedule.publishedAt?.getTime() : schedule.requiresPublicationVersion) {
        throw ApiError.conflict("This Schedule has a new publication. Refresh it before responding", "SCHEDULE_PUBLICATION_CHANGED");
    }
    const targetStatus = response === "confirm" ? "confirmed" : "declined";
    if (assignment.status === targetStatus) return false;
    if (assignment.status === "declined") {
        throw ApiError.conflict("This Assignment was declined. Ask a Ministry leader to assign you again", "SCHEDULE_ASSIGNMENT_DECLINED");
    }

    const updatedAt = nextUpdatedAt(new Date(Math.max(service.updatedAt.getTime(), schedule.updatedAt.getTime())));
    await tx.assignment.update({
        where: { id: assignment.id, scheduleId: schedule.id, ...notDeleted },
        data: {
            status: targetStatus,
            respondedAt: now,
            declinedPositionName:
                targetStatus === "declined" ? communicatedPositionName(schedule.publishedPositions, assignment.positionId) : null,
        },
    });
    await tx.schedule.update({ where: { id: schedule.id, ...notDeleted }, data: { updatedAt } });

    const recipients = targetStatus === "declined" ? await declineRecipientsOf(tx, churchId, schedule.ministryId) : null;
    if (recipients) {
        const others = recipients.recipientPersonIds.filter((personId) => personId !== assignment.personId);
        await recordDeclineNotifications(tx, churchId, others, assignment.id, now);
    }
    await audit(
        {
            action: targetStatus === "confirmed" ? "assignment.confirm" : "assignment.decline",
            entity: "assignment",
            entityId: assignment.id,
            userId,
            churchId,
            metadata: {
                serviceId: schedule.serviceId,
                ministryId: schedule.ministryId,
                scheduleId: schedule.id,
                positionId: assignment.positionId,
                personId: assignment.personId,
                previousStatus: assignment.status,
                respondedAt: now.toISOString(),
                ...(via === "responseLink" && { via, answeredBy }),
                ...(recipients ?? {}),
            },
        },
        tx,
    );
    return true;
}

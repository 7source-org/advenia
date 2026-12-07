// Service-lifecycle hooks for Schedules (Draft discard, published-Schedule protection, cancellation and reopening).
import { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { recordCancellationNotifications } from "@/features/notifications/service";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { auditMany } from "@/lib/audit";
import { notDeleted } from "@/lib/db";

export function isAwaitingConsent(requireConsent: boolean, consentState: string): boolean {
    return requireConsent && (consentState === "notRequested" || consentState === "pending");
}

/** Who hears about a decline or completed Swap: the Ministry's leaders, or the Church administrators when it has none. */
export async function declineRecipientsOf(tx: Prisma.TransactionClient, churchId: string, ministryId: string) {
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

export function activeAssignmentAuditMetadata(
    assignments: readonly { id: string; link: { personId: string; consentState: string } | null }[],
    requireConsent: boolean,
) {
    return {
        assignmentIds: assignments.map((assignment) => assignment.id),
        personIds: [...new Set(assignments.flatMap(({ link }) => (link ? [link.personId] : [])))],
        awaitingConsentPersonIds: [
            ...new Set(
                assignments.flatMap(({ link }) => (link && isAwaitingConsent(requireConsent, link.consentState) ? [link.personId] : [])),
            ),
        ],
    };
}

const scheduleReference = { id: true, serviceId: true, ministryId: true, status: true } satisfies Prisma.ScheduleSelect;
type DraftReference = Pick<Prisma.ScheduleGetPayload<{ select: typeof scheduleReference }>, "id" | "serviceId" | "ministryId">;

export async function publishedServiceIds(tx: Prisma.TransactionClient, serviceIds: readonly string[]): Promise<Set<string>> {
    if (!serviceIds.length) return new Set();
    const rows = await tx.schedule.findMany({
        where: { serviceId: { in: [...serviceIds] }, status: "published", ...notDeleted },
        select: { serviceId: true },
        distinct: ["serviceId"],
    });
    return new Set(rows.map(({ serviceId }) => serviceId));
}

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
    const schedules = await tx.schedule.findMany({ where: { serviceId, ...notDeleted }, select: scheduleReference });
    if (schedules.some(({ status }) => status === "published")) {
        throw ApiError.conflict("A Service with a published Schedule cannot be deleted", "SERVICE_HAS_PUBLISHED_SCHEDULE");
    }
    await discardSchedules(tx, context, schedules);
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
    const schedules = await tx.schedule.findMany({
        where: { serviceId: { in: [...plans.keys()] }, ...notDeleted },
        select: scheduleReference,
    });
    const unlinked = schedules.filter(({ serviceId, ministryId }) => !plans.get(serviceId)?.has(ministryId));
    if (unlinked.some(({ status }) => status === "published")) {
        throw ApiError.conflict(
            "Remove the published Schedule before removing this Ministry from the Service",
            "SERVICE_MINISTRY_HAS_PUBLISHED_SCHEDULE",
        );
    }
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

/** The Persons to notify about these Assignments, each with theirs (Assignments without a Link have nobody). */
export function notifiedPersonsOf(assignments: readonly { id: string; link: { personId: string } | null }[]) {
    return assignments.flatMap(({ id, link }) => (link ? [{ personId: link.personId, assignmentIds: [id] }] : []));
}

/**
 * Tells the Persons of the Service's published Schedules at once (their Notifications) and records notification-ready audit metadata for each
 * published Schedule on a newly cancelled Service.
 * Draft Schedules stay untouched and generate no Assignment notifications.
 */
export async function recordCancelledPublishedSchedules(
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    serviceId: string,
    cancelledAt: Date,
) {
    const schedules = await tx.schedule.findMany({
        where: { serviceId, status: "published", ...notDeleted },
        select: {
            id: true,
            ministryId: true,
            assignments: {
                where: { ...notDeleted, status: { not: "declined" } },
                select: { id: true, link: { select: { personId: true, consentState: true } } },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            },
        },
        orderBy: { id: "asc" },
    });
    if (!schedules.length) return;
    const church = await tx.church.findFirstOrThrow({
        where: { id: context.church.id, ...notDeleted },
        select: { requireConsent: true },
    });
    await auditMany(
        schedules.map(({ id, ministryId, assignments }) => ({
            action: "schedule.service_cancelled",
            entity: "schedule",
            entityId: id,
            userId: context.actor.userId,
            churchId: context.church.id,
            metadata: {
                serviceId,
                ministryId,
                cancelledAt: cancelledAt.toISOString(),
                ...activeAssignmentAuditMetadata(assignments, church.requireConsent),
            },
        })),
        tx,
    );
    await recordCancellationNotifications(tx, context.church.id, notifiedPersonsOf(schedules.flatMap(({ assignments }) => assignments)));
}

/**
 * Recovers published Schedules of a reopened Service as Drafts, clearing published snapshot/deadline fields while
 * keeping `publishedAt` non-null so republication can be distinguished and retaining explicit overrides and roster.
 */
export async function reopenPublishedSchedulesAsDrafts(
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    serviceId: string,
    reopenedAt: Date,
) {
    const schedules = await tx.schedule.findMany({
        where: { serviceId, status: "published", ...notDeleted },
        select: {
            id: true,
            ministryId: true,
            updatedAt: true,
            assignments: {
                where: { ...notDeleted, status: { not: "declined" } },
                select: { id: true, link: { select: { personId: true } } },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            },
        },
        orderBy: { id: "asc" },
    });
    if (!schedules.length) return;
    const maxUpdatedAt = schedules.reduce((max, { updatedAt }) => (updatedAt > max ? updatedAt : max), reopenedAt);
    const updatedAt = nextUpdatedAt(maxUpdatedAt);
    await tx.schedule.updateMany({
        where: { id: { in: schedules.map(({ id }) => id) }, status: "published", ...notDeleted },
        data: {
            status: "draft",
            publishedPositions: Prisma.DbNull,
            publishedFromFingerprint: null,
            confirmationDeadlineDate: null,
            pendingRescheduleFrom: Prisma.DbNull,
            updatedAt,
        },
    });
    await auditMany(
        schedules.map(({ id, ministryId, assignments }) => ({
            action: "schedule.reopen_draft",
            entity: "schedule",
            entityId: id,
            userId: context.actor.userId,
            churchId: context.church.id,
            metadata: {
                serviceId,
                ministryId,
                assignmentIds: assignments.map((assignment) => assignment.id),
                personIds: [...new Set(assignments.flatMap(({ link }) => (link ? [link.personId] : [])))],
            },
        })),
        tx,
    );
}

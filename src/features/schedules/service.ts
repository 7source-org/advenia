import { createHash } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { Prisma } from "@prisma/client";
import { type ChurchContext, resolveChurchContext } from "@/features/churches/service";
import { toMinistryAppearance } from "@/features/ministries/schemas";
import {
    notNotifiedAssignmentIds,
    recordAssignmentNotifications,
    recordCancellationNotifications,
    resendAssignment,
} from "@/features/notifications/service";
import { lockChurch, pageOfSchedulePeople, schedulePeople } from "@/features/persons/service";
import { announceConsentRequests, requestConsentForScheduledPeople } from "@/features/privacy/service";
import { IMPLICIT_POSITION_PREFIX, lockServicePlanning, serviceOrder } from "@/features/services/plan";
import type { Service, ServicePlanMinistry } from "@/features/services/schemas";
import {
    prepareServiceMonth,
    reconcileServiceHoursIfOutdated,
    reconcileServiceIfOutdated,
    serviceSelect,
    serviceWhere,
    toService,
} from "@/features/services/service";
import { canActorInitiateSwaps, swappableColleagueAssignments } from "@/features/swaps/eligibility";
import { expireStartedSwaps, voidSwapsForAssignments, voidSwapsForFilledPosition, voidSwapsForSchedule } from "@/features/swaps/void";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError, INTERNAL_FAILURE } from "@/lib/api/errors";
import { toPrismaPage } from "@/lib/api/pagination";
import { audit, auditMany } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { can, ministryRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { getLogger } from "@/lib/logger";
import {
    assignmentsHeld,
    type ConflictService,
    conflictsAt,
    dateSpan,
    isLive,
    unavailabilitiesHolding,
} from "@/features/unavailability/conflicts";
import { emitEvent, emitEvents, type WebhookEvent } from "@/lib/webhooks";
import { confirmationDeadlineDateOf, isConfirmationOverdue } from "./deadline";
import { answerAssignment, serviceAcceptsResponses } from "./responses";
import { activeAssignmentAuditMetadata, discardSchedules, isAwaitingConsent, notifiedPersonsOf } from "./drafts";
import {
    type AddAssignmentInput,
    type ListSchedulesQuery,
    type MonthPublishPreview,
    type MonthPublishPreviewQuery,
    type MonthPublishResult,
    type MoveAssignmentInput,
    type MyAssignments,
    type MyAssignmentsQuery,
    type PublishBlocker,
    type PublishMonthInput,
    type RespondToAssignmentInput,
    type SaveCoverageInput,
    type Schedule,
    type ScheduleCandidates,
    type ScheduleCandidatesQuery,
    type Conflict,
    type DeclineAssignmentsInput,
    type DeclinedAssignments,
    type ScheduleConflict,
    type ScheduleKey,
    type ScheduleMonth,
    type UrgencyBadge,
    communicatedPositionName,
    publishedPositionsSchema,
    targetOverridesSchema,
} from "./schemas";

export {
    getMonthlySchedule,
    getUnifiedSchedule,
    everyMinistrySheets,
    everyServiceSheets,
    monthlyScheduleSheet,
    previewMonthSheets,
    unifiedScheduleSheet,
} from "./notice-board";

export {
    applyMonthSchedulesAutoFill,
    applySingleScheduleAutoFill,
    previewMonthSchedulesAutoFill,
    previewSingleScheduleAutoFill,
} from "./auto-fill";

export const assignmentRosterSelect = {
    id: true,
    status: true,
    respondedAt: true,
    positionId: true,
    linkId: true,
} satisfies Prisma.AssignmentSelect;

const scheduleSelect = {
    id: true,
    status: true,
    targetOverrides: true,
    publishedPositions: true,
    publishedFromFingerprint: true,
    publishedAt: true,
    requiresPublicationVersion: true,
    confirmationDeadlineDate: true,
    updatedAt: true,
    assignments: {
        where: notDeleted,
        select: {
            ...assignmentRosterSelect,
            link: { select: { personId: true, active: true, consentState: true } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    },
} satisfies Prisma.ScheduleSelect;
type ScheduleRow = Prisma.ScheduleGetPayload<{ select: typeof scheduleSelect }>;
type Tx = Prisma.TransactionClient;
const scheduleVersion = (service: Date, schedule?: Date) => new Date(Math.max(+service, schedule?.getTime() ?? 0));
/** Versions of Drafts the assistant created, for conflict detection. The discard itself checks again under lock. */
export async function draftVersions(tx: Tx, ids: string[]) {
    const rows = await tx.schedule.findMany({
        where: { id: { in: ids }, status: "draft", ...notDeleted },
        select: { id: true, updatedAt: true, service: { select: { updatedAt: true } } },
    });
    return new Map(rows.map((r) => [r.id, +scheduleVersion(r.service.updatedAt, r.updatedAt)]));
}

const scheduleNotFound = () => ApiError.notFound("This Ministry has no plan at this Service", "SCHEDULE_PLAN_NOT_FOUND");
const publishedScheduleImmutable = () => ApiError.conflict("Published Schedules cannot be edited as Drafts", "SCHEDULE_ALREADY_PUBLISHED");
const declinedAssignmentImmutable = () =>
    ApiError.conflict(
        "Declined Assignments cannot be moved or removed. Assign the Person again to add them back",
        "SCHEDULE_ASSIGNMENT_DECLINED",
    );

function serviceSummary({ id, name, localDate, startTime, endTime, endsNextDay, timeZone, status, timeStatus, hasStarted }: Service) {
    return { id, name, localDate, startTime, endTime, endsNextDay, timeZone, status, timeStatus, hasStarted };
}

export function publishBlockersOf({
    service,
    plan,
    rosterCount,
    unresolvedCount,
}: {
    service: Pick<Service, "hasStarted" | "status" | "timeStatus">;
    plan: Pick<ServicePlanMinistry, "needsReview">;
    rosterCount: number;
    unresolvedCount: number;
}): PublishBlocker[] {
    const blockers: PublishBlocker[] = [];
    if (service.hasStarted) blockers.push("serviceStarted");
    if (service.status === "cancelled") blockers.push("serviceCancelled");
    if (service.timeStatus !== "resolved") blockers.push("serviceTimePending");
    if (plan.needsReview) blockers.push("planNeedsReview");
    if (unresolvedCount > 0) blockers.push("unresolvedAssignments");
    if (rosterCount === 0) blockers.push("noAssignments");
    return blockers;
}

export async function listSchedules(context: ChurchContext, query: ListSchedulesQuery): Promise<ScheduleMonth> {
    authorize(context, "church:schedules");
    const { month, where: monthWhere } = await prepareServiceMonth(context, query.month);
    return db.$transaction(
        async (tx) => {
            const ministries = await tx.ministry.findMany({
                where: { churchId: context.church.id, ...notDeleted },
                select: {
                    id: true,
                    name: true,
                    leaders: {
                        where: { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } },
                        select: { id: true },
                        take: 1,
                    },
                },
                orderBy: [{ nameKey: "asc" }, { id: "asc" }],
            });
            const allowed = ministries.filter(({ id }) => !query.ministryId || id === query.ministryId);
            if (query.ministryId && !allowed.length) throw ApiError.notFound("Ministry not found", "MINISTRY_NOT_FOUND");
            const allowedIds = allowed.map(({ id }) => id);
            const manageIds = allowed
                .filter(({ leaders }) =>
                    can({ ministryRoles: ministryRolesOf(context.churchRoles, leaders.length > 0) }, "ministry:manage-schedules"),
                )
                .map(({ id }) => id);
            const inspectAll = can(context, "church:inspect-schedules");
            const planVisibleIds = inspectAll ? allowedIds : manageIds;
            const planVisibleSet = new Set(planVisibleIds);
            const publishedFilter = { ...notDeleted, status: "published" as const, ministryId: { in: allowedIds } };
            const serviceFilter: Prisma.ServiceWhereInput = planVisibleIds.length
                ? {
                      OR: [
                          { positions: { some: { ...notDeleted, ministryId: { in: planVisibleIds } } } },
                          { schedules: { some: publishedFilter } },
                      ],
                  }
                : { schedules: { some: publishedFilter } };
            const where = { ...monthWhere, ...serviceFilter };
            const visibleSchedulesWhere: Prisma.ScheduleWhereInput = manageIds.length
                ? { ...notDeleted, ministryId: { in: allowedIds }, OR: [{ status: "published" }, { ministryId: { in: manageIds } }] }
                : publishedFilter;
            const [services, total] = await Promise.all([
                tx.service.findMany({
                    where,
                    select: {
                        ...serviceSelect,
                        positions: { ...serviceSelect.positions, where: { ...notDeleted, ministryId: { in: allowedIds } } },
                        schedules: { where: visibleSchedulesWhere, select: { ministryId: true, status: true } },
                    },
                    orderBy: serviceOrder,
                    ...toPrismaPage(query),
                }),
                tx.service.count({ where }),
            ]);
            const summaries = new Map(services.map(({ schedules: _, ...row }) => [row.id, toService(row)]));
            // The Conflict count of each Schedule the reader manages, by Service and Ministry (nothing for anyone else)
            const managed = manageIds.length
                ? await tx.schedule.findMany({
                      where: { ...notDeleted, ministryId: { in: manageIds }, serviceId: { in: [...summaries.keys()] } },
                      select: { serviceId: true, ministryId: true, assignments: scheduleSelect.assignments },
                  })
                : [];
            const conflicts = await assignmentConflicts(
                tx,
                context.church.id,
                managed.map(({ serviceId, assignments }) => ({ service: summaries.get(serviceId)!, roster: assignments })),
            );
            const conflictCounts = new Map(
                managed.map(({ serviceId, ministryId, assignments }) => [
                    `${serviceId}:${ministryId}`,
                    assignments.reduce((sum, { id }) => sum + (conflicts.get(id)?.length ?? 0), 0),
                ]),
            );
            const manageSet = new Set(manageIds);
            return {
                month,
                ministries: ministries.map(({ id, name, leaders }) => ({
                    ministryId: id,
                    name,
                    canManage: can(
                        { ministryRoles: ministryRolesOf(context.churchRoles, leaders.length > 0) },
                        "ministry:manage-schedules",
                    ),
                })),
                data: services.map(({ schedules, id }) => {
                    const service = summaries.get(id)!;
                    const statusByMinistry = new Map(schedules.map(({ ministryId, status }) => [ministryId, status]));
                    return {
                        service: serviceSummary(service),
                        ministries: service.ministries
                            .filter(({ ministryId }) => statusByMinistry.get(ministryId) === "published" || planVisibleSet.has(ministryId))
                            .map(({ ministryId, name }) => ({
                                ministryId,
                                name,
                                status: statusByMinistry.get(ministryId) ?? "absent",
                                ...(manageSet.has(ministryId) && { conflictCount: conflictCounts.get(`${service.id}:${ministryId}`) ?? 0 }),
                            })),
                    };
                }),
                pagination: { page: query.page, pageSize: query.pageSize, total },
            };
        },
        { isolationLevel: "RepeatableRead" },
    );
}

async function resolveMinistryStanding(tx: Tx, context: ChurchContext, ministryId: string) {
    const ministry = await tx.ministry.findFirst({
        where: { id: ministryId, churchId: context.church.id, ...notDeleted },
        select: {
            id: true,
            name: true,
            leaders: { where: { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } }, select: { id: true }, take: 1 },
        },
    });
    if (!ministry) throw scheduleNotFound();
    const subject = { ministryRoles: ministryRolesOf(context.churchRoles, ministry.leaders.length > 0) };
    return {
        ministry: { ministryId: ministry.id, name: ministry.name },
        subject,
        manages: can(subject, "ministry:manage-schedules"),
        inspects: can(context, "church:inspect-schedules"),
    };
}

async function requireScheduleManager(tx: Tx, context: ChurchContext, ministryId: string) {
    const standing = await resolveMinistryStanding(tx, context, ministryId);
    authorize(standing.subject, "ministry:manage-schedules");
    return standing;
}

function planFor(service: Service, ministryId: string): ServicePlanMinistry {
    const plan = service.ministries.find((ministry) => ministry.ministryId === ministryId);
    if (!plan) throw scheduleNotFound();
    return plan;
}

function projectedConfirmationDeadline(serviceLocalDate: string, confirmationDeadlineDays: number | null): string | null {
    return confirmationDeadlineDays === null ? null : confirmationDeadlineDateOf(serviceLocalDate, confirmationDeadlineDays);
}

function scheduleFingerprint(schedule: Schedule, confirmationDeadline: string | null): string {
    return createHash("sha256")
        .update(
            JSON.stringify({
                id: schedule.id,
                serviceId: schedule.service.id,
                ministryId: schedule.ministry.ministryId,
                updatedAt: schedule.updatedAt.toISOString(),
                service: schedule.service,
                confirmationDeadline,
                planNeedsReview: schedule.planNeedsReview,
                unresolvedAssignments: schedule.unresolvedAssignments.map(({ positionId, assignments }) => ({
                    positionId,
                    assignments: assignments
                        .filter(({ status }) => status !== "declined")
                        .map(({ id, person }) => ({ id, personId: person?.personId ?? null })),
                })),
                positions: schedule.positions.map(({ positionId, name, needsReview, target, targetOverride, assignments }) => ({
                    positionId,
                    name,
                    needsReview,
                    target,
                    targetOverride,
                    assignments: assignments
                        .filter(({ status }) => status !== "declined")
                        .map(({ id, person }) => ({ id, personId: person?.personId ?? null })),
                })),
            }),
        )
        .digest("hex");
}

type PendingSwapRow = {
    id: string;
    kind: "swap" | "handover";
    requesterLinkId: string | null;
    recipientLinkId: string | null;
};

function pendingRoleOf(pending: PendingSwapRow | null, viewerLinkId: string | null): "requester" | "recipient" | null {
    if (!pending || !viewerLinkId) return null;
    if (pending.requesterLinkId === viewerLinkId) return "requester";
    if (pending.recipientLinkId === viewerLinkId) return "recipient";
    return null;
}

async function pendingSwapsForAssignments(
    tx: Tx,
    churchId: string,
    assignmentIds: readonly string[],
): Promise<Map<string, PendingSwapRow>> {
    const result = new Map<string, PendingSwapRow>();
    if (!assignmentIds.length) return result;
    const ids = [...assignmentIds];
    const rows = await tx.swapRequest.findMany({
        where: {
            churchId,
            status: "pending",
            OR: [{ requesterAssignmentId: { in: ids } }, { targetAssignmentId: { in: ids } }],
        },
        select: {
            id: true,
            kind: true,
            requesterLinkId: true,
            recipientLinkId: true,
            requesterAssignmentId: true,
            targetAssignmentId: true,
        },
    });
    for (const row of rows) {
        const info: PendingSwapRow = {
            id: row.id,
            kind: row.kind,
            requesterLinkId: row.requesterLinkId,
            recipientLinkId: row.recipientLinkId,
        };
        result.set(row.requesterAssignmentId, info);
        if (row.targetAssignmentId) result.set(row.targetAssignmentId, info);
    }
    return result;
}

type ScheduleViewOptions = {
    manages: boolean;
    inspects?: boolean;
    prefetched?: {
        people: Awaited<ReturnType<typeof schedulePeople>>;
        retiredNames: Map<string, string>;
        conflicts: Map<string, Conflict[]>;
        pendingSwaps: Map<string, PendingSwapRow>;
        canInitiateSwaps: boolean;
        swappableColleagues: Map<string, string>;
    };
};

/**
 * The Conflicts of each Assignment, by its id, in Services still live: Draft, Pending and Confirmed Assignments receive
 * them, Declined ones never do. Recomputed on every read.
 */
export async function assignmentConflicts(
    tx: Tx,
    churchId: string,
    entries: readonly {
        service: ConflictService;
        roster: readonly Pick<ScheduleRow["assignments"][number], "id" | "status" | "linkId">[];
    }[],
    now = new Date(),
): Promise<Map<string, Conflict[]>> {
    const result = new Map<string, Conflict[]>();
    const live = entries
        .filter(({ service }) => isLive(service, now))
        .map(({ service, roster }) => ({ service, roster: roster.filter(({ status, linkId }) => status !== "declined" && linkId) }));
    const linkIds = [...new Set(live.flatMap(({ roster }) => roster.map(({ linkId }) => linkId!)))];
    if (!linkIds.length) return result;
    const { from, to } = dateSpan(live.map(({ service }) => service));
    const [holding, held] = await Promise.all([
        unavailabilitiesHolding(tx, { churchId, linkIds, from }),
        assignmentsHeld(tx, { churchId, linkIds, from, to }),
    ]);
    for (const { service, roster } of live) {
        for (const { id, linkId } of roster) {
            const of = { holding: holding.get(linkId!)?.unavailabilities ?? [], held: held.get(linkId!) ?? [] };
            result.set(id, conflictsAt(of, service, now, id));
        }
    }
    return result;
}

/** The Assignments in Conflict of a Schedule, Position by Position, for the publish previews. */
function conflictListOf(schedule: Pick<Schedule, "positions" | "unresolvedAssignments">): ScheduleConflict[] {
    return [...schedule.positions, ...schedule.unresolvedAssignments].flatMap(({ positionId, name, assignments }) =>
        assignments.flatMap(({ id, person, conflicts }) =>
            conflicts?.length ? [{ assignmentId: id, positionId, positionName: name, person, conflicts }] : [],
        ),
    );
}

async function toSchedule(
    tx: Tx,
    context: ChurchContext,
    service: Service,
    plan: Pick<ServicePlanMinistry, "ministryId" | "name" | "needsReview" | "positions">,
    row: ScheduleRow | null,
    options: ScheduleViewOptions,
): Promise<Schedule> {
    const schedule = await buildSchedule(tx, context, service, plan, row, options);
    // Present exactly when the marks are: for the Schedule's managers and the Instance administrator
    return options.manages || options.inspects ? { ...schedule, conflicts: conflictListOf(schedule) } : schedule;
}

async function buildSchedule(
    tx: Tx,
    context: ChurchContext,
    service: Service,
    plan: Pick<ServicePlanMinistry, "ministryId" | "name" | "needsReview" | "positions">,
    row: ScheduleRow | null,
    { manages, inspects = false, prefetched }: ScheduleViewOptions,
): Promise<Schedule> {
    const roster = row?.assignments ?? [];
    const personIds = roster.flatMap(({ link }) => (link ? [link.personId] : []));
    const people = prefetched ? prefetched.people : personIds.length ? await schedulePeople(tx, context, personIds, { manages }) : null;
    const now = new Date();
    const isPublished = row?.status === "published";
    const confirmationDeadline = isPublished ? row.confirmationDeadlineDate : null;
    const acceptsResponses = isPublished && serviceAcceptsResponses(service, now);
    const canEdit = manages && !service.hasStarted && service.status === "scheduled";
    const showOverdue = manages || inspects;
    // Only the Schedule's managers and the Instance administrator see the mark; a mere reader sees nothing at all
    const conflicts =
        manages || inspects ? (prefetched?.conflicts ?? (await assignmentConflicts(tx, context.church.id, [{ service, roster }]))) : null;
    const scheduleOverdue = acceptsResponses && isConfirmationOverdue(confirmationDeadline, service.timeZone, now);
    const byPosition = new Map<string, Schedule["positions"][number]["assignments"]>();
    const notNotified =
        isPublished && showOverdue
            ? await notNotifiedAssignmentIds(
                  tx,
                  roster.map(({ id }) => id),
                  now,
              )
            : new Set<string>();
    const serviceSwapOpen = isPublished && service.status === "scheduled" && !service.hasStarted && service.timeStatus === "resolved";
    const [pendingSwaps, actorCanInitiateSwaps] = isPublished
        ? prefetched
            ? [prefetched.pendingSwaps, prefetched.canInitiateSwaps]
            : await Promise.all([
                  pendingSwapsForAssignments(
                      tx,
                      context.church.id,
                      roster.map(({ id }) => id),
                  ),
                  canActorInitiateSwaps(tx, context),
              ])
        : [null, false];
    const swappableColleagues =
        isPublished && row && actorCanInitiateSwaps
            ? (prefetched?.swappableColleagues ??
              (await swappableColleagueAssignments(tx, context, {
                  scheduleId: row.id,
                  ministryId: plan.ministryId,
                  serviceOpen: serviceSwapOpen,
                  canInitiate: actorCanInitiateSwaps,
                  now,
              })))
            : null;
    const viewerLinkId = context.link?.id ?? null;
    for (const { id, status, respondedAt, positionId, linkId, link } of roster) {
        const entry = link && people?.get(link.personId);
        const isMine = Boolean(viewerLinkId && linkId === viewerLinkId);
        const pending = pendingSwaps?.get(id) ?? null;
        const pendingRole = pendingRoleOf(pending, viewerLinkId);
        const canSeePendingSwap = manages || inspects || isMine || pendingRole !== null;
        const canInitiateSwap = isMine && actorCanInitiateSwaps && serviceSwapOpen && !pending && status !== "declined";
        const assignment = {
            id,
            status,
            respondedAt,
            person: entry?.person ?? null,
            awaitingConsent: entry?.awaitingConsent ?? false,
            isMine,
            canManage: canEdit && status !== "declined",
            canConfirm: acceptsResponses && isMine && status === "pending",
            canDecline: acceptsResponses && isMine && (status === "pending" || status === "confirmed"),
            canInitiateSwap,
            ...(swappableColleagues &&
                !isMine && {
                    proposeSwapAssignmentId: swappableColleagues.get(id) ?? null,
                }),
            overdue: showOverdue && isPublished && status === "pending" && scheduleOverdue,
            notNotified: notNotified.has(id),
            canResend: manages && acceptsResponses && status !== "declined" && Boolean(entry) && !entry?.awaitingConsent,
            ...(conflicts && { conflicts: conflicts.get(id) ?? [] }),
            ...(isPublished &&
                canSeePendingSwap && {
                    pendingSwap: pending ? { id: pending.id, kind: pending.kind, role: pendingRole } : null,
                }),
        };
        const position = byPosition.get(positionId);
        if (position) position.push(assignment);
        else byPosition.set(positionId, [assignment]);
    }
    const updatedAt = scheduleVersion(service.updatedAt, row?.updatedAt);

    if (row?.status === "published") {
        const communicated = publishedPositionsSchema.parse(row.publishedPositions);
        return {
            id: row.id,
            status: "published",
            publishedAt: row.publishedAt,
            confirmationDeadline,
            canEdit,
            canEditCoverage: false,
            canAutoFill: false,
            canPublish: false,
            publishBlockers: [],
            updatedAt,
            service: serviceSummary(service),
            ministry: { ministryId: plan.ministryId, name: plan.name },
            canDiscard: false,
            canRemove: manages && !service.hasStarted,
            planNeedsReview: false,
            unresolvedAssignments: [],
            positions: communicated.map(({ positionId, name, target }) => {
                const raw = byPosition.get(positionId) ?? [];
                const active = raw.filter(({ status }) => status !== "declined");
                const declined = raw.filter(({ status }) => status === "declined");
                const assignments = [...active, ...declined];
                return {
                    positionId,
                    name,
                    needsReview: false,
                    canAssign: canEdit,
                    target,
                    targetOverride: null,
                    assignments,
                    vacancies: Math.max(0, target - active.length),
                    excess: Math.max(0, active.length - target),
                };
            }),
        };
    }

    const overrides = targetOverridesSchema.parse(row?.targetOverrides ?? {});
    const planned = new Set(plan.positions.map(({ positionId }) => positionId));
    const unresolved = [...byPosition].flatMap(([positionId, assignments]) => {
        if (planned.has(positionId)) return [];
        const active = assignments.filter(({ status }) => status !== "declined");
        return active.length ? [[positionId, active] as const] : [];
    });
    let retiredNames: Map<string, string>;
    if (prefetched) {
        retiredNames = prefetched.retiredNames;
    } else {
        const retired = unresolved.length
            ? await tx.position.findMany({
                  where: { ministryId: plan.ministryId, id: { in: unresolved.map(([positionId]) => positionId) } },
                  select: { id: true, name: true },
              })
            : [];
        retiredNames = new Map(retired.map(({ id, name }) => [id, name]));
    }
    const activeCount = roster.filter(({ status }) => status !== "declined").length;
    const publishBlockers = manages
        ? publishBlockersOf({ service, plan, rosterCount: activeCount, unresolvedCount: unresolved.length })
        : [];

    const positions = plan.positions.map(({ positionId, name, coverage, needsReview }) => {
        const targetOverride = overrides[positionId] ?? null;
        const target = targetOverride ?? coverage;
        const raw = byPosition.get(positionId) ?? [];
        const active = raw.filter(({ status }) => status !== "declined");
        const declined = raw.filter(({ status }) => status === "declined");
        const assignments = [...active, ...declined];
        return {
            positionId,
            name,
            needsReview,
            canAssign: canEdit && !needsReview,
            target,
            targetOverride,
            assignments,
            vacancies: Math.max(0, target - active.length),
            excess: Math.max(0, active.length - target),
        };
    });

    return {
        id: row?.id ?? null,
        status: row ? "draft" : "absent",
        publishedAt: null,
        confirmationDeadline: null,
        canEdit,
        canEditCoverage: canEdit,
        canAutoFill: canEdit && service.timeStatus === "resolved" && positions.some((p) => p.canAssign && p.vacancies > 0),
        canPublish: manages && Boolean(row) && publishBlockers.length === 0,
        publishBlockers,
        updatedAt,
        service: serviceSummary(service),
        ministry: { ministryId: plan.ministryId, name: plan.name },
        canDiscard: Boolean(row) && manages && !service.hasStarted,
        canRemove: false,
        planNeedsReview: plan.needsReview,
        unresolvedAssignments: unresolved.map(([positionId, assignments]) => ({
            positionId,
            name: retiredNames.get(positionId) ?? null,
            assignments,
        })),
        positions,
    };
}

async function loadServicePlan(tx: Tx, context: ChurchContext, key: ScheduleKey) {
    const row = await tx.service.findFirst({ where: serviceWhere(context, key.serviceId), select: serviceSelect });
    if (!row) throw scheduleNotFound();
    const service = toService(row);
    return { service, plan: planFor(service, key.ministryId) };
}

export async function getSchedule(context: ChurchContext, key: ScheduleKey): Promise<Schedule> {
    authorize(context, "church:schedules");
    await reconcileServiceIfOutdated(context, key.serviceId);
    await expireStartedSwaps(new Date(), context.church.id);
    return db.$transaction(
        async (tx) => {
            const { manages, inspects } = await resolveMinistryStanding(tx, context, key.ministryId);
            const { service, plan } = await loadServicePlan(tx, context, key);
            const row = await tx.schedule.findFirst({ where: { ...key, ...notDeleted }, select: scheduleSelect });
            if (row?.status !== "published" && !manages && !inspects) {
                throw ApiError.forbidden("Missing permission for this Ministry");
            }
            const visible = row?.status === "published" || manages ? row : null;
            return toSchedule(tx, context, service, plan, visible, { manages, inspects });
        },
        { isolationLevel: "RepeatableRead" },
    );
}

export async function listScheduleCandidates(
    context: ChurchContext,
    key: ScheduleKey,
    query: ScheduleCandidatesQuery,
): Promise<ScheduleCandidates> {
    authorize(context, "church:services");
    return db.$transaction(
        async (tx) => {
            await requireScheduleManager(tx, context, key.ministryId);
            const { service } = await loadServicePlan(tx, context, key);
            // Each person's state for this Service, computed for the whole Church so the unavailable go last on every page
            const byPerson = new Map<string, Conflict[]>();
            const now = new Date();
            if (isLive(service, now)) {
                const churchId = context.church.id;
                const [holding, held] = await Promise.all([
                    unavailabilitiesHolding(tx, { churchId, from: service.localDate }),
                    assignmentsHeld(tx, { churchId, from: service.localDate, to: service.localDate }),
                ]);
                for (const [linkId, { personId, unavailabilities }] of holding) {
                    const conflicts = conflictsAt({ holding: unavailabilities, held: held.get(linkId) ?? [] }, service, now);
                    if (conflicts.length) byPerson.set(personId, conflicts);
                }
            }
            const qualifiedPositionId =
                query.positionId && !query.positionId.startsWith(IMPLICIT_POSITION_PREFIX)
                    ? ((
                          await tx.position.findFirst({
                              where: { id: query.positionId, ministryId: key.ministryId, archivedAt: null },
                              select: { id: true },
                          })
                      )?.id ?? null)
                    : null;
            const page = await pageOfSchedulePeople(tx, context, key.ministryId, query, [...byPerson.keys()], qualifiedPositionId);
            return {
                ...page,
                data: page.data.map((person) => {
                    const conflicts = byPerson.get(person.personId) ?? [];
                    // Unavailable outweighs assigned elsewhere; the conflicts list shows both
                    const state = conflicts.some(({ kind }) => kind === "unavailable")
                        ? ("unavailable" as const)
                        : conflicts.length
                          ? ("assigned" as const)
                          : ("available" as const);
                    return { ...person, state, conflicts };
                }),
            };
        },
        { isolationLevel: "RepeatableRead" },
    );
}

type ScheduleMutation = {
    tx: Tx;
    context: ChurchContext;
    key: ScheduleKey;
    service: Service;
    plan: ServicePlanMinistry;
    schedule: ScheduleRow | null;
    current: Schedule;
};

async function withLockedSchedule<T>(
    context: ChurchContext,
    key: ScheduleKey,
    expectedUpdatedAt: Date | undefined,
    run: (state: ScheduleMutation) => Promise<T>,
) {
    authorize(context, "church:services");
    await reconcileServiceIfOutdated(context, key.serviceId);
    return db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        await requireScheduleManager(tx, currentContext, key.ministryId);
        const { service, plan } = await loadServicePlan(tx, currentContext, key);
        const schedule = await tx.schedule.findFirst({ where: { ...key, ...notDeleted }, select: scheduleSelect });
        const current = await toSchedule(tx, currentContext, service, plan, schedule, { manages: true });
        if (expectedUpdatedAt && current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw ApiError.preconditionFailed();
        return run({ tx, context: currentContext, key, service, plan, schedule, current });
    });
}

async function changeEditableSchedule<T>(
    context: ChurchContext,
    key: ScheduleKey,
    expectedUpdatedAt: Date | undefined,
    change: (state: ScheduleMutation) => Promise<T>,
    allowCancelled = false,
) {
    return withLockedSchedule(context, key, expectedUpdatedAt, async (state) => {
        if (state.service.hasStarted || (!allowCancelled && state.service.status === "cancelled"))
            throw ApiError.conflict("This Service is no longer open for scheduling", "SCHEDULE_SERVICE_UNAVAILABLE");
        return change(state);
    });
}

async function changeDraft<T>(
    context: ChurchContext,
    key: ScheduleKey,
    expectedUpdatedAt: Date | undefined,
    change: (state: ScheduleMutation) => Promise<T>,
    allowCancelled = false,
) {
    return changeEditableSchedule(
        context,
        key,
        expectedUpdatedAt,
        async (state) => {
            if (state.schedule?.status === "published") throw publishedScheduleImmutable();
            return change(state);
        },
        allowCancelled,
    );
}

async function saveSchedule(
    state: ScheduleMutation,
    data: {
        targetOverrides?: Record<string, number>;
        assignments?: { create: { linkId: string; positionId: string; status?: "draft" | "pending" } };
    } = {},
) {
    const { tx, context, key, schedule, current } = state;
    const change = { ...data, updatedAt: nextUpdatedAt(current.updatedAt) };
    if (schedule) return tx.schedule.update({ where: { id: schedule.id, ...notDeleted }, data: change, select: scheduleSelect });
    const created = await tx.schedule.create({ data: { ...key, ...change }, select: scheduleSelect });
    await audit(
        {
            action: "schedule.create",
            entity: "schedule",
            entityId: created.id,
            userId: context.actor.userId,
            churchId: context.church.id,
            metadata: key,
        },
        tx,
    );
    return created;
}

async function auditScheduleChange(
    state: ScheduleMutation,
    entity: "schedule" | "assignment",
    entityId: string,
    action: string,
    metadata: Prisma.InputJsonObject,
) {
    const { tx, context, key } = state;
    await audit(
        { action, entity, entityId, userId: context.actor.userId, churchId: context.church.id, metadata: { ...key, ...metadata } },
        tx,
    );
}

function requireAssignmentPosition(schedule: Schedule, positionId: string) {
    if (!schedule.positions.some((position) => position.positionId === positionId && position.canAssign)) {
        throw ApiError.badRequest("Choose a Position in the Service plan", "SERVICE_PLAN_POSITION_INVALID");
    }
}

export async function saveCoverage(
    context: ChurchContext,
    key: ScheduleKey,
    input: SaveCoverageInput,
    expectedUpdatedAt?: Date,
): Promise<Schedule> {
    return changeDraft(context, key, expectedUpdatedAt, async (state) => {
        const { tx, context, service, plan, schedule, current } = state;
        if (!plan.positions.some(({ positionId }) => positionId === input.positionId)) {
            throw ApiError.badRequest("Choose a Position in the Service plan", "SERVICE_PLAN_POSITION_INVALID");
        }
        const overrides = targetOverridesSchema.parse(schedule?.targetOverrides ?? {});
        if ((overrides[input.positionId] ?? null) === input.targetOverride) return current;
        if (input.targetOverride === null) delete overrides[input.positionId];
        else overrides[input.positionId] = input.targetOverride;
        const saved = await saveSchedule(state, { targetOverrides: overrides });
        await auditScheduleChange(state, "schedule", saved.id, "schedule.coverage_updated", input);
        return toSchedule(tx, context, service, plan, saved, { manages: true });
    });
}

export async function addAssignment(
    context: ChurchContext,
    key: ScheduleKey,
    input: AddAssignmentInput,
    expectedUpdatedAt?: Date,
): Promise<Schedule> {
    const result = await changeEditableSchedule(context, key, expectedUpdatedAt, async (state) => {
        const { tx, context, service, plan, schedule, current } = state;
        const isPublished = schedule?.status === "published";
        requireAssignmentPosition(current, input.positionId);
        const link = await tx.link.findFirst({
            where: { personId: input.personId, churchId: context.church.id, active: true },
            select: { id: true, consentState: true },
        });
        if (!link) throw ApiError.badRequest("Choose a Person with an active Link in this Church", "SCHEDULE_PERSON_INELIGIBLE");
        const duplicate =
            schedule &&
            (await tx.assignment.findFirst({
                where: {
                    scheduleId: schedule.id,
                    linkId: link.id,
                    positionId: input.positionId,
                    status: { not: "declined" },
                    ...notDeleted,
                },
                select: { id: true },
            }));
        if (duplicate) return { schedule: current, consentPersonIds: [], event: null };
        const status = isPublished ? "pending" : "draft";
        const saved = await saveSchedule(state, {
            assignments: { create: { linkId: link.id, positionId: input.positionId, status } },
        });
        const assignment = saved.assignments.find(
            ({ linkId, positionId, status: assignmentStatus }) =>
                linkId === link.id && positionId === input.positionId && assignmentStatus !== "declined",
        )!;
        const consentPersonIds = isPublished ? await requestConsentForScheduledPeople(tx, context, [input.personId]) : [];
        if (isPublished) {
            await recordAssignmentNotifications(tx, context.church.id, [{ personId: input.personId, assignmentIds: [assignment.id] }]);
            await voidSwapsForFilledPosition(
                tx,
                context.church,
                { linkId: link.id, scheduleId: saved.id, positionId: input.positionId, ministryId: key.ministryId },
                { userId: context.actor.userId },
            );
        }
        await auditScheduleChange(
            state,
            "assignment",
            assignment.id,
            "assignment.add",
            isPublished
                ? {
                      scheduleId: saved.id,
                      positionId: input.positionId,
                      personId: input.personId,
                      status: "pending",
                      published: true,
                      awaitingConsent: isAwaitingConsent(context.church.requireConsent, link.consentState),
                  }
                : {
                      scheduleId: saved.id,
                      positionId: input.positionId,
                  },
        );
        return {
            schedule: await toSchedule(tx, context, service, plan, saved, { manages: true }),
            consentPersonIds,
            event: isPublished
                ? ({
                      churchId: context.church.id,
                      type: "assignment.added",
                      data: { ...key, scheduleId: saved.id, assignmentId: assignment.id, positionId: input.positionId },
                  } satisfies WebhookEvent)
                : null,
        };
    });
    if (result.event) await emitEvent(result.event);
    await announceConsentRequests(context.church.id, result.consentPersonIds);
    return result.schedule;
}

const assignmentNotFound = () => ApiError.notFound("Assignment not found in this Schedule", "SCHEDULE_ASSIGNMENT_NOT_FOUND");

export async function moveAssignment(
    context: ChurchContext,
    key: ScheduleKey,
    id: string,
    { positionId }: MoveAssignmentInput,
    expectedUpdatedAt?: Date,
): Promise<Schedule> {
    const result = await changeEditableSchedule(context, key, expectedUpdatedAt, async (state) => {
        const { tx, context, service, plan, schedule, current } = state;
        if (!schedule) throw assignmentNotFound();
        const assignment = schedule.assignments.find((assignment) => assignment.id === id);
        if (!assignment) throw assignmentNotFound();
        if (assignment.status === "declined") throw declinedAssignmentImmutable();
        requireAssignmentPosition(current, positionId);
        if (assignment.positionId === positionId) return { schedule: current, event: null };
        if (!assignment.link?.active)
            throw ApiError.badRequest("Choose a Person with an active Link in this Church", "SCHEDULE_PERSON_INELIGIBLE");
        if (
            assignment.linkId &&
            schedule.assignments.some(
                (other) =>
                    other.id !== assignment.id &&
                    other.linkId === assignment.linkId &&
                    other.positionId === positionId &&
                    other.status !== "declined",
            )
        ) {
            throw ApiError.conflict("This Person already occupies the Position", "SCHEDULE_ASSIGNMENT_DUPLICATE");
        }
        const isPublished = schedule.status === "published";
        if (isPublished) {
            await voidSwapsForAssignments(tx, context.church, [id], {
                voidReason: "positionChanged",
                userId: context.actor.userId,
            });
        }
        await tx.assignment.update({ where: { id, scheduleId: schedule.id, ...notDeleted }, data: { positionId } });
        if (isPublished) {
            await recordAssignmentNotifications(tx, context.church.id, notifiedPersonsOf([assignment]));
            if (assignment.linkId) {
                await voidSwapsForFilledPosition(
                    tx,
                    context.church,
                    { linkId: assignment.linkId, scheduleId: schedule.id, positionId, ministryId: key.ministryId },
                    { userId: context.actor.userId },
                );
            }
        }
        await auditScheduleChange(
            state,
            "assignment",
            id,
            "assignment.move",
            isPublished
                ? {
                      scheduleId: schedule.id,
                      fromPositionId: assignment.positionId,
                      positionId,
                      personId: assignment.link.personId,
                      status: assignment.status,
                      published: true,
                      awaitingConsent: isAwaitingConsent(context.church.requireConsent, assignment.link.consentState),
                  }
                : { scheduleId: schedule.id, positionId },
        );
        return {
            schedule: await toSchedule(tx, context, service, plan, await saveSchedule(state), { manages: true }),
            event: isPublished
                ? ({
                      churchId: context.church.id,
                      type: "assignment.moved",
                      data: { ...key, scheduleId: schedule.id, assignmentId: id, fromPositionId: assignment.positionId, positionId },
                  } satisfies WebhookEvent)
                : null,
        };
    });
    if (result.event) await emitEvent(result.event);
    return result.schedule;
}

export async function removeAssignment(context: ChurchContext, key: ScheduleKey, id: string, expectedUpdatedAt?: Date): Promise<Schedule> {
    const result = await changeEditableSchedule(context, key, expectedUpdatedAt, async (state) => {
        const { tx, context, service, plan, schedule } = state;
        if (!schedule) throw assignmentNotFound();
        const assignment = schedule.assignments.find((assignment) => assignment.id === id);
        if (!assignment) throw assignmentNotFound();
        if (assignment.status === "declined") throw declinedAssignmentImmutable();
        const deletedAt = new Date();
        const { count } = await tx.assignment.updateMany({
            where: { id, scheduleId: schedule.id, ...notDeleted },
            data: { deletedAt },
        });
        if (!count) throw assignmentNotFound();
        const isPublished = schedule.status === "published";
        if (isPublished) {
            await recordAssignmentNotifications(tx, context.church.id, notifiedPersonsOf([assignment]));
            await voidSwapsForAssignments(tx, context.church, [id], {
                voidReason: "assignmentRemoved",
                userId: context.actor.userId,
                now: deletedAt,
            });
        }
        await auditScheduleChange(
            state,
            "assignment",
            id,
            "assignment.remove",
            isPublished
                ? {
                      scheduleId: schedule.id,
                      positionId: assignment.positionId,
                      personId: assignment.link?.personId ?? null,
                      previousStatus: assignment.status,
                      published: true,
                      awaitingConsent: Boolean(
                          assignment.link && isAwaitingConsent(context.church.requireConsent, assignment.link.consentState),
                      ),
                  }
                : { scheduleId: schedule.id },
        );
        return {
            schedule: await toSchedule(tx, context, service, plan, await saveSchedule(state), { manages: true }),
            event: isPublished
                ? ({
                      churchId: context.church.id,
                      type: "assignment.removed",
                      data: { ...key, scheduleId: schedule.id, assignmentId: id, positionId: assignment.positionId },
                  } satisfies WebhookEvent)
                : null,
        };
    });
    if (result.event) await emitEvent(result.event);
    return result.schedule;
}

export async function discardDraft(context: ChurchContext, key: ScheduleKey, expectedUpdatedAt?: Date): Promise<void> {
    await changeDraft(
        context,
        key,
        expectedUpdatedAt,
        async ({ tx, context, service, schedule, current }) => {
            if (!schedule) return;
            await discardSchedules(tx, context, [{ id: schedule.id, ...key }]);
            // Invalidate an editor opened before this Draft existed as well as editors of the discarded Draft.
            const updatedAt = nextUpdatedAt(current.updatedAt);
            await tx.service.update({ where: serviceWhere(context, service.id), data: { updatedAt } });
        },
        true,
    );
}

export async function removeSchedule(context: ChurchContext, key: ScheduleKey, expectedUpdatedAt?: Date): Promise<void> {
    const event = await changeEditableSchedule(
        context,
        key,
        expectedUpdatedAt,
        async ({ tx, context, service, schedule, current }) => {
            if (!schedule) return null;
            if (schedule.status === "draft") {
                await discardSchedules(tx, context, [{ id: schedule.id, ...key }]);
            } else {
                const deletedAt = new Date();
                await tx.assignment.updateMany({ where: { scheduleId: schedule.id, ...notDeleted }, data: { deletedAt } });
                await tx.schedule.updateMany({ where: { id: schedule.id, ...notDeleted }, data: { deletedAt } });
                const active = schedule.assignments.filter(({ status }) => status !== "declined");
                await recordCancellationNotifications(tx, context.church.id, notifiedPersonsOf(active));
                await voidSwapsForSchedule(tx, context.church, schedule.id, { userId: context.actor.userId, now: deletedAt });
                await audit(
                    {
                        action: "schedule.remove",
                        entity: "schedule",
                        entityId: schedule.id,
                        userId: context.actor.userId,
                        churchId: context.church.id,
                        metadata: {
                            ...key,
                            publishedAt: schedule.publishedAt?.toISOString() ?? null,
                            ...activeAssignmentAuditMetadata(active, context.church.requireConsent),
                        },
                    },
                    tx,
                );
            }
            // Invalidate an editor opened before this Schedule existed as well as editors of the removed Schedule.
            const updatedAt = nextUpdatedAt(current.updatedAt);
            await tx.service.update({ where: serviceWhere(context, service.id), data: { updatedAt } });
            return schedule.status === "published"
                ? ({
                      churchId: context.church.id,
                      type: "schedule.removed",
                      data: { ...key, scheduleId: schedule.id },
                  } satisfies WebhookEvent)
                : null;
        },
        true,
    );
    if (event) await emitEvent(event);
}

type PublishTarget = {
    row: ScheduleRow;
    current: Schedule;
    fingerprint: string;
    confirmationDeadline: string | null;
};

/** Publishes one or more eligible Draft Schedules in batch inside an existing locked transaction. */
async function publishDraftBatch(
    tx: Tx,
    context: ChurchContext,
    targets: readonly PublishTarget[],
): Promise<{ consentPersonIds: string[]; publishedAt: Date; events: WebhookEvent[] }> {
    const latestPublication = targets.reduce((latest, { row }) => Math.max(latest, row.publishedAt?.getTime() ?? 0), 0);
    const publishedAt = nextUpdatedAt(new Date(latestPublication));
    const scheduleIds = targets.map(({ row }) => row.id);
    await tx.assignment.updateMany({
        where: { scheduleId: { in: scheduleIds }, status: { not: "declined" }, ...notDeleted },
        data: { status: "pending", respondedAt: null },
    });

    const values = Prisma.join(
        targets.map(({ row, current, fingerprint, confirmationDeadline }) => {
            const positions = JSON.stringify(current.positions.map(({ positionId, name, target }) => ({ positionId, name, target })));
            const updatedAt = nextUpdatedAt(current.updatedAt);
            return Prisma.sql`(${row.id}, ${positions}::jsonb, ${fingerprint}, ${confirmationDeadline}::text, ${updatedAt}::timestamp(3))`;
        }),
    );
    await tx.$executeRaw`UPDATE "schedule" AS s
        SET "status" = 'published'::"ScheduleStatus",
            "publishedAt" = ${publishedAt}::timestamp(3),
            "publishedById" = ${context.actor.userId},
            "publishedPositions" = v."positions",
            "publishedFromFingerprint" = v."fingerprint",
            "confirmationDeadlineDate" = v."confirmationDeadlineDate",
            "pendingRescheduleFrom" = NULL,
            "updatedAt" = v."updatedAt"
        FROM (VALUES ${values}) AS v("id", "positions", "fingerprint", "confirmationDeadlineDate", "updatedAt")
        WHERE s."id" = v."id" AND s."deletedAt" IS NULL`;

    const allPersonIds = [
        ...new Set(
            targets.flatMap(({ current }) =>
                current.positions.flatMap(({ assignments }) =>
                    assignments.flatMap(({ person, status }) => (person && status !== "declined" ? [person.personId] : [])),
                ),
            ),
        ),
    ];
    const consentPersonIds = await requestConsentForScheduledPeople(tx, context, allPersonIds);
    await recordAssignmentNotifications(
        tx,
        context.church.id,
        targets.flatMap(({ current }) =>
            current.positions.flatMap(({ assignments }) =>
                assignments.flatMap(({ id, person, status }) =>
                    person && status !== "declined" ? [{ personId: person.personId, assignmentIds: [id] }] : [],
                ),
            ),
        ),
    );

    await auditMany(
        targets.map(({ row, current, confirmationDeadline }) => {
            const assignments = current.positions.flatMap(({ assignments }) => assignments.filter(({ status }) => status !== "declined"));
            return {
                action: "schedule.publish",
                entity: "schedule",
                entityId: row.id,
                userId: context.actor.userId,
                churchId: context.church.id,
                metadata: {
                    serviceId: current.service.id,
                    ministryId: current.ministry.ministryId,
                    publishedAt: publishedAt.toISOString(),
                    republished: row.publishedAt !== null,
                    confirmationDeadline,
                    assignmentIds: assignments.map(({ id }) => id),
                    personIds: [...new Set(assignments.flatMap(({ person }) => (person ? [person.personId] : [])))],
                    awaitingConsentPersonIds: [
                        ...new Set(
                            assignments.flatMap(({ person, awaitingConsent }) => (person && awaitingConsent ? [person.personId] : [])),
                        ),
                    ],
                },
            };
        }),
        tx,
    );

    const events: WebhookEvent[] = targets.map(({ row, current, confirmationDeadline }) => ({
        churchId: context.church.id,
        type: "schedule.published",
        data: {
            scheduleId: row.id,
            serviceId: current.service.id,
            ministryId: current.ministry.ministryId,
            publishedAt,
            confirmationDeadline,
            republished: row.publishedAt !== null,
        },
    }));
    return { consentPersonIds, publishedAt, events };
}

export async function publishSchedule(context: ChurchContext, key: ScheduleKey, expectedUpdatedAt?: Date): Promise<Schedule> {
    const result = await withLockedSchedule(context, key, expectedUpdatedAt, async ({ tx, context, service, plan, schedule, current }) => {
        if (schedule?.status === "published") return { schedule: current, consentPersonIds: [], events: [] };
        if (!schedule || current.publishBlockers.length > 0) {
            throw ApiError.conflict("This Schedule cannot be published yet", "SCHEDULE_NOT_PUBLISHABLE", {
                blockers: current.publishBlockers,
            });
        }
        const confirmationDeadline = projectedConfirmationDeadline(service.localDate, context.church.confirmationDeadlineDays);
        const { consentPersonIds, events } = await publishDraftBatch(tx, context, [
            { row: schedule, current, fingerprint: scheduleFingerprint(current, confirmationDeadline), confirmationDeadline },
        ]);
        const saved = await tx.schedule.findFirstOrThrow({ where: { id: schedule.id, ...notDeleted }, select: scheduleSelect });
        return { schedule: await toSchedule(tx, context, service, plan, saved, { manages: true }), consentPersonIds, events };
    });
    await emitEvents(result.events);
    await announceConsentRequests(context.church.id, result.consentPersonIds);
    return result.schedule;
}

type MonthScheduleEntry = {
    service: Service;
    plan: ServicePlanMinistry;
    row: ScheduleRow;
    current: Schedule;
    confirmationDeadline: string | null;
    fingerprint: string;
};

async function loadMonthSchedulesForMinistry(
    tx: Tx,
    context: ChurchContext,
    monthWhere: Prisma.ServiceWhereInput,
    ministryId: string,
    confirmationDeadlineDays: number | null,
): Promise<MonthScheduleEntry[]> {
    const rows = await tx.service.findMany({
        where: {
            ...monthWhere,
            schedules: { some: { ...notDeleted, ministryId } },
        },
        select: {
            ...serviceSelect,
            schedules: { where: { ...notDeleted, ministryId }, select: scheduleSelect, take: 1 },
        },
        orderBy: serviceOrder,
    });
    const pairs = rows.flatMap(({ schedules, ...serviceRow }) => {
        const row = schedules[0];
        if (!row) return [];
        const service = toService(serviceRow);
        const plan = service.ministries.find((ministry) => ministry.ministryId === ministryId);
        return plan ? [{ service, plan, row }] : [];
    });
    if (!pairs.length) return [];

    const allPersonIds = [...new Set(pairs.flatMap(({ row }) => row.assignments.flatMap(({ link }) => (link ? [link.personId] : []))))];
    const people = allPersonIds.length ? await schedulePeople(tx, context, allPersonIds, { manages: true }) : new Map();
    const unresolvedPositionIds = [
        ...new Set(
            pairs.flatMap(({ plan, row }) => {
                if (row.status === "published") return [];
                const planned = new Set(plan.positions.map(({ positionId }) => positionId));
                return row.assignments
                    .filter(({ positionId, status }) => status !== "declined" && !planned.has(positionId))
                    .map(({ positionId }) => positionId);
            }),
        ),
    ];
    const retired = unresolvedPositionIds.length
        ? await tx.position.findMany({
              where: { ministryId, id: { in: unresolvedPositionIds } },
              select: { id: true, name: true },
          })
        : [];
    const retiredNames = new Map(retired.map(({ id, name }) => [id, name]));
    const conflicts = await assignmentConflicts(
        tx,
        context.church.id,
        pairs.map(({ service, row }) => ({ service, roster: row.assignments })),
    );
    const publishedAssignmentIds = pairs
        .filter(({ row }) => row.status === "published")
        .flatMap(({ row }) => row.assignments.map(({ id }) => id));
    const pendingSwaps = await pendingSwapsForAssignments(tx, context.church.id, publishedAssignmentIds);
    const prefetched = {
        people,
        retiredNames,
        conflicts,
        pendingSwaps,
        canInitiateSwaps: false,
        swappableColleagues: new Map<string, string>(),
    };

    const entries: MonthScheduleEntry[] = [];
    for (const { service, plan, row } of pairs) {
        // eslint-disable-next-line advenia/no-query-in-loop -- `prefetched` supplies all people, conflicts and pending Swaps in batch above
        const current = await toSchedule(tx, context, service, plan, row, { manages: true, prefetched });
        const confirmationDeadline =
            row.status === "published"
                ? row.confirmationDeadlineDate
                : projectedConfirmationDeadline(service.localDate, confirmationDeadlineDays);
        entries.push({
            service,
            plan,
            row,
            current,
            confirmationDeadline,
            fingerprint: scheduleFingerprint(current, confirmationDeadline),
        });
    }
    return entries;
}

function buildMonthPublishPreview(
    month: string,
    ministry: { ministryId: string; name: string },
    entries: readonly MonthScheduleEntry[],
): MonthPublishPreview {
    const ready: MonthPublishPreview["ready"] = [];
    const blocked: MonthPublishPreview["blocked"] = [];
    for (const { row, current, confirmationDeadline, fingerprint } of entries) {
        if (row.status !== "draft") continue;
        if (current.canPublish) {
            ready.push({
                scheduleId: row.id,
                serviceId: current.service.id,
                fingerprint,
                service: current.service,
                assignmentCount: current.positions.reduce(
                    (sum, position) => sum + position.assignments.filter(({ status }) => status !== "declined").length,
                    0,
                ),
                vacancies: current.positions.reduce((sum, position) => sum + position.vacancies, 0),
                excess: current.positions.reduce((sum, position) => sum + position.excess, 0),
                confirmationDeadline,
                conflicts: current.conflicts ?? [],
            });
        } else {
            blocked.push({
                scheduleId: row.id,
                serviceId: current.service.id,
                service: current.service,
                blockers: current.publishBlockers,
            });
        }
    }
    return { month, ministry, ready, blocked };
}

export async function previewMonthlyPublication(context: ChurchContext, query: MonthPublishPreviewQuery): Promise<MonthPublishPreview> {
    authorize(context, "church:services");
    const { month, where: monthWhere } = await prepareServiceMonth(context, query.month);
    return db.$transaction(
        async (tx) => {
            const { ministry } = await requireScheduleManager(tx, context, query.ministryId);
            const church = await tx.church.findFirstOrThrow({
                where: { id: context.church.id, ...notDeleted },
                select: { confirmationDeadlineDays: true },
            });
            const entries = await loadMonthSchedulesForMinistry(tx, context, monthWhere, query.ministryId, church.confirmationDeadlineDays);
            return buildMonthPublishPreview(month, ministry, entries);
        },
        { isolationLevel: "RepeatableRead" },
    );
}

export async function publishMonthSchedules(context: ChurchContext, input: PublishMonthInput): Promise<MonthPublishResult> {
    authorize(context, "church:services");
    const { month, where: monthWhere } = await prepareServiceMonth(context, input.month);
    const outcome = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        const { ministry } = await requireScheduleManager(tx, currentContext, input.ministryId);
        const entries = await loadMonthSchedulesForMinistry(
            tx,
            currentContext,
            monthWhere,
            input.ministryId,
            currentContext.church.confirmationDeadlineDays,
        );
        const byScheduleId = new Map(entries.map((entry) => [entry.row.id, entry]));

        // Idempotent retry: every selected Schedule was already published from this exact accepted preview fingerprint.
        const allAlreadyPublished = input.selection.every(({ scheduleId, fingerprint }) => {
            const entry = byScheduleId.get(scheduleId);
            return (
                entry?.row.status === "published" && entry.row.publishedFromFingerprint === fingerprint && entry.row.publishedAt !== null
            );
        });
        if (allAlreadyPublished) {
            const selectedSet = new Set(input.selection.map(({ scheduleId }) => scheduleId));
            return {
                result: {
                    month,
                    ministry,
                    published: entries
                        .filter((entry) => selectedSet.has(entry.row.id))
                        .map(({ row, current }) => ({
                            scheduleId: row.id,
                            serviceId: current.service.id,
                            publishedAt: row.publishedAt!,
                            confirmationDeadline: row.confirmationDeadlineDate,
                            service: current.service,
                        })),
                },
                consentPersonIds: [],
                events: [],
            };
        }

        // Validate every selected Draft is still an unchanged, eligible Draft.
        const selectedEntries: MonthScheduleEntry[] = [];
        let stale = false;
        for (const { scheduleId, fingerprint } of input.selection) {
            const entry = byScheduleId.get(scheduleId);
            if (!entry || entry.row.status !== "draft" || !entry.current.canPublish || entry.fingerprint !== fingerprint) {
                stale = true;
                break;
            }
            selectedEntries.push(entry);
        }
        if (stale) {
            throw ApiError.conflict(
                "The selected Drafts changed since your preview. Review the updated preview before publishing.",
                "SCHEDULE_PREVIEW_STALE",
                { preview: buildMonthPublishPreview(month, ministry, entries) },
            );
        }

        // Publish in chronological order in a single batched write inside this transaction.
        const selectedIds = new Set(selectedEntries.map(({ row }) => row.id));
        const ordered = entries.filter(({ row }) => selectedIds.has(row.id));
        const { consentPersonIds, publishedAt, events } = await publishDraftBatch(tx, currentContext, ordered);
        return {
            result: {
                month,
                ministry,
                published: ordered.map(({ row, current, confirmationDeadline }) => ({
                    scheduleId: row.id,
                    serviceId: current.service.id,
                    publishedAt,
                    confirmationDeadline,
                    service: current.service,
                })),
            },
            consentPersonIds,
            events,
        };
    });
    await emitEvents(outcome.events);
    await announceConsentRequests(context.church.id, outcome.consentPersonIds);
    return outcome.result;
}

/**
 * Computes the server-side urgency badge (`today`, `tomorrow`, `inTwoDays`) in the Service's own local time zone
 * (ADR 0007). Shown on Pending and Confirmed Assignments of non-cancelled Services (including `timePending` when
 * `daysUntil` is 0..2, and cross-midnight in-progress Services after midnight as `today`); always `null` on Declined
 * Assignments and cancelled Services.
 */
function urgencyBadgeOf(
    status: "pending" | "confirmed" | "declined" | "draft",
    service: Pick<Service, "status" | "localDate" | "timeZone" | "startsAt" | "endsAt">,
    churchTimeZone: string,
    now: Date,
): UrgencyBadge | null {
    if (status === "declined" || service.status === "cancelled") return null;
    const zone = service.timeZone || churchTimeZone;
    const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(zone).toPlainDate();
    const serviceDate = Temporal.PlainDate.from(service.localDate);
    const daysUntil = today.until(serviceDate, { largestUnit: "days" }).days;
    const inProgress =
        service.startsAt !== null &&
        service.endsAt !== null &&
        service.startsAt.getTime() <= now.getTime() &&
        now.getTime() < service.endsAt.getTime();
    if (daysUntil === 0 || inProgress) return "today";
    if (daysUntil === 1) return "tomorrow";
    if (daysUntil === 2) return "inTwoDays";
    return null;
}

export async function listMyAssignments(
    context: ChurchContext,
    query: MyAssignmentsQuery,
    options?: { now?: Date; skipSideEffects?: boolean },
): Promise<MyAssignments> {
    authorize(context, "church:schedules");
    if (!context.link) {
        return { data: [], pendingCount: 0, pagination: { page: query.page, pageSize: query.pageSize, total: 0 } };
    }
    const linkId = context.link.id;
    const now = options?.now ?? new Date();
    if (!options?.skipSideEffects) {
        await reconcileServiceHoursIfOutdated(context.church.id, {
            pausedAt: null,
            schedules: {
                some: {
                    ...notDeleted,
                    status: "published",
                    ministry: notDeleted,
                    assignments: { some: { linkId, ...notDeleted } },
                },
            },
        });
        await expireStartedSwaps(now, context.church.id);
    }
    const where: Prisma.AssignmentWhereInput = {
        ...notDeleted,
        linkId,
        schedule: {
            ...notDeleted,
            status: "published",
            ministry: notDeleted,
            service: {
                churchId: context.church.id,
                ...notDeleted,
                pausedAt: null,
                OR: [{ endsAt: { gt: now } }, { startReviewUntil: { gt: now } }, { endsAt: null, startsAt: { gt: now } }],
            },
        },
    };
    const pendingWhere: Prisma.AssignmentWhereInput = {
        ...notDeleted,
        linkId,
        status: "pending",
        schedule: {
            ...notDeleted,
            status: "published",
            ministry: notDeleted,
            service: {
                churchId: context.church.id,
                ...notDeleted,
                pausedAt: null,
                cancelledAt: null,
                startsAt: { not: null },
                endsAt: { gt: now },
            },
        },
    };
    // The Conflicts and Pending Swaps are read in the same snapshot as the Assignments they mark
    const { rows, total, pendingCount, servicesOf, conflicts, pendingSwaps, actorCanInitiateSwaps } = await db.$transaction(
        async (tx) => {
            const [rows, total, pendingCount, actorCanInitiateSwaps] = await Promise.all([
                tx.assignment.findMany({
                    where,
                    select: {
                        id: true,
                        scheduleId: true,
                        positionId: true,
                        status: true,
                        respondedAt: true,
                        declinedPositionName: true,
                        schedule: {
                            select: {
                                publishedPositions: true,
                                publishedAt: true,
                                confirmationDeadlineDate: true,
                                ministry: { select: { id: true, name: true, icon: true, color: true } },
                                service: { select: serviceSelect },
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
                    ...toPrismaPage(query),
                }),
                tx.assignment.count({ where }),
                tx.assignment.count({ where: pendingWhere }),
                canActorInitiateSwaps(tx, context),
            ]);
            const servicesOf = new Map(rows.map((row) => [row.id, toService(row.schedule.service)]));
            const [conflicts, pendingSwaps] = await Promise.all([
                myConflicts(
                    tx,
                    context.church.id,
                    linkId,
                    rows.flatMap((row) => {
                        const service = servicesOf.get(row.id)!;
                        return row.status !== "declined" && isLive(service, now) ? [{ id: row.id, service }] : [];
                    }),
                    now,
                ),
                pendingSwapsForAssignments(
                    tx,
                    context.church.id,
                    rows.map((row) => row.id),
                ),
            ]);
            return { rows, total, pendingCount, servicesOf, conflicts, pendingSwaps, actorCanInitiateSwaps };
        },
        { isolationLevel: "RepeatableRead" },
    );

    return {
        data: rows.map((row) => {
            const service = servicesOf.get(row.id)!;
            const positionName = row.declinedPositionName ?? communicatedPositionName(row.schedule.publishedPositions, row.positionId);
            const accepts = serviceAcceptsResponses(service, now);
            const canConfirm = accepts && row.status === "pending";
            const canDecline = accepts && (row.status === "pending" || row.status === "confirmed");
            const confirmationDeadline = row.schedule.confirmationDeadlineDate;
            const pending = pendingSwaps.get(row.id) ?? null;
            const pendingRole = pendingRoleOf(pending, linkId);
            const swapApplicable = actorCanInitiateSwaps && !pending && row.status !== "declined" && service.status === "scheduled";
            const swapBlocker: "serviceTimePending" | "serviceStarted" | null = !swapApplicable
                ? null
                : service.timeStatus !== "resolved"
                  ? "serviceTimePending"
                  : service.hasStarted
                    ? "serviceStarted"
                    : null;
            const canInitiateSwap = swapApplicable && swapBlocker === null;
            return {
                id: row.id,
                scheduleId: row.scheduleId,
                publishedAt: row.schedule.publishedAt!,
                positionId: row.positionId,
                positionName,
                status: row.status,
                respondedAt: row.respondedAt,
                confirmationDeadline,
                urgencyBadge: urgencyBadgeOf(row.status, service, context.church.timeZone, now),
                needsResponse: canConfirm,
                canConfirm,
                canDecline,
                canInitiateSwap,
                swapBlocker,
                service: serviceSummary(service),
                ministry: toMinistryAppearance(row.schedule.ministry),
                conflicts: conflicts.get(row.id) ?? [],
                pendingSwap: pending ? { id: pending.id, kind: pending.kind, role: pendingRole } : null,
            };
        }),
        pendingCount,
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

/**
 * The person's own Conflicts on their published Assignments, by Assignment id: computed only from the Unavailabilities
 * holding for them in this Church and their own published Assignments (another Ministry's Draft never shows to them).
 */
async function myConflicts(
    tx: Tx,
    churchId: string,
    linkId: string,
    assignments: readonly { id: string; service: Service }[],
    now: Date,
): Promise<Map<string, Conflict[]>> {
    const result = new Map<string, Conflict[]>();
    if (!assignments.length) return result;
    const { from, to } = dateSpan(assignments.map(({ service }) => service));
    const [holding, held] = await Promise.all([
        unavailabilitiesHolding(tx, { churchId, linkIds: [linkId], from }),
        assignmentsHeld(tx, { churchId, linkIds: [linkId], from, to, publishedOnly: true }),
    ]);
    const of = { holding: holding.get(linkId)?.unavailabilities ?? [], held: held.get(linkId) ?? [] };
    for (const { id, service } of assignments) result.set(id, conflictsAt(of, service, now, id));
    return result;
}

/**
 * Resends the Notification of a published Assignment to its Person at once, as it stands now (after a contact was
 * fixed: changing one never resends by itself). The Ministry's leaders and the Church administrators; `409
 * NOTHING_TO_RESEND` when it no longer applies. Returns the Schedule, the marker cleared.
 */
export async function resendAssignmentNotification(context: ChurchContext, key: ScheduleKey, assignmentId: string): Promise<Schedule> {
    authorize(context, "church:schedules");
    return db.$transaction(async (tx) => {
        const standing = await resolveMinistryStanding(tx, context, key.ministryId);
        authorize(standing.subject, "ministry:resend-notifications");
        const { service, plan } = await loadServicePlan(tx, context, key);
        const row = await tx.schedule.findFirst({ where: { ...key, ...notDeleted, status: "published" }, select: scheduleSelect });
        if (!row?.assignments.some(({ id }) => id === assignmentId)) throw assignmentNotFound();
        await resendAssignment(tx, context, assignmentId);
        return toSchedule(tx, context, service, plan, row, { manages: standing.manages, inspects: standing.inspects });
    });
}

type Answered = {
    context: ChurchContext;
    standing: Awaited<ReturnType<typeof resolveMinistryStanding>>;
    service: Service;
    scheduleId: string;
};
type ReadAnswered<T> = (tx: Tx, answered: Answered) => Promise<T>;

/** Answers the actor's own Assignment and returns what `read` reads, in the same transaction. */
async function answerOwnAssignment<T>(
    context: ChurchContext,
    key: ScheduleKey,
    assignmentId: string,
    input: RespondToAssignmentInput,
    read: ReadAnswered<T>,
): Promise<T> {
    authorize(context, "church:schedules");
    await reconcileServiceIfOutdated(context, key.serviceId);
    return db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        const serviceRow = await tx.service.findFirst({ where: serviceWhere(currentContext, key.serviceId), select: serviceSelect });
        if (!serviceRow) throw assignmentNotFound();
        const scheduleRow = await tx.schedule.findFirst({
            where: { ...key, status: "published", ...notDeleted },
            select: scheduleSelect,
        });
        if (!scheduleRow) throw assignmentNotFound();
        const assignment = scheduleRow.assignments.find(({ id }) => id === assignmentId);
        if (!assignment) throw assignmentNotFound();
        if (!currentContext.link || assignment.linkId !== currentContext.link.id) {
            throw ApiError.forbidden("You can only respond to your own Assignment");
        }
        const service = toService(serviceRow);
        const standing = await resolveMinistryStanding(tx, currentContext, key.ministryId);
        await answerAssignment(
            tx,
            {
                churchId: currentContext.church.id,
                service,
                schedule: { ...scheduleRow, ...key },
                assignment: { ...assignment, personId: currentContext.link.personId, linkId: currentContext.link.id },
            },
            input,
            { userId: currentContext.actor.userId, via: "app" },
        );
        return read(tx, { context: currentContext, standing, service, scheduleId: scheduleRow.id });
    });
}

export async function respondToAssignment(
    context: ChurchContext,
    key: ScheduleKey,
    assignmentId: string,
    input: RespondToAssignmentInput,
): Promise<Schedule> {
    return answerOwnAssignment(context, key, assignmentId, input, async (tx, { context: current, standing, service, scheduleId }) => {
        const { manages, inspects, ministry } = standing;
        const plan = service.ministries.find((entry) => entry.ministryId === key.ministryId) ?? {
            ministryId: ministry.ministryId,
            name: ministry.name,
            needsReview: false,
            positions: [],
        };
        const saved = await tx.schedule.findFirstOrThrow({ where: { id: scheduleId, ...notDeleted }, select: scheduleSelect });
        return toSchedule(tx, current, service, plan, saved, { manages, inspects });
    });
}

/**
 * Declines several of the actor's own Assignments, in any of their Churches, each as `respondToAssignment` does and in a
 * transaction of its own: one that is refused leaves the others declined, and is returned with why. One that is not the
 * actor's reads as one that does not exist. Declining again what is already declined counts as declined.
 */
export async function declineMyAssignments(actor: Actor, { assignments }: DeclineAssignmentsInput): Promise<DeclinedAssignments> {
    const rows = await db.assignment.findMany({
        where: { id: { in: assignments.map(({ id }) => id) }, ...notDeleted, link: { person: { userId: actor.userId } } },
        select: { id: true, link: { select: { churchId: true } }, schedule: { select: { serviceId: true, ministryId: true } } },
    });
    const own = new Map(rows.map(({ id, link, schedule }) => [id, { churchId: link!.churchId, key: schedule }]));
    const result: DeclinedAssignments = { declined: [], failed: [] };
    for (const { id, publishedAt } of assignments) {
        try {
            const target = own.get(id);
            if (!target) throw assignmentNotFound();
            // One after the other: each has its own transaction and takes the Church's lock
            const context = await resolveChurchContext(actor, { id: target.churchId });
            await answerOwnAssignment(context, target.key, id, { response: "decline", publishedAt }, async () => undefined);
            result.declined.push(id);
        } catch (error) {
            // What was declined before it stays declined, so the caller must still hear of each one
            if (!(error instanceof ApiError)) (await getLogger()).error({ err: error, assignmentId: id }, "declining an Assignment failed");
            const { code, message } = error instanceof ApiError ? error : INTERNAL_FAILURE;
            result.failed.push({ id, code, message });
        }
    }
    return result;
}

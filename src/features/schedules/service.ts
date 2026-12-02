import { Prisma } from "@prisma/client";
import { type ChurchContext, resolveChurchContext } from "@/features/churches/service";
import { lockChurch, pageOfSchedulePeople, schedulePeople } from "@/features/persons/service";
import { announceConsentRequests, requestConsentForScheduledPeople } from "@/features/privacy/service";
import { lockServicePlanning } from "@/features/services/plan";
import type { Service, ServicePlanMinistry } from "@/features/services/schemas";
import { prepareServiceMonth, reconcileServiceIfOutdated, serviceSelect, serviceWhere, toService } from "@/features/services/service";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { can, ministryRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { discardSchedules } from "./drafts";
import {
    type AddAssignmentInput,
    type ListSchedulesQuery,
    type MoveAssignmentInput,
    type PublishBlocker,
    type SaveCoverageInput,
    type Schedule,
    type ScheduleCandidates,
    type ScheduleCandidatesQuery,
    type ScheduleKey,
    type ScheduleMonth,
    publishedPositionsSchema,
    targetOverridesSchema,
} from "./schemas";

const scheduleSelect = {
    id: true,
    status: true,
    targetOverrides: true,
    publishedPositions: true,
    publishedAt: true,
    updatedAt: true,
    assignments: {
        where: notDeleted,
        select: { id: true, status: true, positionId: true, linkId: true, link: { select: { personId: true, active: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    },
} satisfies Prisma.ScheduleSelect;
type ScheduleRow = Prisma.ScheduleGetPayload<{ select: typeof scheduleSelect }>;
type Tx = Prisma.TransactionClient;

const scheduleNotFound = () => ApiError.notFound("This Ministry has no plan at this Service", "SCHEDULE_PLAN_NOT_FOUND");
const publishedScheduleImmutable = () => ApiError.conflict("Published Schedules cannot be edited as Drafts", "SCHEDULE_ALREADY_PUBLISHED");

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
                    orderBy: [{ localDate: "asc" }, { startTime: "asc" }, { id: "asc" }],
                    ...toPrismaPage(query),
                }),
                tx.service.count({ where }),
            ]);
            return {
                month,
                ministries: ministries.map(({ id, name }) => ({ ministryId: id, name })),
                data: services.map(({ schedules, ...row }) => {
                    const service = toService(row);
                    const statusByMinistry = new Map(schedules.map(({ ministryId, status }) => [ministryId, status]));
                    return {
                        service: serviceSummary(service),
                        ministries: service.ministries
                            .filter(({ ministryId }) => statusByMinistry.get(ministryId) === "published" || planVisibleSet.has(ministryId))
                            .map(({ ministryId, name }) => ({
                                ministryId,
                                name,
                                status: statusByMinistry.get(ministryId) ?? "absent",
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

async function toSchedule(
    tx: Tx,
    context: ChurchContext,
    service: Service,
    plan: ServicePlanMinistry,
    row: ScheduleRow | null,
    manages: boolean,
): Promise<Schedule> {
    const roster = row?.assignments ?? [];
    const personIds = roster.flatMap(({ link }) => (link ? [link.personId] : []));
    const people = personIds.length ? await schedulePeople(tx, context, personIds, { manages }) : null;
    const byPosition = new Map<string, Schedule["positions"][number]["assignments"]>();
    for (const { id, status, positionId, link } of roster) {
        const entry = link && people?.get(link.personId);
        const assignment = {
            id,
            status,
            person: entry?.person ?? null,
            awaitingConsent: entry?.awaitingConsent ?? false,
        };
        const position = byPosition.get(positionId);
        if (position) position.push(assignment);
        else byPosition.set(positionId, [assignment]);
    }
    const updatedAt = new Date(Math.max(service.updatedAt.getTime(), row?.updatedAt.getTime() ?? 0));

    if (row?.status === "published") {
        const communicated = publishedPositionsSchema.parse(row.publishedPositions);
        return {
            id: row.id,
            status: "published",
            publishedAt: row.publishedAt,
            canEdit: false,
            canPublish: false,
            publishBlockers: [],
            updatedAt,
            service: serviceSummary(service),
            ministry: { ministryId: plan.ministryId, name: plan.name },
            canDiscard: false,
            planNeedsReview: false,
            unresolvedAssignments: [],
            positions: communicated.map(({ positionId, name, target }) => {
                const assignments = byPosition.get(positionId) ?? [];
                return {
                    positionId,
                    name,
                    needsReview: false,
                    target,
                    targetOverride: null,
                    assignments,
                    vacancies: Math.max(0, target - assignments.length),
                    excess: Math.max(0, assignments.length - target),
                };
            }),
        };
    }

    const overrides = targetOverridesSchema.parse(row?.targetOverrides ?? {});
    const planned = new Set(plan.positions.map(({ positionId }) => positionId));
    const unresolved = [...byPosition].filter(([positionId]) => !planned.has(positionId));
    const retired = unresolved.length
        ? await tx.position.findMany({
              where: { ministryId: plan.ministryId, id: { in: unresolved.map(([positionId]) => positionId) } },
              select: { id: true, name: true },
          })
        : [];
    const retiredNames = new Map(retired.map(({ id, name }) => [id, name]));
    const publishBlockers = manages
        ? publishBlockersOf({ service, plan, rosterCount: roster.length, unresolvedCount: unresolved.length })
        : [];

    return {
        id: row?.id ?? null,
        status: row ? "draft" : "absent",
        publishedAt: null,
        canEdit: manages && !service.hasStarted && service.status === "scheduled",
        canPublish: manages && Boolean(row) && publishBlockers.length === 0,
        publishBlockers,
        updatedAt,
        service: serviceSummary(service),
        ministry: { ministryId: plan.ministryId, name: plan.name },
        canDiscard: Boolean(row) && manages && !service.hasStarted,
        planNeedsReview: plan.needsReview,
        unresolvedAssignments: unresolved.map(([positionId, assignments]) => ({
            positionId,
            name: retiredNames.get(positionId) ?? null,
            assignments,
        })),
        positions: plan.positions.map(({ positionId, name, coverage, needsReview }) => {
            const targetOverride = overrides[positionId] ?? null;
            const target = targetOverride ?? coverage;
            const assignments = byPosition.get(positionId) ?? [];
            return {
                positionId,
                name,
                needsReview,
                target,
                targetOverride,
                assignments,
                vacancies: Math.max(0, target - assignments.length),
                excess: Math.max(0, assignments.length - target),
            };
        }),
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
    return db.$transaction(
        async (tx) => {
            const { manages, inspects } = await resolveMinistryStanding(tx, context, key.ministryId);
            const { service, plan } = await loadServicePlan(tx, context, key);
            const row = await tx.schedule.findFirst({ where: { ...key, ...notDeleted }, select: scheduleSelect });
            if (row?.status !== "published" && !manages && !inspects) {
                throw ApiError.forbidden("Missing permission for this Ministry");
            }
            const visible = row?.status === "published" || manages ? row : null;
            return toSchedule(tx, context, service, plan, visible, manages);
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
            await loadServicePlan(tx, context, key);
            return pageOfSchedulePeople(tx, context, key.ministryId, query);
        },
        { isolationLevel: "RepeatableRead" },
    );
}

type DraftMutation = {
    tx: Tx;
    context: ChurchContext;
    key: ScheduleKey;
    service: Service;
    plan: ServicePlanMinistry;
    draft: ScheduleRow | null;
    current: Schedule;
};

async function changeDraft<T>(
    context: ChurchContext,
    key: ScheduleKey,
    expectedUpdatedAt: Date | undefined,
    change: (state: DraftMutation) => Promise<T>,
    allowCancelled = false,
) {
    authorize(context, "church:services");
    await reconcileServiceIfOutdated(context, key.serviceId);
    return db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        await requireScheduleManager(tx, currentContext, key.ministryId);
        const { service, plan } = await loadServicePlan(tx, currentContext, key);
        const draft = await tx.schedule.findFirst({ where: { ...key, ...notDeleted }, select: scheduleSelect });
        const current = await toSchedule(tx, currentContext, service, plan, draft, true);
        if (expectedUpdatedAt && current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw ApiError.preconditionFailed();
        if (draft?.status === "published") throw publishedScheduleImmutable();
        if (service.hasStarted || (!allowCancelled && service.status === "cancelled"))
            throw ApiError.conflict("This Service is no longer open for scheduling", "SCHEDULE_SERVICE_UNAVAILABLE");
        return change({ tx, context: currentContext, key, service, plan, draft, current });
    });
}

async function saveDraft(
    state: DraftMutation,
    data: {
        targetOverrides?: Record<string, number>;
        assignments?: { create: { linkId: string; positionId: string } };
    } = {},
) {
    const { tx, context, key, draft, current } = state;
    const change = { ...data, updatedAt: nextUpdatedAt(current.updatedAt) };
    if (draft) return tx.schedule.update({ where: { id: draft.id, ...notDeleted }, data: change, select: scheduleSelect });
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

async function auditDraftChange(
    state: DraftMutation,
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

function requirePlannedPosition(plan: ServicePlanMinistry, positionId: string, availableOnly = false) {
    if (!plan.positions.some((position) => position.positionId === positionId && (!availableOnly || !position.needsReview))) {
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
        const { tx, context, service, plan, draft, current } = state;
        requirePlannedPosition(plan, input.positionId);
        const overrides = targetOverridesSchema.parse(draft?.targetOverrides ?? {});
        if ((overrides[input.positionId] ?? null) === input.targetOverride) return current;
        if (input.targetOverride === null) delete overrides[input.positionId];
        else overrides[input.positionId] = input.targetOverride;
        const saved = await saveDraft(state, { targetOverrides: overrides });
        await auditDraftChange(state, "schedule", saved.id, "schedule.coverage_updated", input);
        return toSchedule(tx, context, service, plan, saved, true);
    });
}

export async function addAssignment(
    context: ChurchContext,
    key: ScheduleKey,
    input: AddAssignmentInput,
    expectedUpdatedAt?: Date,
): Promise<Schedule> {
    return changeDraft(context, key, expectedUpdatedAt, async (state) => {
        const { tx, context, service, plan, draft, current } = state;
        requirePlannedPosition(plan, input.positionId, true);
        const link = await tx.link.findFirst({
            where: { personId: input.personId, churchId: context.church.id, active: true },
            select: { id: true },
        });
        if (!link) throw ApiError.badRequest("Choose a Person with an active Link in this Church", "SCHEDULE_PERSON_INELIGIBLE");
        const duplicate =
            draft &&
            (await tx.assignment.findFirst({
                where: { scheduleId: draft.id, linkId: link.id, positionId: input.positionId, ...notDeleted },
                select: { id: true },
            }));
        if (duplicate) return current;
        const saved = await saveDraft(state, { assignments: { create: { linkId: link.id, positionId: input.positionId } } });
        const assignment = saved.assignments.find(({ linkId, positionId }) => linkId === link.id && positionId === input.positionId)!;
        await auditDraftChange(state, "assignment", assignment.id, "assignment.add", {
            scheduleId: saved.id,
            positionId: input.positionId,
        });
        return toSchedule(tx, context, service, plan, saved, true);
    });
}

const assignmentNotFound = () => ApiError.notFound("Assignment not found in this Schedule", "SCHEDULE_ASSIGNMENT_NOT_FOUND");

export async function moveAssignment(
    context: ChurchContext,
    key: ScheduleKey,
    id: string,
    { positionId }: MoveAssignmentInput,
    expectedUpdatedAt?: Date,
): Promise<Schedule> {
    return changeDraft(context, key, expectedUpdatedAt, async (state) => {
        const { tx, context, service, plan, draft, current } = state;
        if (!draft) throw assignmentNotFound();
        const assignment = draft.assignments.find((assignment) => assignment.id === id);
        if (!assignment) throw assignmentNotFound();
        requirePlannedPosition(plan, positionId, true);
        if (assignment.positionId === positionId) return current;
        if (!assignment.link?.active)
            throw ApiError.badRequest("Choose a Person with an active Link in this Church", "SCHEDULE_PERSON_INELIGIBLE");
        if (assignment.linkId && draft.assignments.some((other) => other.linkId === assignment.linkId && other.positionId === positionId)) {
            throw ApiError.conflict("This Person already occupies the Position", "SCHEDULE_ASSIGNMENT_DUPLICATE");
        }
        await tx.assignment.update({ where: { id, scheduleId: draft.id, ...notDeleted }, data: { positionId } });
        await auditDraftChange(state, "assignment", id, "assignment.move", { scheduleId: draft.id, positionId });
        return toSchedule(tx, context, service, plan, await saveDraft(state), true);
    });
}

export async function removeAssignment(context: ChurchContext, key: ScheduleKey, id: string, expectedUpdatedAt?: Date): Promise<Schedule> {
    return changeDraft(context, key, expectedUpdatedAt, async (state) => {
        const { tx, context, service, plan, draft } = state;
        if (!draft) throw assignmentNotFound();
        const { count } = await tx.assignment.updateMany({
            where: { id, scheduleId: draft.id, ...notDeleted },
            data: { deletedAt: new Date() },
        });
        if (!count) throw assignmentNotFound();
        await auditDraftChange(state, "assignment", id, "assignment.remove", { scheduleId: draft.id });
        return toSchedule(tx, context, service, plan, await saveDraft(state), true);
    });
}

export async function discardDraft(context: ChurchContext, key: ScheduleKey, expectedUpdatedAt?: Date): Promise<void> {
    await changeDraft(
        context,
        key,
        expectedUpdatedAt,
        async ({ tx, context, service, draft, current }) => {
            if (!draft) return;
            await discardSchedules(tx, context, [{ id: draft.id, ...key }]);
            // Invalidate an editor opened before this Draft existed as well as editors of the discarded Draft.
            const updatedAt = nextUpdatedAt(current.updatedAt);
            await tx.service.update({ where: serviceWhere(context, service.id), data: { updatedAt } });
        },
        true,
    );
}

/** Publishes one eligible Draft Schedule inside an existing locked transaction; returns post-commit consent requests. */
export async function publishDraftInTransaction(
    tx: Tx,
    context: ChurchContext,
    key: ScheduleKey,
    service: Service,
    plan: ServicePlanMinistry,
    draft: ScheduleRow,
    current: Schedule,
    publishedAt: Date,
) {
    const publishedPositions = current.positions.map(({ positionId, name, target }) => ({ positionId, name, target }));
    await tx.assignment.updateMany({
        where: { scheduleId: draft.id, ...notDeleted },
        data: { status: "pending" },
    });
    const saved = await tx.schedule.update({
        where: { id: draft.id, ...notDeleted },
        data: {
            status: "published",
            publishedAt,
            publishedById: context.actor.userId,
            publishedPositions,
            updatedAt: nextUpdatedAt(current.updatedAt),
        },
        select: scheduleSelect,
    });
    const assignments = current.positions.flatMap(({ assignments }) => assignments);
    const assignmentIds = assignments.map(({ id }) => id);
    const personIds = [...new Set(assignments.flatMap(({ person }) => (person ? [person.personId] : [])))];
    const awaitingConsentPersonIds = [
        ...new Set(assignments.flatMap(({ person, awaitingConsent }) => (person && awaitingConsent ? [person.personId] : []))),
    ];
    const consentRequests = await requestConsentForScheduledPeople(tx, context, personIds);
    await audit(
        {
            action: "schedule.publish",
            entity: "schedule",
            entityId: saved.id,
            userId: context.actor.userId,
            churchId: context.church.id,
            metadata: {
                serviceId: key.serviceId,
                ministryId: key.ministryId,
                publishedAt: publishedAt.toISOString(),
                assignmentIds,
                personIds,
                awaitingConsentPersonIds,
            },
        },
        tx,
    );
    return {
        schedule: await toSchedule(tx, context, service, plan, saved, true),
        consentRequests,
    };
}

export async function publishSchedule(context: ChurchContext, key: ScheduleKey, expectedUpdatedAt?: Date): Promise<Schedule> {
    authorize(context, "church:services");
    await reconcileServiceIfOutdated(context, key.serviceId);
    const result = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        await requireScheduleManager(tx, currentContext, key.ministryId);
        const { service, plan } = await loadServicePlan(tx, currentContext, key);
        const draft = await tx.schedule.findFirst({ where: { ...key, ...notDeleted }, select: scheduleSelect });
        const current = await toSchedule(tx, currentContext, service, plan, draft, true);
        if (expectedUpdatedAt && current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw ApiError.preconditionFailed();
        if (draft?.status === "published") return { schedule: current, consentRequests: [] };
        if (!draft || current.publishBlockers.length > 0) {
            throw ApiError.conflict("This Schedule cannot be published yet", "SCHEDULE_NOT_PUBLISHABLE", {
                blockers: current.publishBlockers,
            });
        }
        return publishDraftInTransaction(tx, currentContext, key, service, plan, draft, current, new Date());
    });
    await announceConsentRequests(result.consentRequests);
    return result.schedule;
}

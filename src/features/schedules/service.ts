import { Prisma } from "@prisma/client";
import { type ChurchContext, resolveChurchContext } from "@/features/churches/service";
import { lockChurch, pageOfSchedulePeople, schedulePeople } from "@/features/persons/service";
import { lockServicePlanning } from "@/features/services/plan";
import type { Service, ServicePlanMinistry } from "@/features/services/schemas";
import { getService, prepareServiceMonth, serviceSelect, serviceWhere, toService } from "@/features/services/service";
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
    type MoveAssignmentInput,
    type ScheduleCandidates,
    type ScheduleCandidatesQuery,
    type ListSchedulesQuery,
    type SaveCoverageInput,
    type Schedule,
    type ScheduleKey,
    type ScheduleMonth,
    targetOverridesSchema,
} from "./schemas";

const scheduleSelect = {
    id: true,
    targetOverrides: true,
    updatedAt: true,
    assignments: {
        where: notDeleted,
        select: { id: true, positionId: true, linkId: true, link: { select: { personId: true, active: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    },
} satisfies Prisma.ScheduleSelect;
type DraftRow = Prisma.ScheduleGetPayload<{ select: typeof scheduleSelect }>;
type Tx = Prisma.TransactionClient;

const scheduleNotFound = () => ApiError.notFound("This Ministry has no plan at this Service", "SCHEDULE_PLAN_NOT_FOUND");

function serviceSummary({ id, name, localDate, startTime, endTime, endsNextDay, timeZone, status, timeStatus, hasStarted }: Service) {
    return { id, name, localDate, startTime, endTime, endsNextDay, timeZone, status, timeStatus, hasStarted };
}

function managedMinistryWhere(context: ChurchContext): Prisma.MinistryWhereInput {
    return {
        churchId: context.church.id,
        ...notDeleted,
        ...(can(context, "church:manage-services") || can(context, "church:inspect-schedules")
            ? {}
            : { leaders: { some: { linkId: context.link?.id, ...notDeleted, link: { active: true } } } }),
    };
}

export async function listSchedules(context: ChurchContext, query: ListSchedulesQuery): Promise<ScheduleMonth> {
    authorize(context, "church:services");
    const { month, where: monthWhere } = await prepareServiceMonth(context, query.month);
    return db.$transaction(
        async (tx) => {
            const ministries = await tx.ministry.findMany({
                where: managedMinistryWhere(context),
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
            if (query.ministryId && !allowed.length) throw ApiError.forbidden("Missing permission for this Ministry");
            const allowedIds = allowed.map(({ id }) => id);
            const manageIds = allowed
                .filter(({ leaders }) =>
                    can({ ministryRoles: ministryRolesOf(context.churchRoles, leaders.length > 0) }, "ministry:manage-schedules"),
                )
                .map(({ id }) => id);
            const visiblePlan = { ...notDeleted, ministryId: { in: allowedIds } };
            const where = { ...monthWhere, positions: { some: visiblePlan } };
            const [services, total] = await Promise.all([
                tx.service.findMany({
                    where,
                    select: {
                        ...serviceSelect,
                        positions: { ...serviceSelect.positions, where: visiblePlan },
                        schedules: { where: { ...notDeleted, ministryId: { in: manageIds } }, select: { ministryId: true } },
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
                    const drafted = new Set(schedules.map(({ ministryId }) => ministryId));
                    return {
                        service: serviceSummary(service),
                        ministries: service.ministries.map(({ ministryId, name }) => ({
                            ministryId,
                            name,
                            status: drafted.has(ministryId) ? "draft" : "absent",
                        })),
                    };
                }),
                pagination: { page: query.page, pageSize: query.pageSize, total },
            };
        },
        { isolationLevel: "RepeatableRead" },
    );
}

async function scheduleAccess(tx: Tx, context: ChurchContext, ministryId: string, write: boolean) {
    const ministry = await tx.ministry.findFirst({
        where: { id: ministryId, churchId: context.church.id, ...notDeleted },
        select: {
            leaders: { where: { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } }, select: { id: true }, take: 1 },
        },
    });
    if (!ministry) throw scheduleNotFound();
    const subject = { ministryRoles: ministryRolesOf(context.churchRoles, ministry.leaders.length > 0) };
    const manages = can(subject, "ministry:manage-schedules");
    if (write || !can(context, "church:inspect-schedules")) authorize(subject, "ministry:manage-schedules");
    return manages;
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
    draft: DraftRow | null,
    manages: boolean,
): Promise<Schedule> {
    const overrides = targetOverridesSchema.parse(draft?.targetOverrides ?? {});
    const roster = draft?.assignments ?? [];
    const personIds = roster.flatMap(({ link }) => (link ? [link.personId] : []));
    const people = personIds.length ? await schedulePeople(tx, context, personIds) : null;
    const byPosition = new Map<string, Schedule["positions"][number]["assignments"]>();
    for (const { id, positionId, link } of roster) {
        const entry = link && people?.get(link.personId);
        const assignment = { id, person: entry?.person ?? null, awaitingConsent: entry?.awaitingConsent ?? false };
        const position = byPosition.get(positionId);
        if (position) position.push(assignment);
        else byPosition.set(positionId, [assignment]);
    }
    const planned = new Set(plan.positions.map(({ positionId }) => positionId));
    const unresolved = [...byPosition].filter(([positionId]) => !planned.has(positionId));
    const retired = unresolved.length
        ? await tx.position.findMany({
              where: { ministryId: plan.ministryId, id: { in: unresolved.map(([positionId]) => positionId) } },
              select: { id: true, name: true },
          })
        : [];
    const retiredNames = new Map(retired.map(({ id, name }) => [id, name]));
    return {
        id: draft?.id ?? null,
        status: draft ? "draft" : "absent",
        canEdit: manages && !service.hasStarted && service.status === "scheduled",
        updatedAt: new Date(Math.max(service.updatedAt.getTime(), draft?.updatedAt.getTime() ?? 0)),
        service: serviceSummary(service),
        ministry: { ministryId: plan.ministryId, name: plan.name },
        canDiscard: Boolean(draft) && manages && !service.hasStarted,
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

export async function getSchedule(context: ChurchContext, key: ScheduleKey): Promise<Schedule> {
    authorize(context, "church:services");
    await getService(context, key.serviceId);
    return db.$transaction(
        async (tx) => {
            const manages = await scheduleAccess(tx, context, key.ministryId, false);
            const row = await tx.service.findFirst({ where: serviceWhere(context, key.serviceId), select: serviceSelect });
            if (!row) throw scheduleNotFound();
            const service = toService(row);
            const plan = planFor(service, key.ministryId);
            const draft = manages ? await tx.schedule.findFirst({ where: { ...key, ...notDeleted }, select: scheduleSelect }) : null;
            return toSchedule(tx, context, service, plan, draft, manages);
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
            await scheduleAccess(tx, context, key.ministryId, true);
            const row = await tx.service.findFirst({ where: serviceWhere(context, key.serviceId), select: serviceSelect });
            if (!row) throw scheduleNotFound();
            planFor(toService(row), key.ministryId);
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
    draft: DraftRow | null;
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
    await getService(context, key.serviceId);
    return db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        await scheduleAccess(tx, currentContext, key.ministryId, true);
        const row = await tx.service.findFirst({ where: serviceWhere(currentContext, key.serviceId), select: serviceSelect });
        if (!row) throw scheduleNotFound();
        const service = toService(row);
        const plan = planFor(service, key.ministryId);
        const draft = await tx.schedule.findFirst({ where: { ...key, ...notDeleted }, select: scheduleSelect });
        const current = await toSchedule(tx, currentContext, service, plan, draft, true);
        if (expectedUpdatedAt && current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw ApiError.preconditionFailed();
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

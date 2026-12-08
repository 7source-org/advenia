import { Temporal } from "@js-temporal/polyfill";
import { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { lockChurch } from "@/features/persons/service";
import {
    discardSchedulesForDeletedService,
    publishedServiceIds,
    recordCancelledPublishedSchedules,
    reopenPublishedSchedulesAsDrafts,
    requireDraftConfirmation,
} from "@/features/schedules/drafts";
import { recordPublishedServiceReschedule, sameAnnouncedHours } from "@/features/schedules/service-reschedule";
import { voidSwapsForService } from "@/features/swaps/void";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { MAX_PAGE_SIZE, type PaginationQuery, toPrismaPage } from "@/lib/api/pagination";
import { type AuditEvent, audit, auditMany } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { emitEvent, emitEvents } from "@/lib/webhooks";
import { chosenLocalHour, localHour, requireServiceInterval, serviceDates, serviceInstants, serviceStart } from "./local-time";
import {
    BASE_REVISION_KEY,
    type ResolvedSeriesPosition,
    type ResolvedServicePosition,
    type SeriesPositionRow,
    bulkSyncServicePositions,
    implicitPositionId,
    loadSelectableMinistries,
    lockServicePlanning,
    replaceSeriesPositions,
    resolvedSeriesToServicePositions,
    sameSeriesPlan,
    sameServicePlan,
    seriesOverridesMap,
    seriesPositionSelect,
    seriesRowToServicePosition,
    seriesRowsToResolved,
    servicePositionSelect,
    toSeriesPlan,
    toServicePlan,
    validatePlanInput,
} from "./plan";
import { isDatePaused, occurrencePattern as resolveOccurrencePattern, weekOf } from "./series-pattern";
import {
    type CreateServiceInput,
    type CreateServiceSeriesInput,
    type ListServicesQuery,
    type PauseServiceSeriesInput,
    type ResolveServiceTimeInput,
    type ResumeServiceSeriesInput,
    type SelectableServiceMinistry,
    type Service,
    type ServiceMonth,
    type ServiceSeries,
    type ServiceSeriesList,
    type ServiceSummary,
    type UpdateServiceInput,
    type UpdateServiceSeriesInput,
    type ServiceExceptionField,
    serviceExceptionFields,
} from "./schemas";

import {
    type ServiceTimeUpdate,
    type ServiceTimeZoneRules,
    futureServiceHours,
    hasFutureServiceStart,
    recalculatedTimes,
    runtimeTimeRulesVersion,
    serviceHoursSelect,
    updateServiceInstants,
} from "./time-updates";

const scalarServiceExceptionFields = ["name", "localDate", "startTime", "endTime", "endsNextDay"] as const;
type ScalarServiceExceptionField = (typeof scalarServiceExceptionFields)[number];

const serviceScalarSelect = {
    id: true,
    seriesId: true,
    originalWeek: true,
    exceptionFields: true,
    name: true,
    localDate: true,
    startTime: true,
    endTime: true,
    endsNextDay: true,
    timeZone: true,
    startsAt: true,
    endsAt: true,
    startOffsets: true,
    endOffsets: true,
    startOffsetChosen: true,
    endOffsetChosen: true,
    timeRulesVersion: true,
    startReviewUntil: true,
    endTimeOutOfOrder: true,
    cancelledAt: true,
    pausedAt: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.ServiceSelect;

export const serviceSelect = {
    ...serviceScalarSelect,
    positions: { where: notDeleted, select: servicePositionSelect },
} satisfies Prisma.ServiceSelect;

export const serviceSummarySelect = {
    id: true,
    name: true,
    localDate: true,
    startTime: true,
    endTime: true,
    endsNextDay: true,
    timeZone: true,
    startsAt: true,
    endsAt: true,
    startOffsets: true,
    startReviewUntil: true,
    cancelledAt: true,
} satisfies Prisma.ServiceSelect;

type ServiceRow = Prisma.ServiceGetPayload<{ select: typeof serviceSelect }>;
export type ServiceSummaryRow = Prisma.ServiceGetPayload<{ select: typeof serviceSummarySelect }>;

export function toServiceSummary(row: ServiceSummaryRow, now = new Date()): ServiceSummary {
    return {
        id: row.id,
        name: row.name,
        localDate: row.localDate,
        startTime: row.startTime,
        endTime: row.endTime,
        endsNextDay: row.endsNextDay,
        timeZone: row.timeZone,
        status: row.cancelledAt ? "cancelled" : "scheduled",
        timeStatus: row.startsAt && row.endsAt ? "resolved" : "pending",
        hasStarted: serviceStart(row).getTime() <= now.getTime(),
    };
}

function pendingTime(instant: Date | null, offsets: string[]): Service["pendingTimes"]["start"] {
    if (instant) return null;
    return { reason: offsets.length ? "repeated" : "skipped", offsets };
}

export function toService(record: ServiceRow): Service {
    const {
        startOffsets,
        endOffsets,
        startOffsetChosen: _startOffsetChosen,
        endOffsetChosen: _endOffsetChosen,
        timeRulesVersion: _timeRulesVersion,
        startReviewUntil: _startReviewUntil,
        endTimeOutOfOrder,
        cancelledAt,
        pausedAt: _pausedAt,
        positions,
        ...row
    } = record;
    const ministries = toServicePlan(positions);
    return {
        ...row,
        status: cancelledAt ? "cancelled" : "scheduled",
        hasStarted: hasStarted(record),
        timeStatus: row.startsAt && row.endsAt ? "resolved" : "pending",
        pendingTimes: {
            start: pendingTime(row.startsAt, startOffsets),
            end: endTimeOutOfOrder ? { reason: "outOfOrder", offsets: [] } : pendingTime(row.endsAt, endOffsets),
        },
        planStatus: ministries.some((ministry) => ministry.needsReview) ? "needsReview" : "ready",
        ministries,
    };
}

export async function listSelectableServiceMinistries(context: ChurchContext): Promise<SelectableServiceMinistry[]> {
    authorize(context, "church:services");
    return loadSelectableMinistries(db, context.church.id);
}

export const serviceWhere = (context: ChurchContext, id: string) => ({ id, churchId: context.church.id, ...notDeleted, pausedAt: null });

export async function reconcileServiceHoursIfOutdated(churchId: string, scope: Prisma.ServiceWhereInput): Promise<void> {
    if (!runtimeTimeRulesVersion) return;
    const outdated = await db.service.findFirst({
        where: { churchId, ...notDeleted, AND: [scope, outdatedServiceHours(new Date(), runtimeTimeRulesVersion)] },
        select: { id: true },
    });
    if (outdated) {
        // A legacy replica can write after this replica's startup scan during a rolling deployment.
        await reconcileChurchServiceTimeZoneRules(churchId, { version: runtimeTimeRulesVersion, resolve: localHour }, scope);
    }
}

export async function reconcileServiceIfOutdated(context: ChurchContext, id: string): Promise<void> {
    await reconcileServiceHoursIfOutdated(context.church.id, { id, pausedAt: null });
}

async function findService(context: ChurchContext, id: string): Promise<ServiceRow> {
    const where = serviceWhere(context, id);
    let row = await db.service.findFirst({ where, select: serviceSelect });
    if (row && runtimeTimeRulesVersion && (!row.timeRulesVersion || row.timeRulesVersion < runtimeTimeRulesVersion) && !hasStarted(row)) {
        // A legacy replica can write after this replica's startup scan during a rolling deployment.
        await reconcileChurchServiceTimeZoneRules(context.church.id, { version: runtimeTimeRulesVersion, resolve: localHour }, { id });
        row = await db.service.findFirst({ where, select: serviceSelect });
    }
    if (!row) throw ApiError.notFound("Service not found", "SERVICE_NOT_FOUND");
    return row;
}

export async function getService(context: ChurchContext, id: string): Promise<Service> {
    authorize(context, "church:services");
    return toService(await findService(context, id));
}

async function planningTimeZone(tx: Prisma.TransactionClient, churchId: string) {
    const church = await tx.church.findFirst({ where: { id: churchId, ...notDeleted }, select: { timeZone: true } });
    if (!church) throw ApiError.notFound("Church not found", "CHURCH_NOT_FOUND");
    return church.timeZone;
}

async function recordServiceTimeUpdates(
    tx: Prisma.TransactionClient,
    churchId: string,
    updates: ServiceTimeUpdate[],
    event: Pick<AuditEvent, "action" | "userId" | "metadata">,
): Promise<Service[]> {
    await updateServiceInstants(tx, churchId, updates);
    const ids = updates.filter(({ changed }) => changed).map(({ id }) => id);
    if (!ids.length) return [];
    await auditMany(
        ids.map((id) => ({ ...event, entity: "service", entityId: id, churchId })),
        tx,
    );
    const affected = await tx.service.findMany({
        where: { id: { in: ids }, churchId, ...notDeleted, pausedAt: null },
        select: serviceSelect,
    });
    return affected.map(toService);
}

/** Called as part of changing Church Settings, with the Church's planning lock already held. */
export async function updateInheritedServiceTimeZones(
    tx: Prisma.TransactionClient,
    churchId: string,
    timeZone: string,
    userId: string,
): Promise<Service[]> {
    const now = new Date();
    const changed: Service[] = [];
    let afterId = "";
    while (true) {
        // eslint-disable-next-line advenia/no-query-in-loop -- one page at a time
        const rows = await tx.service.findMany({
            where: {
                ...futureServiceHours(now),
                id: { gt: afterId },
                churchId,
                timeZone: { not: timeZone },
                seriesId: { not: null },
                schedules: { none: { ...notDeleted, status: "published" } },
                NOT: { exceptionFields: { hasSome: ["localDate", "startTime", "endTime", "endsNextDay"] } },
            },
            select: serviceHoursSelect,
            orderBy: { id: "asc" },
            take: MAX_PAGE_SIZE,
        });
        const updates = rows
            .filter((row) => hasFutureServiceStart(row, now))
            .map((row) => {
                const dates = serviceDates(row);
                const start = localHour(dates.start, row.startTime, timeZone);
                const end = localHour(dates.end, row.endTime, timeZone);
                return {
                    id: row.id,
                    updatedAt: row.updatedAt,
                    timeZone,
                    timeRulesVersion: runtimeTimeRulesVersion,
                    startOffsetChosen: false,
                    endOffsetChosen: false,
                    changed: true,
                    ...serviceInstants(start, end, timeZone),
                };
            });
        changed.push(
            // eslint-disable-next-line advenia/no-query-in-loop -- paginated batch update of MAX_PAGE_SIZE Services per page
            ...(await recordServiceTimeUpdates(tx, churchId, updates, {
                action: "service.update",
                userId,
                metadata: { fields: ["timeZone"], timeZone },
            })),
        );
        if (rows.length < MAX_PAGE_SIZE) return changed;
        afterId = rows.at(-1)!.id;
    }
}

export async function reconcileServiceTimeZoneRules(
    rules = runtimeTimeRulesVersion ? { version: runtimeTimeRulesVersion, resolve: localHour } : undefined,
): Promise<void> {
    if (!rules) return;
    let afterId = "";
    while (true) {
        // eslint-disable-next-line advenia/no-query-in-loop -- one page of Churches at a time
        const churches = await db.church.findMany({
            where: {
                ...notDeleted,
                id: { gt: afterId },
                services: { some: outdatedServiceHours(new Date(), rules.version) },
            },
            select: { id: true },
            orderBy: { id: "asc" },
            take: MAX_PAGE_SIZE,
        });
        for (const { id } of churches) await reconcileChurchServiceTimeZoneRules(id, rules);
        if (churches.length < MAX_PAGE_SIZE) return;
        afterId = churches.at(-1)!.id;
    }
}

function outdatedServiceHours(now: Date, version: string): Prisma.ServiceWhereInput {
    return {
        ...futureServiceHours(now),
        AND: [{ OR: [{ timeRulesVersion: null }, { timeRulesVersion: { lt: version } }] }],
    };
}

/** Each committed batch is its own checkpoint. All dated Services can be affected, including published plans. */
export async function reconcileChurchServiceTimeZoneRules(
    churchId: string,
    rules: ServiceTimeZoneRules,
    scope: Prisma.ServiceWhereInput = {},
): Promise<void> {
    let afterId = "";
    while (true) {
        // eslint-disable-next-line advenia/no-query-in-loop -- one page per transaction
        const result = await db.$transaction(async (tx) => {
            await lockServicePlanning(tx, churchId);
            const now = new Date();
            const rows = await tx.service.findMany({
                where: { AND: [outdatedServiceHours(now, rules.version), scope], churchId, church: notDeleted, id: { gt: afterId } },
                select: serviceHoursSelect,
                orderBy: { id: "asc" },
                take: MAX_PAGE_SIZE,
            });
            const updates = rows.filter((row) => hasFutureServiceStart(row, now)).map((row) => recalculatedTimes(row, rules));
            const changed = await recordServiceTimeUpdates(tx, churchId, updates, {
                action: "service.time-rules-reconciled",
                metadata: { timeRulesVersion: rules.version },
            });
            return { count: rows.length, lastId: rows.at(-1)?.id, changed };
        });
        await emitEvents(result.changed.map((data) => ({ churchId, type: "service.updated", data })));
        if (result.count < MAX_PAGE_SIZE || !result.lastId) return;
        afterId = result.lastId;
    }
}

export async function createService(context: ChurchContext, input: CreateServiceInput): Promise<Service> {
    authorize(context, "church:manage-services");
    const { church, actor } = context;
    const { ministries, ...serviceInput } = input;
    const dates = serviceDates(serviceInput);
    const created = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        const timeZone = await planningTimeZone(tx, church.id);
        const start = localHour(dates.start, serviceInput.startTime, timeZone);
        const end = localHour(dates.end, serviceInput.endTime, timeZone);
        requireServiceInterval(start, end, timeZone);
        const validated = ministries?.length ? await validatePlanInput(tx, church.id, ministries) : [];
        const positions = resolvedSeriesToServicePositions(validated);
        const row = await tx.service.create({
            data: {
                ...serviceInput,
                churchId: church.id,
                timeZone,
                timeRulesVersion: runtimeTimeRulesVersion,
                ...serviceTimes(start, end, timeZone),
                ...(positions.length ? { positions: { create: positions } } : {}),
            },
            select: serviceSelect,
        });
        await audit(
            {
                action: "service.create",
                entity: "service",
                entityId: row.id,
                userId: actor.userId,
                churchId: church.id,
                ...(ministries?.length ? { metadata: { ministryCount: ministries.length } } : {}),
            },
            tx,
        );
        return row;
    });
    const service = toService(created);
    await emitEvent({ churchId: church.id, type: "service.created", data: service });
    return service;
}

/** Resolve either pending endpoint, or both in the same update, using the dated Service's stored zone. */
export async function resolveServiceTime(
    context: ChurchContext,
    id: string,
    choices: ResolveServiceTimeInput,
    expectedUpdatedAt?: Date,
): Promise<Service> {
    authorize(context, "church:manage-services");
    const current = await editableService(context, id, expectedUpdatedAt);

    const dates = serviceDates(current);
    const start = chosenLocalHour(
        { date: dates.start, time: current.startTime, instant: current.startsAt, offsets: current.startOffsets },
        choices.start,
        current.timeZone,
    );
    const end = chosenLocalHour(
        { date: dates.end, time: current.endTime, instant: current.endsAt, offsets: current.endOffsets },
        choices.end,
        current.timeZone,
    );
    requireServiceInterval(start, end, current.timeZone);

    const times = serviceTimes(start, end, current.timeZone);
    const nextVersion = nextUpdatedAt(current.updatedAt);
    requireFutureStart({ ...current, ...times });
    const fields: ServiceExceptionField[] = [];
    if (choices.start) fields.push("startTime");
    if (choices.end) fields.push("endTime");
    return saveServiceChange(
        context,
        current,
        "resolve-time",
        {
            ...times,
            timeRulesWrittenAt: nextVersion,
            timeRulesVersion:
                choices.start?.kind === "time" || choices.end?.kind === "time" ? runtimeTimeRulesVersion : current.timeRulesVersion,
            startReviewUntil: choices.start ? times.startReviewUntil : current.startReviewUntil,
            endTimeOutOfOrder: !choices.end && current.endTimeOutOfOrder,
            startOffsetChosen: choices.start ? choices.start.kind === "offset" : current.startOffsetChosen,
            endOffsetChosen: choices.end ? choices.end.kind === "offset" : current.endOffsetChosen,
            exceptionFields: updatedExceptions(current, fields),
        },
        {
            start: Boolean(choices.start),
            end: Boolean(choices.end),
        },
    );
}

function hasStarted(service: Parameters<typeof serviceStart>[0]): boolean {
    return serviceStart(service).getTime() <= Date.now();
}

function requireFutureStart(service: Parameters<typeof serviceStart>[0]) {
    if (hasStarted(service)) throw ApiError.conflict("The Service has already started", "SERVICE_STARTED");
}

async function editableService(context: ChurchContext, id: string, expectedUpdatedAt?: Date) {
    const service = await findService(context, id);
    if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== service.updatedAt.getTime()) throw ApiError.preconditionFailed();
    requireFutureStart(service);
    return service;
}

function serviceTimes(start: ReturnType<typeof localHour>, end: ReturnType<typeof localHour>, timeZone: string) {
    return { startTime: start.time, endTime: end.time, ...serviceInstants(start, end, timeZone) };
}

const serviceChangeEvents = {
    update: "service.updated",
    cancel: "service.cancelled",
    reopen: "service.reopened",
    ["delete"]: "service.deleted",
    "resolve-time": "service.time_resolved",
} as const;

async function saveServiceChange(
    context: ChurchContext,
    current: ServiceRow,
    action: keyof typeof serviceChangeEvents,
    changes: Prisma.ServiceUpdateManyMutationInput,
    metadata?: Prisma.InputJsonObject,
): Promise<Service> {
    const { church, actor } = context;
    const { row: saved, events } = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        await lockChurch(tx, church.id);
        requireFutureStart(current);
        const [updated] = await tx.service.updateManyAndReturn({
            where: { ...serviceWhere(context, current.id), updatedAt: current.updatedAt },
            data: { ...changes, updatedAt: nextUpdatedAt(current.updatedAt) },
            select: serviceScalarSelect,
        });
        if (!updated) throw ApiError.preconditionFailed();
        if (action === "delete") await discardSchedulesForDeletedService(tx, context, current.id);
        const row: ServiceRow = { ...updated, positions: current.positions };
        await audit(
            { action: `service.${action}`, entity: "service", entityId: row.id, userId: actor.userId, churchId: church.id, metadata },
            tx,
        );
        if (action === "resolve-time" && !row.cancelledAt && !sameAnnouncedHours(current, row)) {
            await voidSwapsForService(tx, church, row.id, { voidReason: "serviceRescheduled", userId: actor.userId });
        }
        const events = action === "resolve-time" ? await recordPublishedServiceReschedule(tx, context, current, row) : [];
        return { row, events };
    });
    const service = toService(saved);
    await emitEvents([{ churchId: church.id, type: serviceChangeEvents[action], data: service }, ...events]);
    return service;
}

function updatedExceptions(current: ServiceRow, fields: ServiceExceptionField[]): ServiceExceptionField[] {
    if (!current.seriesId) return [];
    return serviceExceptionFields.filter((field) => current.exceptionFields.includes(field) || fields.includes(field));
}

function resolveChangedHours(current: ServiceRow, plan: Pick<ServiceRow, ScalarServiceExceptionField>) {
    const { timeZone } = current;
    const previousDates = serviceDates(current);
    const dates = serviceDates(plan);
    const startChanged = plan.localDate !== current.localDate || plan.startTime !== current.startTime;
    const endChanged = !dates.end.equals(previousDates.end) || plan.endTime !== current.endTime;
    const start = startChanged
        ? localHour(dates.start, plan.startTime, timeZone)
        : { date: dates.start, time: current.startTime, instant: current.startsAt, offsets: current.startOffsets };
    const recalculateEnd = endChanged || (startChanged && current.endTimeOutOfOrder);
    const end = recalculateEnd
        ? localHour(dates.end, plan.endTime, timeZone)
        : { date: dates.end, time: current.endTime, instant: current.endsAt, offsets: current.endOffsets };
    requireServiceInterval(start, end, timeZone);
    const recalculated = serviceTimes(start, end, timeZone);
    const times = {
        ...recalculated,
        startReviewUntil: startChanged ? recalculated.startReviewUntil : current.startReviewUntil,
        endTimeOutOfOrder: !recalculateEnd && current.endTimeOutOfOrder,
        startOffsetChosen: !startChanged && current.startOffsetChosen,
        endOffsetChosen: !recalculateEnd && current.endOffsetChosen,
        timeRulesVersion: startChanged || recalculateEnd ? runtimeTimeRulesVersion : current.timeRulesVersion,
        ...(startChanged || recalculateEnd ? { timeRulesWrittenAt: nextUpdatedAt(current.updatedAt) } : {}),
    };
    return { startChanged, endChanged, times };
}

export async function updateService(
    context: ChurchContext,
    id: string,
    input: UpdateServiceInput,
    expectedUpdatedAt?: Date,
): Promise<Service> {
    authorize(context, "church:manage-services");
    const { church, actor } = context;
    const current = await editableService(context, id, expectedUpdatedAt);
    const { ministries, ...scalarInput } = input;
    const plan = {
        name: scalarInput.name ?? current.name,
        localDate: scalarInput.localDate ?? current.localDate,
        startTime: scalarInput.startTime ?? current.startTime,
        endTime: scalarInput.endTime ?? current.endTime,
        endsNextDay: scalarInput.endsNextDay ?? current.endsNextDay,
    };
    const { startChanged, endChanged, times } = resolveChangedHours(current, plan);
    requireFutureStart({ ...plan, ...times, timeZone: current.timeZone });

    const { row: saved, events } = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        await lockChurch(tx, church.id);
        requireFutureStart(current);
        let nextPositions: ResolvedServicePosition[] | null = null;
        let planChanged = false;
        if (ministries !== undefined) {
            const validated = await validatePlanInput(tx, church.id, ministries, current.positions);
            let overrides: Map<string, number | null> | undefined;
            if (current.seriesId && current.originalWeek) {
                const series = await findSeries(tx, context, current.seriesId);
                const effective = occurrencePattern(series, Temporal.PlainDate.from(current.originalWeek));
                if (effective) overrides = seriesOverridesMap(effective.positions);
            }
            nextPositions = resolvedSeriesToServicePositions(validated, overrides);
            planChanged = !sameServicePlan(current.positions, nextPositions);
        }
        const changedFields: ServiceExceptionField[] = scalarServiceExceptionFields.filter((field) => current[field] !== plan[field]);
        if (planChanged) changedFields.push("ministries");

        const [updated] = await tx.service.updateManyAndReturn({
            where: { ...serviceWhere(context, current.id), updatedAt: current.updatedAt },
            data: {
                ...plan,
                ...times,
                exceptionFields: updatedExceptions(current, changedFields),
                updatedAt: nextUpdatedAt(current.updatedAt),
            },
            select: { id: true },
        });
        if (!updated) throw ApiError.preconditionFailed();
        if (planChanged && nextPositions) {
            await requireDraftConfirmation(tx, context, [{ serviceId: current.id, next: nextPositions }], input.discardDraftIds);
            await bulkSyncServicePositions(tx, [{ serviceId: current.id, current: current.positions, next: nextPositions }], new Date());
        }
        const row = await tx.service.findFirst({ where: serviceWhere(context, current.id), select: serviceSelect });
        if (!row) throw ApiError.preconditionFailed();
        await audit(
            {
                action: "service.update",
                entity: "service",
                entityId: row.id,
                userId: actor.userId,
                churchId: church.id,
                metadata: { fields: changedFields, rescheduled: startChanged || endChanged },
            },
            tx,
        );
        if (!row.cancelledAt && !sameAnnouncedHours(current, row)) {
            await voidSwapsForService(tx, church, row.id, { voidReason: "serviceRescheduled", userId: actor.userId });
        }
        const events = await recordPublishedServiceReschedule(tx, context, current, row);
        return { row, events };
    });
    const service = toService(saved);
    await emitEvents([{ churchId: church.id, type: "service.updated", data: service }, ...events]);
    return service;
}

export async function changeServiceStatus(
    context: ChurchContext,
    id: string,
    action: "cancel" | "reopen",
    expectedUpdatedAt?: Date,
): Promise<Service> {
    authorize(context, "church:manage-services");
    await reconcileServiceIfOutdated(context, id);
    const { church, actor } = context;
    const cancelled = action === "cancel";
    const { row, changed } = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        await lockChurch(tx, church.id);
        const current = await tx.service.findFirst({ where: serviceWhere(context, id), select: serviceSelect });
        if (!current) throw ApiError.notFound("Service not found", "SERVICE_NOT_FOUND");
        if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== current.updatedAt.getTime()) throw ApiError.preconditionFailed();
        requireFutureStart(current);
        if (cancelled === Boolean(current.cancelledAt)) return { row: current, changed: false };
        const now = new Date();
        const [updated] = await tx.service.updateManyAndReturn({
            where: { ...serviceWhere(context, current.id), updatedAt: current.updatedAt },
            data: { cancelledAt: cancelled ? now : null, updatedAt: nextUpdatedAt(current.updatedAt) },
            select: serviceScalarSelect,
        });
        if (!updated) throw ApiError.preconditionFailed();
        if (cancelled) {
            const cancelledAt = updated.cancelledAt ?? now;
            await recordCancelledPublishedSchedules(tx, context, current.id, cancelledAt);
            await voidSwapsForService(tx, church, current.id, {
                voidReason: "serviceCancelled",
                userId: actor.userId,
                now: cancelledAt,
            });
        } else {
            await reopenPublishedSchedulesAsDrafts(tx, context, current.id, updated.updatedAt);
        }
        const saved: ServiceRow = { ...updated, positions: current.positions };
        await audit({ action: `service.${action}`, entity: "service", entityId: saved.id, userId: actor.userId, churchId: church.id }, tx);
        return { row: saved, changed: true };
    });
    const service = toService(row);
    if (changed) await emitEvent({ churchId: church.id, type: serviceChangeEvents[action], data: service });
    return service;
}

export async function deleteService(context: ChurchContext, id: string, expectedUpdatedAt?: Date): Promise<void> {
    authorize(context, "church:manage-services");
    const current = await editableService(context, id, expectedUpdatedAt);
    await saveServiceChange(context, current, "delete", { deletedAt: new Date() });
}

export async function prepareServiceMonth(context: ChurchContext, requestedMonth?: string) {
    authorize(context, "church:schedules");
    const month = requestedMonth ?? churchToday(context).toPlainYearMonth().toString();
    if (can(context, "church:services")) {
        await materializeServiceMonth(context, Temporal.PlainYearMonth.from(month));
    }
    const where = { churchId: context.church.id, ...notDeleted, pausedAt: null, localDate: { gte: `${month}-01`, lte: `${month}-31` } };
    await reconcileServiceHoursIfOutdated(context.church.id, where);
    return { month, where };
}

export async function listServices(context: ChurchContext, query: ListServicesQuery): Promise<ServiceMonth> {
    authorize(context, "church:services");
    const { month, where } = await prepareServiceMonth(context, query.month);
    const [data, grouped] = await db.$transaction(
        [
            db.service.findMany({
                where,
                select: serviceSelect,
                orderBy: [{ localDate: "asc" }, { startTime: "asc" }, { id: "asc" }],
                ...toPrismaPage(query),
            }),
            db.service.groupBy({
                by: ["localDate"],
                where,
                _count: { _all: true, startsAt: true, endsAt: true },
                orderBy: { localDate: "asc" },
            }),
        ],
        { isolationLevel: "RepeatableRead" },
    );
    const days = grouped.map(({ localDate, _count }) => ({
        localDate,
        count: _count._all,
        pendingStartCount: _count._all - _count.startsAt,
        pendingEndCount: _count._all - _count.endsAt,
    }));
    return {
        month,
        days,
        data: data.map(toService),
        pagination: { page: query.page, pageSize: query.pageSize, total: days.reduce((total, day) => total + day.count, 0) },
    };
}

const patternFields = {
    name: true,
    weekday: true,
    startTime: true,
    endTime: true,
    endsNextDay: true,
} as const;

const seriesSelect = {
    id: true,
    effectiveStartDate: true,
    createdAt: true,
    updatedAt: true,
    ...patternFields,
    positions: { where: { ...notDeleted, revisionId: null }, select: seriesPositionSelect },
    revisions: {
        where: notDeleted,
        orderBy: { effectiveDate: "asc" },
        select: {
            id: true,
            effectiveDate: true,
            ...patternFields,
            positions: { where: notDeleted, select: seriesPositionSelect },
        },
    },
    pauses: { where: notDeleted, orderBy: { startDate: "asc" }, select: { id: true, startDate: true, endDate: true } },
} satisfies Prisma.ServiceSeriesSelect;

type SeriesRow = Prisma.ServiceSeriesGetPayload<{ select: typeof seriesSelect }>;
type SeriesPause = SeriesRow["pauses"][number];
type WeeklyPattern = Pick<SeriesRow, keyof typeof patternFields>;
type WeeklyPlanPattern = WeeklyPattern & {
    positions: readonly { ministryId: string; positionKey: string; coverageOverride: number | null; needsReview: boolean }[];
};
type Tx = Prisma.TransactionClient;

const churchToday = (context: ChurchContext) => Temporal.Now.plainDateISO(context.church.timeZone);
const seriesWhere = (context: ChurchContext, id: string) => ({ id, churchId: context.church.id, ...notDeleted });

function basePattern({ name, weekday, startTime, endTime, endsNextDay }: WeeklyPattern): WeeklyPattern {
    return { name, weekday, startTime, endTime, endsNextDay };
}

function samePattern(a: WeeklyPlanPattern, b: WeeklyPlanPattern) {
    return (
        a.name === b.name &&
        a.weekday === b.weekday &&
        a.startTime === b.startTime &&
        a.endTime === b.endTime &&
        a.endsNextDay === b.endsNextDay &&
        sameSeriesPlan(a.positions, b.positions)
    );
}

function activePause(pauses: SeriesPause[], today: string): SeriesPause | null {
    return pauses.find((pause) => pause.endDate === null || pause.endDate > today) ?? null;
}

// When Schedules exist, a Service with any published Schedule also stays visible for individual handling during a pause.
function isSeriesOwnedOccurrence(row: ServiceRow): boolean {
    return row.exceptionFields.length === 0 && row.cancelledAt === null;
}

function toServiceSeries(row: SeriesRow, today: string): ServiceSeries {
    const { id, effectiveStartDate, createdAt, updatedAt, revisions, pauses } = row;
    const last = revisions.at(-1);
    const activePattern = last ?? row;
    const pause = activePause(pauses, today);
    const patterns = [
        { ...basePattern(row), effectiveDate: effectiveStartDate, ministries: toSeriesPlan(row.positions) },
        ...revisions.map((revision) => ({
            ...basePattern(revision),
            effectiveDate: revision.effectiveDate,
            ministries: toSeriesPlan(revision.positions),
        })),
    ];
    const week = weekOf(Temporal.PlainDate.from(today));
    const editingPattern = patterns.findLast((pattern) => pattern.effectiveDate <= today);
    const visiblePattern = occurrencePattern(row, week);
    const needsReview =
        visiblePattern?.positions.some((position) => position.needsReview) ||
        editingPattern?.ministries.some((ministry) => ministry.needsReview) ||
        patterns.some((pattern) => pattern.effectiveDate > today && pattern.ministries.some((ministry) => ministry.needsReview));
    return {
        id,
        effectiveStartDate,
        patternEffectiveDate: last?.effectiveDate ?? effectiveStartDate,
        pausedFrom: pause?.startDate ?? null,
        resumesOn: pause?.endDate ?? null,
        planStatus: needsReview ? "needsReview" : "ready",
        ministries: patterns.at(-1)!.ministries,
        patterns,
        createdAt,
        updatedAt,
        ...basePattern(activePattern),
    };
}

function requirePatternInterval({ endsNextDay, startTime, endTime }: WeeklyPattern) {
    if (!endsNextDay && endTime <= startTime) {
        throw ApiError.badRequest("The Service must end after it starts", "INVALID_SERVICE_INTERVAL");
    }
}

async function findSeries(client: Tx, context: ChurchContext, id: string): Promise<SeriesRow> {
    const row = await client.serviceSeries.findFirst({ where: seriesWhere(context, id), select: seriesSelect });
    if (!row) throw ApiError.notFound("Service series not found", "SERVICE_SERIES_NOT_FOUND");
    return row;
}

export async function getServiceSeries(context: ChurchContext, id: string): Promise<ServiceSeries> {
    authorize(context, "church:services");
    return toServiceSeries(await findSeries(db, context, id), churchToday(context).toString());
}

export async function createServiceSeries(context: ChurchContext, input: CreateServiceSeriesInput): Promise<ServiceSeries> {
    authorize(context, "church:manage-services");
    const { ministries, ...seriesInput } = input;
    requirePatternInterval(seriesInput);
    const { church, actor } = context;
    const today = churchToday(context).toString();
    const effectiveStartDate = seriesInput.effectiveStartDate ?? today;
    const row = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        const validated = ministries?.length ? await validatePlanInput(tx, church.id, ministries) : [];
        const created = await tx.serviceSeries.create({
            data: {
                ...seriesInput,
                churchId: church.id,
                effectiveStartDate,
                ...(validated.length
                    ? {
                          positions: {
                              create: validated.map((entry) => ({
                                  revisionKey: BASE_REVISION_KEY,
                                  ministryId: entry.ministryId,
                                  positionId: entry.positionId,
                                  positionKey: entry.positionKey,
                                  coverageOverride: entry.coverageOverride,
                              })),
                          },
                      }
                    : {}),
            },
            select: seriesSelect,
        });
        await audit(
            {
                action: "service-series.create",
                entity: "service-series",
                entityId: created.id,
                userId: actor.userId,
                churchId: church.id,
                ...(ministries?.length ? { metadata: { ministryCount: ministries.length } } : {}),
            },
            tx,
        );
        return created;
    });
    const series = toServiceSeries(row, today);
    await emitEvent({ churchId: church.id, type: "service-series.created", data: series });
    return series;
}

export async function listServiceSeries(context: ChurchContext, query: PaginationQuery): Promise<ServiceSeriesList> {
    authorize(context, "church:services");
    const where = { churchId: context.church.id, ...notDeleted };
    const today = churchToday(context).toString();
    const [data, total] = await db.$transaction(
        [
            db.serviceSeries.findMany({
                where,
                select: seriesSelect,
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                ...toPrismaPage(query),
            }),
            db.serviceSeries.count({ where }),
        ],
        { isolationLevel: "RepeatableRead" },
    );
    return {
        data: data.map((row) => toServiceSeries(row, today)),
        pagination: { page: query.page, pageSize: query.pageSize, total },
        today,
        suggestions: [
            { key: "sabbath", weekday: 6 },
            { key: "wednesday", weekday: 3 },
            { key: "sunday", weekday: 7 },
        ],
    };
}

function occurrencePattern(series: SeriesRow, week: Temporal.PlainDate) {
    const pattern = resolveOccurrencePattern<WeeklyPattern & { positions: SeriesPositionRow[] }>(series, week);
    if (!pattern) return null;
    const { name, localDate, startTime, endTime, endsNextDay, positions } = pattern;
    return { name, localDate, startTime, endTime, endsNextDay, positions };
}

export async function listOccurrenceCoverageOverrides(
    context: ChurchContext,
    services: readonly Pick<Service, "id" | "seriesId" | "originalWeek">[],
): Promise<Map<string, Record<string, number>>> {
    authorize(context, "church:manage-services");
    const ids = [...new Set(services.flatMap(({ seriesId }) => (seriesId ? [seriesId] : [])))];
    if (!ids.length) return new Map();
    const rows = await db.serviceSeries.findMany({
        where: { churchId: context.church.id, id: { in: ids }, ...notDeleted },
        select: seriesSelect,
    });
    const series = new Map(rows.map((row) => [row.id, row]));
    const overrides = new Map<string, Record<string, number>>();
    for (const { id, seriesId, originalWeek } of services) {
        const source = seriesId && series.get(seriesId);
        if (!source || !originalWeek) continue;
        const occurrence = occurrencePattern(source, Temporal.PlainDate.from(originalWeek));
        if (!occurrence) continue;
        const targets = occurrence.positions.flatMap(({ ministryId, positionId, coverageOverride }) =>
            coverageOverride === null ? [] : [[positionId ?? implicitPositionId(ministryId), coverageOverride] as const],
        );
        if (targets.length) overrides.set(id, Object.fromEntries(targets));
    }
    return overrides;
}

async function loadLockedSeries(tx: Tx, context: ChurchContext, id: string, expectedUpdatedAt?: Date): Promise<SeriesRow> {
    await tx.$queryRaw`SELECT "id" FROM "serviceSeries"
        WHERE "churchId" = ${context.church.id} AND "id" = ${id} AND "deletedAt" IS NULL FOR NO KEY UPDATE`;
    const current = await findSeries(tx, context, id);
    if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== current.updatedAt.getTime()) throw ApiError.preconditionFailed();
    return current;
}

function touchSeries(tx: Tx, context: ChurchContext, current: SeriesRow): Promise<SeriesRow> {
    return tx.serviceSeries.update({
        where: seriesWhere(context, current.id),
        data: { updatedAt: nextUpdatedAt(current.updatedAt) },
        select: seriesSelect,
    });
}

type ServiceBulkUpdate = {
    id: string;
    expectedUpdatedAt: Date;
    updatedAt: Date;
    name: string;
    localDate: string;
    startTime: string;
    endTime: string;
    endsNextDay: boolean;
    startsAt: Date | null;
    endsAt: Date | null;
    startOffsets: string[];
    endOffsets: string[];
    startOffsetChosen: boolean;
    endOffsetChosen: boolean;
    endTimeOutOfOrder: boolean;
    startReviewUntil: Date | null;
    timeRulesVersion: string | null;
    timeRulesWrittenAt?: Date;
    pausedAt: Date | null;
};

async function bulkUpdateServices(tx: Tx, context: ChurchContext, updates: ServiceBulkUpdate[]) {
    if (!updates.length) return;
    const values = Prisma.join(
        updates.map(
            (u) => Prisma.sql`(
                ${u.id}::text,
                ${u.expectedUpdatedAt}::timestamp(3),
                ${u.updatedAt}::timestamp(3),
                ${u.name}::text,
                ${u.localDate}::text,
                ${u.startTime}::text,
                ${u.endTime}::text,
                ${u.endsNextDay}::boolean,
                ${u.startsAt}::timestamp(3),
                ${u.endsAt}::timestamp(3),
                ${u.startOffsets}::text[],
                ${u.endOffsets}::text[],
                ${u.startOffsetChosen}::boolean,
                ${u.endOffsetChosen}::boolean,
                ${u.endTimeOutOfOrder}::boolean,
                ${u.startReviewUntil}::timestamp(3),
                ${u.timeRulesVersion}::text,
                ${u.timeRulesWrittenAt ?? null}::timestamp(3),
                ${u.pausedAt}::timestamp(3)
            )`,
        ),
    );
    const updated = await tx.$queryRaw<{ id: string }[]>`
        UPDATE "service" AS s
        SET
            "name" = v."name",
            "localDate" = v."localDate",
            "startTime" = v."startTime",
            "endTime" = v."endTime",
            "endsNextDay" = v."endsNextDay",
            "startsAt" = v."startsAt",
            "endsAt" = v."endsAt",
            "startOffsets" = v."startOffsets",
            "endOffsets" = v."endOffsets",
            "startOffsetChosen" = v."startOffsetChosen",
            "endOffsetChosen" = v."endOffsetChosen",
            "endTimeOutOfOrder" = v."endTimeOutOfOrder",
            "startReviewUntil" = v."startReviewUntil",
            "timeRulesVersion" = v."timeRulesVersion",
            "timeRulesWrittenAt" = COALESCE(v."timeRulesWrittenAt", s."timeRulesWrittenAt"),
            "pausedAt" = v."pausedAt",
            "updatedAt" = v."updatedAt"
        FROM (VALUES ${values}) AS v(
            "id", "expectedUpdatedAt", "updatedAt", "name", "localDate",
            "startTime", "endTime", "endsNextDay", "startsAt", "endsAt",
            "startOffsets", "endOffsets", "startOffsetChosen", "endOffsetChosen", "endTimeOutOfOrder", "startReviewUntil",
            "timeRulesVersion", "timeRulesWrittenAt", "pausedAt"
        )
        WHERE s."id" = v."id"
          AND s."churchId" = ${context.church.id}
          AND s."deletedAt" IS NULL
          AND s."updatedAt" = v."expectedUpdatedAt"
        RETURNING s."id"
    `;
    if (updated.length !== updates.length) throw ApiError.preconditionFailed();
}

export async function updateServiceSeries(
    context: ChurchContext,
    id: string,
    { effectiveDate, ministries, discardDraftIds, ...scalarChanges }: UpdateServiceSeriesInput,
    expectedUpdatedAt?: Date,
): Promise<ServiceSeries> {
    authorize(context, "church:manage-services");
    const { church, actor } = context;
    const today = churchToday(context).toString();
    const { series, occurrences } = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        const current = await loadLockedSeries(tx, context, id, expectedUpdatedAt);
        if (effectiveDate < today || effectiveDate < current.effectiveStartDate) {
            throw ApiError.badRequest(
                "Choose an effective date from today and on or after the series starts",
                "INVALID_SERIES_EFFECTIVE_DATE",
            );
        }
        const effectivePattern = current.revisions.findLast((revision) => revision.effectiveDate <= effectiveDate) ?? current;
        const validatedPlan: ResolvedSeriesPosition[] | undefined =
            ministries !== undefined ? await validatePlanInput(tx, church.id, ministries, effectivePattern.positions) : undefined;
        const pattern = basePattern({ ...effectivePattern, ...scalarChanges });
        const patternPositions = validatedPlan ?? seriesRowsToResolved(effectivePattern.positions);
        requirePatternInterval(pattern);
        const later = current.revisions
            .filter((revision) => revision.effectiveDate > effectiveDate)
            .map((revision) => {
                const merged = basePattern({ ...revision, ...scalarChanges });
                requirePatternInterval(merged);
                const mergedPositions = validatedPlan ?? seriesRowsToResolved(revision.positions);
                return { id: revision.id, pattern: { ...merged, positions: mergedPositions } };
            });

        const prior = current.revisions.findLast((revision) => revision.effectiveDate < effectiveDate) ?? current;
        const existing = current.revisions.find((revision) => revision.effectiveDate === effectiveDate);
        const now = new Date();
        const targetPattern: WeeklyPlanPattern = { ...pattern, positions: patternPositions };
        if (samePattern(prior, targetPattern)) {
            if (existing) {
                await tx.serviceSeriesRevision.update({ where: { id: existing.id, ...notDeleted }, data: { deletedAt: now } });
                await tx.serviceSeriesPosition.updateMany({ where: { revisionId: existing.id, ...notDeleted }, data: { deletedAt: now } });
            }
        } else if (existing) {
            await tx.serviceSeriesRevision.update({ where: { id: existing.id, ...notDeleted }, data: pattern });
            await replaceSeriesPositions(tx, id, existing.id, existing.positions, patternPositions, now);
        } else {
            const createdRevision = await tx.serviceSeriesRevision.create({
                data: { seriesId: id, effectiveDate, ...pattern },
                select: { id: true },
            });
            if (patternPositions.length) {
                await tx.serviceSeriesPosition.createMany({
                    data: patternPositions.map((entry) => ({
                        seriesId: id,
                        revisionId: createdRevision.id,
                        revisionKey: createdRevision.id,
                        ministryId: entry.ministryId,
                        positionId: entry.positionId,
                        positionKey: entry.positionKey,
                        coverageOverride: entry.coverageOverride,
                        needsReview: entry.needsReview,
                    })),
                });
            }
        }

        const redundantLaterIds: string[] = [];
        const updatedLaterIds: string[] = [];
        let previousPattern: WeeklyPlanPattern = targetPattern;
        for (const revision of later) {
            if (samePattern(previousPattern, revision.pattern)) {
                redundantLaterIds.push(revision.id);
            } else {
                updatedLaterIds.push(revision.id);
                previousPattern = revision.pattern;
            }
        }
        if (redundantLaterIds.length) {
            await tx.serviceSeriesRevision.updateMany({
                where: { id: { in: redundantLaterIds }, ...notDeleted },
                data: { deletedAt: now },
            });
            await tx.serviceSeriesPosition.updateMany({
                where: { revisionId: { in: redundantLaterIds }, ...notDeleted },
                data: { deletedAt: now },
            });
        }
        if (updatedLaterIds.length) {
            if (Object.keys(scalarChanges).length) {
                await tx.serviceSeriesRevision.updateMany({
                    where: { id: { in: updatedLaterIds }, ...notDeleted },
                    data: scalarChanges,
                });
            }
            if (validatedPlan !== undefined) {
                await tx.serviceSeriesPosition.updateMany({
                    where: { seriesId: id, revisionId: { in: updatedLaterIds }, ...notDeleted },
                    data: { deletedAt: now },
                });
                if (validatedPlan.length) {
                    await tx.serviceSeriesPosition.createMany({
                        data: updatedLaterIds.flatMap((revisionId) =>
                            validatedPlan.map((entry) => ({
                                seriesId: id,
                                revisionId,
                                revisionKey: revisionId,
                                ministryId: entry.ministryId,
                                positionId: entry.positionId,
                                positionKey: entry.positionKey,
                                coverageOverride: entry.coverageOverride,
                                needsReview: entry.needsReview,
                            })),
                        ),
                    });
                }
            }
        }
        const updated = await touchSeries(tx, context, current);
        const occurrences = await reviseOccurrences(tx, context, effectiveDate, current, updated, discardDraftIds);
        const changedFields = [...Object.keys(scalarChanges), ...(ministries !== undefined ? ["ministries"] : [])];
        await audit(
            {
                action: "service-series.update",
                entity: "service-series",
                entityId: id,
                userId: actor.userId,
                churchId: church.id,
                metadata: { effectiveDate, fields: changedFields },
            },
            tx,
        );
        return { series: toServiceSeries(updated, today), occurrences };
    });
    await emitEvents([
        { churchId: church.id, type: "service-series.updated", data: series },
        ...occurrences.map((data) => ({ churchId: church.id, type: "service.updated" as const, data })),
    ]);
    return series;
}

export async function pauseServiceSeries(
    context: ChurchContext,
    id: string,
    { pauseDate, resumeDate }: PauseServiceSeriesInput,
    expectedUpdatedAt?: Date,
): Promise<ServiceSeries> {
    authorize(context, "church:manage-services");
    const { church, actor } = context;
    const todayDate = churchToday(context);
    const today = todayDate.toString();
    const series = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        const current = await loadLockedSeries(tx, context, id, expectedUpdatedAt);
        if (pauseDate < today || pauseDate < current.effectiveStartDate) {
            throw ApiError.badRequest("Choose a pause date from today and on or after the series starts", "INVALID_SERIES_PAUSE_DATE");
        }
        if (resumeDate !== undefined && resumeDate <= pauseDate) {
            throw ApiError.badRequest("Choose a restart date after the pause date", "INVALID_SERIES_PAUSE_RESUME_DATE");
        }
        if (activePause(current.pauses, today)) {
            throw ApiError.conflict("This Service series already has an active or scheduled pause", "SERVICE_SERIES_ALREADY_PAUSED");
        }
        await tx.serviceSeriesPause.create({ data: { seriesId: id, startDate: pauseDate, endDate: resumeDate ?? null } });
        const updated = await touchSeries(tx, context, current);
        const { hiddenCount } = await syncPausedOccurrences(tx, context, updated, todayDate);
        await audit(
            {
                action: "service-series.pause",
                entity: "service-series",
                entityId: id,
                userId: actor.userId,
                churchId: church.id,
                metadata: { pauseDate, resumeDate: resumeDate ?? null, hiddenCount },
            },
            tx,
        );
        return toServiceSeries(updated, today);
    });
    await emitEvent({ churchId: church.id, type: "service-series.paused", data: series });
    return series;
}

export async function resumeServiceSeries(
    context: ChurchContext,
    id: string,
    { resumeDate }: ResumeServiceSeriesInput,
    expectedUpdatedAt?: Date,
): Promise<ServiceSeries> {
    authorize(context, "church:manage-services");
    const { church, actor } = context;
    const todayDate = churchToday(context);
    const today = todayDate.toString();
    const series = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        const current = await loadLockedSeries(tx, context, id, expectedUpdatedAt);
        const target = activePause(current.pauses, today);
        if (!target) throw ApiError.conflict("This Service series is not paused", "SERVICE_SERIES_NOT_PAUSED");
        if (resumeDate < today || resumeDate < target.startDate) {
            throw ApiError.badRequest("Choose a restart date from today and on or after the pause date", "INVALID_SERIES_RESUME_DATE");
        }
        if (resumeDate === target.startDate) {
            await tx.serviceSeriesPause.update({ where: { id: target.id, ...notDeleted }, data: { deletedAt: new Date() } });
        } else {
            await tx.serviceSeriesPause.update({ where: { id: target.id, ...notDeleted }, data: { endDate: resumeDate } });
        }
        const updated = await touchSeries(tx, context, current);
        const { hiddenCount, restoredCount } = await syncPausedOccurrences(tx, context, updated, todayDate);
        await audit(
            {
                action: "service-series.resume",
                entity: "service-series",
                entityId: id,
                userId: actor.userId,
                churchId: church.id,
                metadata: { resumeDate, hiddenCount, restoredCount },
            },
            tx,
        );
        return toServiceSeries(updated, today);
    });
    await emitEvent({ churchId: church.id, type: "service-series.resumed", data: series });
    return series;
}

async function syncPausedOccurrences(tx: Tx, context: ChurchContext, series: SeriesRow, today: Temporal.PlainDate) {
    const rows = await tx.service.findMany({
        where: {
            seriesId: series.id,
            churchId: context.church.id,
            localDate: { gte: today.subtract({ days: 1 }).toString() },
            ...notDeleted,
        },
        select: serviceSelect,
        orderBy: { originalWeek: "asc" },
    });
    const published = await publishedServiceIds(
        tx,
        rows.map(({ id }) => id),
    );
    const now = new Date();
    const toHide: { id: string; updatedAt: Date }[] = [];
    const toRestore: ServiceBulkUpdate[] = [];
    const positionSyncs: { serviceId: string; current: ServiceRow["positions"]; next: ResolvedServicePosition[] }[] = [];
    for (const row of rows) {
        if (!row.originalWeek || hasStarted(row) || !isSeriesOwnedOccurrence(row) || published.has(row.id)) continue;
        const shouldPause = isDatePaused(series.pauses, row.localDate);
        if (shouldPause && row.pausedAt === null) {
            toHide.push({ id: row.id, updatedAt: row.updatedAt });
        } else if (!shouldPause && row.pausedAt !== null) {
            const next = occurrencePattern(series, Temporal.PlainDate.from(row.originalWeek));
            if (!next || isDatePaused(series.pauses, next.localDate)) continue;
            const { positions: nextSeriesPositions, ...nextScalar } = next;
            const { times } = resolveChangedHours(row, nextScalar);
            if (hasStarted({ ...nextScalar, ...times, timeZone: row.timeZone })) continue;
            toRestore.push({
                id: row.id,
                expectedUpdatedAt: row.updatedAt,
                updatedAt: nextUpdatedAt(row.updatedAt),
                ...nextScalar,
                ...times,
                pausedAt: null,
            });
            const nextPositions = nextSeriesPositions.map(seriesRowToServicePosition);
            if (!sameServicePlan(row.positions, nextPositions)) {
                positionSyncs.push({ serviceId: row.id, current: row.positions, next: nextPositions });
            }
        }
    }
    if (toHide.length) {
        const latest = new Date(Math.max(...toHide.map(({ updatedAt }) => updatedAt.getTime())));
        const { count } = await tx.service.updateMany({
            where: { churchId: context.church.id, ...notDeleted, OR: toHide.map(({ id, updatedAt }) => ({ id, updatedAt })) },
            data: { pausedAt: now, updatedAt: nextUpdatedAt(latest) },
        });
        if (count !== toHide.length) throw ApiError.preconditionFailed();
    }
    await bulkUpdateServices(tx, context, toRestore);
    await bulkSyncServicePositions(tx, positionSyncs, now);
    return { hiddenCount: toHide.length, restoredCount: toRestore.length };
}

function applyInheritedPattern(
    row: ServiceRow,
    fields: ScalarServiceExceptionField[],
    next: Pick<ServiceRow, ScalarServiceExceptionField>,
) {
    const plan = {
        name: fields.includes("name") ? next.name : row.name,
        localDate: fields.includes("localDate") ? next.localDate : row.localDate,
        startTime: fields.includes("startTime") ? next.startTime : row.startTime,
        endTime: fields.includes("endTime") ? next.endTime : row.endTime,
        endsNextDay: fields.includes("endsNextDay") ? next.endsNextDay : row.endsNextDay,
    };
    try {
        return { plan, ...resolveChangedHours(row, plan) };
    } catch (error) {
        const hasTimeException = row.exceptionFields.some(
            (field) => field === "startTime" || field === "endTime" || field === "endsNextDay",
        );
        if (!hasTimeException || !(error instanceof ApiError) || error.code !== "INVALID_SERVICE_INTERVAL") throw error;
        const fallback = { ...plan, startTime: row.startTime, endTime: row.endTime, endsNextDay: row.endsNextDay };
        return { plan: fallback, ...resolveChangedHours(row, fallback) };
    }
}

async function reviseOccurrences(
    tx: Tx,
    context: ChurchContext,
    effectiveDate: string,
    before: SeriesRow,
    after: SeriesRow,
    discardDraftIds?: string[],
) {
    const rows = await tx.service.findMany({
        where: {
            seriesId: after.id,
            churchId: context.church.id,
            originalWeek: { gte: weekOf(Temporal.PlainDate.from(effectiveDate)).toString() },
            ...notDeleted,
        },
        select: serviceSelect,
        orderBy: { originalWeek: "asc" },
    });
    const published = await publishedServiceIds(
        tx,
        rows.map(({ id }) => id),
    );
    const now = new Date();
    const updates: ServiceBulkUpdate[] = [];
    const positionSyncs: { serviceId: string; current: ServiceRow["positions"]; next: ResolvedServicePosition[] }[] = [];
    for (const row of rows) {
        if (!row.originalWeek || hasStarted(row) || published.has(row.id)) continue;
        const week = Temporal.PlainDate.from(row.originalWeek);
        const previous = occurrencePattern(before, week);
        const next = occurrencePattern(after, week);
        if (!previous || !next) continue;
        const fields = scalarServiceExceptionFields.filter(
            (field) => !row.exceptionFields.includes(field) && previous[field] !== next[field] && row[field] !== next[field],
        );
        const seriesPlanChanged = !sameSeriesPlan(previous.positions, next.positions);
        const nextPositions = row.exceptionFields.includes("ministries")
            ? resolvedSeriesToServicePositions(seriesRowsToResolved(row.positions), seriesOverridesMap(next.positions))
            : next.positions.map(seriesRowToServicePosition);
        const planChanged = seriesPlanChanged && !sameServicePlan(row.positions, nextPositions);
        if (!fields.length && !planChanged) continue;
        const { plan, times } = applyInheritedPattern(row, fields, next);
        const scalarChanged = scalarServiceExceptionFields.some((field) => plan[field] !== row[field]);
        if (!scalarChanged && !planChanged) continue;
        if (hasStarted(row) || hasStarted({ ...plan, ...times, timeZone: row.timeZone })) continue;
        const pausedAt = isSeriesOwnedOccurrence(row) && isDatePaused(after.pauses, plan.localDate) ? (row.pausedAt ?? now) : null;
        updates.push({
            id: row.id,
            expectedUpdatedAt: row.updatedAt,
            updatedAt: nextUpdatedAt(row.updatedAt),
            ...plan,
            ...times,
            pausedAt,
        });
        if (planChanged) {
            positionSyncs.push({ serviceId: row.id, current: row.positions, next: nextPositions });
        }
    }
    await requireDraftConfirmation(tx, context, positionSyncs, discardDraftIds);
    await bulkUpdateServices(tx, context, updates);
    await bulkSyncServicePositions(tx, positionSyncs, now);
    const visibleIds = updates.filter(({ pausedAt }) => pausedAt === null).map(({ id }) => id);
    const updatedRows = visibleIds.length
        ? await tx.service.findMany({
              where: { id: { in: visibleIds }, churchId: context.church.id, ...notDeleted, pausedAt: null },
              select: serviceSelect,
              orderBy: { originalWeek: "asc" },
          })
        : [];
    const saved = updatedRows.map(toService);
    await auditMany(
        saved.map(({ id, seriesId, originalWeek }) => ({
            action: "service.update",
            entity: "service",
            entityId: id,
            churchId: context.church.id,
            userId: context.actor.userId,
            metadata: { seriesId, originalWeek, effectiveDate },
        })),
        tx,
    );
    return saved;
}

type GeneratedOccurrence = {
    occurrence: Prisma.ServiceCreateManyInput;
    positions: ResolvedServicePosition[];
};

function occurrencesForSeries(
    series: SeriesRow,
    { from, through }: { from: Temporal.PlainDate; through: Temporal.PlainDate },
    { id: churchId, timeZone }: Pick<ChurchContext["church"], "id" | "timeZone">,
    now: number,
): GeneratedOccurrence[] {
    const fromDate = from.toString();
    const throughDate = through.toString();
    const occurrences: GeneratedOccurrence[] = [];
    for (let week = weekOf(from); Temporal.PlainDate.compare(week, through) <= 0; week = week.add({ weeks: 1 })) {
        const plan = occurrencePattern(series, week);
        if (!plan || plan.localDate < fromDate || plan.localDate > throughDate || isDatePaused(series.pauses, plan.localDate)) continue;
        const { positions: seriesPositions, ...scalarPlan } = plan;
        const dates = serviceDates(scalarPlan);
        const start = localHour(dates.start, scalarPlan.startTime, timeZone);
        const end = localHour(dates.end, scalarPlan.endTime, timeZone);
        const occurrence = {
            ...scalarPlan,
            churchId,
            timeZone,
            seriesId: series.id,
            originalWeek: week.toString(),
            timeRulesVersion: runtimeTimeRulesVersion,
            ...serviceTimes(start, end, timeZone),
        };
        if (serviceStart(occurrence).getTime() > now) {
            occurrences.push({ occurrence, positions: seriesPositions.map(seriesRowToServicePosition) });
        }
    }
    return occurrences;
}

/**
 * Materialises upcoming Service series occurrences across `[from, through]` (inclusive, clamped to `today` in the
 * Church's current time zone). Pass `auditUserId: null` for system-generated materialisation (such as Church Home loads)
 * so creation is never attributed to a viewer without management rights.
 */
export async function materializeServiceRange(
    churchId: string,
    range: { from: Temporal.PlainDate; through: Temporal.PlainDate },
    { auditUserId }: { auditUserId: string | null },
) {
    const throughDate = range.through.toString();
    let afterId = "";
    while (true) {
        // eslint-disable-next-line advenia/no-query-in-loop -- one page per transaction
        const { ids, created } = await db.$transaction(async (tx) => {
            await lockServicePlanning(tx, churchId);
            const timeZone = await planningTimeZone(tx, churchId);
            const today = Temporal.Now.plainDateISO(timeZone);
            if (Temporal.PlainDate.compare(range.through, today) < 0) return { ids: [], created: [] };
            const from = Temporal.PlainDate.compare(range.from, today) < 0 ? today : range.from;
            // Lock the same series rows as edits so a calendar read cannot materialise an obsolete pattern.
            const ids = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "serviceSeries"
                WHERE "churchId" = ${churchId} AND "deletedAt" IS NULL AND "effectiveStartDate" <= ${throughDate}
                    AND "id" > ${afterId}
                ORDER BY "id" LIMIT ${MAX_PAGE_SIZE} FOR NO KEY UPDATE`;
            if (!ids.length) return { ids, created: [] };
            const patterns = await tx.serviceSeries.findMany({
                where: { churchId, id: { in: ids.map(({ id }) => id) }, ...notDeleted },
                select: seriesSelect,
            });
            const now = Date.now();
            const generated = patterns.flatMap((pattern) =>
                occurrencesForSeries(pattern, { from, through: range.through }, { id: churchId, timeZone }, now),
            );
            if (!generated.length) return { ids, created: [] };
            const positionsByWeek = new Map(
                generated.map(({ occurrence, positions }) => [`${occurrence.seriesId}:${occurrence.originalWeek}`, positions]),
            );
            // The unique week stays occupied by moved, cancelled and logically deleted Services.
            const inserted = await tx.service.createManyAndReturn({
                data: generated.map(({ occurrence }) => occurrence),
                skipDuplicates: true,
                select: { id: true, seriesId: true, originalWeek: true },
            });
            if (!inserted.length) return { ids, created: [] };
            const positionRows = inserted.flatMap(({ id, seriesId, originalWeek }) =>
                (positionsByWeek.get(`${seriesId}:${originalWeek}`) ?? []).map((entry) => ({
                    ...entry,
                    serviceId: id,
                })),
            );
            if (positionRows.length) {
                await tx.servicePosition.createMany({ data: positionRows });
            }
            const created = await tx.service.findMany({
                where: { id: { in: inserted.map(({ id }) => id) }, churchId, ...notDeleted },
                select: serviceSelect,
            });
            await auditMany(
                created.map(({ id, seriesId, originalWeek }) => ({
                    action: "service.generate",
                    entity: "service",
                    entityId: id,
                    churchId,
                    userId: auditUserId,
                    metadata: { seriesId, originalWeek },
                })),
                tx,
            );
            return { ids, created };
        });
        await emitEvents(created.map((row) => ({ churchId, type: "service.created", data: toService(row) })));
        if (ids.length < MAX_PAGE_SIZE) return;
        afterId = ids.at(-1)!.id;
    }
}

async function materializeServiceMonth(context: ChurchContext, month: Temporal.PlainYearMonth) {
    await materializeServiceRange(
        context.church.id,
        { from: month.toPlainDate({ day: 1 }), through: month.toPlainDate({ day: month.daysInMonth }) },
        { auditUserId: context.actor.userId },
    );
}

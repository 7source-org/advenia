import { Temporal } from "@js-temporal/polyfill";
import { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { MAX_PAGE_SIZE, type PaginationQuery, toPrismaPage } from "@/lib/api/pagination";
import { audit, auditMany } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { db, notDeleted } from "@/lib/db";
import { emitEvent, emitEvents } from "@/lib/webhooks";
import { chosenLocalHour, localHour, requireServiceInterval, serviceDates, serviceStart } from "./local-time";
import {
    type CreateServiceInput,
    type CreateServiceSeriesInput,
    type ListServicesQuery,
    type PauseServiceSeriesInput,
    type ResolveServiceTimeInput,
    type ResumeServiceSeriesInput,
    type Service,
    type ServiceMonth,
    type ServiceSeries,
    type ServiceSeriesList,
    type UpdateServiceInput,
    type UpdateServiceSeriesInput,
    type ServiceExceptionField,
    serviceExceptionFields,
} from "./schemas";

const serviceSelect = {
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
    cancelledAt: true,
    pausedAt: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.ServiceSelect;

type ServiceRow = Prisma.ServiceGetPayload<{ select: typeof serviceSelect }>;

function pendingTime(instant: Date | null, offsets: string[]): Service["pendingTimes"]["start"] {
    if (instant) return null;
    return { reason: offsets.length ? "repeated" : "skipped", offsets };
}

function toService(record: ServiceRow): Service {
    const { startOffsets, endOffsets, cancelledAt, pausedAt: _pausedAt, ...row } = record;
    return {
        ...row,
        status: cancelledAt ? "cancelled" : "scheduled",
        hasStarted: hasStarted(record),
        timeStatus: row.startsAt && row.endsAt ? "resolved" : "pending",
        pendingTimes: { start: pendingTime(row.startsAt, startOffsets), end: pendingTime(row.endsAt, endOffsets) },
    };
}

const serviceWhere = (context: ChurchContext, id: string) => ({ id, churchId: context.church.id, ...notDeleted, pausedAt: null });

async function findService(context: ChurchContext, id: string): Promise<ServiceRow> {
    const row = await db.service.findFirst({ where: serviceWhere(context, id), select: serviceSelect });
    if (!row) throw ApiError.notFound("Service not found", "SERVICE_NOT_FOUND");
    return row;
}

export async function getService(context: ChurchContext, id: string): Promise<Service> {
    authorize(context, "church:services");
    return toService(await findService(context, id));
}

export async function createService(context: ChurchContext, input: CreateServiceInput): Promise<Service> {
    authorize(context, "church:manage-services");
    const { church, actor } = context;
    const dates = serviceDates(input);
    const start = localHour(dates.start, input.startTime, church.timeZone);
    const end = localHour(dates.end, input.endTime, church.timeZone);
    requireServiceInterval(start, end, church.timeZone);

    const created = await db.$transaction(async (tx) => {
        const row = await tx.service.create({
            data: {
                ...input,
                churchId: church.id,
                timeZone: church.timeZone,
                ...serviceTimes(start, end),
            },
            select: serviceSelect,
        });
        await audit({ action: "service.create", entity: "service", entityId: row.id, userId: actor.userId, churchId: church.id }, tx);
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

    const times = serviceTimes(start, end);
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

function serviceTimes(start: ReturnType<typeof localHour>, end: ReturnType<typeof localHour>) {
    return {
        startTime: start.time,
        endTime: end.time,
        startsAt: start.instant,
        endsAt: end.instant,
        startOffsets: start.offsets,
        endOffsets: end.offsets,
    };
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
    const saved = await db.$transaction(async (tx) => {
        requireFutureStart(current);
        const [row] = await tx.service.updateManyAndReturn({
            where: { ...serviceWhere(context, current.id), updatedAt: current.updatedAt },
            data: { ...changes, updatedAt: nextUpdatedAt(current.updatedAt) },
            select: serviceSelect,
        });
        if (!row) throw ApiError.preconditionFailed();
        await audit(
            { action: `service.${action}`, entity: "service", entityId: row.id, userId: actor.userId, churchId: church.id, metadata },
            tx,
        );
        return row;
    });
    const service = toService(saved);
    await emitEvent({ churchId: church.id, type: serviceChangeEvents[action], data: service });
    return service;
}

function updatedExceptions(current: ServiceRow, fields: ServiceExceptionField[]): ServiceExceptionField[] {
    if (!current.seriesId) return [];
    return serviceExceptionFields.filter((field) => current.exceptionFields.includes(field) || fields.includes(field));
}

function resolveChangedHours(current: ServiceRow, plan: Pick<ServiceRow, ServiceExceptionField>) {
    const { timeZone } = current;
    const previousDates = serviceDates(current);
    const dates = serviceDates(plan);
    const startChanged = plan.localDate !== current.localDate || plan.startTime !== current.startTime;
    const endChanged = !dates.end.equals(previousDates.end) || plan.endTime !== current.endTime;
    const start = startChanged
        ? localHour(dates.start, plan.startTime, timeZone)
        : { date: dates.start, time: current.startTime, instant: current.startsAt, offsets: current.startOffsets };
    const end = endChanged
        ? localHour(dates.end, plan.endTime, timeZone)
        : { date: dates.end, time: current.endTime, instant: current.endsAt, offsets: current.endOffsets };
    requireServiceInterval(start, end, timeZone);
    const times = serviceTimes(start, end);
    return { startChanged, endChanged, times };
}

export async function updateService(
    context: ChurchContext,
    id: string,
    input: UpdateServiceInput,
    expectedUpdatedAt?: Date,
): Promise<Service> {
    authorize(context, "church:manage-services");
    const current = await editableService(context, id, expectedUpdatedAt);
    const plan = {
        name: input.name ?? current.name,
        localDate: input.localDate ?? current.localDate,
        startTime: input.startTime ?? current.startTime,
        endTime: input.endTime ?? current.endTime,
        endsNextDay: input.endsNextDay ?? current.endsNextDay,
    };
    const { startChanged, endChanged, times } = resolveChangedHours(current, plan);
    requireFutureStart({ ...plan, ...times, timeZone: current.timeZone });
    const changedFields = serviceExceptionFields.filter((field) => current[field] !== plan[field]);
    return saveServiceChange(
        context,
        current,
        "update",
        {
            ...plan,
            ...times,
            exceptionFields: updatedExceptions(current, changedFields),
        },
        {
            fields: changedFields,
            rescheduled: startChanged || endChanged,
        },
    );
}

export async function changeServiceStatus(
    context: ChurchContext,
    id: string,
    action: "cancel" | "reopen",
    expectedUpdatedAt?: Date,
): Promise<Service> {
    authorize(context, "church:manage-services");
    const current = await editableService(context, id, expectedUpdatedAt);
    const cancelled = action === "cancel";
    if (cancelled === Boolean(current.cancelledAt)) return toService(current);
    return saveServiceChange(context, current, action, { cancelledAt: cancelled ? new Date() : null });
}

export async function deleteService(context: ChurchContext, id: string, expectedUpdatedAt?: Date): Promise<void> {
    authorize(context, "church:manage-services");
    const current = await editableService(context, id, expectedUpdatedAt);
    await saveServiceChange(context, current, "delete", { deletedAt: new Date() });
}

export async function listServices(context: ChurchContext, query: ListServicesQuery): Promise<ServiceMonth> {
    authorize(context, "church:services");
    const today = churchToday(context);
    const month = query.month ?? today.toPlainYearMonth().toString();
    await materializeServiceMonth(context, Temporal.PlainYearMonth.from(month), today);
    const where = { churchId: context.church.id, ...notDeleted, pausedAt: null, localDate: { gte: `${month}-01`, lte: `${month}-31` } };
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
    revisions: { where: notDeleted, orderBy: { effectiveDate: "asc" }, select: { id: true, effectiveDate: true, ...patternFields } },
    pauses: { where: notDeleted, orderBy: { startDate: "asc" }, select: { id: true, startDate: true, endDate: true } },
} satisfies Prisma.ServiceSeriesSelect;

type SeriesRow = Prisma.ServiceSeriesGetPayload<{ select: typeof seriesSelect }>;
type SeriesPause = SeriesRow["pauses"][number];
type WeeklyPattern = Pick<SeriesRow, keyof typeof patternFields>;
type Tx = Prisma.TransactionClient;

const churchToday = (context: ChurchContext) => Temporal.Now.plainDateISO(context.church.timeZone);
const seriesWhere = (context: ChurchContext, id: string) => ({ id, churchId: context.church.id, ...notDeleted });

function basePattern({ name, weekday, startTime, endTime, endsNextDay }: WeeklyPattern): WeeklyPattern {
    return { name, weekday, startTime, endTime, endsNextDay };
}

function samePattern(a: WeeklyPattern, b: WeeklyPattern) {
    return (
        a.name === b.name &&
        a.weekday === b.weekday &&
        a.startTime === b.startTime &&
        a.endTime === b.endTime &&
        a.endsNextDay === b.endsNextDay
    );
}

function activePause(pauses: SeriesPause[], today: string): SeriesPause | null {
    return pauses.find((pause) => pause.endDate === null || pause.endDate > today) ?? null;
}

function isDatePaused(pauses: SeriesPause[], localDate: string): boolean {
    return pauses.some(({ startDate, endDate }) => localDate >= startDate && (endDate === null || localDate < endDate));
}

// When Schedules exist, a Service with any published Schedule also stays visible for individual handling during a pause.
function isSeriesOwnedOccurrence(row: ServiceRow): boolean {
    return row.exceptionFields.length === 0 && row.cancelledAt === null;
}

function toServiceSeries(row: SeriesRow, today: string): ServiceSeries {
    const { id, effectiveStartDate, createdAt, updatedAt, revisions, pauses } = row;
    const last = revisions.at(-1);
    const pause = activePause(pauses, today);
    return {
        id,
        effectiveStartDate,
        patternEffectiveDate: last?.effectiveDate ?? effectiveStartDate,
        pausedFrom: pause?.startDate ?? null,
        resumesOn: pause?.endDate ?? null,
        createdAt,
        updatedAt,
        ...basePattern(last ?? row),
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
    requirePatternInterval(input);
    const { church, actor } = context;
    const today = churchToday(context).toString();
    const effectiveStartDate = input.effectiveStartDate ?? today;
    const row = await db.$transaction(async (tx) => {
        const created = await tx.serviceSeries.create({
            data: { ...input, churchId: church.id, effectiveStartDate },
            select: seriesSelect,
        });
        await audit(
            { action: "service-series.create", entity: "service-series", entityId: created.id, userId: actor.userId, churchId: church.id },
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

const weekOf = (date: Temporal.PlainDate) => date.subtract({ days: date.dayOfWeek - 1 });
const dayOf = (week: Temporal.PlainDate, weekday: number) => week.add({ days: weekday - 1 }).toString();

function occurrencePattern(series: SeriesRow, week: Temporal.PlainDate) {
    let pattern: WeeklyPattern = series;
    let localDate = dayOf(week, pattern.weekday);
    let active = localDate >= series.effectiveStartDate;
    for (const revision of series.revisions) {
        if (active && localDate < revision.effectiveDate) break;
        const revisedDate = dayOf(week, revision.weekday);
        // Both weekdays must be in effect before moving the occurrence in this week.
        if (revisedDate < revision.effectiveDate) continue;
        pattern = revision;
        localDate = revisedDate;
        active = localDate >= series.effectiveStartDate;
    }
    if (!active) return null;
    const { name, startTime, endTime, endsNextDay } = pattern;
    return { name, localDate, startTime, endTime, endsNextDay };
}

async function loadLockedSeries(tx: Tx, context: ChurchContext, id: string, expectedUpdatedAt?: Date): Promise<SeriesRow> {
    await tx.$queryRaw`SELECT "id" FROM "serviceSeries"
        WHERE "churchId" = ${context.church.id} AND "id" = ${id} AND "deletedAt" IS NULL FOR UPDATE`;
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
            "pausedAt" = v."pausedAt",
            "updatedAt" = v."updatedAt"
        FROM (VALUES ${values}) AS v(
            "id", "expectedUpdatedAt", "updatedAt", "name", "localDate",
            "startTime", "endTime", "endsNextDay", "startsAt", "endsAt",
            "startOffsets", "endOffsets", "pausedAt"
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
    { effectiveDate, ...changes }: UpdateServiceSeriesInput,
    expectedUpdatedAt?: Date,
): Promise<ServiceSeries> {
    authorize(context, "church:manage-services");
    const { church, actor } = context;
    const today = churchToday(context).toString();
    const { series, occurrences } = await db.$transaction(async (tx) => {
        const current = await loadLockedSeries(tx, context, id, expectedUpdatedAt);
        if (effectiveDate < today || effectiveDate < current.effectiveStartDate) {
            throw ApiError.badRequest(
                "Choose an effective date from today and on or after the series starts",
                "INVALID_SERIES_EFFECTIVE_DATE",
            );
        }
        const effectivePattern = current.revisions.findLast((revision) => revision.effectiveDate <= effectiveDate) ?? current;
        const pattern = basePattern({ ...effectivePattern, ...changes });
        requirePatternInterval(pattern);
        const later = current.revisions
            .filter((revision) => revision.effectiveDate > effectiveDate)
            .map((revision) => {
                const merged = basePattern({ ...revision, ...changes });
                requirePatternInterval(merged);
                return { id: revision.id, pattern: merged };
            });

        const prior = current.revisions.findLast((revision) => revision.effectiveDate < effectiveDate) ?? current;
        const existing = current.revisions.find((revision) => revision.effectiveDate === effectiveDate);
        const now = new Date();
        if (samePattern(prior, pattern)) {
            if (existing) await tx.serviceSeriesRevision.update({ where: { id: existing.id, ...notDeleted }, data: { deletedAt: now } });
        } else if (existing) {
            await tx.serviceSeriesRevision.update({ where: { id: existing.id, ...notDeleted }, data: pattern });
        } else {
            await tx.serviceSeriesRevision.create({ data: { seriesId: id, effectiveDate, ...pattern } });
        }

        const redundantLaterIds: string[] = [];
        const updatedLaterIds: string[] = [];
        let previousPattern = pattern;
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
        }
        if (updatedLaterIds.length) {
            await tx.serviceSeriesRevision.updateMany({
                where: { id: { in: updatedLaterIds }, ...notDeleted },
                data: changes,
            });
        }
        const updated = await touchSeries(tx, context, current);
        const occurrences = await reviseOccurrences(tx, context, effectiveDate, current, updated);
        await audit(
            {
                action: "service-series.update",
                entity: "service-series",
                entityId: id,
                userId: actor.userId,
                churchId: church.id,
                metadata: { effectiveDate, fields: Object.keys(changes) },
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
    const now = new Date();
    const toHide: { id: string; updatedAt: Date }[] = [];
    const toRestore: ServiceBulkUpdate[] = [];
    for (const row of rows) {
        if (!row.originalWeek || hasStarted(row) || !isSeriesOwnedOccurrence(row)) continue;
        const shouldPause = isDatePaused(series.pauses, row.localDate);
        if (shouldPause && row.pausedAt === null) {
            toHide.push({ id: row.id, updatedAt: row.updatedAt });
        } else if (!shouldPause && row.pausedAt !== null) {
            const next = occurrencePattern(series, Temporal.PlainDate.from(row.originalWeek));
            if (!next || isDatePaused(series.pauses, next.localDate)) continue;
            const { times } = resolveChangedHours(row, next);
            if (hasStarted({ ...next, ...times, timeZone: row.timeZone })) continue;
            toRestore.push({
                id: row.id,
                expectedUpdatedAt: row.updatedAt,
                updatedAt: nextUpdatedAt(row.updatedAt),
                ...next,
                ...times,
                pausedAt: null,
            });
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
    return { hiddenCount: toHide.length, restoredCount: toRestore.length };
}

function applyInheritedPattern(row: ServiceRow, fields: ServiceExceptionField[], next: Pick<ServiceRow, ServiceExceptionField>) {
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

async function reviseOccurrences(tx: Tx, context: ChurchContext, effectiveDate: string, before: SeriesRow, after: SeriesRow) {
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
    const now = new Date();
    const updates: ServiceBulkUpdate[] = [];
    for (const row of rows) {
        if (!row.originalWeek || hasStarted(row)) continue;
        const week = Temporal.PlainDate.from(row.originalWeek);
        const previous = occurrencePattern(before, week);
        const next = occurrencePattern(after, week);
        if (!previous || !next) continue;
        const fields = serviceExceptionFields.filter(
            (field) => !row.exceptionFields.includes(field) && previous[field] !== next[field] && row[field] !== next[field],
        );
        if (!fields.length) continue;
        const { plan, times } = applyInheritedPattern(row, fields, next);
        if (!serviceExceptionFields.some((field) => plan[field] !== row[field])) continue;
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
    }
    await bulkUpdateServices(tx, context, updates);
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

function occurrencesForSeries(
    series: SeriesRow,
    { from, through }: { from: Temporal.PlainDate; through: Temporal.PlainDate },
    { id: churchId, timeZone }: ChurchContext["church"],
    now: number,
): Prisma.ServiceCreateManyInput[] {
    const fromDate = from.toString();
    const throughDate = through.toString();
    const occurrences: Prisma.ServiceCreateManyInput[] = [];
    for (let week = weekOf(from); Temporal.PlainDate.compare(week, through) <= 0; week = week.add({ weeks: 1 })) {
        const plan = occurrencePattern(series, week);
        if (!plan || plan.localDate < fromDate || plan.localDate > throughDate || isDatePaused(series.pauses, plan.localDate)) continue;
        const dates = serviceDates(plan);
        const start = localHour(dates.start, plan.startTime, timeZone);
        const end = localHour(dates.end, plan.endTime, timeZone);
        const occurrence = {
            ...plan,
            churchId,
            timeZone,
            seriesId: series.id,
            originalWeek: week.toString(),
            ...serviceTimes(start, end),
        };
        if (serviceStart(occurrence).getTime() > now) occurrences.push(occurrence);
    }
    return occurrences;
}

async function materializeServiceMonth(context: ChurchContext, month: Temporal.PlainYearMonth, today: Temporal.PlainDate) {
    const { church, actor } = context;
    const monthStart = month.toPlainDate({ day: 1 });
    const through = month.toPlainDate({ day: month.daysInMonth });
    if (Temporal.PlainDate.compare(through, today) < 0) return;

    const from = Temporal.PlainDate.compare(monthStart, today) < 0 ? today : monthStart;
    const throughDate = through.toString();
    let afterId = "";
    while (true) {
        const { ids, created } = await db.$transaction(async (tx) => {
            // Lock the same series rows as edits so a calendar read cannot materialise an obsolete pattern.
            const ids = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "serviceSeries"
                WHERE "churchId" = ${church.id} AND "deletedAt" IS NULL AND "effectiveStartDate" <= ${throughDate}
                    AND "id" > ${afterId}
                ORDER BY "id" LIMIT ${MAX_PAGE_SIZE} FOR UPDATE`;
            if (!ids.length) return { ids, created: [] };
            const patterns = await tx.serviceSeries.findMany({
                where: { churchId: church.id, id: { in: ids.map(({ id }) => id) }, ...notDeleted },
                select: seriesSelect,
            });
            const now = Date.now();
            const occurrences = patterns.flatMap((pattern) => occurrencesForSeries(pattern, { from, through }, church, now));
            if (!occurrences.length) return { ids, created: [] };
            // The unique week stays occupied by moved, cancelled and logically deleted Services.
            const created = await tx.service.createManyAndReturn({ data: occurrences, skipDuplicates: true, select: serviceSelect });
            await auditMany(
                created.map(({ id, seriesId, originalWeek }) => ({
                    action: "service.generate",
                    entity: "service",
                    entityId: id,
                    churchId: church.id,
                    userId: actor.userId,
                    metadata: { seriesId, originalWeek },
                })),
                tx,
            );
            return { ids, created };
        });
        await emitEvents(created.map((row) => ({ churchId: church.id, type: "service.created", data: toService(row) })));
        if (ids.length < MAX_PAGE_SIZE) return;
        afterId = ids.at(-1)!.id;
    }
}

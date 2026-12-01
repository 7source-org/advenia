import { Temporal } from "@js-temporal/polyfill";
import type { Prisma } from "@prisma/client";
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
    type ResolveServiceTimeInput,
    type Service,
    type ServiceMonth,
    type ServiceSeries,
    type ServiceSeriesList,
    type UpdateServiceInput,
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
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.ServiceSelect;

type ServiceRow = Prisma.ServiceGetPayload<{ select: typeof serviceSelect }>;

function pendingTime(instant: Date | null, offsets: string[]): Service["pendingTimes"]["start"] {
    if (instant) return null;
    return { reason: offsets.length ? "repeated" : "skipped", offsets };
}

function toService(record: ServiceRow): Service {
    const { startOffsets, endOffsets, cancelledAt, ...row } = record;
    return {
        ...row,
        status: cancelledAt ? "cancelled" : "scheduled",
        hasStarted: hasStarted(record),
        timeStatus: row.startsAt && row.endsAt ? "resolved" : "pending",
        pendingTimes: { start: pendingTime(row.startsAt, startOffsets), end: pendingTime(row.endsAt, endOffsets) },
    };
}

const serviceWhere = (context: ChurchContext, id: string) => ({ id, churchId: context.church.id, ...notDeleted });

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

export async function updateService(
    context: ChurchContext,
    id: string,
    input: UpdateServiceInput,
    expectedUpdatedAt?: Date,
): Promise<Service> {
    authorize(context, "church:manage-services");
    const current = await editableService(context, id, expectedUpdatedAt);
    const { timeZone } = current;
    const plan = {
        name: input.name ?? current.name,
        localDate: input.localDate ?? current.localDate,
        startTime: input.startTime ?? current.startTime,
        endTime: input.endTime ?? current.endTime,
        endsNextDay: input.endsNextDay ?? current.endsNextDay,
    };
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
    requireFutureStart({ ...plan, ...times, timeZone });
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
    const where = { churchId: context.church.id, ...notDeleted, localDate: { gte: `${month}-01`, lte: `${month}-31` } };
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

const weeklyPatternSelect = {
    id: true,
    name: true,
    weekday: true,
    effectiveStartDate: true,
    startTime: true,
    endTime: true,
    endsNextDay: true,
} satisfies Prisma.ServiceSeriesSelect;

type WeeklyPattern = Prisma.ServiceSeriesGetPayload<{ select: typeof weeklyPatternSelect }>;
const seriesSelect = { ...weeklyPatternSelect, createdAt: true, updatedAt: true } satisfies Prisma.ServiceSeriesSelect;

const churchToday = (context: ChurchContext) => Temporal.Now.plainDateISO(context.church.timeZone);

export async function createServiceSeries(context: ChurchContext, input: CreateServiceSeriesInput): Promise<ServiceSeries> {
    authorize(context, "church:manage-services");
    if (!input.endsNextDay && input.endTime <= input.startTime) {
        throw ApiError.badRequest("The Service must end after it starts", "INVALID_SERVICE_INTERVAL");
    }
    const { church, actor } = context;
    const effectiveStartDate = input.effectiveStartDate ?? churchToday(context).toString();
    const series = await db.$transaction(async (tx) => {
        const row = await tx.serviceSeries.create({
            data: { ...input, churchId: church.id, effectiveStartDate },
            select: seriesSelect,
        });
        await audit(
            { action: "service-series.create", entity: "service-series", entityId: row.id, userId: actor.userId, churchId: church.id },
            tx,
        );
        return row;
    });
    await emitEvent({ churchId: church.id, type: "service-series.created", data: series });
    return series;
}

export async function listServiceSeries(context: ChurchContext, query: PaginationQuery): Promise<ServiceSeriesList> {
    authorize(context, "church:services");
    const where = { churchId: context.church.id, ...notDeleted };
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
        data,
        pagination: { page: query.page, pageSize: query.pageSize, total },
        today: churchToday(context).toString(),
        suggestions: [
            { key: "sabbath", weekday: 6 },
            { key: "wednesday", weekday: 3 },
            { key: "sunday", weekday: 7 },
        ],
    };
}

function occurrencesForSeries(
    pattern: WeeklyPattern,
    { from, through }: { from: Temporal.PlainDate; through: Temporal.PlainDate },
    church: ChurchContext["church"],
    now: number,
): Prisma.ServiceCreateManyInput[] {
    const { id: seriesId, name, effectiveStartDate, weekday, startTime, endTime, endsNextDay } = pattern;
    const { id: churchId, timeZone } = church;
    const first = Temporal.PlainDate.compare(effectiveStartDate, from) > 0 ? Temporal.PlainDate.from(effectiveStartDate) : from;
    const firstOccurrence = first.add({ days: (weekday - first.dayOfWeek + 7) % 7 });
    const occurrences: Prisma.ServiceCreateManyInput[] = [];
    for (let date = firstOccurrence; Temporal.PlainDate.compare(date, through) <= 0; date = date.add({ weeks: 1 })) {
        const start = localHour(date, startTime, timeZone);
        const end = localHour(endsNextDay ? date.add({ days: 1 }) : date, endTime, timeZone);
        const occurrence = {
            churchId,
            timeZone,
            seriesId,
            name,
            endsNextDay,
            localDate: date.toString(),
            originalWeek: date.subtract({ days: date.dayOfWeek - 1 }).toString(),
            ...serviceTimes(start, end),
        };
        if (serviceStart(occurrence).getTime() > now) occurrences.push(occurrence);
    }
    return occurrences;
}

async function materializeServiceMonth({ church, actor }: ChurchContext, month: Temporal.PlainYearMonth, today: Temporal.PlainDate) {
    const monthStart = month.toPlainDate({ day: 1 });
    const through = month.toPlainDate({ day: month.daysInMonth });
    if (Temporal.PlainDate.compare(through, today) < 0) return;

    const from = Temporal.PlainDate.compare(monthStart, today) < 0 ? today : monthStart;
    const now = Date.now();
    let afterId: string | undefined;
    while (true) {
        const patterns = await db.serviceSeries.findMany({
            where: {
                churchId: church.id,
                ...notDeleted,
                effectiveStartDate: { lte: through.toString() },
                id: afterId && { gt: afterId },
            },
            select: weeklyPatternSelect,
            orderBy: { id: "asc" },
            take: MAX_PAGE_SIZE,
        });
        const occurrences = patterns.flatMap((pattern) => occurrencesForSeries(pattern, { from, through }, church, now));
        if (occurrences.length) {
            const created = await db.$transaction(async (tx) => {
                // The unique week stays occupied by moved, cancelled and logically deleted Services.
                const rows = await tx.service.createManyAndReturn({ data: occurrences, skipDuplicates: true, select: serviceSelect });
                await auditMany(
                    rows.map(({ id, seriesId, originalWeek }) => ({
                        action: "service.generate",
                        entity: "service",
                        entityId: id,
                        churchId: church.id,
                        userId: actor.userId,
                        metadata: { seriesId, originalWeek },
                    })),
                    tx,
                );
                return rows;
            });
            await emitEvents(created.map((row) => ({ churchId: church.id, type: "service.created", data: toService(row) })));
        }
        if (patterns.length < MAX_PAGE_SIZE) return;
        afterId = patterns.at(-1)?.id;
    }
}

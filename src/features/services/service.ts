import { Temporal } from "@js-temporal/polyfill";
import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { db, notDeleted } from "@/lib/db";
import { emitEvent } from "@/lib/webhooks";
import { chosenLocalHour, localHour, requireServiceInterval, serviceDates } from "./local-time";
import type { CreateServiceInput, ListServicesQuery, ResolveServiceTimeInput, Service, ServiceMonth } from "./schemas";

const serviceSelect = {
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
    endOffsets: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.ServiceSelect;

type ServiceRow = Prisma.ServiceGetPayload<{ select: typeof serviceSelect }>;

function pendingTime(instant: Date | null, offsets: string[]): Service["pendingTimes"]["start"] {
    if (instant) return null;
    return { reason: offsets.length ? "repeated" : "skipped", offsets };
}

function toService({ startOffsets, endOffsets, ...row }: ServiceRow): Service {
    return {
        ...row,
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
                startsAt: start.instant,
                endsAt: end.instant,
                startOffsets: start.offsets,
                endOffsets: end.offsets,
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
    const { church, actor } = context;
    const current = await findService(context, id);
    if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== current.updatedAt.getTime()) throw ApiError.preconditionFailed();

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

    const resolved = await db.$transaction(async (tx) => {
        const [row] = await tx.service.updateManyAndReturn({
            where: { ...serviceWhere(context, id), updatedAt: current.updatedAt },
            data: {
                startTime: start.time,
                endTime: end.time,
                startsAt: start.instant,
                endsAt: end.instant,
                startOffsets: start.offsets,
                endOffsets: end.offsets,
                updatedAt: nextUpdatedAt(current.updatedAt),
            },
            select: serviceSelect,
        });
        if (!row) throw ApiError.preconditionFailed();
        await audit(
            {
                action: "service.resolve-time",
                entity: "service",
                entityId: row.id,
                userId: actor.userId,
                churchId: church.id,
                metadata: { start: Boolean(choices.start), end: Boolean(choices.end) },
            },
            tx,
        );
        return row;
    });
    const service = toService(resolved);
    await emitEvent({ churchId: church.id, type: "service.time_resolved", data: service });
    return service;
}

export async function listServices(context: ChurchContext, query: ListServicesQuery): Promise<ServiceMonth> {
    authorize(context, "church:services");
    const month = query.month ?? Temporal.Now.plainDateISO(context.church.timeZone).toPlainYearMonth().toString();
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

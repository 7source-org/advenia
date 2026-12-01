import { Temporal } from "@js-temporal/polyfill";
import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { ApiError } from "@/lib/api/errors";
import { toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { db, notDeleted } from "@/lib/db";
import { emitEvent } from "@/lib/webhooks";
import type { CreateServiceInput, ListServicesQuery, Service, ServiceMonth } from "./schemas";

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
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.ServiceSelect;

function resolveTime(date: Temporal.PlainDate, time: string, zone: string): Date {
    try {
        return new Date(date.toPlainDateTime(time).toZonedDateTime(zone, { disambiguation: "reject" }).epochMilliseconds);
    } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        throw ApiError.badRequest("This local hour is skipped or repeated in the Church's time zone", "SERVICE_TIME_NOT_UNIQUE");
    }
}

export async function createService(context: ChurchContext, input: CreateServiceInput): Promise<Service> {
    authorize(context, "church:manage-services");
    const { church, actor } = context;
    const startDate = Temporal.PlainDate.from(input.localDate);
    const endDate = input.endsNextDay ? startDate.add({ days: 1 }) : startDate;
    const startsAt = resolveTime(startDate, input.startTime, church.timeZone);
    const endsAt = resolveTime(endDate, input.endTime, church.timeZone);
    if (startsAt >= endsAt) throw ApiError.badRequest("The Service must end after it starts", "INVALID_SERVICE_INTERVAL");

    const service = await db.$transaction(async (tx) => {
        const row = await tx.service.create({
            data: { ...input, churchId: church.id, timeZone: church.timeZone, startsAt, endsAt },
            select: serviceSelect,
        });
        await audit({ action: "service.create", entity: "service", entityId: row.id, userId: actor.userId, churchId: church.id }, tx);
        return row;
    });
    await emitEvent({ churchId: church.id, type: "service.created", data: service });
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
            db.service.groupBy({ by: ["localDate"], where, _count: { _all: true }, orderBy: { localDate: "asc" } }),
        ],
        { isolationLevel: "RepeatableRead" },
    );
    const days = grouped.map(({ localDate, _count }) => ({ localDate, count: _count._all }));
    return {
        month,
        days,
        data,
        pagination: { page: query.page, pageSize: query.pageSize, total: days.reduce((total, day) => total + day.count, 0) },
    };
}

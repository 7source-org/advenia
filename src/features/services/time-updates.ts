import { versions } from "node:process";
import { Prisma } from "@prisma/client";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { notDeleted } from "@/lib/db";
import { type ServiceInstants, instantAtOffset, localHour, serviceDates, serviceInstants, serviceStart } from "./local-time";

export const serviceHoursSelect = {
    id: true,
    localDate: true,
    startTime: true,
    endTime: true,
    endsNextDay: true,
    timeZone: true,
    startsAt: true,
    endsAt: true,
    startOffsets: true,
    endOffsets: true,
    updatedAt: true,
    timeRulesVersion: true,
    startOffsetChosen: true,
    endOffsetChosen: true,
    startReviewUntil: true,
    endTimeOutOfOrder: true,
} satisfies Prisma.ServiceSelect;

export type StoredServiceHours = Prisma.ServiceGetPayload<{ select: typeof serviceHoursSelect }>;

export function futureServiceHours(now: Date): Prisma.ServiceWhereInput {
    // A pending start has no UTC instant. No stored IANA zone can put a local date more than two days behind UTC.
    const earliestDate = new Date(now.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
    return {
        ...notDeleted,
        OR: [{ startsAt: { gt: now } }, { startsAt: null, localDate: { gte: earliestDate } }],
    };
}

export function hasFutureServiceStart(service: StoredServiceHours, now: Date) {
    return serviceStart(service).getTime() > now.getTime();
}

export type ServiceTimeUpdate = ServiceInstants &
    Pick<StoredServiceHours, "id" | "timeZone" | "updatedAt" | "timeRulesVersion" | "startOffsetChosen" | "endOffsetChosen"> & {
        changed: boolean;
    };

/** The caller holds the Church's planning lock. The version check also guards against any writer that bypasses it. */
export async function updateServiceInstants(tx: Prisma.TransactionClient, churchId: string, changes: ServiceTimeUpdate[]) {
    if (!changes.length) return;
    const values = Prisma.join(
        changes.map(
            (change) => Prisma.sql`(
                ${change.id}::text, ${change.updatedAt}::timestamp(3), ${change.changed ? nextUpdatedAt(change.updatedAt) : change.updatedAt}::timestamp(3),
                ${change.timeZone}::text, ${change.startsAt}::timestamp(3), ${change.endsAt}::timestamp(3),
                ${change.startOffsets}::text[], ${change.endOffsets}::text[],
                ${change.timeRulesVersion}::text, ${change.startOffsetChosen}::boolean, ${change.endOffsetChosen}::boolean,
                ${change.startReviewUntil}::timestamp(3), ${change.endTimeOutOfOrder}::boolean
            )`,
        ),
    );
    const count = await tx.$executeRaw`
        UPDATE "service" AS s
        SET "timeZone" = v."timeZone", "startsAt" = v."startsAt", "endsAt" = v."endsAt",
            "startOffsets" = v."startOffsets", "endOffsets" = v."endOffsets", "updatedAt" = v."updatedAt",
            "timeRulesVersion" = v."timeRulesVersion", "startOffsetChosen" = v."startOffsetChosen", "endOffsetChosen" = v."endOffsetChosen",
            "startReviewUntil" = v."startReviewUntil", "endTimeOutOfOrder" = v."endTimeOutOfOrder", "timeRulesWrittenAt" = v."updatedAt"
        FROM (VALUES ${values}) AS v(
            "id", "previousVersion", "updatedAt", "timeZone", "startsAt", "endsAt", "startOffsets", "endOffsets",
            "timeRulesVersion", "startOffsetChosen", "endOffsetChosen", "startReviewUntil", "endTimeOutOfOrder"
        )
        WHERE s."churchId" = ${churchId}
          AND s."deletedAt" IS NULL
          AND s."id" = v."id"
          AND s."updatedAt" = v."previousVersion"
    `;
    if (count !== changes.length) throw ApiError.preconditionFailed();
}

export type ServiceTimeZoneRules = Readonly<{ version: string; resolve: typeof localHour }>;

export const runtimeTimeRulesVersion = versions.tz ?? null;

function currentEndpoint(next: ReturnType<typeof localHour>, previousInstant: Date | null, wasConfirmed: boolean) {
    if (!wasConfirmed || !previousInstant) return { ...next, offsetChosen: false };
    const stillOffered = next.offsets.some((offset) => instantAtOffset(next, offset).getTime() === previousInstant.getTime());
    return stillOffered ? { ...next, instant: previousInstant, offsets: [], offsetChosen: true } : { ...next, offsetChosen: false };
}

export function recalculatedTimes(row: StoredServiceHours, rules: ServiceTimeZoneRules): ServiceTimeUpdate {
    const { start: startDate, end: endDate } = serviceDates(row);
    const start = currentEndpoint(rules.resolve(startDate, row.startTime, row.timeZone), row.startsAt, row.startOffsetChosen);
    const end = currentEndpoint(rules.resolve(endDate, row.endTime, row.timeZone), row.endsAt, row.endOffsetChosen);
    const instants = serviceInstants(start, end, row.timeZone);
    const changed =
        instants.startsAt?.getTime() !== row.startsAt?.getTime() ||
        instants.endsAt?.getTime() !== row.endsAt?.getTime() ||
        instants.startOffsets.join(",") !== row.startOffsets.join(",") ||
        instants.endOffsets.join(",") !== row.endOffsets.join(",") ||
        instants.startReviewUntil?.getTime() !== row.startReviewUntil?.getTime() ||
        instants.endTimeOutOfOrder !== row.endTimeOutOfOrder;
    return {
        id: row.id,
        updatedAt: row.updatedAt,
        timeZone: row.timeZone,
        timeRulesVersion: rules.version,
        startOffsetChosen: start.offsetChosen,
        endOffsetChosen: end.offsetChosen && !instants.endTimeOutOfOrder,
        changed,
        ...instants,
    };
}

import { Prisma } from "@prisma/client";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { notDeleted } from "@/lib/db";
import { type ServiceInstants, serviceStart } from "./local-time";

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

export type ServiceTimeUpdate = ServiceInstants & Pick<StoredServiceHours, "id" | "timeZone" | "updatedAt">;

/** The caller holds the Church's planning lock. The version check also guards against any writer that bypasses it. */
export async function updateServiceInstants(tx: Prisma.TransactionClient, churchId: string, changes: ServiceTimeUpdate[]) {
    if (!changes.length) return;
    const values = Prisma.join(
        changes.map(
            (change) => Prisma.sql`(
                ${change.id}::text, ${change.updatedAt}::timestamp(3), ${nextUpdatedAt(change.updatedAt)}::timestamp(3),
                ${change.timeZone}::text, ${change.startsAt}::timestamp(3), ${change.endsAt}::timestamp(3),
                ${change.startOffsets}::text[], ${change.endOffsets}::text[]
            )`,
        ),
    );
    const count = await tx.$executeRaw`
        UPDATE "service" AS s
        SET "timeZone" = v."timeZone", "startsAt" = v."startsAt", "endsAt" = v."endsAt",
            "startOffsets" = v."startOffsets", "endOffsets" = v."endOffsets", "updatedAt" = v."updatedAt"
        FROM (VALUES ${values}) AS v("id", "previousVersion", "updatedAt", "timeZone", "startsAt", "endsAt", "startOffsets", "endOffsets")
        WHERE s."churchId" = ${churchId}
          AND s."deletedAt" IS NULL
          AND s."id" = v."id"
          AND s."updatedAt" = v."previousVersion"
    `;
    if (count !== changes.length) throw ApiError.preconditionFailed();
}

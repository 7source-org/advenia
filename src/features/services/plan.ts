import { Temporal } from "@js-temporal/polyfill";
import { Prisma, type ServiceCoverageSource } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { discardSchedules } from "@/features/schedules/drafts";
import {
    MINISTRY_COLORS,
    MINISTRY_ICONS,
    type MinistryBlockingSeries,
    type MinistryDeletionBlockedDetails,
} from "@/features/ministries/schemas";
import { ApiError } from "@/lib/api/errors";
import { MAX_PAGE_SIZE } from "@/lib/api/pagination";
import { notDeleted } from "@/lib/db";
import { localHour, serviceStart } from "./local-time";
import type { SelectableServiceMinistry, ServicePlanInput, ServicePlanMinistry, ServiceSeriesPlanMinistry } from "./schemas";
import { isDatePaused, occurrencePattern, weekOf } from "./series-pattern";

export async function lockServicePlanning(tx: Prisma.TransactionClient, churchId: string): Promise<void> {
    // Calendar generation, plan edits and changes to their Ministry or Position inputs use the same lock.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"services:" + churchId}, 0))::text`;
}

/** The order Services are read in: by local date, then start time. */
export const serviceOrder = [{ localDate: "asc" }, { startTime: "asc" }, { id: "asc" }] satisfies Prisma.ServiceOrderByWithRelationInput[];

export const BASE_REVISION_KEY = "base";
export const IMPLICIT_POSITION_KEY = "implicit";

export const IMPLICIT_POSITION_PREFIX = "implicit:";

export const implicitPositionId = (ministryId: string) => `${IMPLICIT_POSITION_PREFIX}${ministryId}`;
export const positionKeyOf = (positionId: string | null) => positionId ?? IMPLICIT_POSITION_KEY;
export const revisionKeyOf = (revisionId: string | null) => revisionId ?? BASE_REVISION_KEY;

const ministryRefSelect = {
    id: true,
    name: true,
    nameKey: true,
    icon: true,
    color: true,
} satisfies Prisma.MinistrySelect;

const positionRefSelect = {
    id: true,
    name: true,
    nameKey: true,
    defaultCoverage: true,
    archivedAt: true,
} satisfies Prisma.PositionSelect;

export const servicePositionSelect = {
    id: true,
    ministryId: true,
    positionId: true,
    positionKey: true,
    coverage: true,
    coverageOverride: true,
    coverageSource: true,
    needsReview: true,
    ministry: { select: ministryRefSelect },
    position: { select: positionRefSelect },
} satisfies Prisma.ServicePositionSelect;

export const seriesPositionSelect = {
    id: true,
    revisionId: true,
    revisionKey: true,
    ministryId: true,
    positionId: true,
    positionKey: true,
    coverageOverride: true,
    needsReview: true,
    ministry: { select: ministryRefSelect },
    position: { select: positionRefSelect },
} satisfies Prisma.ServiceSeriesPositionSelect;

export type ServicePositionRow = Prisma.ServicePositionGetPayload<{ select: typeof servicePositionSelect }>;
export type SeriesPositionRow = Prisma.ServiceSeriesPositionGetPayload<{ select: typeof seriesPositionSelect }>;

export type ResolvedSeriesPosition = {
    ministryId: string;
    positionId: string | null;
    positionKey: string;
    defaultCoverage: number;
    coverageOverride: number | null;
    needsReview: boolean;
};

export type ResolvedServicePosition = {
    ministryId: string;
    positionId: string | null;
    positionKey: string;
    coverage: number;
    coverageOverride: number | null;
    coverageSource: ServiceCoverageSource;
    needsReview: boolean;
};

type MinistryIcon = (typeof MINISTRY_ICONS)[number];
type MinistryColor = (typeof MINISTRY_COLORS)[number];
const parseIcon = (value: string): MinistryIcon => (MINISTRY_ICONS.includes(value as MinistryIcon) ? (value as MinistryIcon) : "users");
const parseColor = (value: string): MinistryColor =>
    MINISTRY_COLORS.includes(value as MinistryColor) ? (value as MinistryColor) : "slate";

const compareNames = (aKey: string, aId: string, bKey: string, bId: string) => aKey.localeCompare(bKey) || aId.localeCompare(bId);

const comparePositionRows = (
    a: { position: { nameKey: string; id: string } | null; positionKey: string },
    b: { position: { nameKey: string; id: string } | null; positionKey: string },
) => {
    if (!a.position && !b.position) return 0;
    if (!a.position) return 1;
    if (!b.position) return -1;
    return compareNames(a.position.nameKey, a.position.id, b.position.nameKey, b.position.id);
};

export function toSeriesPlan(rows: readonly SeriesPositionRow[]): ServiceSeriesPlanMinistry[] {
    const byMinistry = new Map<string, { ministry: SeriesPositionRow["ministry"]; rows: SeriesPositionRow[] }>();
    for (const row of rows) {
        const entry = byMinistry.get(row.ministryId);
        if (entry) entry.rows.push(row);
        else byMinistry.set(row.ministryId, { ministry: row.ministry, rows: [row] });
    }
    return [...byMinistry.values()]
        .toSorted((a, b) => compareNames(a.ministry.nameKey, a.ministry.id, b.ministry.nameKey, b.ministry.id))
        .map(({ ministry, rows: items }) => {
            const positions = items.toSorted(comparePositionRows).map((item) => {
                const defaultCoverage = item.position?.defaultCoverage ?? 1;
                const coverageOverride = item.coverageOverride;
                return {
                    positionId: item.positionId ?? implicitPositionId(item.ministryId),
                    name: item.position?.name ?? null,
                    implicit: item.positionId === null,
                    archived: Boolean(item.position?.archivedAt),
                    needsReview: item.needsReview,
                    defaultCoverage,
                    coverageOverride,
                    coverage: coverageOverride ?? defaultCoverage,
                    coverageSource: (coverageOverride !== null ? "series" : "position") as "position" | "series",
                };
            });
            return {
                ministryId: ministry.id,
                name: ministry.name,
                icon: parseIcon(ministry.icon),
                color: parseColor(ministry.color),
                needsReview: positions.some((p) => p.needsReview),
                positions,
            };
        });
}

export function toServicePlan(rows: readonly ServicePositionRow[]): ServicePlanMinistry[] {
    const byMinistry = new Map<string, { ministry: ServicePositionRow["ministry"]; rows: ServicePositionRow[] }>();
    for (const row of rows) {
        const entry = byMinistry.get(row.ministryId);
        if (entry) entry.rows.push(row);
        else byMinistry.set(row.ministryId, { ministry: row.ministry, rows: [row] });
    }
    return [...byMinistry.values()]
        .toSorted((a, b) => compareNames(a.ministry.nameKey, a.ministry.id, b.ministry.nameKey, b.ministry.id))
        .map(({ ministry, rows: items }) => {
            const positions = items.toSorted(comparePositionRows).map((item) => ({
                positionId: item.positionId ?? implicitPositionId(item.ministryId),
                name: item.position?.name ?? null,
                implicit: item.positionId === null,
                archived: Boolean(item.position?.archivedAt),
                needsReview: item.needsReview,
                defaultCoverage: item.position?.defaultCoverage ?? 1,
                coverageOverride: item.coverageOverride,
                coverage: item.coverage,
                coverageSource: item.coverageSource,
            }));
            return {
                ministryId: ministry.id,
                name: ministry.name,
                icon: parseIcon(ministry.icon),
                color: parseColor(ministry.color),
                needsReview: positions.some((p) => p.needsReview),
                positions,
            };
        });
}

type SeriesPlanComparable = { ministryId: string; positionKey: string; coverageOverride: number | null; needsReview: boolean };

const seriesPlanSignature = (rows: readonly SeriesPlanComparable[]) =>
    rows
        .map(
            ({ ministryId, positionKey, coverageOverride, needsReview }) =>
                `${ministryId}:${positionKey}:${coverageOverride ?? ""}:${needsReview}`,
        )
        .toSorted()
        .join("|");

export const sameSeriesPlan = (a: readonly SeriesPlanComparable[], b: readonly SeriesPlanComparable[]) =>
    seriesPlanSignature(a) === seriesPlanSignature(b);

const servicePlanSignature = (rows: readonly ResolvedServicePosition[]) =>
    rows
        .map(
            ({ ministryId, positionKey, coverage, coverageOverride, coverageSource, needsReview }) =>
                `${ministryId}:${positionKey}:${coverage}:${coverageOverride ?? ""}:${coverageSource}:${needsReview}`,
        )
        .toSorted()
        .join("|");

export const sameServicePlan = (a: readonly ResolvedServicePosition[], b: readonly ResolvedServicePosition[]) =>
    servicePlanSignature(a) === servicePlanSignature(b);

export function seriesRowToServicePosition(row: SeriesPositionRow): ResolvedServicePosition {
    const defaultCoverage = row.position?.defaultCoverage ?? 1;
    const coverageOverride = row.coverageOverride;
    return {
        ministryId: row.ministryId,
        positionId: row.positionId,
        positionKey: row.positionKey,
        coverage: coverageOverride ?? defaultCoverage,
        coverageOverride: null,
        coverageSource: coverageOverride !== null ? "series" : "position",
        needsReview: row.needsReview,
    };
}

export function resolvedSeriesToServicePositions(
    entries: readonly ResolvedSeriesPosition[],
    seriesOverrides?: ReadonlyMap<string, number | null>,
): ResolvedServicePosition[] {
    return entries.map((entry) => {
        if (entry.coverageOverride !== null) {
            return {
                ministryId: entry.ministryId,
                positionId: entry.positionId,
                positionKey: entry.positionKey,
                coverage: entry.coverageOverride,
                coverageOverride: entry.coverageOverride,
                coverageSource: "service",
                needsReview: entry.needsReview,
            };
        }
        const seriesTarget = seriesOverrides?.get(`${entry.ministryId}:${entry.positionKey}`) ?? null;
        if (seriesTarget !== null) {
            return {
                ministryId: entry.ministryId,
                positionId: entry.positionId,
                positionKey: entry.positionKey,
                coverage: seriesTarget,
                coverageOverride: null,
                coverageSource: "series",
                needsReview: entry.needsReview,
            };
        }
        return {
            ministryId: entry.ministryId,
            positionId: entry.positionId,
            positionKey: entry.positionKey,
            coverage: entry.defaultCoverage,
            coverageOverride: null,
            coverageSource: "position",
            needsReview: entry.needsReview,
        };
    });
}

export function seriesOverridesMap(rows: readonly SeriesPositionRow[]): Map<string, number | null> {
    return new Map(rows.map((row) => [`${row.ministryId}:${row.positionKey}`, row.coverageOverride]));
}

export function seriesRowsToResolved(
    rows: readonly Pick<SeriesPositionRow, "ministryId" | "positionId" | "positionKey" | "position" | "coverageOverride" | "needsReview">[],
): ResolvedSeriesPosition[] {
    return rows.map((row) => ({
        ministryId: row.ministryId,
        positionId: row.positionId,
        positionKey: row.positionKey,
        defaultCoverage: row.position?.defaultCoverage ?? 1,
        coverageOverride: row.coverageOverride,
        needsReview: row.needsReview,
    }));
}

export async function loadSelectableMinistries(client: Prisma.TransactionClient, churchId: string): Promise<SelectableServiceMinistry[]> {
    const rows = await client.ministry.findMany({
        where: { churchId, ...notDeleted },
        select: {
            ...ministryRefSelect,
            positions: {
                where: { archivedAt: null },
                select: { id: true, name: true, nameKey: true, defaultCoverage: true },
                orderBy: [{ nameKey: "asc" }, { id: "asc" }],
            },
        },
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
    });
    return rows.map((ministry) => ({
        ministryId: ministry.id,
        name: ministry.name,
        icon: parseIcon(ministry.icon),
        color: parseColor(ministry.color),
        positions: ministry.positions.length
            ? ministry.positions.map((pos) => ({
                  positionId: pos.id,
                  name: pos.name,
                  implicit: false,
                  defaultCoverage: pos.defaultCoverage,
              }))
            : [
                  {
                      positionId: implicitPositionId(ministry.id),
                      name: null,
                      implicit: true,
                      defaultCoverage: 1,
                  },
              ],
    }));
}

type ExistingPlanSelection = {
    ministryId: string;
    positionId: string | null;
    positionKey: string;
    position: { defaultCoverage: number } | null;
};

/**
 * Validates that every Ministry belongs to the Church (not deleted) and every Position is currently selectable
 * for its Ministry (active explicit Positions when any exist, otherwise the implicit Position). An unavailable
 * Position that is already selected on the plan being edited may remain unchanged with `needsReview: true`,
 * while newly selecting an unavailable Position is always rejected. Locks the referenced Ministry rows in
 * deterministic order so concurrent Ministry deletion or Position changes serialize.
 */
export async function validatePlanInput(
    tx: Prisma.TransactionClient,
    churchId: string,
    input: ServicePlanInput,
    existing: readonly ExistingPlanSelection[] = [],
): Promise<ResolvedSeriesPosition[]> {
    if (!input.length) return [];
    const ministryIds = input.map(({ ministryId }) => ministryId).toSorted();
    const ministries = await tx.ministry.findMany({
        where: { churchId, id: { in: ministryIds }, ...notDeleted },
        select: {
            id: true,
            positions: {
                where: { archivedAt: null },
                select: { id: true, defaultCoverage: true },
            },
        },
    });
    const byMinistry = new Map(ministries.map((m) => [m.id, m]));
    const existingBySelection = new Map(
        existing.map((row) => [`${row.ministryId}:${row.positionId ?? implicitPositionId(row.ministryId)}`, row]),
    );
    const resolved: ResolvedSeriesPosition[] = [];
    for (const item of input) {
        const ministry = byMinistry.get(item.ministryId);
        if (!ministry) {
            throw ApiError.badRequest("Choose only Ministries of this Church", "SERVICE_PLAN_MINISTRY_INVALID");
        }
        const activeExplicit = new Map(ministry.positions.map((pos) => [pos.id, pos]));
        const implicitId = implicitPositionId(ministry.id);
        for (const selection of item.positions) {
            const existingRow = existingBySelection.get(`${ministry.id}:${selection.positionId}`);
            if (activeExplicit.size > 0) {
                const pos = activeExplicit.get(selection.positionId);
                if (pos) {
                    resolved.push({
                        ministryId: ministry.id,
                        positionId: pos.id,
                        positionKey: pos.id,
                        defaultCoverage: pos.defaultCoverage,
                        coverageOverride: selection.coverageOverride ?? null,
                        needsReview: false,
                    });
                } else if (existingRow) {
                    resolved.push({
                        ministryId: ministry.id,
                        positionId: existingRow.positionId,
                        positionKey: existingRow.positionKey,
                        defaultCoverage: existingRow.position?.defaultCoverage ?? 1,
                        coverageOverride: selection.coverageOverride ?? null,
                        needsReview: true,
                    });
                } else {
                    throw ApiError.badRequest("Choose only selectable Positions of this Ministry", "SERVICE_PLAN_POSITION_INVALID");
                }
            } else if (selection.positionId === implicitId) {
                resolved.push({
                    ministryId: ministry.id,
                    positionId: null,
                    positionKey: IMPLICIT_POSITION_KEY,
                    defaultCoverage: 1,
                    coverageOverride: selection.coverageOverride ?? null,
                    needsReview: false,
                });
            } else if (existingRow) {
                resolved.push({
                    ministryId: ministry.id,
                    positionId: existingRow.positionId,
                    positionKey: existingRow.positionKey,
                    defaultCoverage: existingRow.position?.defaultCoverage ?? 1,
                    coverageOverride: selection.coverageOverride ?? null,
                    needsReview: true,
                });
            } else {
                throw ApiError.badRequest("Choose only selectable Positions of this Ministry", "SERVICE_PLAN_POSITION_INVALID");
            }
        }
    }
    return resolved;
}

export async function replaceSeriesPositions(
    tx: Prisma.TransactionClient,
    seriesId: string,
    revisionId: string | null,
    current: readonly SeriesPositionRow[],
    next: readonly ResolvedSeriesPosition[],
    now: Date,
): Promise<void> {
    const revKey = revisionKeyOf(revisionId);
    const currentByKey = new Map(current.map((row) => [`${row.ministryId}:${row.positionKey}`, row]));
    const nextByKey = new Map(next.map((entry) => [`${entry.ministryId}:${entry.positionKey}`, entry]));

    const removedIds: string[] = [];
    for (const [key, row] of currentByKey) {
        if (!nextByKey.has(key)) removedIds.push(row.id);
    }
    if (removedIds.length) {
        await tx.serviceSeriesPosition.updateMany({
            where: { id: { in: removedIds }, ...notDeleted },
            data: { deletedAt: now },
        });
    }

    const toCreate: Prisma.ServiceSeriesPositionCreateManyInput[] = [];
    const toUpdate: { id: string; coverageOverride: number | null; needsReview: boolean }[] = [];
    for (const [key, entry] of nextByKey) {
        const existing = currentByKey.get(key);
        if (!existing) {
            toCreate.push({
                seriesId,
                revisionId,
                revisionKey: revKey,
                ministryId: entry.ministryId,
                positionId: entry.positionId,
                positionKey: entry.positionKey,
                coverageOverride: entry.coverageOverride,
                needsReview: entry.needsReview,
            });
        } else if (existing.coverageOverride !== entry.coverageOverride || existing.needsReview !== entry.needsReview) {
            toUpdate.push({ id: existing.id, coverageOverride: entry.coverageOverride, needsReview: entry.needsReview });
        }
    }
    if (toUpdate.length) {
        const values = Prisma.join(
            toUpdate.map(
                ({ id, coverageOverride, needsReview }) => Prisma.sql`(${id}::text, ${coverageOverride}::integer, ${needsReview}::boolean)`,
            ),
        );
        await tx.$executeRaw`
            UPDATE "serviceSeriesPosition" AS sp
            SET "coverageOverride" = v."coverageOverride", "needsReview" = v."needsReview", "updatedAt" = ${now}::timestamp(3)
            FROM (VALUES ${values}) AS v("id", "coverageOverride", "needsReview")
            WHERE sp."id" = v."id" AND sp."deletedAt" IS NULL
        `;
    }
    if (toCreate.length) {
        await tx.serviceSeriesPosition.createMany({ data: toCreate });
    }
}

export async function bulkSyncServicePositions(
    tx: Prisma.TransactionClient,
    changes: readonly { serviceId: string; current: readonly ServicePositionRow[]; next: readonly ResolvedServicePosition[] }[],
    now: Date,
): Promise<void> {
    if (!changes.length) return;
    const removedIds: string[] = [];
    const toCreate: Prisma.ServicePositionCreateManyInput[] = [];
    const toUpdate: {
        id: string;
        coverage: number;
        coverageOverride: number | null;
        coverageSource: ServiceCoverageSource;
        needsReview: boolean;
    }[] = [];

    for (const { serviceId, current, next } of changes) {
        const currentByKey = new Map(current.map((row) => [`${row.ministryId}:${row.positionKey}`, row]));
        const nextByKey = new Map(next.map((entry) => [`${entry.ministryId}:${entry.positionKey}`, entry]));
        for (const [key, row] of currentByKey) {
            if (!nextByKey.has(key)) removedIds.push(row.id);
        }
        for (const [key, entry] of nextByKey) {
            const existing = currentByKey.get(key);
            if (!existing) {
                toCreate.push({
                    serviceId,
                    ministryId: entry.ministryId,
                    positionId: entry.positionId,
                    positionKey: entry.positionKey,
                    coverage: entry.coverage,
                    coverageOverride: entry.coverageOverride,
                    coverageSource: entry.coverageSource,
                    needsReview: entry.needsReview,
                });
            } else if (
                existing.coverage !== entry.coverage ||
                existing.coverageOverride !== entry.coverageOverride ||
                existing.coverageSource !== entry.coverageSource ||
                existing.needsReview !== entry.needsReview
            ) {
                toUpdate.push({
                    id: existing.id,
                    coverage: entry.coverage,
                    coverageOverride: entry.coverageOverride,
                    coverageSource: entry.coverageSource,
                    needsReview: entry.needsReview,
                });
            }
        }
    }

    if (removedIds.length) {
        await tx.servicePosition.updateMany({
            where: { id: { in: removedIds }, ...notDeleted },
            data: { deletedAt: now },
        });
    }
    if (toUpdate.length) {
        const values = Prisma.join(
            toUpdate.map(
                ({ id, coverage, coverageOverride, coverageSource, needsReview }) =>
                    Prisma.sql`(${id}::text, ${coverage}::integer, ${coverageOverride}::integer, ${coverageSource}::"ServiceCoverageSource", ${needsReview}::boolean)`,
            ),
        );
        await tx.$executeRaw`
            UPDATE "servicePosition" AS sp
            SET
                "coverage" = v."coverage",
                "coverageOverride" = v."coverageOverride",
                "coverageSource" = v."coverageSource",
                "needsReview" = v."needsReview",
                "updatedAt" = ${now}::timestamp(3)
            FROM (VALUES ${values}) AS v("id", "coverage", "coverageOverride", "coverageSource", "needsReview")
            WHERE sp."id" = v."id" AND sp."deletedAt" IS NULL
        `;
    }
    if (toCreate.length) {
        await tx.servicePosition.createMany({ data: toCreate });
    }
}

async function touchPlans(tx: Prisma.TransactionClient, table: "service" | "serviceSeries", ids: string[]) {
    if (!ids.length) return;
    const model = table === "service" ? Prisma.sql`"service"` : Prisma.sql`"serviceSeries"`;
    await tx.$executeRaw`UPDATE ${model}
        SET "updatedAt" = GREATEST("updatedAt" + INTERVAL '1 millisecond', ${new Date()}::timestamp)
        WHERE "deletedAt" IS NULL AND "id" = ANY(${ids}::text[])`;
}

async function futureServicePositionIds(tx: Prisma.TransactionClient, where: Prisma.ServicePositionWhereInput): Promise<string[]> {
    const now = new Date();
    const nowMs = now.getTime();
    const candidates = await tx.servicePosition.findMany({
        where: {
            AND: [where],
            ...notDeleted,
            service: { ...notDeleted, OR: [{ startsAt: { gt: now } }, { startsAt: null }] },
        },
        select: {
            id: true,
            service: {
                select: { localDate: true, startTime: true, timeZone: true, startsAt: true, startReviewUntil: true, startOffsets: true },
            },
        },
    });
    return candidates.filter((row) => serviceStart(row.service).getTime() > nowMs).map((row) => row.id);
}

const unpublishedForMinistry = (ministryId: string): Prisma.ServicePositionWhereInput => ({
    service: { schedules: { none: { ...notDeleted, ministryId, status: "published" } } },
});

/**
 * Marks or clears review status on active Service series selections and future dated Service selections
 * for a Position (or a Ministry's implicit Position when `positionId` is null). Started Services and Services
 * where that Ministry already has a published Schedule are preserved.
 */
export async function markFuturePlansForReview(
    tx: Prisma.TransactionClient,
    ministryId: string,
    positionId: string | null,
    needsReview: boolean,
): Promise<void> {
    const key = positionKeyOf(positionId);
    const series = await tx.serviceSeriesPosition.updateManyAndReturn({
        where: {
            ministryId,
            positionKey: key,
            needsReview: !needsReview,
            ...notDeleted,
            series: notDeleted,
            OR: [{ revisionId: null }, { revision: notDeleted }],
        },
        data: { needsReview },
        select: { seriesId: true },
    });
    await touchPlans(
        tx,
        "serviceSeries",
        series.map(({ seriesId }) => seriesId),
    );
    const ids = await futureServicePositionIds(tx, {
        ministryId,
        positionKey: key,
        needsReview: !needsReview,
        ...unpublishedForMinistry(ministryId),
    });
    if (ids.length) {
        const services = await tx.servicePosition.updateManyAndReturn({
            where: { id: { in: ids }, ...notDeleted },
            data: { needsReview },
            select: { serviceId: true },
        });
        await touchPlans(
            tx,
            "service",
            services.map(({ serviceId }) => serviceId),
        );
    }
}

/**
 * Propagates a Position's updated default coverage target to future dated Services still inheriting it
 * (`coverageSource: "position"`) where that Ministry's Schedule is absent or Draft. Explicit overrides,
 * started Services and Services with a published Schedule for that Ministry retain their existing targets.
 */
export async function updateFutureInheritedCoverage(
    tx: Prisma.TransactionClient,
    ministryId: string,
    positionId: string,
    defaultCoverage: number,
): Promise<void> {
    const series = await tx.serviceSeriesPosition.findMany({
        where: { positionId, ...notDeleted, series: notDeleted, OR: [{ revisionId: null }, { revision: notDeleted }] },
        select: { seriesId: true },
    });
    await touchPlans(
        tx,
        "serviceSeries",
        series.map(({ seriesId }) => seriesId),
    );
    const ids = await futureServicePositionIds(tx, { ministryId, positionId, ...unpublishedForMinistry(ministryId) });
    if (ids.length) {
        const services = await tx.servicePosition.findMany({
            where: { id: { in: ids }, ...notDeleted },
            select: { serviceId: true },
        });
        await tx.servicePosition.updateMany({
            where: { id: { in: ids }, ...notDeleted, coverageSource: "position" },
            data: { coverage: defaultCoverage },
        });
        await touchPlans(
            tx,
            "service",
            services.map(({ serviceId }) => serviceId),
        );
    }
}

const MAX_BLOCKING_REFERENCES = 100;

async function collectBlockingReferences<Row extends { id: string }, Reference>(
    fetchPage: (page: { take: number; skip?: number; cursor?: { id: string } }) => Promise<Row[]>,
    referenceOf: (row: Row) => Reference | undefined,
) {
    const references: Reference[] = [];
    let total = 0;
    let cursor: { id: string } | undefined;
    do {
        const rows = await fetchPage({ take: MAX_PAGE_SIZE, ...(cursor && { cursor, skip: 1 }) });
        for (const row of rows) {
            const reference = referenceOf(row);
            if (!reference) continue;
            total++;
            if (references.length < MAX_BLOCKING_REFERENCES) references.push(reference);
        }
        cursor = rows.length === MAX_PAGE_SIZE ? { id: rows.at(-1)!.id } : undefined;
    } while (cursor);
    return { references, total };
}

type BlockingPattern = Omit<MinistryBlockingSeries, "id"> & { positions: { id: string }[] };
type SeriesBlockingCandidate = BlockingPattern & {
    effectiveStartDate: string;
    revisions: (BlockingPattern & { effectiveDate: string })[];
    pauses: { startDate: string; endDate: string | null }[];
    services: { originalWeek: string | null }[];
};

function firstBlockingPattern(
    series: SeriesBlockingCandidate,
    today: string,
    timeZone: string,
    nowMs: number,
): BlockingPattern | undefined {
    const occupiedWeeks = new Set(series.services.map(({ originalWeek }) => originalWeek));
    const weeks = new Map<string, Temporal.PlainDate>();
    const currentWeek = weekOf(Temporal.PlainDate.from(today));
    const boundaries = [
        today,
        series.effectiveStartDate,
        ...series.revisions.map(({ effectiveDate }) => effectiveDate),
        ...series.pauses.flatMap(({ startDate, endDate }) => (endDate ? [startDate, endDate] : [startDate])),
    ];
    // Patterns and pauses remain constant between boundary weeks. Test each transition week and the first
    // unoccupied week after it, when the whole week follows the new rules.
    for (const date of boundaries) {
        const boundary = weekOf(Temporal.PlainDate.from(date));
        if (Temporal.PlainDate.compare(boundary, currentWeek) < 0) continue;
        weeks.set(boundary.toString(), boundary);
        let next = boundary.add({ weeks: 1 });
        while (occupiedWeeks.has(next.toString())) next = next.add({ weeks: 1 });
        weeks.set(next.toString(), next);
    }
    for (const key of [...weeks.keys()].sort()) {
        if (occupiedWeeks.has(key)) continue;
        const plan = occurrencePattern<BlockingPattern>(series, weeks.get(key)!);
        if (!plan?.positions.length || plan.localDate < today || isDatePaused(series.pauses, plan.localDate)) continue;
        if (plan.localDate === today) {
            const start = localHour(Temporal.PlainDate.from(today), plan.startTime, timeZone);
            if (
                serviceStart({
                    localDate: today,
                    startTime: plan.startTime,
                    timeZone,
                    startsAt: start.instant,
                    startOffsets: start.offsets,
                }).getTime() <= nowMs
            )
                continue;
        }
        return plan;
    }
}

/**
 * Finds future visible Services and weekly Service series that can still generate future Services expecting
 * `ministryId`. Started Services and indefinitely paused series do not block deletion.
 */
export async function findMinistryBlockingReferences(
    tx: Prisma.TransactionClient,
    churchId: string,
    ministryId: string,
    timeZone: string,
): Promise<MinistryDeletionBlockedDetails> {
    const now = new Date();
    const nowMs = now.getTime();
    const today = Temporal.Now.plainDateISO(timeZone).toString();

    const services = await collectBlockingReferences(
        (page) =>
            tx.service.findMany({
                ...page,
                where: {
                    churchId,
                    ...notDeleted,
                    pausedAt: null,
                    OR: [{ startsAt: { gt: now } }, { startsAt: null }],
                    positions: { some: { ministryId, ...notDeleted } },
                },
                select: {
                    id: true,
                    name: true,
                    localDate: true,
                    startTime: true,
                    endTime: true,
                    endsNextDay: true,
                    timeZone: true,
                    startsAt: true,
                    startReviewUntil: true,
                    startOffsets: true,
                },
                orderBy: serviceOrder,
            }),
        (row) => {
            if (serviceStart(row).getTime() <= nowMs) return;
            const { id, name, localDate, startTime, endTime, endsNextDay, timeZone } = row;
            return { id, name, localDate, startTime, endTime, endsNextDay, timeZone };
        },
    );
    const series = await collectBlockingReferences(
        (page) =>
            tx.serviceSeries.findMany({
                ...page,
                where: {
                    churchId,
                    ...notDeleted,
                    positions: { some: { ministryId, ...notDeleted } },
                },
                select: {
                    id: true,
                    name: true,
                    weekday: true,
                    effectiveStartDate: true,
                    startTime: true,
                    endTime: true,
                    endsNextDay: true,
                    positions: { where: { ...notDeleted, revisionId: null, ministryId }, select: { id: true } },
                    revisions: {
                        where: notDeleted,
                        orderBy: { effectiveDate: "asc" },
                        select: {
                            effectiveDate: true,
                            name: true,
                            weekday: true,
                            startTime: true,
                            endTime: true,
                            endsNextDay: true,
                            positions: { where: { ...notDeleted, ministryId }, select: { id: true } },
                        },
                    },
                    services: {
                        // Deleted and moved occurrences also occupy their original week.
                        where: { originalWeek: { gte: weekOf(Temporal.PlainDate.from(today)).toString() } },
                        select: { originalWeek: true },
                    },
                    pauses: {
                        where: notDeleted,
                        orderBy: { startDate: "asc" },
                        select: { startDate: true, endDate: true },
                    },
                },
                orderBy: [{ name: "asc" }, { id: "asc" }],
            }),
        (row) => {
            const pattern = firstBlockingPattern(row, today, timeZone, nowMs);
            if (!pattern) return;
            const { name, weekday, startTime, endTime, endsNextDay } = pattern;
            return { id: row.id, name, weekday, startTime, endTime, endsNextDay };
        },
    );
    return {
        services: services.references,
        series: series.references,
        totalServices: services.total,
        totalSeries: series.total,
    };
}

/**
 * Removes a Ministry that is being logically deleted from inactive future plans (indefinitely paused series,
 * hidden paused future occurrences and any Drafts on them), while leaving started Services intact for history.
 */
export async function clearDeletedMinistryFromInactivePlans(
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    ministryId: string,
    now: Date,
): Promise<void> {
    const churchId = context.church.id;
    const series = await tx.serviceSeriesPosition.updateManyAndReturn({
        where: {
            ministryId,
            ...notDeleted,
            series: { churchId, ...notDeleted },
        },
        data: { deletedAt: now },
        select: { seriesId: true },
    });
    await touchPlans(
        tx,
        "serviceSeries",
        series.map(({ seriesId }) => seriesId),
    );
    const hiddenFutureIds = await futureServicePositionIds(tx, {
        ministryId,
        service: { churchId, pausedAt: { not: null }, ...notDeleted },
    });
    if (hiddenFutureIds.length) {
        const services = await tx.servicePosition.updateManyAndReturn({
            where: { id: { in: hiddenFutureIds }, ...notDeleted },
            data: { deletedAt: now },
            select: { serviceId: true },
        });
        await touchPlans(
            tx,
            "service",
            services.map(({ serviceId }) => serviceId),
        );
    }
    const hiddenDrafts = await tx.schedule.findMany({
        where: {
            ministryId,
            status: "draft",
            ...notDeleted,
            service: {
                churchId,
                pausedAt: { not: null },
                ...notDeleted,
                OR: [{ startsAt: { gt: now } }, { startsAt: null }],
            },
        },
        select: {
            id: true,
            serviceId: true,
            ministryId: true,
            service: {
                select: { localDate: true, startTime: true, timeZone: true, startsAt: true, startReviewUntil: true, startOffsets: true },
            },
        },
    });
    const nowMs = now.getTime();
    const futureHiddenDrafts = hiddenDrafts
        .filter((row) => serviceStart(row.service).getTime() > nowMs)
        .map(({ id, serviceId, ministryId }) => ({ id, serviceId, ministryId }));
    await discardSchedules(tx, context, futureHiddenDrafts, now);
}

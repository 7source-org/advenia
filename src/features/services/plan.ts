import { Temporal } from "@js-temporal/polyfill";
import { Prisma, type ServiceCoverageSource } from "@prisma/client";
import {
    MINISTRY_COLORS,
    MINISTRY_ICONS,
    type MinistryBlockingSeries,
    type MinistryDeletionBlockedDetails,
} from "@/features/ministries/schemas";
import { ApiError } from "@/lib/api/errors";
import { notDeleted } from "@/lib/db";
import { localHour, serviceStart } from "./local-time";
import type { SelectableServiceMinistry, ServicePlanInput, ServicePlanMinistry, ServiceSeriesPlanMinistry } from "./schemas";

export const BASE_REVISION_KEY = "base";
export const IMPLICIT_POSITION_KEY = "implicit";

export const implicitPositionId = (ministryId: string) => `implicit:${ministryId}`;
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

export function seriesRowsToResolved(rows: readonly SeriesPositionRow[]): ResolvedSeriesPosition[] {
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
    // Share-lock referenced Ministries in id order so concurrent Ministry deletion or Position changes serialize safely.
    const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "ministry"
        WHERE "churchId" = ${churchId} AND "deletedAt" IS NULL AND "id" = ANY(${ministryIds}::text[])
        ORDER BY "id"
        FOR SHARE
    `;
    if (locked.length !== ministryIds.length) {
        throw ApiError.badRequest("Choose only Ministries of this Church", "SERVICE_PLAN_MINISTRY_INVALID");
    }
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

async function futureServicePositionIds(tx: Prisma.TransactionClient, where: Prisma.ServicePositionWhereInput): Promise<string[]> {
    const now = new Date();
    const nowMs = now.getTime();
    const candidates = await tx.servicePosition.findMany({
        where: {
            ...where,
            ...notDeleted,
            service: { ...notDeleted, OR: [{ startsAt: { gt: now } }, { startsAt: null }] },
        },
        select: {
            id: true,
            service: { select: { localDate: true, startTime: true, timeZone: true, startsAt: true, startOffsets: true } },
        },
    });
    return candidates.filter((row) => serviceStart(row.service).getTime() > nowMs).map((row) => row.id);
}

/**
 * Marks or clears review status on active Service series selections and future dated Service selections
 * for a Position (or a Ministry's implicit Position when `positionId` is null). Started Services are preserved
 * as read-only history.
 *
 * Scheduling slice integration: publishing a Ministry's Schedule requires every selection for that Ministry
 * to have `needsReview: false`, published Schedules retain their historical Position, and Draft Assignment
 * decisions stay with Ministry leaders.
 */
export async function markFuturePlansForReview(
    tx: Prisma.TransactionClient,
    ministryId: string,
    positionId: string | null,
    needsReview: boolean,
): Promise<void> {
    const key = positionKeyOf(positionId);
    await tx.serviceSeriesPosition.updateMany({
        where: {
            ministryId,
            positionKey: key,
            needsReview: !needsReview,
            ...notDeleted,
            series: notDeleted,
            OR: [{ revisionId: null }, { revision: notDeleted }],
        },
        data: { needsReview },
    });
    const ids = await futureServicePositionIds(tx, { ministryId, positionKey: key, needsReview: !needsReview });
    if (ids.length) {
        await tx.servicePosition.updateMany({
            where: { id: { in: ids }, ...notDeleted },
            data: { needsReview },
        });
    }
}

/**
 * Propagates a Position's updated default coverage target to future dated Services still inheriting it
 * (`coverageSource: "position"`). Explicit series, Service and later Schedule overrides, as well as started
 * Services, retain their existing targets.
 *
 * Scheduling slice integration: apply this per Ministry only where the Ministry's Schedule on that Service
 * is absent or Draft, preserving existing Assignments and Schedule-level overrides.
 */
export async function updateFutureInheritedCoverage(
    tx: Prisma.TransactionClient,
    ministryId: string,
    positionId: string,
    defaultCoverage: number,
): Promise<void> {
    const ids = await futureServicePositionIds(tx, {
        ministryId,
        positionId,
        coverageSource: "position",
    });
    if (ids.length) {
        await tx.servicePosition.updateMany({
            where: { id: { in: ids }, ...notDeleted },
            data: { coverage: defaultCoverage },
        });
    }
}

const MAX_BLOCKING_REFERENCES = 100;

function firstWeekdayOnOrAfter(from: Temporal.PlainDate, weekday: number): Temporal.PlainDate {
    const delta = (weekday - from.dayOfWeek + 7) % 7;
    return delta === 0 ? from : from.add({ days: delta });
}

function hasFutureOccurrenceInRange(
    rangeStart: string,
    rangeEnd: string | null,
    weekday: number,
    startTime: string,
    today: string,
    timeZone: string,
    nowMs: number,
): boolean {
    if (rangeEnd !== null && rangeStart >= rangeEnd) return false;
    let candidate = firstWeekdayOnOrAfter(Temporal.PlainDate.from(rangeStart), weekday);
    if (candidate.toString() === today) {
        const start = localHour(candidate, startTime, timeZone);
        const instant = serviceStart({
            localDate: today,
            startTime,
            timeZone,
            startsAt: start.instant,
            startOffsets: start.offsets,
        });
        if (instant.getTime() <= nowMs) candidate = candidate.add({ weeks: 1 });
    }
    return rangeEnd === null || candidate.toString() < rangeEnd;
}

type SeriesBlockingCandidate = {
    effectiveStartDate: string;
    weekday: number;
    startTime: string;
    positions: { id: string }[];
    revisions: {
        effectiveDate: string;
        weekday: number;
        startTime: string;
        positions: { id: string }[];
    }[];
    pauses: { startDate: string; endDate: string | null }[];
};

function seriesCanGenerateForMinistry(series: SeriesBlockingCandidate, today: string, timeZone: string, nowMs: number): boolean {
    const segments: { from: string; until: string | null; weekday: number; startTime: string; hasMinistry: boolean }[] = [
        {
            from: series.effectiveStartDate,
            until: series.revisions[0]?.effectiveDate ?? null,
            weekday: series.weekday,
            startTime: series.startTime,
            hasMinistry: series.positions.length > 0,
        },
        ...series.revisions.map((rev, index) => ({
            from: rev.effectiveDate,
            until: series.revisions[index + 1]?.effectiveDate ?? null,
            weekday: rev.weekday,
            startTime: rev.startTime,
            hasMinistry: rev.positions.length > 0,
        })),
    ];

    for (const segment of segments) {
        if (!segment.hasMinistry) continue;
        if (segment.until !== null && segment.until <= today) continue;
        let cursor = segment.from > today ? segment.from : today;
        let pausedIndefinitely = false;
        for (const pause of series.pauses) {
            if (pause.endDate !== null && pause.endDate <= cursor) continue;
            if (pause.startDate > cursor) {
                const gapEnd = segment.until !== null && segment.until < pause.startDate ? segment.until : pause.startDate;
                if (hasFutureOccurrenceInRange(cursor, gapEnd, segment.weekday, segment.startTime, today, timeZone, nowMs)) return true;
            }
            if (pause.endDate === null) {
                pausedIndefinitely = true;
                break;
            }
            cursor = pause.endDate;
            if (segment.until !== null && cursor >= segment.until) break;
        }
        if (
            !pausedIndefinitely &&
            hasFutureOccurrenceInRange(cursor, segment.until, segment.weekday, segment.startTime, today, timeZone, nowMs)
        ) {
            return true;
        }
    }
    return false;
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

    const [candidateServices, candidateSeries] = await Promise.all([
        tx.service.findMany({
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
                startOffsets: true,
            },
            orderBy: [{ localDate: "asc" }, { startTime: "asc" }, { id: "asc" }],
        }),
        tx.serviceSeries.findMany({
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
                pauses: {
                    where: notDeleted,
                    orderBy: { startDate: "asc" },
                    select: { startDate: true, endDate: true },
                },
            },
            orderBy: [{ name: "asc" }, { id: "asc" }],
        }),
    ]);

    const futureServices = candidateServices
        .filter((row) => serviceStart(row).getTime() > nowMs)
        .map(({ id, name, localDate, startTime, endTime, endsNextDay, timeZone: tz }) => ({
            id,
            name,
            localDate,
            startTime,
            endTime,
            endsNextDay,
            timeZone: tz,
        }));

    const blockingSeries: MinistryBlockingSeries[] = [];
    for (const row of candidateSeries) {
        if (!seriesCanGenerateForMinistry(row, today, timeZone, nowMs)) continue;
        const latest = row.revisions.at(-1) ?? row;
        blockingSeries.push({
            id: row.id,
            name: latest.name,
            weekday: latest.weekday,
            startTime: latest.startTime,
            endTime: latest.endTime,
            endsNextDay: latest.endsNextDay,
        });
    }

    return {
        services: futureServices.slice(0, MAX_BLOCKING_REFERENCES),
        series: blockingSeries.slice(0, MAX_BLOCKING_REFERENCES),
        totalServices: futureServices.length,
        totalSeries: blockingSeries.length,
    };
}

/**
 * Removes a Ministry that is being logically deleted from inactive future plans (indefinitely paused series
 * and hidden paused future occurrences), while leaving started Services intact for history.
 */
export async function clearDeletedMinistryFromInactivePlans(
    tx: Prisma.TransactionClient,
    churchId: string,
    ministryId: string,
    now: Date,
): Promise<void> {
    await tx.serviceSeriesPosition.updateMany({
        where: {
            ministryId,
            ...notDeleted,
            series: { churchId, ...notDeleted },
        },
        data: { deletedAt: now },
    });
    const hiddenFutureIds = await futureServicePositionIds(tx, {
        ministryId,
        service: { churchId, pausedAt: { not: null }, ...notDeleted },
    });
    if (hiddenFutureIds.length) {
        await tx.servicePosition.updateMany({
            where: { id: { in: hiddenFutureIds }, ...notDeleted },
            data: { deletedAt: now },
        });
    }
}

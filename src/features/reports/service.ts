import { Readable } from "node:stream";
import { Temporal } from "@js-temporal/polyfill";
import type { AssignmentStatus, Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import type { Actor } from "@/lib/auth";
import { effectiveNames } from "@/features/persons/service";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { type Locale, isLocale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { can } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";
import { reportCsv } from "./csv";
import { reportFormatOf } from "./format";
import { type ReportLabels, reportLabels } from "./labels";
import { reportPdf } from "./pdf";
import { reportXlsx } from "./xlsx";
import {
    type ReportDocument,
    assignmentHistoryTable,
    frequencyDocument,
    participationDocument,
    schedulesDocument,
    swapHistoryDocument,
} from "./tables";
import { communicatedPositionName, publishedPositionsSchema } from "@/features/schedules/schemas";
import { implicitPositionId } from "@/features/services/plan";
import {
    type AssignmentHistory,
    type AssignmentHistoryEntry,
    FREQUENCY_SORT_FIELDS,
    type FrequencyFigures,
    type FrequencyMinistry,
    type FrequencyQuery,
    type FrequencyReport,
    ASSIGNMENT_HISTORY_FORMATS,
    type AssignmentHistoryStatus,
    MAX_REPORT_DAYS,
    REPORT_FORMATS,
    type ParticipationQuery,
    type ParticipationReport,
    type ParticipationRow,
    type ReportFiltersQuery,
    REPORT_MEDIA_TYPES,
    type ReportFileFormat,
    type ReportFormat,
    type ReportKind,
    type ReportMinistry,
    type ReportParty,
    type ScheduledAssignment,
    type ScheduledPosition,
    type ScheduledService,
    type SchedulesQuery,
    type SchedulesReport,
    SWAP_HISTORY_SORT_FIELDS,
    SWAP_OUTCOMES,
    type SwapHistoryAssignment,
    type SwapHistoryQuery,
    type SwapHistoryReport,
    type SwapHistoryRow,
} from "./schemas";

// Reports: computed live from Published Schedules, never saved. Each Report is built here once as
// plain rows (its JSON contract); the file renderers (./csv.ts, ./xlsx.ts, ./pdf.ts) are pure functions of those rows.

/** Every Report request, any format and the on-screen ones too, shares one budget per login: 20 a minute. */
const REPORT_RATE_LIMIT = { points: 20, duration: 60 };

/** Without `church:reports` the Church's Reports do not exist for the caller, as other Church screens. */
const churchNotFound = () => ApiError.notFound("Church not found", "CHURCH_NOT_FOUND");

const ministryNotFound = () => ApiError.notFound("Ministry not found", "MINISTRY_NOT_FOUND");

/** The period as asked: local dates, both included, at most one year (366 days). */
function checkPeriod({ from, to }: Pick<ReportFiltersQuery, "from" | "to">) {
    const start = Temporal.PlainDate.from(from);
    const end = Temporal.PlainDate.from(to);
    if (Temporal.PlainDate.compare(end, start) < 0) {
        throw ApiError.badRequest("The period ends before it starts", "REPORT_PERIOD_INVALID");
    }
    if (start.until(end).days + 1 > MAX_REPORT_DAYS) {
        throw ApiError.badRequest(`A Report covers at most ${MAX_REPORT_DAYS} days`, "REPORT_PERIOD_TOO_LONG");
    }
}

/**
 * The Ministries the caller may report on, by name: every one of the Church's for its administrators and the Instance
 * administrator, deleted ones included (their past Schedules still count); only those they lead for a Ministry leader.
 */
async function ministriesInReach(context: ChurchContext): Promise<ReportMinistry[]> {
    const everyMinistry = can(context, "church:reports-all-ministries");
    const rows = await db.ministry.findMany({
        // adr-0004: allow-deleted — a deleted Ministry's past Schedules are still reported on (never for a leader)
        where: {
            churchId: context.church.id,
            ...(!everyMinistry && {
                ...notDeleted,
                leaders: { some: { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } } },
            }),
        },
        select: { id: true, name: true, deletedAt: true },
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
    });
    return rows.map(({ id, name, deletedAt }) => ({ id, name, deleted: deletedAt !== null }));
}

/** The Ministries the caller may filter the Church's Reports by (a deleted one marked): the Reports page's choices. */
export async function reportMinistries(context: ChurchContext): Promise<ReportMinistry[]> {
    if (!can(context, "church:reports")) throw churchNotFound();
    return ministriesInReach(context);
}

/**
 * The format a Report request is served in, from its `Accept` header; a caller who may not read the Church's Reports
 * is told it does not exist before being told a format is not served.
 */
export function reportFormat(context: ChurchContext, accept: string | null): ReportFormat {
    if (!can(context, "church:reports")) throw churchNotFound();
    return reportFormatOf(accept, REPORT_FORMATS);
}

/** What a Report request covers: authorized, its period checked and its Ministries resolved within the caller's reach. */
async function reportScope(context: ChurchContext, query: ReportFiltersQuery) {
    if (!can(context, "church:reports")) throw churchNotFound();
    await consumeRateLimit(`reports:${context.actor.userId}`, REPORT_RATE_LIMIT);
    checkPeriod(query);
    const reach = await ministriesInReach(context);
    const asked = new Set(query.ministryId);
    // A Ministry outside the caller's reach is as unknown as one that does not exist
    if ([...asked].some((id) => !reach.some((ministry) => ministry.id === id))) throw ministryNotFound();
    const ministries = asked.size ? reach.filter(({ id }) => asked.has(id)) : reach;
    return {
        ministries,
        ministryIds: ministries.map(({ id }) => id),
        filters: { from: query.from, to: query.to, includeGuests: query.includeGuests, ministries },
        /** Whether people awaiting Consent are named (Church administrators and leaders), as on Schedules */
        namesAwaitingConsent: can(context, "church:reports-awaiting-consent-names"),
    };
}

type ReportScope = Awaited<ReturnType<typeof reportScope>>;

/** Records a Report request in the Church's audit log: ids and enums only (`extra`: a Report's own filters). */
async function recordReport(
    context: ChurchContext,
    report: ReportKind,
    format: ReportFormat,
    query: ReportFiltersQuery,
    extra: Record<string, string[]> = {},
) {
    await audit({
        action: "report.generated",
        userId: context.actor.userId,
        entity: "report",
        churchId: context.church.id,
        metadata: {
            report,
            format,
            from: query.from,
            to: query.to,
            ministryIds: query.ministryId,
            includeGuests: query.includeGuests,
            ...extra,
        },
    });
}

/**
 * The Schedules a Report counts: published and not deleted, of the Ministries in scope, at a Service of the period
 * (its local date in its stored time zone) that is neither deleted, paused nor (`counted`) cancelled.
 */
function reportedSchedules(
    context: ChurchContext,
    scope: ReportScope,
    query: ReportFiltersQuery,
    counted: boolean,
): Prisma.ScheduleWhereInput {
    return {
        ...notDeleted,
        status: "published",
        ministryId: { in: scope.ministryIds },
        service: {
            ...notDeleted,
            churchId: context.church.id,
            pausedAt: null,
            ...(counted && { cancelledAt: null }),
            localDate: { gte: query.from, lte: query.to },
        },
    };
}

/**
 * Who a Report counts, on any Assignment query: current holders only (republication and accepted Swaps delete the
 * others) of a Published Schedule's statuses, and no Guest when the Report leaves them out.
 */
function countedHolders(query: ReportFiltersQuery): Prisma.AssignmentWhereInput {
    return {
        ...notDeleted,
        status: { in: ["pending", "confirmed", "declined"] },
        // A removed person's Guest mark went with their Link: they stay counted
        ...(!query.includeGuests && { OR: [{ linkId: null }, { link: { guest: false } }] }),
    };
}

/** The Assignments a Report counts: those counted holders, in the Schedules it reports on. */
function countedAssignments(context: ChurchContext, scope: ReportScope, query: ReportFiltersQuery): Prisma.AssignmentWhereInput {
    return { ...countedHolders(query), schedule: reportedSchedules(context, scope, query, true) };
}

/** How an Assignment counts: Served once its Service has ended (a Service still under time zone review has not). */
function participationOf(status: AssignmentStatus, endsAt: Date | null, now: Date): keyof ParticipationReport["totals"] {
    if (status === "declined") return "declined";
    if (status === "pending") return "pendingOrNoResponse";
    return endsAt !== null && endsAt <= now ? "served" : "confirmedUpcoming";
}

const emptyCounts = (): ParticipationReport["totals"] => ({ served: 0, confirmedUpcoming: 0, pendingOrNoResponse: 0, declined: 0 });

const nameOrder = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Rows in the order asked, by name (folded rows last) or by a count, ties by name. */
function sortParticipation(rows: ParticipationRow[], sort: ParticipationQuery["sort"]): ParticipationRow[] {
    const [field, direction] = sort.split(":") as [ParticipationQuery["sort"] extends `${infer F}:${string}` ? F : never, "asc" | "desc"];
    const sign = direction === "asc" ? 1 : -1;
    const byName = (a: ParticipationRow, b: ParticipationRow) => nameOrder.compare(a.person?.name ?? "", b.person?.name ?? "");
    return [...rows].sort((a, b) => {
        // The folded rows (removed people, people awaiting Consent) are not people to rank: always last
        if (!a.person || !b.person) return Number(!a.person) - Number(!b.person) || Number(a.removed) - Number(b.removed);
        if (field === "name") return sign * byName(a, b);
        return sign * (a[field] - b[field]) || byName(a, b);
    });
}

/**
 * Participation per Person: each person's Assignments in the period counted as Served, Confirmed (upcoming),
 * Pending/No response and Declined. Listed with zeros: everyone with an active Link who serves in the Ministries
 * reported on; anyone else only with Assignments, marked inactive. Removed people fold into one row, and so, for the
 * Instance administrator, do people awaiting Consent. A leader's Report counts only their Ministries' Assignments.
 */
export async function participationReport(
    context: ChurchContext,
    query: ParticipationQuery,
    format: ReportFormat = "json",
    now = new Date(),
): Promise<ParticipationReport> {
    const scope = await reportScope(context, query);
    const assignments = await db.assignment.findMany({
        where: countedAssignments(context, scope, query),
        select: { linkId: true, status: true, schedule: { select: { service: { select: { endsAt: true } } } } },
    });
    const assignedLinkIds = [...new Set(assignments.flatMap(({ linkId }) => (linkId ? [linkId] : [])))];
    const servingMark = { ...notDeleted, ministryId: { in: scope.ministryIds } } satisfies Prisma.MinistryPersonWhereInput;
    const links = await db.link.findMany({
        where: {
            churchId: context.church.id,
            OR: [
                { active: true, ministryPeople: { some: servingMark }, ...(!query.includeGuests && { guest: false }) },
                { id: { in: assignedLinkIds } },
            ],
        },
        select: {
            id: true,
            personId: true,
            active: true,
            guest: true,
            consentState: true,
            ministryPeople: { where: servingMark, select: { id: true }, take: 1 },
        },
    });

    const countsByLink = new Map<string | null, ParticipationReport["totals"]>();
    for (const { linkId, status, schedule } of assignments) {
        const counts = countsByLink.get(linkId) ?? emptyCounts();
        counts[participationOf(status, schedule.service.endsAt, now)] += 1;
        countsByLink.set(linkId, counts);
    }

    const masked = (link: (typeof links)[number]) =>
        !scope.namesAwaitingConsent && isAwaitingConsent(context.church.requireConsent, link.consentState);
    const names = await effectiveNames(links.filter((link) => !masked(link)).map(({ personId }) => personId));
    const rows: ParticipationRow[] = [];
    const awaiting = emptyCounts();
    let anyAwaiting = false;
    for (const link of links) {
        const counts = countsByLink.get(link.id) ?? emptyCounts();
        if (masked(link)) {
            anyAwaiting = true;
            for (const key of Object.keys(awaiting) as (keyof typeof awaiting)[]) awaiting[key] += counts[key];
            continue;
        }
        rows.push({
            person: {
                id: link.personId,
                name: names.get(link.personId) ?? "",
                guest: link.guest,
                inactive: !(link.active && link.ministryPeople.length > 0),
            },
            removed: false,
            awaitingConsent: false,
            ...counts,
        });
    }
    if (anyAwaiting) rows.push({ person: null, removed: false, awaitingConsent: true, ...awaiting });
    const removed = countsByLink.get(null);
    if (removed) rows.push({ person: null, removed: true, awaitingConsent: false, ...removed });

    const totals = emptyCounts();
    for (const row of rows) for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += row[key];

    await recordReport(context, "participation", format, query);
    return { filters: { ...scope.filters, sort: query.sort }, totals, rows: sortParticipation(rows, query.sort) };
}

/** Figures before rates: what each Schedule's Positions add up to. */
type Tally = Omit<FrequencyFigures, "confirmationRate" | "declineRate">;

const emptyTally = (): Tally => ({ services: 0, target: 0, filled: 0, vacant: 0, overTarget: 0, confirmed: 0, pending: 0, declined: 0 });

function addTally(into: Tally, from: Tally) {
    for (const key of Object.keys(into) as (keyof Tally)[]) into[key] += from[key];
}

/** Rates on one base, Confirmed + Pending + Declined; null without a base. */
function withRates(tally: Tally): FrequencyFigures {
    const base = tally.confirmed + tally.pending + tally.declined;
    return { ...tally, confirmationRate: base ? tally.confirmed / base : null, declineRate: base ? tally.declined / base : null };
}

/** One Position at one Service: filled is Confirmed + Pending; vacant and over target never below zero. */
function cellOf(target: number, statuses: readonly AssignmentStatus[], published: boolean): Tally {
    const confirmed = statuses.filter((status) => status === "confirmed").length;
    const pending = statuses.filter((status) => status === "pending").length;
    const declined = statuses.filter((status) => status === "declined").length;
    const filled = confirmed + pending;
    return {
        services: published ? 1 : 0,
        target,
        filled,
        vacant: Math.max(target - filled, 0),
        overTarget: Math.max(filled - target, 0),
        confirmed,
        pending,
        declined,
    };
}

/** Ministries in the order asked, by name or by a figure (a rate without a base last), ties by name. */
function sortFrequency(ministries: FrequencyMinistry[], sort: FrequencyQuery["sort"]): FrequencyMinistry[] {
    const [field, direction] = sort.split(":") as [(typeof FREQUENCY_SORT_FIELDS)[number], "asc" | "desc"];
    const sign = direction === "asc" ? 1 : -1;
    const byName = (a: FrequencyMinistry, b: FrequencyMinistry) => nameOrder.compare(a.name, b.name);
    return [...ministries].sort((a, b) => {
        if (field === "name") return sign * byName(a, b) || a.id.localeCompare(b.id);
        const [x, y] = [a[field], b[field]];
        if (x === null || y === null) return Number(x === null) - Number(y === null) || byName(a, b);
        return sign * (x - y) || byName(a, b);
    });
}

/**
 * Frequency per Ministry: per Ministry and per Position beneath it, the Services of the period with its Published
 * Schedule (cancelled ones left out), the Coverage targets as published, places filled (Confirmed + Pending), vacant and
 * over target (each Service's on its own), and the confirmation and decline rates. A Position is grouped by id and named
 * as in its latest publication of the period. Removed people's Assignments count; a deleted Ministry is listed only
 * when it has Schedules in the period.
 */
export async function frequencyReport(
    context: ChurchContext,
    query: FrequencyQuery,
    format: ReportFormat = "json",
): Promise<FrequencyReport> {
    const scope = await reportScope(context, query);
    const schedules = await db.schedule.findMany({
        where: reportedSchedules(context, scope, query, true),
        select: {
            ministryId: true,
            serviceId: true,
            publishedAt: true,
            publishedPositions: true,
            assignments: {
                where: countedHolders(query),
                select: { positionId: true, status: true },
            },
        },
        orderBy: [{ publishedAt: "asc" }, { id: "asc" }],
    });

    const ministries = new Map(
        scope.ministries.map((ministry) => [
            ministry.id,
            { ministry, tally: emptyTally(), positions: new Map<string, { name: string | null; tally: Tally }>() },
        ]),
    );
    const services = new Set<string>();
    for (const schedule of schedules) {
        const entry = ministries.get(schedule.ministryId);
        if (!entry) continue;
        services.add(schedule.serviceId);
        entry.tally.services += 1;
        const published = publishedPositionsSchema.parse(schedule.publishedPositions ?? []);
        const statusesOf = (positionId: string) =>
            schedule.assignments.filter((assignment) => assignment.positionId === positionId).map(({ status }) => status);
        // Every Position as published, then any Assignment left on one the publication no longer lists
        const cells = [
            ...published.map(({ positionId, name, target }) => ({ positionId, name, cell: cellOf(target, statusesOf(positionId), true) })),
            ...[...new Set(schedule.assignments.map(({ positionId }) => positionId))]
                .filter((positionId) => !published.some((position) => position.positionId === positionId))
                .map((positionId) => ({ positionId, name: null, cell: cellOf(0, statusesOf(positionId), false) })),
        ];
        for (const { positionId, name, cell } of cells) {
            const position = entry.positions.get(positionId) ?? { name, tally: emptyTally() };
            // Schedules come in publication order: the latest publication names the Position
            if (cell.services) position.name = name;
            addTally(position.tally, cell);
            entry.positions.set(positionId, position);
            // The Ministry's Services are its Schedules, counted once above
            addTally(entry.tally, { ...cell, services: 0 });
        }
    }

    // A Position no publication of the period names (only an Assignment left on it) goes by its own name
    const unnamed = [...ministries.values()].flatMap(({ ministry, positions }) =>
        [...positions.entries()].filter(([positionId, { name }]) => name === null && positionId !== implicitPositionId(ministry.id)),
    );
    if (unnamed.length) {
        const names = await db.position.findMany({
            where: { id: { in: unnamed.map(([positionId]) => positionId) } },
            select: { id: true, name: true },
        });
        for (const [positionId, position] of unnamed) position.name = names.find(({ id }) => id === positionId)?.name ?? null;
    }

    const rows: FrequencyMinistry[] = [...ministries.values()]
        .filter(({ ministry, tally }) => !ministry.deleted || tally.services > 0)
        .map(({ ministry, tally, positions }) => ({
            ...ministry,
            ...withRates(tally),
            positions: [...positions.entries()]
                .map(([positionId, { name, tally: figures }]) => ({ positionId, name, ...withRates(figures) }))
                // The implicit Position (General) first, then by name
                .sort((a, b) => Number(a.name !== null) - Number(b.name !== null) || nameOrder.compare(a.name ?? "", b.name ?? "")),
        }));
    const totals = emptyTally();
    for (const row of rows) addTally(totals, { ...row, services: 0 });
    totals.services = services.size;

    await recordReport(context, "frequency", format, query);
    return { filters: { ...scope.filters, sort: query.sort }, totals: withRates(totals), ministries: sortFrequency(rows, query.sort) };
}

// ── Naming people and Positions ──────────────────────────────────────────────

const partyLinkSelect = { personId: true, active: true, guest: true, consentState: true } satisfies Prisma.LinkSelect;
type PartyLink = Prisma.LinkGetPayload<{ select: typeof partyLinkSelect }>;

/**
 * Names the people of some Links as every Report does: "removed" without a Link, "awaiting Consent" for a caller who
 * may not read their names, otherwise the person with their marks.
 */
async function reportParties(
    context: ChurchContext,
    scope: ReportScope,
    links: (PartyLink | null)[],
): Promise<(link: PartyLink | null) => ReportParty> {
    const masked = (link: PartyLink) => !scope.namesAwaitingConsent && isAwaitingConsent(context.church.requireConsent, link.consentState);
    const names = await effectiveNames([...new Set(links.flatMap((link) => (link && !masked(link) ? [link.personId] : [])))]);
    return (link) => {
        if (!link) return { person: null, removed: true, awaitingConsent: false };
        if (masked(link)) return { person: null, removed: false, awaitingConsent: true };
        const person = { id: link.personId, name: names.get(link.personId) ?? "", guest: link.guest, inactive: !link.active };
        return { person, removed: false, awaitingConsent: false };
    };
}

/** What naming an Assignment's Position takes. */
type NamedPosition = {
    positionId: string;
    declinedPositionName: string | null;
    schedule: { ministryId: string; publishedPositions: Prisma.JsonValue };
};

/**
 * Names the Positions of some Assignments as people were told: the published name (null, General, for the implicit
 * Position), the name it had when declined, or, for a Position the publication no longer lists, the Position's own.
 */
async function positionNames<A extends NamedPosition>(assignments: A[]): Promise<(assignment: A) => string | null> {
    const isImplicit = (assignment: A) => assignment.positionId === implicitPositionId(assignment.schedule.ministryId);
    const published = (assignment: A) =>
        (assignment.schedule.publishedPositions !== null
            ? communicatedPositionName(assignment.schedule.publishedPositions, assignment.positionId)
            : null) ?? assignment.declinedPositionName;
    const unnamed = [...new Set(assignments.filter((a) => published(a) === null && !isImplicit(a)).map(({ positionId }) => positionId))];
    const own = new Map(
        unnamed.length
            ? (await db.position.findMany({ where: { id: { in: unnamed } }, select: { id: true, name: true } })).map(({ id, name }) => [
                  id,
                  name,
              ])
            : [],
    );
    return (assignment) => published(assignment) ?? own.get(assignment.positionId) ?? null;
}

// ── Schedules per period ─────────────────────────────────────────────────────

/** A Service as Reports name it. */
const reportServiceSelect = {
    id: true,
    name: true,
    localDate: true,
    startTime: true,
    endTime: true,
    endsNextDay: true,
    timeZone: true,
} satisfies Prisma.ServiceSelect;

/** Where an Assignment stands: one still Pending when its Service ended got no response. */
const scheduledStatusOf = (status: AssignmentStatus, ended: boolean): ScheduledAssignment["status"] => {
    if (status === "confirmed" || status === "declined") return status;
    return ended ? "noResponse" : "pending";
};

/**
 * Schedules per period: every Service of the period with a Published Schedule in the Ministries reported on, at its
 * current date and hours, in date and start time order; under it those Ministries by name (a deleted one marked), their
 * Positions as published (then any an Assignment was left on), and who holds each place now, then who declined. A
 * cancelled Service is listed without Ministries.
 */
export async function schedulesReport(
    context: ChurchContext,
    query: SchedulesQuery,
    format: ReportFormat = "json",
    now = new Date(),
): Promise<SchedulesReport> {
    const scope = await reportScope(context, query);
    const schedules = await db.schedule.findMany({
        where: reportedSchedules(context, scope, query, false),
        select: {
            ministryId: true,
            publishedPositions: true,
            service: { select: { ...reportServiceSelect, endsAt: true, cancelledAt: true } },
            assignments: {
                where: countedHolders(query),
                select: {
                    id: true,
                    status: true,
                    positionId: true,
                    declinedPositionName: true,
                    link: { select: partyLinkSelect },
                },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            },
        },
        orderBy: [{ service: { localDate: "asc" } }, { service: { startTime: "asc" } }, { serviceId: "asc" }],
    });

    const listed = schedules.filter(({ service }) => service.cancelledAt === null);
    const partyOf = await reportParties(
        context,
        scope,
        listed.flatMap(({ assignments }) => assignments.map(({ link }) => link)),
    );
    const assigned = listed.flatMap(({ assignments, ...schedule }) => assignments.map((assignment) => ({ ...assignment, schedule })));
    const positionNameOf = await positionNames(assigned);

    const services = new Map<string, ScheduledService>();
    const positionsOf = new Map<string, Map<string, ScheduledPosition[]>>();
    for (const schedule of schedules) {
        const { service: row, ministryId, publishedPositions, assignments } = schedule;
        const { endsAt, cancelledAt, ...service } = row;
        const ended = endsAt !== null && endsAt <= now;
        if (!services.has(service.id)) {
            services.set(service.id, { ...service, cancelled: cancelledAt !== null, ended, ministries: [] });
            positionsOf.set(service.id, new Map());
        }
        if (cancelledAt !== null) continue;
        const published = publishedPositionsSchema.parse(publishedPositions ?? []);
        const left = assignments.filter(({ positionId }) => !published.some((position) => position.positionId === positionId));
        const positions = [
            ...published,
            ...[...new Map(left.map((assignment) => [assignment.positionId, assignment])).values()].map((assignment) => ({
                positionId: assignment.positionId,
                name: positionNameOf({ ...assignment, schedule }),
                target: 0,
            })),
        ];
        positionsOf.get(service.id)!.set(
            ministryId,
            positions.map(({ positionId, name, target }) => {
                const holders = assignments.filter((assignment) => assignment.positionId === positionId);
                const { filled, vacant, overTarget } = cellOf(
                    target,
                    holders.map(({ status }) => status),
                    true,
                );
                return {
                    positionId,
                    name,
                    target,
                    filled,
                    vacant,
                    overTarget,
                    assignments: [
                        ...holders.filter(({ status }) => status !== "declined"),
                        ...holders.filter(({ status }) => status === "declined"),
                    ].map(({ id, status, link }) => ({ id, ...partyOf(link), status: scheduledStatusOf(status, ended) })),
                };
            }),
        );
    }
    // The Ministries of each Service in the scope's order, by name
    for (const [serviceId, positions] of positionsOf) {
        services.get(serviceId)!.ministries = scope.ministries.flatMap((ministry) =>
            positions.has(ministry.id) ? [{ ...ministry, positions: positions.get(ministry.id)! }] : [],
        );
    }

    await recordReport(context, "schedules", format, query);
    return { filters: scope.filters, services: [...services.values()] };
}

// ── Swap history ─────────────────────────────────────────────────────────────

const swapAssignmentSelect = {
    positionId: true,
    declinedPositionName: true,
    schedule: {
        select: {
            ministryId: true,
            publishedPositions: true,
            service: {
                select: { id: true, name: true, localDate: true, startTime: true, endTime: true, endsNextDay: true, timeZone: true },
            },
        },
    },
} satisfies Prisma.AssignmentSelect;

type SwapAssignmentRow = Prisma.AssignmentGetPayload<{ select: typeof swapAssignmentSelect }>;

/** Whether the caller reads the reasons of the Swap history: in the Report, its files and so its screen. */
const readsSwapReasons = (context: ChurchContext) => can(context, "church:reports-swap-reasons");

/** No Guest on this side of a request (a removed person's Guest mark went with their Link: they stay). */
const notGuest = (side: "requester" | "recipient"): Prisma.SwapRequestWhereInput => ({
    OR: [{ [`${side}LinkId`]: null }, { [`${side}Link`]: { guest: false } }],
});

/** The first instant of a local date in a time zone, and the first instant after another: a period as instants. */
function periodInstants(timeZone: string, { from, to }: Pick<ReportFiltersQuery, "from" | "to">) {
    const startOf = (date: Temporal.PlainDate) => new Date(date.toZonedDateTime({ timeZone }).epochMilliseconds);
    return { gte: startOf(Temporal.PlainDate.from(from)), lt: startOf(Temporal.PlainDate.from(to).add({ days: 1 })) };
}

/** Requests in the order asked, ties newest first: names unknown to the viewer and requests still open sort last. */
function sortSwapHistory(rows: SwapHistoryRow[], sort: SwapHistoryQuery["sort"]): SwapHistoryRow[] {
    const [field, direction] = sort.split(":") as [(typeof SWAP_HISTORY_SORT_FIELDS)[number], "asc" | "desc"];
    const sign = direction === "asc" ? 1 : -1;
    const keyOf = (row: SwapHistoryRow): string | number | null => {
        switch (field) {
            case "requestedAt":
                return row.requestedAt;
            case "resolvedAt":
                return row.resolvedAt;
            case "kind":
                return row.kind;
            case "outcome":
                return SWAP_OUTCOMES.indexOf(row.outcome);
            case "ministry":
                return row.ministry.name;
            case "requester":
            case "recipient":
                return row[field].person?.name ?? null;
            case "serviceDate":
                return `${row.requesterAssignment.service.localDate} ${row.requesterAssignment.service.startTime}`;
        }
    };
    const compare = (x: string | number, y: string | number) =>
        typeof x === "number" && typeof y === "number" ? x - y : nameOrder.compare(String(x), String(y));
    return [...rows].sort((a, b) => {
        const [x, y] = [keyOf(a), keyOf(b)];
        if (x === null || y === null) {
            if (x !== y) return Number(x === null) - Number(y === null);
        } else {
            const order = sign * compare(x, y);
            if (order) return order;
        }
        return b.requestedAt.localeCompare(a.requestedAt) || a.id.localeCompare(b.id);
    });
}

/**
 * Swap history: every Swap or Handover request made in the period (its `createdAt` read as a date in the Church's time
 * zone), whatever its outcome, in the Ministries reported on (a deleted one marked), narrowed by outcome and kind, and
 * without any request a Guest is party to when the Report leaves Guests out. Each party is named as in the other
 * Reports; the requester's reason only for Church administrators and leaders (`church:reports-swap-reasons`).
 */
export async function swapHistoryReport(
    context: ChurchContext,
    query: SwapHistoryQuery,
    format: ReportFormat = "json",
): Promise<SwapHistoryReport> {
    const scope = await reportScope(context, query);
    const requests = await db.swapRequest.findMany({
        where: {
            churchId: context.church.id,
            ministryId: { in: scope.ministryIds },
            createdAt: periodInstants(context.church.timeZone, query),
            ...(query.outcome.length > 0 && { status: { in: query.outcome } }),
            ...(query.kind.length > 0 && { kind: { in: query.kind } }),
            ...(!query.includeGuests && { AND: [notGuest("requester"), notGuest("recipient")] }),
        },
        select: {
            id: true,
            kind: true,
            status: true,
            voidReason: true,
            reason: true,
            createdAt: true,
            resolvedAt: true,
            ministryId: true,
            requesterLink: { select: partyLinkSelect },
            recipientLink: { select: partyLinkSelect },
            requesterAssignment: { select: swapAssignmentSelect },
            targetAssignment: { select: swapAssignmentSelect },
        },
    });

    const partyOf = await reportParties(
        context,
        scope,
        requests.flatMap(({ requesterLink, recipientLink }) => [requesterLink, recipientLink]),
    );

    const positionNameOf = await positionNames(
        requests.flatMap(({ requesterAssignment, targetAssignment }) =>
            targetAssignment ? [requesterAssignment, targetAssignment] : [requesterAssignment],
        ),
    );
    const assignmentOf = (assignment: SwapAssignmentRow): SwapHistoryAssignment => {
        const { id, name, localDate, startTime, endTime, endsNextDay, timeZone } = assignment.schedule.service;
        return {
            service: { id, name, localDate, startTime, endTime, endsNextDay, timeZone },
            positionName: positionNameOf(assignment),
        };
    };

    const ministries = new Map(scope.ministries.map((ministry) => [ministry.id, ministry]));
    const readsReasons = readsSwapReasons(context);
    const rows = requests.map((request): SwapHistoryRow => ({
        id: request.id,
        kind: request.kind,
        outcome: request.status,
        voidReason: request.voidReason,
        requestedAt: request.createdAt.toISOString(),
        resolvedAt: request.resolvedAt?.toISOString() ?? null,
        ministry: ministries.get(request.ministryId)!,
        requester: partyOf(request.requesterLink),
        recipient: partyOf(request.recipientLink),
        requesterAssignment: assignmentOf(request.requesterAssignment),
        targetAssignment: request.targetAssignment ? assignmentOf(request.targetAssignment) : null,
        ...(readsReasons && { reason: request.reason }),
    }));

    await recordReport(context, "swaps", format, query, { outcome: query.outcome, kind: query.kind });
    return {
        filters: { ...scope.filters, outcome: query.outcome, kind: query.kind, sort: query.sort },
        rows: sortSwapHistory(rows, query.sort),
    };
}

// ── Assignment history ───────────────────────────────────────────────────────

/** Where an Assignment of the history stands: Cancelled with its Service, else by its answer and whether the Service ended. */
function assignmentHistoryStatusOf(
    status: AssignmentStatus,
    service: { endsAt: Date | null; cancelledAt: Date | null },
    now: Date,
): AssignmentHistoryStatus {
    if (service.cancelledAt !== null) return "cancelled";
    const ended = service.endsAt !== null && service.endsAt <= now;
    if (status === "declined") return "declined";
    if (status === "pending") return ended ? "noResponse" : "pending";
    return ended ? "served" : "confirmedUpcoming";
}

/**
 * The person's own Assignment history: every Assignment they hold on a Published Schedule, across every Church where
 * their Person has a Link (active or not, the Church active or deactivated, never deleted), newest Service first, with
 * its status and the counts (Served, Confirmed upcoming, Pending without No response, Declined; Cancelled not counted).
 * A removed Link's Assignments are no longer theirs; an Assignment given away by Swap or Handover is deleted, the one
 * taken is theirs. Only the login's own Person: never a minor's. No filters, no limit; it shares the Report budget and
 * is never audited.
 */
export async function assignmentHistory(actor: Actor, now = new Date()): Promise<AssignmentHistory> {
    await consumeRateLimit(`reports:${actor.userId}`, REPORT_RATE_LIMIT);
    const rows = await db.assignment.findMany({
        where: {
            ...notDeleted,
            status: { in: ["pending", "confirmed", "declined"] },
            link: { person: { userId: actor.userId }, church: notDeleted },
            schedule: { ...notDeleted, status: "published", service: { ...notDeleted, pausedAt: null } },
        },
        select: {
            id: true,
            status: true,
            positionId: true,
            declinedPositionName: true,
            link: { select: { church: { select: { id: true, name: true, slug: true, active: true } } } },
            schedule: {
                select: {
                    ministryId: true,
                    publishedPositions: true,
                    // adr-0004: allow-deleted — a deleted Ministry's past Assignments stay in the person's history
                    ministry: { select: { id: true, name: true, deletedAt: true } },
                    service: {
                        select: {
                            id: true,
                            name: true,
                            localDate: true,
                            startTime: true,
                            endTime: true,
                            endsNextDay: true,
                            timeZone: true,
                            endsAt: true,
                            cancelledAt: true,
                        },
                    },
                },
            },
        },
        orderBy: [{ schedule: { service: { localDate: "desc" } } }, { schedule: { service: { startTime: "desc" } } }, { id: "asc" }],
    });

    const positionNameOf = await positionNames(rows);
    const counts: AssignmentHistory["counts"] = { served: 0, confirmedUpcoming: 0, pending: 0, declined: 0 };
    const entries = rows.map((row): AssignmentHistoryEntry => {
        const { church } = row.link!;
        const { ministry, service } = row.schedule;
        const status = assignmentHistoryStatusOf(row.status, service, now);
        if (status in counts) counts[status as keyof typeof counts] += 1;
        return {
            id: row.id,
            church: { id: church.id, name: church.name, slug: church.slug, deactivated: !church.active },
            ministry: { id: ministry.id, name: ministry.name, deleted: ministry.deletedAt !== null },
            service: {
                id: service.id,
                name: service.name,
                localDate: service.localDate,
                startTime: service.startTime,
                endTime: service.endTime,
                endsNextDay: service.endsNextDay,
                timeZone: service.timeZone,
            },
            positionName: positionNameOf(row),
            status,
        };
    });
    return { counts, entries };
}

/** The format the Assignment history is served in, from the request's `Accept` header: JSON or CSV only. */
export const assignmentHistoryFormat = (accept: string | null) => reportFormatOf(accept, ASSIGNMENT_HISTORY_FORMATS);

// ── Files ────────────────────────────────────────────────────────────────────

/** A Report as a file, sent as an attachment. */
export type ReportFile = { body: ReadableStream; contentType: string; fileName: string };

/** The language a file is written in, and the time zone of its date: the person's preferences, else the Instance's. */
async function viewerPreferences(userId: string): Promise<{ locale: Locale; timeZone: string }> {
    const user = await db.user.findFirst({ where: { id: userId }, select: { locale: true, timeZone: true } });
    return { locale: isLocale(user?.locale) ? user.locale : env.APP_DEFAULT_LOCALE, timeZone: user?.timeZone ?? env.APP_DEFAULT_TIMEZONE };
}

/** `<report>-<church slug>-<from>-<to>.<ext>`: a forwarded file says which Church and period it is about. */
const fileNameOf = (context: ChurchContext, kind: ReportKind, { from, to }: { from: string; to: string }, format: ReportFormat) =>
    `${kind}-${context.church.slug}-${from}-${to}.${format}`;

/** How a file is written: a stream (CSV) or the whole file at once (xlsx and PDF, laid out in memory). */
type FileBody = Readable | Promise<Buffer>;

/** What each file is sent as: CSV is text, in UTF-8. */
const FILE_CONTENT_TYPES: Record<ReportFileFormat, string> = {
    csv: `${REPORT_MEDIA_TYPES.csv}; charset=utf-8`,
    xlsx: REPORT_MEDIA_TYPES.xlsx,
    pdf: REPORT_MEDIA_TYPES.pdf,
};

/** How each format writes a Church Report. */
const RENDERERS: Record<ReportFileFormat, (document: ReportDocument, labels: ReportLabels) => FileBody> = {
    csv: ({ table }) => reportCsv(table),
    xlsx: (document) => reportXlsx(document),
    pdf: (document, labels) => reportPdf(document, labels),
};

async function viewerFile(
    userId: string,
    format: ReportFileFormat,
    fileName: (timeZone: string) => string,
    render: (labels: ReportLabels) => FileBody,
): Promise<ReportFile> {
    const { locale, timeZone } = await viewerPreferences(userId);
    const labels = await reportLabels(locale);
    const body = await render(labels);
    return {
        // The web stream type of node:stream/web and the global one are the same object at runtime
        body: Readable.toWeb(body instanceof Readable ? body : Readable.from([body])) as ReadableStream,
        contentType: FILE_CONTENT_TYPES[format],
        fileName: fileName(timeZone),
    };
}

/** A Church Report's file in the viewer's language; the Report already generated and recorded. */
function reportFile(
    context: ChurchContext,
    kind: ReportKind,
    filters: { from: string; to: string },
    format: ReportFileFormat,
    documentOf: (labels: ReportLabels) => ReportDocument,
): Promise<ReportFile> {
    return viewerFile(
        context.actor.userId,
        format,
        () => fileNameOf(context, kind, filters, format),
        (labels) => RENDERERS[format](documentOf(labels), labels),
    );
}

/** Schedules per period as a file in the viewer's language (the Report already generated and recorded). */
export const schedulesFile = (context: ChurchContext, report: SchedulesReport, format: ReportFileFormat): Promise<ReportFile> =>
    reportFile(context, "schedules", report.filters, format, (labels) => schedulesDocument(report, labels, context.church));

/** Participation per Person as a file in the viewer's language (the Report already generated and recorded). */
export const participationFile = (context: ChurchContext, report: ParticipationReport, format: ReportFileFormat): Promise<ReportFile> =>
    reportFile(context, "participation", report.filters, format, (labels) => participationDocument(report, labels, context.church));

/** Frequency per Ministry as a file in the viewer's language (the Report already generated and recorded). */
export const frequencyFile = (context: ChurchContext, report: FrequencyReport, format: ReportFileFormat): Promise<ReportFile> =>
    reportFile(context, "frequency", report.filters, format, (labels) => frequencyDocument(report, labels, context.church));

/** The Swap history as a file in the viewer's language, its instants in the Church's time zone (the Report already recorded). */
export const swapHistoryFile = (context: ChurchContext, report: SwapHistoryReport, format: ReportFileFormat): Promise<ReportFile> =>
    reportFile(context, "swaps", report.filters, format, (labels) =>
        swapHistoryDocument(report, labels, {
            church: context.church,
            timeZone: context.church.timeZone,
            withReason: readsSwapReasons(context),
        }),
    );

/** The Assignment history as CSV in the person's language, named after today in their time zone. */
export function assignmentHistoryFile(actor: Actor, history: AssignmentHistory): Promise<ReportFile> {
    return viewerFile(
        actor.userId,
        "csv",
        (timeZone) => `assignment-history-${Temporal.Now.plainDateISO(timeZone).toString()}.csv`,
        (labels) => reportCsv(assignmentHistoryTable(history, labels)),
    );
}

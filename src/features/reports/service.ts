import { Readable } from "node:stream";
import { Temporal } from "@js-temporal/polyfill";
import type { AssignmentStatus, Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { effectiveNames } from "@/features/persons/service";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { type Locale, isLocale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { can } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";
import { frequencyCsv, participationCsv } from "./csv";
import { REPORT_MEDIA_TYPES, reportFormatOf } from "./format";
import { type ReportLabels, reportLabels } from "./labels";
import { publishedPositionsSchema } from "@/features/schedules/schemas";
import { implicitPositionId } from "@/features/services/plan";
import {
    FREQUENCY_SORT_FIELDS,
    type FrequencyFigures,
    type FrequencyMinistry,
    type FrequencyQuery,
    type FrequencyReport,
    MAX_REPORT_DAYS,
    REPORT_FORMATS,
    type ParticipationQuery,
    type ParticipationReport,
    type ParticipationRow,
    type ReportFiltersQuery,
    type ReportFormat,
    type ReportKind,
    type ReportMinistry,
} from "./schemas";

// Reports: computed live from Published Schedules, never saved. Each Report is built here once as
// plain rows (its JSON contract); the file renderers (./csv.ts) are pure functions of those rows.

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

/** Records a Report request in the Church's audit log: ids and enums only. */
async function recordReport(context: ChurchContext, report: ReportKind, format: ReportFormat, query: ReportFiltersQuery) {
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

// ── Files ────────────────────────────────────────────────────────────────────

/** A Report as a file, sent as an attachment. */
export type ReportFile = { body: ReadableStream; contentType: string; fileName: string };

/** The language a Report file is written in: the viewer's preference, else the Instance's default. */
async function viewerLocale(context: ChurchContext): Promise<Locale> {
    const user = await db.user.findFirst({ where: { id: context.actor.userId }, select: { locale: true } });
    return isLocale(user?.locale) ? user.locale : env.APP_DEFAULT_LOCALE;
}

/** `<report>-<church slug>-<from>-<to>.<ext>`: a forwarded file says which Church and period it is about. */
const fileNameOf = (context: ChurchContext, kind: ReportKind, { from, to }: { from: string; to: string }, format: ReportFormat) =>
    `${kind}-${context.church.slug}-${from}-${to}.${format}`;

async function reportFile(
    context: ChurchContext,
    kind: ReportKind,
    filters: { from: string; to: string },
    format: Exclude<ReportFormat, "json">,
    render: (labels: ReportLabels) => Readable,
): Promise<ReportFile> {
    const labels = await reportLabels(await viewerLocale(context));
    return {
        // The web stream type of node:stream/web and the global one are the same object at runtime
        body: Readable.toWeb(render(labels)) as ReadableStream,
        contentType: `${REPORT_MEDIA_TYPES[format]}; charset=utf-8`,
        fileName: fileNameOf(context, kind, filters, format),
    };
}

/** Participation per Person as a file in the viewer's language (the Report already generated and recorded). */
export function participationFile(
    context: ChurchContext,
    report: ParticipationReport,
    format: Exclude<ReportFormat, "json">,
): Promise<ReportFile> {
    return reportFile(context, "participation", report.filters, format, (labels) => participationCsv(report, labels));
}

/** Frequency per Ministry as a file in the viewer's language (the Report already generated and recorded). */
export function frequencyFile(context: ChurchContext, report: FrequencyReport, format: Exclude<ReportFormat, "json">): Promise<ReportFile> {
    return reportFile(context, "frequency", report.filters, format, (labels) => frequencyCsv(report, labels));
}

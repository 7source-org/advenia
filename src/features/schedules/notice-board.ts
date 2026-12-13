import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { schedulePeople } from "@/features/persons/service";
import { serviceOrder } from "@/features/services/plan";
import {
    prepareServiceMonth,
    reconcileServiceIfOutdated,
    serviceSummarySelect,
    serviceWhere,
    toServiceSummary,
} from "@/features/services/service";
import { type DownloadFile, downloadOf } from "@/lib/api/download";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { can, ministryRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { consumeRateLimit } from "@/lib/rate-limit";
import {
    type MonthSheetsPreview,
    type MonthSheetsQuery,
    type MonthlySchedule,
    type MonthlyScheduleQuery,
    type SheetPosition,
    type UnifiedSchedule,
    publishedPositionsSchema,
} from "./schemas";
import { monthlySheetsPdf } from "./monthly-sheet";
import type { SheetOptions } from "./sheet-document";
import { type SheetLabels, sheetLabels } from "./sheet-labels";
import { opensUnifiedSchedule } from "./unified-access";
import { unifiedSheetsPdf } from "./unified-sheet";

// What a notice-board sheet holds: read-only views over Published Schedules, with names only and
// never how each person responded, and their PDFs to print and pin. Nothing is stored.

type Tx = Prisma.TransactionClient;

const serviceNotFound = () => ApiError.notFound("Service not found", "SERVICE_NOT_FOUND");

/** A Ministry, and whether the reader leads it. */
const sheetMinistrySelect = (context: ChurchContext) =>
    ({
        id: true,
        name: true,
        leaders: { where: { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } }, select: { id: true }, take: 1 },
    }) satisfies Prisma.MinistrySelect;

/** Whether the reader manages the Ministry's Schedules: its leaders and the Church administrators. */
const managesSchedules = (context: ChurchContext, { leaders }: { leaders: readonly unknown[] }) =>
    can({ ministryRoles: ministryRolesOf(context.churchRoles, leaders.length > 0) }, "ministry:manage-schedules");

const sheetScheduleSelect = (context: ChurchContext) =>
    ({
        publishedPositions: true,
        ministry: { select: sheetMinistrySelect(context) },
        assignments: {
            // Who declined frees the place: it counts as a vacancy
            where: { ...notDeleted, status: { in: ["pending", "confirmed"] } },
            select: { positionId: true, link: { select: { personId: true } } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
    }) satisfies Prisma.ScheduleSelect;
type SheetScheduleRow = Prisma.ScheduleGetPayload<{ select: ReturnType<typeof sheetScheduleSelect> }>;

/** The Schedules a sheet holds: published, of Ministries that still exist (a deleted one's past Schedules are on none). */
const publishedOnSheets = { ...notDeleted, status: "published", ministry: notDeleted } satisfies Prisma.ScheduleWhereInput;
const ministryOrder = [{ ministry: { nameKey: "asc" } }, { ministryId: "asc" }] satisfies Prisma.ScheduleOrderByWithRelationInput[];

/**
 * Each Schedule's Positions as communicated at publication, with the people who hold them now. Someone awaiting Consent
 * is named to those who see their name on that Ministry's Schedule: its managers, and the person.
 */
async function sheetPositions(tx: Tx, context: ChurchContext, schedules: readonly SheetScheduleRow[]): Promise<SheetPosition[][]> {
    const manages = ({ ministry }: SheetScheduleRow) => managesSchedules(context, ministry);
    const peopleOf = (managed: boolean) => {
        const held = schedules.filter((schedule) => manages(schedule) === managed).flatMap(({ assignments }) => assignments);
        const personIds = new Set(held.flatMap(({ link }) => (link ? [link.personId] : [])));
        return schedulePeople(tx, context, [...personIds], { manages: managed, includeContacts: false });
    };
    const managed = await peopleOf(true);
    const others = await peopleOf(false);

    return schedules.map((schedule) => {
        const people = manages(schedule) ? managed : others;
        return publishedPositionsSchema
            .parse(schedule.publishedPositions)
            .map(({ positionId, name, target }) => {
                const holders = schedule.assignments.filter((assignment) => assignment.positionId === positionId);
                return {
                    positionId,
                    name,
                    people: holders.map(({ link }) => {
                        const entry = link && people.get(link.personId);
                        return {
                            person: entry?.person ? { personId: entry.person.personId, name: entry.person.name } : null,
                            awaitingConsent: entry?.awaitingConsent ?? false,
                            removed: !entry,
                        };
                    }),
                    vacancies: Math.max(target - holders.length, 0),
                };
            })
            .filter(({ people, vacancies }) => people.length + vacancies > 0);
    });
}

/**
 * The Unified Schedule of a Service: every Ministry with a Published Schedule, in name order. Whoever may print also
 * learns which Ministries the Service expects have not published; for anyone else a Service with nothing published
 * does not exist, as its plan is not theirs to see.
 */
export async function getUnifiedSchedule(context: ChurchContext, serviceId: string): Promise<UnifiedSchedule> {
    authorize(context, "church:schedules");
    const prints = can(context, "church:print-schedules");
    await reconcileServiceIfOutdated(context, serviceId);
    return db.$transaction(
        async (tx) => {
            const row = await tx.service.findFirst({ where: serviceWhere(context, serviceId), select: serviceSummarySelect });
            if (!row) throw serviceNotFound();
            const schedules = await tx.schedule.findMany({
                where: { ...publishedOnSheets, ...notDeleted, serviceId },
                select: sheetScheduleSelect(context),
                orderBy: ministryOrder,
            });
            if (!opensUnifiedSchedule(context, schedules.length > 0)) throw serviceNotFound();
            const positions = await sheetPositions(tx, context, schedules);
            const service = toServiceSummary(row);
            return {
                service,
                ministries: schedules.map(({ ministry: { id, name } }, index) => ({ ministryId: id, name, positions: positions[index]! })),
                unpublished: prints ? await unpublishedMinistries(tx, context, serviceId) : [],
                canPrint: prints && service.status === "scheduled",
            };
        },
        { isolationLevel: "RepeatableRead" },
    );
}

/** The Ministries planned for a Service with no Published Schedule at it, by name. */
async function unpublishedMinistries(tx: Tx, context: ChurchContext, serviceId: string): Promise<UnifiedSchedule["unpublished"]> {
    const ministries = await tx.ministry.findMany({
        where: {
            churchId: context.church.id,
            ...notDeleted,
            servicePositions: { some: { ...notDeleted, serviceId } },
            schedules: { none: { ...notDeleted, serviceId, status: "published" } },
        },
        select: { id: true, name: true },
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
    });
    return ministries.map(({ id, name }) => ({ ministryId: id, name }));
}

/** The Services of a month (`monthWhere`) with something published, not cancelled, each with its Ministries: one, or all. */
async function publishedMonth(tx: Tx, context: ChurchContext, monthWhere: Prisma.ServiceWhereInput, ministryId?: string) {
    const published = { ...publishedOnSheets, ...(ministryId && { ministryId }) };
    const rows = await tx.service.findMany({
        where: { ...monthWhere, ...notDeleted, cancelledAt: null, schedules: { some: published } },
        select: {
            ...serviceSummarySelect,
            schedules: { where: published, select: sheetScheduleSelect(context), orderBy: ministryOrder },
        },
        orderBy: serviceOrder,
    });
    const schedules = rows.flatMap((row) => row.schedules);
    const positions = await sheetPositions(tx, context, schedules);
    const positionsOf = new Map(schedules.map((schedule, index) => [schedule, positions[index]!]));
    return rows.map((row) => ({
        service: toServiceSummary(row),
        ministries: row.schedules.map((schedule) => ({
            ministryId: schedule.ministry.id,
            name: schedule.ministry.name,
            positions: positionsOf.get(schedule)!,
        })),
    }));
}

/**
 * The Monthly Schedule of a Ministry: its Published Schedules of a month, and the Services still without one. For Church
 * administrators and the Ministry's leaders; to the leader of another one the Ministry is not found.
 */
export async function getMonthlySchedule(context: ChurchContext, query: MonthlyScheduleQuery): Promise<MonthlySchedule> {
    authorize(context, "church:print-schedules");
    const { month, where: monthWhere } = await prepareServiceMonth(context, query.month);
    return db.$transaction(
        async (tx) => {
            const ministry = await tx.ministry.findFirst({
                where: { id: query.ministryId, churchId: context.church.id, ...notDeleted },
                select: sheetMinistrySelect(context),
            });
            if (!ministry || !managesSchedules(context, ministry)) {
                throw ApiError.notFound("Ministry not found", "MINISTRY_NOT_FOUND");
            }
            const published = await publishedMonth(tx, context, monthWhere, ministry.id);
            const unpublished = await tx.service.findMany({
                where: {
                    ...monthWhere,
                    cancelledAt: null,
                    positions: { some: { ...notDeleted, ministryId: ministry.id } },
                    schedules: { none: { ...publishedOnSheets, ministryId: ministry.id } },
                },
                select: serviceSummarySelect,
                orderBy: serviceOrder,
            });
            return {
                month,
                ministry: { ministryId: ministry.id, name: ministry.name },
                // Each holds this Ministry's Schedule and no other
                services: published.map(({ service, ministries }) => ({ service, positions: ministries[0]!.positions })),
                unpublished: unpublished.map((row) => toServiceSummary(row)),
            };
        },
        { isolationLevel: "RepeatableRead" },
    );
}

/**
 * What to know before printing a month's sheets, what is on them and what is not published: of one Ministry, for whoever
 * reads its Monthly Schedule, or of the whole month, for Church administrators.
 */
export async function previewMonthSheets(context: ChurchContext, { month, ministryId }: MonthSheetsQuery): Promise<MonthSheetsPreview> {
    if (ministryId) {
        const { ministry, services, unpublished } = await getMonthlySchedule(context, { month, ministryId });
        return {
            published: services.map(({ service }) => service),
            unpublished: unpublished.map((service) => ({ service, ministries: [ministry] })),
        };
    }
    authorize(context, "church:print-month-schedules");
    const { where: monthWhere } = await prepareServiceMonth(context, month);
    const services = await db.service.findMany({
        where: { ...monthWhere, ...notDeleted, cancelledAt: null },
        select: {
            ...serviceSummarySelect,
            positions: {
                where: { ...notDeleted, ministry: notDeleted },
                select: { ministry: { select: { id: true, name: true } } },
                distinct: ["ministryId"],
                orderBy: [{ ministry: { nameKey: "asc" } }, { ministryId: "asc" }],
            },
            schedules: { where: publishedOnSheets, select: { ministryId: true } },
        },
        orderBy: serviceOrder,
    });
    return {
        published: services.filter(({ schedules }) => schedules.length > 0).map((row) => toServiceSummary(row)),
        unpublished: services.flatMap(({ positions, schedules, ...row }) => {
            const published = new Set(schedules.map(({ ministryId }) => ministryId));
            const ministries = positions
                .filter(({ ministry }) => !published.has(ministry.id))
                .map(({ ministry: { id, name } }) => ({ ministryId: id, name }));
            return ministries.length ? [{ service: toServiceSummary(row), ministries }] : [];
        }),
    };
}

// ── Sheets ───────────────────────────────────────────────────────────────────

/** Sheets a login may generate, of every kind together. */
const SHEET_RATE_LIMIT = { points: 20, duration: 60 };

/** A file name of these parts, in the Church's words, without what some system refuses in one. */
const sheetFileName = (...parts: string[]) =>
    `${parts
        .map((part) =>
            part
                .replace(/[\\/:*?"<>|\p{Cc}]/gu, " ")
                .replace(/\s+/g, " ")
                .trim(),
        )
        .join(" - ")}.pdf`;

const nothingPublished = () => ApiError.conflict("Nothing is published for this sheet", "SCHEDULE_NOTHING_PUBLISHED");

const consumeSheetBudget = (context: ChurchContext) => consumeRateLimit(`schedule-sheets:${context.actor.userId}`, SHEET_RATE_LIMIT);

/**
 * A file of sheets, in the Church's language whoever generates it, and audited, as it takes names out of the app: by what
 * it holds (`of`) and its Ministries' ids, never a name.
 */
async function sheetFile(
    context: ChurchContext,
    {
        kind,
        of,
        ministries,
    }: { kind: "unified" | "monthly"; of: { serviceId: string } | { month: string }; ministries: { ministryId: string }[] },
    nameOf: (labels: SheetLabels) => string[],
    render: (labels: SheetLabels, options: SheetOptions) => Promise<Buffer>,
): Promise<DownloadFile> {
    const labels = await sheetLabels(context.church.defaultLanguage);
    const pdf = await render(labels, { church: context.church, generatedAt: new Date() });
    await audit({
        action: "schedule.sheetGenerated",
        userId: context.actor.userId,
        entity: "schedule",
        churchId: context.church.id,
        metadata: { kind, ...of, ministryIds: ministries.map(({ ministryId }) => ministryId) },
    });
    return downloadOf(pdf, "application/pdf", sheetFileName(...nameOf(labels)));
}

/** The Unified Schedule of a Service to pin on the notice board, for Church administrators and whoever leads any Ministry. */
export async function unifiedScheduleSheet(context: ChurchContext, serviceId: string): Promise<DownloadFile> {
    authorize(context, "church:print-schedules");
    await consumeSheetBudget(context);
    const schedule = await getUnifiedSchedule(context, serviceId);
    const { service, ministries } = schedule;
    if (service.status === "cancelled") {
        throw ApiError.conflict("A cancelled Service has no sheet", "SCHEDULE_SERVICE_CANCELLED");
    }
    if (!ministries.length) throw nothingPublished();
    return sheetFile(
        context,
        { kind: "unified", of: { serviceId }, ministries },
        (labels) => [labels.unifiedSchedule, service.name, service.localDate],
        (...setting) => unifiedSheetsPdf([schedule], ...setting),
    );
}

/** The Monthly Schedule of a Ministry to pin on the notice board, for whoever may read it. */
export async function monthlyScheduleSheet(context: ChurchContext, query: MonthlyScheduleQuery): Promise<DownloadFile> {
    authorize(context, "church:print-schedules");
    await consumeSheetBudget(context);
    const schedule = await getMonthlySchedule(context, query);
    const { month, ministry, services } = schedule;
    if (!services.length) throw nothingPublished();
    return sheetFile(
        context,
        { kind: "monthly", of: { month }, ministries: [ministry] },
        (labels) => [labels.monthlySchedule, ministry.name, month],
        (...setting) => monthlySheetsPdf([schedule], ...setting),
    );
}

/** Everything published in a month and its Ministries, by name, for a Church administrator about to print it all. */
async function wholeMonth(context: ChurchContext, requestedMonth: string) {
    authorize(context, "church:print-month-schedules");
    await consumeSheetBudget(context);
    const { month, where } = await prepareServiceMonth(context, requestedMonth);
    return db.$transaction(
        async (tx) => {
            const services = await publishedMonth(tx, context, where);
            if (!services.length) throw nothingPublished();
            const ministries = await tx.ministry.findMany({
                where: { ...notDeleted, id: { in: services.flatMap((entry) => entry.ministries.map(({ ministryId }) => ministryId)) } },
                select: { id: true, name: true },
                orderBy: [{ nameKey: "asc" }, { id: "asc" }],
            });
            return { month, services, ministries: ministries.map(({ id, name }) => ({ ministryId: id, name })) };
        },
        { isolationLevel: "RepeatableRead" },
    );
}

/** The monthly sheets of every Ministry with something published in the month, in one file. */
export async function everyMinistrySheets(context: ChurchContext, requestedMonth: string): Promise<DownloadFile> {
    const { month, services, ministries } = await wholeMonth(context, requestedMonth);
    const schedules = ministries.map((ministry) => ({
        month,
        ministry,
        services: services.flatMap((entry) =>
            entry.ministries
                .filter(({ ministryId }) => ministryId === ministry.ministryId)
                .map(({ positions }) => ({ service: entry.service, positions })),
        ),
    }));
    return sheetFile(
        context,
        { kind: "monthly", of: { month }, ministries },
        (labels) => [labels.monthlySchedule, labels.everyMinistry, month],
        (...setting) => monthlySheetsPdf(schedules, ...setting),
    );
}

/** The unified sheets of every Service of the month with something published, in one file. */
export async function everyServiceSheets(context: ChurchContext, requestedMonth: string): Promise<DownloadFile> {
    const { month, services, ministries } = await wholeMonth(context, requestedMonth);
    return sheetFile(
        context,
        { kind: "unified", of: { month }, ministries },
        (labels) => [labels.unifiedSchedule, labels.everyService, month],
        (...setting) => unifiedSheetsPdf(services, ...setting),
    );
}

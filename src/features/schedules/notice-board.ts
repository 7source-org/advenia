import { Readable } from "node:stream";
import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { schedulePeople } from "@/features/persons/service";
import { reconcileServiceIfOutdated, serviceSummarySelect, serviceWhere, toServiceSummary } from "@/features/services/service";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { can, ministryRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { consumeRateLimit } from "@/lib/rate-limit";
import { type SheetPosition, type UnifiedSchedule, publishedPositionsSchema } from "./schemas";
import { sheetLabels } from "./sheet-labels";
import { unifiedSheetPdf } from "./sheet-pdf";

// What a notice-board sheet holds: read-only views over Published Schedules, with names only and
// never how each person responded, and their PDFs to print and pin. Nothing is stored.

type Tx = Prisma.TransactionClient;

const serviceNotFound = () => ApiError.notFound("Service not found", "SERVICE_NOT_FOUND");

const sheetScheduleSelect = (context: ChurchContext) =>
    ({
        publishedPositions: true,
        ministry: {
            select: {
                id: true,
                name: true,
                leaders: {
                    where: { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } },
                    select: { id: true },
                    take: 1,
                },
            },
        },
        assignments: {
            // Who declined frees the place: it counts as a vacancy
            where: { ...notDeleted, status: { in: ["pending", "confirmed"] } },
            select: { positionId: true, link: { select: { personId: true } } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
    }) satisfies Prisma.ScheduleSelect;
type SheetScheduleRow = Prisma.ScheduleGetPayload<{ select: ReturnType<typeof sheetScheduleSelect> }>;

/**
 * Each Schedule's Positions as communicated at publication, with the people who hold them now. Someone awaiting Consent
 * is named to those who see their name on that Ministry's Schedule: its managers, and the person.
 */
async function sheetPositions(tx: Tx, context: ChurchContext, schedules: readonly SheetScheduleRow[]): Promise<SheetPosition[][]> {
    const manages = ({ ministry }: SheetScheduleRow) =>
        can({ ministryRoles: ministryRolesOf(context.churchRoles, ministry.leaders.length > 0) }, "ministry:manage-schedules");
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
                // Of Ministries that still exist: a deleted one's past Schedules are not on a sheet
                where: { ...notDeleted, serviceId, status: "published", ministry: notDeleted },
                select: sheetScheduleSelect(context),
                orderBy: [{ ministry: { nameKey: "asc" } }, { ministryId: "asc" }],
            });
            if (!schedules.length && !prints) throw serviceNotFound();
            const positions = await sheetPositions(tx, context, schedules);
            const service = toServiceSummary(row);
            return {
                service,
                ministries: schedules.map(({ ministry }, index) => ({
                    ministryId: ministry.id,
                    name: ministry.name,
                    positions: positions[index]!,
                })),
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

// ── Sheets ───────────────────────────────────────────────────────────────────

/** Sheets a login may generate, of every kind together. */
const SHEET_RATE_LIMIT = { points: 20, duration: 60 };

/** A sheet as a file, sent as an attachment. */
export type SheetFile = { body: ReadableStream; contentType: string; fileName: string };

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

/**
 * The Unified Schedule of a Service to pin on the notice board, for Church administrators and whoever leads any
 * Ministry: in the Church's language, whoever generates it, and audited, as it takes names out of the app.
 */
export async function unifiedScheduleSheet(context: ChurchContext, serviceId: string): Promise<SheetFile> {
    authorize(context, "church:print-schedules");
    await consumeRateLimit(`schedule-sheets:${context.actor.userId}`, SHEET_RATE_LIMIT);
    const schedule = await getUnifiedSchedule(context, serviceId);
    const { service, ministries } = schedule;
    if (service.status === "cancelled") {
        throw ApiError.conflict("A cancelled Service has no sheet", "SCHEDULE_SERVICE_CANCELLED");
    }
    if (!ministries.length) throw ApiError.conflict("Nothing is published for this sheet", "SCHEDULE_NOTHING_PUBLISHED");
    const labels = await sheetLabels(context.church.defaultLanguage);
    const pdf = await unifiedSheetPdf(schedule, labels, { church: context.church, generatedAt: new Date() });
    await audit({
        action: "schedule.sheetGenerated",
        userId: context.actor.userId,
        entity: "schedule",
        churchId: context.church.id,
        metadata: { kind: "unified", serviceId, ministryIds: ministries.map(({ ministryId }) => ministryId) },
    });
    return {
        // The web stream type of node:stream/web and the global one are the same object at runtime
        body: Readable.toWeb(Readable.from([pdf])) as ReadableStream,
        contentType: "application/pdf",
        fileName: sheetFileName(labels.unifiedSchedule, service.name, service.localDate),
    };
}

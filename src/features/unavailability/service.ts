import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { personIdOfLogin, personNotFound } from "@/features/persons/service";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { isTimeZone } from "@/i18n/time-zone";
import { env } from "@/lib/env";
import { recordKeptNotifications, withdrawKeptNotifications } from "@/features/notifications/service";
import { declineRecipientsOf } from "@/features/schedules/responses";
import { communicatedPositionName } from "@/features/schedules/schemas";
import { type HoldingUnavailability, appliesTo } from "./conflicts";
import {
    type AffectedAssignment,
    type CreateUnavailabilityInput,
    type ListUnavailabilitiesQuery,
    type SavedUnavailability,
    type Unavailability,
    type UnavailabilityFields,
    type UnavailabilityRecord,
    type UpdateUnavailabilityInput,
    unavailabilityProblem,
} from "./schemas";

// The unavailability feature: the times a person cannot serve (GLOSSARY.md). The person's own hold in every Church
// where their Link is active; a Church's hold only there. Not logically deleted (ADR 0004, as amended).

const unavailabilitySelect = {
    id: true,
    personId: true,
    linkId: true,
    kind: true,
    startDate: true,
    endDate: true,
    weekday: true,
    startTime: true,
    endTime: true,
    reason: true,
    createdAt: true,
    updatedAt: true,
    link: { select: { churchId: true, church: { select: { name: true } } } },
} satisfies Prisma.UnavailabilitySelect;

type UnavailabilityRow = Prisma.UnavailabilityGetPayload<{ select: typeof unavailabilitySelect }>;
type Tx = Prisma.TransactionClient;

const ORDER = [{ startDate: "asc" }, { id: "asc" }] satisfies Prisma.UnavailabilityOrderByWithRelationInput[];

const dateOf = (value: Date) => value.toISOString().slice(0, 10);
const dbDate = (value: string) => new Date(`${value}T00:00:00Z`);

/** Today's date in the actor's time zone (their preference, else the Instance default). */
async function actorToday(actor: Actor): Promise<string> {
    const login = await db.user.findUnique({ where: { id: actor.userId }, select: { timeZone: true } });
    const timeZone = login?.timeZone && isTimeZone(login.timeZone) ? login.timeZone : env.APP_DEFAULT_TIMEZONE;
    return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
}

const PROBLEM_MESSAGES = {
    UNAVAILABILITY_START_DATE_REQUIRED: "A range of dates needs its start date",
    UNAVAILABILITY_WEEKDAY_REQUIRED: "A weekly Unavailability needs its weekday",
    UNAVAILABILITY_END_BEFORE_START: "The end date can't be before the start date",
    UNAVAILABILITY_HOURS_INCOMPLETE: "Give both the start and the end hour, or neither for all day",
    UNAVAILABILITY_HOURS_ORDER: "The end hour must be after the start hour, on the same day",
} as const;

const fieldsOf = (input: CreateUnavailabilityInput): UnavailabilityFields => ({
    kind: input.kind,
    startDate: input.startDate ?? null,
    endDate: input.endDate ?? null,
    weekday: input.weekday ?? null,
    startTime: input.startTime ?? null,
    endTime: input.endTime ?? null,
});

/**
 * The Unavailability as it will be stored, or a 400 when it doesn't hold together or has already ended (its end date,
 * or a one-day range's day, before today in the actor's time zone). A weekly one holds from `today` when it becomes
 * weekly; otherwise it keeps the day it was recorded.
 */
function storable(fields: UnavailabilityFields, today: string, previous?: { kind: string; startDate: string }) {
    const problem = unavailabilityProblem(fields);
    if (problem) throw ApiError.badRequest(PROBLEM_MESSAGES[problem.code], problem.code);
    const weekly = fields.kind === "weekly";
    const startDate = weekly ? (previous?.kind === "weekly" ? previous.startDate : today) : fields.startDate!;
    const lastDay = fields.endDate ?? (weekly ? null : startDate);
    if (lastDay !== null && lastDay < today) throw ApiError.badRequest("This Unavailability has already ended", "UNAVAILABILITY_ENDED");
    return {
        kind: fields.kind,
        startDate: dbDate(startDate),
        endDate: fields.endDate === null ? null : dbDate(fields.endDate),
        weekday: weekly ? fields.weekday : null,
        startTime: fields.startTime,
        endTime: fields.endTime,
    };
}

/** What the reader may do with one: read its reason, edit and delete it. */
type Reading = { reason: boolean; editable: boolean };

const toUnavailability = (row: UnavailabilityRow, { reason, editable }: Reading): Unavailability => ({
    id: row.id,
    scope: row.link ? "church" : "own",
    church: row.link && { id: row.link.churchId, name: row.link.church.name },
    kind: row.kind,
    startDate: dateOf(row.startDate),
    endDate: row.endDate && dateOf(row.endDate),
    weekday: row.weekday,
    startTime: row.startTime,
    endTime: row.endTime,
    // Omitted, never null, for a reader who may not read it (the Instance administrator)
    ...(reason && { reason: row.reason }),
    editable,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
});

const notFound = () => ApiError.notFound("This Unavailability doesn't exist", "UNAVAILABILITY_NOT_FOUND");

/**
 * Audited with ids and field names only, never dates, hours or the reason. A Church's is audited in that Church (with
 * its Link); the person's own is an account act (no Church).
 */
function auditOf(
    actor: Actor,
    action: "create" | "update" | "delete",
    row: Pick<UnavailabilityRow, "id" | "linkId" | "link">,
    metadata: { fields?: string[] } = {},
) {
    const linkId = row.linkId ?? undefined;
    const entry = { ...(linkId && { linkId }), ...metadata };
    return {
        action: `unavailability.${action}`,
        userId: actor.userId,
        entity: "unavailability",
        entityId: row.id,
        ...(row.link && { churchId: row.link.churchId }),
        ...(Object.keys(entry).length > 0 && { metadata: entry }),
    };
}

const WRITTEN_FIELDS = ["kind", "startDate", "endDate", "weekday", "startTime", "endTime", "reason"] as const;

/** The fields whose stored value differs, in a fixed order. */
const changedFields = (before: UnavailabilityRow, after: Pick<UnavailabilityRow, (typeof WRITTEN_FIELDS)[number]>) =>
    WRITTEN_FIELDS.filter((field) => {
        const [a, b] = [before[field], after[field]];
        return a instanceof Date || b instanceof Date ? a?.valueOf() !== b?.valueOf() : a !== b;
    });

/** A saved row and the Assignments to offer to decline over it (only ever for the person's own). */
type Saved = { row: UnavailabilityRow; affectedAssignments: AffectedAssignment[] };

/** Records one for its owner: the person (their own) or a Link (a Church's). */
async function insert(actor: Actor, owner: { personId: string } | { linkId: string }, input: CreateUnavailabilityInput): Promise<Saved> {
    const today = await actorToday(actor);
    return db.$transaction(async (tx) => {
        const created = await tx.unavailability.create({
            data: { ...owner, ...storable(fieldsOf(input), today), reason: input.reason ?? null },
            select: unavailabilitySelect,
        });
        await audit(auditOf(actor, "create", created), tx);
        return { row: created, affectedAssignments: await offerOver(tx, created, null) };
    });
}

/**
 * Applies the fields sent over the current ones (`null` clears) and checks the result as a new one is checked.
 * `expectedUpdatedAt` (If-Match) makes it fail with 412 when the row changed meanwhile.
 */
async function change(
    actor: Actor,
    current: UnavailabilityRow,
    input: UpdateUnavailabilityInput,
    expectedUpdatedAt?: Date,
): Promise<Saved> {
    const today = await actorToday(actor);
    const before = { kind: current.kind, startDate: dateOf(current.startDate), endDate: current.endDate && dateOf(current.endDate) };
    const merged: UnavailabilityFields = {
        kind: input.kind ?? current.kind,
        // A weekly one's start is the day it was recorded, never a date the person chose: turning it into dates needs one
        startDate: input.startDate !== undefined ? input.startDate : before.kind === "weekly" ? null : before.startDate,
        endDate: input.endDate !== undefined ? input.endDate : before.endDate,
        weekday: input.weekday !== undefined ? input.weekday : current.weekday,
        startTime: input.startTime !== undefined ? input.startTime : current.startTime,
        endTime: input.endTime !== undefined ? input.endTime : current.endTime,
    };
    const next = { ...storable(merged, today, before), reason: input.reason !== undefined ? input.reason : current.reason };
    const fields = changedFields(current, next);
    return db.$transaction(async (tx) => {
        const { count } = await tx.unavailability.updateMany({
            where: { id: current.id, updatedAt: expectedUpdatedAt ?? current.updatedAt },
            // Consecutive versions stay distinct within one millisecond, so a stale If-Match can't match
            data: { ...next, updatedAt: nextUpdatedAt(current.updatedAt) },
        });
        if (!count) throw ApiError.preconditionFailed();
        await audit(auditOf(actor, "update", current, { fields }), tx);
        const changed = await tx.unavailability.findUniqueOrThrow({ where: { id: current.id }, select: unavailabilitySelect });
        return { row: changed, affectedAssignments: await offerOver(tx, changed, current) };
    });
}

const holdingOf = (row: UnavailabilityRow): HoldingUnavailability => ({
    id: row.id,
    kind: row.kind,
    startDate: dateOf(row.startDate),
    endDate: row.endDate && dateOf(row.endDate),
    weekday: row.weekday,
    startTime: row.startTime,
    endTime: row.endTime,
});

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The offer to decline over the person's own Unavailability as just saved (a Church's offers nothing): their published
 * Pending or Confirmed Assignments, in Services neither cancelled nor ended, in every Church where it holds (active
 * Links of active Churches), that it applies to and `before` (the period an edit replaced) did not. In Service order.
 * Each one's Ministry leaders (or the Church administrators) will hear it was kept unless it is declined within their
 * quiet window: recorded here, with the save (ADR 0008).
 */
async function offerOver(tx: Tx, saved: UnavailabilityRow, before: UnavailabilityRow | null): Promise<AffectedAssignment[]> {
    if (!saved.personId) return [];
    const affected = await coveredBy(tx, saved.personId, saved, before ? [holdingOf(before)] : []);
    await recordKept(tx, saved.personId, affected);
    if (before) await withdrawUncovered(tx, saved.personId, before);
    return affected;
}

/**
 * After the person's own `gone` was deleted or edited: their leaders stop waiting to hear of the Assignments it
 * covered that none of theirs covers any longer (deleting, or narrowing, is quiet).
 */
async function withdrawUncovered(tx: Tx, personId: string, gone: UnavailabilityRow) {
    const remaining = await tx.unavailability.findMany({ where: { personId }, select: unavailabilitySelect });
    const uncovered = await coveredBy(tx, personId, gone, remaining.map(holdingOf));
    await withdrawKeptNotifications(
        tx,
        uncovered.map(({ id }) => id),
    );
}

/** Records, per Church, that each affected Assignment's leaders must hear it was kept (never the person themselves). */
async function recordKept(tx: Tx, personId: string, affected: readonly AffectedAssignment[]) {
    const byMinistry = Map.groupBy(affected, ({ church, ministry }) => `${church.id}:${ministry.id}`);
    const entries = new Map<string, { personId: string; assignmentIds: string[] }[]>();
    // A handful of Ministries per save: one recipients read each
    for (const assignments of byMinistry.values()) {
        const { church, ministry } = assignments[0]!;

        // eslint-disable-next-line advenia/no-query-in-loop -- bounded by the handful of Ministries affected by one Unavailability save
        const { recipientPersonIds } = await declineRecipientsOf(tx, church.id, ministry.id);
        const list = entries.get(church.id) ?? [];
        for (const recipient of recipientPersonIds) {
            if (recipient !== personId) list.push({ personId: recipient, assignmentIds: assignments.map(({ id }) => id) });
        }
        entries.set(church.id, list);
    }
    for (const [churchId, list] of entries) {
        // eslint-disable-next-line advenia/no-query-in-loop -- bounded by the Churches affected by one Unavailability save
        await recordKeptNotifications(tx, churchId, list);
    }
}

/** The person's live published Assignments (see `offerOver`) that `saved` covers and none of `except` does. */
async function coveredBy(
    tx: Tx,
    personId: string,
    saved: UnavailabilityRow,
    except: readonly HoldingUnavailability[],
): Promise<AffectedAssignment[]> {
    const after = holdingOf(saved);
    const now = new Date();
    // A Service dated the day before may end after midnight, on a covered day
    const from = dbDate(dateOf(new Date(saved.startDate.getTime() - DAY_MS)));
    const lastDay = after.endDate ?? (after.kind === "dates" ? after.startDate : null);
    const rows = await tx.assignment.findMany({
        where: {
            ...notDeleted,
            status: { in: ["pending", "confirmed"] },
            link: { personId, active: true, church: { active: true, ...notDeleted } },
            schedule: {
                ...notDeleted,
                status: "published",
                ministry: notDeleted,
                service: {
                    ...notDeleted,
                    cancelledAt: null,
                    pausedAt: null,
                    localDate: { gte: dateOf(from), ...(lastDay && { lte: lastDay }) },
                    // Hours under review: not ended until its date has passed everywhere
                    OR: [{ endsAt: { gt: now } }, { endsAt: null, localDate: { gte: dateOf(new Date(now.getTime() - DAY_MS)) } }],
                },
            },
        },
        select: {
            id: true,
            status: true,
            positionId: true,
            link: { select: { church: { select: { id: true, name: true } } } },
            schedule: {
                select: {
                    publishedAt: true,
                    publishedPositions: true,
                    ministry: { select: { id: true, name: true } },
                    service: {
                        select: {
                            id: true,
                            name: true,
                            localDate: true,
                            startTime: true,
                            endTime: true,
                            endsNextDay: true,
                            timeZone: true,
                            startsAt: true,
                            endsAt: true,
                        },
                    },
                },
            },
        },
        orderBy: [
            { schedule: { service: { localDate: "asc" } } },
            { schedule: { service: { startTime: "asc" } } },
            { link: { church: { name: "asc" } } },
            { id: "asc" },
        ],
    });
    return rows.flatMap(({ id, status, positionId, link, schedule }) => {
        const service = {
            ...schedule.service,
            status: "scheduled" as const,
            timeStatus: schedule.service.startsAt && schedule.service.endsAt ? ("resolved" as const) : ("pending" as const),
        };
        if (!appliesTo(after, service) || except.some((other) => appliesTo(other, service))) return [];
        return [
            {
                id,
                church: link!.church,
                ministry: schedule.ministry,
                service: schedule.service,
                position: communicatedPositionName(schedule.publishedPositions, positionId),
                status: status as AffectedAssignment["status"],
                publishedAt: schedule.publishedAt!,
            },
        ];
    });
}

/** Erases one (no history kept: ADR 0004, as amended). */
async function erase(actor: Actor, current: UnavailabilityRow, expectedUpdatedAt?: Date): Promise<void> {
    await db.$transaction(async (tx) => {
        const { count } = await tx.unavailability.deleteMany({
            where: { id: current.id, updatedAt: expectedUpdatedAt ?? current.updatedAt },
        });
        if (!count) throw ApiError.preconditionFailed();
        if (current.personId) await withdrawUncovered(tx, current.personId, current);
        await audit(auditOf(actor, "delete", current), tx);
    });
}

// ── The person's: their own and those a Church recorded for them ─────────────

/**
 * Every Unavailability that applies to the person: their own, and those a Church recorded on a Link of theirs that is
 * active (on an inactive Link one applies nowhere, kept until the Link is reactivated) in an active Church.
 */
const appliesToMe = (personId: string): Prisma.UnavailabilityWhereInput => ({
    OR: [{ personId }, { link: { personId, active: true, church: { active: true, ...notDeleted } } }],
});

/** The person edits all of theirs, the Church's included (with no offer to decline). */
const mine: Reading = { reason: true, editable: true };

export async function listMyUnavailabilities(actor: Actor, query: ListUnavailabilitiesQuery): Promise<Paginated<Unavailability>> {
    const where = appliesToMe(await personIdOfLogin(actor.userId));
    const [rows, total] = await Promise.all([
        db.unavailability.findMany({ where, select: unavailabilitySelect, orderBy: ORDER, ...toPrismaPage(query) }),
        db.unavailability.count({ where }),
    ]);
    return { data: rows.map((row) => toUnavailability(row, mine)), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

/** One that applies to the actor, or a 404 (another person's is never theirs to see). */
async function myRow(actor: Actor, id: string): Promise<UnavailabilityRow> {
    const personId = await personIdOfLogin(actor.userId);
    const row = await db.unavailability.findFirst({ where: { id, ...appliesToMe(personId) }, select: unavailabilitySelect });
    if (!row) throw notFound();
    return row;
}

export async function getMyUnavailability(actor: Actor, id: string): Promise<Unavailability> {
    return toUnavailability(await myRow(actor, id), mine);
}

const savedOf = ({ row, affectedAssignments }: Saved): SavedUnavailability => ({ ...toUnavailability(row, mine), affectedAssignments });

/** Declares one of the person's own, with the published Assignments it covers to offer to decline. */
export async function createMyUnavailability(actor: Actor, input: CreateUnavailabilityInput): Promise<SavedUnavailability> {
    const personId = await personIdOfLogin(actor.userId);
    return savedOf(await insert(actor, { personId }, input));
}

export async function updateMyUnavailability(
    actor: Actor,
    id: string,
    input: UpdateUnavailabilityInput,
    expectedUpdatedAt?: Date,
): Promise<SavedUnavailability> {
    return savedOf(await change(actor, await myRow(actor, id), input, expectedUpdatedAt));
}

export async function deleteMyUnavailability(actor: Actor, id: string, expectedUpdatedAt?: Date): Promise<void> {
    await erase(actor, await myRow(actor, id), expectedUpdatedAt);
}

/** The Churches where the actor's own Unavailabilities hold now (active Links of active Churches), by name. */
export async function churchesWhereMineHold(actor: Actor): Promise<{ id: string; name: string }[]> {
    const links = await db.link.findMany({
        where: { person: { userId: actor.userId }, active: true, church: { active: true, ...notDeleted } },
        select: { church: { select: { id: true, name: true } } },
        orderBy: { church: { name: "asc" } },
    });
    return links.map(({ church }) => church);
}

// ── A Church's, from the Person dialog ───────────────────────────────────────

type PersonLink = { id: string; personId: string; active: boolean };

/** What the reader may do with one Person's Unavailabilities in this Church. */
type Access = { reason: boolean; write: boolean };

/**
 * Who sees a Person's Unavailabilities in a Church, and who records the Church's: its administrators (all); the Instance
 * administrator (the periods, without reasons); the person themselves (from Settings, read here); a Ministry leader
 * for the people serving in or leading a Ministry they lead (records them), and for anyone a Schedule of such a
 * Ministry assigns (reads only). Anyone else gets a 403.
 */
async function accessTo(context: ChurchContext, link: PersonLink): Promise<Access> {
    const access = (await accessToLinks(context, [link])).get(link.id);
    if (!access) throw ApiError.forbidden("Only the leaders of this person's Ministries see their Unavailability", "UNAVAILABILITY_HIDDEN");
    return access;
}

/**
 * The reader's access to each of some people's Unavailability, by Link id, in a fixed number of queries; a Link they
 * may not see is left out.
 */
async function accessToLinks(context: ChurchContext, links: readonly PersonLink[]): Promise<Map<string, Access>> {
    const all = (access: Access) => new Map(links.map(({ id }) => [id, access]));
    if (can(context, "church:manage-unavailability")) return all({ reason: true, write: true });
    if (!can(context, "church:unavailability-reasons")) return all({ reason: false, write: false });
    const result = new Map<string, Access>();
    const others = links.filter(({ id, personId }) => {
        if (context.link?.personId !== personId) return true;
        result.set(id, { reason: true, write: false });
        return false;
    });
    if (!others.length || !context.link) return result;
    const led = await db.ministryLeader.findMany({
        where: { linkId: context.link.id, ...notDeleted, ministry: notDeleted },
        select: { ministryId: true },
    });
    const ministryId = { in: led.map((leadership) => leadership.ministryId) };
    const id = { in: others.map((link) => link.id) };
    const [serving, assigned] = await Promise.all([
        db.link.findMany({
            where: {
                id,
                OR: [
                    { ministryPeople: { some: { ministryId, ...notDeleted } } },
                    { ministryLeaders: { some: { ministryId, ...notDeleted } } },
                ],
            },
            select: { id: true },
        }),
        db.assignment.findMany({
            where: { linkId: id, ...notDeleted, status: { not: "declined" }, schedule: { ministryId, ...notDeleted } },
            select: { linkId: true },
            distinct: ["linkId"],
        }),
    ]);
    for (const { linkId } of assigned) if (linkId) result.set(linkId, { reason: true, write: false });
    for (const link of serving) result.set(link.id, { reason: true, write: true });
    return result;
}

/** The Person's Link in this Church with the reader's access to it, or a 404 when they aren't one of its people. */
async function personInChurch(context: ChurchContext, personId: string): Promise<{ link: PersonLink; access: Access }> {
    authorize(context, "church:unavailability");
    const link = await db.link.findUnique({
        where: { personId_churchId: { personId, churchId: context.church.id } },
        select: { id: true, personId: true, active: true },
    });
    if (!link) throw personNotFound();
    return { link, access: await accessTo(context, link) };
}

/** What holds for the Person in this Church: the Church's (kept on an inactive Link too) and their own while active. */
const inChurch = (link: PersonLink): Prisma.UnavailabilityWhereInput => ({
    OR: [{ linkId: link.id }, ...(link.active ? [{ personId: link.personId }] : [])],
});

const churchReading = (row: UnavailabilityRow, { link, access }: { link: PersonLink; access: Access }): Reading => ({
    reason: access.reason,
    // The person's own are only theirs to change; a Church's only while the Link is active
    editable: access.write && row.linkId !== null && link.active,
});

/** Every Unavailability the reader may see that holds for the Person in this Church, the person's own read-only. */
export async function listChurchUnavailabilities(
    context: ChurchContext,
    personId: string,
    query: ListUnavailabilitiesQuery,
): Promise<Paginated<Unavailability>> {
    const reach = await personInChurch(context, personId);
    const where = inChurch(reach.link);
    const [rows, total] = await Promise.all([
        db.unavailability.findMany({ where, select: unavailabilitySelect, orderBy: ORDER, ...toPrismaPage(query) }),
        db.unavailability.count({ where }),
    ]);
    return {
        data: rows.map((row) => toUnavailability(row, churchReading(row, reach))),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

/**
 * The Unavailabilities behind the Conflicts a reader sees, by id, in the order asked: those holding in this Church (on an
 * active Link) whose person the reader may see under the same rule as the Person dialog, the reason omitted where they
 * may not read it. The rest are left out: the reader then sees the Conflict's kind alone.
 */
export async function readConflictUnavailabilities(context: ChurchContext, ids: readonly string[]): Promise<Unavailability[]> {
    authorize(context, "church:unavailability");
    if (!ids.length) return [];
    const churchId = context.church.id;
    const rows = await db.unavailability.findMany({
        where: {
            id: { in: [...new Set(ids)] },
            OR: [{ link: { churchId, active: true } }, { person: { links: { some: { churchId, active: true } } } }],
        },
        select: unavailabilitySelect,
    });
    const links = await db.link.findMany({
        where: {
            churchId,
            active: true,
            OR: [
                { id: { in: rows.flatMap(({ linkId }) => (linkId ? [linkId] : [])) } },
                { personId: { in: rows.flatMap(({ personId }) => (personId ? [personId] : [])) } },
            ],
        },
        select: { id: true, personId: true, active: true },
    });
    const accessByLink = await accessToLinks(context, links);
    const reaches = new Map(
        links.flatMap((link) => {
            const access = accessByLink.get(link.id);
            return access ? [[link.id, { link, access }] as const] : [];
        }),
    );
    const byId = new Map(
        rows.flatMap((row) => {
            const link = links.find(({ id, personId }) => id === row.linkId || personId === row.personId);
            const reach = link && reaches.get(link.id);
            return reach ? [[row.id, toUnavailability(row, churchReading(row, reach))] as const] : [];
        }),
    );
    return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Whether the reader records the Church's for the Person now (who records for them, on an active Link). */
export async function mayRecordUnavailability(context: ChurchContext, personId: string): Promise<boolean> {
    if (!can(context, "church:record-unavailability")) return false;
    const { link, access } = await personInChurch(context, personId);
    return access.write && link.active;
}

async function churchRow(context: ChurchContext, personId: string, id: string) {
    const reach = await personInChurch(context, personId);
    const row = await db.unavailability.findFirst({ where: { id, ...inChurch(reach.link) }, select: unavailabilitySelect });
    if (!row) throw notFound();
    return { reach, row };
}

export async function getChurchUnavailability(context: ChurchContext, personId: string, id: string): Promise<Unavailability> {
    const { reach, row } = await churchRow(context, personId, id);
    return toUnavailability(row, churchReading(row, reach));
}

/** A write on the Church's: by those who record for the person, on an active Link (awaiting Consent included). */
function assertMayWrite({ link, access }: { link: PersonLink; access: Access }, row?: UnavailabilityRow) {
    if (!access.write)
        throw ApiError.forbidden(
            "Only the Church's administrators and the person's Ministry leaders record it",
            "UNAVAILABILITY_RECORD_FORBIDDEN",
        );
    if (row && row.linkId === null)
        throw ApiError.forbidden("Only the person changes their own Unavailability", "UNAVAILABILITY_PERSON_OWNED");
    if (!link.active) throw ApiError.conflict("This person is inactive in the Church: reactivate them first", "PERSON_INACTIVE");
}

/** Records one for the Person that holds only in this Church. Nothing is declined and nobody is told. */
export async function createChurchUnavailability(
    context: ChurchContext,
    personId: string,
    input: CreateUnavailabilityInput,
): Promise<Unavailability> {
    authorize(context, "church:record-unavailability");
    const reach = await personInChurch(context, personId);
    assertMayWrite(reach);
    const { row } = await insert(context.actor, { linkId: reach.link.id }, input);
    return toUnavailability(row, churchReading(row, reach));
}

export async function updateChurchUnavailability(
    context: ChurchContext,
    personId: string,
    id: string,
    input: UpdateUnavailabilityInput,
    expectedUpdatedAt?: Date,
): Promise<Unavailability> {
    authorize(context, "church:record-unavailability");
    const { reach, row } = await churchRow(context, personId, id);
    assertMayWrite(reach, row);
    const { row: changed } = await change(context.actor, row, input, expectedUpdatedAt);
    return toUnavailability(changed, churchReading(changed, reach));
}

export async function deleteChurchUnavailability(
    context: ChurchContext,
    personId: string,
    id: string,
    expectedUpdatedAt?: Date,
): Promise<void> {
    authorize(context, "church:record-unavailability");
    const { reach, row } = await churchRow(context, personId, id);
    assertMayWrite(reach, row);
    await erase(context.actor, row, expectedUpdatedAt);
}

const recordSelect = {
    id: true,
    kind: true,
    startDate: true,
    endDate: true,
    weekday: true,
    startTime: true,
    endTime: true,
    reason: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.UnavailabilitySelect;

const toRecord = ({
    startDate,
    endDate,
    ...row
}: Prisma.UnavailabilityGetPayload<{ select: typeof recordSelect }>): UnavailabilityRecord => ({
    ...row,
    startDate: dateOf(startDate),
    endDate: endDate && dateOf(endDate),
});

/**
 * For privacy exports, with their reasons: the Unavailabilities each Church recorded for the Person, by Church id, on
 * their Links whether active or not (kept until removal). The person's own are never here. No authorization: the
 * export's entry point proves who may read them.
 */
export async function churchUnavailabilitiesForPrivacy(
    churchIds: readonly string[],
    personId: string,
): Promise<Map<string, UnavailabilityRecord[]>> {
    const rows = await db.unavailability.findMany({
        where: { link: { personId, churchId: { in: [...churchIds] } } },
        select: { ...recordSelect, link: { select: { churchId: true } } },
        orderBy: ORDER,
    });
    const byChurch = new Map<string, UnavailabilityRecord[]>();
    for (const { link, ...row } of rows) {
        const churchId = link!.churchId;
        byChurch.set(churchId, [...(byChurch.get(churchId) ?? []), toRecord(row)]);
    }
    return byChurch;
}

/** For the account export, with their reasons: the login's own Unavailabilities, never a Church's. */
export async function ownUnavailabilitiesForPrivacy(actor: Actor): Promise<UnavailabilityRecord[]> {
    const rows = await db.unavailability.findMany({ where: { person: { userId: actor.userId } }, select: recordSelect, orderBy: ORDER });
    return rows.map(toRecord);
}

/**
 * The daily maintenance task: erases every Unavailability whose last day is before yesterday's UTC date, so it is past
 * in every time zone (a one-day range's last day is its start). Open-ended weekly ones stay. Not audited.
 */
export async function expireUnavailabilities(): Promise<number> {
    const cutoff = dbDate(dateOf(new Date(Date.now() - 24 * 60 * 60 * 1000)));
    const { count } = await db.unavailability.deleteMany({
        where: { OR: [{ endDate: { lt: cutoff } }, { kind: "dates", endDate: null, startDate: { lt: cutoff } }] },
    });
    return count;
}

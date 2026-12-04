import type { Prisma } from "@prisma/client";
import { personIdOfLogin } from "@/features/persons/service";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import {
    type CreateUnavailabilityInput,
    type ListUnavailabilitiesQuery,
    type Unavailability,
    type UnavailabilityFields,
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
} satisfies Prisma.UnavailabilitySelect;

type UnavailabilityRow = Prisma.UnavailabilityGetPayload<{ select: typeof unavailabilitySelect }>;

const dateOf = (value: Date) => value.toISOString().slice(0, 10);
const dbDate = (value: string) => new Date(`${value}T00:00:00Z`);

/** Today's date in the actor's time zone (their preference, else the Instance default). */
async function actorToday(actor: Actor): Promise<string> {
    const login = await db.user.findUnique({ where: { id: actor.userId }, select: { timeZone: true } });
    return new Intl.DateTimeFormat("en-CA", { timeZone: login?.timeZone ?? env.APP_DEFAULT_TIMEZONE }).format(new Date());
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
 * weekly; otherwise it keeps the day it was recorded (`previousStart`).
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

const toUnavailability = (row: UnavailabilityRow): Unavailability => ({
    id: row.id,
    scope: "own",
    church: null,
    kind: row.kind,
    startDate: dateOf(row.startDate),
    endDate: row.endDate && dateOf(row.endDate),
    weekday: row.weekday,
    startTime: row.startTime,
    endTime: row.endTime,
    reason: row.reason,
    editable: true,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
});

export async function listMyUnavailabilities(actor: Actor, query: ListUnavailabilitiesQuery): Promise<Paginated<Unavailability>> {
    const personId = await personIdOfLogin(actor.userId);
    const where = { personId } satisfies Prisma.UnavailabilityWhereInput;
    const [rows, total] = await Promise.all([
        db.unavailability.findMany({
            where,
            select: unavailabilitySelect,
            orderBy: [{ startDate: "asc" }, { id: "asc" }],
            ...toPrismaPage(query),
        }),
        db.unavailability.count({ where }),
    ]);
    return { data: rows.map(toUnavailability), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export async function createMyUnavailability(actor: Actor, input: CreateUnavailabilityInput): Promise<Unavailability> {
    const [personId, today] = await Promise.all([personIdOfLogin(actor.userId), actorToday(actor)]);
    const row = await db.$transaction(async (tx) => {
        const created = await tx.unavailability.create({
            data: { personId, ...storable(fieldsOf(input), today), reason: input.reason ?? null },
            select: unavailabilitySelect,
        });
        await audit(ownAudit(actor, "create", created.id, { kind: created.kind }), tx);
        return created;
    });
    return toUnavailability(row);
}

const notFound = () => ApiError.notFound("This Unavailability doesn't exist", "UNAVAILABILITY_NOT_FOUND");

/** An act on the person's own Unavailability is an account act (no Church). Ids and field names only, never values. */
const ownAudit = (actor: Actor, action: "create" | "update" | "delete", id: string, metadata?: { kind?: string; fields?: string[] }) => ({
    action: `unavailability.${action}`,
    userId: actor.userId,
    entity: "unavailability",
    entityId: id,
    ...(metadata && { metadata }),
});

/** One of the actor's own, or a 404 (another person's is never theirs to see). */
async function ownRow(actor: Actor, id: string): Promise<UnavailabilityRow> {
    const personId = await personIdOfLogin(actor.userId);
    const row = await db.unavailability.findFirst({ where: { id, personId }, select: unavailabilitySelect });
    if (!row) throw notFound();
    return row;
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

export async function getMyUnavailability(actor: Actor, id: string): Promise<Unavailability> {
    return toUnavailability(await ownRow(actor, id));
}

const WRITTEN_FIELDS = ["kind", "startDate", "endDate", "weekday", "startTime", "endTime", "reason"] as const;

/** The fields whose stored value differs, in a fixed order. */
const changedFields = (
    before: UnavailabilityRow,
    after: Omit<UnavailabilityRow, "id" | "personId" | "linkId" | "createdAt" | "updatedAt">,
) =>
    WRITTEN_FIELDS.filter((field) => {
        const [a, b] = [before[field], after[field]];
        return a instanceof Date || b instanceof Date ? a?.valueOf() !== b?.valueOf() : a !== b;
    });

/**
 * Applies the fields sent over the current ones (`null` clears) and checks the result as a new one is checked.
 * `expectedUpdatedAt` (If-Match) makes it fail with 412 when the row changed meanwhile.
 */
export async function updateMyUnavailability(
    actor: Actor,
    id: string,
    input: UpdateUnavailabilityInput,
    expectedUpdatedAt?: Date,
): Promise<Unavailability> {
    const [current, today] = await Promise.all([ownRow(actor, id), actorToday(actor)]);
    const before = toUnavailability(current);
    const merged: UnavailabilityFields = {
        kind: input.kind ?? before.kind,
        startDate: input.startDate !== undefined ? input.startDate : before.startDate,
        endDate: input.endDate !== undefined ? input.endDate : before.endDate,
        weekday: input.weekday !== undefined ? input.weekday : before.weekday,
        startTime: input.startTime !== undefined ? input.startTime : before.startTime,
        endTime: input.endTime !== undefined ? input.endTime : before.endTime,
    };
    const next = { ...storable(merged, today, before), reason: input.reason !== undefined ? input.reason : before.reason };
    const fields = changedFields(current, next);
    const row = await db.$transaction(async (tx) => {
        const { count } = await tx.unavailability.updateMany({
            where: { id, updatedAt: expectedUpdatedAt ?? current.updatedAt },
            data: next,
        });
        if (!count) throw ApiError.preconditionFailed();
        await audit(ownAudit(actor, "update", id, { fields }), tx);
        return tx.unavailability.findUniqueOrThrow({ where: { id }, select: unavailabilitySelect });
    });
    return toUnavailability(row);
}

/** Erases one (no history kept: ADR 0004, as amended). */
export async function deleteMyUnavailability(actor: Actor, id: string, expectedUpdatedAt?: Date): Promise<void> {
    const current = await ownRow(actor, id);
    await db.$transaction(async (tx) => {
        const { count } = await tx.unavailability.deleteMany({ where: { id, updatedAt: expectedUpdatedAt ?? current.updatedAt } });
        if (!count) throw ApiError.preconditionFailed();
        await audit(ownAudit(actor, "delete", id), tx);
    });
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

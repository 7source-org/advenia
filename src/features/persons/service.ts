import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ChurchContext } from "@/features/churches/service";
import { isLocale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, type PaginationQuery, type SortDirection, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";
import { emitEvent } from "@/lib/webhooks";
import {
    type EffectiveIdentity,
    type EmailTakenDetails,
    type ListPersonsQuery,
    type MyPerson,
    PERSON_FILTERS,
    type Person,
    type PersonCounts,
    type PersonCountsQuery,
    type PersonFilter,
    type PossibleDuplicateDetails,
    type RegisterPersonInput,
} from "./schemas";

// The persons feature (ADR 0005): a Person beside every login, and the one place that resolves who a Person is.

type Tx = Prisma.TransactionClient;

// ── Every login has one Person ───────────────────────────────────────────────

/**
 * Creates the Person of a new login. Called by Better Auth's user-creation hook, whichever path created the login
 * (sign-up, the `AUTH_ADMIN_EMAILS` bootstrap, an invitation, a social sign-in); idempotent.
 */
export async function createLoginPerson(userId: string, tx: Tx = db): Promise<string> {
    const { id } = await tx.person.upsert({ where: { userId }, create: { userId }, update: {}, select: { id: true } });
    return id;
}

/** Every login has one Person: a missing one is a bug (a 500), not a client error. */
const missingPerson = (userId: string) => new Error(`The login ${userId} has no Person`);

/** The Person of a login. */
export async function personIdOfLogin(userId: string, tx: Tx = db): Promise<string> {
    const person = await tx.person.findUnique({ where: { userId }, select: { id: true } });
    if (!person) throw missingPerson(userId);
    return person.id;
}

/** Erases a login's Person with its Links and their marks (deleting the login, inside its transaction). */
export async function deleteLoginPerson(userId: string, tx: Tx): Promise<void> {
    // Links and their Ministry leader marks go with it (foreign keys cascade)
    await tx.person.deleteMany({ where: { userId } });
}

/** The caller's own Person, as `GET /api/v1/me` shows it. */
export async function getMyPerson(actor: Actor): Promise<MyPerson> {
    const person = await db.person.findUnique({ where: { userId: actor.userId }, select: { id: true, phone: true, birthDate: true } });
    if (!person) throw missingPerson(actor.userId);
    return { personId: person.id, phone: person.phone, birthDate: person.birthDate?.toISOString().slice(0, 10) ?? null };
}

// ── Effective identity ───────────────────────────────────────────────────────

const personSelect = {
    id: true,
    userId: true,
    name: true,
    email: true,
    language: true,
    phone: true,
    birthDate: true,
} satisfies Prisma.PersonSelect;

const loginSelect = { id: true, name: true, email: true, image: true, locale: true, timeZone: true } satisfies Prisma.UserSelect;

type PersonRow = Prisma.PersonGetPayload<{ select: typeof personSelect }>;
type LoginRow = Prisma.UserGetPayload<{ select: typeof loginSelect }>;

const toIdentity = (person: PersonRow, login: LoginRow | undefined): EffectiveIdentity => {
    const language = login ? login.locale : person.language;
    return {
        personId: person.id,
        userId: person.userId,
        name: login?.name ?? person.name ?? "",
        email: login ? login.email : person.email,
        // The photo of a Person without a login is served by its own route, which comes with registering people
        photo: login ? login.image : null,
        language: isLocale(language) ? language : null,
        timeZone: login?.timeZone ?? null,
        phone: person.phone,
        birthDate: person.birthDate,
    };
};

/**
 * The effective identity of each Person, keyed by Person id, in two queries. Every read of people (lists, Ministry
 * leaders, webhooks) goes through it. Unknown ids are left out.
 */
export async function effectiveIdentities(personIds: readonly string[]): Promise<Map<string, EffectiveIdentity>> {
    if (personIds.length === 0) return new Map();
    const persons = await db.person.findMany({ where: { id: { in: [...new Set(personIds)] } }, select: personSelect });
    const userIds = persons.flatMap(({ userId }) => (userId ? [userId] : []));
    const logins = new Map(
        userIds.length
            ? (await db.user.findMany({ where: { id: { in: userIds } }, select: loginSelect })).map((login) => [login.id, login])
            : [],
    );
    return new Map(persons.map((person) => [person.id, toIdentity(person, person.userId ? logins.get(person.userId) : undefined)]));
}

/**
 * The effective identity of each login's Person, keyed by login id, for readers that hold login ids (the audit log's
 * actors). Deleted logins are left out.
 */
export async function loginIdentities(userIds: readonly string[]): Promise<Map<string, EffectiveIdentity>> {
    if (userIds.length === 0) return new Map();
    const persons = await db.person.findMany({ where: { userId: { in: [...new Set(userIds)] } }, select: { id: true } });
    const identities = await effectiveIdentities(persons.map(({ id }) => id));
    return new Map([...identities.values()].map((identity) => [identity.userId!, identity]));
}

/** One Person's effective identity (null: no such Person). */
export async function effectiveIdentity(personId: string): Promise<EffectiveIdentity | null> {
    return (await effectiveIdentities([personId])).get(personId) ?? null;
}

/**
 * A page of the given Persons that have a login, sorted by name, optionally matching a name (case-insensitive, never
 * the e-mail): who may lead a Ministry, for instance. The name of a login's Person lives on the login, so the page is
 * taken there.
 */
export async function pageOfPersonsWithLogin(
    personIds: readonly string[],
    query: PaginationQuery & { search?: string },
): Promise<Paginated<EffectiveIdentity>> {
    const persons = await db.person.findMany({
        where: { id: { in: [...new Set(personIds)] }, userId: { not: null } },
        select: personSelect,
    });
    const byUser = new Map(persons.map((person) => [person.userId!, person]));
    const where: Prisma.UserWhereInput = {
        id: { in: [...byUser.keys()] },
        ...(query.search && { name: { contains: query.search, mode: "insensitive" } }),
    };
    const [logins, total] = await Promise.all([
        db.user.findMany({ where, select: loginSelect, orderBy: [{ name: "asc" }, { id: "asc" }], ...toPrismaPage(query) }),
        db.user.count({ where }),
    ]);
    return {
        data: logins.map((login) => toIdentity(byUser.get(login.id)!, login)),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

// ── A Church's people ────────────────────────────────────────────────────────

const linkSelect = {
    personId: true,
    active: true,
    churchAdministrator: true,
    churchOffice: true,
    notes: true,
    guest: true,
    guestFrom: true,
    createdAt: true,
    updatedAt: true,
    person: { select: { updatedAt: true } },
} satisfies Prisma.LinkSelect;

type LinkRow = Prisma.LinkGetPayload<{ select: typeof linkSelect }>;

/** What a reader may read of the Church's people, beyond what every reader of the list sees. */
type Visibility = { notes: boolean };

/** The reader's visibility in this Church: notes are its administrators' only (the Instance administrator's not). */
const visibilityOf = (context: ChurchContext): Visibility => ({ notes: can(context, "church:people-notes") });

/** Webhook payloads carry the Church administrator's view without notes. */
const webhookVisibility: Visibility = { notes: false };

const toPerson = (link: LinkRow, identity: EffectiveIdentity, visibility: Visibility): Person => ({
    id: link.personId,
    name: identity.name,
    photo: identity.photo,
    churchOffice: link.churchOffice,
    guest: link.guest,
    guestFrom: link.guestFrom,
    active: link.active,
    phone: identity.phone,
    email: identity.email,
    language: identity.language,
    birthDate: identity.birthDate?.toISOString().slice(0, 10) ?? null,
    hasLogin: identity.userId !== null,
    churchAdministrator: link.churchAdministrator,
    // Omitted, never null, for a reader who may not read them
    ...(visibility.notes && { notes: link.notes }),
    createdAt: link.createdAt,
    // One version for the Person and its Link in this Church
    updatedAt: link.updatedAt > link.person.updatedAt ? link.updatedAt : link.person.updatedAt,
});

/** The given Persons of the Church, in the order given (those without a Link there are left out). */
async function readPersons(churchId: string, personIds: readonly string[], visibility: Visibility): Promise<Person[]> {
    if (personIds.length === 0) return [];
    const [links, identities] = await Promise.all([
        db.link.findMany({ where: { churchId, personId: { in: [...personIds] } }, select: linkSelect }),
        effectiveIdentities(personIds),
    ]);
    const byPerson = new Map(links.map((link) => [link.personId, link]));
    return personIds.flatMap((id) => {
        const link = byPerson.get(id);
        const identity = identities.get(id);
        return link && identity ? [toPerson(link, identity, visibility)] : [];
    });
}

const personNotFound = () => ApiError.notFound("This Person isn't one of the Church's", "PERSON_NOT_FOUND");

/** One Person of the Church (inactive included), as the reader may see them. */
export async function getPerson(context: ChurchContext, personId: string): Promise<Person> {
    authorize(context, "church:people");
    const [person] = await readPersons(context.church.id, [personId], visibilityOf(context));
    if (!person) throw personNotFound();
    return person;
}

// The name of a login's Person lives on the login and that of a Person without one on the Person: the list is
// searched, sorted and paged in SQL on the effective name, then read through the effective identity.

const effectiveName = Prisma.sql`COALESCE(u."name", p."name")`;

const filterCondition: Record<PersonFilter, Prisma.Sql> = {
    active: Prisma.sql`l."active"`,
    guests: Prisma.sql`l."active" AND l."guest"`,
    inactive: Prisma.sql`NOT l."active"`,
};

/** A name search as an ILIKE pattern, its wildcards taken literally. */
const containing = (search: string) => `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

const peopleOf = (churchId: string, search: string | undefined) => Prisma.sql`
    FROM "link" l
    JOIN "person" p ON p."id" = l."personId"
    LEFT JOIN "user" u ON u."id" = p."userId"
    WHERE l."churchId" = ${churchId}
    ${search ? Prisma.sql`AND ${effectiveName} ILIKE ${containing(search)}` : Prisma.empty}`;

const orderBy = (sort: ListPersonsQuery["sort"]) => {
    const [field, direction] = sort.split(":") as ["name" | "createdAt", SortDirection];
    const column = field === "name" ? Prisma.sql`lower(${effectiveName})` : Prisma.sql`l."createdAt"`;
    return Prisma.sql`${column} ${direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`}, l."personId" ASC`;
};

/**
 * The Church's people, with or without a login, in one list: searched by name (never e-mail or phone), filtered
 * (`active` by default, `guests`, `inactive`), sorted and paginated.
 */
export async function listPersons(context: ChurchContext, query: ListPersonsQuery): Promise<Paginated<Person>> {
    authorize(context, "church:people");
    const from = peopleOf(context.church.id, query.search);
    const where = Prisma.sql`AND ${filterCondition[query.filter]}`;
    const { skip, take } = toPrismaPage(query);
    const [rows, [count]] = await Promise.all([
        db.$queryRaw<{ id: string }[]>`
            SELECT l."personId" AS "id" ${from} ${where} ORDER BY ${orderBy(query.sort)} LIMIT ${take} OFFSET ${skip}`,
        db.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS "total" ${from} ${where}`,
    ]);
    const data = await readPersons(
        context.church.id,
        rows.map(({ id }) => id),
        visibilityOf(context),
    );
    return { data, pagination: { page: query.page, pageSize: query.pageSize, total: count?.total ?? 0 } };
}

/** How many people each filter of the list shows, for a search. */
export async function countPersons(context: ChurchContext, query: PersonCountsQuery): Promise<PersonCounts> {
    authorize(context, "church:people");
    const columns = Prisma.join(
        PERSON_FILTERS.map(
            (filter) => Prisma.sql`(COUNT(*) FILTER (WHERE ${filterCondition[filter]}))::int AS ${Prisma.raw(`"${filter}"`)}`,
        ),
    );
    const [counts] = await db.$queryRaw<PersonCounts[]>`SELECT ${columns} ${peopleOf(context.church.id, query.search)}`;
    return counts!;
}

// ── Registering ──────────────────────────────────────────────────────────────

/** Today's calendar date (YYYY-MM-DD) in a time zone. */
const todayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());

/** A birth date is a full date, not in the future (in the Church's time zone) nor more than 120 years ago. */
function birthDateOf(value: string | undefined, timeZone: string): Date | null {
    if (!value) return null;
    const today = todayIn(timeZone);
    const oldest = `${Number(today.slice(0, 4)) - 120}${today.slice(4)}`;
    if (!z.iso.date().safeParse(value).success || value > today || value < oldest) {
        throw ApiError.badRequest("The birth date can't be in the future nor more than 120 years ago", "BIRTH_DATE_INVALID");
    }
    return new Date(`${value}T00:00:00Z`);
}

const blank = (value: string | null | undefined) => value?.trim() || null;

/** The fields of a registration as stored, checked whoever calls (the contract checks shapes for the UI and the API). */
function registrationOf(context: ChurchContext, input: RegisterPersonInput) {
    const name = input.name.trim();
    if (!name) throw ApiError.badRequest("A name is required", "PERSON_NAME_REQUIRED");
    const typedPhone = blank(input.phone);
    const phone = typedPhone && normalizePhone(typedPhone, context.church.country);
    if (typedPhone && !phone) throw ApiError.badRequest("This isn't a valid phone number", "PHONE_INVALID");
    const email = blank(input.email)?.toLowerCase() ?? null;
    if (email && !z.email().safeParse(email).success) throw ApiError.badRequest("This isn't a valid e-mail", "EMAIL_INVALID");
    if (!phone && !email) throw ApiError.badRequest("A phone or an e-mail is required", "CONTACT_REQUIRED");
    const guest = input.guest ?? false;
    return {
        person: {
            name,
            phone,
            email,
            birthDate: birthDateOf(input.birthDate, context.church.timeZone),
            language: input.language ?? null,
        },
        link: {
            guest,
            // "Where from" belongs to the Guest mark
            guestFrom: guest ? blank(input.guestFrom) : null,
            churchOffice: blank(input.churchOffice),
            notes: blank(input.notes),
        },
    };
}

/**
 * No two Persons of the Church share an effective e-mail (a login's counts), inactive Links included. Run under the
 * Church's lock. Another Church's Persons, and logins elsewhere, never conflict (nor hint that they exist).
 */
async function assertEmailFree(tx: Tx, context: ChurchContext, email: string) {
    const login = await tx.user.findUnique({ where: { email }, select: { id: true } });
    const taken = await tx.link.findFirst({
        where: { churchId: context.church.id, person: { OR: [{ email, userId: null }, ...(login ? [{ userId: login.id }] : [])] } },
        select: { personId: true, active: true },
    });
    if (!taken) return;
    const identity = await effectiveIdentity(taken.personId);
    const details: EmailTakenDetails = {
        name: identity?.name ?? "",
        inactive: !taken.active,
        // The shortcut to reactivate them instead, for who may
        ...(can(context, "church:manage-people") && { personId: taken.personId }),
    };
    throw new ApiError(409, "EMAIL_TAKEN", "Another Person of the Church has this e-mail", details);
}

/** A phone already used in the Church (inactive included) only warns, with the names found: a family may share one. */
async function assertPhoneUnused(tx: Tx, churchId: string, phone: string) {
    const links = await tx.link.findMany({ where: { churchId, person: { phone } }, select: { personId: true } });
    if (links.length === 0) return;
    const identities = await effectiveIdentities(links.map(({ personId }) => personId));
    const names = [...identities.values()].map(({ name }) => name).sort((a, b) => a.localeCompare(b));
    const details: PossibleDuplicateDetails = { names };
    throw new ApiError(409, "POSSIBLE_DUPLICATE", "Other Persons of the Church have this phone: confirm to register anyway", details);
}

/**
 * Registers a Person without a login in the Church (its administrators): a name and a phone or an e-mail, with what
 * the Church keeps about them on the Link. Person and Link are created together: the Church owns the Person.
 */
export async function registerPerson(context: ChurchContext, input: RegisterPersonInput): Promise<Person> {
    authorize(context, "church:register-people");
    const { person, link } = registrationOf(context, input);
    if (link.notes) authorize(context, "church:people-notes");
    const { church, actor } = context;

    const personId = await db.$transaction(async (tx) => {
        // One registration at a time per Church: two can't both take an e-mail
        await tx.$executeRaw`SELECT 1 FROM "church" WHERE "id" = ${church.id} FOR UPDATE`;
        if (person.email) await assertEmailFree(tx, context, person.email);
        if (person.phone && !input.confirmDuplicate) await assertPhoneUnused(tx, church.id, person.phone);

        const { id } = await tx.person.create({ data: person, select: { id: true } });
        await tx.link.create({ data: { ...link, personId: id, churchId: church.id } });
        // Field names only: the log is read by administrators and kept longer than the data
        const fields = Object.entries({ ...person, ...link }).flatMap(([field, value]) =>
            value === null || value === false ? [] : [field],
        );
        await audit(
            { action: "person.create", userId: actor.userId, entity: "person", entityId: id, churchId: church.id, metadata: { fields } },
            tx,
        );
        return id;
    });

    const [data] = await readPersons(church.id, [personId], webhookVisibility);
    await emitEvent({ churchId: church.id, type: "person.created", data: data!, personId });
    return getPerson(context, personId);
}

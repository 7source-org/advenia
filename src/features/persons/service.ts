import type { Prisma } from "@prisma/client";
import { isLocale } from "@/i18n/config";
import { type Paginated, type PaginationQuery, toPrismaPage } from "@/lib/api/pagination";
import type { Actor } from "@/lib/auth";
import { db } from "@/lib/db";
import type { EffectiveIdentity, MyPerson } from "./schemas";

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

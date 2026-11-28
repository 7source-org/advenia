import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AVATAR_MAX_BYTES, AVATAR_MAX_SIZE_MB } from "@/features/avatars/schemas";
import { avatarFile, detectImageType } from "@/features/avatars/service";
import type { ChurchContext } from "@/features/churches/service";
import { claimUpload, discardUpload, findClaimableUpload } from "@/features/uploads/service";
import { isLocale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, type PaginationQuery, type SortDirection, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { getLogger } from "@/lib/logger";
import { normalizePhone } from "@/lib/phone";
import { deleteFile, getFile, uploadFile } from "@/lib/storage";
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
    type UpdatePersonInput,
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
    photoKey: true,
    updatedAt: true,
} satisfies Prisma.PersonSelect;

const loginSelect = { id: true, name: true, email: true, image: true, locale: true, timeZone: true } satisfies Prisma.UserSelect;

type PersonRow = Prisma.PersonGetPayload<{ select: typeof personSelect }>;
type LoginRow = Prisma.UserGetPayload<{ select: typeof loginSelect }>;

/** A short, stable fingerprint of a text (the version of a login's picture URL that carries none). */
const fingerprint = (text: string) => [...text].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 7).toString(36);

/** The version of a login's picture: the `v` of its URL (it changes on every upload), or a fingerprint of the URL. */
const versionOfImage = (image: string) => new URL(image, "http://localhost").searchParams.get("v") ?? fingerprint(image);

const toIdentity = (person: PersonRow, login: LoginRow | undefined): EffectiveIdentity => {
    const language = login ? login.locale : person.language;
    return {
        personId: person.id,
        userId: person.userId,
        name: login?.name ?? person.name ?? "",
        email: login ? login.email : person.email,
        photo: login ? login.image : null,
        // A Person's own photo is replaced under the same key: any change of the Person gives it a new version
        photoVersion: login ? login.image && versionOfImage(login.image) : person.photoKey && person.updatedAt.getTime().toString(36),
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
    churchId: true,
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

/**
 * Where a Church's people read a Person's photo: the login's avatar or the Person's own, served by one Church-scoped
 * route; versioned, so a browser caches it until it changes. Null: none (initials stand in).
 */
const photoUrl = (churchId: string, { personId, photoVersion }: EffectiveIdentity) =>
    photoVersion && `/api/v1/churches/${churchId}/persons/${personId}/photo?v=${photoVersion}`;

const toPerson = (link: LinkRow, identity: EffectiveIdentity, visibility: Visibility): Person => ({
    id: link.personId,
    name: identity.name,
    photo: photoUrl(link.churchId, identity),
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

function nameOf(value: string): string {
    const name = value.trim();
    if (!name) throw ApiError.badRequest("A name is required", "PERSON_NAME_REQUIRED");
    return name;
}

/** A phone typed national (read as one of the Church's country) or international, in E.164; blank = none. */
function phoneOf(value: string | null | undefined, country: string): string | null {
    const typed = blank(value);
    if (!typed) return null;
    const phone = normalizePhone(typed, country);
    if (!phone) throw ApiError.badRequest("This isn't a valid phone number", "PHONE_INVALID");
    return phone;
}

/** An e-mail lower-cased; blank = none. */
function emailOf(value: string | null | undefined): string | null {
    const email = blank(value)?.toLowerCase() ?? null;
    if (email && !z.email().safeParse(email).success) throw ApiError.badRequest("This isn't a valid e-mail", "EMAIL_INVALID");
    return email;
}

function assertContact({ phone, email }: { phone: string | null; email: string | null }) {
    if (!phone && !email) throw ApiError.badRequest("A phone or an e-mail is required", "CONTACT_REQUIRED");
}

/** The fields of a registration as stored, checked whoever calls (the contract checks shapes for the UI and the API). */
function registrationOf(context: ChurchContext, input: RegisterPersonInput) {
    const person = {
        name: nameOf(input.name),
        phone: phoneOf(input.phone, context.church.country),
        email: emailOf(input.email),
        birthDate: birthDateOf(input.birthDate, context.church.timeZone),
        language: input.language ?? null,
    };
    assertContact(person);
    const guest = input.guest ?? false;
    return {
        person,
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
async function assertEmailFree(tx: Tx, context: ChurchContext, email: string, exceptPersonId?: string) {
    const login = await tx.user.findUnique({ where: { email }, select: { id: true } });
    const taken = await tx.link.findFirst({
        where: {
            churchId: context.church.id,
            ...(exceptPersonId && { personId: { not: exceptPersonId } }),
            person: { OR: [{ email, userId: null }, ...(login ? [{ userId: login.id }] : [])] },
        },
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
async function assertPhoneUnused(tx: Tx, churchId: string, phone: string, exceptPersonId?: string) {
    const links = await tx.link.findMany({
        where: { churchId, ...(exceptPersonId && { personId: { not: exceptPersonId } }), person: { phone } },
        select: { personId: true },
    });
    if (links.length === 0) return;
    const identities = await effectiveIdentities(links.map(({ personId }) => personId));
    const names = [...identities.values()].map(({ name }) => name).sort((a, b) => a.localeCompare(b));
    const details: PossibleDuplicateDetails = { names };
    throw new ApiError(409, "POSSIBLE_DUPLICATE", "Other Persons of the Church have this phone: confirm to save anyway", details);
}

// ── Photo ────────────────────────────────────────────────────────────────────

/** Where a Person without a login keeps their photo: one key per Person, replaced on every change. */
const personPhotoKey = (personId: string) => `persons/${personId}/photo`;

type Photo = { uploadId: string; bytes: Uint8Array; contentType: string };

/** An upload of the actor's checked as an avatar is (size, then type from the content), to attach as a photo. */
async function photoFrom(actor: Actor, uploadId: string): Promise<Photo> {
    const upload = await findClaimableUpload(actor, uploadId);
    if (upload.size > AVATAR_MAX_BYTES) {
        throw ApiError.badRequest(`The image exceeds the ${AVATAR_MAX_SIZE_MB} MB limit`, "FILE_TOO_LARGE");
    }
    const file = await getFile(upload.key);
    if (!file) throw ApiError.badRequest("Upload not found or already used", "UPLOAD_NOT_CLAIMABLE");
    const bytes = new Uint8Array(await new Response(file.body).arrayBuffer());
    const contentType = detectImageType(bytes);
    if (!contentType) throw ApiError.badRequest("Only PNG, JPEG and WebP images are accepted", "UNSUPPORTED_FILE_TYPE");
    return { uploadId, bytes, contentType };
}

/**
 * Attaches a checked photo to a Person, inside its transaction: claims the upload (so it is never used twice) and
 * stores the image under the Person's key. Returns the key to save.
 */
async function storePhoto(tx: Tx, actor: Actor, personId: string, photo: Photo): Promise<string> {
    await claimUpload(actor, photo.uploadId, tx);
    const key = personPhotoKey(personId);
    await uploadFile({ key, body: photo.bytes, contentType: photo.contentType });
    return key;
}

/** After commit: a storage failure only orphans a file, which is never served. */
const afterCommit = async (work: () => Promise<unknown>, what: string) =>
    work().catch(async (error: unknown) => (await getLogger()).warn({ err: error }, what));

/**
 * A Person's photo, for anyone with an active Link in the Church and the Instance administrator: the login's avatar
 * for a Person with a login, otherwise the Person's own. Inactive Persons included, as the People list shows them.
 */
export async function getPersonPhoto(context: ChurchContext, personId: string) {
    authorize(context, "church:view");
    const link = await db.link.findUnique({
        where: { personId_churchId: { personId, churchId: context.church.id } },
        select: { person: { select: { userId: true, photoKey: true } } },
    });
    if (!link) throw personNotFound();
    const { userId, photoKey } = link.person;
    const file = userId ? await avatarFile(userId) : photoKey ? await getFile(photoKey) : null;
    if (!file) throw ApiError.notFound("This Person has no photo", "PHOTO_NOT_FOUND");
    return file;
}

/** One registration or edit at a time per Church: two can't both take an e-mail, nor both edit from one version. */
const lockChurch = (tx: Tx, churchId: string) => tx.$executeRaw`SELECT 1 FROM "church" WHERE "id" = ${churchId} FOR UPDATE`;

/**
 * Registers a Person without a login in the Church (its administrators): a name and a phone or an e-mail, with what
 * the Church keeps about them on the Link. Person and Link are created together: the Church owns the Person.
 */
export async function registerPerson(context: ChurchContext, input: RegisterPersonInput): Promise<Person> {
    authorize(context, "church:register-people");
    const { person, link } = registrationOf(context, input);
    if (link.notes) authorize(context, "church:people-notes");
    const { church, actor } = context;
    // Checked before the transaction: reading the file takes a storage round trip
    const photo = input.photoUploadId ? await photoFrom(actor, input.photoUploadId) : null;

    const personId = await db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        if (person.email) await assertEmailFree(tx, context, person.email);
        if (person.phone && !input.confirmDuplicate) await assertPhoneUnused(tx, church.id, person.phone);

        const { id } = await tx.person.create({ data: person, select: { id: true } });
        await tx.link.create({ data: { ...link, personId: id, churchId: church.id } });
        if (photo)
            await tx.person.update({ where: { id }, data: { photoKey: await storePhoto(tx, actor, id, photo) }, select: { id: true } });
        // Field names only: the log is read by administrators and kept longer than the data
        const fields = Object.entries({ ...person, ...link, photo }).flatMap(([field, value]) =>
            value === null || value === false ? [] : [field],
        );
        await audit(
            { action: "person.create", userId: actor.userId, entity: "person", entityId: id, churchId: church.id, metadata: { fields } },
            tx,
        );
        return id;
    });
    if (photo) await afterCommit(() => discardUpload(photo.uploadId), "failed to discard a used photo upload");

    const [data] = await readPersons(church.id, [personId], webhookVisibility);
    await emitEvent({ churchId: church.id, type: "person.created", data: data!, personId });
    return getPerson(context, personId);
}

// ── Editing ──────────────────────────────────────────────────────────────────

/** The identity fields of a Person: its own while there is no login, theirs to keep once there is. */
const IDENTITY_FIELDS = ["name", "phone", "email", "birthDate", "language", "photoUploadId"] as const;

const editSelect = {
    guest: true,
    guestFrom: true,
    churchOffice: true,
    notes: true,
    updatedAt: true,
    person: {
        select: { userId: true, name: true, phone: true, email: true, birthDate: true, language: true, photoKey: true, updatedAt: true },
    },
} satisfies Prisma.LinkSelect;

const sameValue = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

/** The fields of `next` whose value differs from `current`'s. */
const changesOf = <T extends Record<string, unknown>>(current: Record<string, unknown>, next: T): Partial<T> =>
    Object.fromEntries(Object.entries(next).filter(([field, value]) => !sameValue(current[field], value))) as Partial<T>;

/**
 * Edits a Person of the Church (its administrators): every field of a Person without a login, with the registration's
 * rules and always keeping a phone or an e-mail; of a login's Person only the Link fields (church office, notes, the
 * Guest mark), since name and contacts are the person's own (`409 PERSON_HAS_LOGIN`). Only the fields sent change.
 * `expectedUpdatedAt` (from If-Match) is the version of the Person and its Link in this Church: 412 when someone else
 * changed either meanwhile.
 */
export async function updatePerson(
    context: ChurchContext,
    personId: string,
    input: UpdatePersonInput,
    expectedUpdatedAt?: Date,
): Promise<Person> {
    authorize(context, "church:manage-people");
    if (input.notes !== undefined) authorize(context, "church:people-notes");
    const { church, actor } = context;
    // Checked before the transaction: reading the file takes a storage round trip
    const photo = input.photoUploadId ? await photoFrom(actor, input.photoUploadId) : null;

    const { changed, photoCleared } = await db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        const current = await tx.link.findUnique({ where: { personId_churchId: { personId, churchId: church.id } }, select: editSelect });
        if (!current) throw personNotFound();
        const version = current.updatedAt > current.person.updatedAt ? current.updatedAt : current.person.updatedAt;
        // The version spans two rows (Person and Link), so it can't be one `updateMany` on `updatedAt` as for a single row:
        // it is compared here, under the Church's lock, which no other edit of the Church passes meanwhile
        if (expectedUpdatedAt && version.getTime() !== expectedUpdatedAt.getTime()) throw ApiError.preconditionFailed();

        const identitySent = IDENTITY_FIELDS.some((field) => input[field] !== undefined);
        if (identitySent && current.person.userId) {
            throw ApiError.conflict(
                "Name, contacts, birth date, language and photo of a Person with a login are their own",
                "PERSON_HAS_LOGIN",
            );
        }
        // A new photo always changes it (the same key holds the new image); clearing changes only a photo there was
        const photoChanged = photo !== null || (input.photoUploadId === null && current.person.photoKey !== null);

        const person = changesOf(current.person, {
            ...(input.name !== undefined && { name: nameOf(input.name) }),
            ...(input.phone !== undefined && { phone: phoneOf(input.phone, church.country) }),
            ...(input.email !== undefined && { email: emailOf(input.email) }),
            ...(input.birthDate !== undefined && { birthDate: birthDateOf(input.birthDate ?? undefined, church.timeZone) }),
            ...(input.language !== undefined && { language: input.language }),
        });
        if (!current.person.userId) {
            assertContact({
                phone: person.phone !== undefined ? person.phone : current.person.phone,
                email: person.email !== undefined ? person.email : current.person.email,
            });
        }
        const guest = input.guest ?? current.guest;
        const link = changesOf(current, {
            guest,
            // "Where from" belongs to the Guest mark: turning it off clears it
            guestFrom: guest ? (input.guestFrom !== undefined ? blank(input.guestFrom) : current.guestFrom) : null,
            ...(input.churchOffice !== undefined && { churchOffice: blank(input.churchOffice) }),
            ...(input.notes !== undefined && { notes: blank(input.notes) }),
        });
        const fields = [...Object.keys(person), ...(photoChanged ? ["photo"] : []), ...Object.keys(link)];
        if (fields.length === 0) return { changed: false, photoCleared: false };

        if (person.email) await assertEmailFree(tx, context, person.email, personId);
        if (person.phone && !input.confirmDuplicate) await assertPhoneUnused(tx, church.id, person.phone, personId);

        const photoKey = photoChanged ? { photoKey: photo ? await storePhoto(tx, actor, personId, photo) : null } : {};
        if (Object.keys(person).length || photoChanged) {
            await tx.person.update({ where: { id: personId }, data: { ...person, ...photoKey }, select: { id: true } });
        }
        if (Object.keys(link).length) {
            await tx.link.update({ where: { personId_churchId: { personId, churchId: church.id } }, data: link, select: { id: true } });
        }
        // Field names only: the log is read by administrators and kept longer than the data
        await audit(
            {
                action: "person.update",
                userId: actor.userId,
                entity: "person",
                entityId: personId,
                churchId: church.id,
                metadata: { fields },
            },
            tx,
        );
        return { changed: true, photoCleared: photoChanged && !photo };
    });
    if (photo) await afterCommit(() => discardUpload(photo.uploadId), "failed to discard a used photo upload");
    if (photoCleared) await afterCommit(() => deleteFile(personPhotoKey(personId)), "failed to delete a cleared photo");

    if (changed) {
        const [data] = await readPersons(church.id, [personId], webhookVisibility);
        await emitEvent({ churchId: church.id, type: "person.updated", data: data!, personId });
    }
    return getPerson(context, personId);
}

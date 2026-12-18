import { clearedRetentionWarning, removalDateOf } from "@/features/privacy/retention-date";
import { consentOf, consentSelect } from "@/features/privacy/consent-state";
import {
    automaticallyRequestConsent,
    recordInvitationConsent,
    getPrivacyPage,
    privacyEmailFooter,
    prepareConsentAfterEdit,
    voidChangedWhatsAppAuthorizations,
    renewConsentAfterEdit,
    renewLoginConsentRecipient,
} from "@/features/privacy/service";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { AvatarType } from "@/features/avatars/schemas";
import {
    assertAvatarSize,
    avatarFile,
    avatarTypeOf,
    deleteAvatarFile,
    storeAvatarFile,
    storedAvatarVersion,
} from "@/features/avatars/service";
import type { ChurchContext } from "@/features/churches/service";
import {
    addServingMarks,
    announceAddedPeople,
    announceEndedLeaderships,
    assertMayAddPeople,
    endLinkLeaderships,
} from "@/features/ministries/service";
import { freeFutureAssignmentsForLinks } from "@/features/schedules/links";
import { voidSwapsForUnavailableLinks } from "@/features/swaps/void";
import { claimUpload, discardUpload, findClaimableUpload } from "@/features/uploads/service";
import { type Locale, isLocale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, type PaginationQuery, type SortDirection, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { type Actor, auth, initialRole } from "@/lib/auth";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/schemas";
import { authorize } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { type EmailJob, queueEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { normalizePhone } from "@/lib/phone";
import { closeAssistant, phoneChanged } from "@/features/assistant/lifecycle";
import { consumeInvitationBudget, consumeRateLimit } from "@/lib/rate-limit";
import { deleteFile, getFile, listFiles, uploadFile } from "@/lib/storage";
import { emitEvent } from "@/lib/webhooks";
import type { WebhookEventType } from "@/lib/webhooks/events";
import {
    type Guardian,
    type AcceptInvitationInput,
    DEACTIVATION_CAUSES,
    type DeactivationCause,
    type EffectiveIdentity,
    type EmailChangeInput,
    type EmailChangeTakenDetails,
    type EmailTakenDetails,
    type InvitationAcceptance,
    type InvitationDetails,
    INVITATION_DAYS,
    type LastChurchAdministratorDetails,
    type ListPersonsQuery,
    type MyPerson,
    type MyProfile,
    PERSON_FILTERS,
    type Person,
    type PersonCounts,
    type PersonCountsQuery,
    type PersonFilter,
    type PersonInvitation,
    type PersonMinistry,
    personMinistrySchema,
    type PossibleDuplicateDetails,
    type RegisterPersonInput,
    type SendInvitationInput,
    type UpdatePersonInput,
    type UpdateProfileInput,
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

/**
 * Before a login is deleted (in its transaction): locks every Church its Person has a Link in and refuses with
 * `409 LAST_CHURCH_ADMINISTRATOR`, naming the Churches (not deleted; deactivated ones count, as they may be
 * reactivated), while the person is the last active administrator of any. Returns the Person and those Churches, for
 * the privacy service to remove each Link; null: the login has no Person (a bug elsewhere, nothing to remove).
 */
export async function lockLoginForDeletion(userId: string, tx: Tx): Promise<{ personId: string; churchIds: string[] } | null> {
    const person = await tx.person.findUnique({ where: { userId }, select: { id: true } });
    if (!person) return null;
    // Every Church of the person at once, in id order, so two deletions sharing Churches never wait on each other
    await tx.$executeRaw`SELECT 1 FROM "church" WHERE "id" IN (SELECT "churchId" FROM "link" WHERE "personId" = ${person.id}) ORDER BY "id" FOR UPDATE`;

    const links = await tx.link.findMany({
        where: { personId: person.id },
        select: { churchId: true, active: true, churchAdministrator: true, church: { select: { name: true, deletedAt: true } } },
        orderBy: [{ church: { name: "asc" } }, { churchId: "asc" }],
    });
    const administered = links.filter(({ active, churchAdministrator, church }) => active && churchAdministrator && !church.deletedAt);
    const others = await tx.link.groupBy({
        by: ["churchId"],
        where: {
            churchId: { in: administered.map(({ churchId }) => churchId) },
            personId: { not: person.id },
            active: true,
            churchAdministrator: true,
        },
    });
    const covered = new Set(others.map(({ churchId }) => churchId));
    const lastAdministratorOf = administered.filter(({ churchId }) => !covered.has(churchId)).map(({ church }) => church.name);
    if (lastAdministratorOf.length) {
        const details: LastChurchAdministratorDetails = { churches: lastAdministratorOf };
        throw new ApiError(409, "LAST_CHURCH_ADMINISTRATOR", "The person is the last active administrator of these Churches", details);
    }
    return { personId: person.id, churchIds: links.map(({ churchId }) => churchId) };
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
    receiveReminders: true,
    receiveEmail: true,
    receiveWhatsApp: true,
} satisfies Prisma.PersonSelect;

const loginSelect = { id: true, name: true, email: true, image: true, locale: true, timeZone: true } satisfies Prisma.UserSelect;

type PersonRow = Prisma.PersonGetPayload<{ select: typeof personSelect }>;
type LoginRow = Prisma.UserGetPayload<{ select: typeof loginSelect }>;

/** Each photo of a Person without a login is stored under a key of its own, whose last part is the photo's version. */
const photoVersionOf = (key: string) => key.slice(key.lastIndexOf("/") + 1);

const toIdentity = (person: PersonRow, login: LoginRow | undefined): EffectiveIdentity => {
    const language = login ? login.locale : person.language;
    return {
        personId: person.id,
        userId: person.userId,
        name: login?.name ?? person.name ?? "",
        email: login ? login.email : person.email,
        photo: login ? login.image : null,
        photoVersion: login ? storedAvatarVersion(login.id, login.image) : person.photoKey && photoVersionOf(person.photoKey),
        language: isLocale(language) ? language : null,
        receiveReminders: person.receiveReminders,
        receiveEmail: person.receiveEmail ?? !!(login ? login.email : person.email),
        receiveWhatsApp: person.receiveWhatsApp,
        timeZone: login?.timeZone ?? null,
        phone: person.phone,
        birthDate: person.birthDate,
    };
};

/**
 * The effective identity of each Person, keyed by Person id, in two queries. Every read of people (lists, Ministry
 * leaders, webhooks) goes through it. Unknown ids are left out.
 */
export async function effectiveIdentities(personIds: readonly string[], tx: Tx = db): Promise<Map<string, EffectiveIdentity>> {
    if (personIds.length === 0) return new Map();
    const persons = await tx.person.findMany({ where: { id: { in: [...new Set(personIds)] } }, select: personSelect });
    const userIds = persons.flatMap(({ userId }) => (userId ? [userId] : []));
    const logins = new Map(
        userIds.length
            ? (await tx.user.findMany({ where: { id: { in: userIds } }, select: loginSelect })).map((login) => [login.id, login])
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

/**
 * The effective name of each Person, keyed by Person id, reading only the names (the login's or the Person's own):
 * for readers that show no more, such as the audit log. Unknown ids are left out.
 */
export async function effectiveNames(personIds: readonly string[], tx: Tx = db): Promise<Map<string, string>> {
    if (personIds.length === 0) return new Map();
    const persons = await tx.person.findMany({
        where: { id: { in: [...new Set(personIds)] } },
        select: { id: true, name: true, userId: true },
    });
    const userIds = persons.flatMap(({ userId }) => (userId ? [userId] : []));
    const logins = new Map(
        userIds.length
            ? (await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map(({ id, name }) => [
                  id,
                  name,
              ])
            : [],
    );
    return new Map(persons.map(({ id, name, userId }) => [id, (userId ? logins.get(userId) : name) ?? ""]));
}

/** One Person's effective identity (null: no such Person). */
export async function effectiveIdentity(personId: string, tx: Tx = db): Promise<EffectiveIdentity | null> {
    return (await effectiveIdentities([personId], tx)).get(personId) ?? null;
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

/**
 * A page of the given Persons, with or without a login, sorted by their effective name and optionally matching a name
 * (case-insensitive, never the e-mail): who serves in a Ministry, for instance. Unknown ids are left out.
 */
export async function pageOfPersons(
    personIds: readonly string[],
    query: PaginationQuery & { search?: string },
): Promise<Paginated<EffectiveIdentity>> {
    const ids = [...new Set(personIds)];
    const empty = { data: [], pagination: { page: query.page, pageSize: query.pageSize, total: 0 } };
    if (ids.length === 0) return empty;
    const from = Prisma.sql`
        FROM "person" p
        LEFT JOIN "user" u ON u."id" = p."userId"
        WHERE p."id" = ANY(${ids}::text[])
        ${query.search ? Prisma.sql`AND ${effectiveName} ILIKE ${containing(query.search)}` : Prisma.empty}`;
    const { skip, take } = toPrismaPage(query);
    const [rows, [count]] = await Promise.all([
        db.$queryRaw<{ id: string }[]>`
            SELECT p."id" ${from} ORDER BY lower(${effectiveName}) ASC, p."id" ASC LIMIT ${take} OFFSET ${skip}`,
        db.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS "total" ${from}`,
    ]);
    const identities = await effectiveIdentities(rows.map(({ id }) => id));
    return {
        data: rows.flatMap(({ id }) => identities.get(id) ?? []),
        pagination: { page: query.page, pageSize: query.pageSize, total: count?.total ?? 0 },
    };
}

// ── A Church's people ────────────────────────────────────────────────────────

const ministryChipSelect = { id: true, name: true, nameKey: true, color: true } satisfies Prisma.MinistrySelect;

/** The Ministries a Link serves in or leads, in name order (as the Ministries list sorts them). */
function ministriesOf(link: Pick<LinkRow, "ministryPeople" | "ministryLeaders">): PersonMinistry[] {
    type Entry = { id: string; name: string; nameKey: string; color: string; serving: boolean; leader: boolean };
    const byId = new Map<string, Entry>();
    const mark = ({ ministry }: { ministry: { id: string; name: string; nameKey: string; color: string } }, as: "serving" | "leader") => {
        const entry = byId.get(ministry.id) ?? { ...ministry, serving: false, leader: false };
        byId.set(ministry.id, { ...entry, [as]: true });
    };
    for (const serving of link.ministryPeople) mark(serving, "serving");
    for (const leading of link.ministryLeaders) mark(leading, "leader");
    return (
        [...byId.values()]
            .toSorted((a, b) => (a.nameKey < b.nameKey ? -1 : a.nameKey > b.nameKey ? 1 : a.id.localeCompare(b.id)))
            // The database stores the colour as text: anything outside the palette is a bug, not data to pass on
            .map(({ id, name, color, serving, leader }) => ({
                id,
                name,
                color: personMinistrySchema.shape.color.parse(color),
                serving,
                leader,
            }))
    );
}

const linkSelect = {
    ...consentSelect,
    personId: true,
    churchId: true,
    active: true,
    deactivatedAt: true,
    retentionWarnedAt: true,
    retentionWarningId: true,
    retentionWarningPending: true,
    church: { select: { retentionMonths: true } },
    deactivationCause: true,
    churchAdministrator: true,
    lastUsedAt: true,
    guardianName: true,
    guardianPhone: true,
    guardianEmail: true,
    churchOffice: true,
    notes: true,
    guest: true,
    guestFrom: true,
    createdAt: true,
    updatedAt: true,
    person: { select: { updatedAt: true, _count: { select: { unavailabilities: true } } } },
    _count: { select: { unavailabilities: true } },
    // The Ministries (not deleted) it serves in and leads, for the chips
    ministryPeople: { where: { ...notDeleted, ministry: notDeleted }, select: { ministry: { select: ministryChipSelect } } },
    ministryLeaders: { where: { ...notDeleted, ministry: notDeleted }, select: { ministry: { select: ministryChipSelect } } },
} satisfies Prisma.LinkSelect;

type LinkRow = Prisma.LinkGetPayload<{ select: typeof linkSelect }>;

/**
 * What a reader may read of the Church's people, beyond what every reader of the list sees (id, name, photo, church
 * office, Guest and "where from", active, Ministries).
 */
type Visibility = {
    /** The private notes: the Church's administrators only (the Instance administrator's not) */
    notes: boolean;
    /** Everyone's contacts, birth date, login state, administrator role, last used and Invitation, inactive people too */
    details: boolean;
    /**
     * Without `details` (a Ministry leader): the Ministries they lead, whose people (serving or leading) they reach with
     * contacts and language, inactive ones included; and their own Person, whose contacts they see too
     */
    ledMinistryIds: readonly string[];
    ownPersonId: string | null;
    /** Whether the reader may see Unavailability counts (never a webhook payload: no Unavailability data leaves) */
    unavailability: boolean;
};

/** The reader's visibility in this Church, resolved from the Ministries they lead. */
async function visibilityOf(context: ChurchContext, tx: Tx = db): Promise<Visibility> {
    const details = can(context, "church:people-details");
    const leaderships =
        details || !context.link
            ? []
            : await tx.ministryLeader.findMany({
                  where: { linkId: context.link.id, ...notDeleted, ministry: notDeleted },
                  select: { ministryId: true },
              });
    return {
        notes: can(context, "church:people-notes"),
        details,
        ledMinistryIds: leaderships.map(({ ministryId }) => ministryId),
        ownPersonId: context.link?.personId ?? null,
        unavailability: true,
    };
}

/** Webhook payloads carry the Church administrator's view without notes. */
const webhookVisibility: Visibility = { notes: false, details: true, ledMinistryIds: [], ownPersonId: null, unavailability: false };

/** The Link serves in or leads one of the Ministries the reader leads. */
const inLedMinistry = (link: Pick<LinkRow, "ministryPeople" | "ministryLeaders">, { ledMinistryIds }: Visibility) =>
    [...link.ministryPeople, ...link.ministryLeaders].some(({ ministry }) => ledMinistryIds.includes(ministry.id));

/** Whether the reader sees this Person's contacts (and language). */
const seesContacts = (link: Pick<LinkRow, "personId" | "ministryPeople" | "ministryLeaders">, visibility: Visibility) =>
    visibility.details || link.personId === visibility.ownPersonId || inLedMinistry(link, visibility);

/** Whether the reader reaches this Person at all: a leader reaches inactive people only from the Ministries they lead. */
const reaches = (link: LinkRow, visibility: Visibility) => visibility.details || link.active || inLedMinistry(link, visibility);

/**
 * Where a Church's people see a Person's photo: the login's avatar or the Person's own, served by one Church-scoped
 * route, versioned so a browser caches it until it changes. A social sign-in's picture lives elsewhere: its own URL.
 * Null: none (initials stand in).
 */
export const photoUrl = (churchId: string, { personId, photo, photoVersion }: EffectiveIdentity) =>
    photoVersion ? `/api/v1/churches/${churchId}/persons/${personId}/photo?v=${photoVersion}` : photo;

const toPerson = (link: LinkRow, identity: EffectiveIdentity, invitation: InvitationRow | undefined, visibility: Visibility): Person => ({
    ...(seesContacts(link, visibility) && {
        consent: visibility.details
            ? consentOf(link)
            : { state: consentOf(link).state, sentAt: link.consentSentAt, expiresAt: link.consentExpiresAt },
    }),
    minor: link.guardianName !== null,
    ...(visibility.details ? { guardian: guardianOf(link) } : {}),
    id: link.personId,
    name: identity.name,
    photo: photoUrl(link.churchId, identity),
    churchOffice: link.churchOffice,
    guest: link.guest,
    guestFrom: link.guestFrom,
    active: link.active,
    // Omitted, never null, for a reader who may not read them
    ...(seesContacts(link, visibility) && { phone: identity.phone, email: identity.email, language: identity.language }),
    ...(visibility.details && {
        birthDate: identity.birthDate?.toISOString().slice(0, 10) ?? null,
        hasLogin: identity.userId !== null,
        receiveReminders: identity.receiveReminders,
        churchAdministrator: link.churchAdministrator,
        lastUsedAt: link.lastUsedAt,
        ...(visibility.notes && { removalDate: removalDateOf(link, link.church.retentionMonths) }),
        deactivatedAt: link.deactivatedAt,
        // The database checks the cause is a known one: anything else is a bug, not data to pass on
        deactivationCause: link.deactivationCause === null ? null : z.enum(DEACTIVATION_CAUSES).parse(link.deactivationCause),
        invitation: invitation ? toInvitation(invitation) : null,
    }),
    ...(visibility.notes && { notes: link.notes }),
    ministries: ministriesOf(link),
    // Those who read the person's contacts read their Unavailabilities: the Church's always, their own where they hold
    ...(visibility.unavailability &&
        seesContacts(link, visibility) && {
            unavailabilityCount: link._count.unavailabilities + (link.active ? link.person._count.unavailabilities : 0),
        }),
    createdAt: link.createdAt,
    // One version for the Person and its Link in this Church
    updatedAt: link.updatedAt > link.person.updatedAt ? link.updatedAt : link.person.updatedAt,
});

/** The given Persons of the Church the reader reaches, in the order given (those without a Link there are left out). */
async function readPersons(churchId: string, personIds: readonly string[], visibility: Visibility): Promise<Person[]> {
    if (personIds.length === 0) return [];
    const [links, identities, invitations] = await Promise.all([
        db.link.findMany({ where: { churchId, personId: { in: [...personIds] } }, select: linkSelect }),
        effectiveIdentities(personIds),
        db.invitation.findMany({ where: { churchId, personId: { in: [...personIds] } }, select: invitationSelect }),
    ]);
    const byPerson = new Map(links.map((link) => [link.personId, link]));
    const invitationOf = new Map(invitations.map((invitation) => [invitation.personId, invitation]));
    return personIds.flatMap((id) => {
        const link = byPerson.get(id);
        const identity = identities.get(id);
        return link && identity && reaches(link, visibility) ? [toPerson(link, identity, invitationOf.get(id), visibility)] : [];
    });
}

export const personNotFound = () => ApiError.notFound("This Person isn't one of the Church's", "PERSON_NOT_FOUND");

/** One Person of the Church (inactive included), as the reader may see them. */
export async function getPerson(context: ChurchContext, personId: string): Promise<Person> {
    authorize(context, "church:people");
    const [person] = await readPersons(context.church.id, [personId], await visibilityOf(context));
    if (!person) throw personNotFound();
    return person;
}

// The name of a login's Person lives on the login and that of a Person without one on the Person: the list is
// searched, sorted and paged in SQL on the effective name, then read through the effective identity.

const effectiveName = Prisma.sql`COALESCE(u."name", p."name")`;

const filterCondition: Record<PersonFilter, Prisma.Sql> = {
    active: Prisma.sql`l."active"`,
    guests: Prisma.sql`l."active" AND l."guest"`,
    invitation: Prisma.sql`l."active" AND EXISTS (
        SELECT 1 FROM "invitation" i WHERE i."personId" = l."personId" AND i."churchId" = l."churchId")`,
    "no-ministry": Prisma.sql`l."active" AND NOT ${inMinistry(Prisma.empty)}`,
    inactive: Prisma.sql`NOT l."active"`,
    "removal-scheduled": Prisma.sql`NOT l."active" AND l."retentionWarnedAt" IS NOT NULL AND l."retentionWarningId" IS NOT NULL AND cardinality(l."retentionWarningPending") = 0 AND EXISTS (SELECT 1 FROM "church" c WHERE c."id" = l."churchId" AND c."retentionMonths" IS NOT NULL AND c."deletedAt" IS NULL)`,
    "consent-pending": Prisma.sql`l."active" AND l."consentState" IN ('notRequested', 'pending')`,
};

/** Consent filters count only people whose consent is visible to this reader. */
function personFilterCondition(filter: PersonFilter, visibility: Visibility): Prisma.Sql {
    if (filter !== "consent-pending" || visibility.details) return filterCondition[filter];
    const led = visibility.ledMinistryIds.length
        ? inMinistry(Prisma.sql`AND m."id" IN (${Prisma.join(visibility.ledMinistryIds)})`)
        : Prisma.sql`FALSE`;
    return Prisma.sql`${filterCondition[filter]} AND (l."personId" = ${visibility.ownPersonId} OR ${led})`;
}

/** The Link serves in or leads a Ministry not deleted (this one, when `ministry` narrows it). */
function inMinistry(ministry: Prisma.Sql) {
    const marks = (table: string) => Prisma.sql`EXISTS (
        SELECT 1 FROM ${Prisma.raw(`"${table}"`)} mark JOIN "ministry" m ON m."id" = mark."ministryId"
        WHERE mark."linkId" = l."id" AND mark."deletedAt" IS NULL AND m."deletedAt" IS NULL ${ministry})`;
    return Prisma.sql`(${marks("ministryPerson")} OR ${marks("ministryLeader")})`;
}

/** A name search as an ILIKE pattern, its wildcards taken literally. */
const containing = (search: string) => `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** In SQL, `reaches`: without details, inactive people only from the Ministries the reader leads. */
const reachOf = (visibility: Visibility) =>
    visibility.details
        ? Prisma.empty
        : Prisma.sql`AND (l."active" OR ${
              visibility.ledMinistryIds.length > 0
                  ? inMinistry(Prisma.sql`AND m."id" IN (${Prisma.join(visibility.ledMinistryIds)})`)
                  : Prisma.sql`FALSE`
          })`;

const peopleOf = (churchId: string, visibility: Visibility, { search, ministryId }: { search?: string; ministryId?: string }) => Prisma.sql`
    FROM "link" l
    JOIN "person" p ON p."id" = l."personId"
    LEFT JOIN "user" u ON u."id" = p."userId"
    WHERE l."churchId" = ${churchId}
    ${reachOf(visibility)}
    ${search ? Prisma.sql`AND ${effectiveName} ILIKE ${containing(search)}` : Prisma.empty}
    ${ministryId ? Prisma.sql`AND ${inMinistry(Prisma.sql`AND m."id" = ${ministryId}`)}` : Prisma.empty}`;

const orderBy = (sort: ListPersonsQuery["sort"]) => {
    const [field, direction] = sort.split(":") as ["name" | "createdAt", SortDirection];
    const column = field === "name" ? Prisma.sql`lower(${effectiveName})` : Prisma.sql`l."createdAt"`;
    return Prisma.sql`${column} ${direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`}, l."personId" ASC`;
};

/**
 * The Church's people, with or without a login, in one list: searched by name (never e-mail or phone), filtered
 * (`active` by default, `guests`, `invitation`, `no-ministry`, `inactive`) and by a Ministry they serve in or lead,
 * sorted and paginated.
 */
export async function listPersons(context: ChurchContext, query: ListPersonsQuery): Promise<Paginated<Person>> {
    authorize(context, "church:people");
    // Invitations are read with the details
    if (query.filter === "removal-scheduled") authorize(context, "church:manage-people");
    if (!filtersOf(context).includes(query.filter)) authorize(context, "church:people-details");
    const visibility = await visibilityOf(context);
    const from = peopleOf(context.church.id, visibility, query);
    const where = Prisma.sql`AND ${personFilterCondition(query.filter, visibility)}`;
    const { skip, take } = toPrismaPage(query);
    const [rows, [count]] = await Promise.all([
        db.$queryRaw<{ id: string }[]>`
            SELECT l."personId" AS "id" ${from} ${where} ORDER BY ${orderBy(query.sort)} LIMIT ${take} OFFSET ${skip}`,
        db.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS "total" ${from} ${where}`,
    ]);
    const data = await readPersons(
        context.church.id,
        rows.map(({ id }) => id),
        visibility,
    );
    return { data, pagination: { page: query.page, pageSize: query.pageSize, total: count?.total ?? 0 } };
}

type SchedulePerson = {
    person: { personId: string; name: string; photo: string | null; email?: string | null; phone?: string | null } | null;
    awaitingConsent: boolean;
};

const ministryServing = (ministryId: string) => Prisma.sql`EXISTS (
    SELECT 1 FROM "ministryPerson" serving WHERE serving."linkId" = l."id"
    AND serving."ministryId" = ${ministryId} AND serving."deletedAt" IS NULL)`;

const ministryPositionQualified = (ministryId: string, positionId: string) => Prisma.sql`EXISTS (
    SELECT 1 FROM "ministryPerson" qualified WHERE qualified."linkId" = l."id"
    AND qualified."ministryId" = ${ministryId} AND qualified."deletedAt" IS NULL
    AND (qualified."allPositions" = true OR EXISTS (
        SELECT 1 FROM "ministryPersonPosition" selected
        WHERE selected."ministryPersonId" = qualified."id" AND selected."positionId" = ${positionId}
    )))`;

/**
 * Select active Church Links with effective names: everyone but the people whose ids are in `listedLast` first, then
 * (when `qualifiedPositionId` is an active explicit Position) people qualified for that Position, then other people
 * who serve in the chosen Ministry, then non-Ministry people, then by name.
 */
export async function pageOfSchedulePeople(
    tx: Tx,
    context: ChurchContext,
    ministryId: string,
    query: { search?: string; page: number; pageSize: number },
    listedLast: readonly string[] = [],
    qualifiedPositionId: string | null = null,
) {
    authorize(context, "church:people");
    const visibility = await visibilityOf(context, tx);
    const from = Prisma.sql`${peopleOf(context.church.id, visibility, { search: query.search })} AND l."active"`;
    const { skip, take } = toPrismaPage(query);
    const qualified = qualifiedPositionId ? ministryPositionQualified(ministryId, qualifiedPositionId) : Prisma.sql`false`;
    const rows = await tx.$queryRaw<{ id: string; serving: boolean }[]>`
        SELECT l."personId" AS "id", ${ministryServing(ministryId)} AS "serving", ${qualified} AS "qualified"
        ${from} ORDER BY (l."personId" = ANY(${[...listedLast]}::text[])) ASC, "qualified" DESC, "serving" DESC, ${orderBy("name:asc")}
        LIMIT ${take} OFFSET ${skip}`;
    const [count] = await tx.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS "total" ${from}`;
    const people = await readSchedulePeople(
        tx,
        context,
        rows.map(({ id }) => id),
        visibility,
        true,
    );
    return {
        data: rows.flatMap(({ id, serving }) => {
            const result = people.get(id);
            return result?.person ? [{ ...result.person, serving }] : [];
        }),
        pagination: { page: query.page, pageSize: query.pageSize, total: count?.total ?? 0 },
    };
}

/**
 * Names and permitted contacts for people in a Schedule. General views omit contacts, and when Require consent is
 * enabled only the Person themselves, responsible Ministry leaders and Church administrators see an awaiting-consent name.
 */
export async function schedulePeople(
    tx: Tx,
    context: ChurchContext,
    personIds: readonly string[],
    { manages, includeContacts = true }: { manages: boolean; includeContacts?: boolean },
) {
    authorize(context, "church:schedules");
    const reader = includeContacts && manages && can(context, "church:people") ? await visibilityOf(context, tx) : null;
    return readSchedulePeople(tx, context, personIds, reader, manages);
}

async function readSchedulePeople(
    tx: Tx,
    context: ChurchContext,
    personIds: readonly string[],
    reader: Visibility | null,
    manages: boolean,
): Promise<Map<string, SchedulePerson>> {
    const result = new Map<string, SchedulePerson>();
    if (!personIds.length) return result;
    const links = await tx.link.findMany({
        where: { churchId: context.church.id, personId: { in: [...personIds] } },
        select: {
            personId: true,
            consentState: true,
            ministryPeople: linkSelect.ministryPeople,
            ministryLeaders: linkSelect.ministryLeaders,
        },
    });
    const entries = links.map((link) => {
        const awaitingConsent = context.church.requireConsent && ["notRequested", "pending"].includes(link.consentState);
        const canSeeName = !awaitingConsent || manages || context.link?.personId === link.personId;
        return { link, awaitingConsent, canSeeName };
    });
    const visibleIds = entries.filter(({ canSeeName }) => canSeeName).map(({ link }) => link.personId);
    const identities = visibleIds.length ? await effectiveIdentities(visibleIds, tx) : new Map<string, EffectiveIdentity>();
    for (const { link, awaitingConsent, canSeeName } of entries) {
        if (!canSeeName) {
            result.set(link.personId, { person: null, awaitingConsent: true });
            continue;
        }
        const identity = identities.get(link.personId);
        if (!identity) continue;
        result.set(link.personId, {
            person: {
                personId: identity.personId,
                name: identity.name,
                photo: photoUrl(context.church.id, identity),
                ...(reader && seesContacts(link, reader) && { email: identity.email, phone: identity.phone }),
            },
            awaitingConsent,
        });
    }
    return result;
}

/** The filters of the list the reader may use: "Login invitation" goes with the details. */
const filtersOf = (context: ChurchContext): PersonFilter[] =>
    PERSON_FILTERS.filter(
        (filter) =>
            (filter !== "invitation" || can(context, "church:people-details")) &&
            (filter !== "removal-scheduled" || can(context, "church:manage-people")),
    );

/** How many people each filter of the list the reader may use shows, for a search (and a Ministry). */
export async function countPersons(context: ChurchContext, query: PersonCountsQuery): Promise<PersonCounts> {
    authorize(context, "church:people");
    const visibility = await visibilityOf(context);
    const columns = Prisma.join(
        filtersOf(context).map(
            (filter) =>
                Prisma.sql`(COUNT(*) FILTER (WHERE ${personFilterCondition(filter, visibility)}))::int AS ${Prisma.raw(`"${filter}"`)}`,
        ),
    );
    const from = peopleOf(context.church.id, visibility, query);
    const [counts] = await db.$queryRaw<PersonCounts[]>`SELECT ${columns} ${from}`;
    return counts!;
}

// ── Invitations ──────────────────────────────────────────────────────────────

const invitationSelect = {
    personId: true,
    asChurchAdministrator: true,
    sentAt: true,
    expiresAt: true,
    declinedAt: true,
} satisfies Prisma.InvitationSelect;

type InvitationRow = Prisma.InvitationGetPayload<{ select: typeof invitationSelect }>;

/** Expired is derived from the expiry (one not sent yet has none); a declined Invitation reads as declined until it is resent. */
export const invitationState = ({ declinedAt, expiresAt }: Pick<InvitationRow, "declinedAt" | "expiresAt">): PersonInvitation["state"] =>
    declinedAt ? "declined" : expiresAt && expiresAt.getTime() <= Date.now() ? "expired" : "pending";

const toInvitation = (row: InvitationRow): PersonInvitation => ({
    state: invitationState(row),
    sentAt: row.sentAt,
    expiresAt: row.expiresAt,
    asChurchAdministrator: row.asChurchAdministrator,
});

/** Only the e-mail holds the token: the database keeps its hash, so a leaked table opens no Invitation. */
export const hashInvitationToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Why an Invitation went without being accepted, in the audit log. */
type CancelReason = "cancelled" | "email-changed" | "deactivated" | "church-login-exists";

/** Who ends an Invitation, and in which Church: a Church context, or the login an acceptance runs as. */
type InvitationEnder = { church: { id: string }; actor: { userId: string } };

/** Only a Person without a login, with an e-mail and an active Link, is invited. */
function assertInvitable({ hasLogin, email, active }: { hasLogin: boolean; email: string | null; active: boolean }) {
    if (hasLogin) throw ApiError.conflict("This Person already has a login", "PERSON_HAS_LOGIN");
    if (!email) throw ApiError.conflict("Register an e-mail for this Person before inviting them", "EMAIL_REQUIRED");
    if (!active) throw ApiError.conflict("This Person is inactive in the Church: reactivate them first", "PERSON_INACTIVE");
}

/** A sent Invitation's link, for the e-mail queued once its transaction commits. */
type SentInvitation = { invitation: PersonInvitation & { sentAt: Date; expiresAt: Date }; token: string };

/** What sending an Invitation writes: a new link, which lasts from now, its token and the hash the database keeps. */
export function newInvitationLink(sentAt: Date) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(sentAt.getTime() + INVITATION_DAYS * 24 * 60 * 60 * 1000);
    return { token, tokenHash: hashInvitationToken(token), sentAt, expiresAt };
}

/** Who sends as: an Instance administrator inviting a new Church's first administrators has no Link there yet. */
export const inviterOf = async ({ actor, link }: ChurchContext, tx: Tx) => link?.personId ?? (await personIdOfLogin(actor.userId, tx));

/**
 * Creates the Person's Invitation, or replaces it (a resend: a new token and expiry, so the old link is dead, and no
 * longer declined). Each one sends an e-mail: capped per inviter on the Instance invitations' budget, UI and API alike,
 * so a leaked key can't spam from the Church's domain. Run under the Church's lock, after `assertInvitable`.
 */
async function writeInvitation(tx: Tx, context: ChurchContext, personId: string, asChurchAdministrator: boolean): Promise<SentInvitation> {
    const { actor, church } = context;
    await consumeInvitationBudget(actor.userId);
    const { token, ...link } = newInvitationLink(new Date());
    const data = { churchId: church.id, inviterId: await inviterOf(context, tx), asChurchAdministrator, ...link, declinedAt: null };
    const resend = (await tx.invitation.count({ where: { personId, sentAt: { not: null } } })) > 0;
    const row = await tx.invitation.upsert({
        where: { personId },
        create: { personId, ...data },
        update: data,
        select: invitationSelect,
    });
    await audit(
        {
            action: "person.invite",
            userId: actor.userId,
            entity: "person",
            entityId: personId,
            churchId: church.id,
            metadata: { resend, asChurchAdministrator },
        },
        tx,
    );
    return { invitation: { ...toInvitation(row), sentAt: link.sentAt, expiresAt: link.expiresAt }, token };
}

/**
 * The Invitation e-mail: one neutral template naming the Church and the inviter, the same whether or not the address
 * already has a login, in the Person's language or else the Church's.
 */
export function invitationEmail(
    church: ChurchContext["church"],
    invitee: Pick<EffectiveIdentity, "name" | "language"> & { email: string },
    inviter: string,
    token: string,
): EmailJob {
    const locale: Locale = invitee.language ?? (isLocale(church.defaultLanguage) ? church.defaultLanguage : env.APP_DEFAULT_LOCALE);
    const url = `${env.NEXT_PUBLIC_APP_URL}/invitation/${token}`;
    return {
        template: "church-invite",
        to: invitee.email,
        locale,
        props: { name: invitee.name, church: church.name, inviter, url, ...privacyEmailFooter(church) },
    };
}

/** Queues a sent Invitation's e-mail, after its transaction committed. */
export async function queueInvitationEmail({ church, actor }: ChurchContext, personId: string, token: string) {
    const [invitee, inviter] = await Promise.all([effectiveIdentity(personId), loginIdentities([actor.userId])]);
    if (!invitee?.email) return;
    await queueEmail(invitationEmail(church, { ...invitee, email: invitee.email }, inviter.get(actor.userId)?.name ?? "", token));
}

/**
 * Ends the Person's Invitation in the Church, if any (its link dies), audited with why; with `keepUnsent`, one never sent
 * stays. Whether one ended.
 */
async function endInvitation(
    tx: Tx,
    context: InvitationEnder,
    personId: string,
    reason: CancelReason,
    { keepUnsent = false } = {},
): Promise<boolean> {
    const { count } = await tx.invitation.deleteMany({
        where: { personId, churchId: context.church.id, ...(keepUnsent && { sentAt: { not: null } }) },
    });
    if (count === 0) return false;
    await audit(
        {
            action: "person.invite-cancel",
            userId: context.actor.userId,
            entity: "person",
            entityId: personId,
            churchId: context.church.id,
            metadata: { reason },
        },
        tx,
    );
    return true;
}

/**
 * Invites a Person of the Church to a login (its administrators), or invites them again: a new link, the old one dead.
 * Only a Person without a login, with an e-mail and an active Link. Nothing is created or linked until they accept;
 * "as Church administrator" is applied then.
 */
export async function sendInvitation(
    context: ChurchContext,
    personId: string,
    input: SendInvitationInput,
): Promise<SentInvitation["invitation"]> {
    authorize(context, "church:manage-people");
    const { church } = context;
    const { invitation, token } = await db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        const link = await tx.link.findUnique({
            where: { personId_churchId: { personId, churchId: church.id } },
            select: { active: true, person: { select: { userId: true, email: true } } },
        });
        if (!link) throw personNotFound();
        assertInvitable({ hasLogin: link.person.userId !== null, email: link.person.email, active: link.active });
        return writeInvitation(tx, context, personId, input.asChurchAdministrator ?? false);
    });
    await queueInvitationEmail(context, personId, token);
    return invitation;
}

/** Cancels a Person's Invitation (its administrators): the row goes and its link dies. */
export async function cancelInvitation(context: ChurchContext, personId: string): Promise<void> {
    authorize(context, "church:manage-people");
    await db.$transaction(async (tx) => {
        await lockChurch(tx, context.church.id);
        if (!(await endInvitation(tx, context, personId, "cancelled"))) {
            throw ApiError.notFound("This Person has no Invitation in the Church", "INVITATION_NOT_FOUND");
        }
    });
}

// ── Accepting and declining ──────────────────────────────────────────────────

const heldInvitationSelect = {
    id: true,
    personId: true,
    inviterId: true,
    asChurchAdministrator: true,
    expiresAt: true,
    declinedAt: true,
    church: { select: { id: true, name: true, slug: true, active: true, deletedAt: true, defaultLanguage: true } },
    person: { select: { userId: true, name: true, email: true, photoKey: true, language: true } },
} satisfies Prisma.InvitationSelect;

type HeldInvitation = Prisma.InvitationGetPayload<{ select: typeof heldInvitationSelect }> & { expiresAt: Date };

/**
 * The Invitation a link's token opens, still open to its holder: an unknown, resent (the old token), cancelled,
 * accepted or declined one — or one of a deleted Church — is not found; one past its expiry is expired. One not sent yet
 * has no token to open it.
 */
async function heldInvitation(token: string, tx: Tx = db): Promise<HeldInvitation> {
    const invitation = await tx.invitation.findUnique({ where: { tokenHash: hashInvitationToken(token) }, select: heldInvitationSelect });
    const { expiresAt } = invitation ?? {};
    if (
        !invitation ||
        !expiresAt ||
        invitation.declinedAt ||
        invitation.church.deletedAt ||
        invitation.person.userId ||
        !invitation.person.email
    ) {
        throw ApiError.notFound("This invitation link isn't valid: it was used, cancelled or replaced", "INVITATION_NOT_FOUND");
    }
    if (expiresAt.getTime() <= Date.now()) {
        throw ApiError.conflict("This invitation link has expired: ask the Church for a new one", "INVITATION_EXPIRED");
    }
    return { ...invitation, expiresAt };
}

/** The login an e-mail already has, if any: accepting then goes through that login's session (the merge). */
const loginOf = (email: string) => db.user.findUnique({ where: { email }, select: { id: true, name: true, email: true } });

type ExistingLogin = NonNullable<Awaited<ReturnType<typeof loginOf>>>;

const churchInactive = () => ApiError.conflict("The Church is inactive: it can't be joined now", "CHURCH_INACTIVE");

const signInRequired = () => ApiError.forbidden("This e-mail already has a login: sign in as it to accept", "INVITATION_SIGN_IN_REQUIRED");

const churchLoginExists = () =>
    ApiError.conflict("This login is already one of the Church's people: the invitation was cancelled", "CHURCH_LOGIN_EXISTS");

/**
 * What an Invitation's link shows whoever holds it (no credentials: the token is the proof): the Church, who invited,
 * the invitee as registered and whether their e-mail already has a login, which decides how accepting goes.
 */
export async function getInvitationByToken(token: string, language?: string): Promise<InvitationDetails> {
    const invitation = await heldInvitation(token);
    const email = invitation.person.email!;
    const [inviter, login, link] = await Promise.all([
        invitation.inviterId ? effectiveIdentity(invitation.inviterId) : null,
        loginOf(email),
        db.link.findUnique({
            where: { personId_churchId: { personId: invitation.personId, churchId: invitation.church.id } },
            select: { guardianName: true },
        }),
    ]);
    return {
        churchName: invitation.church.name,
        notice: (await getPrivacyPage({ id: invitation.church.id }, language ?? invitation.person.language ?? undefined)).notice,
        minor: link?.guardianName != null,
        inviterName: inviter?.name ?? null,
        name: invitation.person.name ?? "",
        email,
        hasLogin: login !== null,
        expiresAt: invitation.expiresAt,
    };
}

/** Accepting and declining take the link's token, or a signed-in session: never an API key, whoever's it is. */
function assertNotApiKey(actor: Actor | null) {
    if (actor?.via === "apiKey") {
        throw ApiError.forbidden("Invitations are accepted or declined from the link or a signed-in session", "SESSION_REQUIRED");
    }
}

/** The password of the login an Invitation creates, checked whoever calls (the contract checks it for the UI and the API). */
function newPasswordOf(password: string | undefined): string {
    if (!password) throw ApiError.badRequest("Choose a password for the new login", "PASSWORD_REQUIRED");
    if (password.length < PASSWORD_MIN_LENGTH) {
        throw ApiError.badRequest(`The password needs at least ${PASSWORD_MIN_LENGTH} characters`, "PASSWORD_TOO_SHORT");
    }
    if (password.length > PASSWORD_MAX_LENGTH) {
        throw ApiError.badRequest(`The password can't exceed ${PASSWORD_MAX_LENGTH} characters`, "PASSWORD_TOO_LONG");
    }
    return password;
}

/** A Person's own photo, read to become a new login's avatar (null: none, or its file is gone). */
async function photoBytes(key: string | null): Promise<{ bytes: Uint8Array; type: AvatarType } | null> {
    const file = key ? await getFile(key) : null;
    if (!file) return null;
    const bytes = new Uint8Array(await new Response(file.body).arrayBuffer());
    return { bytes, type: avatarTypeOf(bytes) };
}

/**
 * Tells the Church's webhooks an Invitation was accepted, after the commit: the Person updated (its identity now the
 * new login's), or created when it merged into an existing login's — naming the replaced Person id, which integrations
 * re-key and is not found from then on; and the Church administrator added when it was sent "as Church administrator".
 */
async function announceAcceptance(churchId: string, personId: string, administrator: boolean, mergedFromPersonId?: string) {
    const [data] = await readPersons(churchId, [personId], webhookVisibility);
    await emitEvent(
        mergedFromPersonId
            ? { churchId, type: "person.created", data: { ...data!, mergedFromPersonId }, personId }
            : { churchId, type: "person.updated", data: data!, personId },
    );
    if (administrator) await emitEvent({ churchId, type: "church.administrator_added", data: data!, personId });
}

/**
 * Accepts an Invitation. When its e-mail already has a login, that login's session merges the Church's Person into it
 * (see `mergeIntoLogin`); otherwise the login is made from what the Church registered (name, e-mail,
 * photo as its avatar, language or else the Church's), verified since the link reached the address, with the chosen
 * password. The Person keeps its id and its identity moves to the login (its columns cleared); "as Church
 * administrator" is applied and the Invitation goes. The person is then signed in: the session as Better Auth's
 * sign-in opens it (its cookie set for a browser, its token returned for a native app). Refused while the Church is
 * inactive. `requestHeaders` give the session its IP and user agent.
 */
export async function acceptInvitation(
    actor: Actor | null,
    token: string,
    input: AcceptInvitationInput,
    requestHeaders?: Headers,
): Promise<InvitationAcceptance> {
    assertNotApiKey(actor);
    const held = await heldInvitation(token);
    if (!held.church.active) throw churchInactive();
    const email = held.person.email!;
    const login = await loginOf(email);
    if (login) return mergeIntoLogin(actor, token, held.church.id, login, input.consent);
    const password = newPasswordOf(input.password);
    // Each attempt hashes a password and may create a login: a few per link, however it is called
    await consumeRateLimit(`invitation-accept:${held.id}`, { points: 10, duration: 15 * 60 });

    const context = await auth.$context;
    const userId = context.generateId({ model: "user" }) || randomUUID();
    const passwordHash = await context.password.hash(password);
    // The photo becomes the login's avatar before the transaction; if it fails, the copy goes and the Person keeps its own
    const photo = await photoBytes(held.person.photoKey);
    const image = photo ? await storeAvatarFile(userId, photo.bytes, photo.type) : null;

    let accepted;
    try {
        accepted = await db.$transaction(async (tx) => {
            await lockChurch(tx, held.church.id);
            // Read again under the lock: a resend, a cancel or another acceptance may have come first
            const invitation = await heldInvitation(token, tx);
            if (!invitation.church.active) throw churchInactive();
            const { person, church } = invitation;
            const language = person.language ?? (isLocale(church.defaultLanguage) ? church.defaultLanguage : null);

            await tx.user.create({
                data: {
                    id: userId,
                    name: person.name!,
                    email,
                    emailVerified: true,
                    image,
                    locale: language,
                    role: initialRole(email),
                },
                select: { id: true },
            });
            await tx.account.create({
                data: {
                    id: context.generateId({ model: "account" }) || randomUUID(),
                    accountId: userId,
                    providerId: "credential",
                    userId,
                    password: passwordHash,
                },
                select: { id: true },
            });
            // The identity now lives on the login; phone and birth date stay the Person's
            await tx.person.update({
                where: { id: invitation.personId },
                data: { userId, name: null, email: null, photoKey: null, language: null },
                select: { id: true },
            });
            if (invitation.asChurchAdministrator) {
                await tx.link.update({
                    where: { personId_churchId: { personId: invitation.personId, churchId: church.id } },
                    data: { churchAdministrator: true },
                    select: { id: true },
                });
            }
            await recordInvitationConsent(tx, church.id, invitation.personId, userId, input.consent);
            await tx.invitation.delete({ where: { id: invitation.id } });

            const onPerson = { userId, entity: "person", entityId: invitation.personId, churchId: church.id };
            await audit({ action: "user.create", userId, entity: "user", entityId: userId }, tx);
            await audit({ ...onPerson, action: "person.login-link" }, tx);
            if (invitation.asChurchAdministrator) await audit({ ...onPerson, action: "church.administrator-add" }, tx);
            return { personId: invitation.personId, church, administrator: invitation.asChurchAdministrator, photoKey: person.photoKey };
        });
    } catch (error) {
        if (image) await deleteAvatarFile(userId).catch(() => undefined);
        // The e-mail got a login meanwhile (a sign-up): that login accepts by signing in
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            throw signInRequired();
        }
        throw error;
    }
    // Its file now lives as the login's avatar
    if (accepted.photoKey) await deleteQuietly(accepted.photoKey);

    const { church, personId } = accepted;
    await announceAcceptance(church.id, personId, accepted.administrator);

    // Signed in as Better Auth signs in: the session's cookie (set on the response by its Next.js plugin) and token.
    // After the commit: should it fail, the login stands and its password signs in from the sign-in page
    const session = await auth.api.signInEmail({ body: { email, password }, headers: requestHeaders ?? new Headers() });
    return {
        token: session.token,
        personId,
        user: { id: userId, name: session.user.name, email },
        church: { id: church.id, slug: church.slug },
    };
}

/**
 * Accepts an Invitation whose e-mail already has a login, from that login's session (none, or another login's, is
 * refused): the Church's Person merges into the login's. In one transaction the Link moves to the login's Person
 * (keeping church office, notes, the Guest mark and every mark on the Link), the deliveries naming the Church's Person
 * name the login's, "as Church administrator" is applied and the Church's Person goes with its Invitation; its photo
 * file goes after the commit. The login's identity wins every field, phone and birth date included. A login already
 * linked to the Church is never merged: the Invitation is cancelled instead (`409 CHURCH_LOGIN_EXISTS`). The caller's
 * session stays, so no session token is returned.
 */
async function mergeIntoLogin(
    actor: Actor | null,
    token: string,
    churchId: string,
    login: ExistingLogin,
    consent?: AcceptInvitationInput["consent"],
): Promise<InvitationAcceptance> {
    if (actor?.userId !== login.id) throw signInRequired();

    const outcome = await db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        // Read again under the lock: a resend, a cancel or another acceptance may have come first
        const invitation = await heldInvitation(token, tx);
        const { church, person, personId: mergedPersonId } = invitation;
        if (!church.active) throw churchInactive();
        const personId = await personIdOfLogin(login.id, tx);

        const linked = await tx.link.findUnique({ where: { personId_churchId: { personId, churchId: church.id } }, select: { id: true } });
        if (linked) {
            await endInvitation(tx, { church, actor: { userId: login.id } }, mergedPersonId, "church-login-exists");
            return { linked: true } as const;
        }

        await tx.link.update({
            where: { personId_churchId: { personId: mergedPersonId, churchId: church.id } },
            data: { personId, ...(invitation.asChurchAdministrator && { churchAdministrator: true }) },
            select: { id: true },
        });
        await tx.webhookDelivery.updateMany({ where: { personId: mergedPersonId }, data: { personId } });
        await recordInvitationConsent(tx, church.id, personId, login.id, consent);
        await tx.invitation.delete({ where: { id: invitation.id } });
        // A concurrent opt-out either follows the verified identity or sees the old Person as removed.
        const [previous] = await tx.$queryRaw<{ receiveWhatsApp: boolean | null }[]>`
            SELECT "receiveWhatsApp" FROM "person" WHERE id = ${mergedPersonId} FOR UPDATE
        `;
        if (previous?.receiveWhatsApp === false) {
            await tx.person.update({ where: { id: personId }, data: { receiveWhatsApp: false }, select: { id: true } });
        }
        await tx.person.delete({ where: { id: mergedPersonId }, select: { id: true } });

        const onPerson = { userId: login.id, entity: "person", entityId: personId, churchId: church.id };
        await audit({ ...onPerson, action: "person.login-link", metadata: { mergedPersonId } }, tx);
        if (invitation.asChurchAdministrator) await audit({ ...onPerson, action: "church.administrator-add" }, tx);
        return {
            linked: false,
            personId,
            mergedPersonId,
            church,
            administrator: invitation.asChurchAdministrator,
            photoKey: person.photoKey,
        } as const;
    });
    // Committed: a cancelled Invitation stays cancelled
    if (outcome.linked) throw churchLoginExists();
    if (outcome.photoKey) await deleteQuietly(outcome.photoKey);

    const { church, personId, mergedPersonId } = outcome;
    await announceAcceptance(church.id, personId, outcome.administrator, mergedPersonId);
    return {
        token: null,
        personId,
        user: login,
        church: { id: church.id, slug: church.slug },
    };
}

/**
 * Declines an Invitation: it stays, marked declined, for the Church's administrators to see (and resend), and its link
 * is dead. Only the token is needed, even while the Church is inactive: anyone may turn a Church down.
 */
export async function declineInvitation(actor: Actor | null, token: string): Promise<void> {
    assertNotApiKey(actor);
    const held = await heldInvitation(token);
    await db.$transaction(async (tx) => {
        await lockChurch(tx, held.church.id);
        const invitation = await heldInvitation(token, tx);
        await tx.invitation.update({ where: { id: invitation.id }, data: { declinedAt: new Date() }, select: { id: true } });
        await audit(
            {
                action: "person.invite-decline",
                // The link's holder: no one's login, unless a signed-in session declined
                userId: actor?.userId ?? null,
                entity: "person",
                entityId: invitation.personId,
                churchId: invitation.church.id,
            },
            tx,
        );
    });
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

/**
 * A phone typed national (read as one of the Church's country) or international, in E.164; blank = none. The contact
 * rules every phone of a Church follows (a Person's, the Data protection contact's).
 */
export function phoneOf(value: string | null | undefined, country: string): string | null {
    const typed = blank(value);
    if (!typed) return null;
    const phone = normalizePhone(typed, country);
    if (!phone) throw ApiError.badRequest("This isn't a valid phone number", "PHONE_INVALID");
    return phone;
}

/** An e-mail lower-cased; blank = none. */
export function emailOf(value: string | null | undefined): string | null {
    const email = blank(value)?.toLowerCase() ?? null;
    if (email && !z.email().safeParse(email).success) throw ApiError.badRequest("This isn't a valid e-mail", "EMAIL_INVALID");
    return email;
}

/** The Guardian belongs to the Link, never the Instance-wide identity. */
export function guardianOf(row: {
    guardianName: string | null;
    guardianPhone: string | null;
    guardianEmail: string | null;
}): Guardian | null {
    return row.guardianName === null ? null : { name: row.guardianName, phone: row.guardianPhone, email: row.guardianEmail };
}
/** Keep validation failures attached to their field in the Guardian input. */
function guardianField<T>(field: "name" | "phone" | "email", parse: () => T): T {
    try {
        return parse();
    } catch (error) {
        if (error instanceof ApiError) throw new ApiError(error.status, error.code, error.message, { field: `guardian.${field}` });
        throw error;
    }
}
function guardianColumns(input: RegisterPersonInput["guardian"], country: string) {
    if (!input) return { guardianName: null, guardianPhone: null, guardianEmail: null };
    const guardianName = guardianField("name", () => nameOf(input.name));
    const guardianPhone = guardianField("phone", () => phoneOf(input.phone, country));
    const guardianEmail = guardianField("email", () => emailOf(input.email));
    if (!guardianPhone && !guardianEmail) throw ApiError.badRequest("The Guardian needs a phone or an e-mail", "GUARDIAN_CONTACT_REQUIRED");
    return { guardianName, guardianPhone, guardianEmail };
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
    const guardian = guardianColumns(input.guardian, context.church.country);
    if (!guardian.guardianName) assertContact(person);
    const guest = input.guest ?? false;
    return {
        person,
        link: {
            ...guardian,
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

/** Where the photos of Persons without a login are stored. */
const PHOTOS_PREFIX = "persons/photos/";

/** A new photo, already in storage under a key of its own; the transaction that saves the key claims its upload. */
type StoredPhoto = { uploadId: string; key: string };

/**
 * Checks an upload of the actor's as an avatar is (size, then type from the content) and stores it as a new photo,
 * before the transaction that attaches it: the photo shown changes only when that transaction commits.
 */
async function storePhoto(actor: Actor, uploadId: string): Promise<StoredPhoto> {
    const upload = await findClaimableUpload(actor, uploadId);
    assertAvatarSize(upload.size);
    const file = await getFile(upload.key);
    if (!file) throw ApiError.badRequest("Upload not found or already used", "UPLOAD_NOT_CLAIMABLE");
    return { uploadId, key: await storePhotoFile(new Uint8Array(await new Response(file.body).arrayBuffer())) };
}

/** Stores a Person's photo, its type judged by its content, under a key of its own. Until a Person has the key, it is an orphan. */
export async function storePhotoFile(bytes: Uint8Array): Promise<string> {
    assertAvatarSize(bytes.byteLength);
    const key = `${PHOTOS_PREFIX}${randomUUID()}`;
    await uploadFile({ key, body: bytes, contentType: avatarTypeOf(bytes) });
    return key;
}

/** Erases photo files no Person got after all (a Church import that failed). */
export async function discardPhotoFiles(keys: readonly string[]) {
    for (const key of keys) await deleteQuietly(key);
}

/** A storage failure after the database is settled only orphans a file, which is never served. */
const deleteQuietly = (key: string) =>
    deleteFile(key).catch(async (error: unknown) => (await getLogger()).warn({ err: error, key }, "failed to delete a photo file"));

/**
 * Maintenance: photo files no Person points at any more, left by a storage failure after the database settled (a
 * removal, a replaced photo, an accepted Invitation). Only files older than a day: a new photo is stored before the
 * transaction that attaches it commits. Returns how many went.
 */
export async function deleteOrphanPhotos(): Promise<number> {
    const files = await listFiles(PHOTOS_PREFIX, { before: new Date(Date.now() - 24 * 60 * 60 * 1000), limit: 1000 });
    if (files.length === 0) return 0;
    const keys = files.map(({ key }) => key);
    const kept = new Set(
        (await db.person.findMany({ where: { photoKey: { in: keys } }, select: { photoKey: true } })).map(({ photoKey }) => photoKey),
    );
    const orphans = keys.filter((key) => !kept.has(key));
    for (const key of orphans) await deleteQuietly(key);
    return orphans.length;
}

/** Runs the transaction attaching a new photo; when it fails, the new photo's file goes and the old photo stays. */
async function attachingPhoto<T>(photo: StoredPhoto | null, transaction: () => Promise<T>): Promise<T> {
    try {
        return await transaction();
    } catch (error) {
        if (photo) await deleteQuietly(photo.key);
        throw error;
    }
}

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
export const lockChurch = (tx: Tx, churchId: string) => tx.$executeRaw`SELECT 1 FROM "church" WHERE "id" = ${churchId} FOR UPDATE`;

/** A new Person without a login and its Link in the Church, audited by field names. Run in the caller's transaction. */
async function createChurchPerson(
    tx: Tx,
    context: ChurchContext,
    person: { name: string; email: string | null } & Partial<{ phone: string | null; birthDate: Date | null; language: Locale | null }>,
    link: Partial<{
        guardianName: string | null;
        guardianPhone: string | null;
        guardianEmail: string | null;
        guest: boolean;
        guestFrom: string | null;
        churchOffice: string | null;
        notes: string | null;
    }>,
    photoKey: string | null,
): Promise<string> {
    const { actor, church } = context;
    const { id } = await tx.person.create({ data: { ...person, photoKey }, select: { id: true } });
    await tx.link.create({ data: { ...link, personId: id, churchId: church.id }, select: { id: true } });
    // Field names only: the log is read by administrators and kept longer than the data
    const fields = Object.entries({ ...person, ...link, photo: photoKey }).flatMap(([field, value]) =>
        value === null || value === undefined || value === false ? [] : [field],
    );
    await audit(
        { action: "person.create", userId: actor.userId, entity: "person", entityId: id, churchId: church.id, metadata: { fields } },
        tx,
    );
    return id;
}

/**
 * Registers a Person without a login in the Church (its administrators and Ministry leaders): a name and a phone or
 * an e-mail, with what the Church keeps about them on the Link and the Ministries they serve in. Person, Link and
 * serving marks are created together: the Church owns the Person.
 */
export async function registerPerson(context: ChurchContext, input: RegisterPersonInput): Promise<Person> {
    authorize(context, "church:register-people");
    const { person, link } = registrationOf(context, input);
    // Sent at all, even blank: notes and the church office are the administrators' to write
    if (input.notes !== undefined) authorize(context, "church:people-notes");
    if (input.churchOffice !== undefined) authorize(context, "church:manage-people");
    // Inviting is managing people: the Church's administrators
    if (input.invite) {
        authorize(context, "church:manage-people");
        assertInvitable({ hasLogin: false, email: person.email, active: true });
    }
    const { church, actor } = context;
    // Each Ministry one of the Church's the registrant may add people to; a Ministry leader registers only into at least
    // one of theirs, so the newcomer lands where they keep reaching them
    const ministryIds = [...new Set(input.ministryIds ?? [])];
    if (ministryIds.length === 0 && !can(context, "church:manage-people")) {
        throw ApiError.badRequest("Register them into at least one of the Ministries you lead", "MINISTRY_REQUIRED");
    }
    await assertMayAddPeople(context, ministryIds);
    const photo = input.photoUploadId ? await storePhoto(actor, input.photoUploadId) : null;

    const { personId, sent, servingIn } = await attachingPhoto(photo, () =>
        db.$transaction(async (tx) => {
            await lockChurch(tx, church.id);
            if (person.email) await assertEmailFree(tx, context, person.email);
            if (person.phone && !input.confirmDuplicate) await assertPhoneUnused(tx, church.id, person.phone);

            // The upload is used once: claimed with the Person that keeps its photo
            if (photo) await claimUpload(actor, photo.uploadId, tx);
            const id = await createChurchPerson(tx, context, person, link, photo?.key ?? null);
            const servingIn = await addServingMarks(tx, context, id, ministryIds);
            const sent = input.invite ? await writeInvitation(tx, context, id, input.inviteAsChurchAdministrator ?? false) : null;
            if (!sent || link.guardianName) await automaticallyRequestConsent(tx, context, id);
            return { personId: id, sent, servingIn };
        }),
    );
    // Its file now lives under the photo's key
    if (photo) await discardUpload(photo.uploadId);
    if (sent) await queueInvitationEmail(context, personId, sent.token);

    const [data] = await readPersons(church.id, [personId], webhookVisibility);
    await emitEvent({ churchId: church.id, type: "person.created", data: data!, personId });
    await announceAddedPeople(church.id, personId, servingIn);
    return getPerson(context, personId);
}

// ── Editing ──────────────────────────────────────────────────────────────────

/** The identity fields of a Person: its own while there is no login, theirs to keep once there is. */
const IDENTITY_FIELDS = ["name", "phone", "email", "birthDate", "language", "receiveReminders", "photoUploadId"] as const;

const editSelect = {
    id: true,
    active: true,
    churchAdministrator: true,
    guest: true,
    guestFrom: true,
    guardianName: true,
    guardianPhone: true,
    guardianEmail: true,
    churchOffice: true,
    notes: true,
    updatedAt: true,
    person: {
        select: {
            userId: true,
            name: true,
            phone: true,
            email: true,
            birthDate: true,
            language: true,
            receiveReminders: true,
            photoKey: true,
            updatedAt: true,
        },
    },
} satisfies Prisma.LinkSelect;

/** One version for a Person and its Link in a Church: the later of the two rows'. */
export const versionOf = (link: { updatedAt: Date; person: { updatedAt: Date } }) =>
    link.updatedAt > link.person.updatedAt ? link.updatedAt : link.person.updatedAt;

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
    // Naming oneself is dispatched before `authorize`: the Instance administrator has no permission to edit this Church's
    // people, and the check reads the database only for an Instance administrator not yet its administrator
    const { active, churchAdministrator, confirmDuplicate, ...edit } = input;
    const editing = Object.values(edit).some((value) => value !== undefined);
    if (churchAdministrator === true && active !== false && !editing && (await namesThemselves(context, personId))) {
        return nameMyselfAdministrator(context, personId, expectedUpdatedAt);
    }
    // The role is the administrators' permission (the Instance administrator's too); everything else managing people
    if (churchAdministrator !== undefined) authorize(context, "church:administrators");
    if (editing || active !== undefined || churchAdministrator === undefined) authorize(context, "church:manage-people");
    if (input.notes !== undefined) authorize(context, "church:people-notes");
    const { church, actor } = context;
    const photo = input.photoUploadId ? await storePhoto(actor, input.photoUploadId) : null;

    const { eventTypes, endedLeaderships, replacedPhotoKey } = await attachingPhoto(photo, () =>
        db.$transaction(async (tx) => {
            await lockChurch(tx, church.id);
            const current = await tx.link.findUnique({
                where: { personId_churchId: { personId, churchId: church.id } },
                select: editSelect,
            });
            if (!current) throw personNotFound();
            const version = versionOf(current);
            // The version spans two rows (Person and Link), so it can't be one `updateMany` on `updatedAt` as for a single row:
            // it is compared here, under the Church's lock, which no other edit of the Church passes meanwhile
            if (expectedUpdatedAt && version.getTime() !== expectedUpdatedAt.getTime()) throw ApiError.preconditionFailed();

            const identitySent = IDENTITY_FIELDS.some((field) => input[field] !== undefined);
            if (identitySent && current.person.userId) {
                throw ApiError.conflict(
                    "Name, contacts, birth date, language, reminders and photo of a Person with a login are their own",
                    "PERSON_HAS_LOGIN",
                );
            }
            // A new photo always changes it; clearing changes only a photo there was
            const photoChanged = photo !== null || (input.photoUploadId === null && current.person.photoKey !== null);

            const person = changesOf(current.person, {
                ...(input.name !== undefined && { name: nameOf(input.name) }),
                ...(input.phone !== undefined && { phone: phoneOf(input.phone, church.country) }),
                ...(input.email !== undefined && { email: emailOf(input.email) }),
                ...(input.birthDate !== undefined && { birthDate: birthDateOf(input.birthDate ?? undefined, church.timeZone) }),
                ...(input.language !== undefined && { language: input.language }),
                ...(input.receiveReminders !== undefined && { receiveReminders: input.receiveReminders }),
            });
            const guardian =
                input.guardian !== undefined
                    ? guardianColumns(input.guardian, church.country)
                    : { guardianName: current.guardianName, guardianPhone: current.guardianPhone, guardianEmail: current.guardianEmail };
            if (!current.person.userId && !guardian.guardianName) {
                assertContact({
                    phone: person.phone !== undefined ? person.phone : current.person.phone,
                    email: person.email !== undefined ? person.email : current.person.email,
                });
            }
            // Deactivating drops the role; a role needs a login and an active Link
            const nextActive = active ?? current.active;
            if (churchAdministrator && !current.person.userId) {
                throw ApiError.conflict("Only a Person with a login can be a Church administrator", "PERSON_WITHOUT_LOGIN");
            }
            if (churchAdministrator && !nextActive) {
                throw ApiError.conflict("An inactive Person can't be a Church administrator", "PERSON_INACTIVE");
            }
            const nextAdministrator = nextActive && (churchAdministrator ?? current.churchAdministrator);
            if (current.active && current.churchAdministrator && !nextAdministrator)
                await assertAnotherAdministrator(tx, current.id, church.id);

            const guest = input.guest ?? current.guest;
            const link = changesOf(current, {
                ...guardian,
                guest,
                // "Where from" belongs to the Guest mark: turning it off clears it
                guestFrom: guest ? (input.guestFrom !== undefined ? blank(input.guestFrom) : current.guestFrom) : null,
                ...(input.churchOffice !== undefined && { churchOffice: blank(input.churchOffice) }),
                ...(input.notes !== undefined && { notes: blank(input.notes) }),
            });
            const fields = [...Object.keys(person), ...(photoChanged ? ["photo"] : []), ...Object.keys(link)];
            const activeChanged = nextActive !== current.active;
            // A deactivation's dropped role is part of the deactivation, not an act of its own
            const roleChanged = nextActive && nextAdministrator !== current.churchAdministrator;
            if (fields.length === 0 && !activeChanged && !roleChanged) {
                return { fields, eventTypes: [], endedLeaderships: [], replacedPhotoKey: null };
            }

            if (person.email) await assertEmailFree(tx, context, person.email, personId);
            if (person.phone && !confirmDuplicate) await assertPhoneUnused(tx, church.id, person.phone, personId);

            if (photo) await claimUpload(actor, photo.uploadId, tx);
            const photoKey = photoChanged ? { photoKey: photo?.key ?? null } : {};
            if (Object.keys(person).length || photoChanged) {
                await tx.person.update({ where: { id: personId }, data: { ...person, ...photoKey }, select: { id: true } });
            }
            if (Object.keys(link).length || activeChanged || roleChanged) {
                await tx.link.update({
                    where: { id: current.id },
                    data: {
                        ...link,
                        active: nextActive,
                        churchAdministrator: nextAdministrator,
                        // Each deactivation records when and why; reactivating clears both
                        ...(activeChanged && (nextActive ? reactivated : deactivatedBy("administrator"))),
                    },
                    select: { id: true },
                });
            }
            const entry = { userId: actor.userId, entity: "person", entityId: personId, churchId: church.id };
            const eventTypes: WebhookEventType[] = [];
            // Field names only: the log is read by administrators and kept longer than the data
            if (fields.length) {
                await audit({ ...entry, action: "person.update", metadata: { fields } }, tx);
                eventTypes.push("person.updated");
            }
            if (Object.keys(link).some((field) => field.startsWith("guardian"))) {
                await audit(
                    {
                        ...entry,
                        action: "person.guardian-update",
                        metadata: { fields: Object.keys(link).filter((field) => field.startsWith("guardian")) },
                    },
                    tx,
                );
            }
            if (activeChanged) {
                await audit({ ...entry, action: nextActive ? "person.reactivate" : "person.deactivate" }, tx);
                eventTypes.push(nextActive ? "person.reactivated" : "person.deactivated");
            }
            if (roleChanged) {
                await audit({ ...entry, action: nextAdministrator ? "church.administrator-add" : "church.administrator-remove" }, tx);
                eventTypes.push(nextAdministrator ? "church.administrator_added" : "church.administrator_removed");
            }
            // An old link must never tie a login to the wrong person: a new e-mail, or leaving, ends the Invitation. One
            // never sent has no link, and goes to the new e-mail
            if (person.email !== undefined)
                await endInvitation(tx, context, personId, "email-changed", { keepUnsent: person.email !== null });
            if (activeChanged && !nextActive) await endInvitation(tx, context, personId, "deactivated");
            // Like the role, a deactivation ends every Ministry leadership and frees future Schedule places; reactivating restores none
            const endedLeaderships =
                activeChanged && !nextActive
                    ? await endLinkLeaderships(tx, { id: current.id, personId, churchId: church.id }, actor.userId)
                    : [];
            if (activeChanged && !nextActive) {
                await freeFutureAssignmentsForLinks(tx, [current.id], "linkDeactivated", actor.userId);
                await voidSwapsForUnavailableLinks(tx, church.id, [current.id], { userId: actor.userId });
            }
            if (person.phone !== undefined || current.guardianPhone !== guardian.guardianPhone)
                await voidChangedWhatsAppAuthorizations(tx, personId);
            // The assistant: a closed Link stops its tasks and approvals; a Guardian with a new name or contact authorizes
            // it afresh (as the `assistant_guardian_changed` trigger enforces); a new number confirms WhatsApp approvals afresh.
            const assistantGuardianChanged =
                current.guardianName !== guardian.guardianName ||
                current.guardianEmail !== guardian.guardianEmail ||
                current.guardianPhone !== guardian.guardianPhone;
            if ((activeChanged && !nextActive) || assistantGuardianChanged)
                await closeAssistant(tx, [current.id], church.id, { guardianChanged: assistantGuardianChanged });
            if (person.phone !== undefined) await phoneChanged(tx, personId);
            const consentRenewal = await prepareConsentAfterEdit(tx, current.id, {
                emailChanged: !guardian.guardianName && person.email !== undefined,
                phoneChanged: !guardian.guardianName && person.phone !== undefined,
                guardianChanged: current.guardianName !== guardian.guardianName,
                guardianRemoved: current.guardianName !== null && guardian.guardianName === null,
                guardianContactChanged:
                    current.guardianEmail !== guardian.guardianEmail || current.guardianPhone !== guardian.guardianPhone,
                reactivated: activeChanged && nextActive,
            });
            if (consentRenewal) await renewConsentAfterEdit(tx, context, personId, consentRenewal);
            if (!(activeChanged && !nextActive) && consentRenewal === "guardian") {
                const { requireConsent } = await tx.church.findFirstOrThrow({
                    where: { id: church.id, ...notDeleted },
                    select: { requireConsent: true },
                });
                if (requireConsent) {
                    await voidSwapsForUnavailableLinks(tx, church.id, [current.id], { userId: actor.userId });
                }
            }
            return {
                fields,
                eventTypes,
                endedLeaderships,
                replacedPhotoKey: photoChanged ? current.person.photoKey : null,
            };
        }),
    );
    // The new photo's file now lives under its key; the one it replaced (or cleared) goes
    if (photo) await discardUpload(photo.uploadId);
    if (replacedPhotoKey) await deleteQuietly(replacedPhotoKey);

    if (eventTypes.length) {
        const [data] = await readPersons(church.id, [personId], webhookVisibility);
        for (const type of eventTypes) await emitEvent({ churchId: church.id, type, data: data!, personId });
    }
    await announceEndedLeaderships(church.id, personId, endedLeaderships);
    return getPerson(context, personId);
}

/** What a Link records when it is deactivated: when and why. */
export const deactivatedBy = (cause: DeactivationCause) => ({ deactivatedAt: new Date(), deactivationCause: cause });

/** Reactivating a Link clears when and why it was deactivated: a later deactivation starts over. */
export const reactivated = { deactivatedAt: null, deactivationCause: null, ...clearedRetentionWarning } as const;

/** The Church always keeps an active administrator, whoever asks. Run under the Church's lock. */
export async function assertAnotherAdministrator(tx: Tx, linkId: string, churchId: string) {
    const others = await tx.link.count({ where: { churchId, active: true, churchAdministrator: true, id: { not: linkId } } });
    if (others === 0) throw ApiError.conflict("The Church's last active administrator can't be removed", "LAST_CHURCH_ADMINISTRATOR");
}

// ── Naming oneself ───────────────────────────────────────────────────────────

/** An Instance administrator, not yet the Church's administrator, asking the role for their own Person. */
async function namesThemselves(context: ChurchContext, personId: string): Promise<boolean> {
    if (!can(context.actor, "churches:manage") || context.link?.churchAdministrator) return false;
    return (context.link?.personId ?? (await personIdOfLogin(context.actor.userId))) === personId;
}

/**
 * An Instance administrator becomes the Church's administrator, tied to it if they weren't — even after its
 * administrators deactivated them: rescuing a Church is the point. The Church's log shows it as such, not as any naming.
 */
async function nameMyselfAdministrator(context: ChurchContext, personId: string, expectedUpdatedAt?: Date): Promise<Person> {
    const { actor, church } = context;
    const before = await db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        const where = { personId_churchId: { personId, churchId: church.id } };
        const link = await tx.link.findUnique({
            where,
            select: { active: true, updatedAt: true, person: { select: { updatedAt: true } } },
        });
        if (expectedUpdatedAt && link && versionOf(link).getTime() !== expectedUpdatedAt.getTime()) throw ApiError.preconditionFailed();
        await tx.link.upsert({
            where,
            create: { personId, churchId: church.id, churchAdministrator: true },
            update: { active: true, churchAdministrator: true, ...reactivated },
        });
        await audit(
            { action: "church.administrator-self-name", userId: actor.userId, entity: "person", entityId: personId, churchId: church.id },
            tx,
        );
        return link ? (link.active ? "active" : "inactive") : "unlinked";
    });

    const [data] = await readPersons(church.id, [personId], webhookVisibility);
    if (before === "unlinked") await emitEvent({ churchId: church.id, type: "person.created", data: data!, personId });
    if (before === "inactive") await emitEvent({ churchId: church.id, type: "person.reactivated", data: data!, personId });
    await emitEvent({ churchId: church.id, type: "church.administrator_added", data: data!, personId });
    return getPerson(context, personId);
}

// ── A new Church's first administrator ───────────────────────────────────────

/** Who `createChurch` named first administrator: their Person, and the Invitation's token (null: linked at once). */
export type FirstAdministrator = { personId: string; invitationToken: string | null };

/**
 * Names a new Church's first administrator, in the transaction creating it (the Instance administrator's). Their own
 * e-mail ties their Person to it at once with the role, as naming oneself does. Any other is registered as a Person of
 * the Church (named `name`, or after the e-mail) and invited "as Church administrator": even an e-mail that has a
 * login agrees before being tied to the Church, and until someone accepts the Church has no active administrator. The
 * Invitation's e-mail is the caller's to queue (`queueInvitationEmail`) once the transaction commits. No events: the
 * new Church has no webhook endpoints yet.
 */
export async function registerFirstAdministrator(
    tx: Tx,
    context: ChurchContext,
    input: { email: string; name?: string },
): Promise<FirstAdministrator> {
    const { actor, church } = context;
    // Creating a Church is the Instance administrator's: so is naming its first administrator
    authorize(actor, "churches:manage");
    const email = emailOf(input.email);
    if (!email) throw ApiError.badRequest("The first administrator needs a valid e-mail", "EMAIL_INVALID");

    const own = await tx.user.findUnique({ where: { id: actor.userId }, select: { email: true } });
    if (own?.email === email) {
        const personId = await personIdOfLogin(actor.userId, tx);
        await tx.link.create({ data: { personId, churchId: church.id, churchAdministrator: true }, select: { id: true } });
        await audit(
            { action: "church.administrator-self-name", userId: actor.userId, entity: "person", entityId: personId, churchId: church.id },
            tx,
        );
        return { personId, invitationToken: null };
    }

    // A Church just created in this transaction: no other Person can hold the e-mail, and no one else sees it yet
    const personId = await createChurchPerson(tx, context, { name: nameOf(blank(input.name) ?? email.split("@")[0]!), email }, {}, null);
    assertInvitable({ hasLogin: false, email, active: true });
    const { token } = await writeInvitation(tx, context, personId, true);
    return { personId, invitationToken: token };
}

// ── A logged-in person's own identity ────────────────────────────────────────

/** The Churches (not deleted) where a login's Person has a Link, active or not. */
const churchesOfLogin = (userId: string) =>
    db.link.findMany({
        where: { person: { userId }, church: notDeleted },
        select: { churchId: true, lastUsedAt: true, church: { select: { name: true, country: true } } },
        orderBy: { lastUsedAt: { sort: "desc", nulls: "last" } },
    });

/** Tells every Church where the login's Person has a Link that the Person changed, after the commit. */
async function announceOwnChange(userId: string) {
    const personId = await personIdOfLogin(userId);
    for (const { churchId } of await churchesOfLogin(userId)) {
        const [data] = await readPersons(churchId, [personId], webhookVisibility);
        if (data) await emitEvent({ churchId, type: "person.updated", data, personId });
    }
}

/** The Profile card: the login's own identity and the country its phone input starts at (the Church used last). */
export async function getMyProfile(actor: Actor): Promise<MyProfile> {
    const [login, person, churches] = await Promise.all([
        db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { name: true, email: true, image: true } }),
        getMyPerson(actor),
        churchesOfLogin(actor.userId),
    ]);
    return { ...login, ...person, phoneCountry: churches[0]?.church.country ?? null };
}

/**
 * A person with a login keeps their own name, phone and birth date (the photo is the avatar's, the e-mail
 * `requestEmailChange`'s). The phone typed national is read as one of the country of the Church they used last (none
 * without a Link: then only international); the birth date is checked in their own time zone. Only the fields sent
 * change. Every Church where they have a Link sees it at once (`person.updated`); no administrator approves or is told.
 */
export async function updateMyProfile(actor: Actor, input: UpdateProfileInput): Promise<MyPerson> {
    const [login, person, churches] = await Promise.all([
        db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { name: true, timeZone: true } }),
        db.person.findUnique({ where: { userId: actor.userId }, select: { id: true, phone: true, birthDate: true } }),
        churchesOfLogin(actor.userId),
    ]);
    if (!person) throw missingPerson(actor.userId);
    const country = churches[0]?.church.country;

    const loginChanges = changesOf(login, { ...(input.name !== undefined && { name: nameOf(input.name) }) });
    const personChanges = changesOf(person, {
        ...(input.phone !== undefined && { phone: phoneOf(input.phone, country ?? "") }),
        ...(input.birthDate !== undefined && {
            birthDate: birthDateOf(input.birthDate ?? undefined, login.timeZone ?? env.APP_DEFAULT_TIMEZONE),
        }),
    });
    const fields = [...Object.keys(loginChanges), ...Object.keys(personChanges)];
    if (fields.length === 0) return getMyPerson(actor);

    await db.$transaction(async (tx) => {
        if (loginChanges.name) await tx.user.update({ where: { id: actor.userId }, data: loginChanges, select: { id: true } });
        if (Object.keys(personChanges).length) {
            await tx.person.update({ where: { id: person.id }, data: personChanges, select: { id: true } });
            if (personChanges.phone !== undefined) {
                await voidChangedWhatsAppAuthorizations(tx, person.id);
                await phoneChanged(tx, person.id);
            }
        }
        // Field names only, in the Instance log: the change is the person's own, in no Church in particular
        await audit(
            { action: "user.profile-update", userId: actor.userId, entity: "user", entityId: actor.userId, metadata: { fields } },
            tx,
        );
    });
    await announceOwnChange(actor.userId);
    return getMyPerson(actor);
}

/**
 * Refuses an address another Person uses in a Church where the login's Person has a Link (a login counts with its
 * e-mail; inactive Links included): `409 EMAIL_TAKEN` naming the Church, never who. Checked when the change is asked
 * for and again when the new address is verified (Better Auth's verification hook), for whoever registered it meanwhile.
 */
export async function assertEmailChangeAllowed(userId: string, email: string): Promise<void> {
    const login = await db.user.findUnique({ where: { email }, select: { id: true } });
    const taken = await db.link.findFirst({
        where: {
            church: { ...notDeleted, links: { some: { person: { userId } } } },
            person: { OR: [{ email, userId: null }, ...(login && login.id !== userId ? [{ userId: login.id }] : [])] },
        },
        select: { church: { select: { name: true } } },
    });
    if (!taken) return;
    const details: EmailChangeTakenDetails = { church: taken.church.name };
    throw new ApiError(409, "EMAIL_TAKEN", "Another Person of one of your Churches has this e-mail: talk to its administrator", details);
}

/**
 * Starts changing the login's e-mail through Better Auth's flow: the old address confirms, then the new one verifies,
 * and only then it changes (`recordEmailChange`); a current address not yet verified is verified first
 * (`409 EMAIL_NOT_VERIFIED`, a link sent to it). Only from a signed-in session, whose request headers Better Auth
 * reads: a leaked API key must not move the account. The answer is the same whether or not another account has the
 * address (Better Auth then sends nothing); only a Person of the person's own Churches is named, by its Church.
 */
export async function requestEmailChange(actor: Actor, input: EmailChangeInput, requestHeaders: Headers): Promise<void> {
    if (actor.via !== "session") throw ApiError.forbidden("The e-mail is changed only from a signed-in session", "SESSION_REQUIRED");
    const email = emailOf(input.email);
    if (!email) throw ApiError.badRequest("This isn't a valid e-mail", "EMAIL_INVALID");
    const login = await db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { email: true, emailVerified: true } });
    if (email === login.email) throw ApiError.badRequest("This is already the login's e-mail", "EMAIL_UNCHANGED");
    // Each request sends an e-mail: a budget per login, UI and API alike
    await consumeRateLimit(`email-change:${actor.userId}`, { points: 5, duration: 60 * 60 });
    await assertEmailChangeAllowed(actor.userId, email);
    // Better Auth asks an unverified address for no confirmation: whoever holds the session would move the account.
    // The current address is verified first (a link sent to it), and the change asked for again
    if (!login.emailVerified) {
        await auth.api.sendVerificationEmail({ body: { email: login.email, callbackURL: "/settings" } });
        throw ApiError.conflict("Confirm the login's current e-mail first: a link was sent to it", "EMAIL_NOT_VERIFIED");
    }

    await auth.api.changeEmail({ body: { newEmail: email, callbackURL: "/settings" }, headers: requestHeaders });
    // No address in the log: it is kept longer than the data
    await audit({ action: "user.email-change-request", userId: actor.userId, entity: "user", entityId: actor.userId });
}

/** After Better Auth changed a login's e-mail (the new address verified): the audit, and every Church is told. */
export async function recordEmailChange(userId: string): Promise<void> {
    await audit({ action: "user.email-change", userId, entity: "user", entityId: userId });
    await renewLoginConsentRecipient(userId);
    await announceOwnChange(userId);
}

/** Public Person payload for webhook events; private notes are never included. */
export async function personForWebhook(churchId: string, personId: string): Promise<Person> {
    const [person] = await readPersons(churchId, [personId], webhookVisibility);
    if (!person) throw personNotFound();
    return person;
}

/** Batch webhook payloads use the same redaction and identity resolution as a single Person. */
export const personsForWebhook = (churchId: string, personIds: readonly string[]) => readPersons(churchId, personIds, webhookVisibility);

/** Internal privacy projection: callers authorize staff access or validate the subject's proof before using it. */
export async function personForPrivacy(churchId: string, personId: string): Promise<Person> {
    const person = (await personAcrossChurchesForPrivacy([churchId], personId)).get(churchId);
    if (!person) throw personNotFound();
    return person;
}

/** Internal batched projection of one subject's data; callers authorize every Church first. */
export async function personAcrossChurchesForPrivacy(churchIds: readonly string[], personId: string): Promise<Map<string, Person>> {
    if (!churchIds.length) return new Map();
    const [links, identity, invitations] = await Promise.all([
        db.link.findMany({ where: { personId, churchId: { in: [...churchIds] }, church: notDeleted }, select: linkSelect }),
        effectiveIdentity(personId),
        db.invitation.findMany({
            where: { personId, churchId: { in: [...churchIds] }, church: notDeleted },
            select: { ...invitationSelect, churchId: true },
        }),
    ]);
    const invitationOf = new Map(invitations.map((row) => [row.churchId, row]));
    return new Map(
        identity
            ? links.map((link) => [
                  link.churchId,
                  toPerson(link, identity, invitationOf.get(link.churchId), { ...webhookVisibility, notes: true }),
              ])
            : [],
    );
}

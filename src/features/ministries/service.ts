import { Prisma } from "@prisma/client";
import { createTranslator } from "next-intl";
import type { Church } from "@/features/churches/schemas";
import type { ChurchContext } from "@/features/churches/service";
import type { Locale } from "@/i18n/config";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { type MinistryRole, can, ministryRolesOf } from "@/lib/auth/permissions";
import { db, isUniqueViolation, notDeleted } from "@/lib/db";
import { emitEvent } from "@/lib/webhooks";
import type { EffectiveIdentity } from "@/features/persons/schemas";
import {
    effectiveIdentities,
    effectiveIdentity,
    lockChurch,
    pageOfPersons,
    pageOfPersonsWithLogin,
    photoUrl,
} from "@/features/persons/service";
import { clearDeletedMinistryFromInactivePlans, findMinistryBlockingReferences, lockServicePlanning } from "@/features/services/plan";
import { voidHandoversForDepartedRecipient, voidSwapsForMinistry } from "@/features/swaps/void";
import {
    type AddFromMinistryCatalogInput,
    type AddMinistryPersonInput,
    type CreateMinistryInput,
    type ListLeaderCandidatesQuery,
    type ListMinistriesQuery,
    type ListMinistryLeadersQuery,
    type ListMinistryPeopleQuery,
    type ListPeopleCandidatesQuery,
    MINISTRY_CATALOG,
    MINISTRY_CATALOG_KEYS,
    MINISTRY_COLORS,
    type MinistryCatalogEntry,
    type MinistryCatalogKey,
    type Ministry,
    type MinistryColor,
    type MinistryIcon,
    type MinistryLeader,
    type MinistryListItem,
    type MinistryPerson,
    type MinistryPersonRef,
    type NameMinistryLeaderInput,
    type UpdateMinistryInput,
    type UpdateMinistryPersonPositionsInput,
    ministrySchema,
} from "./schemas";
import { messagesFor } from "@/i18n/messages";

// Business rules of the ministries feature: a Church's Ministries. Seen by everyone linked to the Church (and the
// Instance administrator), kept by its Church administrators.

const ministrySelect = {
    id: true,
    name: true,
    description: true,
    icon: true,
    color: true,
    note: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.MinistrySelect;

type MinistryRow = Prisma.MinistryGetPayload<{ select: typeof ministrySelect }>;

// The database stores icon and colour as text: anything outside the lists is a bug, not data to pass on
const toMinistry = (row: MinistryRow): Ministry => ({
    ...row,
    icon: ministrySchema.shape.icon.parse(row.icon),
    color: ministrySchema.shape.color.parse(row.color),
});

/** Names (already trimmed by the contract) are compared lower-cased. */
const nameKeyOf = (name: string) => name.toLowerCase();

/**
 * The Church's Ministries in alphabetical order (case-insensitive), optionally only those whose name matches `search`,
 * each with its leaders and the actor's standing in it.
 */
export async function listMinistries(context: ChurchContext, query: ListMinistriesQuery): Promise<Paginated<MinistryListItem>> {
    authorize(context, "church:ministries");
    const where: Prisma.MinistryWhereInput = {
        churchId: context.church.id,
        ...notDeleted,
        ...(query.search && { name: { contains: query.search, mode: "insensitive" } }),
    };
    const [rows, total] = await Promise.all([
        db.ministry.findMany({
            where,
            select: {
                ...ministrySelect,
                leaders: { where: activeLeadership, select: { link: { select: { id: true, personId: true, guardianName: true } } } },
                // Only whether the actor serves in it: without a Link, nowhere
                people: { where: context.link ? { ...activeServing, linkId: context.link.id } : { id: { in: [] } }, select: { id: true } },
            },
            orderBy: [{ nameKey: "asc" }, { id: "asc" }],
            ...toPrismaPage(query),
        }),
        db.ministry.count({ where }),
    ]);
    const leaders = await leadersByPersonId(rows.flatMap((row) => row.leaders.map(({ link }) => link.personId)));
    const data = rows.map(({ leaders: marks, people, ...row }): MinistryListItem => {
        const leading = Boolean(context.link && marks.some(({ link }) => link.id === context.link!.id));
        const ministryRoles = { ministryRoles: ministryRolesOf(context.churchRoles, leading) };
        return {
            ...toMinistry(row),
            leaders: sortByName(
                marks.flatMap(({ link }) => {
                    const leader = leaders.get(link.personId);
                    return leader ? [{ ...leader, ...minorMark(context, link.guardianName) }] : [];
                }),
            ),
            leading,
            canManageLeaders: can(ministryRoles, "ministry:manage-leaders"),
            canManagePeople: can(ministryRoles, "ministry:manage-people"),
            serving: people.length > 0,
        };
    });
    return { data, pagination: { page: query.page, pageSize: query.pageSize, total } };
}

const nameTaken = () => ApiError.conflict("Another Ministry of this Church already has this name", "MINISTRY_NAME_TAKEN");

/** Writes a new Ministry of the Church and its `ministry.create` audit entry, inside the given transaction. */
async function insertMinistry(
    tx: Prisma.TransactionClient,
    churchId: string,
    userId: string | null,
    data: { name: string; description?: string | null; icon: MinistryIcon; color: MinistryColor },
): Promise<Ministry> {
    const row = await tx.ministry.create({ data: { ...data, nameKey: nameKeyOf(data.name), churchId }, select: ministrySelect });
    await audit(
        {
            action: "ministry.create",
            userId,
            entity: "ministry",
            entityId: row.id,
            churchId,
            metadata: { name: row.name, icon: row.icon, color: row.color },
        },
        tx,
    );
    return toMinistry(row);
}

/** The first colour, in palette order, no Ministry of the Church uses; the first one when all are used. */
async function firstFreeColor(churchId: string, tx: Prisma.TransactionClient | typeof db): Promise<MinistryColor> {
    const used = await tx.ministry.findMany({ where: { churchId, ...notDeleted }, select: { color: true }, distinct: ["color"] });
    const taken = new Set(used.map(({ color }) => color));
    return MINISTRY_COLORS.find((color) => !taken.has(color)) ?? MINISTRY_COLORS[0];
}

/** The colour a new Ministry gets when none is chosen (the "New Ministry" dialog starts with it). */
export async function suggestedMinistryColor(context: ChurchContext): Promise<MinistryColor> {
    authorize(context, "church:ministries");
    return firstFreeColor(context.church.id, db);
}

const ministryNotFound = () => ApiError.notFound("Ministry not found", "MINISTRY_NOT_FOUND");

/** A Ministry of this Church — another Church's, or a deleted one (ADR 0004), is "not found", like an unknown one. */
export async function getMinistry(context: ChurchContext, id: string): Promise<Ministry> {
    authorize(context, "church:ministries");
    const row = await db.ministry.findFirst({ where: { id, churchId: context.church.id, ...notDeleted }, select: ministrySelect });
    if (!row) throw ministryNotFound();
    return toMinistry(row);
}

/** Without an icon it gets the generic `users`; without a colour, the first one the Church doesn't use yet. */
export async function createMinistry(context: ChurchContext, input: CreateMinistryInput): Promise<Ministry> {
    authorize(context, "church:manage-ministries");
    const { actor, church } = context;
    let ministry: Ministry;
    try {
        ministry = await db.$transaction(async (tx) =>
            insertMinistry(tx, church.id, actor.userId, { ...input, color: input.color ?? (await firstFreeColor(church.id, tx)) }),
        );
    } catch (error) {
        if (isUniqueViolation(error)) throw nameTaken();
        throw error;
    }
    await emitEvent({ churchId: church.id, type: "ministry.created", data: ministry });
    return ministry;
}

const withoutNote = ({ note: _note, ...rest }: UpdateMinistryInput) => rest;

/** The fields of `input` whose value differs from the Ministry's (those not sent are left out). */
function changedFields(input: UpdateMinistryInput, current: Ministry): UpdateMinistryInput {
    const { name, description, icon, color, note } = input;
    return {
        ...(note !== undefined && note !== current.note && { note }),
        ...(name !== undefined && name !== current.name && { name }),
        ...(description !== undefined && description !== current.description && { description }),
        ...(icon !== undefined && icon !== current.icon && { icon }),
        ...(color !== undefined && color !== current.color && { color }),
    };
}

/**
 * Changes only the fields sent, under the same name rule as creation. The note alone may be changed by the Ministry's
 * leaders too; everything else is the Church administrators'. `expectedUpdatedAt` (from If-Match) makes it fail with
 * 412 when someone else changed the Ministry meanwhile.
 */
export async function updateMinistry(
    context: ChurchContext,
    id: string,
    input: UpdateMinistryInput,
    expectedUpdatedAt?: Date,
): Promise<Ministry> {
    const { note, ...settings } = input;
    if (note === undefined || Object.values(settings).some((value) => value !== undefined)) authorize(context, "church:manage-ministries");
    if (note !== undefined) authorize(await resolveMinistryContext(context, id), "ministry:edit-note");
    const { actor, church } = context;
    const current = await getMinistry(context, id);
    // Only what actually changes is written, audited and announced (a whole GET body sent back changes nothing)
    const changed = changedFields(input, current);
    if (Object.keys(changed).length === 0) {
        if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== current.updatedAt.getTime()) throw ApiError.preconditionFailed();
        return current;
    }

    try {
        await db.$transaction(async (tx) => {
            const { count } = await tx.ministry.updateMany({
                where: { id, churchId: church.id, ...notDeleted, ...(expectedUpdatedAt && { updatedAt: expectedUpdatedAt }) },
                data: { ...changed, ...(changed.name !== undefined && { nameKey: nameKeyOf(changed.name) }) },
            });
            if (!count) throw ApiError.preconditionFailed();
            await audit(
                {
                    action: "ministry.update",
                    userId: actor.userId,
                    entity: "ministry",
                    entityId: id,
                    churchId: church.id,
                    // The note is free text the Church writes: whether it changed, never what it says
                    metadata: { ...withoutNote(changed), ...(changed.note !== undefined && { note: changed.note ? "set" : "cleared" }) },
                },
                tx,
            );
        });
    } catch (error) {
        if (isUniqueViolation(error)) throw nameTaken();
        throw error;
    }
    const ministry = await getMinistry(context, id);
    await emitEvent({ churchId: church.id, type: "ministry.updated", data: ministry });
    return ministry;
}

/**
 * Deletes a Ministry and ends its leaderships and serving marks. Blocked while any future Service or a Service
 * series that can still generate Services expects it (in the scheduling slice, a published Schedule must go
 * through its removal flow before unlinking the Ministry). Logical (ADR 0004): it is not found for anyone
 * afterwards and its name is free again, while past Services and audit entries keep its name for history.
 */
export async function deleteMinistry(context: ChurchContext, id: string): Promise<void> {
    authorize(context, "church:manage-ministries");
    const { actor, church } = context;
    const ministry = await getMinistry(context, id);
    await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        await lockChurch(tx, church.id);
        const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT "id" FROM "ministry"
            WHERE "id" = ${id} AND "churchId" = ${church.id} AND "deletedAt" IS NULL
            FOR UPDATE
        `;
        if (!locked.length) throw ministryNotFound();
        const blocking = await findMinistryBlockingReferences(tx, church.id, id, church.timeZone);
        if (blocking.totalServices > 0 || blocking.totalSeries > 0) {
            throw ApiError.conflict(
                "Remove this Ministry from future Services and active Service series before deleting it",
                "MINISTRY_IN_USE",
                blocking,
            );
        }
        const now = new Date();
        const { count } = await tx.ministry.updateMany({
            where: { id, churchId: church.id, ...notDeleted },
            data: { deletedAt: now },
        });
        // Deleted meanwhile by someone else
        if (!count) throw ministryNotFound();
        await clearDeletedMinistryFromInactivePlans(tx, context, id, now);
        await voidSwapsForMinistry(tx, church, id, { userId: actor.userId, now });
        // Nobody leads a Ministry that no longer exists: the entry records whose leadership ended with it
        const leaders = await tx.ministryLeader.findMany({
            where: { ministryId: id, ...activeLeadership },
            select: { link: { select: { personId: true } } },
        });
        await tx.ministryLeader.updateMany({ where: { ministryId: id, ...activeLeadership }, data: { deletedAt: now } });
        // Nor serves in it: its marks end with it, said by `ministry.deleted` alone (no per-person events)
        await endServingMarks(tx, { ministryId: id }, now);
        const leaderIds = leaders.map(({ link }) => link.personId);
        await audit(
            {
                action: "ministry.delete",
                userId: actor.userId,
                entity: "ministry",
                entityId: id,
                churchId: church.id,
                metadata: { name: ministry.name, ...(leaderIds.length > 0 && { leaderIds }) },
            },
            tx,
        );
    });
    await emitEvent({ churchId: church.id, type: "ministry.deleted", data: ministry });
}

// ── Catalogue of default Ministries ──────────────────────────────────────────

/** The default Ministries, in catalogue order, named in a language (`MinistryCatalog` in `messages/<locale>.json`). */
export async function ministryCatalogIn(locale: Locale): Promise<Omit<MinistryCatalogEntry, "available">[]> {
    const messages = await messagesFor(locale);
    const t = createTranslator({ locale, messages, namespace: "MinistryCatalog" });
    return MINISTRY_CATALOG_KEYS.map((key) => ({ key, name: t(key), ...MINISTRY_CATALOG[key] }));
}

/**
 * The catalogue in the Church's current default language. An entry is available when no Ministry of the Church (not
 * deleted) has its name, compared as names are (ignoring case and surrounding spaces).
 */
async function catalogOf(church: Pick<Church, "id" | "defaultLanguage">, tx: Prisma.TransactionClient | typeof db) {
    const entries = await ministryCatalogIn(church.defaultLanguage);
    const taken = await tx.ministry.findMany({
        where: { churchId: church.id, ...notDeleted, nameKey: { in: entries.map(({ name }) => nameKeyOf(name)) } },
        select: { nameKey: true },
    });
    const takenKeys = new Set(taken.map(({ nameKey }) => nameKey));
    return entries.map((entry): MinistryCatalogEntry => ({ ...entry, available: !takenKeys.has(nameKeyOf(entry.name)) }));
}

/** The eight default Ministries, named in the Church's default language, with whether the Church can still add each. */
export async function getMinistryCatalog(context: ChurchContext): Promise<MinistryCatalogEntry[]> {
    authorize(context, "church:ministries");
    return catalogOf(context.church, db);
}

const catalogEntryUnavailable = () =>
    ApiError.conflict("A Ministry of this Church already has the name of this default Ministry", "MINISTRY_CATALOG_ENTRY_UNAVAILABLE");

/**
 * Adds catalogue entries to a Church **inside the given transaction** (the churches feature uses it while creating a
 * Church, so the Church and its Ministries are created together): each named in the Church's default language, with
 * its icon and colour, no description, audited as `ministry.create`. Emits no event: the caller does, after commit,
 * when the Church can have endpoints. An entry the Church already has is a conflict.
 */
export async function addCatalogMinistries(
    tx: Prisma.TransactionClient,
    church: Pick<Church, "id" | "defaultLanguage">,
    /** Who adds them (null: the seed) */
    userId: string | null,
    keys: readonly MinistryCatalogKey[],
): Promise<Ministry[]> {
    const entries = (await catalogOf(church, tx)).filter(({ key }) => keys.includes(key));
    if (entries.some(({ available }) => !available)) throw catalogEntryUnavailable();
    const ministries: Ministry[] = [];
    // One at a time, in catalogue order (at most eight): their audit entries keep that order
    for (const { name, icon, color } of entries) {
        // eslint-disable-next-line advenia/no-query-in-loop -- at most 8 default Ministries, inserted in catalogue order for audit ordering
        ministries.push(await insertMinistry(tx, church.id, userId, { name, icon, color }));
    }
    return ministries;
}

/** Adds default Ministries the Church does not have yet (in catalogue order), each sent as `ministry.created`. */
export async function addFromMinistryCatalog(context: ChurchContext, input: AddFromMinistryCatalogInput): Promise<Ministry[]> {
    authorize(context, "church:manage-ministries");
    const { actor, church } = context;
    let ministries: Ministry[];
    try {
        ministries = await db.$transaction((tx) => addCatalogMinistries(tx, church, actor.userId, input.keys));
    } catch (error) {
        // Added meanwhile by someone else: the unique name index refused it
        if (isUniqueViolation(error)) throw catalogEntryUnavailable();
        throw error;
    }
    for (const ministry of ministries) await emitEvent({ churchId: church.id, type: "ministry.created", data: ministry });
    return ministries;
}

// ── Ministry leaders ─────────────────────────────────────────────────────────

/** Leader marks still in force (the leadership did not end). */
const activeLeadership = { ...notDeleted } satisfies Prisma.MinistryLeaderWhereInput;

/** A minor mark is visible to administrators and Ministry leaders, including outside their own Ministries. */
const minorMark = (context: ChurchContext, guardianName: string | null): Pick<MinistryLeader, "minor"> =>
    can(context, "church:people") && guardianName !== null ? { minor: true } : {};

/** A Ministry leader as the contract shows them: name and photo only, never contact details. */
const toLeader = ({ personId, name, photo }: EffectiveIdentity): MinistryLeader => ({ personId, name, photo });

const sortByName = (leaders: MinistryLeader[]) =>
    leaders.toSorted((a, b) => a.name.localeCompare(b.name) || a.personId.localeCompare(b.personId));

/** Leaders' names and photos by Person id, through their effective identity. */
async function leadersByPersonId(personIds: string[]): Promise<Map<string, MinistryLeader>> {
    const identities = await effectiveIdentities(personIds);
    return new Map([...identities].map(([personId, identity]) => [personId, toLeader(identity)]));
}

/** A page of leaders by name, photo and the minor mark where visible. Leaders always have a login. */
async function pageOfPeople(
    context: ChurchContext,
    links: readonly { personId: string; guardianName: string | null }[],
    query: ListMinistryLeadersQuery & { search?: string },
): Promise<Paginated<MinistryLeader>> {
    const page = await pageOfPersonsWithLogin(
        links.map(({ personId }) => personId),
        query,
    );
    const guardianNameOf = new Map(links.map((link) => [link.personId, link.guardianName]));
    return {
        ...page,
        data: page.data.map((identity) => ({
            ...toLeader(identity),
            ...minorMark(context, guardianNameOf.get(identity.personId) ?? null),
        })),
    };
}

/** One leader as the contract shows them (null: no such Person). */
async function leaderOf(personId: string): Promise<MinistryLeader | null> {
    const identity = await effectiveIdentity(personId);
    return identity && toLeader(identity);
}

/** The `ministry.leader-add` / `ministry.leader-remove` entry of a Ministry in its Church's audit log. */
const auditLeadership = (
    tx: Prisma.TransactionClient,
    entry: { action: "ministry.leader-add" | "ministry.leader-remove"; userId: string | null; churchId: string; ministryId: string },
    metadata: Prisma.InputJsonObject,
) =>
    audit(
        { action: entry.action, userId: entry.userId, entity: "ministry", entityId: entry.ministryId, churchId: entry.churchId, metadata },
        tx,
    );

/** A Ministry of the Church and the actor's standing in it: what every leader operation starts from. */
export type MinistryContext = ChurchContext & {
    ministry: Ministry;
    /** Whether the actor's active Link leads this Ministry */
    leading: boolean;
    /** Whether the actor's active Link serves in this Ministry (so they may leave it) */
    serving: boolean;
    /** Checked with `can(context, "ministry:...")` / `authorize(context, ...)` (src/lib/auth/permissions.ts) */
    ministryRoles: readonly MinistryRole[];
};

/** Resolves a Ministry of the Church for the actor (a deleted or another Church's one is not found). */
export async function resolveMinistryContext(context: ChurchContext, ministryId: string): Promise<MinistryContext> {
    const ministry = await getMinistry(context, ministryId);
    const [leadership, serving] = context.link
        ? await Promise.all([
              db.ministryLeader.findFirst({ where: { ministryId, linkId: context.link.id, ...activeLeadership }, select: { id: true } }),
              db.ministryPerson.findFirst({ where: { ministryId, linkId: context.link.id, ...activeServing }, select: { id: true } }),
          ])
        : [null, null];
    const leading = Boolean(leadership);
    return { ...context, ministry, leading, serving: Boolean(serving), ministryRoles: ministryRolesOf(context.churchRoles, leading) };
}

/** The Ministry's leaders, by name — seen by everyone linked to the Church. */
export async function listMinistryLeaders(
    context: ChurchContext,
    ministryId: string,
    query: ListMinistryLeadersQuery,
): Promise<Paginated<MinistryLeader>> {
    const { ministry } = await resolveMinistryContext(context, ministryId);
    const marks = await db.ministryLeader.findMany({
        where: { ministryId: ministry.id, ...activeLeadership },
        select: { link: { select: { personId: true, guardianName: true } } },
    });
    return pageOfPeople(
        context,
        marks.map(({ link }) => link),
        query,
    );
}

/**
 * Who may be named leader of the Ministry: the Church's active Persons with a login (its administrators included) not
 * leading it yet, by name. The minor mark is visible too; contacts stay private.
 */
export async function listLeaderCandidates(
    context: ChurchContext,
    ministryId: string,
    query: ListLeaderCandidatesQuery,
): Promise<Paginated<MinistryLeader>> {
    const ministryContext = await resolveMinistryContext(context, ministryId);
    authorize(ministryContext, "ministry:manage-leaders");
    const links = await db.link.findMany({
        where: {
            churchId: context.church.id,
            active: true,
            ministryLeaders: { none: { ministryId, ...activeLeadership } },
        },
        select: { personId: true, guardianName: true },
    });
    return pageOfPeople(context, links, query);
}

const candidateNotFound = () => ApiError.notFound("This Person has no active Link in the Church", "LEADER_CANDIDATE_NOT_FOUND");
const leaderNotFound = () => ApiError.notFound("This Person doesn't lead the Ministry", "MINISTRY_LEADER_NOT_FOUND");

/**
 * Names a Person with an active Link in the Church leader of the Ministry (a Church administrator or one of its
 * leaders). Naming someone already leading changes nothing (`added: false`).
 */
export async function nameMinistryLeader(
    context: ChurchContext,
    ministryId: string,
    input: NameMinistryLeaderInput,
): Promise<{ leader: MinistryLeader; added: boolean }> {
    const ministryContext = await resolveMinistryContext(context, ministryId);
    authorize(ministryContext, "ministry:manage-leaders");
    const { actor, church } = context;
    const [link, leader] = await Promise.all([
        db.link.findFirst({
            where: { personId: input.personId, churchId: church.id, active: true },
            select: { id: true, person: { select: { userId: true } } },
        }),
        leaderOf(input.personId),
    ]);
    if (!link || !leader) throw candidateNotFound();
    // Whoever leads signs in to do it
    if (!link.person.userId) throw ApiError.conflict("Only a Person with a login can lead a Ministry", "PERSON_WITHOUT_LOGIN");

    const added = await db
        .$transaction(async (tx) => {
            const existing = await tx.ministryLeader.findFirst({
                where: { ministryId, linkId: link.id, ...activeLeadership },
                select: { id: true },
            });
            if (existing) return false;
            await tx.ministryLeader.create({ data: { ministryId, linkId: link.id } });
            const entry = { action: "ministry.leader-add", userId: actor.userId, churchId: church.id, ministryId } as const;
            await auditLeadership(tx, entry, { leaderId: leader.personId });
            return true;
        })
        .catch((error: unknown) => {
            // Named at the same moment by someone else: the unique index kept one leadership
            if (isUniqueViolation(error)) return false;
            throw error;
        });
    if (added)
        await emitEvent({ churchId: church.id, type: "ministry.leader_added", data: { ministryId, leader }, personId: leader.personId });
    return { leader, added };
}

/**
 * Ends a leadership of the Ministry (a Church administrator or one of its leaders); a leader removing themselves is
 * stepping down, allowed even if it leaves the Ministry without a leader.
 */
export async function removeMinistryLeader(context: ChurchContext, ministryId: string, personId: string): Promise<void> {
    const ministryContext = await resolveMinistryContext(context, ministryId);
    authorize(ministryContext, "ministry:manage-leaders");
    const { actor, church } = context;
    const leader = await leaderOf(personId);
    if (!leader) throw leaderNotFound();
    await db.$transaction(async (tx) => {
        const { count } = await tx.ministryLeader.updateMany({
            where: { ministryId, link: { personId, churchId: church.id }, ...activeLeadership },
            data: { deletedAt: new Date() },
        });
        // Not a leader (or removed meanwhile by someone else)
        if (!count) throw leaderNotFound();
        const entry = { action: "ministry.leader-remove", userId: actor.userId, churchId: church.id, ministryId } as const;
        await auditLeadership(tx, entry, { leaderId: personId, steppingDown: personId === context.link?.personId });
    });
    await emitEvent({ churchId: church.id, type: "ministry.leader_removed", data: { ministryId, leader }, personId });
}

/**
 * Ends every leadership of a Link **inside the given transaction** (the churches feature, while deactivating it), each
 * in its Ministry's audit entries as a `ministry.leader-remove` caused by the deactivation. Returns the Ministries whose
 * leadership ended, for `announceEndedLeaderships` after commit.
 */
export async function endLinkLeaderships(
    tx: Prisma.TransactionClient,
    link: { id: string; personId: string; churchId: string },
    /** Who deactivated the Link */
    actorId: string | null,
): Promise<string[]> {
    const marks = await tx.ministryLeader.findMany({
        where: { linkId: link.id, ...activeLeadership, ministry: notDeleted },
        select: { ministryId: true },
    });
    await tx.ministryLeader.updateMany({ where: { linkId: link.id, ...activeLeadership }, data: { deletedAt: new Date() } });
    for (const { ministryId } of marks) {
        const entry = { action: "ministry.leader-remove", userId: actorId, churchId: link.churchId, ministryId } as const;
        // eslint-disable-next-line advenia/no-query-in-loop -- bounded by the Ministries one Person leads
        await auditLeadership(tx, entry, { leaderId: link.personId, linkDeactivated: true });
    }
    return marks.map(({ ministryId }) => ministryId);
}

/** Sends `ministry.leader_removed` for leaderships `endLinkLeaderships` ended, once committed. */
export async function announceEndedLeaderships(churchId: string, personId: string, ministryIds: string[]): Promise<void> {
    if (ministryIds.length === 0) return;
    const leader = await leaderOf(personId);
    if (!leader) return;
    for (const ministryId of ministryIds)
        await emitEvent({ churchId, type: "ministry.leader_removed", data: { ministryId, leader }, personId });
}

// ── Who serves in a Ministry ─────────────────────────────────────────────────

/** Serving marks still in force (not removed, left or ended with the Ministry). */
const activeServing = { ...notDeleted } satisfies Prisma.MinistryPersonWhereInput;

/** Active selected explicit Positions of a serving mark, sorted alphabetically. */
const activeSelectedPositionsSelect = {
    where: { position: { archivedAt: null } },
    select: { position: { select: { id: true, name: true } } },
    orderBy: [{ position: { nameKey: "asc" } }, { position: { id: "asc" } }],
} satisfies Prisma.MinistryPerson$positionsArgs;

/** Soft-deletes active serving marks matching `where`, clearing their specific Position selections. */
async function endServingMarks(tx: Prisma.TransactionClient, where: Prisma.MinistryPersonWhereInput, now: Date): Promise<number> {
    const activeMarks = await tx.ministryPerson.findMany({
        where: { ...where, ...activeServing },
        select: { id: true },
    });
    if (!activeMarks.length) return 0;
    const markIds = activeMarks.map(({ id }) => id);
    await tx.ministryPersonPosition.deleteMany({ where: { ministryPersonId: { in: markIds } } });
    await tx.ministryPerson.updateMany({
        where: { id: { in: markIds }, ...activeServing },
        data: { deletedAt: now, allPositions: true },
    });
    return markIds.length;
}

/**
 * Cross-feature privacy helper: returns each Church's active serving Position scopes (`allPositions` + active Position
 * names) for a Person's Links. The privacy service authorizes the caller before calling this helper.
 */
export async function servingPositionsForPrivacy(
    churchIds: readonly string[],
    personId: string,
): Promise<Map<string, Map<string, { allPositions: boolean; positions: string[] }>>> {
    if (!churchIds.length) return new Map();
    const rows = await db.ministryPerson.findMany({
        where: { ...activeServing, ministry: notDeleted, link: { personId, churchId: { in: [...churchIds] } } },
        select: {
            ministryId: true,
            allPositions: true,
            link: { select: { churchId: true } },
            positions: activeSelectedPositionsSelect,
        },
    });
    const byChurch = new Map<string, Map<string, { allPositions: boolean; positions: string[] }>>();
    for (const row of rows) {
        let byMinistry = byChurch.get(row.link.churchId);
        if (!byMinistry) {
            byMinistry = new Map();
            byChurch.set(row.link.churchId, byMinistry);
        }
        byMinistry.set(row.ministryId, {
            allPositions: row.allPositions,
            positions: row.allPositions ? [] : row.positions.map(({ position }) => position.name),
        });
    }
    return byChurch;
}

/** A Person as candidates and webhooks name them: name and photo only. */
const toPersonRef = (churchId: string, identity: EffectiveIdentity): MinistryPersonRef => ({
    personId: identity.personId,
    name: identity.name,
    photo: photoUrl(churchId, identity),
});

/** One Person as a candidate or a webhook names them (null: no such Person). */
async function personRefOf(churchId: string, personId: string): Promise<MinistryPersonRef | null> {
    const identity = await effectiveIdentity(personId);
    return identity && toPersonRef(churchId, identity);
}

/**
 * Who serves in the Ministry, by name: everyone linked to the Church sees names and photos; its leaders, the Church's
 * administrators and the Instance administrator also the contacts and the inactive (`filter: "inactive"`, 403 to
 * anyone else). A deactivated Link keeps serving, out of the default list.
 */
export async function listMinistryPeople(
    context: ChurchContext,
    ministryId: string,
    query: ListMinistryPeopleQuery,
): Promise<Paginated<MinistryPerson>> {
    const ministryContext = await resolveMinistryContext(context, ministryId);
    const details = can(ministryContext, "ministry:people-details");
    const managesPeople = can(ministryContext, "ministry:manage-people");
    if (query.filter === "inactive") authorize(ministryContext, "ministry:people-details");
    const [marks, hasActiveExplicitPositions] = await Promise.all([
        db.ministryPerson.findMany({
            where: { ministryId, ...activeServing, link: { active: query.filter === "active" } },
            select: {
                allPositions: true,
                updatedAt: true,
                positions: activeSelectedPositionsSelect,
                link: { select: { personId: true, active: true, guardianName: true } },
            },
        }),
        managesPeople
            ? db.position.findFirst({ where: { ministryId, archivedAt: null }, select: { id: true } }).then(Boolean)
            : Promise.resolve(false),
    ]);
    const markOf = new Map(
        marks.map((mark) => [
            mark.link.personId,
            {
                active: mark.link.active,
                minor: mark.link.guardianName !== null,
                allPositions: mark.allPositions,
                positions: mark.allPositions ? [] : mark.positions.map(({ position }) => position),
                updatedAt: mark.updatedAt,
            },
        ]),
    );
    const page = await pageOfPersons([...markOf.keys()], query);
    const churchId = context.church.id;
    return {
        ...page,
        data: page.data.map((identity): MinistryPerson => {
            const mark = markOf.get(identity.personId)!;
            return {
                ...toPersonRef(churchId, identity),
                ...(can(context, "church:people") && { minor: mark.minor }),
                ...(details && { phone: identity.phone, email: identity.email, active: mark.active }),
                allPositions: mark.allPositions,
                positions: mark.positions,
                ...(managesPeople && {
                    hasNoActivePositions: !mark.allPositions && mark.positions.length === 0 && hasActiveExplicitPositions,
                    updatedAt: mark.updatedAt,
                }),
            };
        }),
    };
}

/**
 * Who may be added to the Ministry: the Church's active Persons, with or without a login, not serving in it yet, by name.
 * Names, photos and minor marks let a leader search the whole Church while contacts stay private.
 */
export async function listPeopleCandidates(
    context: ChurchContext,
    ministryId: string,
    query: ListPeopleCandidatesQuery,
): Promise<Paginated<MinistryPersonRef>> {
    const ministryContext = await resolveMinistryContext(context, ministryId);
    authorize(ministryContext, "ministry:manage-people");
    const links = await db.link.findMany({
        where: { churchId: context.church.id, active: true, ministryPeople: { none: { ministryId, ...activeServing } } },
        select: { personId: true, guardianName: true },
    });
    const page = await pageOfPersons(
        links.map(({ personId }) => personId),
        query,
    );
    const guardianNameOf = new Map(links.map((link) => [link.personId, link.guardianName]));
    return {
        ...page,
        data: page.data.map((identity) => ({
            ...toPersonRef(context.church.id, identity),
            ...minorMark(context, guardianNameOf.get(identity.personId) ?? null),
        })),
    };
}

const personCandidateNotFound = () =>
    ApiError.notFound("This Person has no active Link in the Church", "MINISTRY_PERSON_CANDIDATE_NOT_FOUND");
const ministryPersonNotFound = () => ApiError.notFound("This Person doesn't serve in the Ministry", "MINISTRY_PERSON_NOT_FOUND");
const ministryPersonPositionsRequired = () =>
    ApiError.badRequest("Select at least one active Position of this Ministry", "MINISTRY_PERSON_POSITIONS_REQUIRED");
const ministryPersonPositionInvalid = () =>
    ApiError.badRequest("One or more selected Positions are not active in this Ministry", "MINISTRY_PERSON_POSITION_INVALID");

/**
 * The `ministry.person-add` / `ministry.person-remove` entry in the Church's audit log: on the Person (as every entry
 * about someone in the Church), naming the Ministry.
 */
const auditServing = (
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    action: "ministry.person-add" | "ministry.person-remove",
    { personId, ministryId, left }: { personId: string; ministryId: string; left?: boolean },
) =>
    audit(
        {
            action,
            userId: context.actor.userId,
            entity: "person",
            entityId: personId,
            churchId: context.church.id,
            metadata: { ministryId, ...(left !== undefined && { left }) },
        },
        tx,
    );

/**
 * Adds an active Person of the Church to who serves in the Ministry (a Church administrator or one of its leaders: a
 * person never joins by themselves). Adding someone already serving changes nothing (`added: false`).
 */
export async function addMinistryPerson(
    context: ChurchContext,
    ministryId: string,
    input: AddMinistryPersonInput,
): Promise<{ person: MinistryPersonRef; added: boolean }> {
    const ministryContext = await resolveMinistryContext(context, ministryId);
    authorize(ministryContext, "ministry:manage-people");
    const { church } = context;
    const [link, person] = await Promise.all([
        db.link.findFirst({ where: { personId: input.personId, churchId: church.id, active: true }, select: { id: true } }),
        personRefOf(church.id, input.personId),
    ]);
    if (!link || !person) throw personCandidateNotFound();

    const added = await db
        .$transaction(async (tx) => {
            const existing = await tx.ministryPerson.findFirst({
                where: { ministryId, linkId: link.id, ...activeServing },
                select: { id: true },
            });
            if (existing) return false;
            await tx.ministryPerson.create({ data: { ministryId, linkId: link.id }, select: { id: true } });
            await auditServing(tx, context, "ministry.person-add", { personId: person.personId, ministryId });
            return true;
        })
        .catch((error: unknown) => {
            // Added at the same moment by someone else: the unique index kept one mark
            if (isUniqueViolation(error)) return false;
            throw error;
        });
    if (added)
        await emitEvent({ churchId: church.id, type: "ministry.person_added", data: { ministryId, person }, personId: person.personId });
    return { person, added };
}

/**
 * Sets whether an active Person serving in a Ministry is open to any Position (`allPositions: true`) or limited to
 * specific active explicit Positions (`allPositions: false`, at least one active Position of the Ministry).
 */
export async function updateMinistryPersonPositions(
    context: ChurchContext,
    ministryId: string,
    personId: string,
    input: UpdateMinistryPersonPositionsInput,
    expectedUpdatedAt?: Date,
): Promise<MinistryPerson> {
    const ministryContext = await resolveMinistryContext(context, ministryId);
    authorize(ministryContext, "ministry:manage-people");
    const { church } = context;
    const uniquePositionIds = input.allPositions ? [] : [...new Set(input.positionIds)];
    if (!input.allPositions && uniquePositionIds.length === 0) throw ministryPersonPositionsRequired();

    const updated = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        await lockChurch(tx, church.id);
        const lockedMinistry = await tx.$queryRaw<{ id: string }[]>`
            SELECT "id" FROM "ministry"
            WHERE "id" = ${ministryId} AND "churchId" = ${church.id} AND "deletedAt" IS NULL
            FOR UPDATE
        `;
        if (!lockedMinistry.length) throw ministryNotFound();

        const mark = await tx.ministryPerson.findFirst({
            where: { ministryId, link: { personId, churchId: church.id, active: true }, ...activeServing },
            select: { id: true, updatedAt: true, link: { select: { active: true, guardianName: true } } },
        });
        if (!mark) throw ministryPersonNotFound();
        if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== mark.updatedAt.getTime()) throw ApiError.preconditionFailed();

        let selectedPositions: { id: string; name: string }[] = [];
        if (!input.allPositions) {
            const rows = await tx.position.findMany({
                where: { ministryId, id: { in: uniquePositionIds }, archivedAt: null },
                select: { id: true, name: true },
                orderBy: [{ nameKey: "asc" }, { id: "asc" }],
            });
            if (rows.length !== uniquePositionIds.length) throw ministryPersonPositionInvalid();
            selectedPositions = rows;
        }

        const updatedAt = nextUpdatedAt(mark.updatedAt);
        await tx.ministryPerson.update({
            where: { id: mark.id },
            data: { allPositions: input.allPositions, updatedAt },
            select: { id: true },
        });
        await tx.ministryPersonPosition.deleteMany({ where: { ministryPersonId: mark.id } });
        if (selectedPositions.length > 0) {
            await tx.ministryPersonPosition.createMany({
                data: selectedPositions.map(({ id: positionId }) => ({ ministryPersonId: mark.id, positionId })),
            });
        }

        await audit(
            {
                action: "ministry.personPositionsUpdated",
                userId: context.actor.userId,
                entity: "person",
                entityId: personId,
                churchId: church.id,
                metadata: {
                    ministryId,
                    personId,
                    allPositions: input.allPositions,
                    positionIds: selectedPositions.map(({ id }) => id).toSorted(),
                },
            },
            tx,
        );

        return {
            active: mark.link.active,
            minor: mark.link.guardianName !== null,
            allPositions: input.allPositions,
            positions: selectedPositions,
            updatedAt,
        };
    });

    const identity = await effectiveIdentity(personId);
    if (!identity) throw ministryPersonNotFound();
    return {
        ...toPersonRef(church.id, identity),
        ...(can(context, "church:people") && { minor: updated.minor }),
        phone: identity.phone,
        email: identity.email,
        active: updated.active,
        allPositions: updated.allPositions,
        positions: updated.positions,
        hasNoActivePositions: false,
        updatedAt: updated.updatedAt,
    };
}

/**
 * Removes a Person from who serves in the Ministry (a Church administrator or one of its leaders, inactive Persons
 * included), or the actor leaves it themselves — anyone serving may.
 */
export async function removeMinistryPerson(context: ChurchContext, ministryId: string, personId: string): Promise<void> {
    const ministryContext = await resolveMinistryContext(context, ministryId);
    const leaving = context.link !== null && context.link.personId === personId;
    if (!leaving) authorize(ministryContext, "ministry:manage-people");
    const { church } = context;
    const person = await personRefOf(church.id, personId);
    if (!person) throw ministryPersonNotFound();
    await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, church.id);
        await lockChurch(tx, church.id);
        const link = await tx.link.findUnique({
            where: { personId_churchId: { personId, churchId: church.id } },
            select: { id: true },
        });
        if (!link) throw ministryPersonNotFound();
        const now = new Date();
        // Not serving (or removed meanwhile by someone else)
        if (!(await endServingMarks(tx, { ministryId, linkId: link.id }, now))) throw ministryPersonNotFound();
        await voidHandoversForDepartedRecipient(tx, church, {
            ministryId,
            recipientLinkId: link.id,
            userId: context.actor.userId,
            causingLinkId: leaving ? link.id : null,
            now,
        });
        await auditServing(tx, context, "ministry.person-remove", { personId, ministryId, left: leaving });
    });
    await emitEvent({ churchId: church.id, type: "ministry.person_removed", data: { ministryId, person }, personId });
}

/**
 * Checks, before registering a Person, that each Ministry is one of the Church's (not deleted: `MINISTRY_NOT_FOUND`)
 * and that the registrant may add people to it.
 */
export async function assertMayAddPeople(context: ChurchContext, ministryIds: readonly string[]): Promise<void> {
    for (const ministryId of ministryIds) authorize(await resolveMinistryContext(context, ministryId), "ministry:manage-people");
}

/**
 * Adds a just registered Person's Link to who serves in these Ministries **inside the given transaction** (the persons
 * feature, registering them after `assertMayAddPeople`), each once and audited as `ministry.person-add`. Returns the
 * Ministries added, for `announceAddedPeople` after commit; one deleted meanwhile is not found.
 */
export async function addServingMarks(
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    personId: string,
    ministryIds: readonly string[],
): Promise<string[]> {
    // Each Ministry once: a repeat is the same Ministry, not a missing one
    const unique = [...new Set(ministryIds)];
    if (unique.length === 0) return [];
    const { church } = context;
    const link = await tx.link.findUniqueOrThrow({ where: { personId_churchId: { personId, churchId: church.id } }, select: { id: true } });
    const found = await tx.ministry.count({ where: { id: { in: unique }, churchId: church.id, ...notDeleted } });
    if (found !== unique.length) throw ministryNotFound();
    await tx.ministryPerson.createMany({ data: unique.map((ministryId) => ({ ministryId, linkId: link.id })) });
    for (const ministryId of unique) {
        // eslint-disable-next-line advenia/no-query-in-loop -- bounded by the Ministries passed in one registration
        await auditServing(tx, context, "ministry.person-add", { personId, ministryId });
    }
    return unique;
}

/** Sends `ministry.person_added` for the marks `addServingMarks` created, once committed. */
export async function announceAddedPeople(churchId: string, personId: string, ministryIds: readonly string[]): Promise<void> {
    if (ministryIds.length === 0) return;
    const person = await personRefOf(churchId, personId);
    if (!person) return;
    for (const ministryId of ministryIds)
        await emitEvent({ churchId, type: "ministry.person_added", data: { ministryId, person }, personId });
}

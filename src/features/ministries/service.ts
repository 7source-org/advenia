import { Prisma } from "@prisma/client";
import { createTranslator } from "next-intl";
import type { Church } from "@/features/churches/schemas";
import type { ChurchContext } from "@/features/churches/service";
import type { Locale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { type MinistryRole, can, ministryRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { emitEvent } from "@/lib/webhooks";
import type { EffectiveIdentity } from "@/features/persons/schemas";
import { effectiveIdentities, effectiveIdentity, pageOfPersonsWithLogin } from "@/features/persons/service";
import {
    type AddFromMinistryCatalogInput,
    type CreateMinistryInput,
    type ListLeaderCandidatesQuery,
    type ListMinistriesQuery,
    type ListMinistryLeadersQuery,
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
    type NameMinistryLeaderInput,
    type UpdateMinistryInput,
    ministrySchema,
} from "./schemas";

// Business rules of the ministries feature: a Church's Ministries. Seen by everyone linked to the Church (and the
// Instance administrator), kept by its Church administrators.

const ministrySelect = {
    id: true,
    name: true,
    description: true,
    icon: true,
    color: true,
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
            select: { ...ministrySelect, leaders: { where: activeLeadership, select: { link: { select: { id: true, personId: true } } } } },
            orderBy: [{ nameKey: "asc" }, { id: "asc" }],
            ...toPrismaPage(query),
        }),
        db.ministry.count({ where }),
    ]);
    const leaders = await leadersByPersonId(rows.flatMap((row) => row.leaders.map(({ link }) => link.personId)));
    const data = rows.map(({ leaders: marks, ...row }): MinistryListItem => {
        const leading = Boolean(context.link && marks.some(({ link }) => link.id === context.link!.id));
        return {
            ...toMinistry(row),
            leaders: sortByName(marks.flatMap(({ link }) => leaders.get(link.personId) ?? [])),
            leading,
            canManageLeaders: can({ ministryRoles: ministryRolesOf(context.churchRoles, leading) }, "ministry:manage-leaders"),
        };
    });
    return { data, pagination: { page: query.page, pageSize: query.pageSize, total } };
}

/** A unique index refused the row (checked by the database, so two simultaneous requests can't both win). */
const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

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

/** The fields of `input` whose value differs from the Ministry's (those not sent are left out). */
function changedFields(input: UpdateMinistryInput, current: Ministry): UpdateMinistryInput {
    const { name, description, icon, color } = input;
    return {
        ...(name !== undefined && name !== current.name && { name }),
        ...(description !== undefined && description !== current.description && { description }),
        ...(icon !== undefined && icon !== current.icon && { icon }),
        ...(color !== undefined && color !== current.color && { color }),
    };
}

/**
 * Changes only the fields sent, under the same name rule as creation. `expectedUpdatedAt` (from If-Match) makes it fail
 * with 412 when someone else changed the Ministry meanwhile.
 */
export async function updateMinistry(
    context: ChurchContext,
    id: string,
    input: UpdateMinistryInput,
    expectedUpdatedAt?: Date,
): Promise<Ministry> {
    authorize(context, "church:manage-ministries");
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
                    metadata: changed,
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
 * Deletes a Ministry and ends its leaderships. Logical (ADR 0004): it is not found for anyone afterwards and its name is
 * free again, while its rows stay for history and audit.
 */
export async function deleteMinistry(context: ChurchContext, id: string): Promise<void> {
    authorize(context, "church:manage-ministries");
    const { actor, church } = context;
    const ministry = await getMinistry(context, id);
    await db.$transaction(async (tx) => {
        const { count } = await tx.ministry.updateMany({
            where: { id, churchId: church.id, ...notDeleted },
            data: { deletedAt: new Date() },
        });
        // Deleted meanwhile by someone else
        if (!count) throw ministryNotFound();
        // Nobody leads a Ministry that no longer exists: the entry records whose leadership ended with it
        const leaders = await tx.ministryLeader.findMany({
            where: { ministryId: id, ...activeLeadership },
            select: { link: { select: { personId: true } } },
        });
        await tx.ministryLeader.updateMany({ where: { ministryId: id, ...activeLeadership }, data: { deletedAt: new Date() } });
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
    const messages = (await import(`../../../messages/${locale}.json`)).default;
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
    for (const { name, icon, color } of entries) ministries.push(await insertMinistry(tx, church.id, userId, { name, icon, color }));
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

/** What anyone linked to the Church sees of a leader: name and photo, never contact details. */
/** A Ministry leader as the contract shows them: name and photo only, never contact details. */
const toLeader = ({ personId, name, photo }: EffectiveIdentity): MinistryLeader => ({ personId, name, photo });

const sortByName = (leaders: MinistryLeader[]) =>
    leaders.toSorted((a, b) => a.name.localeCompare(b.name) || a.personId.localeCompare(b.personId));

/** Leaders' names and photos by Person id, through their effective identity. */
async function leadersByPersonId(personIds: string[]): Promise<Map<string, MinistryLeader>> {
    const identities = await effectiveIdentities(personIds);
    return new Map([...identities].map(([personId, identity]) => [personId, toLeader(identity)]));
}

/** A page of the given Persons, by name, as leaders are shown (name and photo only). Leaders always have a login. */
async function pageOfPeople(
    personIds: string[],
    query: ListMinistryLeadersQuery & { search?: string },
): Promise<Paginated<MinistryLeader>> {
    const page = await pageOfPersonsWithLogin(personIds, query);
    return { ...page, data: page.data.map(toLeader) };
}

/** One leader as the contract shows them (null: no such Person). */
async function leaderOf(personId: string): Promise<MinistryLeader | null> {
    const identity = await effectiveIdentity(personId);
    return identity && toLeader(identity);
}

/** The `ministry.leader-add` / `ministry.leader-remove` entry of a Ministry in its Church's audit log. */
const auditLeadership = (
    tx: Prisma.TransactionClient,
    entry: { action: "ministry.leader-add" | "ministry.leader-remove"; userId: string; churchId: string; ministryId: string },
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
    /** Checked with `can(context, "ministry:...")` / `authorize(context, ...)` (src/lib/auth/permissions.ts) */
    ministryRoles: readonly MinistryRole[];
};

/** Resolves a Ministry of the Church for the actor (a deleted or another Church's one is not found). */
export async function resolveMinistryContext(context: ChurchContext, ministryId: string): Promise<MinistryContext> {
    const ministry = await getMinistry(context, ministryId);
    const leading = context.link
        ? Boolean(
              await db.ministryLeader.findFirst({
                  where: { ministryId, linkId: context.link.id, ...activeLeadership },
                  select: { id: true },
              }),
          )
        : false;
    return { ...context, ministry, leading, ministryRoles: ministryRolesOf(context.churchRoles, leading) };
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
        select: { link: { select: { personId: true } } },
    });
    return pageOfPeople(
        marks.map(({ link }) => link.personId),
        query,
    );
}

/**
 * Who may be named leader of the Ministry: the Church's active Links (its administrators included) not leading it yet,
 * by name. Only name and photo, so a leader can search without seeing anyone's contact details.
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
        select: { personId: true },
    });
    return pageOfPeople(
        links.map(({ personId }) => personId),
        query,
    );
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
        db.link.findFirst({ where: { personId: input.personId, churchId: church.id, active: true }, select: { id: true } }),
        leaderOf(input.personId),
    ]);
    if (!link || !leader) throw candidateNotFound();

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
    if (added) await emitEvent({ churchId: church.id, type: "ministry.leader_added", data: { ministryId, leader } });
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
    await emitEvent({ churchId: church.id, type: "ministry.leader_removed", data: { ministryId, leader } });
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
    actorId: string,
): Promise<string[]> {
    const marks = await tx.ministryLeader.findMany({
        where: { linkId: link.id, ...activeLeadership, ministry: notDeleted },
        select: { ministryId: true },
    });
    await tx.ministryLeader.updateMany({ where: { linkId: link.id, ...activeLeadership }, data: { deletedAt: new Date() } });
    for (const { ministryId } of marks) {
        const entry = { action: "ministry.leader-remove", userId: actorId, churchId: link.churchId, ministryId } as const;
        await auditLeadership(tx, entry, { leaderId: link.personId, linkDeactivated: true });
    }
    return marks.map(({ ministryId }) => ministryId);
}

/** Sends `ministry.leader_removed` for leaderships `endLinkLeaderships` ended, once committed. */
export async function announceEndedLeaderships(churchId: string, personId: string, ministryIds: string[]): Promise<void> {
    if (ministryIds.length === 0) return;
    const leader = await leaderOf(personId);
    if (!leader) return;
    for (const ministryId of ministryIds) await emitEvent({ churchId, type: "ministry.leader_removed", data: { ministryId, leader } });
}

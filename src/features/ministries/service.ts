import { Prisma } from "@prisma/client";
import { createTranslator } from "next-intl";
import type { Church } from "@/features/churches/schemas";
import type { ChurchContext } from "@/features/churches/service";
import type { Locale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { db, notDeleted } from "@/lib/db";
import { emitEvent } from "@/lib/webhooks";
import {
    type AddFromMinistryCatalogInput,
    type CreateMinistryInput,
    type ListMinistriesQuery,
    MINISTRY_CATALOG,
    MINISTRY_CATALOG_KEYS,
    MINISTRY_COLORS,
    type MinistryCatalogEntry,
    type MinistryCatalogKey,
    type Ministry,
    type MinistryColor,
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

/** The Church's Ministries in alphabetical order (case-insensitive), optionally only those whose name matches `search`. */
export async function listMinistries(context: ChurchContext, query: ListMinistriesQuery): Promise<Paginated<Ministry>> {
    authorize(context, "church:ministries");
    const where: Prisma.MinistryWhereInput = {
        churchId: context.church.id,
        ...notDeleted,
        ...(query.search && { name: { contains: query.search, mode: "insensitive" } }),
    };
    const [rows, total] = await Promise.all([
        db.ministry.findMany({ where, select: ministrySelect, orderBy: [{ nameKey: "asc" }, { id: "asc" }], ...toPrismaPage(query) }),
        db.ministry.count({ where }),
    ]);
    return { data: rows.map(toMinistry), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

/** The unique name index refused the row (checked by the database, so two simultaneous requests can't both win). */
const isNameTaken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

const nameTaken = () => ApiError.conflict("Another Ministry of this Church already has this name", "MINISTRY_NAME_TAKEN");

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
        ministry = await db.$transaction(async (tx) => {
            const color = input.color ?? (await firstFreeColor(church.id, tx));
            const row = await tx.ministry.create({
                data: { ...input, nameKey: nameKeyOf(input.name), color, churchId: church.id },
                select: ministrySelect,
            });
            await audit(
                {
                    action: "ministry.create",
                    userId: actor.userId,
                    entity: "ministry",
                    entityId: row.id,
                    churchId: church.id,
                    metadata: { name: row.name, icon: row.icon, color: row.color },
                },
                tx,
            );
            return toMinistry(row);
        });
    } catch (error) {
        if (isNameTaken(error)) throw nameTaken();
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
        if (isNameTaken(error)) throw nameTaken();
        throw error;
    }
    const ministry = await getMinistry(context, id);
    await emitEvent({ churchId: church.id, type: "ministry.updated", data: ministry });
    return ministry;
}

/**
 * Deletes a Ministry. Logical (ADR 0004): it is not found for anyone afterwards and its name is free again, while its
 * row stays for history and audit.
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
        await audit(
            {
                action: "ministry.delete",
                userId: actor.userId,
                entity: "ministry",
                entityId: id,
                churchId: church.id,
                metadata: { name: ministry.name },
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
    for (const { name, icon, color } of entries) {
        const row = await tx.ministry.create({
            data: { name, nameKey: nameKeyOf(name), icon, color, churchId: church.id },
            select: ministrySelect,
        });
        await audit(
            {
                action: "ministry.create",
                userId,
                entity: "ministry",
                entityId: row.id,
                churchId: church.id,
                metadata: { name: row.name, icon: row.icon, color: row.color },
            },
            tx,
        );
        ministries.push(toMinistry(row));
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
        if (isNameTaken(error)) throw catalogEntryUnavailable();
        throw error;
    }
    for (const ministry of ministries) await emitEvent({ churchId: church.id, type: "ministry.created", data: ministry });
    return ministries;
}

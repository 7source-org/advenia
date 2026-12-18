import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { lockChurch } from "@/features/persons/service";
import { evolutionName, readEvolutionSettings } from "@/features/whatsapp/evolution-settings";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { toPrismaPage, type PaginationQuery } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { authorizeInSession } from "@/lib/auth/authorize";
import { db, notDeleted } from "@/lib/db";
import { listEvolutionGroups } from "@/lib/integrations/evolution/client";
import { consumeRateLimit } from "@/lib/rate-limit";
import { isOperation, type OperationName } from "./operations";
import type { GroupChange, GroupCreate } from "./schemas";

// The WhatsApp groups a Church administrator registered for the Church's assistant. A group is its provider
// identifier in the Church's own EvolutionAPI connection: a rename keeps it, and neither a replacement group nor
// another one with the same name is it. Groups exist on EvolutionAPI only at launch; a group's messages arrive through
// `whatsapp-group-inbound.ts`, its conversation is `whatsapp-groups.ts`, and what may be said there `group-scope.ts`.

const groupSelect = {
    id: true,
    provider: true,
    providerId: true,
    name: true,
    enabled: true,
    ministryIds: true,
    operations: true,
    createdAt: true,
    updatedAt: true,
} as const;
type Row = Prisma.AssistantGroupGetPayload<{ select: typeof groupSelect }>;
const toGroup = ({ provider: _provider, operations, ...row }: Row) => ({
    ...row,
    provider: "evolution" as const,
    operations: operations.filter(isOperation) as OperationName[],
});
export type Group = ReturnType<typeof toGroup>;

const notFound = () => ApiError.notFound("Group not found", "AI_GROUP_NOT_FOUND");
const unavailable = () => ApiError.conflict("The Church does not use EvolutionAPI", "AI_GROUPS_UNAVAILABLE");

/** The Church's EvolutionAPI connection, when it is the Church's provider and the Instance offers it. */
export async function groupConnection(churchId: string) {
    const [{ serverUrl, apiKey, enabled }, church] = await Promise.all([
        readEvolutionSettings(),
        db.church.findFirst({ where: { id: churchId, ...notDeleted, whatsappProvider: "evolution" }, select: { id: true } }),
    ]);
    if (!enabled || !serverUrl || !apiKey || !church) return null;
    return { serverUrl, apiKey, name: evolutionName(churchId) };
}

/** The groups the Church's connected number takes part in now, under a per-Church budget of calls to EvolutionAPI. */
async function connectedGroups(churchId: string) {
    const connection = await groupConnection(churchId);
    if (!connection) throw unavailable();
    await consumeRateLimit(`evolution-groups:${churchId}`, { points: 20, duration: 60 });
    return listEvolutionGroups(connection, connection.name);
}

function administer(context: ChurchContext) {
    authorizeInSession(context, "church:administer");
    return context.church.id;
}

/**
 * The groups the Church's connected number takes part in, as EvolutionAPI lists them, each with the registered group
 * of the same identifier. The names of registered groups follow what is listed (a rename), with their version kept.
 */
export async function listProviderGroups(context: ChurchContext) {
    const churchId = administer(context);
    const listed = await connectedGroups(churchId);
    const registered = await db.assistantGroup.findMany({
        where: { churchId, provider: "evolution", providerId: { in: listed.map((g) => g.id) } },
        select: { id: true, providerId: true, name: true },
    });
    const byProvider = new Map(registered.map((g) => [g.providerId, g]));
    const renamed = listed.filter((g) => g.name && byProvider.has(g.id) && byProvider.get(g.id)!.name !== g.name);
    if (renamed.length)
        await db.$executeRaw`
            UPDATE "assistantGroup" AS g SET name = r.name
            FROM unnest(${renamed.map((g) => byProvider.get(g.id)!.id)}::text[], ${renamed.map((g) => g.name)}::text[]) AS r(id, name)
            WHERE g.id = r.id
        `;
    return listed.map((g) => ({ providerId: g.id, name: g.name, size: g.size, groupId: byProvider.get(g.id)?.id ?? null }));
}

export async function listGroups(context: ChurchContext, query: PaginationQuery) {
    const churchId = administer(context);
    const where = { churchId };
    const [rows, total, connection] = await Promise.all([
        db.assistantGroup.findMany({ where, select: groupSelect, orderBy: [{ name: "asc" }, { id: "asc" }], ...toPrismaPage(query) }),
        db.assistantGroup.count({ where }),
        groupConnection(churchId),
    ]);
    return {
        data: rows.map(toGroup),
        pagination: { page: query.page, pageSize: query.pageSize, total },
        // Whether groups can be found and registered now: the Church sends WhatsApp through EvolutionAPI
        available: !!connection,
    };
}

async function findGroup(churchId: string, id: string, tx: Prisma.TransactionClient = db) {
    const row = await tx.assistantGroup.findFirst({ where: { id, churchId }, select: groupSelect });
    if (!row) throw notFound();
    return row;
}

export async function getGroup(context: ChurchContext, id: string) {
    return toGroup(await findGroup(administer(context), id));
}

/** Restrictions name only the Church's own Ministries. */
async function checkMinistries(tx: Prisma.TransactionClient, churchId: string, ids: string[] | undefined) {
    if (!ids?.length) return;
    const found = await tx.ministry.count({ where: { id: { in: ids }, churchId, ...notDeleted } });
    if (found !== new Set(ids).size) throw ApiError.badRequest("Unknown Ministry", "AI_GROUP_MINISTRY");
}

const restrictionsMetadata = (input: GroupChange) => ({
    ...(input.ministryIds && { ministries: input.ministryIds.length }),
    ...(input.operations && { operations: input.operations.length }),
});

export async function registerGroup(context: ChurchContext, input: GroupCreate) {
    const churchId = administer(context);
    // Only a group the connected number takes part in now, named by its identifier
    const listed = (await connectedGroups(churchId)).find((g) => g.id === input.providerId);
    if (!listed) throw ApiError.conflict("The connected number is not in this group", "AI_GROUP_NOT_JOINED");
    const ministryIds = [...new Set(input.ministryIds ?? [])];
    const operations = [...new Set(input.operations ?? [])];
    return db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        await checkMinistries(tx, churchId, ministryIds);
        const existing = await tx.assistantGroup.findFirst({
            where: { churchId, provider: "evolution", providerId: input.providerId },
            select: { id: true },
        });
        if (existing) throw ApiError.conflict("This group is already registered", "AI_GROUP_REGISTERED");
        const row = await tx.assistantGroup.create({
            data: {
                churchId,
                provider: "evolution",
                providerId: input.providerId,
                name: listed.name || input.providerId,
                enabled: input.enabled ?? true,
                ministryIds,
                operations,
            },
            select: groupSelect,
        });
        await audit(
            {
                action: "assistant.group-registered",
                userId: context.actor.userId,
                entity: "assistantGroup",
                entityId: row.id,
                churchId,
                // A group's name is written by its members: ids and counts only
                metadata: { enabled: row.enabled, ministries: ministryIds.length, operations: operations.length },
            },
            tx,
        );
        return toGroup(row);
    });
}

export async function updateGroup(context: ChurchContext, id: string, input: GroupChange, expected?: Date) {
    const churchId = administer(context);
    return db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        const current = await findGroup(churchId, id, tx);
        if (expected && +expected !== +current.updatedAt) throw ApiError.preconditionFailed();
        await checkMinistries(tx, churchId, input.ministryIds);
        const data: Prisma.AssistantGroupUpdateManyMutationInput = { updatedAt: nextUpdatedAt(current.updatedAt) };
        if (input.enabled !== undefined) data.enabled = input.enabled;
        if (input.ministryIds) data.ministryIds = [...new Set(input.ministryIds)];
        if (input.operations) data.operations = [...new Set(input.operations)];
        const result = await tx.assistantGroup.updateMany({ where: { id, churchId, updatedAt: current.updatedAt }, data });
        if (!result.count) throw ApiError.preconditionFailed();
        const fields = (["enabled", "ministryIds", "operations"] as const).filter((field) => input[field] !== undefined);
        await audit(
            {
                action: "assistant.group-updated",
                userId: context.actor.userId,
                entity: "assistantGroup",
                entityId: id,
                churchId,
                metadata: { fields, ...(input.enabled !== undefined && { enabled: input.enabled }), ...restrictionsMetadata(input) },
            },
            tx,
        );
        return toGroup(await findGroup(churchId, id, tx));
    });
}

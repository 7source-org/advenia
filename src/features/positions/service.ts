import { Prisma } from "@prisma/client";
import { caseFold } from "unicode-case-folding";
import type { ChurchContext } from "@/features/churches/service";
import type { Ministry } from "@/features/ministries/schemas";
import { getMinistry, resolveMinistryContext } from "@/features/ministries/service";
import { lockServicePlanning, markFuturePlansForReview, updateFutureInheritedCoverage } from "@/features/services/plan";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { db } from "@/lib/db";
import { emitEvent } from "@/lib/webhooks";
import type { CreatePositionInput, ListPositionsQuery, Position, UpdatePositionInput } from "./schemas";

const positionSelect = {
    id: true,
    ministryId: true,
    name: true,
    defaultCoverage: true,
    archivedAt: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.PositionSelect;

type PositionRow = Prisma.PositionGetPayload<{ select: typeof positionSelect }>;
const explicitPosition = (row: PositionRow): Position => ({ ...row, implicit: false });
const positionNotFound = () => ApiError.notFound("Position not found", "POSITION_NOT_FOUND");

/** Its identity is derived from the Ministry so it remains the same whenever the implicit choice returns. */
function implicitPosition(ministry: Ministry): Position {
    return {
        id: `implicit:${ministry.id}`,
        ministryId: ministry.id,
        name: null,
        implicit: true,
        defaultCoverage: 1,
        archivedAt: null,
        createdAt: ministry.createdAt,
        updatedAt: ministry.createdAt,
    };
}

export async function listPositions(context: ChurchContext, ministryId: string, query: ListPositionsQuery): Promise<Paginated<Position>> {
    const ministry = await getMinistry(context, ministryId);
    const where = { ministryId, archivedAt: null };
    const [{ name, defaultCoverage }] = toPrismaOrderBy(query.sort);
    const orderBy = name ? { nameKey: name } : { defaultCoverage };
    const [rows, explicitTotal] = await db.$transaction(
        [
            db.position.findMany({ where, select: positionSelect, orderBy: [orderBy, { id: "asc" }], ...toPrismaPage(query) }),
            db.position.count({ where }),
        ],
        { isolationLevel: "RepeatableRead" },
    );
    const data = explicitTotal ? rows.map(explicitPosition) : query.page === 1 ? [implicitPosition(ministry)] : [];
    return { data, pagination: { page: query.page, pageSize: query.pageSize, total: explicitTotal || 1 } };
}

/** Identifies a Position for historical references, even when it no longer appears among the active choices. */
export async function getPosition(context: ChurchContext, ministryId: string, id: string): Promise<Position> {
    const ministry = await getMinistry(context, ministryId);
    const implicit = implicitPosition(ministry);
    if (id === implicit.id) return implicit;
    return explicitPosition(await findExplicitPosition(db, ministryId, id));
}

async function findExplicitPosition(tx: Prisma.TransactionClient, ministryId: string, id: string): Promise<PositionRow> {
    const row = await tx.position.findFirst({ where: { id, ministryId }, select: positionSelect });
    if (!row) throw positionNotFound();
    return row;
}

type PositionChange = { action: "create" | "update" | "archive"; row: PositionRow; changedFields: string[] };

async function changePosition(
    context: ChurchContext,
    ministryId: string,
    change: (tx: Prisma.TransactionClient) => Promise<PositionChange | { row: PositionRow }>,
): Promise<Position> {
    const ministry = await resolveMinistryContext(context, ministryId);
    authorize(ministry, "ministry:manage-positions");
    const { church, actor } = context;
    const result = await db
        .$transaction(async (tx) => {
            await lockServicePlanning(tx, church.id);
            // Serialize the Ministry's Position changes and make them atomic with logical Ministry deletion.
            const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT "id" FROM "ministry"
            WHERE "id" = ${ministryId} AND "churchId" = ${church.id} AND "deletedAt" IS NULL
            FOR UPDATE
        `;
            if (!locked.length) throw ApiError.notFound("Ministry not found", "MINISTRY_NOT_FOUND");
            const result = await change(tx);
            if ("action" in result) {
                await audit(
                    {
                        action: `position.${result.action}`,
                        entity: "position",
                        entityId: result.row.id,
                        userId: actor.userId,
                        churchId: church.id,
                        metadata: { ministryId, changedFields: result.changedFields },
                    },
                    tx,
                );
            }
            return result;
        })
        .catch((error: unknown) => {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
                throw ApiError.conflict("Another active Position of this Ministry already has this name", "POSITION_NAME_TAKEN");
            }
            throw error;
        });
    const position = explicitPosition(result.row);
    if ("action" in result) {
        const events = { create: "position.created", update: "position.updated", archive: "position.archived" } as const;
        await emitEvent({ churchId: church.id, type: events[result.action], data: position });
    }
    return position;
}

export async function createPosition(context: ChurchContext, ministryId: string, input: CreatePositionInput): Promise<Position> {
    return changePosition(context, ministryId, async (tx) => {
        const hadExplicit = Boolean(await tx.position.findFirst({ where: { ministryId, archivedAt: null }, select: { id: true } }));
        const row = await tx.position.create({ data: { ...input, nameKey: caseFold(input.name), ministryId }, select: positionSelect });
        if (!hadExplicit) await markFuturePlansForReview(tx, ministryId, null, true);
        return { action: "create", row, changedFields: ["name", "defaultCoverage"] };
    });
}

function requireVersion(row: PositionRow, expectedUpdatedAt?: Date) {
    if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== row.updatedAt.getTime()) throw ApiError.preconditionFailed();
}

export async function updatePosition(
    context: ChurchContext,
    ministryId: string,
    id: string,
    input: UpdatePositionInput,
    expectedUpdatedAt?: Date,
): Promise<Position> {
    return changePosition(context, ministryId, async (tx) => {
        const current = await findExplicitPosition(tx, ministryId, id);
        requireVersion(current, expectedUpdatedAt);
        if (current.archivedAt) throw ApiError.conflict("This Position was archived", "POSITION_ARCHIVED");
        const { name, defaultCoverage } = input;
        const fields = {
            ...(name !== undefined && name !== current.name && { name }),
            ...(defaultCoverage !== undefined && defaultCoverage !== current.defaultCoverage && { defaultCoverage }),
        };
        const changedFields = Object.keys(fields);
        if (!changedFields.length) return { row: current };
        const row = await tx.position.update({
            where: { id },
            data: { ...fields, ...(fields.name && { nameKey: caseFold(fields.name) }), updatedAt: nextUpdatedAt(current.updatedAt) },
            select: positionSelect,
        });
        if (fields.defaultCoverage !== undefined) await updateFutureInheritedCoverage(tx, ministryId, id, fields.defaultCoverage);
        return { action: "update", row, changedFields };
    });
}

export async function archivePosition(context: ChurchContext, ministryId: string, id: string, expectedUpdatedAt?: Date): Promise<Position> {
    return changePosition(context, ministryId, async (tx) => {
        const current = await findExplicitPosition(tx, ministryId, id);
        requireVersion(current, expectedUpdatedAt);
        if (current.archivedAt) return { row: current };
        const row = await tx.position.update({
            where: { id },
            data: { archivedAt: new Date(), updatedAt: nextUpdatedAt(current.updatedAt) },
            select: positionSelect,
        });
        await markFuturePlansForReview(tx, ministryId, id, true);
        const hasRemainingExplicit = Boolean(
            await tx.position.findFirst({ where: { ministryId, archivedAt: null }, select: { id: true } }),
        );
        if (!hasRemainingExplicit) await markFuturePlansForReview(tx, ministryId, null, false);
        return { action: "archive", row, changedFields: ["archivedAt"] };
    });
}

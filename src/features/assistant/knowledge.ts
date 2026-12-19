import type { Prisma } from "@prisma/client";
import { claimUpload, findClaimableUpload } from "@/features/uploads/service";
import { documentBytes } from "./passages";
import { db, notDeleted } from "@/lib/db";
import { ApiError } from "@/lib/api/errors";
import { authorizeInSession } from "@/lib/auth/authorize";
import { audit } from "@/lib/audit";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { resolveChurchContext, type ChurchContext } from "@/features/churches/service";
import { effectiveNames, lockChurch } from "@/features/persons/service";
import { getChurchAssistant } from "./access";
import { type KnowledgeCategoriesQuery, type KnowledgeSourcesQuery, type SourceInput, sourceInput } from "./schemas";
import { toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";

// Administration of a Church's knowledge: categories and sources. Indexing lives in `knowledge-index.ts`, retrieval and
// answers in `knowledge-search.ts`.

const categorySelect = { id: true, title: true, updatedAt: true } as const;
const summarySelect = {
    ...categorySelect,
    categoryId: true,
    visibility: true,
    published: true,
    priority: true,
    startsAt: true,
    endsAt: true,
    status: true,
    revision: true,
    fileKey: true,
} as const;
const sourceSelect = { ...summarySelect, targets: true, text: true, question: true } as const;

type SummaryRow = Prisma.KnowledgeSourceGetPayload<{ select: typeof summarySelect }>;
/** A storage key never leaves the service: a reader only learns that the source is a document. */
function withoutKey<T extends SummaryRow>({ fileKey, ...row }: T) {
    return { ...row, file: fileKey !== null };
}

type SourceRow = Prisma.KnowledgeSourceGetPayload<{ select: typeof sourceSelect }>;
/** A whole source, its targets named so a reader need not look each one up. */
async function described(row: SourceRow, tx: Prisma.TransactionClient = db) {
    const names =
        row.visibility === "persons"
            ? await effectiveNames(row.targets, tx)
            : row.visibility === "ministries"
              ? new Map(
                    (
                        await tx.ministry.findMany({ where: { id: { in: row.targets }, ...notDeleted }, select: { id: true, name: true } })
                    ).map(({ id, name }) => [id, name]),
                )
              : new Map<string, string>();
    return { ...withoutKey(row), targetNames: row.targets.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])) };
}

async function manage<T>(context: ChurchContext, work: (tx: Prisma.TransactionClient, churchId: string) => Promise<T>) {
    authorizeInSession(context, "church:administer");
    const churchId = context.church.id;
    return db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        authorizeInSession(await resolveChurchContext(context.actor, { id: churchId }, tx), "church:administer");
        return work(tx, churchId);
    });
}

export async function saveCategory(context: ChurchContext, input: { title: string }, id?: string, expected?: Date) {
    return manage(context, async (tx, churchId) => {
        const data = { title: input.title };
        let row;
        if (id) {
            const where = { id, churchId, ...notDeleted };
            // The version is part of the write: a change committed in between makes it match nothing.
            const { count } = await tx.knowledgeCategory.updateMany({ where: { ...where, updatedAt: expected }, data });
            if (!count) throw (await tx.knowledgeCategory.count({ where })) ? ApiError.preconditionFailed() : ApiError.notFound();
            row = await tx.knowledgeCategory.findFirstOrThrow({ where, select: categorySelect });
        } else row = await tx.knowledgeCategory.create({ data: { ...data, churchId }, select: categorySelect });
        await audit(
            {
                churchId,
                userId: context.actor.userId,
                action: id ? "knowledgeCategory.update" : "knowledgeCategory.create",
                entity: "knowledgeCategory",
                entityId: row.id,
            },
            tx,
        );
        return row;
    });
}

export async function saveSource(context: ChurchContext, input: SourceInput, id?: string, expected?: Date) {
    authorizeInSession(context, "church:administer");
    const settings = await getChurchAssistant(context);
    if (input.uploadId) await documentBytes((await findClaimableUpload(context.actor, input.uploadId)).key);
    return manage(context, async (tx, churchId) => {
        const category = { churchId, ...notDeleted };
        if (!(await tx.knowledgeCategory.count({ where: { id: input.categoryId, churchId, ...notDeleted } }))) throw ApiError.notFound();
        const previous = id
            ? await tx.knowledgeSource.findFirst({
                  where: { id, category, ...notDeleted },
                  select: { updatedAt: true, fileKey: true, text: true, question: true, revision: true, status: true },
              })
            : null;
        if (id && !previous) throw ApiError.notFound();
        if (expected && +expected !== previous?.updatedAt.getTime()) throw ApiError.preconditionFailed();
        const { text, question, visibility, categoryId, title, published, priority = 0, targets = [], startsAt, endsAt } = input;
        const fileKey = input.uploadId ? await claimUpload(context.actor, input.uploadId, tx) : text ? null : (previous?.fileKey ?? null);
        if (!!fileKey === !!text || (fileKey && question) || (startsAt && endsAt && Date.parse(startsAt) >= Date.parse(endsAt)))
            throw ApiError.badRequest();
        if (
            visibility === "persons" &&
            (!targets.length || (await tx.link.count({ where: { churchId, active: true, personId: { in: targets } } })) !== targets.length)
        )
            throw ApiError.badRequest();
        if (
            visibility === "ministries" &&
            (!targets.length || (await tx.ministry.count({ where: { churchId, id: { in: targets }, ...notDeleted } })) !== targets.length)
        )
            throw ApiError.badRequest();
        const changed =
            !previous ||
            previous.fileKey !== fileKey ||
            previous.text !== (text ?? null) ||
            previous.question !== (question ?? null) ||
            previous.status === "failed";
        if ((changed || published) && (!settings.knowledge || settings.knowledgeStatus !== "ready"))
            throw ApiError.conflict("Knowledge is unavailable", "AI_EMBEDDING_REQUIRED");
        const data = {
            fileKey,
            text: text ?? null,
            question: question ?? null,
            title,
            categoryId,
            visibility,
            published,
            targets,
            startsAt: startsAt ?? null,
            endsAt: endsAt ?? null,
            priority,
            ...(changed && { revision: (previous?.revision ?? 0) + 1, status: "pending" }),
        };
        let row;
        if (previous) {
            // The indexing worker marks sources ready outside the Church lock: the version read must still be the one
            // written over.
            const { count } = await tx.knowledgeSource.updateMany({ where: { id, updatedAt: previous.updatedAt, ...notDeleted }, data });
            if (!count) throw ApiError.preconditionFailed();
            row = await tx.knowledgeSource.findFirstOrThrow({ where: { id, ...notDeleted }, select: sourceSelect });
        } else row = await tx.knowledgeSource.create({ data, select: sourceSelect });
        if (changed) await enqueue("assistant.index", { id: row.id, revision: row.revision }, transactionJobOptions(tx));
        await audit(
            {
                churchId,
                userId: context.actor.userId,
                action: id ? "knowledgeSource.update" : "knowledgeSource.create",
                entity: "knowledgeSource",
                entityId: row.id,
                metadata: { published, visibility },
            },
            tx,
        );
        return described(row, tx);
    });
}

/** A partial change: the fields left out keep their stored values. */
export async function patchSource(context: ChurchContext, id: string, patch: Partial<SourceInput>, expected?: Date) {
    authorizeInSession(context, "church:administer");
    const previous = await db.knowledgeSource.findFirst({
        where: { id, category: { churchId: context.church.id, ...notDeleted }, ...notDeleted },
        select: {
            title: true,
            categoryId: true,
            question: true,
            text: true,
            targets: true,
            visibility: true,
            published: true,
            priority: true,
            startsAt: true,
            endsAt: true,
            updatedAt: true,
        },
    });
    if (!previous) throw ApiError.notFound();
    const { title, categoryId, question, text, targets, visibility, published, priority, startsAt, endsAt } = previous;
    return saveSource(
        context,
        sourceInput.parse({
            title,
            categoryId,
            question,
            text: patch.uploadId ? undefined : (text ?? undefined),
            targets,
            visibility,
            published,
            priority,
            startsAt: startsAt?.toISOString(),
            endsAt: endsAt?.toISOString(),
            ...patch,
        }),
        id,
        expected ?? previous.updatedAt,
    );
}

async function administer(context: ChurchContext) {
    authorizeInSession(context, "church:administer");
    authorizeInSession(await resolveChurchContext(context.actor, { id: context.church.id }), "church:administer");
    return { churchId: context.church.id, ...notDeleted };
}

export async function listCategories(context: ChurchContext, query: KnowledgeCategoriesQuery) {
    const where = await administer(context);
    const [data, total] = await db.$transaction([
        db.knowledgeCategory.findMany({ ...toPrismaPage(query), orderBy: toPrismaOrderBy(query.sort), where, select: categorySelect }),
        db.knowledgeCategory.count({ where }),
    ]);
    return { data, pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export async function listSources(context: ChurchContext, query: KnowledgeSourcesQuery) {
    const where = { category: await administer(context), ...notDeleted };
    const [rows, total] = await db.$transaction([
        db.knowledgeSource.findMany({ ...toPrismaPage(query), orderBy: toPrismaOrderBy(query.sort), where, select: summarySelect }),
        db.knowledgeSource.count({ where }),
    ]);
    return { data: rows.map(withoutKey), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export async function getCategory(context: ChurchContext, id: string) {
    const { churchId } = await administer(context);
    const row = await db.knowledgeCategory.findFirst({ where: { id, churchId, ...notDeleted }, select: categorySelect });
    if (!row) throw ApiError.notFound();
    return row;
}

export async function getSource(context: ChurchContext, id: string) {
    const category = await administer(context);
    const row = await db.knowledgeSource.findFirst({ where: { id, category, ...notDeleted }, select: sourceSelect });
    if (!row) throw ApiError.notFound();
    return described(row);
}

export type Collection = "sources" | "categories";
export async function deleteKnowledge(context: ChurchContext, collection: Collection, id: string, expected?: Date) {
    return manage(context, async (tx, churchId) => {
        const category = { churchId, ...notDeleted };
        const data = { deletedAt: new Date() };
        const result =
            collection === "sources"
                ? await tx.knowledgeSource.updateMany({ where: { id, updatedAt: expected, category, ...notDeleted }, data })
                : await tx.knowledgeCategory.updateMany({ where: { id, updatedAt: expected, ...category }, data });
        if (!result.count) throw expected ? ApiError.preconditionFailed() : ApiError.notFound();
        const entity = collection === "sources" ? "knowledgeSource" : "knowledgeCategory";
        await audit({ churchId, userId: context.actor.userId, action: entity + ".delete", entity, entityId: id }, tx);
    });
}

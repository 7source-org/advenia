import type { Prisma } from "@prisma/client";
import { claimUpload, findClaimableUpload } from "@/features/uploads/service";
import { documentBytes } from "./passages";
import { db, notDeleted } from "@/lib/db";
import { ApiError } from "@/lib/api/errors";
import { authorizeInSession } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { audit } from "@/lib/audit";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { consumeRateLimit } from "@/lib/rate-limit";
import { resolveChurchContext, type ChurchContext } from "@/features/churches/service";
import { effectiveNames, lockChurch } from "@/features/persons/service";
import { churchEntityEntries } from "@/features/audit/service";
import { knowledgeState } from "./access";
import { readAI } from "./config";
import { monthEmbeddingTokens, monthEmbeddingTokensAcross } from "./usage";
import { defaultRefreshMinutes } from "./knowledge-web";
import {
    type KnowledgeCategoriesQuery,
    type KnowledgeSourcesQuery,
    type SourceInput,
    type KnowledgeQuota,
    type KnowledgeHistoryQuery,
    sourceInput,
    delegateModes,
} from "./schemas";
import { type PaginationQuery, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";

// Administration of a Church's knowledge: categories, sources, the Persons a category is delegated to, its change
// history and its quotas. Indexing lives in `knowledge-index.ts`, web pages in `knowledge-web.ts`, retrieval and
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
    approval: true,
    revision: true,
    fileKey: true,
    url: true,
    refreshMinutes: true,
    checkedAt: true,
    fetchedAt: true,
    fetchError: true,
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

type Mode = (typeof delegateModes)[number];
/**
 * Who manages a Church's knowledge here: a Church administrator manages all of it; a Person a category is delegated
 * to manages only its sources, publishing directly or through an administrator's approval. Anyone else is refused.
 */
type Editor = {
    churchId: string;
    administrator: boolean;
    modes: Map<string, Mode>;
    /** Specific people are chosen as readers only by who may list the Church's people */
    choosesPeople: boolean;
};

async function editorOf(context: ChurchContext, tx: Prisma.TransactionClient = db): Promise<Editor> {
    if (context.actor.via !== "session") throw ApiError.forbidden("This requires a signed-in session", "SESSION_REQUIRED");
    const churchId = context.church.id;
    const current = await resolveChurchContext(context.actor, { id: churchId }, tx);
    const choosesPeople = can(current, "church:people");
    if (can(current, "church:administer")) return { churchId, administrator: true, modes: new Map(), choosesPeople };
    const rows = current.link
        ? await tx.knowledgeDelegate.findMany({
              where: { linkId: current.link.id, ...notDeleted, link: { active: true }, category: { churchId, ...notDeleted } },
              select: { categoryId: true, mode: true },
          })
        : [];
    if (!rows.length) throw ApiError.forbidden();
    return { churchId, administrator: false, modes: new Map(rows.map((row) => [row.categoryId, row.mode as Mode])), choosesPeople };
}

/** How the actor may edit the Church's knowledge: as an administrator, or the categories delegated to them, and for whom. */
export async function knowledgeEditor(context: ChurchContext) {
    const { administrator, modes, choosesPeople } = await editorOf(context);
    return { administrator, modes: Object.fromEntries(modes), choosesPeople };
}

/** The Churches where knowledge categories are delegated to the actor (their own), for their menu. */
export async function delegatedChurches(actor: { userId: string }, query: PaginationQuery) {
    const where = {
        ...notDeleted,
        active: true,
        links: {
            some: {
                active: true,
                person: { userId: actor.userId },
                knowledgeDelegates: { some: { ...notDeleted, category: { ...notDeleted } } },
            },
        },
    };
    const [data, total] = await db.$transaction([
        db.church.findMany({ ...toPrismaPage(query), orderBy: { name: "asc" }, where, select: { id: true, slug: true, name: true } }),
        db.church.count({ where }),
    ]);
    return { data, pagination: { page: query.page, pageSize: query.pageSize, total } };
}

/** Refuses an editor the category is not delegated to. */
function assertCategory(editor: Editor, categoryId: string) {
    if (!editor.administrator && !editor.modes.has(categoryId)) throw ApiError.forbidden();
}
type Audience = { visibility: string; targets: string[] };
const samePeople = (one: Audience, other: Audience) =>
    one.visibility === other.visibility && [...one.targets].sort().join() === [...other.targets].sort().join();
/**
 * An editor who may not list the Church's people neither offers a source to specific people nor changes the readers of one
 * that already is: its audience stays as it was.
 */
function assertAudience(editor: Editor, next: Audience, previous: Audience | null) {
    if (editor.choosesPeople || (next.visibility !== "persons" && previous?.visibility !== "persons")) return;
    if (!previous || !samePeople(next, previous))
        throw ApiError.forbidden("Ask a Church administrator to choose the people who read this source", "KNOWLEDGE_AUDIENCE_PEOPLE");
}
/** Whether this editor's changes to the category go live without an administrator's approval. */
const publishesDirectly = (editor: Editor, categoryId: string) => editor.administrator || editor.modes.get(categoryId) === "direct";
/** The categories an editor reads: all for an administrator, else only those delegated to them. */
const readableCategories = (editor: Editor) => (editor.administrator ? {} : { id: { in: [...editor.modes.keys()] } });

async function manage<T>(context: ChurchContext, work: (tx: Prisma.TransactionClient, churchId: string) => Promise<T>) {
    authorizeInSession(context, "church:administer");
    const churchId = context.church.id;
    return db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        authorizeInSession(await resolveChurchContext(context.actor, { id: churchId }, tx), "church:administer");
        return work(tx, churchId);
    });
}

/** Changes to sources: under the Church lock, the editor resolved again inside it. */
async function edit<T>(context: ChurchContext, work: (tx: Prisma.TransactionClient, editor: Editor) => Promise<T>) {
    await editorOf(context);
    return db.$transaction(async (tx) => {
        await lockChurch(tx, context.church.id);
        return work(tx, await editorOf(context, tx));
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

const megabytes = (value: number) => value * 1024 * 1024;

/** Refuses a change past the Church's knowledge quotas: sources, document sizes and this month's embeddings. */
async function checkQuota(
    tx: Prisma.TransactionClient,
    quota: KnowledgeQuota,
    churchId: string,
    { id, size, indexing }: { id?: string; size: number | null; indexing: boolean },
) {
    const others = { category: { churchId, ...notDeleted }, ...notDeleted, ...(id && { id: { not: id } }) };
    if (!id && quota.documents !== null && (await tx.knowledgeSource.count({ where: others })) >= quota.documents)
        throw ApiError.conflict("The Church's knowledge holds its maximum number of sources", "KNOWLEDGE_QUOTA_DOCUMENTS");
    if (size !== null && quota.fileMegabytes !== null && size > megabytes(quota.fileMegabytes))
        throw ApiError.badRequest("The document is larger than the Church's knowledge allows", "KNOWLEDGE_FILE_TOO_LARGE");
    if (size !== null && quota.totalMegabytes !== null) {
        const stored = (await tx.knowledgeSource.aggregate({ where: others, _sum: { fileSize: true } }))._sum.fileSize ?? 0;
        if (stored + size > megabytes(quota.totalMegabytes))
            throw ApiError.conflict("The Church's knowledge has no room left for this document", "KNOWLEDGE_QUOTA_STORAGE");
    }
    if (indexing && quota.embeddingTokens !== null && (await monthEmbeddingTokens(churchId, tx)) >= quota.embeddingTokens)
        throw ApiError.conflict("The Church's knowledge used its embeddings for this month", "KNOWLEDGE_QUOTA_EMBEDDING");
}

export async function saveSource(context: ChurchContext, input: SourceInput, id?: string, expected?: Date) {
    await editorOf(context);
    const settings = await knowledgeState(context.church.id);
    const { config } = await readAI();
    const size = input.uploadId ? (await documentBytes((await findClaimableUpload(context.actor, input.uploadId)).key)).bytes.length : null;
    return edit(context, async (tx, editor) => {
        const churchId = editor.churchId;
        const category = { churchId, ...notDeleted };
        if (!(await tx.knowledgeCategory.count({ where: { id: input.categoryId, churchId, ...notDeleted } }))) throw ApiError.notFound();
        const previous = id
            ? await tx.knowledgeSource.findFirst({
                  where: { id, category, ...notDeleted },
                  select: {
                      categoryId: true,
                      updatedAt: true,
                      fileKey: true,
                      fileSize: true,
                      text: true,
                      question: true,
                      url: true,
                      refreshMinutes: true,
                      revision: true,
                      status: true,
                      published: true,
                      approval: true,
                      visibility: true,
                      targets: true,
                  },
              })
            : null;
        if (id && !previous) throw ApiError.notFound();
        if (previous) assertCategory(editor, previous.categoryId);
        assertCategory(editor, input.categoryId);
        if (expected && +expected !== previous?.updatedAt.getTime()) throw ApiError.preconditionFailed();
        const { question, visibility, categoryId, title, published, priority = 0, targets = [], startsAt, endsAt } = input;
        assertAudience(editor, { visibility, targets }, previous);
        const url = input.url ?? null;
        const urlChanged = url !== (previous?.url ?? null);
        // A web page's text is its last snapshot, never typed: kept while its address stays the same.
        const text = url ? (urlChanged ? null : (previous?.text ?? null)) : (input.text ?? null);
        if (url && (input.text || input.uploadId || question)) throw ApiError.badRequest();
        const fileKey = input.uploadId
            ? await claimUpload(context.actor, input.uploadId, tx)
            : text || url
              ? null
              : (previous?.fileKey ?? null);
        const kinds = [!!fileKey, !!url, !url && !!text].filter(Boolean).length;
        if (kinds !== 1 || (fileKey && question) || (startsAt && endsAt && Date.parse(startsAt) >= Date.parse(endsAt)))
            throw ApiError.badRequest();
        // Readers someone else chose are kept even after one of them left the Church
        if (
            visibility === "persons" &&
            editor.choosesPeople &&
            (!targets.length || (await tx.link.count({ where: { churchId, active: true, personId: { in: targets } } })) !== targets.length)
        )
            throw ApiError.badRequest();
        if (
            visibility === "ministries" &&
            (!targets.length || (await tx.ministry.count({ where: { churchId, id: { in: targets }, ...notDeleted } })) !== targets.length)
        )
            throw ApiError.badRequest();
        const changed = url
            ? urlChanged || previous?.status === "failed"
            : !previous ||
              previous.fileKey !== fileKey ||
              previous.text !== text ||
              previous.question !== (question ?? null) ||
              previous.status === "failed";
        if ((changed || published) && (!settings.knowledge || !settings.ready))
            throw ApiError.conflict("Knowledge is unavailable", "AI_EMBEDDING_REQUIRED");
        const approval = publishesDirectly(editor, categoryId) ? "approved" : "pending";
        // A live source keeps answering: a change that needs approval would take it down until then.
        if (approval === "pending" && previous?.published && previous.approval === "approved")
            throw ApiError.forbidden("Ask a Church administrator to change a live source", "KNOWLEDGE_SOURCE_LIVE");
        await checkQuota(tx, config.knowledgeQuota, churchId, { id, size, indexing: changed });
        const data = {
            fileKey,
            fileSize: input.uploadId ? size : fileKey ? (previous?.fileSize ?? null) : null,
            // Keeping the same web address leaves its fetched snapshot alone so a concurrent first read is not erased.
            ...(!(previous && url && !urlChanged) && { text }),
            question: question ?? null,
            url,
            refreshMinutes: url ? (input.refreshMinutes ?? previous?.refreshMinutes ?? defaultRefreshMinutes) : null,
            ...(urlChanged && { checkedAt: null, fetchedAt: null, fetchError: null }),
            title,
            categoryId,
            visibility,
            published,
            targets,
            startsAt: startsAt ?? null,
            endsAt: endsAt ?? null,
            priority,
            approval,
            ...(changed && (!url || urlChanged) && { revision: (previous?.revision ?? 0) + 1, status: "pending" }),
        };
        let row;
        if (previous) {
            // The indexing worker marks sources ready outside the Church lock: the version read must still be the one
            // written over.
            const { count } = await tx.knowledgeSource.updateMany({ where: { id, updatedAt: previous.updatedAt, ...notDeleted }, data });
            if (!count) throw ApiError.preconditionFailed();
            row = await tx.knowledgeSource.findFirstOrThrow({ where: { id, ...notDeleted }, select: sourceSelect });
        } else row = await tx.knowledgeSource.create({ data, select: sourceSelect });
        const jobs = transactionJobOptions(tx);
        if (changed && url) await enqueue("assistant.fetch", { id: row.id }, jobs);
        else if (changed) await enqueue("assistant.index", { id: row.id, revision: row.revision }, jobs);
        const entry = { churchId, userId: context.actor.userId, entity: "knowledgeSource", entityId: row.id };
        const metadata = { published, visibility, approval, kind: url ? "web" : fileKey ? "document" : "text" };
        await audit({ ...entry, action: id ? "knowledgeSource.update" : "knowledgeSource.create", metadata }, tx);
        // A change awaiting approval is published by its approval.
        if (approval === "approved" && published !== (previous?.published ?? false))
            await audit(
                { ...entry, action: published ? "knowledgeSource.publish" : "knowledgeSource.unpublish", metadata: { approval } },
                tx,
            );
        return described(row, tx);
    });
}

/** A partial change: the fields left out keep their stored values. */
export async function patchSource(context: ChurchContext, id: string, patch: Partial<SourceInput>, expected?: Date) {
    await editorOf(context);
    const previous = await db.knowledgeSource.findFirst({
        where: { id, category: { churchId: context.church.id, ...notDeleted }, ...notDeleted },
        select: {
            title: true,
            categoryId: true,
            question: true,
            text: true,
            url: true,
            refreshMinutes: true,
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
    const { title, categoryId, question, text, url, refreshMinutes, targets, visibility, published, priority, startsAt, endsAt } = previous;
    // Another kind of source replaces what the stored one holds: a document, a typed text or a web page.
    const replaced = patch.uploadId !== undefined || patch.url !== undefined || patch.text !== undefined;
    return saveSource(
        context,
        sourceInput.parse({
            title,
            categoryId,
            question,
            ...(!replaced && (url ? { url, refreshMinutes: refreshMinutes ?? undefined } : { text: text ?? undefined })),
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

/** A Church administrator approves a delegated editor's change: it goes live once published and indexed. */
export async function approveSource(context: ChurchContext, id: string, expected?: Date) {
    return manage(context, async (tx, churchId) => {
        const where = { id, category: { churchId, ...notDeleted }, ...notDeleted };
        const row = await tx.knowledgeSource.findFirst({ where, select: { updatedAt: true, approval: true, published: true } });
        if (!row) throw ApiError.notFound();
        if (expected && +expected !== +row.updatedAt) throw ApiError.preconditionFailed();
        if (row.approval !== "pending") throw ApiError.conflict("Nothing awaits approval", "KNOWLEDGE_NOT_PENDING");
        const { count } = await tx.knowledgeSource.updateMany({
            where: { ...where, updatedAt: row.updatedAt },
            data: { approval: "approved" },
        });
        if (!count) throw ApiError.preconditionFailed();
        const entry = { churchId, userId: context.actor.userId, entity: "knowledgeSource", entityId: id };
        await audit({ ...entry, action: "knowledgeSource.approve", metadata: { published: row.published } }, tx);
        if (row.published) await audit({ ...entry, action: "knowledgeSource.publish", metadata: { approval: "approved" } }, tx);
        return described(await tx.knowledgeSource.findFirstOrThrow({ where, select: sourceSelect }), tx);
    });
}

/** Reads a web source again now (its editor's manual refresh); the `assistant.fetch` job does the reading. */
export async function refreshSource(context: ChurchContext, id: string) {
    const editor = await editorOf(context);
    const row = await db.knowledgeSource.findFirst({
        where: { id, url: { not: null }, category: { churchId: editor.churchId, ...notDeleted }, ...notDeleted },
        select: { categoryId: true },
    });
    if (!row) throw ApiError.notFound();
    assertCategory(editor, row.categoryId);
    const settings = await knowledgeState(editor.churchId);
    if (!settings.knowledge || !settings.ready) throw ApiError.conflict("Knowledge is unavailable", "AI_EMBEDDING_REQUIRED");
    await consumeRateLimit("knowledge-refresh:" + context.actor.userId, { points: 10, duration: 60 });
    await enqueue("assistant.fetch", { id });
    await audit({
        churchId: editor.churchId,
        userId: context.actor.userId,
        action: "knowledgeSource.refresh",
        entity: "knowledgeSource",
        entityId: id,
    });
}

export async function listCategories(context: ChurchContext, query: KnowledgeCategoriesQuery) {
    const editor = await editorOf(context);
    const where = { churchId: editor.churchId, ...notDeleted, ...readableCategories(editor) };
    const [data, total] = await db.$transaction([
        db.knowledgeCategory.findMany({ ...toPrismaPage(query), orderBy: toPrismaOrderBy(query.sort), where, select: categorySelect }),
        db.knowledgeCategory.count({ where }),
    ]);
    return { data, pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export async function listSources(context: ChurchContext, query: KnowledgeSourcesQuery) {
    const editor = await editorOf(context);
    const where = {
        category: { churchId: editor.churchId, ...notDeleted, ...readableCategories(editor) },
        ...notDeleted,
        ...(query.approval && { approval: query.approval }),
    };
    const [rows, total] = await db.$transaction([
        db.knowledgeSource.findMany({ ...toPrismaPage(query), orderBy: toPrismaOrderBy(query.sort), where, select: summarySelect }),
        db.knowledgeSource.count({ where }),
    ]);
    return { data: rows.map(withoutKey), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export async function getCategory(context: ChurchContext, id: string) {
    const editor = await editorOf(context);
    const row = await db.knowledgeCategory.findFirst({ where: { id, churchId: editor.churchId, ...notDeleted }, select: categorySelect });
    if (!row) throw ApiError.notFound();
    assertCategory(editor, row.id);
    return row;
}

export async function getSource(context: ChurchContext, id: string) {
    const editor = await editorOf(context);
    const row = await db.knowledgeSource.findFirst({
        where: { id, category: { churchId: editor.churchId, ...notDeleted }, ...notDeleted },
        select: sourceSelect,
    });
    if (!row) throw ApiError.notFound();
    assertCategory(editor, row.categoryId);
    return described(row);
}

export type Collection = "sources" | "categories";
/**
 * Deletes a category (Church administrators) or a source (also a Person its category is delegated to, publishing
 * directly: an approval-required delegate may not take a live source down alone).
 */
export async function deleteKnowledge(context: ChurchContext, collection: Collection, id: string, expected?: Date) {
    if (collection === "categories")
        return manage(context, async (tx, churchId) => {
            const where = { id, updatedAt: expected, churchId, ...notDeleted };
            const result = await tx.knowledgeCategory.updateMany({ where, data: { deletedAt: new Date() } });
            if (!result.count) throw expected ? ApiError.preconditionFailed() : ApiError.notFound();
            await tx.knowledgeDelegate.updateMany({ where: { categoryId: id, ...notDeleted }, data: { deletedAt: new Date() } });
            const entry = { churchId, userId: context.actor.userId, entity: "knowledgeCategory", entityId: id };
            await audit({ ...entry, action: "knowledgeCategory.delete" }, tx);
        });
    return edit(context, async (tx, editor) => {
        const where = { id, category: { churchId: editor.churchId, ...notDeleted }, ...notDeleted };
        const row = await tx.knowledgeSource.findFirst({ where, select: { categoryId: true } });
        if (!row) throw ApiError.notFound();
        assertCategory(editor, row.categoryId);
        if (!publishesDirectly(editor, row.categoryId)) throw ApiError.forbidden();
        const result = await tx.knowledgeSource.updateMany({ where: { ...where, updatedAt: expected }, data: { deletedAt: new Date() } });
        if (!result.count) throw ApiError.preconditionFailed();
        const entry = { churchId: editor.churchId, userId: context.actor.userId, entity: "knowledgeSource", entityId: id };
        await audit({ ...entry, action: "knowledgeSource.delete" }, tx);
    });
}

// ── Delegation ──────────────────────────────────────────────────────────────

const delegateSelect = { id: true, categoryId: true, mode: true, updatedAt: true, link: { select: { personId: true } } } as const;
type DelegateRow = Prisma.KnowledgeDelegateGetPayload<{ select: typeof delegateSelect }>;
async function delegatesOf(rows: DelegateRow[], tx: Prisma.TransactionClient = db) {
    const names = await effectiveNames(
        rows.map((row) => row.link.personId),
        tx,
    );
    return rows.map(({ link, mode, ...row }) => ({
        ...row,
        mode: mode as Mode,
        personId: link.personId,
        name: names.get(link.personId) ?? "",
    }));
}

/** Delegates a category to a Person of the Church (by their active Link). */
export async function saveDelegate(context: ChurchContext, input: { categoryId: string; personId: string; mode: Mode }) {
    return manage(context, async (tx, churchId) => {
        if (!(await tx.knowledgeCategory.count({ where: { id: input.categoryId, churchId, ...notDeleted } }))) throw ApiError.notFound();
        const link = await tx.link.findFirst({ where: { churchId, personId: input.personId, active: true }, select: { id: true } });
        if (!link) throw ApiError.badRequest("Choose a Person linked to the Church", "KNOWLEDGE_DELEGATE_INVALID");
        if (await tx.knowledgeDelegate.count({ where: { categoryId: input.categoryId, linkId: link.id, ...notDeleted } }))
            throw ApiError.conflict("The category is already delegated to this Person", "KNOWLEDGE_DELEGATE_EXISTS");
        const row = await tx.knowledgeDelegate.create({
            data: { categoryId: input.categoryId, linkId: link.id, mode: input.mode },
            select: delegateSelect,
        });
        await audit(
            {
                churchId,
                userId: context.actor.userId,
                action: "knowledgeDelegate.create",
                entity: "knowledgeDelegate",
                entityId: row.id,
                metadata: { categoryId: input.categoryId, mode: input.mode },
            },
            tx,
        );
        return (await delegatesOf([row], tx))[0]!;
    });
}

/** Changes how a delegate publishes, or (`mode` null) withdraws the delegation. */
export async function changeDelegate(context: ChurchContext, id: string, mode: Mode | null, expected?: Date) {
    return manage(context, async (tx, churchId) => {
        const where = { id, category: { churchId, ...notDeleted }, ...notDeleted };
        const data = mode ? { mode } : { deletedAt: new Date() };
        const { count } = await tx.knowledgeDelegate.updateMany({ where: { ...where, updatedAt: expected }, data });
        if (!count) throw (await tx.knowledgeDelegate.count({ where })) ? ApiError.preconditionFailed() : ApiError.notFound();
        await audit(
            {
                churchId,
                userId: context.actor.userId,
                action: mode ? "knowledgeDelegate.update" : "knowledgeDelegate.delete",
                entity: "knowledgeDelegate",
                entityId: id,
                ...(mode && { metadata: { mode } }),
            },
            tx,
        );
        if (mode) return (await delegatesOf([await tx.knowledgeDelegate.findFirstOrThrow({ where, select: delegateSelect })], tx))[0]!;
    });
}

export async function listDelegates(context: ChurchContext, query: PaginationQuery) {
    authorizeInSession(context, "church:administer");
    const where = { category: { churchId: context.church.id, ...notDeleted }, link: { active: true }, ...notDeleted };
    const [rows, total] = await db.$transaction([
        db.knowledgeDelegate.findMany({ ...toPrismaPage(query), orderBy: { createdAt: "asc" }, where, select: delegateSelect }),
        db.knowledgeDelegate.count({ where }),
    ]);
    return { data: await delegatesOf(rows), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

/** Every change to the Church's knowledge, newest first, from its audit log (people named as its log names them). */
export async function knowledgeHistory(context: ChurchContext, query: KnowledgeHistoryQuery) {
    authorizeInSession(context, "church:administer");
    const page = await churchEntityEntries(context.church.id, ["knowledgeCategory", "knowledgeSource", "knowledgeDelegate"], query);
    return {
        ...page,
        data: page.data.map(({ id, action, entity, entityId, user, metadata, createdAt }) => ({
            id,
            action,
            entity,
            entityId,
            user: user && { id: user.id, name: user.name },
            metadata,
            createdAt,
        })),
    };
}

/** A Church's knowledge against the Instance's quotas, for its administrators. */
export async function getKnowledgeUsage(context: ChurchContext) {
    authorizeInSession(context, "church:administer");
    return knowledgeUsageOf(context.church.id);
}

/** A Church's knowledge against the Instance's quotas: sources, stored document bytes and this month's embeddings. */
export async function knowledgeUsageOf(churchId: string) {
    const where = { category: { churchId, ...notDeleted }, ...notDeleted };
    const [documents, stored, embeddingTokens, { config }] = await Promise.all([
        db.knowledgeSource.count({ where }),
        db.knowledgeSource.aggregate({ where, _sum: { fileSize: true } }),
        monthEmbeddingTokens(churchId),
        readAI(),
    ]);
    return { documents, storedBytes: stored._sum.fileSize ?? 0, embeddingTokens, quota: config.knowledgeQuota };
}

/** The knowledge of several Churches at once, for the Instance's usage report. */
export async function knowledgeUsageAcross(churchIds: string[]) {
    if (!churchIds.length) return new Map<string, { documents: number; storedBytes: number; embeddingTokens: number }>();
    const rows = await db.$queryRaw<{ churchId: string; documents: number; storedBytes: bigint | null }[]>`
        SELECT c."churchId", count(*)::int AS documents, sum(s."fileSize") AS "storedBytes"
        FROM "knowledgeSource" s JOIN "knowledgeCategory" c ON c.id=s."categoryId"
        WHERE c."churchId" = ANY(${churchIds}) AND s."deletedAt" IS NULL AND c."deletedAt" IS NULL GROUP BY 1`;
    const tokens = await monthEmbeddingTokensAcross(churchIds);
    const byChurch = new Map(rows.map((row) => [row.churchId, row]));
    return new Map(
        churchIds.map((id) => [
            id,
            {
                documents: byChurch.get(id)?.documents ?? 0,
                storedBytes: Number(byChurch.get(id)?.storedBytes ?? 0),
                embeddingTokens: tokens.get(id) ?? 0,
            },
        ]),
    );
}

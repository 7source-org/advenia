import { Prisma } from "@prisma/client";
import { chunks, extract, sections, UnsplittableError } from "./passages";
import { db, notDeleted } from "@/lib/db";
import { ApiError } from "@/lib/api/errors";
import { churchIdentity } from "./access";
import { vectorReady } from "./vectors";
import { embeddingKey, embeddingSession, routedEmbedding, servingEmbedding } from "./gateway";
import { readAI, persistAI } from "./config";
import { estimateTokens, tokensOfLength } from "./budget";
import { instanceScope, monthEmbeddingTokens } from "./usage";
import type { Config } from "./schemas";

// Indexing of a Church's knowledge sources (the `assistant.index` job), the versioned rebuild of the whole index for
// another embedding model (`assistant.reindex`) with its atomic cutover, and pruning of the vectors of removed sources.

type Session = NonNullable<Awaited<ReturnType<typeof embeddingSession>>>;
type Indexed = { id: string; revision: number; fileKey: string | null; text: string | null; question: string | null; url: string | null };

/** The passages of a source as indexed: a document's pages, a web page's sections, or the typed question and text. */
async function passagesOf(source: Indexed) {
    if (source.fileKey) return extract(source.fileKey);
    if (source.url) return sections(source.text ?? "");
    return [{ content: [source.question, source.text].filter(Boolean).join("\n"), section: null, page: null }];
}

/**
 * Embeds the passages of one revision of a source that this model has not stored yet, checkpointing every provider
 * request. False when the source changed meanwhile (its next revision is indexed by its own job). `budget` refuses a
 * batch that would take the Church past its monthly embedding quota.
 */
async function embedSource(source: Indexed, session: Session, budget?: (batch: string[]) => Promise<void>) {
    const { id, revision } = source;
    const parts = chunks(await passagesOf(source), session.bytes);
    const stored = await db.knowledgeChunk.findMany({ where: { sourceId: id, revision, model: session.key }, select: { position: true } });
    const done = new Set(stored.map((p) => p.position));
    const pending = parts.map((part, position) => ({ ...part, position })).filter((part) => !done.has(part.position));
    for (let start = 0; start < pending.length; start += session.batchSize) {
        const batch = pending.slice(start, start + session.batchSize);

        await budget?.(batch.map((p) => p.content));
        const vectors = await session.encodeBatch(batch.map((p) => p.content));
        const values = batch.map(
            (part, i) =>
                Prisma.sql`(${part.position}::int,${part.content}::text,${part.section}::text,${part.page}::int,${vectors[i]}::halfvec)`,
        );
        // eslint-disable-next-line advenia/no-query-in-loop -- checkpoint every provider request independently
        const saved = await db.$executeRaw`
            INSERT INTO "knowledgeChunk"(id,"sourceId",revision,position,content,section,page,model,embedding,"updatedAt")
            SELECT uuidv7()::text,s.id,s.revision,b.position,b.content,b.section,b.page,${session.key},b.embedding,now()
            FROM "knowledgeSource" s CROSS JOIN (VALUES ${Prisma.join(values)}) b(position,content,section,page,embedding)
            WHERE s.id=${id} AND s.revision=${revision} AND s."deletedAt" IS NULL
            ON CONFLICT DO NOTHING`;
        if (!saved) return false;
    }
    return true;
}

const indexedSelect = { id: true, revision: true, fileKey: true, text: true, question: true, url: true } as const;

export async function indexSource({ id, revision }: { id: string; revision: number }) {
    const where = { id, revision, ...notDeleted, category: { ...notDeleted, church: { ...notDeleted, active: true } } };
    const row = await db.knowledgeSource.findFirst({
        where,
        select: { ...indexedSelect, status: true, category: { select: { churchId: true, church: { select: { assistant: true } } } } },
    });
    // A Church that turned its knowledge off keeps the source pending: turning it on again queues it once more.
    if (!row || row.status === "ready" || !churchIdentity(row.category.church.assistant).knowledge) return;
    const churchId = row.category.churchId;
    try {
        const { config } = await readAI();
        const scope = { churchId, channel: "web" as const, feature: "embedding" as const };
        const session = await embeddingSession(scope, servingEmbedding(config));
        if (!session || !(await vectorReady())) throw ApiError.conflict();
        const quota = config.knowledgeQuota.embeddingTokens;
        const budget = async (batch: string[]) => {
            const estimate = batch.reduce((sum, text) => sum + estimateTokens(text), 0);
            if (quota !== null && (await monthEmbeddingTokens(churchId)) + estimate > quota) throw ApiError.conflict();
        };
        if (!(await embedSource(row, session, budget))) return;
        const current = (await readAI()).config;
        // A cutover while this source was indexed: its next attempt indexes it for the model now serving.
        if (servingEmbedding(current) !== session.model) throw ApiError.conflict();
        // Keep updatedAt: indexing only records status and must not invalidate an open form or If-Match version.
        await db.$executeRaw`
            UPDATE "knowledgeSource" s SET status = 'ready'
            FROM "knowledgeCategory" c JOIN church h ON h.id = c."churchId"
            WHERE s.id = ${id} AND s.revision = ${revision} AND s."deletedAt" IS NULL
              AND c.id = s."categoryId" AND c."deletedAt" IS NULL
              AND h.id = c."churchId" AND h."deletedAt" IS NULL AND h.active`;
        await db.knowledgeChunk.deleteMany({ where: { sourceId: id, revision: { lt: revision } } });
        // A rebuild in progress takes the new revision too, so its cutover never hides it.
        const building = current.knowledgeIndex.building;
        if (building) {
            const next = await embeddingSession(instanceScope("embedding"), building);
            if (next) await embedSource(row, next).catch(() => false);
        }
    } catch {
        await db.$executeRaw`
            UPDATE "knowledgeSource" s SET status = 'failed'
            FROM "knowledgeCategory" c JOIN church h ON h.id = c."churchId"
            WHERE s.id = ${id} AND s.revision = ${revision} AND s."deletedAt" IS NULL AND s.status <> 'ready'
              AND c.id = s."categoryId" AND c."deletedAt" IS NULL
              AND h.id = c."churchId" AND h."deletedAt" IS NULL AND h.active`;
        // The worker logs failures. Do not expose document or provider details.
        throw Error("Knowledge indexing failed");
    }
}

/** Every ready source of a Church whose knowledge is on: what an index must hold to answer. */
const liveSources = Prisma.sql`SELECT s.id,s.revision,s."fileKey",s.text,s.question,s.url FROM "knowledgeSource" s
 JOIN "knowledgeCategory" c ON c.id=s."categoryId" JOIN church h ON h.id=c."churchId"
 WHERE s."deletedAt" IS NULL AND c."deletedAt" IS NULL AND h."deletedAt" IS NULL AND h.active
 AND h.assistant->>'knowledge'='true' AND s.status='ready'`;

const missing = (key: string) =>
    Prisma.sql`NOT EXISTS (SELECT FROM "knowledgeChunk" k WHERE k."sourceId"=l.id AND k.revision=l.revision AND k.model=${key})`;

function modelOf(config: Config, id: string | null) {
    return config.models.find((m) => m.id === id && m.vectorSize);
}

/** How far a rebuild got: live sources that already have vectors of the new model, out of all. */
async function progressOf(key: string) {
    const [row] = await db.$queryRaw<{ total: number; done: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT (${missing(key)}))::int AS done FROM (${liveSources}) l`;
    return { total: row?.total ?? 0, done: row?.done ?? 0 };
}

/** What rebuilding the index for a model would cost: the indexed text, and its price when the model has one. */
async function estimateOf(config: Config, id: string) {
    const target = config.models.find((m) => m.id === id);
    const serving = modelOf(config, servingEmbedding(config));
    const key = serving ? embeddingKey(serving) : "";
    // The passages the serving index holds, or the typed text of live sources when it holds none.
    const [row] = await db.$queryRaw<{ characters: bigint | null }[]>`
        SELECT coalesce((SELECT sum(length(k.content)) FROM (${liveSources}) l JOIN "knowledgeChunk" k
            ON k."sourceId"=l.id AND k.revision=l.revision AND k.model=${key}),
          (SELECT sum(length(coalesce(l.text,''))+length(coalesce(l.question,''))) FROM (${liveSources}) l)) AS characters`;
    const tokens = tokensOfLength(Number(row?.characters ?? 0));
    const rate = target?.estimate?.perMillionTokens;
    return { model: id, tokens, cost: rate === undefined ? null : (tokens * rate) / 1000000, currency: config.usage.currency };
}

/** The Church knowledge index for the Instance administrator: which model answers, a rebuild, and its estimate. */
export async function indexStatus(config: Config) {
    const serving = servingEmbedding(config);
    const routed = routedEmbedding(config);
    const building = config.knowledgeIndex.building;
    const target = modelOf(config, building);
    const next = building ?? (routed !== serving ? routed : null);
    return {
        serving,
        routed,
        building,
        stopped: config.knowledgeIndex.stopped,
        progress: target ? await progressOf(embeddingKey(target)) : null,
        estimate: next ? await estimateOf(config, next) : null,
    };
}

/** The serving model is pinned to `serving`, or follows the routed model when they are the same. */
export function pinServing(config: Config, serving: string | null) {
    config.knowledgeIndex.serving = serving === routedEmbedding(config) ? null : serving;
}

/** Whether any Church knowledge was indexed with this model: routing another one must not move the live index. */
export async function indexedWith(config: Config, id: string | null) {
    const model = modelOf(config, id);
    return !!model && (await db.knowledgeChunk.count({ where: { model: embeddingKey(model) }, take: 1 })) > 0;
}

/**
 * Rebuilds the vectors of every live source for the model being switched to, while the previous index keeps answering,
 * then cuts over at once: from the next query on, only the new vectors answer, and the old ones are removed. The
 * Instance confirmed its estimated cost, so the rebuild counts as the Instance's usage, not a Church's. A model that
 * may not run (local-only mode, a failed probe) leaves it waiting; the job retries. A source the model cannot hold
 * stops the rebuild for good, and the Instance administrator is told.
 */
export async function rebuildKnowledgeIndex() {
    // Each revision once per run: one that stays missing after its turn would otherwise be selected forever.
    const tried = new Set<string>();
    for (;;) {
        const { config } = await readAI();
        const target = modelOf(config, config.knowledgeIndex.building);
        if (!target) return;
        const key = embeddingKey(target);
        // eslint-disable-next-line advenia/no-query-in-loop -- one page of sources at a time until none is missing
        const rows = await db.$queryRaw<Indexed[]>`SELECT * FROM (${liveSources}) l WHERE ${missing(key)} ORDER BY l.id LIMIT 20`;
        if (!rows.length) return cutover(target.id, key);

        const session = await embeddingSession(instanceScope("embedding"), target.id);
        if (!session || session.key !== key || !(await vectorReady())) throw Error("Embedding model unavailable");

        for (const row of rows) {
            const revision = row.id + ":" + row.revision;
            if (tried.has(revision)) throw Error("Knowledge rebuild made no progress");
            tried.add(revision);
            try {
                await embedSource(row, session);
            } catch (error) {
                if (error instanceof UnsplittableError) return stop(target.id);
                throw error;
            }
        }
    }
}

async function stop(id: string) {
    const { config, updatedAt } = await readAI();
    if (config.knowledgeIndex.building !== id) return;
    config.knowledgeIndex = { ...config.knowledgeIndex, building: null, stopped: id };
    await persistAI(config, updatedAt, "knowledge-rebuild-stopped");
    // adr-0004: allow-deleted -- derived vectors of the stopped model are cache, never domain data
    const target = modelOf(config, id);
    if (target) await db.knowledgeChunk.deleteMany({ where: { model: embeddingKey(target) } });
}

async function cutover(id: string, key: string) {
    const { config, updatedAt } = await readAI();
    if (config.knowledgeIndex.building !== id) return;
    config.knowledgeIndex.building = null;
    pinServing(config, id);
    await persistAI(config, updatedAt, "knowledge-cutover");
    // adr-0004: allow-deleted -- derived vectors of another model are cache, never domain data
    await db.knowledgeChunk.deleteMany({ where: { model: { not: key } } });
}

// Derived index rows can go once their domain source is gone. Drafts remain available for preview.
export async function cleanupKnowledge() {
    // adr-0004: allow-deleted -- prune only the cached vectors of deleted sources or categories
    const result = await db.knowledgeChunk.deleteMany({
        where: { source: { OR: [{ deletedAt: { not: null } }, { category: { deletedAt: { not: null } } }] } },
    });
    return result.count;
}

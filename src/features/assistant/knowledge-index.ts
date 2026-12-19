import { Prisma } from "@prisma/client";
import { chunks, extract } from "./passages";
import { db, notDeleted } from "@/lib/db";
import { ApiError } from "@/lib/api/errors";
import { churchIdentity } from "./access";
import { vectorReady } from "./vectors";
import { embeddingSession } from "./gateway";

// Indexing of a Church's knowledge sources (the `assistant.index` job) and pruning of the vectors of removed ones.

export async function indexSource({ id, revision }: { id: string; revision: number }) {
    const where = { id, revision, ...notDeleted, category: { ...notDeleted, church: { ...notDeleted, active: true } } };
    const row = await db.knowledgeSource.findFirst({
        where,
        select: {
            status: true,
            fileKey: true,
            text: true,
            question: true,
            category: { select: { churchId: true, church: { select: { assistant: true } } } },
        },
    });
    // A Church that turned its knowledge off keeps the source pending: turning it on again queues it once more.
    if (!row || row.status === "ready" || !churchIdentity(row.category.church.assistant).knowledge) return;
    try {
        const session = await embeddingSession({ churchId: row.category.churchId, channel: "web", feature: "embedding" });
        if (!session || !(await vectorReady())) throw ApiError.conflict();
        const content = [row.question, row.text].filter(Boolean).join("\n");
        const parts = chunks(row.fileKey ? await extract(row.fileKey) : [{ content, section: null, page: null }], session.bytes);
        const stored = await db.knowledgeChunk.findMany({
            where: { sourceId: id, revision, model: session.key },
            select: { position: true },
        });
        const done = new Set(stored.map((p) => p.position));
        const pending = parts.map((part, position) => ({ ...part, position })).filter((part) => !done.has(part.position));
        for (let start = 0; start < pending.length; start += session.batchSize) {
            const batch = pending.slice(start, start + session.batchSize);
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
            if (!saved) return;
        }
        await db.knowledgeSource.updateMany({ where, data: { status: "ready" } });
        await db.knowledgeChunk.deleteMany({ where: { sourceId: id, revision: { lt: revision } } });
    } catch {
        await db.knowledgeSource.updateMany({ where: { ...where, status: { not: "ready" } }, data: { status: "failed" } });
        // The worker logs failures. Do not expose document or provider details.
        throw Error("Knowledge indexing failed");
    }
}

// Derived index rows can go once their domain source is gone. Drafts remain available for preview.
export async function cleanupKnowledge() {
    // adr-0004: allow-deleted -- prune only the cached vectors of deleted sources or categories
    const result = await db.knowledgeChunk.deleteMany({
        where: { source: { OR: [{ deletedAt: { not: null } }, { category: { deletedAt: { not: null } } }] } },
    });
    return result.count;
}

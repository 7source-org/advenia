import { Prisma } from "@prisma/client";

/**
 * Whose eyes a knowledge search reads with. A Link reads only published sources inside their validity window and
 * visible to it. A Church administrator's preview reads every ready source of the Church, drafts, expired and
 * restricted ones included, to test them before publication; it never feeds a conversation.
 */
export type KnowledgeReader = { linkId: string | null } | "administratorPreview";

// The same live predicate gates ranking, chat history and deferred WhatsApp delivery.
export function permittedSources(churchId: string, reader: KnowledgeReader) {
    const everyReadySource = reader === "administratorPreview";
    const linkId = reader === "administratorPreview" ? null : reader.linkId;
    return Prisma.sql`SELECT s.*,s.id || ':' || extract(epoch from s."updatedAt")::text AS stamp
 FROM "knowledgeSource" s JOIN "knowledgeCategory" c ON c.id=s."categoryId"
 JOIN church h ON h.id=c."churchId"
 LEFT JOIN link l ON l.id=${linkId} AND l."churchId"=h.id AND l.active
 WHERE h.id=${churchId} AND h.active AND h."deletedAt" IS NULL AND h.assistant->>'knowledge'='true'
 AND c."deletedAt" IS NULL AND s."deletedAt" IS NULL AND s.status='ready'
 AND (${everyReadySource} OR (s.published AND s.approval='approved' AND (s."startsAt" IS NULL OR s."startsAt"<=now()) AND (s."endsAt" IS NULL OR s."endsAt">now())
 AND l.id IS NOT NULL AND (
 s.visibility='church' OR (s.visibility='administrators' AND l."churchAdministrator")
 OR (s.visibility='persons' AND l."personId"=ANY(s.targets))
 OR (s.visibility IN ('leaders','ministries') AND EXISTS(SELECT FROM "ministryLeader" r JOIN ministry m ON m.id=r."ministryId" WHERE r."linkId"=l.id AND r."deletedAt" IS NULL AND m."deletedAt" IS NULL AND (s.visibility='leaders' OR m.id=ANY(s.targets))))
 OR (s.visibility='ministries' AND EXISTS(SELECT FROM "ministryPerson" r JOIN ministry m ON m.id=r."ministryId" WHERE r."linkId"=l.id AND r."deletedAt" IS NULL AND m."deletedAt" IS NULL AND m.id=ANY(s.targets)))
 )))
`;
}
export async function permittedStamps(tx: Prisma.TransactionClient, churchId: string, reader: KnowledgeReader) {
    const rows = await tx.$queryRaw<{ stamp: string }[]>`SELECT stamp FROM (${permittedSources(churchId, reader)}) allowed`;
    return rows.map((r) => r.stamp);
}

/** Sources still waiting for (or having failed) their index: queued again when a Church turns its knowledge back on. */
export function unindexedSources(tx: Prisma.TransactionClient, churchId: string) {
    return tx.knowledgeSource.findMany({
        where: { status: { not: "ready" }, deletedAt: null, category: { churchId, deletedAt: null } },
        select: { id: true, revision: true },
    });
}

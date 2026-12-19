import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

// Catalog lookups only: resolving a missing type in a cast would abort the caller's transaction.
export async function vectorReady(tx: Prisma.TransactionClient = db) {
    const [row] = await tx.$queryRaw<{ ready: boolean }[]>`
        SELECT count(*) = 2 AS ready FROM (
          SELECT FROM pg_attribute
          WHERE attrelid IN ('public."assistantGuide"'::regclass,'public."knowledgeChunk"'::regclass) AND attname = 'embedding'
            AND NOT attisdropped AND atttypid = to_regtype('public.halfvec')
            AND to_regoperator('public.<=>(public.halfvec,public.halfvec)') IS NOT NULL
        ) AS columns`;
    return row?.ready === true;
}

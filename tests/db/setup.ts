import { afterAll, beforeEach } from "vitest";
import { db } from "@/lib/db";
import { stopJobs } from "@/lib/jobs";

// Setup of every service test file: each test starts from an empty database (migrations kept), and the file releases
// its connections at the end.

let truncateSql: string | null = null;

beforeEach(async () => {
    if (truncateSql === null) {
        const tables = await db.$queryRaw<{ tablename: string }[]>`
            SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
        truncateSql = tables.length ? `TRUNCATE ${tables.map((t) => `"public"."${t.tablename}"`).join(", ")} CASCADE` : "";
    }
    if (truncateSql) {
        await db.$executeRawUnsafe(truncateSql);
    }
    // Jobs enqueued by earlier tests (pg-boss creates its schema on first use)
    await db.$executeRawUnsafe(`DO $$ BEGIN IF to_regclass('pgboss.job') IS NOT NULL THEN DELETE FROM pgboss.job; END IF; END $$`);
});

afterAll(async () => {
    await stopJobs(1);
    await db.$disconnect();
});

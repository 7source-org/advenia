import type { Prisma } from "@prisma/client";
import { PgBoss, type InsertOptions, type SendOptions } from "pg-boss";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { type JobName, type JobPayloads, jobDefinitions } from "./definitions";

// Background jobs on Postgres (pg-boss) — no extra infrastructure. Enqueue from services with `enqueue()`;
// the worker (src/lib/jobs/worker.ts) runs inside the app process unless JOBS_WORKER_ENABLED=false.

const globalForJobs = globalThis as unknown as { boss?: Promise<PgBoss> };

async function createBoss() {
    const boss = new PgBoss({ connectionString: env.DATABASE_URL, schema: "pgboss" });
    boss.on("error", (error) => logger.error({ err: error }, "job queue error"));
    await boss.start();
    // Queues must exist before jobs are sent or worked
    for (const [name, definition] of Object.entries(jobDefinitions)) {
        if (!(await boss.getQueue(name))) await boss.createQueue(name, definition.queue);
    }
    return boss;
}

export function getBoss(): Promise<PgBoss> {
    globalForJobs.boss ??= createBoss().catch((error) => {
        globalForJobs.boss = undefined; // allow a retry on the next call
        throw error;
    });
    return globalForJobs.boss;
}

/** Stops the queue: no new jobs are fetched, running ones get `timeoutSeconds` to finish (then retry elsewhere). */
export async function stopJobs(timeoutSeconds: number) {
    if (!globalForJobs.boss) return;
    const boss = await globalForJobs.boss.catch(() => null);
    await boss?.stop({ graceful: true, timeout: timeoutSeconds * 1000 });
}

/** Schedules a background job. Retries/timeouts come from its definition (./definitions.ts). */
export async function enqueue<N extends JobName>(name: N, data: JobPayloads[N], options?: SendOptions) {
    return (await getBoss()).send(name, data, options);
}

/** Queue a job in the same database transaction as the state it reports, using pg-boss's database adapter. */
export function transactionJobOptions(tx: Prisma.TransactionClient): SendOptions {
    return { db: { executeSql: async (sql, values = []) => ({ rows: await tx.$queryRawUnsafe<unknown[]>(sql, ...values) }) } };
}

/**
 * Inserts a bounded group of jobs with one statement, optionally in the caller's transaction. `priority` below 0 lets
 * the queue's other jobs go first (a broadcast must not hold back a person's own e-mail).
 */
export async function enqueueMany<N extends JobName>(
    name: N,
    data: readonly JobPayloads[N][],
    options?: InsertOptions,
    { priority }: { priority?: number } = {},
) {
    if (data.length)
        await (
            await getBoss()
        ).insert(
            name,
            data.map((payload) => ({ data: payload, ...(priority !== undefined && { priority }) })),
            options,
        );
}

import { logger } from "@/lib/logger";
import { getBoss } from ".";
import { type JobName, jobDefinitions } from "./definitions";

/** Starts consuming every queue and registers the cron schedules. Called once per server process. */
export async function startWorker() {
    const boss = await getBoss();

    for (const name of Object.keys(jobDefinitions) as JobName[]) {
        const definition = jobDefinitions[name];
        const handler = await definition.handler();

        await boss.work<never>(name, { localConcurrency: definition.concurrency ?? 1 }, async ([job]) => {
            const log = logger.child({ job: name, jobId: job.id });
            const startedAt = performance.now();
            try {
                await (handler as (data: unknown, jobId: string) => Promise<void>)(job.data, job.id);
                log.info({ durationMs: Math.round(performance.now() - startedAt) }, "job completed");
            } catch (error) {
                // Rethrow so pg-boss applies the queue's retry policy
                log.error({ err: error }, "job failed");
                throw error;
            }
        });

        if (definition.schedule) await boss.schedule(name, definition.schedule, {}, { tz: "UTC" });
        if (definition.onStart) await boss.send(name, definition.onStart);
    }

    logger.info({ queues: Object.keys(jobDefinitions) }, "job worker started");
}

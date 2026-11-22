import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

// Graceful shutdown for containers. Kubernetes sends SIGTERM, keeps routing traffic for a moment, then kills the pod
// after its grace period. So: answer readiness with 503 (no new traffic), let requests in flight finish, stop the
// job worker letting running jobs complete, close connections — then exit.
// Active only with NEXT_MANUAL_SIG_HANDLE=true (set in the Dockerfile); `next dev` handles signals itself.

type Hook = { name: string; run: () => Promise<unknown> };

const state = globalThis as unknown as { shutdownHooks?: Hook[]; shuttingDown?: boolean; shutdownInstalled?: boolean };
state.shutdownHooks ??= [];

/** true once a termination signal arrived — the readiness probe reports 503. */
export const isShuttingDown = () => state.shuttingDown === true;

/** Registers cleanup to run on shutdown, in registration order (e.g. stop the worker, then close the database). */
export function onShutdown(name: string, run: () => Promise<unknown>) {
    state.shutdownHooks!.push({ name, run });
}

export async function shutdown(signal: string, exit: (code: number) => void = process.exit) {
    if (state.shuttingDown) return;
    state.shuttingDown = true;
    logger.info({ signal, drainSeconds: env.SHUTDOWN_DRAIN_SECONDS }, "shutting down");

    await new Promise((resolve) => setTimeout(resolve, env.SHUTDOWN_DRAIN_SECONDS * 1000));
    let failed = false;
    for (const hook of state.shutdownHooks!) {
        try {
            await hook.run();
            logger.info({ hook: hook.name }, "shutdown step done");
        } catch (error) {
            failed = true;
            logger.error({ err: error, hook: hook.name }, "shutdown step failed");
        }
    }
    logger.info("shutdown complete");
    exit(failed ? 1 : 0);
}

export function installShutdownHandlers() {
    if (!env.NEXT_MANUAL_SIG_HANDLE || state.shutdownInstalled) return;
    state.shutdownInstalled = true;
    for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => void shutdown(signal));
}

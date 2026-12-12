// Runs once when a Next.js server instance starts (docs: node_modules/next/dist/docs/.../instrumentation.md).

import type { NodeSDK } from "@opentelemetry/sdk-node";

export async function register() {
    // eslint-disable-next-line no-restricted-properties -- runtime flag set by Next.js, not configuration
    if (process.env.NEXT_RUNTIME !== "nodejs") return;

    const { env } = await import("@/lib/env");
    const { logger } = await import("@/lib/logger");

    // Traces (OTLP over HTTP): Next.js spans for requests and rendering + outgoing fetches. Works with any
    // OpenTelemetry backend (Grafana Tempo, Jaeger, Honeycomb, Datadog, New Relic...). Logs carry the trace id.
    // The exporter reads the standard OTEL_* variables (endpoint, headers, sampler). Traces only: metrics are
    // Prometheus (/api/metrics) and logs are pino (stdout), so no OTel metric readers or log processors.
    let otel: NodeSDK | undefined;
    if (env.OTEL_EXPORTER_OTLP_ENDPOINT) {
        const { NodeSDK } = await import("@opentelemetry/sdk-node");
        otel = new NodeSDK({
            serviceName: env.OTEL_SERVICE_NAME ?? env.NEXT_PUBLIC_APP_NAME,
            metricReaders: [],
            logRecordProcessors: [],
        });
        otel.start();
        logger.info({ endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT }, "OpenTelemetry enabled");
    }

    // Before any request: a large file (a Church export) may take longer to arrive than Node allows by default
    const { allowSlowUploads } = await import("@/lib/request-timeout");
    allowSlowUploads();

    // A runtime with new IANA rules updates dated Services before serving the calendar or starting jobs.
    const { reconcileServiceTimeZoneRules } = await import("@/features/services/service");
    await reconcileServiceTimeZoneRules();

    // Background worker inside the app process (monolith). Disable it with JOBS_WORKER_ENABLED=false on replicas
    // that should only serve requests. Not awaited: a slow database must not block the server from starting.
    if (env.JOBS_WORKER_ENABLED) {
        const { startWorker } = await import("@/lib/jobs/worker");
        startWorker().catch((error) => logger.error({ err: error }, "job worker failed to start"));
    }

    // SIGTERM (containers): stop taking traffic, finish running jobs, close the database — src/lib/shutdown.ts
    const { installShutdownHandlers, onShutdown } = await import("@/lib/shutdown");
    const { stopJobs } = await import("@/lib/jobs");
    const { db } = await import("@/lib/db");
    onShutdown("jobs", () => stopJobs(env.SHUTDOWN_JOBS_TIMEOUT_SECONDS));
    onShutdown("database", () => db.$disconnect());
    // Last: flushes the spans of the shutdown itself
    if (otel) onShutdown("tracing", () => otel.shutdown());
    installShutdownHandlers();
}

/** Server errors (render, route handlers, actions, proxy) go to the structured log with their digest. */
export async function onRequestError(error: unknown, request: { path: string; method: string }, context: { routeType: string }) {
    // eslint-disable-next-line no-restricted-properties -- runtime flag set by Next.js, not configuration
    if (process.env.NEXT_RUNTIME !== "nodejs") return;
    const { logger } = await import("@/lib/logger");
    logger.error({ err: error, path: request.path, method: request.method, routeType: context.routeType }, "request error");
}

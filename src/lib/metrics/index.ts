import { Histogram, Registry, collectDefaultMetrics } from "@prometheus-io/client";

function createMetrics() {
    const registry = new Registry();
    collectDefaultMetrics({ register: registry });

    const httpRequestDuration = new Histogram({
        name: "http_request_duration_seconds",
        help: "Duration of API route requests",
        labelNames: ["method", "route", "status"] as const,
        buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
        registers: [registry],
    });

    return { registry, httpRequestDuration };
}

// Registering the same metric twice throws — this cache survives dev hot reloads.
const globalForMetrics = globalThis as unknown as { metrics?: ReturnType<typeof createMetrics> };

export const metrics = globalForMetrics.metrics ?? createMetrics();
globalForMetrics.metrics = metrics;

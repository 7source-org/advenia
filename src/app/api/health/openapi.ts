import { z } from "zod";
import { registry } from "@/lib/openapi";

const CheckStatus = z.enum(["ok", "error"]);

registry.registerPath({
    method: "get",
    path: "/api/health",
    tags: ["Health"],
    summary: "Liveness — the process is responding",
    responses: {
        200: {
            description: "Process is up",
            content: { "application/json": { schema: z.object({ status: z.literal("ok") }) } },
        },
    },
});

const ReadyResponse = z
    .object({
        status: CheckStatus,
        checks: z.object({ database: CheckStatus, storage: CheckStatus }),
    })
    .meta({ id: "ReadyResponse" });

registry.registerPath({
    method: "get",
    path: "/api/health/ready",
    tags: ["Health"],
    summary: "Readiness — database and storage responding",
    responses: {
        200: { description: "Ready to receive traffic", content: { "application/json": { schema: ReadyResponse } } },
        503: { description: "A dependency is unavailable", content: { "application/json": { schema: ReadyResponse } } },
    },
});

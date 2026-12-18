import { z } from "zod";
import { aiSchema, changeSchema } from "@/features/assistant/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const path = "/api/v1/instance/ai";
const security = [{ sessionCookie: [] }];
const response = {
    description: "AI settings, including whether an API key is set",
    headers: { ETag: { schema: { type: "string" } } },
    content: { "application/json": { schema: aiSchema } },
} as const;
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path,
    tags: ["Instance"],
    summary: "Read AI settings as an Instance administrator",
    security,
    responses: {
        200: response,
        401: error("Sign-in required"),
        403: error("Instance administrator session required"),
        429: error("Rate limit exceeded"),
        503: error("Capability unavailable"),
    },
});

registry.registerPath({
    method: "patch",
    path,
    tags: ["Instance"],
    summary: "Update AI settings as an Instance administrator",
    description:
        "Save a complete model by alias (omit apiKey to retain, null to clear), remove it, configure routing or probe one check. Synthetic probes can incur provider charges, including one call per audio format. Explicit acceptCharges is required. Routes replace the routing table. `usage` sets the reporting currency, exchange rates (locked into each call when it is recorded) and the monthly limits every Church gets as caps; `retention` sets the maximum days conversation messages and summaries are kept (Churches may shorten them); an amount limit needs every model in use to report charges or carry a local estimate (`409 AI_COSTS_UNREPORTED`).",
    security,
    request: {
        headers: z.object({ "If-Match": z.string().optional() }),
        body: { content: { "application/json": { schema: changeSchema } } },
    },
    responses: {
        200: response,
        400: error("Incomplete or invalid settings"),
        401: error("Sign-in required"),
        403: error("Instance administrator session required"),
        404: error("Unknown model alias"),
        409: error("Conversation and tool checks required before activation, or a request with this idempotency key is in progress"),
        412: error("Stale settings"),
        422: error("The idempotency key was used with different input"),
        429: error("Rate limit exceeded"),
        503: error("Capability unavailable"),
    },
});

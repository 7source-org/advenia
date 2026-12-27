import { z } from "zod";
import { churchAssistantSchema, churchAssistantChange } from "@/features/assistant/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const path = "/api/v1/churches/{id}/assistant";
const tags = ["Churches"];
const security = [{ sessionCookie: [] }];
const params = z.object({ id: z.string() });
const headers = z.object({ "If-Match": z.string().optional() });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const responses = {
    200: {
        description:
            "Church assistant identity, availability, safeguards, monthly limits, conversation retention (`retention`, at most `instanceRetention`) and this month's usage (`month.suspendedUntil` while a monthly limit suspends new AI requests)",
        headers: { ETag: { schema: { type: "string" as const } } },
        content: { "application/json": { schema: churchAssistantSchema } },
    },
    401: error("Sign-in required"),
    403: error("Church administrator session required"),
    404: error("Church is not visible to the caller"),
};

registry.registerPath({
    method: "get",
    path,
    tags,
    summary: "Read Church assistant settings",
    security,
    request: { params },
    responses: {
        ...responses,

        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "patch",
    path,
    idempotency: false,
    tags,
    summary: "Update Church assistant settings",
    security,
    request: { params, headers, body: { content: { "application/json": { schema: churchAssistantChange } } } },
    responses: {
        ...responses,
        400: error(
            "Invalid settings or version; AI_SAFEGUARD_ABOVE_CEILING or AI_BUDGET_ABOVE_CAP: a Church limit above the Instance's; AI_RETENTION_CEILING: a retention period longer than the Instance maximum",
        ),
        409: error(
            "AI_VECTOR_REQUIRED or AI_EMBEDDING_REQUIRED when enabling knowledge without pgvector or a verified embedding model. Assistant unavailable or acceptance required; AI_COSTS_UNREPORTED: an amount limit the models in use cannot enforce (they report no charges and carry no estimate)",
        ),
        412: error("Stale settings"),

        429: error("Rate limit exceeded"),
    },
});

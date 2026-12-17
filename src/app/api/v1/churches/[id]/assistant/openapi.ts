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
        description: "Church assistant identity and availability",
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
    tags,
    summary: "Update Church assistant settings",
    security,
    request: { params, headers, body: { content: { "application/json": { schema: churchAssistantChange } } } },
    responses: {
        ...responses,
        400: error("Invalid settings or version"),
        409: error("Assistant unavailable or acceptance required"),
        412: error("Stale settings"),

        429: error("Rate limit exceeded"),
    },
});

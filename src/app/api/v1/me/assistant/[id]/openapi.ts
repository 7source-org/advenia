import { z } from "zod";
import { assistantAccessSchema, assistantAccessChange } from "@/features/assistant/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const path = "/api/v1/me/assistant/{id}";
const tags = ["Privacy"];
const security = [{ sessionCookie: [] }];
const params = z.object({ id: z.string() });
const headers = z.object({ "If-Match": z.string().optional() });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const responses = {
    200: {
        description: "Assistant access and processing disclosure",
        headers: { ETag: { schema: { type: "string" as const } } },
        content: { "application/json": { schema: assistantAccessSchema } },
    },
    401: error("Sign-in required"),
    403: error("Session required, minor cannot self-authorize"),
    404: error("Link is not visible to the caller"),
};

registry.registerPath({
    method: "get",
    path,
    tags,
    summary: "Read acceptance for your Link or a minor you represent",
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
    summary:
        "Give or revoke acceptance (revoking erases conversations, summaries and preferences), opt out, set or clear preferences, or clear memory",
    security,
    request: { params, headers, body: { content: { "application/json": { schema: assistantAccessChange } } } },
    responses: {
        ...responses,
        400: error("Invalid settings or version"),
        409: error("Assistant unavailable or acceptance required"),
        412: error("Stale settings"),

        429: error("Rate limit exceeded"),
    },
});

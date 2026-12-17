import { assistantAccessSchema } from "@/features/assistant/schemas";
import { paginationQuery, paginatedSchema } from "@/lib/api/pagination";
import { registry, ErrorResponseSchema } from "@/lib/openapi";
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
registry.registerPath({
    method: "get",
    path: "/api/v1/me/assistant",
    tags: ["Privacy"],
    summary: "List your Links and those matching your verified Guardian email",
    security: [{ sessionCookie: [] }],
    request: { query: paginationQuery },
    responses: {
        200: {
            description: "Link-scoped assistant choices",
            content: { "application/json": { schema: paginatedSchema(assistantAccessSchema) } },
        },
        400: error("Invalid pagination"),
        401: error("Sign-in required"),
        403: error("Session required"),
        429: error("Rate limit exceeded"),
    },
});

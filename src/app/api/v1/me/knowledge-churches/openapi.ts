import { z } from "zod";
import { paginationQuery, paginatedSchema } from "@/lib/api/pagination";
import { registry, ErrorResponseSchema } from "@/lib/openapi";
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const church = z.object({ id: z.string(), slug: z.string(), name: z.string() }).meta({ id: "KnowledgeEditorChurch" });
registry.registerPath({
    method: "get",
    path: "/api/v1/me/knowledge-churches",
    tags: ["Churches"],
    summary: "List the Churches where knowledge categories are delegated to you",
    description:
        "Your own active Churches where a Church administrator delegated at least one knowledge category to you; manage those sources through /api/v1/churches/{id}/assistant/knowledge.",
    security: [{ sessionCookie: [] }],
    request: { query: paginationQuery },
    responses: {
        200: { description: "Page of Churches", content: { "application/json": { schema: paginatedSchema(church) } } },
        400: error("Invalid pagination"),
        401: error("Sign-in required"),
        403: error("Session required"),
        429: error("Rate limit exceeded"),
    },
});

import { knowledgeIndexSchema } from "@/features/assistant/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/instance/ai/knowledge-index",
    tags: ["Instance"],
    summary: "Read the Church knowledge index as an Instance administrator",
    description:
        'Which embedding model answers Church knowledge now (`serving`) and which one is routed for embeddings (`routed`). Routing another model never moves the live index: when they differ, `estimate` gives the tokens and cost (null when provider pricing is unavailable) of rebuilding it. Start the rebuild with PATCH /api/v1/instance/ai `{ op: "reindex", id, acceptCost: true }`; the previous index keeps answering until the atomic cutover, unless local-only mode or a failed check stops its model, and `progress` counts the live sources already rebuilt.',
    security: [{ sessionCookie: [] }],
    responses: {
        200: { description: "Index status", content: { "application/json": { schema: knowledgeIndexSchema } } },
        401: error("Sign-in required"),
        403: error("Instance administrator session required"),
        429: error("Rate limit exceeded"),
    },
});

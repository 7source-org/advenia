import { z } from "zod";
import { retentionPreviewSchema } from "@/features/privacy/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/retention-preview",
    tags: ["Privacy"],
    summary: "Preview removal before shortening inactive Link retention",
    description:
        "Church administrators only. Counts inactive people already past the proposed period, with their earliest safe removal date. PATCH the Church to save; nobody is removed without a recorded warning and thirty days. Use months=never for no retention.",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), query: z.object({ months: z.enum(["6", "12", "24", "36", "60", "never"]) }) },
    responses: {
        200: { description: "Count and removal date", content: { "application/json": { schema: retentionPreviewSchema } } },
        400: error("Invalid period"),
        401: error("Missing credentials"),
        403: error("Not a Church administrator"),
        404: error("Church not found"),
        429: error("Rate limit exceeded"),
    },
});

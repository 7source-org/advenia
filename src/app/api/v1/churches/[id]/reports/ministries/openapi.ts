import { z } from "zod";
import { reportMinistriesSchema } from "@/features/reports/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/reports/ministries",
    tags: ["Reports"],
    summary: "The Ministries a caller may report on",
    description:
        "The choices of every Report's `ministryId` filter, by name: every Ministry of the Church for its administrators and the Instance administrator, deleted ones included and marked (their past Schedules still count); the Ministries they lead for a Ministry leader. Not a Report: not rate-limited as one, nor audited.",
    security: authenticated,
    request: { params: z.object({ id: z.string() }) },
    responses: {
        200: { description: "The Ministries", content: { "application/json": { schema: reportMinistriesSchema } } },
        401: error("Missing or invalid credentials"),
        404: error("CHURCH_NOT_FOUND: no such Church, or the caller may not read its Reports"),
        429: error("Rate limit exceeded"),
    },
});

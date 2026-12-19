import { z } from "zod";
import {
    categoryView,
    sourceView,
    sourceSummaryView,
    categoryInput,
    sourceInput,
    previewInput,
    knowledgeAnswerView,
    knowledgeCategoriesQuery,
    knowledgeSourcesQuery,
} from "@/features/assistant/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, registry } from "@/lib/openapi";
const root = "/api/v1/churches/{id}/assistant/knowledge/";
const params = z.object({ id: z.string() });
const tags = ["Churches"];
const security = [{ sessionCookie: [] }];
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (message: string) => json(message, ErrorResponseSchema);
const errors = {
    400: error("Invalid knowledge settings or unsupported file"),
    401: error("Sign in first"),
    403: error("Church administrator session required"),
    404: error("Unknown Church or item"),
    409: error("Knowledge disabled or model unavailable"),
    412: error("Stale version"),
    429: error("Rate limited"),
};
const headers = z.object({ "If-Match": z.string().optional() });
const body = (schema: z.ZodType) => ({ content: { "application/json": { schema } } });
const item = (schema: z.ZodType) => ({ ...json("Saved item", schema), headers: { ETag: { schema: { type: "string" as const } } } });
for (const [collection, input, view, summary, query] of [
    ["sources", sourceInput, sourceView, sourceSummaryView, knowledgeSourcesQuery],
    ["categories", categoryInput, categoryView, categoryView, knowledgeCategoriesQuery],
] as const) {
    const path = root + collection;
    const one = params.extend({ itemId: z.uuid() });
    const entry = path + "/{itemId}";
    registry.registerPath({
        method: "get",
        path,
        tags,
        security,
        summary: "List knowledge " + collection,
        description:
            collection === "sources"
                ? "A page of sources, without their text, question or targets: read a source by its id for those."
                : undefined,
        request: { params, query },
        responses: { 200: json("Page", paginatedSchema(summary)), ...errors },
    });
    registry.registerPath({
        method: "post",
        path,
        tags,
        security,
        summary: "Create an entry in knowledge " + collection,
        description:
            "For sources, supply text (optionally with a question) or uploadId from POST /api/v1/uploads for a text PDF, DOCX, Markdown or TXT. Targets are Person or Ministry ids. Indexing runs asynchronously.",
        request: { params, body: body(input) },
        responses: { 201: item(view), ...errors },
    });
    registry.registerPath({
        method: "get",
        path: entry,
        tags,
        security,
        summary: "Read an entry in knowledge " + collection,
        request: { params: one },
        responses: { 200: item(view), ...errors },
    });
    registry.registerPath({
        method: "patch",
        path: entry,
        tags,
        security,
        summary: "Edit an entry in knowledge " + collection,
        request: { params: one, headers, body: body(collection === "sources" ? sourceInput.partial() : categoryInput) },
        responses: { 200: item(view), ...errors },
    });
    registry.registerPath({
        method: "delete",
        path: entry,
        tags,
        security,
        summary: "Remove an entry from knowledge " + collection,
        request: { params: one, headers },
        responses: { 204: { description: "Removed" }, ...errors },
    });
}
registry.registerPath({
    method: "post",
    path: root + "preview",
    tags,
    security,
    summary: "Test a question with live sources or include drafts",
    description:
        "With drafts, reads every indexed source of the Church, drafts, expired and restricted ones included; without, reads as the administrator's own Link. The answer's text and citation labels come in the language of Accept-Language (en, pt-BR or es-419; English otherwise).",
    request: {
        params,
        headers: z.object({ "Accept-Language": z.enum(["en", "pt-BR", "es-419"]).optional() }),
        body: body(previewInput),
    },
    responses: {
        200: json("Answer with citations", knowledgeAnswerView),
        ...errors,
        412: error("A source changed while the answer was being prepared; ask again"),
        503: error("No authorized model could answer (AI_UNAVAILABLE)"),
    },
});

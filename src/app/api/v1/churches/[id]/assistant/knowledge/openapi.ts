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
    delegateInput,
    delegateChange,
    delegateView,
    knowledgeHistoryEntry,
    knowledgeHistoryQuery,
    knowledgeUsageSchema,
    delegateModes,
} from "@/features/assistant/schemas";
import { paginatedSchema, paginationQuery } from "@/lib/api/pagination";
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
    403: error("A session of a Church administrator, or of a Person the category is delegated to, is required"),
    404: error("Unknown Church or item"),
    409: error("Knowledge disabled, model unavailable or a knowledge quota reached"),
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
            "For sources, supply text (optionally with a question), uploadId from POST /api/v1/uploads for a text PDF, DOCX, Markdown or TXT, or the url of a public web page (read through an SSRF-checked fetch: at most 3 redirects, 15 s, 5 MB; refreshed every refreshMinutes, at least 60, daily by default). Targets are Person or Ministry ids. Indexing runs asynchronously. A Person a category is delegated to manages only its sources; with approval required, their changes stay out of answers (`approval: pending`) until a Church administrator approves them, and they may not change or unpublish a live source (403 KNOWLEDGE_SOURCE_LIVE). Unless they may also list the Church's people, they neither offer a source to `persons` nor change the readers of one that already is (403 KNOWLEDGE_AUDIENCE_PEOPLE; its other fields may change). The Instance's knowledge quotas refuse a source past the Church's document count (409 KNOWLEDGE_QUOTA_DOCUMENTS), a document past the file size (400 KNOWLEDGE_FILE_TOO_LARGE) or stored size (409 KNOWLEDGE_QUOTA_STORAGE), and new content once this month's embeddings are used (409 KNOWLEDGE_QUOTA_EMBEDDING).",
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
        description:
            collection === "sources"
                ? "Only the fields sent change. The rules of creating a source apply, KNOWLEDGE_SOURCE_LIVE and KNOWLEDGE_AUDIENCE_PEOPLE included."
                : undefined,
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
    idempotency: false,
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

const one = params.extend({ itemId: z.uuid() });
registry.registerPath({
    method: "post",
    path: root + "sources/{itemId}/approve",
    tags,
    security,
    summary: "Approve a delegated editor's change to a knowledge source",
    description: "Church administrators only. The source answers once it is also published, valid and indexed.",
    request: { params: one, headers },
    responses: { 200: item(sourceView), ...errors, 409: error("Nothing awaits approval (KNOWLEDGE_NOT_PENDING)") },
});
registry.registerPath({
    method: "post",
    path: root + "sources/{itemId}/refresh",
    tags,
    security,
    summary: "Read a web page source again now",
    description:
        "Queues a fetch of the page. It is indexed again only when its extracted text changed; a failed fetch keeps the last snapshot answering and sets fetchError.",
    request: { params: one },
    responses: {
        202: { description: "Refresh queued" },
        ...errors,
        409: error("The Church's knowledge is off or unavailable (AI_EMBEDDING_REQUIRED)"),
    },
});
registry.registerPath({
    method: "get",
    path: root + "delegates",
    tags,
    security,
    summary: "List the Persons knowledge categories are delegated to",
    request: { params, query: paginationQuery },
    responses: { 200: json("Page", paginatedSchema(delegateView)), ...errors },
});
registry.registerPath({
    method: "post",
    path: root + "delegates",
    tags,
    security,
    summary: "Delegate a knowledge category to a Person",
    description:
        "Church administrators only. `direct` publishes the delegate's changes at once; `approval` keeps them out of answers until a Church administrator approves them.",
    request: { params, body: body(delegateInput) },
    responses: { 201: item(delegateView), ...errors, 409: error("Already delegated to this Person (KNOWLEDGE_DELEGATE_EXISTS)") },
});
registry.registerPath({
    method: "patch",
    path: root + "delegates/{itemId}",
    tags,
    security,
    summary: "Change how a delegate publishes",
    request: { params: one, headers, body: body(delegateChange) },
    responses: { 200: item(delegateView), ...errors },
});
registry.registerPath({
    method: "delete",
    path: root + "delegates/{itemId}",
    tags,
    security,
    summary: "Withdraw a delegation",
    request: { params: one, headers },
    responses: { 204: { description: "Withdrawn" }, ...errors },
});
registry.registerPath({
    method: "get",
    path: root + "history",
    tags,
    security,
    summary: "Read the change history of the Church's knowledge",
    description:
        "Church administrators only. Every creation, edit, approval, publication, unpublication, refresh and deletion of categories and sources, and every delegation change, newest first, from the Church's audit log: entries carry ids and enums, never source content, and name a Person removed from the Church as null.",
    request: { params, query: knowledgeHistoryQuery },
    responses: { 200: json("Page", paginatedSchema(knowledgeHistoryEntry)), ...errors },
});
registry.registerPath({
    method: "get",
    path: root + "editor",
    tags,
    security,
    summary: "Read how you may edit the Church's knowledge",
    description:
        "`administrator` manages all of it; otherwise `modes` names the categories delegated to you and how each publishes. `choosesPeople` says whether you may choose specific people as the readers of a source. 403 when you may not edit it.",
    request: { params },
    responses: {
        200: json(
            "Your editing rights",
            z
                .object({ administrator: z.boolean(), modes: z.record(z.uuid(), z.enum(delegateModes)), choosesPeople: z.boolean() })
                .meta({ id: "KnowledgeEditor" }),
        ),
        ...errors,
    },
});
registry.registerPath({
    method: "get",
    path: root + "usage",
    tags,
    security,
    summary: "Read the Church's knowledge against its quotas",
    description:
        "Church administrators only. Sources and stored document bytes now, embedding tokens this month, and the Instance's quotas.",
    request: { params },
    responses: { 200: json("Knowledge usage", knowledgeUsageSchema), ...errors },
});

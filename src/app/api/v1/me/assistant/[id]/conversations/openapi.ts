import { z } from "zod";
import {
    blockSchema,
    conversationChange,
    conversationCreate,
    conversationSchema,
    conversationsQuery,
    messageChange,
    messageCreate,
    messageSchema,
} from "@/features/assistant/schemas";
import { paginatedSchema, paginationQuery } from "@/lib/api/pagination";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const base = "/api/v1/me/assistant/{id}/conversations";
const tags = ["Assistant"];
const security = [{ sessionCookie: [] }];
const link = z.object({ id: z.string() });
const conversation = link.extend({ conversationId: z.string() });
const message = conversation.extend({ messageId: z.string() });
const headers = z.object({ "If-Match": z.string().optional() });
const etag = { ETag: { schema: { type: "string" as const } } };
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const common = {
    401: error("Sign-in required"),
    403: error(
        "Session required (API keys are refused), the assistant is not available to you on this Link (AI_NOT_ELIGIBLE), or it is " +
            "paused after repeated unrelated requests (AI_BLOCKED, sending or retrying; details.until is the release time)",
    ),
    404: error("Link, conversation or message not found for you"),
    429: error(
        "Rate limit exceeded, or the Link's assistant messages per minute (AI_RATE_LIMITED, with Retry-After) when sending or retrying",
    ),
};
const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

const chatEvent = z
    .discriminatedUnion("type", [
        z.object({ type: z.literal("start"), request: messageSchema.optional(), reply: messageSchema }),
        z.object({ type: z.literal("delta"), text: z.string() }),
        z.object({ type: z.literal("block"), block: blockSchema }),
        z.object({ type: z.literal("end"), reply: messageSchema }),
        z.object({ type: z.literal("error"), error: z.object({ code: z.string(), message: z.string() }) }),
    ])
    .meta({ id: "AssistantChatEvent" });
const stream = {
    200: {
        description:
            "Server-Sent Events (`event: <type>`, `data: <JSON>`): `start` with the stored messages, `delta` with each piece of text, `block` with each rich result (a table, list, calendar, chart or download) as the assistant's tools return it, then `end` with the reply as stored (`complete`, `stopped` or `interrupted`), its `blocks` included. The assistant acts only through tools the person's current permissions allow, at most 10 tool steps per reply. The response starts only once the first visible text or block exists: a failure before it answers with an ordinary error status. A failure after it ends the reply as `interrupted` (retry it with `…/retry`); an unexpected one arrives as an `error` event.",
        content: { "text/event-stream": { schema: chatEvent } },
    },
};

registry.registerPath({
    method: "get",
    path: base,
    tags,
    summary: "List your conversations on this Link, pinned first, searchable by title",
    security,
    request: { params: link, query: conversationsQuery },
    responses: {
        200: { description: "Conversations", ...json(paginatedSchema(conversationSchema)) },
        400: error("Invalid query"),
        ...common,
    },
});
registry.registerPath({
    method: "post",
    path: base,
    tags,
    summary: "Start a conversation (untitled ones take the first request as title)",
    security,
    request: { params: link, body: json(conversationCreate) },
    responses: { 201: { description: "Created", headers: etag, ...json(conversationSchema) }, 400: error("Invalid title"), ...common },
});
registry.registerPath({
    method: "get",
    path: `${base}/{conversationId}`,
    tags,
    summary: "Read a conversation",
    security,
    request: { params: conversation },
    responses: { 200: { description: "Conversation", headers: etag, ...json(conversationSchema) }, ...common },
});
registry.registerPath({
    method: "patch",
    path: `${base}/{conversationId}`,
    tags,
    summary: "Rename, pin or unpin a conversation",
    security,
    request: { params: conversation, headers, body: json(conversationChange) },
    responses: {
        200: { description: "Updated", headers: etag, ...json(conversationSchema) },
        400: error("Invalid change or version"),
        412: error("Changed since read"),
        ...common,
    },
});
registry.registerPath({
    method: "delete",
    path: `${base}/{conversationId}`,
    tags,
    summary: "Delete a conversation and its messages for good",
    security,
    request: { params: conversation, query: z.object({ keepTasks: z.enum(["true", "false"]).optional() }) },
    responses: {
        400: error("Invalid keepTasks: use true or false"),
        409: error("Choose keepTasks=true to keep active tasks or false to cancel"),
        204: { description: "Deleted" },
        ...common,
    },
});
registry.registerPath({
    method: "get",
    path: `${base}/{conversationId}/messages`,
    tags,
    summary: "List a conversation's messages, newest first",
    security,
    request: { params: conversation, query: paginationQuery },
    responses: { 200: { description: "Messages", ...json(paginatedSchema(messageSchema)) }, 400: error("Invalid pagination"), ...common },
});
registry.registerPath({
    method: "post",
    path: `${base}/{conversationId}/messages`,
    idempotency: false,
    tags,
    summary: "Send a request, with optional page context, and stream the reply",
    description:
        "Set background=true to run in Tasks. Multiple actions and turns reaching ten steps move there automatically. Page context ids are checked against what you may see; anything you may not see is ignored without saying whether it exists. " +
        "Every request is screened the same way on every channel: a clearly unrelated request (or part of one) gets a fixed refusal " +
        "without any model call and counts toward a temporary block of the Link; an unclear one may be classified first or answered " +
        "with a request for clarification. Refusals, warnings and block notices arrive as the reply's text.",
    security,
    request: { params: conversation, body: json(messageCreate) },
    responses: {
        ...stream,
        400: error("Invalid request, or longer than the Link's cap (AI_MESSAGE_TOO_LONG, details.max)"),
        413: error("The request does not fit any authorized model: narrow or split it (AI_REQUEST_TOO_LARGE). Nothing is kept."),
        503: error("No authorized model answered before any text (AI_UNAVAILABLE); the reply is kept as interrupted"),
        ...common,
    },
});
registry.registerPath({
    method: "post",
    path: `${base}/{conversationId}/messages/{messageId}/retry`,
    idempotency: false,
    tags,
    summary: "Answer again the request of the latest interrupted or stopped reply, as a new reply",
    security,
    request: { params: message },
    responses: {
        ...stream,
        409: error("Not the latest interrupted or stopped reply (AI_RETRY_UNAVAILABLE)"),
        413: error("The request does not fit any authorized model (AI_REQUEST_TOO_LARGE)"),
        503: error("No authorized model answered before any text (AI_UNAVAILABLE)"),
        ...common,
    },
});
registry.registerPath({
    method: "post",
    path: `${base}/{conversationId}/messages/{messageId}/stop`,
    tags,
    summary: "Stop a reply in progress, keeping its text so far",
    security,
    request: { params: message },
    responses: { 200: { description: "The reply", ...json(messageSchema) }, ...common },
});
registry.registerPath({
    method: "patch",
    path: `${base}/{conversationId}/messages/{messageId}`,
    tags,
    summary: "Rate a finished reply as helpful (1) or not (-1); null clears it",
    security,
    request: { params: message, headers, body: json(messageChange) },
    responses: {
        200: { description: "Rated", headers: etag, ...json(messageSchema) },
        400: error("Invalid rating or version"),
        409: error("Only a finished reply can be rated (AI_RATING_UNAVAILABLE)"),
        412: error("Changed since read"),
        ...common,
    },
});

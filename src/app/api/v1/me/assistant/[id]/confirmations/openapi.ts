import { z } from "zod";
import { confirmationApproval, confirmationSchema, confirmationsQuery } from "@/features/assistant/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const base = "/api/v1/me/assistant/{id}/confirmations";
const tags = ["Assistant"];
const security = [{ sessionCookie: [] }];
const link = z.object({ id: z.string() });
const one = link.extend({ confirmationId: z.string() });
const headers = z.object({ "If-Match": z.string().optional() });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const common = {
    401: error("Sign-in required"),
    403: error("Session required (API keys are refused), or the assistant is not available to you on this Link (AI_NOT_ELIGIBLE)"),
    404: error("Link or confirmation not found for you"),
    429: error("Rate limit exceeded"),
};
const approval = {
    400: error("Malformed If-Match header"),
    200: {
        description:
            "The operation is still running (`executing`, check again), ran once (`executed`), or the service refused it (`failed`, with its code)",
        ...json(confirmationSchema),
    },
    403: error(
        "Session required, assistant unavailable, you may no longer do this (AI_CONFIRMATION_FORBIDDEN), or it is approved only in Advenia's secure form with a signed-in session (AI_CONFIRMATION_AUTHENTICATED)",
    ),
    409: error(
        "No longer awaiting approval: its target changed or the Church now asks more (AI_CONFIRMATION_INVALIDATED, with `details.confirmation`, the refreshed request), it expired (AI_CONFIRMATION_EXPIRED), was rejected (AI_CONFIRMATION_REJECTED) or the Church disabled it (AI_CONFIRMATION_CANCELLED)",
    ),
    412: error("Changed since read (If-Match)"),
};

registry.registerPath({
    method: "get",
    path: base,
    tags,
    summary: "List your confirmations on this Link: pending and invalidated ones (`open`, each checked again first) or all",
    security,
    request: { params: link, query: confirmationsQuery },
    responses: {
        400: error("Invalid query or pagination"),
        200: { description: "Confirmations, newest first", ...json(paginatedSchema(confirmationSchema)) },
        ...common,
    },
});

registry.registerPath({
    method: "get",
    path: `${base}/{confirmationId}`,
    tags,
    summary: "Read a confirmation, checked again: a changed target or stricter policy shows it invalidated and its refreshed replacement",
    security,
    request: { params: one },
    responses: {
        200: { description: "Confirmation", headers: { ETag: { schema: { type: "string" as const } } }, ...json(confirmationSchema) },
        ...common,
    },
});

registry.registerPath({
    method: "post",
    path: `${base}/{confirmationId}/approve`,
    idempotency: false,
    tags,
    summary:
        "Approve a `conversation` confirmation. Checked again first (deadline under the Church's current expiry, policy, your permissions, its target); approving twice or from two channels at once runs it once and answers the same outcome",
    security,
    request: { params: one, headers },
    responses: { ...common, ...approval },
});

registry.registerPath({
    method: "post",
    path: `${base}/{confirmationId}/approve-authenticated`,
    idempotency: false,
    tags,
    summary:
        "Approve in Advenia's secure form, with a signed-in session: any confirmation, an `authenticated` one only here, with the secrets it asks for (`secrets`: an export's password, a typed name). Church export also requires acknowledged: true after reading the disclosure. Never asked in the conversation",
    security,
    request: { params: one, headers, body: json(confirmationApproval) },
    responses: { ...common, ...approval, 400: error("Malformed If-Match, missing or invalid secret, or export contents not acknowledged") },
});

registry.registerPath({
    method: "post",
    path: `${base}/{confirmationId}/reject`,
    idempotency: false,
    tags,
    summary: "Reject a pending or invalidated confirmation: it never runs",
    security,
    request: { params: one, headers },
    responses: {
        400: error("Malformed If-Match header"),
        200: { description: "Rejected", ...json(confirmationSchema) },
        409: error("Already approved, expired or cancelled"),
        412: error("Changed since read (If-Match)"),
        ...common,
    },
});

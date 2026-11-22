import { z } from "zod";
import { sessionSchema } from "@/features/sessions/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const onlySession = error("Called with an API key (SESSION_REQUIRED): sessions are managed from a signed-in browser");

registry.registerPath({
    method: "get",
    path: "/api/v1/me/sessions",
    tags: ["Users"],
    summary: "Where the current user is signed in",
    security: authenticated,
    responses: {
        200: { description: "Active sessions, most recent first", content: { "application/json": { schema: z.array(sessionSchema) } } },
        401: error("Missing or invalid credentials"),
        403: onlySession,
    },
});

registry.registerPath({
    method: "delete",
    path: "/api/v1/me/sessions",
    tags: ["Users"],
    summary: "Sign out every other session",
    security: authenticated,
    responses: {
        200: {
            description: "How many sessions ended",
            content: { "application/json": { schema: z.object({ revoked: z.number().int() }) } },
        },
        401: error("Missing or invalid credentials"),
        403: onlySession,
    },
});

registry.registerPath({
    method: "delete",
    path: "/api/v1/me/sessions/{id}",
    tags: ["Users"],
    summary: "Sign out one session",
    security: authenticated,
    request: { params: z.object({ id: z.string() }) },
    responses: {
        204: { description: "Session ended" },
        400: error("It is the current session (CURRENT_SESSION) — sign out instead"),
        401: error("Missing or invalid credentials"),
        403: onlySession,
        404: error("Session not found"),
    },
});

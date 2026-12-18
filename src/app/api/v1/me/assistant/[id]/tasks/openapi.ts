import { z } from "zod";
import { taskControl, taskSchema } from "@/features/assistant/schemas";
import { paginatedSchema, paginationQuery } from "@/lib/api/pagination";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const base = "/api/v1/me/assistant/{id}/tasks";
const tags = ["Assistant"];
const security = [{ sessionCookie: [] }];
const link = z.object({ id: z.string() });
const one = link.extend({ taskId: z.string() });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const common = {
    401: error("Sign-in required"),
    403: error("Session required (API keys are refused), or the assistant is not available to you on this Link (AI_NOT_ELIGIBLE)"),
    404: error("Link or task not found for you"),
    429: error("Rate limit exceeded"),
};
registry.registerPath({
    method: "get",
    path: base,
    tags,
    security,
    summary: "List your background tasks, including tasks kept after deleting a conversation",
    request: { params: link, query: paginationQuery },
    responses: {
        ...common,
        400: error("Invalid pagination"),
        200: { description: "Tasks and progress", ...json(paginatedSchema(taskSchema)) },
    },
});
registry.registerPath({
    method: "get",
    path: base + "/{taskId}",
    tags,
    security,
    summary: "Inspect your task, its completed steps and conflicts",
    request: { params: one },
    responses: { ...common, 200: { description: "Task details", ...json(taskSchema) } },
});
registry.registerPath({
    method: "post",
    path: base + "/{taskId}",
    tags,
    security,
    summary: "Pause, resume (including another bounded batch), correct for review, cancel or separately undo untouched Drafts",
    request: { params: one, body: json(taskControl) },
    responses: {
        ...common,
        400: error("Invalid control or correction"),
        409: error("Control unavailable in the current state"),
        200: { description: "Updated task", ...json(taskSchema) },
    },
});

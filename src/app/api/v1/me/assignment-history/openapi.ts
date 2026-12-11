import { z } from "zod";
import { assignmentHistorySchema } from "@/features/reports/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/me/assignment-history",
    tags: ["Reports"],
    summary: "My Assignment history",
    description:
        "The caller's own Assignments on Published Schedules across every Church where their Person has a Link (active or not; a deactivated Church included and marked `deactivated`; a removed Link's Assignments are gone), newest Service first, with their `counts` (Served, Confirmed upcoming, Pending without No response, Declined; Cancelled entries not counted). An Assignment taken by Swap or Handover is listed, the one given away is not. Only the caller's own Person: a Guardian never sees a minor's. Answered in full (no pagination, no filters). Each Service's date and hours are in its own time zone. The format follows the `Accept` header: JSON (`application/json`, also for a missing header or `*/*`) or CSV (`text/csv`, UTF-8 with a byte order mark, one row per entry, text in the caller's language, sent as an attachment named `assignment-history-<date>.csv`); nothing else, PDF and xlsx included. Shares the budget of 20 Report requests a minute per login; never recorded in any audit log.",
    security: authenticated,
    responses: {
        200: {
            description: "The Assignment history",
            content: {
                "application/json": { schema: assignmentHistorySchema },
                "text/csv": { schema: z.string().describe("One row per entry, headers translated") },
            },
        },
        401: error("Missing or invalid credentials"),
        406: error("REPORT_FORMAT_NOT_ACCEPTABLE: the `Accept` header asks for neither JSON nor CSV"),
        429: error("Rate limit exceeded: wait a minute"),
    },
});

import { z } from "zod";
import { frequencyQuery, frequencyReportSchema } from "@/features/reports/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/reports/frequency",
    tags: ["Reports"],
    summary: "Frequency per Ministry",
    description:
        "Per Ministry, with its Positions beneath, the Church's coverage over the period: `services` (Services with a Published Schedule of the Ministry, cancelled ones left out), `target` (Coverage targets as published), `filled` (Confirmed plus Pending Assignments), `vacant` and `overTarget` (each Service's shortfall and excess, never below zero, summed), and the confirmation and decline rates (Confirmed, resp. Declined, over Confirmed + Pending + Declined; `null` when nobody was assigned), with totals; computed live and answered in full (no pagination). A Position is grouped by id and named as in its latest publication of the period (`null`: the implicit Position, General). Removed people's Assignments count; a deleted Ministry's past Schedules still count, the Ministry marked `deleted`. Church administrators and the Instance administrator report on every Ministry; a Ministry leader on the Ministries they lead. The period is matched against each Service's local date in its time zone, both ends included, up to 366 days. The format follows the `Accept` header, in its quality order: JSON (`application/json`, also for a missing header or `*/*`), CSV (`text/csv`, UTF-8 with a byte order mark, one row per Ministry and per Position, rates as percentages, headers in the caller's language, sent as an attachment), xlsx (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, one sheet with the Church, Report, period and filters above the same table, its bold header row frozen, dates as dates and numbers as numbers, sent as an attachment) or PDF (`application/pdf`, the same table on landscape A4 pages in Outfit, its header row repeated on every page, under the Church, Report, period and filters, with page numbers, sent as an attachment). Every request counts against a budget of 20 Report requests a minute per login and is recorded in the Church's audit log (`report.generated`).",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), query: frequencyQuery },
    responses: {
        200: {
            description: "The Report",
            content: {
                "application/json": { schema: frequencyReportSchema },
                "text/csv": { schema: z.string().describe("One row per Ministry and per Position, headers translated") },
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
                    schema: { type: "string", format: "binary", description: "The same rows as one sheet" },
                },
                "application/pdf": { schema: { type: "string", format: "binary", description: "The same rows as a printable table" } },
            },
        },
        400: error("Invalid filters; REPORT_PERIOD_INVALID: `to` before `from`; REPORT_PERIOD_TOO_LONG: more than 366 days"),
        401: error("Missing or invalid credentials"),
        404: error(
            "CHURCH_NOT_FOUND: no such Church, or the caller may not read its Reports; MINISTRY_NOT_FOUND: a `ministryId` unknown or outside the caller's reach",
        ),
        406: error("REPORT_FORMAT_NOT_ACCEPTABLE: the `Accept` header asks for no format this Report is served in"),
        429: error("Rate limit exceeded: wait a minute"),
    },
});

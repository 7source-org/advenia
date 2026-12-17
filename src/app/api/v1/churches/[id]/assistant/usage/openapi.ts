import { z } from "zod";
import { churchUsageReportSchema, usageQuery } from "@/features/assistant/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/assistant/usage",
    tags: ["Churches"],
    summary: "One Church's assistant usage",
    description:
        "One Church's assistant usage, for its Church administrators (never Instance usage). Requests, tokens (input, output, cached, embedding), audio minutes and costs over the period (local dates in the Instance time zone, both ends included, up to 366 days), with daily and monthly totals and breakdowns by model, channel and feature. Costs are in the Instance reporting currency at the exchange rate locked when each call was recorded (a cost recorded in an earlier reporting currency counts as missing), or a local-model estimate (`estimated`). A missing charge is never zero: a total none of whose calls has a cost has `cost: null` (unavailable), and `incomplete` flags every total a missing cost belongs to, for good. The format follows the `Accept` header: JSON (default), CSV (`text/csv`, UTF-8 with a byte order mark), xlsx or PDF, each file in the caller's language with the same rows, sent as an attachment. Every request, JSON included, is recorded in the audit log (`church.assistant-usage-reported`, with its format and period). Every request counts against 20 usage reports a minute per login.",
    security: [{ sessionCookie: [] }],
    request: { params: z.object({ id: z.string() }), query: usageQuery },
    responses: {
        200: {
            description: "The usage report",
            content: {
                "application/json": { schema: churchUsageReportSchema },
                "text/csv": { schema: z.string().describe("One row per total and breakdown, headers translated") },
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
                    schema: { type: "string", format: "binary", description: "The same rows as one sheet" },
                },
                "application/pdf": { schema: { type: "string", format: "binary", description: "The same rows as a printable table" } },
            },
        },
        400: error("Invalid period; REPORT_PERIOD_INVALID: `to` before `from`; REPORT_PERIOD_TOO_LONG: more than 366 days"),
        401: error("Sign-in required"),
        403: error("Church administrator session required"),
        404: error("CHURCH_NOT_FOUND: no such Church in the reach of the caller"),
        406: error("REPORT_FORMAT_NOT_ACCEPTABLE: the `Accept` header asks for no format a usage report is served in"),
        429: error("Rate limit exceeded: wait a minute"),
    },
});

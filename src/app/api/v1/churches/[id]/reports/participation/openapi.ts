import { z } from "zod";
import { participationQuery, participationReportSchema } from "@/features/reports/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/reports/participation",
    tags: ["Reports"],
    summary: "Participation per Person",
    description:
        "Each person's Assignments on the Church's Published Schedules of the period, counted as Served (Confirmed, its Service ended), Confirmed (upcoming), Pending/No response and Declined, with totals; computed live and answered in full (no pagination). Only the current holder of an Assignment counts (after a Swap or Handover); cancelled Services count nowhere. Listed with zeros: everyone with an active Link serving in the Ministries reported on; anyone else only with Assignments in the period, marked `inactive`. Removed people fold into one row (`removed`), and so, for the Instance administrator, do people awaiting Consent (`awaitingConsent`). The period is matched against each Service's local date in its time zone, both ends included, up to 366 days. Church administrators and the Instance administrator report on every Ministry (deleted ones included); a Ministry leader on the Ministries they lead, counting only their Assignments. The format follows the `Accept` header, in its quality order: JSON (`application/json`, also for a missing header or `*/*`), CSV (`text/csv`, UTF-8 with a byte order mark, headers in the caller's language, sent as an attachment), xlsx (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, one sheet with the Church, Report, period and filters above the same table, its bold header row frozen, dates as dates and numbers as numbers, sent as an attachment) or PDF (`application/pdf`, the same table on landscape A4 pages in Outfit, its header row repeated on every page, under the Church, Report, period and filters, with page numbers, sent as an attachment). Every request counts against a budget of 20 Report requests a minute per login and is recorded in the Church's audit log (`report.generated`).",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), query: participationQuery },
    responses: {
        200: {
            description: "The Report",
            content: {
                "application/json": { schema: participationReportSchema },
                "text/csv": { schema: z.string().describe("One row per person, headers translated") },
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

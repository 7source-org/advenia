import { z } from "zod";
import { swapHistoryQuery, swapHistoryReportSchema } from "@/features/reports/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/reports/swaps",
    tags: ["Reports"],
    summary: "Swap history",
    description:
        "Every Swap or Handover request made in the period, whatever its outcome (`pending`, `accepted`, `refused`, `withdrawn`, `void` with its `voidReason`), newest first by default; computed live and answered in full (no pagination). The period is matched against the date each request was made (`requestedAt`) in the Church's time zone, both ends included, up to 366 days; each Assignment's Service date is part of the row. `outcome` and `kind` (repeatable) narrow the rows; none means all. Each party is `person` (with `guest` and `inactive` marks), or `removed`, or, for the Instance administrator while the Church requires Consent, `awaitingConsent` without a name. `reason` is included only for Church administrators and leaders of the Ministry, never for the Instance administrator. `includeGuests=false` leaves out every request a Guest is party to. A deleted Ministry's requests are kept, the Ministry marked `deleted`. Church administrators and the Instance administrator see every Ministry; a Ministry leader the Ministries they lead. The format follows the `Accept` header, in its quality order: JSON (`application/json`, also for a missing header or `*/*`), CSV (`text/csv`, UTF-8 with a byte order mark, one row per request, instants in the Church's time zone, headers in the caller's language, sent as an attachment), xlsx (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, one sheet with the Church, Report, period and filters above the same table, its bold header row frozen, dates as dates and numbers as numbers, sent as an attachment) or PDF (`application/pdf`, the same table on landscape A4 pages in Outfit, its header row repeated on every page, under the Church, Report, period and filters, with page numbers, sent as an attachment). Every request counts against a budget of 20 Report requests a minute per login and is recorded in the Church's audit log (`report.generated`, with the outcome and kind filters).",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), query: swapHistoryQuery },
    responses: {
        200: {
            description: "The Report",
            content: {
                "application/json": { schema: swapHistoryReportSchema },
                "text/csv": { schema: z.string().describe("One row per request, headers translated") },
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

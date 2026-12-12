import { z } from "zod";
import { schedulesQuery, schedulesReportSchema } from "@/features/reports/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/reports/schedules",
    tags: ["Reports"],
    summary: "Schedules per period",
    description:
        "Every Service of the period with a Published Schedule, in local date and start time order at its current date and hours: under it its Ministries, their Positions with the name and Coverage target they were published with (`null`: the implicit Position, General), the places `filled` (Confirmed plus Pending), `vacant` and `overTarget`, and who holds each place now, then who declined, with their status (`confirmed`, `pending`, `noResponse` once the Service ended, `declined`); computed live and answered in full (no pagination). A cancelled Service is listed with `cancelled: true` and no Ministries. A removed person has `removed: true` and no `person`; for the Instance administrator, someone awaiting Consent has `awaitingConsent: true` and no `person`. Church administrators and the Instance administrator report on every Ministry, a deleted one marked `deleted`; a Ministry leader on the Ministries they lead. The period is matched against each Service's local date in its time zone, both ends included, up to 366 days. The format follows the `Accept` header, in its quality order: JSON (`application/json`, also for a missing header or `*/*`), CSV (`text/csv`, UTF-8 with a byte order mark, one row per Assignment, and one for a Position nobody is assigned to or a cancelled Service, headers in the caller's language, sent as an attachment), xlsx (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, one sheet with the Church, Report, period and filters above the same rows, its bold header row frozen, dates as dates and numbers as numbers, sent as an attachment) or PDF (`application/pdf`, a notice board on portrait A4 pages in Outfit, grouped by Service, under the Church, Report, period and filters, with page numbers, sent as an attachment). Every request, the on-screen preview's included, counts against a budget of 20 Report requests a minute per login and is recorded in the Church's audit log (`report.generated`).",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), query: schedulesQuery },
    responses: {
        200: {
            description: "The Report",
            content: {
                "application/json": { schema: schedulesReportSchema },
                "text/csv": { schema: z.string().describe("One row per Assignment, headers translated") },
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
                    schema: { type: "string", format: "binary", description: "The same rows as one sheet" },
                },
                "application/pdf": { schema: { type: "string", format: "binary", description: "The notice board, grouped by Service" } },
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

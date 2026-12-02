import { z } from "zod";
import { listSchedulesQuery, saveCoverageSchema, scheduleMonthSchema, scheduleParams, scheduleSchema } from "@/features/schedules/schemas";
import { serviceChurchParams } from "@/features/services/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const path = "/api/v1/churches/{id}/schedules";
const detail = `${path}/{serviceId}/{ministryId}`;
const Schedule = scheduleSchema.meta({ id: "Schedule" });
const ScheduleMonth = scheduleMonthSchema.meta({ id: "ScheduleMonth" });
const SaveCoverage = saveCoverageSchema(((key: string) => key) as never).meta({ id: "SaveScheduleCoverage" });
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const common = {
    400: error("Invalid parameters, query or request body"),
    401: error("Missing or invalid credentials"),
    403: error("Missing permission or API key scope"),
    404: error("Church, Service or Ministry plan out of reach"),
    429: error("Rate limit exceeded"),
};
const versioned = {
    ...json("Schedule or unsaved plan", Schedule),
    headers: { ETag: { schema: { type: "string" as const } } },
};
const versionHeader = z.object({ "If-Match": z.string().optional() });

registry.registerPath({
    method: "get",
    path,
    tags: ["Schedules"],
    summary: "List the Church's monthly staffing plans",
    description:
        "Defaults to the current Church month. Services appear on their local start dates, and future weekly occurrences are materialised. Each Service lists the planned Ministries the caller can access. Draft status is visible only to managers.",
    security: authenticated,
    request: { params: serviceChurchParams, query: listSchedulesQuery },
    responses: { 200: json("Monthly Services and staffing plans", ScheduleMonth), ...common },
});

registry.registerPath({
    method: "get",
    path: detail,
    tags: ["Schedules"],
    summary: "Read a Ministry's Schedule for a dated Service",
    description: "Returns the effective plan with status absent when the caller has no visible Draft. Reading leaves the plan unsaved.",
    security: authenticated,
    request: { params: scheduleParams },
    responses: { 200: versioned, ...common },
});

registry.registerPath({
    method: "patch",
    path: detail,
    tags: ["Schedules"],
    summary: "Set or clear an explicit staffing target",
    description:
        "The first saved override creates a private Draft. Send null to inherit the Service target. Send the ETag in If-Match to protect a concurrent edit.",
    security: authenticated,
    request: { params: scheduleParams, headers: versionHeader, body: { content: { "application/json": { schema: SaveCoverage } } } },
    responses: {
        200: versioned,
        ...common,
        409: error("Service unavailable or Idempotency-Key in use"),
        412: error("Stale Schedule view"),
    },
});

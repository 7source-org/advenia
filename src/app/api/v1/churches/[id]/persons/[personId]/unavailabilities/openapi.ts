import { z } from "zod";
import { CreateUnavailability, UpdateUnavailability } from "@/app/api/v1/me/unavailabilities/openapi";
import { listUnavailabilitiesQuery, unavailabilitySchema } from "@/features/unavailability/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const response = (description: string) => ({
    ...json(description, unavailabilitySchema),
    headers: { ETag: { description: "Send back in If-Match to edit or delete safely", schema: { type: "string" as const } } },
});
const common = {
    401: error("Missing or invalid credentials"),
    403: error(
        "FORBIDDEN: not a Church administrator nor a leader of the person's Ministries (reading), or not one who records for them, or an API key without the write scope (writing); UNAVAILABILITY_PERSON_OWNED: the person's own, which only they change",
    ),
    404: error("CHURCH_NOT_FOUND, PERSON_NOT_FOUND or UNAVAILABILITY_NOT_FOUND"),
    429: error("Rate limit exceeded"),
};
const invalid = error(
    "Invalid input (VALIDATION_ERROR), or UNAVAILABILITY_START_DATE_REQUIRED, UNAVAILABILITY_WEEKDAY_REQUIRED, UNAVAILABILITY_END_BEFORE_START, UNAVAILABILITY_HOURS_INCOMPLETE, UNAVAILABILITY_HOURS_ORDER or UNAVAILABILITY_ENDED (its last day before today in your time zone)",
);
const inactive = { 409: error("PERSON_INACTIVE: the person's Link is inactive, so nothing is recorded or changed there") };
const stale = { 412: error("STALE_RESOURCE: it changed since the ETag sent in If-Match") };
const headers = z.object({ "If-Match": z.string().optional() });
const path = "/api/v1/churches/{id}/persons/{personId}/unavailabilities";
const params = z.object({ id: z.string(), personId: z.string() });
const item = { path: `${path}/{unavailabilityId}`, params: params.extend({ unavailabilityId: z.string() }) };
const tags = ["Unavailability"];
const who =
    "Read by the Church's administrators, the leaders of the person's Ministries and of Ministries whose Schedules assign them, and the Instance administrator (periods without reasons). Written by the Church's administrators and the leaders of the person's Ministries, only the Church's.";

registry.registerPath({
    method: "get",
    path,
    tags,
    summary: "List the times a person can't serve in the Church",
    description: `What holds for the person in this Church: the Church's (scope \`church\`, kept while the Link is inactive) and the person's own while their Link is active (scope \`own\`, read-only: \`editable\` false). ${who}`,
    security: authenticated,
    request: { params, query: listUnavailabilitiesQuery },
    responses: { 200: json("Unavailabilities; no-store", paginatedSchema(unavailabilitySchema)), 400: error("Invalid query"), ...common },
});

registry.registerPath({
    method: "post",
    path,
    tags,
    summary: "Record a time a person can't serve, for the Church",
    description: `It holds only in this Church, while the person's Link is active (a Person awaiting Consent included). Nothing is declined and nobody is told. ${who}`,
    security: authenticated,
    request: { params, body: { content: { "application/json": { schema: CreateUnavailability } } } },
    responses: { 201: response("Unavailability recorded"), 400: invalid, ...common, ...inactive },
});

registry.registerPath({
    method: "get",
    path: item.path,
    tags,
    summary: "Read a time a person can't serve",
    security: authenticated,
    request: { params: item.params },
    responses: { 200: response("Unavailability; no-store"), ...common },
});

registry.registerPath({
    method: "patch",
    path: item.path,
    tags,
    summary: "Change a time the Church recorded",
    description:
        "Only the fields sent change (`null` clears); the result is checked as a new one is. Nothing is declined and nobody is told.",
    security: authenticated,
    request: { params: item.params, headers, body: { content: { "application/json": { schema: UpdateUnavailability } } } },
    responses: { 200: response("Unavailability changed"), 400: invalid, ...common, ...inactive, ...stale },
});

registry.registerPath({
    method: "delete",
    path: item.path,
    tags,
    summary: "Delete a time the Church recorded",
    description: "Erases it: no history is kept. Nobody is told.",
    security: authenticated,
    request: { params: item.params, headers },
    responses: { 204: { description: "Deleted" }, 400: error("INVALID_IF_MATCH"), ...common, ...inactive, ...stale },
});

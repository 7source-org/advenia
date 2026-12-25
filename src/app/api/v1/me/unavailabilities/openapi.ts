import { z } from "zod";
import {
    createUnavailabilitySchema,
    listUnavailabilitiesQuery,
    savedUnavailabilitySchema,
    unavailabilitySchema,
    updateUnavailabilitySchema,
} from "@/features/unavailability/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const noTranslation = ((key: string) => key) as never;
/** The bodies' contracts, without translated messages (the docs show the shape only); shared with the Church's routes. */
export const CreateUnavailability = createUnavailabilitySchema(noTranslation).meta({ id: "CreateUnavailability" });
export const UpdateUnavailability = updateUnavailabilitySchema(noTranslation).meta({ id: "UpdateUnavailability" });
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const response = (description: string, schema: z.ZodType = unavailabilitySchema) => ({
    ...json(description, schema),
    headers: { ETag: { description: "Send back in If-Match to edit or delete safely", schema: { type: "string" as const } } },
});
const common = {
    401: error("Missing or invalid credentials"),
    403: error("API key without the write scope"),
    429: error("Rate limit exceeded"),
};
const invalid = error(
    "Invalid input (VALIDATION_ERROR), or UNAVAILABILITY_START_DATE_REQUIRED, UNAVAILABILITY_WEEKDAY_REQUIRED, UNAVAILABILITY_END_BEFORE_START, UNAVAILABILITY_HOURS_INCOMPLETE, UNAVAILABILITY_HOURS_ORDER or UNAVAILABILITY_ENDED (its last day before today in your time zone)",
);
const notFound = { 404: error("UNAVAILABILITY_NOT_FOUND: not one of yours") };
const headers = z.object({ "If-Match": z.string().optional() });
const path = "/api/v1/me/unavailabilities";
const item = { path: `${path}/{id}`, params: z.object({ id: z.string() }) };
const tags = ["Unavailability"];

registry.registerPath({
    method: "get",
    path,
    tags,
    summary: "List the times you can't serve",
    description:
        "Every Unavailability that applies to you, first day first: your own (scope `own`, holding in every Church where your Link is active) and those a Church recorded for you while your Link there is active (scope `church`, with the Church). You edit both. Past ones are erased daily. Session or API key.",
    security: authenticated,
    request: { query: listUnavailabilitiesQuery },
    responses: {
        200: json("Your Unavailabilities; no-store", paginatedSchema(unavailabilitySchema)),
        400: error("Invalid query"),
        ...common,
    },
});

registry.registerPath({
    method: "post",
    path,
    tags,
    summary: "Declare a time you can't serve",
    description:
        "A range of dates (`dates`: a start date, an optional end date, absent for one day) or a weekday that repeats (`weekly`: from today, with an optional end date); all day, or within a start and end hour (local `HH:mm`, same day) read in each Church's time zone; an optional reason (at most 200 characters) that the leaders and administrators of your Churches see. It holds in every Church where your Link is active. The response lists in `affectedAssignments` your published Pending or Confirmed Assignments it covers, in Services not ended, in each of those Churches: offer to decline them, together with `POST /api/v1/me/assignments/decline` or one by one with `respond` (sending each one's `publishedAt`). Those you keep are reported to their Ministry's leaders (or the Church administrators when it has none) after a 10-minute quiet window, without the reason.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: CreateUnavailability } } } },
    responses: {
        201: response("Unavailability declared, with the Assignments it covers", savedUnavailabilitySchema),
        400: invalid,
        ...common,
    },
});

registry.registerPath({
    method: "get",
    path: item.path,
    tags,
    summary: "Read one of the times you can't serve",
    security: authenticated,
    request: { params: item.params },
    responses: { 200: response("Unavailability; no-store"), ...common, ...notFound },
});

registry.registerPath({
    method: "patch",
    path: item.path,
    tags,
    summary: "Change one of the times you can't serve",
    description:
        "Only the fields sent change (`null` clears); the result is checked as a new one is. A weekly one keeps the day it was first recorded. For your own, `affectedAssignments` lists only the Assignments the new period newly covers (kept ones are reported to their leaders, as on create). You change a Church's for you too: then `affectedAssignments` is empty and nobody is told.",
    security: authenticated,
    request: { params: item.params, headers, body: { content: { "application/json": { schema: UpdateUnavailability } } } },
    responses: {
        200: response("Unavailability changed, with the Assignments it newly covers", savedUnavailabilitySchema),
        400: invalid,
        ...common,
        ...notFound,
        412: error("STALE_RESOURCE: it changed since the ETag sent in If-Match"),
    },
});

registry.registerPath({
    method: "delete",
    path: item.path,
    tags,
    summary: "Delete one of the times you can't serve",
    description: "Erases it: no history is kept. Nothing is declined and nobody is told.",
    security: authenticated,
    request: { params: item.params, headers },
    responses: {
        204: { description: "Deleted" },
        400: error("INVALID_IF_MATCH"),
        ...common,
        ...notFound,
        412: error("STALE_RESOURCE: it changed since the ETag sent in If-Match"),
    },
});

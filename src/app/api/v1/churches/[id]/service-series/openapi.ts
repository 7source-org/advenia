import { z } from "zod";
import {
    createServiceSeriesSchema,
    serviceChurchParams,
    serviceSeriesApiListSchema,
    serviceSeriesParams,
    serviceSeriesSchema,
    updateServiceSeriesSchema,
} from "@/features/services/schemas";
import { paginationQuery } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const ServiceSeries = serviceSeriesSchema.meta({ id: "ServiceSeries" });
const ServiceSeriesList = serviceSeriesApiListSchema.extend({ data: z.array(ServiceSeries) }).meta({ id: "ServiceSeriesList" });
const noTranslation = ((key: string) => key) as never;
const CreateServiceSeries = createServiceSeriesSchema(noTranslation).meta({ id: "CreateServiceSeries" });
const UpdateServiceSeries = updateServiceSeriesSchema(noTranslation).meta({ id: "UpdateServiceSeries" });
const path = "/api/v1/churches/{id}/service-series";
const seriesPath = `${path}/{seriesId}`;
const params = serviceChurchParams;
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const withVersion = { ETag: { description: "Send back in If-Match to update the series safely", schema: { type: "string" as const } } };
const versionHeader = z.object({ "If-Match": z.string().optional() });
const common = {
    400: json("Invalid Church id, pagination or series input", ErrorResponseSchema),
    401: json("Missing or invalid credentials", ErrorResponseSchema),
    403: json("Missing Church permission or API key scope", ErrorResponseSchema),
    404: json("The Church is out of the caller's reach", ErrorResponseSchema),
    429: json("Rate limit exceeded", ErrorResponseSchema),
};

registry.registerPath({
    method: "get",
    path,
    tags: ["Services"],
    summary: "List weekly Service series",
    description:
        "Includes today's date in the Church's zone and optional suggestions with stable keys, English names and ISO weekdays. Suggestions are only activated when a Church administrator creates a series with confirmed local hours.",
    security: authenticated,
    request: { params, query: paginationQuery },
    responses: { 200: json("Weekly Service series", ServiceSeriesList), ...common },
});

registry.registerPath({
    method: "post",
    path,
    tags: ["Services"],
    summary: "Create a weekly Service series",
    description:
        "Weekdays use ISO numbering (Monday = 1). The effective start date defaults to today in the Church's zone. Occurrences are generated when their month is opened. Send an Idempotency-Key to retry safely.",
    security: authenticated,
    request: { params, body: { content: { "application/json": { schema: CreateServiceSeries } } } },
    responses: {
        201: { ...json("Service series created", ServiceSeries), headers: withVersion },
        ...common,
        409: json("The Idempotency-Key is already in use", ErrorResponseSchema),
    },
});

const seriesErrors = {
    ...common,
    404: json("The Church or Service series could not be found within the caller's scope", ErrorResponseSchema),
};

registry.registerPath({
    method: "get",
    path: seriesPath,
    tags: ["Services"],
    summary: "Read a weekly Service series",
    security: authenticated,
    request: { params: serviceSeriesParams },
    responses: {
        200: { ...json("Weekly Service series", ServiceSeries), headers: withVersion },
        ...seriesErrors,
    },
});

registry.registerPath({
    method: "patch",
    path: seriesPath,
    tags: ["Services"],
    summary: "Edit a weekly Service series from an effective date",
    description:
        "Applies changed fields from the chosen effective date onward to future unmaterialised occurrences and eligible future Services while keeping individually set exceptions, started Services, cancelled states and deletion suppression.",
    security: authenticated,
    request: {
        params: serviceSeriesParams,
        headers: versionHeader,
        body: { content: { "application/json": { schema: UpdateServiceSeries } } },
    },
    responses: {
        200: { ...json("Updated weekly Service series", ServiceSeries), headers: withVersion },
        ...seriesErrors,
        409: json("The Idempotency-Key is already in use", ErrorResponseSchema),
        412: json("The Service series changed since the ETag sent in If-Match", ErrorResponseSchema),
    },
});

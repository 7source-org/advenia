import { z } from "zod";
import { createServiceSchema, listServicesQuery, serviceMonthSchema, serviceSchema } from "@/features/services/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

export const Service = serviceSchema.meta({ id: "Service" });
const CreateService = createServiceSchema(((key: string) => key) as never).meta({ id: "CreateService" });
const ServiceMonth = serviceMonthSchema.extend({ data: z.array(Service) }).meta({ id: "ServiceMonth" });

const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const common = {
    401: error("Missing or invalid credentials"),
    403: error("Missing Church permission or API key scope"),
    404: error("The Church is out of the caller's reach"),
    429: error("Rate limit exceeded"),
};

const path = "/api/v1/churches/{id}/services";
const params = z.object({ id: z.string().meta({ description: "The Church's id" }) });

registry.registerPath({
    method: "get",
    path,
    tags: ["Services"],
    summary: "Read a month of the Church's Services",
    description:
        "Defaults to the current month in the Church's zone. Day counts cover the full month; the paginated list is ordered by local start date and hour.",
    security: authenticated,
    request: { params, query: listServicesQuery },
    responses: { 200: json("Calendar and Service list", ServiceMonth), 400: error("Invalid query"), ...common },
});

registry.registerPath({
    method: "post",
    path,
    tags: ["Services"],
    summary: "Create a one-off Service",
    description:
        "Church administrators provide a local date and hours in the Church's IANA zone. Set endsNextDay for an overnight Service. Send an Idempotency-Key to retry safely.",
    security: authenticated,
    request: { params, body: { content: { "application/json": { schema: CreateService } } } },
    responses: {
        201: { ...json("Service created", Service), headers: { ETag: { schema: { type: "string" } } } },
        400: error("Invalid local date or hours, an unresolved local hour, or the Service does not end after it starts"),
        ...common,
        409: error("The Idempotency-Key is already in use"),
    },
});

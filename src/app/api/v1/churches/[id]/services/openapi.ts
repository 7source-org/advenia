import { z } from "zod";
import {
    createServiceSchema,
    listServicesQuery,
    resolveServiceTimeSchema,
    serviceChurchParams,
    serviceMonthSchema,
    serviceParams,
    serviceSchema,
    updateServiceSchema,
} from "@/features/services/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

export const Service = serviceSchema.meta({ id: "Service" });
const noTranslation = ((key: string) => key) as never;
const CreateService = createServiceSchema(noTranslation).meta({ id: "CreateService" });
const UpdateService = updateServiceSchema(noTranslation).meta({ id: "UpdateService" });
const ResolveServiceTime = resolveServiceTimeSchema(noTranslation).meta({ id: "ResolveServiceTime" });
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
const params = serviceChurchParams;

registry.registerPath({
    method: "get",
    path,
    tags: ["Services"],
    summary: "Read a month of the Church's Services",
    description:
        "Defaults to the current month in the Church's zone and creates future eligible weekly occurrences once per series and original ISO week. Daily counts cover the full month and include pending start and end times. The paginated agenda is ordered by local start date and hour.",
    security: authenticated,
    request: { params, query: listServicesQuery },
    responses: { 200: json("Calendar and Service list", ServiceMonth), 400: error("Invalid Church id or query"), ...common },
});

registry.registerPath({
    method: "post",
    path,
    tags: ["Services"],
    summary: "Create a one-off Service",
    description:
        "Church administrators provide a local date and hours in the Church's IANA zone, plus optional planned Ministries, selectable Positions and explicit coverage overrides (zero Ministries allowed). Set endsNextDay for an overnight Service. A skipped or repeated hour is saved as time pending. Send an Idempotency-Key to retry safely.",
    security: authenticated,
    request: { params, body: { content: { "application/json": { schema: CreateService } } } },
    responses: {
        201: { ...json("Service created", Service), headers: { ETag: { schema: { type: "string" } } } },
        400: error("Invalid Church id, local date or hours, or the Service cannot end after it starts"),
        ...common,
        409: error("The Idempotency-Key is already in use"),
    },
});

const servicePath = `${path}/{serviceId}`;
const serviceErrors = { ...common, 404: error("The Church or Service could not be found within the caller's scope") };
const withVersion = { ETag: { description: "Send back in If-Match to update the Service safely", schema: { type: "string" as const } } };

registry.registerPath({
    method: "get",
    path: servicePath,
    tags: ["Services"],
    summary: "Read a dated Service",
    description:
        "A pending Service has a null instant for each affected endpoint. pendingTimes explains the issue and provides offsets for repeated hours. planStatus is needsReview when any planned Position was archived or superseded and must be replaced or removed before publishing that Ministry's Schedule.",
    security: authenticated,
    request: { params: serviceParams },
    responses: { 200: { ...json("Service", Service), headers: withVersion }, 400: error("Invalid Church or Service id"), ...serviceErrors },
});

registry.registerPath({
    method: "patch",
    path: `${servicePath}/time`,
    tags: ["Services"],
    summary: "Resolve a pending Service time",
    description:
        "A Church administrator selects one of the offered offsets for a repeated hour or supplies a valid replacement time for a skipped hour or an end time that no longer falls after the start. Provide start, end or both. The saved instants must leave a valid interval. For series occurrences, the chosen endpoints become exceptions for that date. Choosing an offset preserves published responses. Replacing an announced local hour refreshes the affected published Schedules.",
    security: authenticated,
    request: {
        params: serviceParams,
        headers: z.object({ "If-Match": z.string().optional() }),
        body: { content: { "application/json": { schema: ResolveServiceTime } } },
    },
    responses: {
        200: { ...json("Service with the selected endpoints resolved", Service), headers: withVersion },
        400: error("Invalid id, If-Match, time choice or Service interval"),
        ...serviceErrors,
        409: error("The Service started, an endpoint is already resolved, or the Idempotency-Key is already in use"),
        412: error("The Service changed since the ETag sent in If-Match"),
    },
});

const versionHeader = z.object({ "If-Match": z.string().optional() });
const lifecycleErrors = {
    ...serviceErrors,
    409: error("The Service has already started, or the Idempotency-Key is already in use"),
    412: error("The Service changed since the ETag sent in If-Match"),
};

registry.registerPath({
    method: "patch",
    path: servicePath,
    tags: ["Services"],
    summary: "Edit a future Service",
    description:
        "Editing an occurrence records the changed fields (including ministries) as exceptions. Moving the date keeps the occurrence's original week in its series. Each included Ministry in the plan supplies starting targets for its future Schedule; removing a Ministry updates the plan (when a Draft exists, the request returns a conflict with details.draftIds. Confirm the removal by sending those ids in discardDraftIds with the requested changes). Changing the announced local date or hours of a published Service keeps its Assignments and asks the retained people to respond again with the current Church deadline.",
    security: authenticated,
    request: { params: serviceParams, headers: versionHeader, body: { content: { "application/json": { schema: UpdateService } } } },
    responses: {
        200: { ...json("Updated Service", Service), headers: withVersion },
        400: error("Invalid id, Service plan or If-Match"),
        ...lifecycleErrors,
        409: error("The request requires Draft discard confirmation, the Service has started, or the Idempotency-Key is in use"),
    },
});

registry.registerPath({
    method: "delete",
    path: servicePath,
    tags: ["Services"],
    summary: "Delete a future Service",
    description:
        "Deleting a future Service discards its Drafts and Assignments. A deleted series occurrence remains suppressed when the month is opened.",
    security: authenticated,
    request: { params: serviceParams, headers: versionHeader },
    responses: { 204: { description: "Service deleted" }, 400: error("Invalid id or If-Match"), ...lifecycleErrors },
});

for (const action of ["cancel", "reopen"] as const) {
    registry.registerPath({
        method: "post",
        path: `${servicePath}/${action}`,
        tags: ["Services"],
        summary: action === "cancel" ? "Cancel a future Service" : "Reopen a cancelled future Service",
        description:
            action === "cancel"
                ? "Marks the future Service as cancelled, keeps its published Schedules visible as cancelled and suspends Assignment responses."
                : "Reopens the cancelled future Service and recovers any published Schedules as Drafts so managers can review and republish them.",
        security: authenticated,
        request: { params: serviceParams, headers: versionHeader },
        responses: {
            200: { ...json("Service with updated status", Service), headers: withVersion },
            400: error("Invalid id or If-Match"),
            ...lifecycleErrors,
        },
    });
}

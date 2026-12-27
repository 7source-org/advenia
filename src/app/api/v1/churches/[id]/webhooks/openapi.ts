import { z } from "zod";
import {
    createdWebhookEndpointSchema,
    listWebhookDeliveriesQuery,
    listWebhookEndpointsQuery,
    updateWebhookEndpointSchema,
    webhookDeliverySchema,
    webhookEndpointInputSchema,
    webhookEndpointSchema,
} from "@/features/webhooks/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";
import { WEBHOOK_EVENTS } from "@/lib/webhooks/events";

const WebhookEndpoint = webhookEndpointSchema.meta({ id: "WebhookEndpoint" });
const CreatedWebhookEndpoint = createdWebhookEndpointSchema.meta({ id: "CreatedWebhookEndpoint" });
const WebhookDelivery = webhookDeliverySchema.meta({ id: "WebhookDelivery" });
// Documentation only: the English translator isn't needed to describe the shape
const noTranslation = ((key: string) => key) as never;
const WebhookEndpointInput = webhookEndpointInputSchema(noTranslation).meta({ id: "WebhookEndpointInput" });
const UpdateWebhookEndpoint = updateWebhookEndpointSchema(noTranslation).meta({ id: "UpdateWebhookEndpoint" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const withEtag = {
    ETag: { description: "Version of the endpoint — send it back in If-Match to update safely", schema: { type: "string" as const } },
};
const churchParam = z.object({ id: z.string().meta({ description: "The Church's id" }) });
const webhookParams = churchParam.extend({ webhookId: z.string() });
const common = {
    401: error("Missing or invalid credentials"),
    403: error("Not one of the Church's administrators (`church:administer`), or an API key without the required scope"),
    429: error("Rate limit exceeded"),
};
const notFound = (what: string) => error(`CHURCH_NOT_FOUND: the Church is out of the caller's reach; ${what}`);

const eventList = Object.entries(WEBHOOK_EVENTS)
    .map(([type, description]) => `- \`${type}\`: ${description}`)
    .join("\n");

const DELIVERY_DOCS = `A Church's endpoints receive that Church's events, and only its: they are kept by its Church administrators,
and a deleted Church or endpoint receives nothing more. A deactivated Church delivers its \`church.deactivated\` event, then nothing (not even what
was still queued) until it is reactivated.

Deliveries are \`POST\` requests with a JSON body \`{ type, timestamp, churchId, data }\` signed with the
[Standard Webhooks](https://www.standardwebhooks.com) scheme (headers \`webhook-id\`, \`webhook-timestamp\`,
\`webhook-signature\`) — verify them with any Standard Webhooks library and the endpoint secret. \`churchId\` is the
Church the event belongs to. Answer 2xx within 10 seconds; anything else is retried with exponential backoff for about
an hour. Deduplicate with \`webhook-id\`.

**Personal data**: \`person.removed\` means "erase what you hold about this person": the Person was removed from the
Church (by its administrators, by leaving, by retention or with their login), and the deliveries that named them are
deleted from this history. The Church, as the controller of its people's data, answers for the systems it connects;
Advenia tells them to erase but can't guarantee they do.

Events:
${eventList}`;

const base = "/api/v1/churches/{id}/webhooks";

registry.registerPath({
    method: "get",
    path: base,
    tags: ["Webhooks"],
    summary: "List the Church's webhook endpoints",
    description: DELIVERY_DOCS,
    security: authenticated,
    request: { params: churchParam, query: listWebhookEndpointsQuery },
    responses: {
        200: json("Endpoints", paginatedSchema(WebhookEndpoint)),
        400: error("Invalid query"),
        ...common,
        404: notFound("no endpoint is listed"),
    },
});

registry.registerPath({
    method: "post",
    path: base,
    tags: ["Webhooks"],
    summary: "Register a webhook endpoint for the Church",
    description: "The response has the signing `secret` — the only time it is returned.",
    security: authenticated,
    request: { params: churchParam, body: { content: { "application/json": { schema: WebhookEndpointInput } } } },
    responses: {
        201: { ...json("Endpoint created", CreatedWebhookEndpoint), headers: withEtag },
        400: error("Invalid data, or a URL that isn't HTTPS/public (WEBHOOK_URL_NOT_ALLOWED)"),
        ...common,
        404: notFound("nothing was created"),
    },
});

registry.registerPath({
    method: "get",
    path: `${base}/{webhookId}`,
    tags: ["Webhooks"],
    summary: "Get a webhook endpoint of the Church",
    security: authenticated,
    request: { params: webhookParams },
    responses: {
        200: { ...json("Endpoint", WebhookEndpoint), headers: withEtag },
        ...common,
        404: notFound("or WEBHOOK_NOT_FOUND: no such endpoint in this Church"),
    },
});

registry.registerPath({
    method: "patch",
    path: `${base}/{webhookId}`,
    tags: ["Webhooks"],
    summary: "Change a webhook endpoint (URL, events, pause/resume)",
    description: "Only the fields sent change. Send `If-Match` with the ETag of the GET to fail with 412 if someone changed it since.",
    security: authenticated,
    request: {
        params: webhookParams,
        headers: z.object({ "If-Match": z.string().optional() }),
        body: { content: { "application/json": { schema: UpdateWebhookEndpoint } } },
    },
    responses: {
        200: { ...json("Updated endpoint", WebhookEndpoint), headers: withEtag },
        400: error("Invalid data, or a URL that isn't HTTPS/public (WEBHOOK_URL_NOT_ALLOWED)"),
        ...common,
        404: notFound("or WEBHOOK_NOT_FOUND: no such endpoint in this Church"),
        412: error("STALE_RESOURCE: the endpoint changed since the If-Match version"),
    },
});

registry.registerPath({
    method: "delete",
    path: `${base}/{webhookId}`,
    tags: ["Webhooks"],
    summary: "Delete a webhook endpoint (it receives nothing more; its deliveries are kept)",
    security: authenticated,
    request: { params: webhookParams },
    responses: { 204: { description: "Deleted" }, ...common, 404: notFound("or WEBHOOK_NOT_FOUND: no such endpoint in this Church") },
});

registry.registerPath({
    method: "post",
    path: `${base}/{webhookId}/test`,
    tags: ["Webhooks"],
    summary: "Send a `webhook.test` event to the endpoint",
    description: "Sent even when the endpoint is paused. At most 10 test events per minute per caller.",
    security: authenticated,
    request: { params: webhookParams },
    responses: {
        202: { description: "Queued — see the deliveries" },
        ...common,
        404: notFound("or WEBHOOK_NOT_FOUND: no such endpoint in this Church"),
    },
});

registry.registerPath({
    method: "get",
    path: `${base}/{webhookId}/deliveries`,
    tags: ["Webhooks"],
    summary: "Delivery history of an endpoint (newest first)",
    security: authenticated,
    request: { params: webhookParams, query: listWebhookDeliveriesQuery },
    responses: {
        200: json("Deliveries", paginatedSchema(WebhookDelivery)),
        400: error("Invalid query"),
        ...common,
        404: notFound("or WEBHOOK_NOT_FOUND: no such endpoint in this Church"),
    },
});

registry.registerPath({
    method: "post",
    path: `${base}/{webhookId}/deliveries/{deliveryId}/redeliver`,
    tags: ["Webhooks"],
    summary: "Send a delivery again",
    security: authenticated,
    request: { params: webhookParams.extend({ deliveryId: z.string() }) },
    responses: {
        202: { description: "Queued" },
        ...common,
        404: notFound("or WEBHOOK_DELIVERY_NOT_FOUND: no such delivery for this endpoint"),
    },
});

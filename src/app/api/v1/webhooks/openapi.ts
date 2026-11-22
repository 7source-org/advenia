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
const idParam = z.object({ id: z.string() });
const common = {
    401: error("Missing or invalid credentials"),
    403: error("Missing permission (webhooks:manage) or API key without the required scope"),
};

const eventList = Object.entries(WEBHOOK_EVENTS)
    .map(([type, description]) => `- \`${type}\`: ${description}`)
    .join("\n");

const DELIVERY_DOCS = `Deliveries are \`POST\` requests with a JSON body \`{ type, timestamp, data }\` signed with the
[Standard Webhooks](https://www.standardwebhooks.com) scheme (headers \`webhook-id\`, \`webhook-timestamp\`,
\`webhook-signature\`) — verify them with any Standard Webhooks library and the endpoint secret. Answer 2xx within
10 seconds; anything else is retried with exponential backoff for about an hour. Deduplicate with \`webhook-id\`.

Events:
${eventList}`;

registry.registerPath({
    method: "get",
    path: "/api/v1/webhooks",
    tags: ["Webhooks"],
    summary: "List webhook endpoints",
    description: DELIVERY_DOCS,
    security: authenticated,
    request: { query: listWebhookEndpointsQuery },
    responses: { 200: json("Endpoints", paginatedSchema(WebhookEndpoint)), ...common },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/webhooks",
    tags: ["Webhooks"],
    summary: "Register a webhook endpoint",
    description: "The response has the signing `secret` — the only time it is returned.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: WebhookEndpointInput } } } },
    responses: {
        201: json("Endpoint created", CreatedWebhookEndpoint),
        400: error("Invalid data, or a URL that isn't HTTPS/public (WEBHOOK_URL_NOT_ALLOWED)"),
        ...common,
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/webhooks/{id}",
    tags: ["Webhooks"],
    summary: "Get a webhook endpoint",
    security: authenticated,
    request: { params: idParam },
    responses: { 200: json("Endpoint", WebhookEndpoint), ...common, 404: error("Endpoint not found") },
});

registry.registerPath({
    method: "patch",
    path: "/api/v1/webhooks/{id}",
    tags: ["Webhooks"],
    summary: "Change a webhook endpoint (URL, events, pause/resume)",
    security: authenticated,
    request: { params: idParam, body: { content: { "application/json": { schema: UpdateWebhookEndpoint } } } },
    responses: {
        200: json("Updated endpoint", WebhookEndpoint),
        400: error("Invalid data"),
        ...common,
        404: error("Endpoint not found"),
    },
});

registry.registerPath({
    method: "delete",
    path: "/api/v1/webhooks/{id}",
    tags: ["Webhooks"],
    summary: "Delete a webhook endpoint (and its delivery history)",
    security: authenticated,
    request: { params: idParam },
    responses: { 204: { description: "Deleted" }, ...common, 404: error("Endpoint not found") },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/webhooks/{id}/test",
    tags: ["Webhooks"],
    summary: "Send a `webhook.test` event to the endpoint",
    security: authenticated,
    request: { params: idParam },
    responses: { 202: { description: "Queued — see the deliveries" }, ...common, 404: error("Endpoint not found") },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/webhooks/{id}/deliveries",
    tags: ["Webhooks"],
    summary: "Delivery history of an endpoint (newest first)",
    security: authenticated,
    request: { params: idParam, query: listWebhookDeliveriesQuery },
    responses: { 200: json("Deliveries", paginatedSchema(WebhookDelivery)), ...common, 404: error("Endpoint not found") },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/webhooks/{id}/deliveries/{deliveryId}/redeliver",
    tags: ["Webhooks"],
    summary: "Send a delivery again",
    security: authenticated,
    request: { params: idParam.extend({ deliveryId: z.string() }) },
    responses: { 202: { description: "Queued" }, ...common, 404: error("Delivery not found") },
});

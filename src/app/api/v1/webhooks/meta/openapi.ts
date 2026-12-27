import { z } from "zod";
import { metaWebhookSchema } from "@/lib/integrations/meta/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

registry.registerComponent("securitySchemes", "metaSignature", {
    type: "apiKey",
    in: "header",
    name: "x-hub-signature-256",
    description: "sha256= followed by the HMAC-SHA256 of the raw body with the Meta app secret.",
});

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/webhooks/meta",
    tags: ["Instance"],
    summary: "Answer Meta's webhook subscription handshake",
    request: {
        query: z.object({ "hub.mode": z.literal("subscribe"), "hub.verify_token": z.string(), "hub.challenge": z.string() }),
    },
    responses: {
        200: { description: "The challenge, echoed", content: { "text/plain": { schema: z.string() } } },
        403: error("The verify token does not match"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/webhooks/meta",
    idempotency: false,
    tags: ["Instance"],
    summary: "Receive private assistant messages, delivery statuses and Meta template events",
    description: "Events of other business accounts, unknown templates or other fields are acknowledged and ignored.",
    security: [{ metaSignature: [] }],
    request: { body: { required: true, content: { "application/json": { schema: metaWebhookSchema } } } },
    responses: {
        200: { description: "Event acknowledged, including duplicates and stale events" },
        400: error("Invalid event"),
        401: error("Missing or invalid signature"),
        429: error("Rate limit exceeded"),
    },
});

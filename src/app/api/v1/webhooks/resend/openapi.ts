import { resendWebhookEnvelope } from "@/lib/integrations/resend/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

registry.registerComponent("securitySchemes", "resendWebhookSignature", {
    type: "apiKey",
    in: "header",
    name: "svix-signature",
    description: "Resend's signature covering the raw request body, svix-id and svix-timestamp.",
});

registry.registerPath({
    method: "post",
    path: "/api/v1/webhooks/resend",
    idempotency: false,
    tags: ["Notifications"],
    summary: "Reconcile a Resend e-mail delivery",
    security: [{ resendWebhookSignature: [] }],
    request: { body: { required: true, content: { "application/json": { schema: resendWebhookEnvelope } } } },
    responses: {
        200: { description: "Verified event acknowledged, including duplicate or unmatched events" },
        400: { description: "Invalid event", content: { "application/json": { schema: ErrorResponseSchema } } },
        401: { description: "Invalid or expired signature", content: { "application/json": { schema: ErrorResponseSchema } } },
        429: { description: "Rate limit exceeded", content: { "application/json": { schema: ErrorResponseSchema } } },
    },
});

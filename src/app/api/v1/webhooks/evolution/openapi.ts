import { ErrorResponseSchema, registry } from "@/lib/openapi";
import { evolutionDeliveryWebhookSchema } from "@/lib/integrations/evolution/schemas";

registry.registerComponent("securitySchemes", "evolutionWebhookToken", {
    type: "apiKey",
    in: "header",
    name: "x-advenia-evolution-token",
    description: "Church-scoped secret registered by Advenia for this EvolutionAPI instance.",
});

registry.registerPath({
    method: "post",
    path: "/api/v1/webhooks/evolution",
    tags: ["Notifications"],
    summary: "Receive private assistant messages and reconcile EvolutionAPI deliveries",
    security: [{ evolutionWebhookToken: [] }],
    request: { body: { required: true, content: { "application/json": { schema: evolutionDeliveryWebhookSchema } } } },
    responses: {
        204: { description: "Event acknowledged, including duplicates and unmatched events" },
        400: { description: "Invalid event", content: { "application/json": { schema: ErrorResponseSchema } } },
        401: { description: "Invalid provider credentials", content: { "application/json": { schema: ErrorResponseSchema } } },
        429: { description: "Rate limit exceeded", content: { "application/json": { schema: ErrorResponseSchema } } },
    },
});

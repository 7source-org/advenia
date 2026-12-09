import { z } from "zod";
import { authorizeWhatsAppSchema, whatsAppAuthorizationSchema } from "@/features/privacy/schemas";
import { authenticated, ErrorResponseSchema, registry } from "@/lib/openapi";

const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const path = "/api/v1/me/churches/{churchId}/whatsapp-authorization";
const request = { params: z.object({ churchId: z.string() }) };
const denied = {
    401: json("Sign-in required", ErrorResponseSchema),
    403: json("SESSION_REQUIRED for API keys; GUARDIAN_HOLDS_CONSENT for a minor", ErrorResponseSchema),
    404: json("No Link in this Church", ErrorResponseSchema),
    429: json("Rate limit exceeded", ErrorResponseSchema),
};

registry.registerPath({
    method: "get",
    path,
    tags: ["Privacy"],
    security: authenticated,
    summary: "Read your Meta WhatsApp authorization in a Church",
    description: "Session only. Whether your current number is authorized for this Church Link.",
    request,
    responses: { 200: json("The current authorization", whatsAppAuthorizationSchema), ...denied },
});

registry.registerPath({
    method: "put",
    path,
    tags: ["Privacy"],
    security: authenticated,
    summary: "Authorize or withdraw Meta WhatsApp for your Link and number",
    description:
        "Session only, separate from Consent. Covers this Church Link and your current number only; a minor's Guardian decides through their manage link.",
    request: { ...request, body: { content: { "application/json": { schema: authorizeWhatsAppSchema } } } },
    responses: {
        200: json("The current authorization", whatsAppAuthorizationSchema),
        400: json("Invalid input or WHATSAPP_DESTINATION_UNAVAILABLE", ErrorResponseSchema),
        ...denied,
        409: json("WHATSAPP_DESTINATIONS_MINOR_ONLY", ErrorResponseSchema),
    },
});

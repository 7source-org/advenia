import { z } from "zod";
import { authorizeWhatsAppSchema, whatsAppAuthorizationSchema } from "@/features/privacy/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const path = "/api/v1/consent/{token}/whatsapp-authorization";
const request = { params: z.object({ token: z.string() }) };
const denied = {
    403: json("SESSION_REQUIRED for API keys", ErrorResponseSchema),
    404: json("CONSENT_LINK_NOT_FOUND, also once the Link is removed or a newer request replaced this one", ErrorResponseSchema),
    409: json("CONSENT_LINK_EXPIRED", ErrorResponseSchema),
    429: json("Rate limit exceeded", ErrorResponseSchema),
};

registry.registerPath({
    method: "get",
    path,
    tags: ["Privacy"],
    security: [],
    summary: "Read the Meta WhatsApp authorization from a Consent request",
    description:
        "Private Consent request token, public access; never an API key. Usable before or apart from the answer: authorization is independent of Consent, whose hold still applies. Lists the numbers this Link may authorize (a minor's and their Guardian's for a minor) and whether each current number is authorized. `required` tells whether the Church sends WhatsApp through Meta Cloud API now.",
    request,
    responses: { 200: json("The current authorization", whatsAppAuthorizationSchema), ...denied },
});

registry.registerPath({
    method: "put",
    path,
    tags: ["Privacy"],
    security: [],
    summary: "Authorize or withdraw Meta WhatsApp from a Consent request",
    description:
        "Separate from Consent. Authorizes the destination's current number for this Church Link only, or withdraws it. Another Link or a later number needs its own authorization; queued messages check it again when sent. A minor's Guardian confirms each time (`guardianConfirmed: true`).",
    request: { ...request, body: { content: { "application/json": { schema: authorizeWhatsAppSchema } } } },
    responses: {
        200: json("The current authorization", whatsAppAuthorizationSchema),
        400: json("Invalid input, GUARDIAN_CONFIRMATION_REQUIRED or WHATSAPP_DESTINATION_UNAVAILABLE", ErrorResponseSchema),
        ...denied,
        409: json(
            "CONSENT_LINK_EXPIRED, or WHATSAPP_DESTINATIONS_MINOR_ONLY: the Guardian’s number on an adult’s Link",
            ErrorResponseSchema,
        ),
    },
});

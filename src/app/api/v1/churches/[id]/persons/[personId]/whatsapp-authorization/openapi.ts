import { z } from "zod";
import { personWhatsAppAuthorizationSchema, recordWhatsAppAuthorizationSchema } from "@/features/privacy/schemas";
import { authenticated, ErrorResponseSchema, registry } from "@/lib/openapi";

/** The body's contract, without translated messages (the docs show the shape only). */
const recordBody = recordWhatsAppAuthorizationSchema(((key: string) => key) as never);
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const path = "/api/v1/churches/{id}/persons/{personId}/whatsapp-authorization";
const request = { params: z.object({ id: z.string(), personId: z.string() }) };
const denied = {
    401: json("Sign-in required", ErrorResponseSchema),
    403: json("Church administrator session required (SESSION_REQUIRED for API keys)", ErrorResponseSchema),
    404: json("Person not found in this Church", ErrorResponseSchema),
    429: json("Rate limit exceeded", ErrorResponseSchema),
};

registry.registerPath({
    method: "get",
    path,
    tags: ["Privacy"],
    security: authenticated,
    summary: "Read a Person's Meta WhatsApp authorization",
    description: "Church administrator session. Whether each current number of the Person's Link is authorized, by whom and when.",
    request,
    responses: { 200: json("The current authorization", personWhatsAppAuthorizationSchema), ...denied },
});

registry.registerPath({
    method: "put",
    path,
    tags: ["Privacy"],
    security: authenticated,
    summary: "Record a WhatsApp authorization obtained earlier",
    description:
        "Church administrator session, only while Require consent is off: records the date and source of an authorization the Church already holds, for the destination's current number and this Link. With Require consent on, the Person or Guardian authorizes through Advenia.",
    request: { ...request, body: { content: { "application/json": { schema: recordBody } } } },
    responses: {
        200: json("The current authorization", personWhatsAppAuthorizationSchema),
        400: json("Invalid input or WHATSAPP_DESTINATION_UNAVAILABLE", ErrorResponseSchema),
        ...denied,
        409: json("WHATSAPP_AUTHORIZATION_CONSENT_REQUIRED or WHATSAPP_DESTINATIONS_MINOR_ONLY", ErrorResponseSchema),
    },
});

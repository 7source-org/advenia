import { z } from "zod";
import {
    chooseWhatsAppDestinationsSchema,
    churchDataBlockSchema,
    consentManagementSchema,
    privacyNoticeQuery,
    removePersonSchema,
    whatsAppDestinationsSchema,
} from "@/features/privacy/schemas";
/** The body's contract, without translated messages (the docs show the shape only). */
const confirmationBody = removePersonSchema(((key: string) => key) as never);
import { ErrorResponseSchema, registry } from "@/lib/openapi";
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
for (const action of ["", "data", "revoke", "remove"] as const) {
    const read = action === "" || action === "data";
    registry.registerPath({
        method: read ? "get" : "post",
        path: `/api/v1/consent-management/{token}${action ? `/${action}` : ""}`,
        tags: ["Privacy"],
        security: [],
        summary: {
            "": "Read consent proof and both Privacy notices",
            data: "Download the Church's data about the Person",
            revoke: "Revoke consent and deactivate the Link",
            remove: "Remove the Person's data from this Church",
        }[action],
        description:
            "Private manage token, public access; never an API key. Valid while consent stands, including administrative deactivation. Guardians have the same capabilities. Revocation and removal invalidate the token; the last active Church administrator is protected. Removal requires the Church name and erases the Link with reason left.",
        request: {
            params: z.object({ token: z.string() }),
            ...(action === "" && { query: privacyNoticeQuery }),
            ...(action === "remove" && {
                body: { content: { "application/json": { schema: confirmationBody } } },
            }),
        },
        responses: {
            ...(read
                ? { 200: json("Private data; no-store", action === "data" ? churchDataBlockSchema : consentManagementSchema) }
                : { 204: { description: "Completed; manage token invalidated" } }),
            400: json("Invalid input or CONFIRMATION_MISMATCH", ErrorResponseSchema),
            401: json("Invalid authentication", ErrorResponseSchema),
            403: json("SESSION_REQUIRED for API keys", ErrorResponseSchema),
            404: json("CONSENT_LINK_NOT_FOUND", ErrorResponseSchema),
            409: json("LAST_CHURCH_ADMINISTRATOR", ErrorResponseSchema),
            429: json("Rate limit exceeded", ErrorResponseSchema),
        },
    });
}

registry.registerPath({
    method: "put",
    path: "/api/v1/consent-management/{token}/whatsapp-destinations",
    tags: ["Privacy"],
    security: [],
    summary: "Choose where a minor's WhatsApp Notifications go",
    description:
        "Private manage token held by a minor's Guardian, public access; never an API key. Replaces the choice: the minor's number, the Guardian's, both or neither (the default). The Guardian confirms each time (`guardianConfirmed: true`); each number chosen must be registered. Equal numbers receive one copy. Queued messages follow the current choice and numbers when sent; a Guardian change clears the choice.",
    request: {
        params: z.object({ token: z.string() }),
        body: { content: { "application/json": { schema: chooseWhatsAppDestinationsSchema } } },
    },
    responses: {
        200: json("The current choice", whatsAppDestinationsSchema),
        400: json("Invalid input, GUARDIAN_CONFIRMATION_REQUIRED or WHATSAPP_DESTINATION_UNAVAILABLE", ErrorResponseSchema),
        401: json("Invalid authentication", ErrorResponseSchema),
        403: json("SESSION_REQUIRED for API keys", ErrorResponseSchema),
        404: json("CONSENT_LINK_NOT_FOUND", ErrorResponseSchema),
        409: json("WHATSAPP_DESTINATIONS_MINOR_ONLY: the Person is not a minor answered for by a Guardian", ErrorResponseSchema),
        429: json("Rate limit exceeded", ErrorResponseSchema),
    },
});

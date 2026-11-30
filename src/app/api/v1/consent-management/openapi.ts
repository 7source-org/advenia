import { z } from "zod";
import { churchDataBlockSchema, consentManagementSchema, privacyNoticeQuery, removePersonSchema } from "@/features/privacy/schemas";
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

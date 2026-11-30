import { z } from "zod";
import { consentSchema, consentPageSchema, consentAnswerSchema, consentGivenSchema, privacyNoticeQuery } from "@/features/privacy/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const errors = {
    400: json("Invalid input; EMAIL_REQUIRED", ErrorResponseSchema),
    401: json("Invalid authentication", ErrorResponseSchema),
    403: json("Forbidden; SESSION_REQUIRED for API keys on token routes", ErrorResponseSchema),
    404: json("CHURCH_NOT_FOUND, PERSON_NOT_FOUND or CONSENT_LINK_NOT_FOUND (unknown, replaced or used link)", ErrorResponseSchema),
    409: json(
        "CONSENT_LINK_EXPIRED, CONSENT_NOTICE_CHANGED, LAST_CHURCH_ADMINISTRATOR, PRIVACY_NOTICE_REQUIRED, PERSON_INACTIVE or CONSENT_ALREADY_GIVEN",
        ErrorResponseSchema,
    ),
    429: json("Rate limit exceeded", ErrorResponseSchema),
};
registry.registerPath({
    method: "post",
    path: "/api/v1/churches/{id}/persons/{personId}/consent-request",
    tags: ["Privacy"],
    summary: "Send or resend a Consent request",
    description:
        "Church administrators, including API keys. Requires a published notice, an active Person without given consent, and an e-mail. Resending invalidates all previous request links. 30 sends per sender per hour across UI and API.",
    security: authenticated,
    request: { params: z.object({ id: z.string(), personId: z.string() }) },
    responses: { 200: json("Consent request sent", consentSchema), ...errors },
});
registry.registerPath({
    method: "get",
    path: "/api/v1/consent/{token}",
    tags: ["Privacy"],
    summary: "Read a Consent request by its signed token",
    description: "Public; never an API key. Current notice in the requested language or the Church's language. Link expires after 30 days.",
    security: [],
    request: { params: z.object({ token: z.string() }), query: privacyNoticeQuery },
    responses: { 200: json("The Person and current notice", consentPageSchema), ...errors },
});
for (const action of ["give", "refuse"] as const)
    registry.registerPath({
        method: "post",
        path: `/api/v1/consent/{token}/${action}`,
        tags: ["Privacy"],
        summary: action === "give" ? "Give consent with the link's token" : "Refuse consent and deactivate the Link",
        description:
            "Public; never an API key. Send the notice version and language actually read. A changed notice requires reading it again. Refusal drops roles and Invitations and keeps data; the last active Church administrator cannot refuse.",
        security: [],
        request: { params: z.object({ token: z.string() }), body: { content: { "application/json": { schema: consentAnswerSchema } } } },
        responses: {
            ...(action === "give"
                ? { 200: json("Consent proof recorded; keep the returned manage token private", consentGivenSchema) }
                : { 204: { description: "Refused; Link deactivated" } }),
            ...errors,
        },
    });

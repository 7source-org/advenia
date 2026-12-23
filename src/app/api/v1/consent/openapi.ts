import { z } from "zod";
import {
    consentBulkRequestSchema,
    consentLinkSchema,
    consentRecipientsQuery,
    consentRecipientsSchema,
    consentRequestsQueuedSchema,
    consentSchema,
    consentPageSchema,
    consentAnswerSchema,
    consentGivenSchema,
    privacyNoticeQuery,
} from "@/features/privacy/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const errors = {
    400: json("Invalid input; CONSENT_RECIPIENT_REQUIRED (requests) or GUARDIAN_CONFIRMATION_REQUIRED (answers)", ErrorResponseSchema),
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
        "Church administrators, or Ministry leaders for their Ministries’ people and themselves, including their API keys. Leaders receive state and request dates only. Requires a published notice, an active Person without given consent, and a recipient (`CONSENT_RECIPIENT_REQUIRED` otherwise): an e-mail, or for an adult with a phone a WhatsApp copy when the Church uses EvolutionAPI and the Person has not turned WhatsApp off; both go out when both apply. Resending invalidates all previous request links. 30 sends per sender per hour across UI and API.",
    security: authenticated,
    request: { params: z.object({ id: z.string(), personId: z.string() }) },
    responses: { 200: json("Consent request sent", consentSchema), ...errors },
});
registry.registerPath({
    method: "get",
    path: "/api/v1/consent/{token}",
    tags: ["Privacy"],
    summary: "Read a Consent request by its signed token",
    description:
        "Public; never an API key. Language preference: query override, signed-in user's preference, Accept-Language, then the Church's language. Falls back to the Church's text when the translation is unavailable. Link expires after 30 days.",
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
            "Public; never an API key. For a minor, the token belongs to their Guardian: giving requires guardianConfirmed: true and records the Guardian as giver. Send the notice version and language actually read. A changed notice requires reading it again. Refusal drops roles and Invitations and keeps data; the last active Church administrator cannot refuse.",
        security: [],
        request: { params: z.object({ token: z.string() }), body: { content: { "application/json": { schema: consentAnswerSchema } } } },
        responses: {
            ...(action === "give"
                ? {
                      200: json(
                          "Consent proof recorded; keep the returned manage token private. Null for an adult with a login: use My Churches.",
                          consentGivenSchema,
                      ),
                  }
                : { 204: { description: "Refused; Link deactivated" } }),
            ...errors,
        },
    });

registry.registerPath({
    method: "post",
    path: "/api/v1/churches/{id}/persons/{personId}/consent-link",
    tags: ["Privacy"],
    summary: "Copy a Consent link",
    description:
        "Church administrators or a Ministry leader for people whose contacts they see. Starts a 30-day request if none is pending; no e-mail is needed. Keeps any current e-mailed link working, signs the copier's Link id into its channel, and audits every copy. Not rate limited. API keys allowed.",
    security: authenticated,
    request: { params: z.object({ id: z.string(), personId: z.string() }) },
    responses: { 200: json("Private link for the current request", consentLinkSchema), ...errors },
});
const bulkRequest = {
    params: z.object({ id: z.string() }),
    body: { required: false, content: { "application/json": { schema: consentBulkRequestSchema } } },
};
const bulkErrors = {
    ...errors,
    412: json("STALE_RESOURCE: who would be messaged is no longer expectedRecipients; nothing was sent", ErrorResponseSchema),
};
registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/consent-requests/preview",
    tags: ["Privacy"],
    summary: "Count who a bulk Consent request would message",
    description:
        "Church administrators, from a session (403 SESSION_REQUIRED for an API key). `scope=all` counts for sending to all pending people, `scope=resend` for resending. Sends nothing and spends nothing of the hour. Show the count before sending, then send its digest as expectedRecipients.",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), query: consentRecipientsQuery },
    responses: { 200: json("How many people, and a digest that stands for exactly them", consentRecipientsSchema), ...errors },
});
registry.registerPath({
    method: "post",
    path: "/api/v1/churches/{id}/consent-requests",
    tags: ["Privacy"],
    summary: "Send Consent requests to all pending people",
    description:
        "Church administrators, including API keys. Queues active Links whose state is not requested or expired and whose recipient has an e-mail, or (adults, when the Church uses EvolutionAPI) a phone that can receive WhatsApp. One bulk operation per Church per hour, unless it found no one; pending consents with a link that works and given ones are untouched. Requires a published notice. Each request and its e-mail job commit together, so retries skip requests already started. Send the preview's digest as expectedRecipients to reach only the people it counted.",
    security: authenticated,
    request: bulkRequest,
    responses: { 202: json("Number of eligible requests queued", consentRequestsQueuedSchema), ...bulkErrors },
});
registry.registerPath({
    method: "post",
    path: "/api/v1/churches/{id}/consent-requests/resend",
    tags: ["Privacy"],
    summary: "Resend the pending Consent requests whose link no longer works",
    description:
        "Church administrators, from a session (403 SESSION_REQUIRED for an API key). Queues a new request to every active Link whose consent is pending without a link that works: it expired, or it stayed at the Instance the Church was imported from. People never asked are left out. One resend per Church per hour, unless it found no one. Requires a published notice. Recipients and expectedRecipients as for sending to all.",
    security: authenticated,
    request: bulkRequest,
    responses: { 202: json("Number of requests queued", consentRequestsQueuedSchema), ...bulkErrors },
});

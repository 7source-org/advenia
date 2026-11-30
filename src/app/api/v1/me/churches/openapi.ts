import { paginationQuery, paginatedSchema } from "@/lib/api/pagination";
import { z } from "zod";
import { myChurchSchema, myChurchDetailsSchema, consentAnswerSchema, removePersonSchema } from "@/features/privacy/schemas";
/** The body's contract, without translated messages (the docs show the shape only). */
const confirmationBody = removePersonSchema(((key: string) => key) as never);
import { authenticated, ErrorResponseSchema, registry } from "@/lib/openapi";
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
for (const action of ["give", "refuse"] as const)
    registry.registerPath({
        method: "post",
        path: `/api/v1/me/churches/{churchId}/consent/${action}`,
        tags: ["Privacy"],
        security: authenticated,
        summary: action === "give" ? "Give consent in your Church" : "Refuse consent and deactivate your Link",
        description:
            "Session only. Acts on the session's own active Link, with channel app. A minor's Guardian holds consent. Refusal ends roles and Invitations and preserves data. The last active Church administrator cannot refuse.",
        request: { params: z.object({ churchId: z.string() }), body: { content: { "application/json": { schema: consentAnswerSchema } } } },
        responses: {
            204: { description: "Consent recorded" },
            400: error("Invalid input"),
            401: error("Authentication required"),
            403: error("SESSION_REQUIRED or GUARDIAN_HOLDS_CONSENT"),
            404: error("PERSON_NOT_FOUND or CHURCH_NOT_FOUND"),
            409: error(
                "PRIVACY_NOTICE_REQUIRED, PERSON_INACTIVE, CONSENT_ALREADY_GIVEN, CONSENT_NOTICE_CHANGED or LAST_CHURCH_ADMINISTRATOR",
            ),
            429: error("Rate limit exceeded"),
        },
    });

for (const action of ["list", "read", "revoke", "leave"] as const) {
    const read = action === "list" || action === "read";
    registry.registerPath({
        method: read ? "get" : "post",
        path: `/api/v1/me/churches${{ list: "", read: "/{churchId}", revoke: "/{churchId}/consent/revoke", leave: "/{churchId}/leave" }[action]}`,
        tags: ["Privacy"],
        security: authenticated,
        summary: {
            list: "List all your Churches, active or inactive",
            read: "Read what your Church holds about you",
            revoke: "Revoke your consent",
            leave: "Leave your Church and remove its data about you",
        }[action],
        description:
            "Session only. Your own Links, including inactive ones, never another person's. Minors read their data but their Guardian alone acts. Revocation deactivates without erasing; leaving erases the Link with reason left, confirmed by the Church name. The last active Church administrator is protected.",
        request: {
            ...(action === "list" ? { query: paginationQuery } : { params: z.object({ churchId: z.string() }) }),
            ...(action === "leave" && {
                body: { content: { "application/json": { schema: confirmationBody } } },
            }),
        },
        responses: {
            ...(read
                ? {
                      200: {
                          description: "Your private data; no-store",
                          content: {
                              "application/json": { schema: action === "list" ? paginatedSchema(myChurchSchema) : myChurchDetailsSchema },
                          },
                      },
                  }
                : { 204: { description: "Completed" } }),
            400: error("Invalid input or CONFIRMATION_MISMATCH"),
            401: error("Authentication required"),
            403: error("SESSION_REQUIRED or GUARDIAN_HOLDS_CONSENT"),
            404: error("PERSON_NOT_FOUND or CHURCH_NOT_FOUND"),
            409: error("LAST_CHURCH_ADMINISTRATOR or CONSENT_NOT_GIVEN"),
            429: error("Rate limit exceeded"),
        },
    });
}

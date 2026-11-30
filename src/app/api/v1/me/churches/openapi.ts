import { z } from "zod";
import { consentAnswerSchema } from "@/features/privacy/schemas";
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

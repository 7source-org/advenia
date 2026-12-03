import { z } from "zod";
import { responseLinkAnswerSchema, responseLinkSchema } from "@/features/response-links/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const errors = {
    400: json("Invalid input", ErrorResponseSchema),
    401: json("Invalid API key", ErrorResponseSchema),
    403: json("SESSION_REQUIRED: an API key never answers on someone's behalf", ErrorResponseSchema),
    404: json("RESPONSE_LINK_NOT_FOUND: unknown, altered or erased link", ErrorResponseSchema),
    429: json("Rate limit exceeded", ErrorResponseSchema),
};
const params = z.object({ token: z.string() });

registry.registerPath({
    method: "get",
    path: "/api/v1/response-links/{token}",
    tags: ["Notifications"],
    summary: "Read an Assignment by its Response link",
    description:
        "Public, the token from a Notification is the proof; never an API key. Changes nothing. Shows the Assignment as it stands, in its Person's language (else the Church's): `outdated` when the Schedule was published again since the link was sent (answer with the returned `publishedAt`), `overdue` past the confirmation deadline (answers are still taken), and `unavailable` while answers are closed (hours under review). `state: noLongerApplies` once the Assignment, the Person's Link, the Schedule or the Service is gone, or the Service ended.",
    security: [],
    request: { params },
    responses: { 200: json("The Assignment, or that it no longer applies", responseLinkSchema), ...errors },
});
for (const action of ["confirm", "decline"] as const)
    registry.registerPath({
        method: "post",
        path: `/api/v1/response-links/{token}/${action}`,
        tags: ["Notifications"],
        summary: action === "confirm" ? "Confirm an Assignment with its Response link" : "Decline an Assignment with its Response link",
        description:
            "Public, the token is the proof; never an API key. The same rules as answering in the app: the Service must take answers (not ended, not cancelled, hours resolved), even past the confirmation deadline; a declined Assignment stays declined. `publishedAt` names the publication answered (default: the one the link was sent for); an earlier one returns 409 SCHEDULE_PUBLICATION_CHANGED. Answering as it stands changes nothing. A decline tells the Ministry's leaders, or the Church administrators.",
        security: [],
        request: { params, body: { content: { "application/json": { schema: responseLinkAnswerSchema } }, required: false } },
        responses: {
            200: json("Answered: the Assignment as it now stands", responseLinkSchema),
            ...errors,
            409: json(
                "RESPONSE_LINK_NO_LONGER_APPLIES, SCHEDULE_PUBLICATION_CHANGED, SCHEDULE_ASSIGNMENT_DECLINED, SCHEDULE_SERVICE_TIME_PENDING or SCHEDULE_SERVICE_ENDED",
                ErrorResponseSchema,
            ),
        },
    });

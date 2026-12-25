import type { z } from "zod";
import { declineAssignmentsSchema, declinedAssignmentsSchema } from "@/features/schedules/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);

registry.registerPath({
    method: "post",
    path: "/api/v1/me/assignments/decline",
    tags: ["Schedules", "Unavailability"],
    summary: "Decline several of your own Assignments",
    description:
        "Declines each Assignment as `respond` with `decline` does, in any of your Churches: the same checks, Notifications and audit entry, one by one. It is not all or nothing: answers 200 with the ones `declined` and the ones that `failed`, each with its error code (such as SCHEDULE_SERVICE_ENDED, SCHEDULE_PUBLICATION_CHANGED or, for one that is not yours, SCHEDULE_ASSIGNMENT_NOT_FOUND). Send each one's `publishedAt`, as in `affectedAssignments`. Repeating the call is safe: one already declined counts as declined. At most 500 at a time.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: declineAssignmentsSchema.meta({ id: "DeclineAssignments" }) } } } },
    responses: {
        200: json("What happened to each Assignment", declinedAssignmentsSchema),
        400: error("Invalid input (VALIDATION_ERROR)"),
        401: error("Missing or invalid credentials"),
        403: error("API key without the write scope"),
        409: error("Idempotency-Key in use"),
        429: error("Rate limit exceeded"),
    },
});

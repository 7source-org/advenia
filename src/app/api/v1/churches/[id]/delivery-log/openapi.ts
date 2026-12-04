import { z } from "zod";
import { deliveryLogPageSchema, deliveryLogQuery, resendResultSchema } from "@/features/notifications/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const path = "/api/v1/churches/{id}/delivery-log";
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);

registry.registerPath({
    method: "get",
    path,
    tags: ["Notifications"],
    summary: "A Church's Delivery log (newest first)",
    description:
        "One entry per Notification and channel the Church sent in the last 90 days (entries are deleted after that): when, to whom, its kind, channel (`email`, or `inApp` for a login), status (`pending`, `sent` when the e-mail provider accepted it, `failed` after the last retry) and the provider's error. Filters: period (`from` inclusive, `to` exclusive), status and Ministry. Church administrators read every entry, with addresses; the Instance administrator reads them too, without resending. A Ministry leader reads only the entries about the Ministries they lead, other Ministries' Assignments in them hidden and no address, and never the Consent and Privacy notice entries.",
    security: authenticated,
    request: { params: z.object({ id: z.string() }), query: deliveryLogQuery },
    responses: {
        200: json("Entries", deliveryLogPageSchema),
        400: error("Invalid filters"),
        401: error("Missing or invalid credentials"),
        403: error("Neither an administrator of the Church nor one of its Ministry leaders"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see"),
        429: error("Rate limit exceeded"),
    },
});

registry.registerPath({
    method: "post",
    path: `${path}/{deliveryId}/resend`,
    tags: ["Notifications"],
    summary: "Resend a Delivery log entry",
    description:
        "Sends the entry's Person at once, without the quiet window, one new Notification with its Assignments as they stand now (those still applying; a Ministry leader resends only their Ministries'), and records it as what they were last told. Only entries about the recipient's own Assignments (`canResend`): Assignment Notifications and reminders. Church administrators and Ministry leaders.",
    security: authenticated,
    request: { params: z.object({ id: z.string(), deliveryId: z.uuid() }) },
    responses: {
        200: json("How many Assignments the new Notification states", resendResultSchema),
        400: error("Invalid parameters"),
        401: error("Missing or invalid credentials"),
        403: error("Missing permission or API key scope (the Instance administrator reads only)"),
        404: error("DELIVERY_NOT_FOUND: no such entry, or none the caller may read"),
        409: error(
            "NOT_RESENDABLE: not about its recipient's Assignments, or its Person was removed; NOTHING_TO_RESEND: none of them still applies",
        ),
        429: error("Rate limit exceeded"),
    },
});

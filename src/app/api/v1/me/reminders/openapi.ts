import { upcomingRemindersSchema } from "@/features/notifications/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/me/reminders",
    tags: ["Notifications"],
    summary: "Read your upcoming Reminders",
    description:
        "All eligible unsent Reminders across your Churches, ordered by due time after asOf through the next 168 hours (end inclusive). " +
        "Service Reminders use the Service clock and Church lead days. Deadline Reminders cover pending Assignments at 09:00 local the preceding day. " +
        "Only replace local alerts in this window from a complete snapshot. An empty complete snapshot clears them. Keep alerts on errors and discard older responses. Reading never delivers or marks Notifications read.",
    security: [{ sessionCookie: [] }],
    responses: {
        200: { description: "Complete seven-day snapshot", content: { "application/json": { schema: upcomingRemindersSchema } } },
        401: error("Missing, expired or revoked session"),
        403: error("API keys cannot read upcoming Reminders (SESSION_REQUIRED)"),
    },
});

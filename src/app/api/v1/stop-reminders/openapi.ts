import { z } from "zod";
import { stopRemindersSchema } from "@/features/stop-reminders/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const errors = {
    401: json("Invalid API key", ErrorResponseSchema),
    403: json("SESSION_REQUIRED: an API key never stops someone's reminders", ErrorResponseSchema),
    404: json("STOP_REMINDERS_LINK_NOT_FOUND: unknown or altered link, or the Person was removed", ErrorResponseSchema),
    429: json("Rate limit exceeded", ErrorResponseSchema),
};
const params = z.object({ token: z.string() });

registry.registerPath({
    method: "get",
    path: "/api/v1/stop-reminders/{token}",
    tags: ["Notifications"],
    summary: 'Read whose reminders a "stop reminders" link turns off',
    description:
        "Public, the token from a reminder is the proof; never an API key. Changes nothing. Names the Person, in their language (else their Church's), and whether their reminders are still on.",
    security: [],
    request: { params },
    responses: { 200: json("The Person and their reminder setting", stopRemindersSchema), ...errors },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/stop-reminders/{token}/stop",
    tags: ["Notifications"],
    summary: 'Stop a Person\'s reminders with a "stop reminders" link',
    description:
        "Public, the token is the proof; never an API key. Turns the Person's reminders off, before Services and confirmation deadlines, in every Church; essential Notifications (new or changed Assignments, cancellations, removals, Consent, Privacy notice) keep coming. Already off: unchanged. Also the one-click unsubscribe of a reminder's `List-Unsubscribe` header (RFC 8058): any body is ignored. Turning reminders back on is the Person's preference (`PATCH /api/v1/me/preferences`) or, without a login, a Church administrator's edit.",
    security: [],
    request: { params },
    responses: { 200: json("Reminders are off", stopRemindersSchema), ...errors },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/stop-reminders/{token}/stop",
    tags: ["Notifications"],
    summary: "Open the stop reminders page from a reminder's `List-Unsubscribe` address",
    description:
        "For a mail client without one-click unsubscribe, which opens the address in a browser: redirects to the page that asks before stopping. Changes nothing; integrations use the GET and POST above.",
    security: [],
    request: { params },
    responses: { 303: { description: "Redirect to the stop reminders page" }, 429: errors[429] },
});

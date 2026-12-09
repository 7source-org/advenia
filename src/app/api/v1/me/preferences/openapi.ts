import { preferencesResponseSchema, updatePreferencesSchema } from "@/features/preferences/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const Preferences = preferencesResponseSchema.meta({ id: "Preferences" });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/me/preferences",
    tags: ["Users"],
    summary: "Preferences of the current user (display, reminders and notification channels)",
    description:
        "null means the user follows the default in `defaults`. `receiveReminders: false` stops reminders before Services and confirmation deadlines; essential Notifications still arrive through the available channels. E-mail and WhatsApp preferences apply across the Instance and are included for signed-in sessions.",
    security: authenticated,
    responses: {
        200: { description: "Preferences", content: { "application/json": { schema: Preferences } } },
        401: error("Missing or invalid credentials"),
    },
});

registry.registerPath({
    method: "patch",
    path: "/api/v1/me/preferences",
    tags: ["Users"],
    summary: "Change preferences",
    description:
        "Only the fields sent are changed. Send null for locale or timeZone to follow the default. A signed-in session is required to read or change receiveEmail and receiveWhatsApp. The channel preferences apply to Notifications from every Church.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: updatePreferencesSchema } } } },
    responses: {
        200: { description: "Updated preferences", content: { "application/json": { schema: Preferences } } },
        400: error("Invalid preference, unsupported locale or unknown time zone"),
        401: error("Missing or invalid credentials"),
        403: error("Changing notification channels requires a session"),
    },
});

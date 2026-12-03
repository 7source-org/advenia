import { preferencesResponseSchema, updatePreferencesSchema } from "@/features/preferences/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const Preferences = preferencesResponseSchema.meta({ id: "Preferences" });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/me/preferences",
    tags: ["Users"],
    summary: "Preferences of the current user (language, time zone and reminders)",
    description:
        "null means the user follows the default in `defaults`. `receiveReminders: false` stops reminders before Services and confirmation deadlines; essential Notifications still arrive.",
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
        "Only the fields sent are changed. Send `null` to go back to the default. `receiveReminders` turns reminders on or off (Instance-wide, every Church); essential Notifications cannot be turned off.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: updatePreferencesSchema } } } },
    responses: {
        200: { description: "Updated preferences", content: { "application/json": { schema: Preferences } } },
        400: error("Unsupported locale or unknown time zone"),
        401: error("Missing or invalid credentials"),
    },
});

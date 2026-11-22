import { preferencesResponseSchema, updatePreferencesSchema } from "@/features/preferences/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const Preferences = preferencesResponseSchema.meta({ id: "Preferences" });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/me/preferences",
    tags: ["Users"],
    summary: "Display preferences of the current user (language and time zone)",
    description: "null means the user follows the default in `defaults`.",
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
    summary: "Change display preferences",
    description: "Only the fields sent are changed. Send `null` to go back to the default.",
    security: authenticated,
    request: { body: { content: { "application/json": { schema: updatePreferencesSchema } } } },
    responses: {
        200: { description: "Updated preferences", content: { "application/json": { schema: Preferences } } },
        400: error("Unsupported locale or unknown time zone"),
        401: error("Missing or invalid credentials"),
    },
});

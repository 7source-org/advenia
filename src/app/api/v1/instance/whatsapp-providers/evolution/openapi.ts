import { z } from "zod";
import { evolutionSettingsSchema, updateEvolutionSettingsSchema } from "@/features/whatsapp/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const path = "/api/v1/instance/whatsapp-providers/evolution";
const security = [{ sessionCookie: [] }];
const response = {
    description: "EvolutionAPI settings, including whether an API key is set",
    headers: { ETag: { schema: { type: "string" } } },
    content: { "application/json": { schema: evolutionSettingsSchema } },
} as const;
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path,
    tags: ["Instance"],
    summary: "Read EvolutionAPI settings as an Instance administrator",
    security,
    responses: { 200: response, 401: error("Sign-in required"), 403: error("Instance administrator session required") },
});

registry.registerPath({
    method: "patch",
    path,
    tags: ["Instance"],
    summary: "Update EvolutionAPI settings as an Instance administrator",
    description: "The API key is write-only. A different server URL requires a new key before enabling.",
    security,
    request: {
        headers: z.object({ "If-Match": z.string().optional() }),
        body: { content: { "application/json": { schema: updateEvolutionSettingsSchema } } },
    },
    responses: {
        200: response,
        400: error("Incomplete or invalid settings"),
        401: error("Sign-in required"),
        403: error("Instance administrator session required"),
        412: error("Stale settings"),
    },
});

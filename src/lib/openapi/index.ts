import { OpenAPIRegistry, OpenApiGeneratorV3 } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { API_KEY_HEADER } from "@/lib/auth/constants";
import { env } from "@/lib/env";
import { version } from "../../../package.json";

/**
 * Central registry of the API documentation. Each route registers its contract in an
 * `openapi.ts` next to its route.ts, imported in ./paths.ts.
 * Reusable schemas become named components with `.meta({ id: "Name" })` (no zod extension needed).
 */
export const registry = new OpenAPIRegistry();

export const ErrorResponseSchema = z
    .object({
        error: z.object({
            code: z.string().meta({ example: "VALIDATION_ERROR" }),
            message: z.string(),
            details: z.unknown().optional(),
            requestId: z.string().optional(),
        }),
    })
    .meta({ id: "ErrorResponse" });

registry.registerComponent("securitySchemes", "apiKey", {
    type: "apiKey",
    in: "header",
    name: API_KEY_HEADER,
    description: "Key created in the app (API keys page). Used by other systems to integrate.",
});
registry.registerComponent("securitySchemes", "sessionCookie", {
    type: "apiKey",
    in: "cookie",
    name: "better-auth.session_token",
    description: "Browser session of a signed-in user.",
});

/** `security` of authenticated routes: API key or session. Use in every registerPath of /api/v1. */
export const authenticated: Record<string, string[]>[] = [{ apiKey: [] }, { sessionCookie: [] }];

export async function generateOpenApiDocument() {
    await import("./paths");
    return new OpenApiGeneratorV3(registry.definitions).generateDocument({
        openapi: "3.0.3",
        info: {
            title: env.NEXT_PUBLIC_APP_NAME,
            version,
            description:
                "Every feature of the app is available through this API (v1). Authenticate with an API key (`x-api-key` header) or a browser session.",
        },
        servers: [{ url: env.NEXT_PUBLIC_APP_URL }],
    });
}

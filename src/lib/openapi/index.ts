import { type RouteConfig, OpenAPIRegistry, OpenApiGeneratorV3 } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { API_KEY_HEADER } from "@/lib/auth/constants";
import { env } from "@/lib/env";
import { version } from "../../../package.json";

/**
 * Central registry of the API documentation. Each route registers its contract in an
 * `openapi.ts` next to its route.ts, imported in ./paths.ts.
 * Reusable schemas become named components with `.meta({ id: "Name" })` (no zod extension needed).
 */
class ApiRegistry extends OpenAPIRegistry {
    // apiHandler checks the Expo origin and rate limit even for public operations.
    override registerPath(route: RouteConfig) {
        const forbidden = route.responses[403];
        const existing = forbidden && "description" in forbidden ? forbidden.description : undefined;
        const origin = "Untrusted Expo origin (UNTRUSTED_APP_ORIGIN)";
        const content = { "application/json": { schema: ErrorResponseSchema } };
        super.registerPath({
            ...route,
            responses: {
                429: { description: "Rate limit exceeded", content },
                ...route.responses,
                403: { content, ...forbidden, description: existing ? existing + ". " + origin : origin },
            },
        });
    }
}

export const registry = new ApiRegistry();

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
    description:
        "Better Auth session. Over HTTPS the cookie name has the __Secure- prefix. Expo sends Cookie and expo-origin: advenia://. Persist every Set-Cookie update separately for this Instance, including expirations.",
});

type PeopleList = RouteConfig & { method: "get"; request: { query: z.ZodObject } };

/**
 * Registers a list of people and its search, `POST <list>/search`: the same fields and answers, with the typed name in
 * the body only. `schema` names the body's component; `matches` says what `search` looks in.
 */
export function registerPeopleList(list: PeopleList, search: { summary: string; schema: string; matches: string }) {
    const { params, query } = list.request;
    const content = { "application/json": { schema: ErrorResponseSchema } };
    registry.registerPath({
        ...list,
        request: { ...list.request, query: query.omit({ search: true }) },
        responses: {
            ...list.responses,
            400: {
                content,
                description: `Invalid query; SEARCH_IN_ADDRESS: \`search\` was sent, which only \`POST ${list.path}/search\` takes`,
            },
        },
    });
    registry.registerPath({
        ...list,
        method: "post",
        path: `${list.path}/search`,
        summary: search.summary,
        description: `Answers as \`GET ${list.path}\` does, with its fields in the body, all optional, plus \`search\`: ${search.matches}.
The body keeps the typed name out of addresses and logs. A search changes nothing: an API key needs only the read scope,
and \`Idempotency-Key\` is ignored.`,
        request: { params, body: { content: { "application/json": { schema: query.meta({ id: search.schema }) } } } },
        responses: { ...list.responses, 400: { content, description: "Invalid body; INVALID_JSON" } },
    });
}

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
                "Every feature of the app is available through this API (v1). Authenticate with an API key (`x-api-key` header) or a signed-in session.",
        },
        servers: [{ url: env.NEXT_PUBLIC_APP_URL }],
    });
}

import { type RouteConfig, OpenAPIRegistry, OpenApiGeneratorV3 } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { API_KEY_HEADER } from "@/lib/auth/constants";
import { env } from "@/lib/env";
import { version } from "../../../package.json";

type ApiRouteConfig = RouteConfig & {
    /** Set to `false` when the matching `apiHandler` opts out of `Idempotency-Key` (e.g. uploads, searches, auth). */
    idempotency?: boolean;
};

const MUTATING_METHODS = new Set<RouteConfig["method"]>(["post", "put", "patch", "delete"]);

const RETRY_AFTER_HEADER = {
    description: "Seconds to wait before retrying",
    schema: { type: "integer" as const, example: 60 },
};

const IDEMPOTENCY_KEY_HEADER = z.string().max(255).optional().meta({
    description: "Optional key so safely retried mutations return the stored response instead of running twice.",
    example: "550e8400-e29b-41d4-a716-446655440000",
});

function pascalSegment(segment: string): string {
    return segment
        .split(/[^a-zA-Z0-9]+/)
        .filter(Boolean)
        .map((part) => part[0]!.toUpperCase() + part.slice(1))
        .join("");
}

/** Deterministic, unique OpenAPI `operationId` derived from method and route pattern (e.g. `patchApiV1ChurchesById`). */
function defaultOperationId(method: string, routePath: string): string {
    const suffix = routePath
        .split("/")
        .filter(Boolean)
        .map((segment) =>
            segment.startsWith("{") && segment.endsWith("}") ? `By${pascalSegment(segment.slice(1, -1))}` : pascalSegment(segment),
        )
        .join("");
    return `${method.toLowerCase()}${suffix}`;
}

type RequestHeaders = NonNullable<RouteConfig["request"]>["headers"];

function withIdempotencyHeader(headers: RequestHeaders): RequestHeaders {
    if (!headers) return z.object({ "Idempotency-Key": IDEMPOTENCY_KEY_HEADER });
    if (headers instanceof z.ZodObject) {
        const shape = headers.shape as Record<string, z.ZodType>;
        const alreadyDeclared = Object.keys(shape).some((name) => name.toLowerCase() === "idempotency-key");
        return alreadyDeclared ? headers : headers.extend({ "Idempotency-Key": IDEMPOTENCY_KEY_HEADER });
    }
    return headers;
}

/**
 * Central registry of the API documentation. Each route registers its contract in an
 * `openapi.ts` next to its route.ts, imported in ./paths.ts.
 * Reusable schemas become named components with `.meta({ id: "Name" })` (no zod extension needed).
 */
class ApiRegistry extends OpenAPIRegistry {
    // apiHandler checks the Expo origin, rate limit (429 + Retry-After) and optional Idempotency-Key on mutations.
    override registerPath(route: ApiRouteConfig) {
        const { idempotency, ...routeConfig } = route;
        const forbidden = routeConfig.responses[403];
        const existingForbidden = forbidden && "description" in forbidden ? forbidden.description : undefined;
        const origin = "Untrusted Expo origin (UNTRUSTED_APP_ORIGIN)";
        const content = { "application/json": { schema: ErrorResponseSchema } };

        const existing429 = routeConfig.responses[429];
        const rateLimitHeaders =
            existing429 && "headers" in existing429 && existing429.headers
                ? { "Retry-After": RETRY_AFTER_HEADER, ...existing429.headers }
                : { "Retry-After": RETRY_AFTER_HEADER };

        const hasAppAuth = Boolean(routeConfig.security?.some((entry) => "apiKey" in entry || "sessionCookie" in entry));
        const isIdempotentMutation = MUTATING_METHODS.has(routeConfig.method) && hasAppAuth && idempotency !== false;

        const request = isIdempotentMutation
            ? { ...routeConfig.request, headers: withIdempotencyHeader(routeConfig.request?.headers) }
            : routeConfig.request;

        const responses: RouteConfig["responses"] = {
            429: { description: "Rate limit exceeded", content, headers: rateLimitHeaders },
            ...routeConfig.responses,
            403: { content, ...forbidden, description: existingForbidden ? existingForbidden + ". " + origin : origin },
        };
        if (existing429) responses[429] = { content, ...existing429, headers: rateLimitHeaders };
        if (isIdempotentMutation && !responses[422]) {
            responses[422] = {
                description: "IDEMPOTENCY_KEY_REUSED: the Idempotency-Key was reused with a different request",
                content,
            };
        }

        super.registerPath({
            ...routeConfig,
            operationId: routeConfig.operationId ?? defaultOperationId(routeConfig.method, routeConfig.path),
            request,
            responses,
        });
    }
}

export const registry = new ApiRegistry();

export const ErrorResponseSchema = z
    .object({
        error: z.object({
            code: z.string().meta({ example: "VALIDATION_ERROR" }),
            message: z.string().meta({ example: "Invalid data" }),
            details: z.unknown().optional(),
            requestId: z.string().optional().meta({ example: "req_01J9X7K2M4P6Q8R0S2T4V6W8Y0" }),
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
        idempotency: false,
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

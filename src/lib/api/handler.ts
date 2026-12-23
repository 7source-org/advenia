import { authorize } from "@/lib/auth/authorize";
import type { ApiScope, Permission } from "@/lib/auth/permissions";
import { z } from "zod";
import { corsHeaders } from "@/lib/api/cors";
import { ApiError, toErrorResponse } from "@/lib/api/errors";
import { checkDocumentedStatus } from "@/lib/api/documented-status";
import { claimIdempotencyKey, completeIdempotencyKey } from "@/lib/api/idempotency";
import { API_KEY_HEADER, type Actor, getRequestActor } from "@/lib/auth";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { metrics } from "@/lib/metrics";
import { DEFAULT_RATE_LIMIT, type RateLimitOptions, consumeRateLimit, getClientIp } from "@/lib/rate-limit";

type HandlerOptions<RequireAuth extends boolean> = {
    /** Route name in metrics (e.g. "/api/v1/documents/[id]") — use the pattern, never the URL with IDs */
    route: string;
    /** Requires an authenticated caller — session or API key (401 otherwise). Default: true */
    auth?: RequireAuth;
    /**
     * Refuses an API key (403 SESSION_REQUIRED) before anything else about the request: its scopes, body or what its
     * owner reaches. The service refuses it too. Default: false
     */
    sessionOnly?: boolean;
    /**
     * The scope asked of an API key. Only a people search, a `POST` that changes nothing, sets it to "read" (listed in
     * the architecture test). Default: "read" for GET, "write" for the rest
     */
    scope?: ApiScope;
    /** Limit per API key, user or IP (anonymous). `false` disables it. Default: 100 req/min */
    rateLimit?: RateLimitOptions | false;
    /**
     * Honor `Idempotency-Key` (it hashes the request body). `false` for streamed bodies (uploads), which must not be
     * read into memory. Default: true
     */
    idempotency?: boolean;
    /** Recheck this Instance permission before serving a cached mutation result. */
    replayPermission?: Permission;
    /** Add CORS headers here — only for routes src/proxy.ts skips (it adds them to every other route). Default: false */
    cors?: boolean;
};

type HandlerContext<RequireAuth extends boolean, Params> = {
    params: Params;
    actor: RequireAuth extends false ? Actor | null : Actor;
};

function rateLimitKey(actor: Actor | null, request: Request) {
    if (actor?.apiKeyId) return `apikey:${actor.apiKeyId}`;
    if (actor) return `user:${actor.userId}`;
    return `ip:${getClientIp(request)}`;
}

/**
 * Wraps a route handler with: authentication (session or `x-api-key`), rate limiting, standard error handling,
 * requestId logging and a duration metric. The handler should only parse input, call a feature service
 * (src/features) and serialize the result.
 *
 * @example
 * export const GET = apiHandler({ route: "/api/v1/documents" }, async (request, { actor }) => {
 *     const query = listDocumentsQuery.parse(searchParams(request));
 *     return NextResponse.json(await listDocuments(actor, query));
 * });
 */
export function apiHandler<Params = Record<string, string>, RequireAuth extends boolean = true>(
    options: HandlerOptions<RequireAuth>,
    handler: (request: Request, context: HandlerContext<RequireAuth, Params>) => Promise<Response>,
) {
    const { route, auth = true, sessionOnly = false, rateLimit = DEFAULT_RATE_LIMIT, idempotency = true, cors = false } = options;

    return async (request: Request, { params }: { params: Promise<Params> }) => {
        const startedAt = performance.now();
        const log = await getLogger();
        let response: Response;
        let claimId: string | undefined;

        try {
            const actor = await getRequestActor(request);
            if (auth && !actor) throw ApiError.unauthorized();
            if (sessionOnly && actor?.via === "apiKey") {
                throw ApiError.forbidden("This requires a signed-in session", "SESSION_REQUIRED");
            }
            // API key scopes: reading needs "read", any change needs "write" (sessions have both)
            const scope = options.scope ?? (request.method === "GET" || request.method === "HEAD" ? "read" : "write");
            if (actor && !actor.scopes.includes(scope)) {
                throw ApiError.forbidden(`This API key doesn't have the "${scope}" scope`, "INSUFFICIENT_SCOPE");
            }

            if (rateLimit) {
                await consumeRateLimit(rateLimitKey(actor, request), rateLimit);
            }

            // Idempotency-Key: a retried mutation gets the stored response instead of running twice
            const claim = actor && idempotency ? await claimIdempotencyKey(request, rateLimitKey(actor, request)) : null;
            if (claim && "replay" in claim) {
                if (actor && options.replayPermission) authorize(actor, options.replayPermission);
                response = claim.replay;
            } else {
                claimId = claim?.id;
                response = await handler(request, { params: await params, actor } as HandlerContext<RequireAuth, Params>);
            }
        } catch (error) {
            // Client errors (validation, 4xx) are expected — only unexpected failures are logged as errors
            if (!(error instanceof z.ZodError) && (!(error instanceof ApiError) || error.status >= 500)) {
                log.error({ err: error, route, method: request.method }, "API route failed");
            }
            response = toErrorResponse(error, log.bindings().requestId as string | undefined);
        }

        // Store the outcome of an idempotent request — success or error (a 5xx releases the key for a retry)
        if (claimId) {
            await completeIdempotencyKey(claimId, response).catch((error) =>
                log.error({ err: error, route }, "failed to store idempotent response"),
            );
        }

        if (
            !response.headers.has("Cache-Control") &&
            (route === "/api/v1/me" || route.startsWith("/api/v1/me/") || route.startsWith("/api/v1/auth/"))
        )
            response.headers.set("Cache-Control", "private, no-store");

        if (env.API_CHECK_DOCUMENTED_STATUS) await checkDocumentedStatus(log, route, request.method, response.status);

        if (cors) for (const [name, value] of Object.entries(corsHeaders(request) ?? {})) response.headers.set(name, value);

        metrics.httpRequestDuration.observe(
            { method: request.method, route, status: response.status },
            (performance.now() - startedAt) / 1000,
        );
        return response;
    };
}

/** Query string of the request as a plain object, ready for `schema.parse()`. */
export function searchParams(request: Request) {
    return Object.fromEntries(new URL(request.url).searchParams);
}

/**
 * `searchParams` of a list of people, which are found by name with `POST <list>/search`: a name in an address ends up in
 * logs and histories. Refuses `search`, even empty, since ignoring it would answer with everyone.
 */
export function peopleListParams(request: Request) {
    const { pathname, searchParams: params } = new URL(request.url);
    if (params.has("search")) {
        throw ApiError.badRequest(
            `\`search\` isn't accepted in the address: send it in the body of POST ${pathname}/search`,
            "SEARCH_IN_ADDRESS",
        );
    }
    return Object.fromEntries(params);
}

/**
 * The caller of a public route (`auth: false`), if any. An API key that isn't valid makes no anonymous caller: 401, as
 * on any other route, rather than acting as if no key were sent.
 */
export function publicCaller(request: Request, actor: Actor | null): Actor | null {
    if (!actor && request.headers.has(API_KEY_HEADER)) throw ApiError.unauthorized("Invalid or revoked API key");
    return actor;
}

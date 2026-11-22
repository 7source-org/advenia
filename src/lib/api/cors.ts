import { env } from "@/lib/env";

// CORS for browser apps on other origins calling /api/v1 with an API key (no cookies: credentials aren't allowed).
// Server-to-server integrations don't need it. Configure with API_CORS_ORIGINS. Applied by src/proxy.ts — and by
// routes the proxy skips (uploads, whose bodies must not be buffered by it).

const corsOrigins = new Set(env.API_CORS_ORIGINS);
const CORS_HEADERS = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-API-Key, Idempotency-Key, If-Match",
    "Access-Control-Expose-Headers": "ETag, Retry-After, X-Request-Id, Idempotent-Replayed, Content-Disposition",
    "Access-Control-Max-Age": "600",
};

/** CORS headers for the request, or null when its origin isn't allowed (or it isn't a cross-origin API call). */
export function corsHeaders(request: Request): Record<string, string> | null {
    const origin = request.headers.get("origin");
    if (!origin || !new URL(request.url).pathname.startsWith("/api/v1/")) return null;
    if (!corsOrigins.has("*") && !corsOrigins.has(origin)) return null;
    return { ...CORS_HEADERS, "Access-Control-Allow-Origin": corsOrigins.has("*") ? "*" : origin, Vary: "Origin" };
}

/** Answer to a CORS preflight (OPTIONS) of an allowed origin; 204 without headers otherwise. */
export const preflightResponse = (request: Request) => new Response(null, { status: 204, headers: corsHeaders(request) ?? {} });

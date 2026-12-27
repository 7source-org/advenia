import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { corsHeaders } from "@/lib/api/cors";
import { apiDocsEnabled, env } from "@/lib/env";
import { REQUEST_ID_HEADER, REQUEST_PATH_HEADER } from "@/lib/request-id";
import { contentSecurityPolicy } from "@/lib/security/csp";

// Pages reachable without signing in. APIs are not handled here: each route validates the session (apiHandler).
const PUBLIC_PAGES = [
    "/sign-in",
    "/sign-up",
    "/forgot-password",
    "/reset-password",
    "/two-factor",
    "/invitation",
    "/consent",
    "/consent-management",
    "/respond",
    "/stop-reminders",
    "/whatsapp-opt-out",
    "/whatsapp-action",
];
const API_DOCS_PATHS = ["/api/docs", "/api-docs"];
/** A Church's public Privacy notice (`/<slug>/privacy`): anyone reads it, signed in or not. */
const PUBLIC_CHURCH_PAGE = /^\/[^/]+\/privacy\/?$/;

const matches = (pathname: string, paths: string[]) => paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));

const isHttps = env.NEXT_PUBLIC_APP_URL.startsWith("https://");
const csp = contentSecurityPolicy({ dev: env.NODE_ENV === "development", https: isHttps });
const HSTS_HEADER = "max-age=63072000; includeSubDomains";

export function proxy(request: NextRequest) {
    const { pathname, search } = request.nextUrl;
    const cors = corsHeaders(request);

    if (request.method === "OPTIONS" && cors) {
        return new NextResponse(null, { status: 204, headers: cors });
    }

    // API docs off in production (OWASP API9) — 404 so it doesn't reveal that it exists
    if (!apiDocsEnabled && matches(pathname, API_DOCS_PATHS)) {
        return new NextResponse(null, { status: 404 });
    }

    // Optimistic redirect (only checks the cookie, no database hit). The real session
    // validation happens in the authenticated area layout (requireSession).
    // A Server Action goes on and answers `UNAUTHORIZED` itself (runAction): redirected, it would reach a page that does not
    // know it, which reads as "Advenia was updated", and the person would lose what they typed.
    const isAction = request.method === "POST" && request.headers.has("next-action");
    const isPage = !pathname.startsWith("/api/") && !matches(pathname, API_DOCS_PATHS);
    if (isPage && !isAction && !matches(pathname, PUBLIC_PAGES) && !PUBLIC_CHURCH_PAGE.test(pathname) && !getSessionCookie(request)) {
        const url = new URL("/sign-in", request.url);
        url.searchParams.set("callbackUrl", pathname + search);
        return NextResponse.redirect(url);
    }

    // requestId to correlate all logs of the request (src/lib/logger)
    const requestId = request.headers.get(REQUEST_ID_HEADER) ?? crypto.randomUUID();
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(REQUEST_ID_HEADER, requestId);
    // Always overwritten: a client can't pick the Church whose language the page is rendered in
    requestHeaders.set(REQUEST_PATH_HEADER, pathname);

    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set(REQUEST_ID_HEADER, requestId);
    response.headers.set("Content-Security-Policy", csp);
    if (isHttps) response.headers.set("Strict-Transport-Security", HSTS_HEADER);
    for (const [name, value] of Object.entries(cors ?? {})) response.headers.set(name, value);
    return response;
}

export const config = {
    // Everything except static files, Next assets and the endpoints that take files: Next buffers (and truncates at
    // 10 MB) the body of every request that goes through the proxy — uploads stream straight to storage instead, and
    // voice notes straight to transcription. Only known static asset extensions skip the proxy so dotted API/page paths
    // still receive security headers, CORS and request ids.
    matcher: [
        "/((?!_next/static|_next/image|favicon.ico|api/v1/uploads$|api/v1/me/assistant/[^/]+/transcriptions$|.*\\.(?:png|jpe?g|webp|gif|svg|ico|css|js|mjs|woff2?|ttf|otf|map|txt|xml|webmanifest)$).*)",
    ],
};

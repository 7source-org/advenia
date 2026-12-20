import type { Logger } from "pino";

/** The OpenAPI document's operations, as `generateOpenApiDocument` returns them. */
type Paths = Record<string, Record<string, { responses?: Record<string, unknown> } | undefined> | undefined>;

/** The message the E2E teardown looks for in the server log (tests/e2e/setup/global-teardown.ts). */
export const UNDOCUMENTED_STATUS = "undocumented API response status";

/** `/api/v1/churches/[id]/persons` (an `apiHandler` route) → `/api/v1/churches/{id}/persons` (an OpenAPI path) */
export const openApiPath = (route: string) => route.replace(/\[(?:\.\.\.)?([^\]]+)\]/g, "{$1}");

/**
 * Whether the route's OpenAPI operation documents this status. A 500 is an unexpected failure, already logged as an
 * error, and documented by no route.
 */
export function documentsStatus(paths: Paths, route: string, method: string, status: number) {
    if (status === 500) return true;
    // Next.js answers HEAD with the GET handler, which documents it
    const operation = method === "HEAD" ? "get" : method.toLowerCase();
    const responses = paths[openApiPath(route)]?.[operation]?.responses;
    return Boolean(responses && (String(status) in responses || `${String(status)[0]}XX` in responses || "default" in responses));
}

let paths: Promise<Paths> | undefined;

/**
 * Test servers only (`API_CHECK_DOCUMENTED_STATUS`): logs a response whose status the route's OpenAPI operation leaves
 * out, so the E2E run fails on it instead of a reviewer finding it. Loads the document on first use.
 */
export async function checkDocumentedStatus(log: Logger, route: string, method: string, status: number) {
    paths ??= import("@/lib/openapi").then(async ({ generateOpenApiDocument }) => (await generateOpenApiDocument()).paths as Paths);
    // In the message itself, so the teardown reads it in JSON and in pino-pretty (dev server) logs alike
    if (!documentsStatus(await paths, route, method, status))
        log.warn({ route, method, status }, `${UNDOCUMENTED_STATUS}: ${method} ${route} → ${status}`);
}

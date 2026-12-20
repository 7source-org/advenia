import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createReadKey } from "../setup/api-keys";

// The denials every /api/v1 operation owes, generated from the OpenAPI document and the route files instead of written
// per feature: no caller → 401 on every authenticated operation, any API key → 403 SESSION_REQUIRED on every
// session-only one. Each feature's own spec still tests its 403/404 for another person's data and its 412.

const anyId = "00000000-0000-4000-8000-000000000000";
const signedOut = { cookies: [], origins: [] };
type Method = "get" | "post" | "put" | "patch" | "delete";

/** `/api/v1/churches/{id}` or `/api/v1/churches/[id]` → a concrete URL: the caller is refused before the id is read. */
const concrete = (pattern: string) => pattern.replace(/\{[^}]+\}|\[(?:\.\.\.)?[^\]]+\]/g, anyId);

/** `METHOD route` of each handler declared with `sessionOnly: true` in src/app/api/v1. */
function sessionOnlyOperations() {
    const dir = path.resolve(__dirname, "../../../src/app/api/v1");
    const operations: { method: Method; route: string }[] = [];
    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith("route.ts"))) {
        const source = readFileSync(path.join(dir, file), "utf8");
        // The route pattern is the file's path (the architecture test keeps `apiHandler({ route })` in step with it)
        const route = `/api/v1/${path.dirname(file).split(path.sep).join("/")}`.replace(/\/\.$/, "");
        // Each `export const METHOD = apiHandler(...)` up to the next export
        for (const [, method, handler] of source.matchAll(/export const (GET|POST|PUT|PATCH|DELETE)\b([\s\S]*?)(?=\nexport |$)/g)) {
            if (/sessionOnly: true/.test(handler!)) operations.push({ method: method!.toLowerCase() as Method, route });
        }
    }
    return operations;
}

test("every authenticated operation refuses a caller with neither session nor API key (401)", async ({ request, playwright, baseURL }) => {
    const spec = (await (await request.get("/api/docs")).json()) as {
        paths: Record<string, Record<string, { security?: unknown[] }>>;
    };
    const anonymous = await playwright.request.newContext({ baseURL, storageState: signedOut });
    const operations = Object.entries(spec.paths)
        .filter(([pattern]) => pattern.startsWith("/api/v1/"))
        .flatMap(([pattern, item]) =>
            Object.entries(item)
                .filter(([, operation]) => operation.security?.length)
                .map(([method]) => ({ method: method as Method, pattern })),
        );
    expect(operations.length).toBeGreaterThan(100);

    const answered = await Promise.all(
        operations.map(async ({ method, pattern }) => {
            const response = await anonymous[method](concrete(pattern), { failOnStatusCode: false });
            return { operation: `${method.toUpperCase()} ${pattern}`, status: response.status() };
        }),
    );
    expect(answered.filter(({ status }) => status !== 401)).toEqual([]);
    await anonymous.dispose();
});

test("every session-only operation refuses any API key (403 SESSION_REQUIRED)", async ({ page, playwright, baseURL }) => {
    const operations = sessionOnlyOperations();
    expect(operations.length).toBeGreaterThan(50);
    // A read-only key is enough: SESSION_REQUIRED comes before the key's scopes
    const key = await createReadKey(page, "Denials");
    const other = await playwright.request.newContext({ baseURL, storageState: signedOut, extraHTTPHeaders: { "x-api-key": key } });

    const answered = await Promise.all(
        operations.map(async ({ method, route }) => {
            const response = await other[method](concrete(route), { failOnStatusCode: false });
            const code = response.status() === 403 ? ((await response.json()) as { error: { code: string } }).error.code : undefined;
            return { operation: `${method.toUpperCase()} ${route}`, answer: `${response.status()} ${code ?? ""}`.trim() };
        }),
    );
    expect(answered.filter(({ answer }) => answer !== "403 SESSION_REQUIRED")).toEqual([]);
    await other.dispose();
});

import { type APIRequestContext, type Browser, type BrowserContextOptions, expect } from "@playwright/test";

export type TestUser = { name: string; email: string; password: string };

/**
 * Signs up a brand-new user in a fresh browser context (already signed in). Use it for tests that change
 * user state (preferences, profile...) — never change the shared E2E_USER, other tests run in parallel with it.
 */
export async function newUserContext(browser: Browser, baseURL: string, options: BrowserContextOptions = {}, name = "Test User") {
    const user: TestUser = {
        name,
        email: `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
        password: "secure-password-123",
    };
    const context = await browser.newContext({ ...options, baseURL, storageState: { cookies: [], origins: [] } });
    // Sign-up signs in: the session cookie lands in this context (Origin is required by Better Auth)
    const response = await context.request.post("/api/auth/sign-up/email", { data: user, headers: { Origin: baseURL } });
    expect(response.ok()).toBe(true);
    return { context, user };
}

/** Signs an existing user in on a fresh context (e.g. "another device"). */
export async function signedInContext(browser: Browser, baseURL: string, user: TestUser, options: BrowserContextOptions = {}) {
    const context = await browser.newContext({ ...options, baseURL, storageState: { cookies: [], origins: [] } });
    const response = await context.request.post("/api/auth/sign-in/email", {
        data: { email: user.email, password: user.password },
        headers: { Origin: baseURL },
    });
    expect(response.ok()).toBe(true);
    return context;
}

/**
 * A brand-new Instance administrator, promoted by the shared admin (`request`). Use it, never the shared admin, for
 * tests that tie the Instance administrator to a Church: running one would change where the shared admin lands.
 */
export async function newInstanceAdministrator(request: APIRequestContext, browser: Browser, baseURL: string) {
    const login = await newUserContext(browser, baseURL);
    const me = await (await login.context.request.get("/api/v1/me")).json();
    const user = await (await request.get(`/api/v1/users/${me.id}`)).json();
    const promoted = await request.patch(`/api/v1/users/${me.id}`, {
        data: { role: "admin" },
        headers: { "If-Match": `"${Date.parse(user.updatedAt)}"` },
    });
    expect(promoted.status()).toBe(200);
    return { ...login, personId: me.personId as string };
}

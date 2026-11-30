import { expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

test("liveness responds ok", async ({ request }) => {
    const response = await request.get("/api/health");

    expect(response.ok()).toBe(true);
    expect(await response.json()).toEqual({ status: "ok" });
});

test("readiness confirms database and storage", async ({ request }) => {
    const response = await request.get("/api/health/ready");

    expect(await response.json()).toEqual({ status: "ok", checks: { database: "ok", storage: "ok" } });
});

test("metrics in Prometheus format", async ({ request }) => {
    const response = await request.get("/api/metrics");

    expect(response.headers()["content-type"]).toContain("text/plain");
    expect(await response.text()).toContain("process_cpu_seconds_total");
});

test("every response has a requestId and security headers", async ({ request }) => {
    const response = await request.get("/api/health");
    const headers = response.headers();

    expect(headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
});

test("OpenAPI spec documents the v1 API and both authentication methods", async ({ request }) => {
    const spec = await (await request.get("/api/docs")).json();

    expect(spec.openapi).toBe("3.0.3");
    expect(Object.keys(spec.paths)).toEqual(expect.arrayContaining(["/api/health", "/api/health/ready", "/api/v1/users", "/api/v1/me"]));
    expect(Object.keys(spec.components.securitySchemes)).toEqual(expect.arrayContaining(["apiKey", "sessionCookie"]));
});

test.describe("public Instance endpoint", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("tells a signed-out client which Instance it is talking to", async ({ request }) => {
        const response = await request.get("/api/v1/instance");
        const instance = await response.json();

        expect(response.status()).toBe(200);
        expect(instance).toEqual({
            name: expect.any(String),
            logoUrl: expect.stringMatching(/^https?:\/\/.+\/icon\.svg$/),
            version: expect.stringMatching(/^\d+\.\d+\.\d+/),
            apiVersions: ["v1"],
            signIn: { emailAndPassword: true, signUp: expect.any(Boolean), socialProviders: expect.any(Array) },
        });
        expect(instance.name).not.toBe("");
    });

    test("serves the logo it names, without a session", async ({ request }) => {
        const { logoUrl } = await (await request.get("/api/v1/instance")).json();
        const logo = await request.get(new URL(logoUrl).pathname);

        expect(logo.status()).toBe(200);
        expect(logo.headers()["content-type"]).toContain("image/svg+xml");
    });

    test("refuses an API key that isn't valid instead of answering as anonymous", async ({ request }) => {
        const response = await request.get("/api/v1/instance", { headers: { "x-api-key": "sk_not-a-real-key" } });

        expect(response.status()).toBe(401);
    });

    test("is documented as public", async ({ request }) => {
        const spec = await (await request.get("/api/docs")).json();

        expect(spec.paths["/api/v1/instance"].get.security).toEqual([]);
        expect(spec.components.schemas.Instance).toBeDefined();
    });
});

test.describe("v1 API", () => {
    test("lists users with pagination and search (session)", async ({ request }) => {
        const response = await request.get("/api/v1/users?pageSize=5&search=e2e@example.com");
        const body = await response.json();

        expect(response.status()).toBe(200);
        expect(body.pagination).toMatchObject({ page: 1, pageSize: 5 });
        expect(body.data.map((user: { email: string }) => user.email)).toContain("e2e@example.com");
    });

    test("tells the caller who they are, with their Person", async ({ browser, baseURL }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const me = await (await context.request.get("/api/v1/me")).json();

        expect(me).toMatchObject({ email: user.email, personId: expect.any(String), phone: null, birthDate: null });
        expect(me.personId).not.toBe(me.id);
        await context.close();
    });

    test("rejects an invalid query with the standard error", async ({ request }) => {
        const response = await request.get("/api/v1/users?pageSize=1000");

        expect(response.status()).toBe(400);
        expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
    });

    test("requires credentials", async ({ playwright, baseURL }) => {
        // Contexts created in tests inherit `use.storageState` (the shared session) — clear it explicitly
        const anonymous = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        expect((await anonymous.get("/api/v1/me")).status()).toBe(401);
        await anonymous.dispose();
    });

    test("rejects an invalid API key even without a session", async ({ playwright, baseURL }) => {
        const integration = await playwright.request.newContext({
            baseURL,
            storageState: { cookies: [], origins: [] },
            extraHTTPHeaders: { "x-api-key": "sk_invalid" },
        });
        const response = await integration.get("/api/v1/me");

        expect(response.status()).toBe(401);
        expect((await response.json()).error.code).toBe("UNAUTHORIZED");
        await integration.dispose();
    });
});

test("API reference loads the spec without browser errors or third-party requests", async ({ page, baseURL }) => {
    const errors: string[] = [];
    const external: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
    });
    // Telemetry, fonts CDN and AI agent are disabled: the docs only talk to this app (CSP connect-src 'self')
    page.on("request", (request) => {
        if (!request.url().startsWith(baseURL!) && !request.url().startsWith("data:")) external.push(request.url());
    });

    await page.goto("/api-docs");

    await expect(page.getByText("/api/health/ready").first()).toBeVisible();
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
});

test("Person export is Church-scoped, audited and restricted to Church administrators, including their keys", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const person = await (
        await api.post(`/api/v1/churches/${church.id}/persons`, {
            data: { name: "Data Subject", email: `subject-${unique()}@example.com`, notes: "Only this Church" },
        })
    ).json();
    const url = `/api/v1/churches/${church.id}/persons/${person.id}/export`;
    const exported = await api.get(url);
    expect(exported.status()).toBe(200);
    expect(exported.headers()["cache-control"]).toBe("no-store");
    expect(exported.headers()["content-disposition"]).toContain("attachment");
    expect(await exported.json()).toMatchObject({
        church: { id: church.id },
        identity: { name: "Data Subject" },
        notes: "Only this Church",
    });
    const page = await administrator.context.newPage();
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill("Export integration");
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    const integration = await playwright.request.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
        extraHTTPHeaders: { "x-api-key": key },
    });
    expect((await integration.get(url)).status()).toBe(200);
    const member = await newUserContext(browser, baseURL!);
    const memberId = await linkToChurch(api, church, member);
    expect((await member.context.request.get(url)).status()).toBe(403);
    const ministry = await (await api.post(`/api/v1/churches/${church.id}/ministries`, { data: { name: "Music" } })).json();
    expect((await api.post(`/api/v1/churches/${church.id}/ministries/${ministry.id}/leaders`, { data: { personId: memberId } })).ok()).toBe(
        true,
    );
    expect((await member.context.request.get(url)).status()).toBe(403);
    expect((await request.get(url)).status()).toBe(403);
    const outsider = await newUserContext(browser, baseURL!);
    expect((await outsider.context.request.get(url)).status()).toBe(404);
    const anonymous = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    expect((await anonymous.get(url)).status()).toBe(401);
    expect((await api.get(`/api/v1/churches/${church.id}/persons/unknown/export`)).status()).toBe(404);
    const history = await (await api.get(`/api/v1/churches/${church.id}/audit-logs?action=person.export&entityId=${person.id}`)).json();
    expect(history.pagination.total).toBe(2);
    await Promise.all([
        administrator.context.close(),
        member.context.close(),
        outsider.context.close(),
        integration.dispose(),
        anonymous.dispose(),
    ]);
});

import { expect, test } from "@playwright/test";
import { newUserContext } from "../setup/users";

// Robustness of the v1 API: idempotent retries, optimistic concurrency, scopes and CORS

test("Idempotency-Key replays the first response and rejects a different body", async ({ request }) => {
    const key = crypto.randomUUID();
    const data = { name: "Idempotent Person", email: `idempotent-${Date.now()}@example.com`, role: "user" };

    const first = await request.post("/api/v1/users", { data, headers: { "Idempotency-Key": key } });
    expect(first.status()).toBe(201);
    const created = await first.json();

    // A retry (e.g. after a timeout) returns the same result instead of inviting twice
    const retry = await request.post("/api/v1/users", { data, headers: { "Idempotency-Key": key } });
    expect(retry.status()).toBe(201);
    expect(retry.headers()["idempotent-replayed"]).toBe("true");
    expect(await retry.json()).toEqual(created);

    const reused = await request.post("/api/v1/users", {
        data: { ...data, name: "Someone Else" },
        headers: { "Idempotency-Key": key },
    });
    expect(reused.status()).toBe(422);
    expect((await reused.json()).error.code).toBe("IDEMPOTENCY_KEY_REUSED");
});

test("Idempotency-Key replays an answer without a body, and only for the same resource", async ({ request }) => {
    const invite = async (name: string) => {
        const data = { name, email: `${name.toLowerCase()}-${Date.now()}@example.com`, role: "user" };
        return (await (await request.post("/api/v1/users", { data })).json()) as { id: string };
    };
    const [first, second] = [await invite("First"), await invite("Second")];
    const headers = { "Idempotency-Key": crypto.randomUUID() };

    const data = { role: "admin" };
    expect((await request.patch(`/api/v1/users/${first.id}`, { data, headers })).status()).toBe(200);
    const other = await request.patch(`/api/v1/users/${second.id}`, { data, headers });
    expect(other.status()).toBe(422);
    expect(await (await request.get(`/api/v1/users/${second.id}`)).json()).toMatchObject({ role: "user" });
    // Not left an Instance administrator, who is e-mailed what concerns the Instance
    expect((await request.patch(`/api/v1/users/${first.id}`, { data: { role: "user" } })).status()).toBe(200);

    const upload = await request.post("/api/v1/uploads?fileName=note.txt", { data: "note", headers: { "Content-Type": "text/plain" } });
    const { id } = await upload.json();
    const removal = { headers: { "Idempotency-Key": crypto.randomUUID() } };
    expect((await request.delete(`/api/v1/uploads/${id}`, removal)).status()).toBe(204);
    const retry = await request.delete(`/api/v1/uploads/${id}`, removal);
    expect(retry.status()).toBe(204);
    expect(retry.headers()["idempotent-replayed"]).toBe("true");
});

test("If-Match with a stale ETag is rejected with 412", async ({ request, browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const { id } = await (await context.request.get("/api/v1/me")).json();
    await context.close();

    const read = await request.get(`/api/v1/users/${id}`);
    const etag = read.headers()["etag"];
    expect(etag).toMatch(/^"\d+"$/);

    // Someone else changes the user after our read...
    const other = await request.patch(`/api/v1/users/${id}`, { data: { role: "admin" }, headers: { "If-Match": etag } });
    expect(other.status()).toBe(200);
    expect(other.headers()["etag"]).not.toBe(etag);

    // ...so our update, based on the old version, must not overwrite it
    const stale = await request.patch(`/api/v1/users/${id}`, { data: { active: false }, headers: { "If-Match": etag } });
    expect(stale.status()).toBe(412);
    expect((await stale.json()).error.code).toBe("STALE_RESOURCE");
    expect(await (await request.get(`/api/v1/users/${id}`)).json()).toMatchObject({ role: "admin", active: true });
});

test("admins can't demote or deactivate themselves", async ({ request }) => {
    const { id } = await (await request.get("/api/v1/me")).json();

    for (const data of [{ role: "user" }, { active: false }]) {
        const response = await request.patch(`/api/v1/users/${id}`, { data });
        expect(response.status()).toBe(403);
        expect((await response.json()).error.code).toBe("SELF_CHANGE_NOT_ALLOWED");
    }
});

test("a read-only API key can read but not write", async ({ page, playwright, baseURL }) => {
    const name = `Read only ${Date.now()}`;
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Access").click();
    await page.getByRole("option", { name: "Read only" }).click();
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("row", { name })).toContainText("Read only");

    const integration = await playwright.request.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
        extraHTTPHeaders: { "x-api-key": key },
    });
    expect(await (await integration.get("/api/v1/me")).json()).toMatchObject({ scopes: ["read"] });
    expect((await integration.get("/api/v1/users")).status()).toBe(200);

    const write = await integration.post("/api/v1/users", {
        data: { name: "Blocked", email: `blocked-${Date.now()}@example.com`, role: "user" },
    });
    expect(write.status()).toBe(403);
    expect((await write.json()).error.code).toBe("INSUFFICIENT_SCOPE");
    await integration.dispose();
});

test.describe("CORS", () => {
    // playwright.config.ts starts the server with API_CORS_ORIGINS=http://allowed.example
    test("answers the preflight of an allowed origin only", async ({ playwright, baseURL }) => {
        const browserApp = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        const preflight = (origin: string) =>
            browserApp.fetch("/api/v1/users", {
                method: "OPTIONS",
                headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
            });

        const allowed = await preflight("http://allowed.example");
        expect(allowed.status()).toBe(204);
        expect(allowed.headers()["access-control-allow-origin"]).toBe("http://allowed.example");
        expect(allowed.headers()["access-control-allow-headers"]).toContain("Idempotency-Key");

        const denied = await preflight("http://evil.example");
        expect(denied.headers()["access-control-allow-origin"]).toBeUndefined();
        await browserApp.dispose();
    });
});

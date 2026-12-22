import { expect, test } from "@playwright/test";
import { countEmails, waitForEmail } from "../setup/mailpit";
import { newUserContext, signedInContext } from "../setup/users";
import { createReadKey } from "../setup/api-keys";

const reset = "/api/v1/auth/request-password-reset";
const change = "/api/v1/auth/change-password";
const signIn = "/api/v1/auth/sign-in";
const me = "/api/v1/me";
const expo = { "expo-origin": "advenia://", "x-skip-oauth-proxy": "true" };

test.use({ storageState: { cookies: [], origins: [] } });

test("Expo retries a lost recovery response and the web link resets the password just once", async ({
    browser,
    baseURL,
    page,
    request,
}) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const before = await (await context.request.get(me)).json();
    const headers = { ...expo, "Idempotency-Key": crypto.randomUUID() };
    expect((await request.post(reset, { headers, data: { email: "invalid" } })).status()).toBe(400);
    const unknown = await request.post(reset, { headers, data: { email: crypto.randomUUID() + "@example.com" } });
    expect(unknown.status()).toBe(204);
    const data = { email: user.email, redirectTo: "https://example.org/" };
    await page.goto("/forgot-password");
    await page.route(
        reset,
        async (route) => {
            const accepted = await route.fetch();
            expect(accepted.status()).toBe(204);
            await route.abort("connectionreset");
        },
        { times: 1 },
    );
    const lost = await page.evaluate(
        async ({ reset, headers, data }) => {
            try {
                await fetch(reset, {
                    method: "POST",
                    headers: { ...headers, "content-type": "application/json" },
                    body: JSON.stringify(data),
                });
                return false;
            } catch {
                return true;
            }
        },
        { reset, headers, data },
    );
    expect(lost).toBe(true);
    const retry = await request.post(reset, { headers, data });
    expect(retry.status()).toBe(unknown.status());
    expect(await retry.text()).toBe("");
    expect(retry.headers()["cache-control"]).toContain("no-store");
    await expect.poll(() => countEmails(user.email, /Reset your/), { timeout: 20000 }).toBe(2);
    const mail = await waitForEmail(user.email, { subject: /Reset your/ });
    await page.goto(mail.link!);
    await expect(page).toHaveURL(/\/reset-password\?token=/);
    const password = "replacement-password";
    await page.getByLabel("New password").fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page).toHaveURL("/sign-in");
    expect((await context.request.get(me)).status()).toBe(401);
    await page.goto(mail.link!);
    await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();
    expect((await request.post(signIn, { headers: expo, data: { email: user.email, password } })).status()).toBe(200);
    expect(await (await request.get(me)).json()).toMatchObject({ id: before.id, personId: before.personId });
    await context.close();
});

test("changing a password replaces only the caller's access and never replays credentials", async ({ browser, baseURL, request }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const other = await signedInContext(browser, baseURL!, user);
    const key = await createReadKey(await context.newPage());
    const headers = { ...expo, "Idempotency-Key": crypto.randomUUID() };
    const data = { currentPassword: user.password, newPassword: "changed-password", revokeOtherSessions: false };
    const api = context.request;
    const original = await (await api.get(me)).json();
    expect((await api.post(change, { headers: { ...headers, "x-api-key": key }, data })).status()).toBe(403);
    for (const invalid of [
        { newPassword: data.newPassword },
        { ...data, newPassword: "short" },
        { ...data, newPassword: "x".repeat(129) },
    ]) {
        expect((await api.post(change, { headers, data: invalid })).status()).toBe(400);
    }
    const wrong = await api.post(change, { headers, data: { ...data, currentPassword: "wrong" } });
    expect(wrong.status()).toBe(401);
    expect((await wrong.json()).error.code).toBe("INVALID_CREDENTIALS");
    expect((await other.request.get(me)).status()).toBe(200);
    const result = await api.post(change, { headers, data });
    expect(result.status()).toBe(200);
    expect(await result.json()).toEqual({ status: "authenticated" });
    expect(result.headers()["cache-control"]).toContain("no-store");
    expect(await (await api.get(me)).json()).toMatchObject({ id: original.id });
    expect((await api.post(change, { headers, data })).status()).toBe(401);
    expect(
        (await other.request.post(change, { headers, data: { currentPassword: data.newPassword, newPassword: user.password } })).status(),
    ).toBe(401);
    expect((await request.post(signIn, { headers: expo, data: user })).status()).toBe(401);
    expect((await request.post(signIn, { headers: expo, data: { ...user, password: data.newPassword } })).status()).toBe(200);
    await other.close();
    await context.close();
});

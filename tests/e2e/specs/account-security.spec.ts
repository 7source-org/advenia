import { expect, test } from "@playwright/test";
import { totp } from "../setup/totp";
import { newUserContext, signedInContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

test("two-factor authentication: turn on, sign in with the app code or a backup code, turn off", async ({ browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();

    // Turn on: password → QR code (+ key) → first code → backup codes
    await page.goto("/settings");
    await page.getByRole("button", { name: "Turn on" }).click();
    await page.getByRole("dialog").getByLabel("Current password").fill(user.password);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("img", { name: "QR code to set up the authenticator app" })).toBeVisible();
    const secret = await page.getByLabel("Can't scan? Enter this key").inputValue();
    await page.getByLabel("Code from the app").fill(totp(secret));
    await page.getByRole("dialog").getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByText("Two-factor authentication is on")).toBeVisible();
    const backupCodes = await page.getByRole("list", { name: "Backup codes" }).getByRole("listitem").allInnerTexts();
    expect(backupCodes.length).toBeGreaterThanOrEqual(8);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("On", { exact: true })).toBeVisible();

    const native = await browser.newContext({ baseURL, ...signedOut });
    const headers = { "expo-origin": "advenia://" };
    const pending = await native.request.post("/api/v1/auth/sign-in", { headers, data: user });
    expect(pending.status()).toBe(200);
    expect(await pending.json()).toEqual({ status: "secondFactorRequired" });
    expect((await native.cookies()).some((cookie) => cookie.name.endsWith(".two_factor"))).toBe(true);
    expect((await native.request.get("/api/v1/me", { headers })).status()).toBe(401);
    await native.close();

    // Sign in on another device: password, then the code from the app
    const other = await (await browser.newContext({ baseURL, ...signedOut })).newPage();
    await other.goto("/sign-in?callbackUrl=%2Fsettings");
    await other.getByLabel("Email").fill(user.email);
    await other.getByLabel("Password").fill(user.password);
    await other.getByRole("button", { name: "Sign in" }).click();
    await expect(other).toHaveURL(/\/two-factor\?callbackUrl=%2Fsettings/);
    expect((await other.request.get("/api/v1/me", { headers: { "expo-origin": "advenia://" } })).status()).toBe(401);
    await other.getByLabel("Authentication code").fill("000000");
    await other.getByRole("button", { name: "Verify" }).click();
    await expect(other.getByText("Invalid code. Try again.")).toBeVisible();
    await other.getByLabel("Authentication code").fill(totp(secret));
    await other.getByRole("button", { name: "Verify" }).click();
    await expect(other).toHaveURL("/settings");

    // A backup code works once
    const third = await (await browser.newContext({ baseURL, ...signedOut })).newPage();
    await third.goto("/sign-in");
    await third.getByLabel("Email").fill(user.email);
    await third.getByLabel("Password").fill(user.password);
    await third.getByRole("button", { name: "Sign in" }).click();
    await third.getByRole("button", { name: "Use a backup code instead" }).click();
    await third.getByLabel("Backup code").fill(backupCodes[0]);
    await third.getByRole("button", { name: "Verify" }).click();
    await expect(third).toHaveURL("/");

    // Turn off
    await page.getByRole("button", { name: "Turn off" }).click();
    await page.getByRole("dialog").getByLabel("Current password").fill(user.password);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Two-factor authentication is off")).toBeVisible();
    await context.close();
});

test("active sessions: see where you're signed in and sign other devices out", async ({ browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const phone = await signedInContext(browser, baseURL!, user, {
        userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    });
    const laptop = await signedInContext(browser, baseURL!, user);
    const page = await context.newPage();

    await page.goto("/settings");
    const sessions = page.getByRole("list").filter({ hasText: "This device" });
    await expect(sessions.getByRole("listitem")).toHaveCount(3);
    await expect(sessions.getByRole("listitem").filter({ hasText: "This device" })).toHaveCount(1);

    // One device
    await page.getByRole("button", { name: "Sign out Safari on iOS" }).click();
    await expect(page.getByText("Device signed out")).toBeVisible();
    expect((await phone.request.get("/api/v1/me", { headers: { "expo-origin": "advenia://" } })).status()).toBe(401);
    expect((await laptop.request.get("/api/v1/me")).status()).toBe(200);

    // Every other device
    await page.getByRole("button", { name: "Sign out all other devices" }).click();
    await expect(page.getByText("1 device signed out")).toBeVisible();
    expect((await laptop.request.get("/api/v1/me")).status()).toBe(401);
    expect((await context.request.get("/api/v1/me")).status()).toBe(200);
    await expect(sessions.getByRole("listitem")).toHaveCount(1);

    await Promise.all([context.close(), phone.close(), laptop.close()]);
});

test.describe("sessions API", () => {
    test("lists sessions and refuses API keys", async ({ request, playwright, baseURL, page }) => {
        const sessions = await (await request.get("/api/v1/me/sessions")).json();
        expect(sessions.filter((session: { current: boolean }) => session.current)).toHaveLength(1);
        const current = sessions.find((session: { current: boolean }) => session.current);
        expect((await (await request.delete(`/api/v1/me/sessions/${current.id}`)).json()).error.code).toBe("CURRENT_SESSION");

        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill(`Sessions ${Date.now()}`);
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const integration = await playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
        const viaKey = await integration.get("/api/v1/me/sessions");
        expect(viaKey.status()).toBe(403);
        expect((await viaKey.json()).error.code).toBe("SESSION_REQUIRED");
        await integration.dispose();
    });
});

test.describe("social sign-in", () => {
    test.use(signedOut);

    test("only configured providers are offered", async ({ page }) => {
        // The test server has no OAuth apps configured (AUTH_*_CLIENT_ID): no buttons, no separator
        await page.goto("/sign-in");
        await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
        await expect(page.getByRole("button", { name: /Continue with/ })).toHaveCount(0);
    });
});

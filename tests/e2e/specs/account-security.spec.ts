import { type Browser, expect, test } from "@playwright/test";
import { withoutConnection } from "../setup/lost-connection";
import { totp } from "../setup/totp";
import { newUserContext, signedInContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

async function enroll(browser: Browser, baseURL: string) {
    const { context, user } = await newUserContext(browser, baseURL);
    const page = await context.newPage();

    // Turn on: password → QR code (+ key) → first code → backup codes
    await page.goto("/settings");
    await page.getByRole("button", { name: "Turn on" }).click();
    await page.getByRole("dialog").getByLabel("Current password").fill(user.password);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("img", { name: "QR code to set up the authenticator app" })).toBeVisible();
    const secret = await page.getByLabel("Can’t scan? Enter this key").inputValue();
    await page.getByLabel("Code from the app").fill(totp(secret));
    await page.getByRole("dialog").getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByText("Two-factor authentication is on")).toBeVisible();
    const backupCodes = await page.getByRole("list", { name: "Backup codes" }).getByRole("listitem").allInnerTexts();
    expect(backupCodes.length).toBeGreaterThanOrEqual(8);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("On", { exact: true })).toBeVisible();

    return { context, user, page, secret, backupCodes };
}

test("Expo completes password challenges with either factor and opts into device trust", async ({ browser, baseURL }) => {
    const { context, user, secret, backupCodes } = await enroll(browser, baseURL!);
    await context.close();
    const native = await browser.newContext({ baseURL, ...signedOut });
    const headers = { "expo-origin": "advenia://", "Idempotency-Key": crypto.randomUUID() };
    const { request } = native;
    const endpoint = "/api/v1/auth/second-factor";
    const signIn = async () => (await request.post("/api/v1/auth/sign-in", { headers, data: user })).json();
    const verify = (data: object) => request.post(endpoint, { headers, data });
    const me = () => request.get("/api/v1/me", { headers });
    const signOut = async () => expect((await request.delete("/api/v1/me/sessions/current", { headers })).status()).toBe(204);
    const pending = { status: "secondFactorRequired" };
    const authenticated = { status: "authenticated" };
    const backup = { method: "backupCode", code: backupCodes[0], trustDevice: true };
    const missing = await verify(backup);
    expect(missing.status()).toBe(401);
    expect((await missing.json()).error.code).toBe("INVALID_SECOND_FACTOR_CHALLENGE");
    expect(missing.headers()["cache-control"]).toContain("no-store");
    expect(await signIn()).toEqual(pending);
    expect((await native.cookies()).some((cookie) => cookie.name.endsWith(".two_factor"))).toBe(true);
    expect((await verify({ ...backup, trustDevice: "false" })).status()).toBe(400);
    const wrong = await verify({ ...backup, code: "unused-invalid-code" });
    expect(wrong.status()).toBe(401);
    expect((await wrong.json()).error.code).toBe("INVALID_SECOND_FACTOR_CODE");
    expect((await me()).status()).toBe(401);
    const result = await verify({ method: "totp", code: totp(secret), trustDevice: false });
    expect(result.status()).toBe(200);
    expect(result.headers()["cache-control"]).toContain("no-store");
    expect(await result.json()).toEqual(authenticated);
    expect((await native.cookies()).some((cookie) => cookie.name.endsWith(".two_factor"))).toBe(false);
    expect((await (await me()).json()).email).toBe(user.email);
    await signOut();
    expect(await signIn()).toEqual(pending);
    expect(await (await verify(backup)).json()).toEqual(authenticated);
    expect((await (await me()).json()).email).toBe(user.email);
    await signOut();
    expect(await signIn()).toEqual(authenticated);
    await native.close();

    const fresh = await browser.newContext({ baseURL, ...signedOut });
    expect(await (await fresh.request.post("/api/v1/auth/sign-in", { headers, data: user })).json()).toEqual(pending);
    expect((await fresh.request.post(endpoint, { headers, data: backup })).status()).toBe(401);
    expect((await fresh.request.get("/api/v1/me", { headers })).status()).toBe(401);
    await fresh.close();
});

test("two-factor authentication: turn on, sign in with the app code or a backup code, turn off", async ({ browser, baseURL }) => {
    const { context, user, page, secret, backupCodes } = await enroll(browser, baseURL!);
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
    await expect(other.getByText("Invalid code. Check the time of your phone and try again.")).toBeVisible();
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

    // Turn off: a wrong password and a lost connection leave the dialog usable, and what was typed in it
    await page.getByRole("button", { name: "Turn off" }).click();
    const password = page.getByRole("dialog").getByLabel("Current password");
    await password.fill("not-the-password");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(password).toHaveAccessibleDescription("The current password is incorrect");
    await expect(password).toBeFocused();
    await password.fill(user.password);
    await withoutConnection(page, () => page.getByRole("button", { name: "Continue" }).click());
    await expect(password).toHaveValue(user.password);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Two-factor authentication is off")).toBeVisible();
    await context.close();
});

test("a wrong backup code keeps the sign-in; an expired challenge or too many wrong codes end it", async ({ browser, baseURL }) => {
    const { context, user, backupCodes } = await enroll(browser, baseURL!);
    await context.close();
    const device = await browser.newContext({ baseURL, ...signedOut });
    const page = await device.newPage();
    const challenge = async () => {
        await page.goto("/sign-in");
        await page.getByLabel("Email").fill(user.email);
        await page.getByLabel("Password").fill(user.password);
        await page.getByRole("button", { name: "Sign in" }).click();
        await page.getByRole("button", { name: "Use a backup code instead" }).click();
    };
    const verify = async (code: string) => {
        await page.getByLabel("Backup code").fill(code);
        const answered = page.waitForResponse("**/api/auth/two-factor/verify-backup-code");
        await page.getByRole("button", { name: "Verify" }).click();
        return (await answered).status();
    };

    await challenge();
    expect(await verify("wrong-codes")).toBe(401);
    await expect(page.getByText("This backup code is wrong or was already used. Try another one.")).toBeVisible();
    await expect(page).toHaveURL(/\/two-factor/);
    await verify(backupCodes[0]!);
    await expect(page).toHaveURL("/");

    // The challenge lives in a cookie: without it, as after its ten minutes, it is over
    await device.clearCookies();
    await challenge();
    await device.clearCookies({ name: /two_factor/ });
    await verify(backupCodes[1]!);
    await expect(page.getByRole("alert").filter({ hasText: "The sign-in expired. Sign in again." })).toBeVisible();
    await expect(page).toHaveURL("/sign-in");

    await challenge();
    for (let attempt = 1; attempt <= 5; attempt++) expect(await verify("wrong-codes")).toBe(401);
    await expect(page).toHaveURL(/\/two-factor/);
    expect(await verify("wrong-codes")).toBe(400);
    await expect(page.getByText("Too many wrong codes. Sign in again.")).toBeVisible();
    await expect(page).toHaveURL("/sign-in");
    await device.close();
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

test("changing the password removes revoked sessions from the list without a reload", async ({ browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const other = await signedInContext(browser, baseURL!, user);
    const page = await context.newPage();

    await page.goto("/settings");
    const sessions = page.getByRole("list").filter({ hasText: "This device" });
    await expect(sessions.getByRole("listitem")).toHaveCount(2);

    const nextPassword = `${user.password}-next`;
    await page.getByLabel("Current password").fill(user.password);
    await page.getByLabel("New password", { exact: true }).fill(nextPassword);
    await page.getByLabel("Confirm new password").fill(nextPassword);
    await page.getByRole("button", { name: "Change password" }).click();

    await expect(page.getByText("Password changed")).toBeVisible();
    await expect(sessions.getByRole("listitem")).toHaveCount(1);
    expect((await other.request.get("/api/v1/me")).status()).toBe(401);

    await Promise.all([context.close(), other.close()]);
});

test("account data buttons do not touch each other and wrap at 390 px", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/settings");
    const links = [
        page.getByRole("link", { name: "My Churches" }),
        page.getByRole("link", { name: "Print my data" }),
        page.getByRole("link", { name: "Download my data" }),
    ];
    const boxes = await Promise.all(links.map((link) => link.boundingBox()));
    for (const box of boxes) {
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    }
    // Every pair is either separated horizontally or wrapped onto a different row with a vertical gap
    for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i]!;
            const b = boxes[j]!;
            const horizontalGap = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
            const verticalGap = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
            expect(Math.max(horizontalGap, verticalGap)).toBeGreaterThanOrEqual(6);
        }
    }
    await context.close();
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

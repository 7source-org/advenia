import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import { E2E_USER } from "../setup/accounts";
import { churchRunByNewLogin, unique } from "../setup/churches";
import { holdScripts } from "../setup/hold-scripts";
import { waitForEmail } from "../setup/mailpit";
import { totp } from "../setup/totp";
import { newUserContext } from "../setup/users";

// Signing in, signing up and choosing a password: what is typed early is kept, and every refusal leaves a way on
test.use({ storageState: { cookies: [], origins: [] } });

/** An Invitation from a Church run by a new login: the path of its link. */
async function invitationFor(email: string, admin: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(admin, browser, baseURL);
    const people = `/api/v1/churches/${church.id}/persons`;
    const api = administrator.context.request;
    const registered = await api.post(people, { data: { name: "Rosa", email, language: "en" } });
    expect(registered.status()).toBe(201);
    const sent = await api.post(`${people}/${(await registered.json()).id}/invitation`, { data: { asChurchAdministrator: false } });
    expect(sent.status()).toBe(201);
    const { link } = await waitForEmail(email, { subject: /invited you to/ });
    await administrator.context.close();
    return { church, path: new URL(link!).pathname };
}

/** The Instance administrator's requests: these tests are signed out */
const asAdmin = (browser: Browser, baseURL: string) => browser.newContext({ baseURL, storageState: "tests/e2e/.auth/usuario.json" });

async function signIn(page: Page, { email, password }: { email: string; password: string }) {
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("typed before the page is interactive", () => {
    test("the e-mail and the password of the sign-in are kept and sent", async ({ page }) => {
        const release = await holdScripts(page);
        await page.goto("/sign-in?callbackUrl=%2Fsettings", { waitUntil: "commit" });
        await page.getByLabel("Email").fill(E2E_USER.email);
        await page.getByLabel("Password").fill(E2E_USER.password);
        release();
        await page.waitForLoadState("load");
        await expect(async () => {
            await page.getByRole("button", { name: "Sign in" }).click({ timeout: 1000 });
            await expect(page).toHaveURL("/settings", { timeout: 5000 });
        }).toPass();
    });

    // In another time zone the Invitation renders once more as soon as it is interactive, with the date in that zone
    for (const timezoneId of ["UTC", "America/Sao_Paulo"]) {
        test(`the first password of an Invitation is kept while the second is typed (${timezoneId})`, async ({ browser, baseURL }) => {
            const admin = await asAdmin(browser, baseURL!);
            const { church, path } = await invitationFor(`early-${unique()}@example.com`, admin.request, browser, baseURL!);
            const context = await browser.newContext({ baseURL, timezoneId, storageState: { cookies: [], origins: [] } });
            const page = await context.newPage();
            const release = await holdScripts(page);
            await page.goto(path, { waitUntil: "commit" });
            await page.getByLabel("Choose a password").fill("a-long-password");
            const rendered = timezoneId === "UTC" ? null : page.waitForResponse((answer) => "rsc" in answer.request().headers());
            release();
            await rendered;
            // "Decline" asks only once the page is interactive
            await expect(async () => {
                await page.getByRole("button", { name: "Decline" }).click({ timeout: 1000 });
                await expect(page.getByRole("alertdialog")).toBeVisible({ timeout: 1000 });
            }).toPass();
            await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();

            await page.getByLabel("Confirm password").fill("a-long-password");
            await expect(page.getByLabel("Choose a password")).toHaveValue("a-long-password");
            await page.getByRole("button", { name: "Accept and sign in" }).click();
            await expect(page).toHaveURL(new RegExp(`/${church.slug}$`));
            await Promise.all([context.close(), admin.close()]);
        });
    }
});

// The browser alone would send the form to the page's own address, which comes back empty and says nothing
test("sending before the page is interactive neither reloads it nor loses the passwords", async ({ browser, baseURL }) => {
    const admin = await asAdmin(browser, baseURL!);
    const { church, path } = await invitationFor(`sent-early-${unique()}@example.com`, admin.request, browser, baseURL!);
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    const release = await holdScripts(page);
    const documents: string[] = [];
    page.on("request", (request) => request.isNavigationRequest() && documents.push(request.method()));
    await page.goto(path, { waitUntil: "commit" });
    await page.getByLabel("Choose a password").fill("a-long-password");
    await page.getByLabel("Confirm password").fill("a-long-password");
    await page.getByLabel("Confirm password").press("Enter");
    release();

    await page.getByRole("button", { name: "Accept and sign in" }).click();
    await expect(page).toHaveURL(new RegExp(`/${church.slug}$`));
    expect(documents).toEqual(["GET"]);
    await Promise.all([context.close(), admin.close()]);
});

test("from an Invitation, an expired second step says so and the way back ends at the Invitation", async ({ browser, baseURL, page }) => {
    const invitee = await newUserContext(browser, baseURL!);
    const headers = { Origin: baseURL! };
    const enabled = await invitee.context.request.post("/api/auth/two-factor/enable", {
        headers,
        data: { password: invitee.user.password },
    });
    const secret = new URL((await enabled.json()).totpURI).searchParams.get("secret")!;
    const verified = await invitee.context.request.post("/api/auth/two-factor/verify-totp", { headers, data: { code: totp(secret) } });
    expect(verified.status()).toBe(200);
    const admin = await asAdmin(browser, baseURL!);
    const { path } = await invitationFor(invitee.user.email, admin.request, browser, baseURL!);

    await page.goto(path);
    await page.getByRole("link", { name: "Sign in to accept" }).click();
    await signIn(page, invitee.user);
    await expect(page.getByLabel("Authentication code")).toBeFocused();
    await page.context().clearCookies({ name: /two_factor/ });
    await page.getByLabel("Authentication code").fill(totp(secret));
    await page.getByRole("button", { name: "Verify" }).click();

    const expired = page.getByRole("alert").filter({ hasText: "The sign-in expired. Sign in again." });
    await expect(expired).toBeVisible();
    await expect(page).toHaveURL(`/sign-in?callbackUrl=${encodeURIComponent(path)}`);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await expect(expired).toHaveCount(0);

    await signIn(page, invitee.user);
    const code = totp(secret);
    await page.getByLabel("Authentication code").fill(`${code.slice(0, 3)} ${code.slice(3)}`);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole("button", { name: "Accept", exact: true })).toBeVisible();
    await Promise.all([invitee.context.close(), admin.close()]);
});

test("signing up with an e-mail in use offers to sign in, and signing up ends at the destination", async ({ page }) => {
    await page.goto("/sign-in?callbackUrl=%2Fsettings");
    await page.getByRole("link", { name: "Sign up" }).click();
    await expect(page).toHaveURL("/sign-up?callbackUrl=%2Fsettings");
    await page.getByLabel("Name").fill("Rosa");
    await page.getByLabel("Email").fill(E2E_USER.email);
    await page.getByLabel("Password", { exact: true }).fill("a-long-password");
    await page.getByLabel("Confirm password").fill("a-long-password");
    await page.getByRole("button", { name: "Sign up" }).click();

    const email = page.getByLabel("Email");
    await expect(email).toHaveAccessibleDescription("An account with this email already exists");
    await expect(email).toBeFocused();
    await expect(page.getByRole("link", { name: "Sign in with that email" })).toHaveAttribute("href", "/sign-in?callbackUrl=%2Fsettings");

    await email.fill(`rosa-${unique()}@example.com`);
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL("/settings");
});

test("a password link survives a server error, and closes only when it was used", async ({ page, browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    await context.close();
    await page.goto("/forgot-password?callbackUrl=%2Finvitation%2Fa-token");
    await page.getByLabel("Email").fill(user.email);
    await page.getByRole("button", { name: "Send link" }).click();
    const { link, Text: text } = await waitForEmail(user.email, { subject: /password/i });
    expect(`${link} ${text}`).not.toContain("a-token");

    await page.goto(link!);
    await page.getByLabel("New password").fill("another-long-password");
    await page.getByLabel("Confirm password").fill("another-long-password");
    await page.route("**/api/auth/reset-password", (route) => route.fulfill({ status: 500, json: {} }));
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Internal error, please try again later" })).toBeVisible();
    await page.unroute("**/api/auth/reset-password");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page).toHaveURL("/sign-in");

    await page.goto(link!);
    await expect(page.getByText("This link is invalid or has expired. Request a new one to choose your password.")).toBeVisible();
});

test("an expired confirmation link explains itself; a cancelled provider says nothing; neither comes back with a reload", async ({
    page,
}) => {
    const alert = page.locator("form").getByRole("alert");
    await page.goto("/sign-in?error=TOKEN_EXPIRED");
    await expect(alert).toHaveText(
        "This confirmation link has expired. Sign in with your email and password and we’ll send you a new one.",
    );
    await expect(page).toHaveURL("/sign-in");
    await expect(alert).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expect(alert).toHaveCount(0);

    await page.goto("/sign-in?callbackUrl=%2Fsettings&error=access_denied");
    await expect(page).toHaveURL("/sign-in?callbackUrl=%2Fsettings");
    await expect(alert).toHaveCount(0);
});

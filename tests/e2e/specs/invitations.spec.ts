import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import { churchRunByNewLogin, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

/**
 * A Church run by a new login, and a Person without a login it registered and invited (to `email` when given, such as
 * an existing login's): the e-mail's link and token.
 */
async function invitedPerson(
    request: APIRequestContext,
    browser: Browser,
    baseURL: string,
    asChurchAdministrator = false,
    invitee?: string,
) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const id = unique();
    const email = invitee ?? `invitee-${id}@example.com`;
    const name = `Rosa ${id}`;
    const api = administrator.context.request;
    const registered = await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name, email, language: "en" } });
    expect(registered.status()).toBe(201);
    const person = await registered.json();
    const sent = await api.post(`/api/v1/churches/${church.id}/persons/${person.id}/invitation`, { data: { asChurchAdministrator } });
    expect(sent.status()).toBe(201);
    const { link } = await waitForEmail(email, { subject: /invited you to/ });
    const path = new URL(link!).pathname;
    return { church, administrator, person, email, name, path, token: path.slice(path.lastIndexOf("/") + 1) };
}

/** The invitee's browser: signed out, whoever runs the test. */
const inviteePage = async (browser: Browser) => (await browser.newContext(signedOut)).newPage();

test.describe("Invitations (UI)", () => {
    test("an invitee without a login chooses a password and lands signed in on the Church", async ({ request, browser, baseURL }) => {
        const { church, administrator, person, email, name, path } = await invitedPerson(request, browser, baseURL!, true);
        const page = await inviteePage(browser);

        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1, name: `Join ${church.name} on Advenia` })).toBeVisible();
        await expect(page.getByText(`${administrator.user.name} invited you to ${church.name}.`)).toBeVisible();
        await expect(page.getByText(email)).toBeVisible();

        // The passwords must match
        await page.getByLabel("Choose a password").fill("a-long-password");
        await page.getByLabel("Confirm password").fill("another-password");
        await page.getByRole("button", { name: "Accept and sign in" }).click();
        await expect(page.getByText("Passwords do not match")).toBeVisible();

        await page.getByLabel("Confirm password").fill("a-long-password");
        await page.getByRole("button", { name: "Accept and sign in" }).click();
        await expect(page).toHaveURL(new RegExp(`/${church.slug}$`));

        // Signed in as the new login, made from what the Church registered, "as Church administrator" applied
        const me = await (await page.request.get("/api/v1/me")).json();
        expect(me).toMatchObject({ name, email, personId: person.id });
        const read = await administrator.context.request.get(`/api/v1/churches/${church.id}/persons/${person.id}`);
        expect(await read.json()).toMatchObject({ hasLogin: true, churchAdministrator: true, invitation: null });

        // The link is used up
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1, name: "This invitation link isn’t valid" })).toBeVisible();
    });

    test("an invitee declines, and the Church's administrators see it declined", async ({ request, browser, baseURL }) => {
        const { church, administrator, person, path } = await invitedPerson(request, browser, baseURL!);
        const page = await inviteePage(browser);

        await page.goto(path);
        // A click before the page is interactive opens nothing: it is repeated until the dialog is there
        const dialog = page.getByRole("alertdialog");
        await expect(async () => {
            if (!(await dialog.isVisible())) await page.getByRole("button", { name: "Decline" }).click();
            await expect(dialog).toBeVisible({ timeout: 2000 });
        }).toPass();
        await dialog.getByRole("button", { name: "Decline" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Invitation declined" })).toBeFocused();

        const read = await administrator.context.request.get(`/api/v1/churches/${church.id}/persons/${person.id}`);
        expect((await read.json()).invitation).toMatchObject({ state: "declined" });
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1, name: "This invitation link isn’t valid" })).toBeVisible();
    });

    test("an invitee with a login signs out of another account, signs in, accepts and lands on the Church as themselves", async ({
        request,
        browser,
        baseURL,
    }) => {
        const invitee = await newUserContext(browser, baseURL!, {}, "Rosa Own Name");
        const other = await newUserContext(browser, baseURL!);
        const { church, administrator, person, path } = await invitedPerson(request, browser, baseURL!, true, invitee.user.email);
        const page = await other.context.newPage();

        // Another account signed in on the browser: sign out first
        await page.goto(path);
        await expect(page.getByText(`You’re signed in as ${other.user.email}.`)).toBeVisible();
        await page.getByRole("button", { name: "Sign out" }).click();

        // Signed out: sign in as that e-mail, back to the link
        await expect(page.getByText(`${invitee.user.email} already has a login.`)).toBeVisible();
        await page.getByRole("link", { name: "Sign in to accept" }).click();
        await page.getByLabel("Email").fill(invitee.user.email);
        await page.getByLabel("Password").fill(invitee.user.password);
        await page.getByRole("button", { name: "Sign in" }).click();
        await expect(page).toHaveURL(new RegExp(`${path}$`));

        await page.getByRole("button", { name: "Accept", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`/${church.slug}$`));

        // The login's own identity, now one of the Church's administrators; the Church's Person is gone
        const me = await (await page.request.get("/api/v1/me")).json();
        expect(me).toMatchObject({ name: "Rosa Own Name", email: invitee.user.email });
        const api = administrator.context.request;
        const merged = await api.get(`/api/v1/churches/${church.id}/persons/${me.personId}`);
        expect(await merged.json()).toMatchObject({ name: "Rosa Own Name", hasLogin: true, churchAdministrator: true });
        expect((await api.get(`/api/v1/churches/${church.id}/persons/${person.id}`)).status()).toBe(404);
        await Promise.all([invitee.context.close(), other.context.close()]);
    });

    test("an invitee with a login declines, merging nothing", async ({ request, browser, baseURL }) => {
        const invitee = await newUserContext(browser, baseURL!);
        const { church, administrator, person, path } = await invitedPerson(request, browser, baseURL!, false, invitee.user.email);
        const page = await invitee.context.newPage();

        await page.goto(path);
        await expect(page.getByRole("button", { name: "Accept", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Decline" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Decline" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Invitation declined" })).toBeFocused();

        const read = await administrator.context.request.get(`/api/v1/churches/${church.id}/persons/${person.id}`);
        expect(await read.json()).toMatchObject({ hasLogin: false, invitation: { state: "declined" } });
        await invitee.context.close();
    });

    test("only the case that chooses a password downloads the form, and accepting stays busy until the Church arrives", async ({
        request,
        browser,
        baseURL,
    }) => {
        /** Whether what the page downloaded has the form's library, by an option name that no build renames */
        const downloadedForm = async (page: Page) => {
            await page.evaluate(() => new Promise<void>((resolve) => requestIdleCallback(() => resolve())));
            const scripts = await page.evaluate(() =>
                performance
                    .getEntriesByType("resource")
                    .map(({ name }) => name)
                    .filter((name) => new URL(name).pathname.endsWith(".js")),
            );
            expect(scripts.length).toBeGreaterThan(0);
            const sources = await Promise.all(scripts.map(async (url) => (await page.request.get(url)).text()));
            return sources.some((source) => source.includes("shouldUseNativeValidation"));
        };

        const withoutLogin = await invitedPerson(request, browser, baseURL!);
        const choosing = await inviteePage(browser);
        await choosing.goto(withoutLogin.path);
        await expect(choosing.getByLabel("Choose a password")).toBeVisible();
        expect(await downloadedForm(choosing)).toBe(true);

        const invitee = await newUserContext(browser, baseURL!);
        const other = await newUserContext(browser, baseURL!);
        const { church, path } = await invitedPerson(request, browser, baseURL!, false, invitee.user.email);
        const [accepting, switching, signingIn] = [
            await invitee.context.newPage(),
            await other.context.newPage(),
            await inviteePage(browser),
        ];
        await signingIn.goto(path);
        await expect(signingIn.getByRole("link", { name: "Sign in to accept" })).toBeVisible();
        await switching.goto(path);
        await expect(switching.getByRole("button", { name: "Sign out" })).toBeVisible();
        expect(await downloadedForm(switching)).toBe(false);
        await accepting.goto(path);
        const accept = accepting.getByRole("button", { name: "Accept", exact: true });
        await expect(accept).toBeVisible();
        expect(await downloadedForm(accepting)).toBe(false);

        // The Church's page is held back: the answer already came, and the Invitation is still on the screen
        let arrive = () => {};
        const held = new Promise<void>((resolve) => (arrive = resolve));
        await accepting.route(new RegExp(`/${church.slug}(\\?|$)`), async (route) => {
            await held;
            await route.continue();
        });
        const asked = accepting.waitForRequest(new RegExp(`/${church.slug}(\\?|$)`));
        await accept.click();
        await asked;
        await expect(accepting.getByText(`Welcome to ${church.name}!`)).toBeVisible();
        await expect(accepting.getByRole("button", { name: "Accepting…" })).toHaveAttribute("aria-busy", "true");
        await expect(accepting.getByRole("button", { name: "Decline" })).toBeDisabled();
        arrive();
        await expect(accepting).toHaveURL(new RegExp(`/${church.slug}$`));
        await Promise.all([invitee, other].map(({ context }) => context.close()));
    });

    test("an unknown link says so", async ({ browser }) => {
        const page = await inviteePage(browser);
        await page.goto("/invitation/no-such-token");
        await expect(page.getByRole("heading", { level: 1, name: "This invitation link isn’t valid" })).toBeVisible();
    });
});

test.describe("Invitations API", () => {
    test("reads, accepts with a session in the body and the cookie, and refuses API keys", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator, person, email, name, token } = await invitedPerson(request, browser, baseURL!);
        const app = await playwright.request.newContext({ baseURL, ...signedOut });

        const read = await app.get(`/api/v1/invitations/${token}`);
        expect(read.status()).toBe(200);
        expect(await read.json()).toEqual({
            churchName: church.name,
            notice: null,
            minor: false,
            inviterName: administrator.user.name,
            name,
            email,
            hasLogin: false,
            expiresAt: expect.any(String),
        });
        expect((await app.get("/api/v1/invitations/no-such-token")).status()).toBe(404);

        // Never with an API key, even the Church administrator's
        const page = await administrator.context.newPage();
        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill("Onboarding");
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const withKey = await playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
        const refused = await withKey.post(`/api/v1/invitations/${token}/accept`, { data: { password: "a-long-password" } });
        expect(refused.status()).toBe(403);
        expect((await refused.json()).error.code).toBe("SESSION_REQUIRED");
        expect((await withKey.post(`/api/v1/invitations/${token}/decline`)).status()).toBe(403);
        const badKey = await playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": "sk_invalid" } });
        expect((await badKey.post(`/api/v1/invitations/${token}/decline`)).status()).toBe(401);

        // A password is required, at least 8 characters
        const missing = await app.post(`/api/v1/invitations/${token}/accept`, { data: {} });
        expect(missing.status()).toBe(400);
        expect((await missing.json()).error.code).toBe("PASSWORD_REQUIRED");
        expect((await app.post(`/api/v1/invitations/${token}/accept`, { data: { password: "short" } })).status()).toBe(400);

        // Accepting answers as a sign-in: the session's token in the body, its cookie on the response
        const accepted = await app.post(`/api/v1/invitations/${token}/accept`, { data: { password: "a-long-password" } });
        expect(accepted.status()).toBe(200);
        const body = await accepted.json();
        expect(body).toEqual({
            token: expect.any(String),
            personId: person.id,
            user: { id: expect.any(String), name, email },
            church: { id: church.id, slug: church.slug },
        });
        expect(accepted.headers()["set-cookie"]).toContain("session_token");
        const me = await app.get("/api/v1/me");
        expect(await me.json()).toMatchObject({ email, personId: person.id });

        // Used up
        expect((await app.get(`/api/v1/invitations/${token}`)).status()).toBe(404);
        const again = await app.post(`/api/v1/invitations/${token}/accept`, { data: { password: "a-long-password" } });
        expect((await again.json()).error.code).toBe("INVITATION_NOT_FOUND");
        await Promise.all([app.dispose(), withKey.dispose(), badKey.dispose()]);
    });

    test("an existing login accepts from its own session, merging the Church's Person", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const invitee = await newUserContext(browser, baseURL!);
        const { church, administrator, person, token } = await invitedPerson(request, browser, baseURL!, false, invitee.user.email);
        const app = await playwright.request.newContext({ baseURL, ...signedOut });

        expect(await (await app.get(`/api/v1/invitations/${token}`)).json()).toMatchObject({ hasLogin: true });
        // Without that login's session: refused, password or not
        const anonymous = await app.post(`/api/v1/invitations/${token}/accept`, { data: { password: "a-long-password" } });
        expect(anonymous.status()).toBe(403);
        expect((await anonymous.json()).error.code).toBe("INVITATION_SIGN_IN_REQUIRED");
        const another = await administrator.context.request.post(`/api/v1/invitations/${token}/accept`, { data: {} });
        expect((await another.json()).error.code).toBe("INVITATION_SIGN_IN_REQUIRED");

        const own = invitee.context.request;
        const { personId } = await (await own.get("/api/v1/me")).json();
        const accepted = await own.post(`/api/v1/invitations/${token}/accept`, { data: {} });
        expect(accepted.status()).toBe(200);
        expect(await accepted.json()).toEqual({
            token: null,
            personId,
            user: { id: expect.any(String), name: invitee.user.name, email: invitee.user.email },
            church: { id: church.id, slug: church.slug },
        });
        const api = administrator.context.request;
        expect((await api.get(`/api/v1/churches/${church.id}/persons/${person.id}`)).status()).toBe(404);
        expect((await api.get(`/api/v1/churches/${church.id}/persons/${personId}`)).status()).toBe(200);
        expect((await app.get(`/api/v1/invitations/${token}`)).status()).toBe(404);
        await Promise.all([app.dispose(), invitee.context.close()]);
    });

    test("declines with the token alone", async ({ request, browser, baseURL, playwright }) => {
        const { church, administrator, person, token } = await invitedPerson(request, browser, baseURL!);
        const app = await playwright.request.newContext({ baseURL, ...signedOut });

        expect((await app.post(`/api/v1/invitations/${token}/decline`)).status()).toBe(204);

        const read = await administrator.context.request.get(`/api/v1/churches/${church.id}/persons/${person.id}`);
        expect((await read.json()).invitation).toMatchObject({ state: "declined" });
        expect((await app.post(`/api/v1/invitations/${token}/decline`)).status()).toBe(404);
        await app.dispose();
    });
});

test("An Invitation shows the privacy notice and contact and acceptance gives consent", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    await api.patch(`/api/v1/churches/${church.id}`, {
        data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } },
    });
    await api.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: {} });
    const invitee = await newUserContext(browser, baseURL!);
    const created = await api.post(`/api/v1/churches/${church.id}/persons`, {
        data: { name: invitee.user.name, email: invitee.user.email, invite: true },
    });
    expect(created.status()).toBe(201);
    const person = await created.json();
    const message = await waitForEmail(invitee.user.email, { subject: /invited you/ });
    const token = new URL(message.link!).pathname.split("/").at(-1)!;
    const details = await invitee.context.request.get(`/api/v1/invitations/${token}?language=en`);
    expect(await details.json()).toMatchObject({ notice: { version: 1, dataProtectionContact: { name: "Privacy desk" } }, minor: false });
    const page = await invitee.context.newPage();
    await page.goto(`/invitation/${token}`);
    await expect(page.getByText("Privacy desk", { exact: true })).toBeVisible();
    await page.getByText("Read the Church’s privacy notice", { exact: true }).click();
    await expect(page.getByText(/By accepting, you consent/)).toBeVisible();
    await page
        .getByRole("button", { name: /Accept/ })
        .first()
        .click();
    await expect(page).toHaveURL(new RegExp(`/${church.slug}$`));
    const me = await (await invitee.context.request.get("/api/v1/me")).json();
    const joined = await (await api.get(`/api/v1/churches/${church.id}/persons/${me.personId}`)).json();
    expect(joined.consent).toMatchObject({ state: "given", channel: "invitation", version: 1 });
    expect((await api.get(`/api/v1/churches/${church.id}/persons/${person.id}`)).status()).toBe(404);
    await invitee.context.close();
    await administrator.context.close();
});

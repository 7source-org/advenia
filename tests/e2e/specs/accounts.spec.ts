import { expect, test } from "@playwright/test";
import { E2E_USER } from "../setup/accounts";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, createChurchRunBy, linkToChurch } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { startWebhookReceiver } from "../setup/webhook-receiver";
import { newUserContext, signedInContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };
/** The Users page finds no one by name or e-mail in its address: a login just created is among the newest. */
const NEWEST_USERS = "/users?sort=createdAt:desc&pageSize=100";

test("forgot password: the e-mailed link lets the user choose a new password", async ({ browser, baseURL }) => {
    const { context: owner, user } = await newUserContext(browser, baseURL!);
    await owner.close();
    const page = await (await browser.newContext({ baseURL, ...signedOut })).newPage();

    await page.goto("/sign-in");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page).toHaveURL("/forgot-password"); // the sign-in form also has an "Email" field
    await page.getByLabel("Email").fill(user.email);
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText(`If an account exists for ${user.email}`)).toBeVisible();

    const email = await waitForEmail(user.email, { subject: /Reset your/ });
    await page.goto(email.link!); // Better Auth validates the token and redirects to /reset-password?token=...
    await expect(page.getByText("Choose a new password", { exact: true }).first()).toBeVisible();
    await page.getByLabel("New password").fill("brand-new-password");
    await page.getByLabel("Confirm password").fill("brand-new-password");
    await page.getByRole("button", { name: "Save password" }).click();

    await expect(page).toHaveURL("/sign-in");
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Password").fill("brand-new-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL("/");
});

test("a password link opened where its own login is signed in shows the form and the account, then ends its sessions", async ({
    browser,
    baseURL,
}) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    await context.request.post("/api/auth/request-password-reset", {
        data: { email: user.email, redirectTo: "/reset-password" },
        headers: { Origin: baseURL! },
    });
    const page = await context.newPage();
    await page.goto((await waitForEmail(user.email, { subject: /Reset your/ })).link!);
    await expect(page).toHaveURL(/\/reset-password\?token=/);
    await expect(page.getByText(`You’re signed in as ${user.email}.`)).toBeVisible();
    await expectAccessible(page);
    await page.getByLabel("New password").fill("brand-new-password");
    await page.getByLabel("Confirm password").fill("brand-new-password");
    await page.getByRole("button", { name: "Save password" }).click();

    await expect(page).toHaveURL("/sign-in");
    await expect(page.getByText("Password saved. Sign in with your new password.")).toBeVisible();
    expect((await context.request.get("/api/v1/me")).status()).toBe(401);
    await context.close();
});

test("a password link opened where another login is signed in changes only the link's login", async ({ browser, baseURL }) => {
    const owner = await newUserContext(browser, baseURL!);
    const other = await newUserContext(browser, baseURL!);
    await owner.context.request.post("/api/auth/request-password-reset", {
        data: { email: owner.user.email, redirectTo: "/reset-password" },
        headers: { Origin: baseURL! },
    });
    const { link } = await waitForEmail(owner.user.email, { subject: /Reset your/ });
    const page = await other.context.newPage();
    await page.goto(link!);
    await expect(page.getByText(`You’re signed in as ${other.user.email}.`)).toBeVisible();
    // The token alone does not say whose password it changes
    await expect(page.getByText(owner.user.email)).toHaveCount(0);
    await page.getByLabel("New password").fill("brand-new-password");
    await page.getByLabel("Confirm password").fill("brand-new-password");
    await page.getByRole("button", { name: "Save password" }).click();

    await expect(page.getByText(`Password saved. You’re still signed in as ${other.user.email}.`)).toBeVisible();
    await expect(page).toHaveURL("/");
    expect((await other.context.request.get("/api/v1/me")).status()).toBe(200);
    expect((await owner.context.request.get("/api/v1/me")).status()).toBe(401);
    const renewed = await signedInContext(browser, baseURL!, { ...owner.user, password: "brand-new-password" });

    // The link is spent: a new one can be asked for without signing out
    await page.goto(link!);
    await expect(page.getByText("This link is invalid or has expired. Request a new one to choose your password.")).toBeVisible();
    await page.getByRole("link", { name: "Request a new link" }).click();
    await expect(page.getByRole("button", { name: "Send link" })).toBeVisible();
    await Promise.all([owner.context.close(), other.context.close(), renewed.close()]);
});

test("a refused request for a password link says how long to wait; a sent one can be repeated or corrected", async ({
    browser,
    baseURL,
}) => {
    const { context: owner, user } = await newUserContext(browser, baseURL!);
    await owner.close();
    const visitor = await browser.newContext({ baseURL, ...signedOut });
    const page = await visitor.newPage();
    // The test server has its rate limits off: the limiter's own answer, as password-auth's service test meets it
    const endpoint = "**/api/auth/request-password-reset";
    await page.route(endpoint, (route) =>
        route.fulfill({ status: 429, headers: { "X-Retry-After": "42" }, json: { message: "Too many requests. Please try again later." } }),
    );
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(user.email);
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText("Too many requests, so no link was sent. Try again in 42 seconds.")).toBeVisible();
    await expect(page.getByText(/on its way/)).toHaveCount(0);
    await page.unroute(endpoint);

    // Unknown and known addresses get the same answer
    const unknown = `nobody-${Date.now()}@example.com`;
    await page.getByLabel("Email").fill(unknown);
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText(`If an account exists for ${unknown}, a link is on its way. Check your inbox.`)).toBeVisible();
    await page.getByRole("button", { name: "Use another email" }).click();
    await expect(page.getByLabel("Email")).toBeFocused();
    await page.getByLabel("Email").fill(user.email);
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText(`If an account exists for ${user.email}, a link is on its way. Check your inbox.`)).toBeVisible();
    await expectAccessible(page);
    const first = await waitForEmail(user.email, { subject: /Reset your/ });
    await page.getByRole("button", { name: "Send again" }).click();
    await expect(page.getByText("Asked again. If the account exists, a new link is on its way.")).toBeVisible();
    await expect.poll(async () => (await waitForEmail(user.email, { subject: /Reset your/ })).link).not.toBe(first.link);
    await visitor.close();
});

test("an invited user sets a password from the e-mail and signs in", async ({ page, browser, baseURL }) => {
    const email = `invited-${Date.now()}@example.com`;

    await page.goto("/users");
    await page.getByRole("button", { name: "Invite user" }).click();
    await page.getByLabel("Name").fill("Invited Person");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByText(`Invitation sent to ${email}`)).toBeVisible();

    const invite = await waitForEmail(email, { subject: /invited/ });
    const invitee = await (await browser.newContext({ baseURL, ...signedOut })).newPage();
    await invitee.goto(invite.link!);
    await expect(invitee.getByText("Set your password")).toBeVisible();
    await invitee.getByLabel("New password").fill("invited-password");
    await invitee.getByLabel("Confirm password").fill("invited-password");
    await invitee.getByRole("button", { name: "Save password" }).click();

    await expect(invitee).toHaveURL("/sign-in");
    await invitee.getByLabel("Email").fill(email);
    await invitee.getByLabel("Password").fill("invited-password");
    await invitee.getByRole("button", { name: "Sign in" }).click();
    // Invited from the Users screen, they belong to no Church yet
    await expect(invitee.getByRole("heading", { name: "You’re not in a Church yet" })).toBeVisible();
});

test("a deactivated user is signed out and can't sign in until reactivated", async ({ page, browser, baseURL }) => {
    const { context: victim, user } = await newUserContext(browser, baseURL!);
    const me = await (await victim.request.get("/api/v1/me")).json();

    await page.goto(NEWEST_USERS);
    const row = page.getByRole("row", { name: user.email });
    const actions = row.getByRole("button", { name: `Actions for ${user.name}` });
    await actions.click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").press("Escape");
    await expect(actions).toBeFocused();
    await actions.click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
    await expect(page.getByText("User updated")).toBeVisible();
    await expect(row).toContainText("Inactive");
    await expect(actions).toBeFocused();

    // The existing session stopped working
    expect((await victim.request.get("/api/v1/me")).status()).toBe(401);

    const signIn = await (await browser.newContext({ baseURL, ...signedOut })).newPage();
    await signIn.goto("/sign-in");
    await signIn.getByLabel("Email").fill(user.email);
    await signIn.getByLabel("Password").fill(user.password);
    await signIn.getByRole("button", { name: "Sign in" }).click();
    await expect(signIn.getByText("This account is deactivated")).toBeVisible();

    // Reactivate through the API (same service as the screen)
    const reactivated = await page.request.patch(`/api/v1/users/${me.id}`, { data: { active: true } });
    expect(await reactivated.json()).toMatchObject({ active: true });
    await victim.close();
});

test("the Users table and its actions send only the fields shown", async ({ page, browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const html = await (await page.request.get(NEWEST_USERS)).text();
    expect(html).toContain(user.email);
    expect(html).not.toContain("emailVerified");

    await page.goto(NEWEST_USERS);
    const row = page.getByRole("row", { name: user.email });
    await row.getByRole("button", { name: `Actions for ${user.name}` }).click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();
    const answered = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/users"));
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
    const answer = await (await answered).text();
    expect(answer).toContain(user.email);
    expect(answer).not.toContain("emailVerified");
    await context.close();
});

test("an Instance administrator names another one from the users screen, who then operates the Instance", async ({
    page,
    browser,
    baseURL,
}) => {
    const { context, user } = await newUserContext(browser, baseURL!);

    await page.goto(NEWEST_USERS);
    const row = page.getByRole("row", { name: new RegExp(user.email) });
    await row.getByRole("button", { name: `Actions for ${user.name}` }).click();
    await page.getByRole("menuitem", { name: "Name Instance administrator" }).click();
    const promoteDialog = page.getByRole("alertdialog", { name: `Make ${user.name} an Instance administrator?` });
    await expect(promoteDialog).toBeVisible();
    await promoteDialog.getByRole("button", { name: "Name Instance administrator" }).click();
    await expect(page.getByText("User updated")).toBeVisible();
    await expect(row).toContainText("Instance administrator");

    // Linked to no Church, the new Instance administrator lands on the Church list and has the Instance's menu
    const named = await context.newPage();
    await named.goto("/");
    await expect(named).toHaveURL("/churches");
    await expect(named.getByRole("link", { name: "Users", exact: true })).toBeVisible();

    await row.getByRole("button", { name: `Actions for ${user.name}` }).click();
    await page.getByRole("menuitem", { name: "Remove Instance administrator" }).click();
    const demoteDialog = page.getByRole("alertdialog", { name: `Remove ${user.name} as Instance administrator?` });
    await expect(demoteDialog).toBeVisible();
    await demoteDialog.getByRole("button", { name: "Remove Instance administrator" }).click();
    await expect(row).not.toContainText("Instance administrator");
    await context.close();
});

test.describe("regular users", () => {
    test.use(signedOut);

    test("don't see the users area and get 403 from its API", async ({ page }) => {
        await page.goto("/sign-in");
        await page.getByLabel("Email").fill(E2E_USER.email);
        await page.getByLabel("Password").fill(E2E_USER.password);
        await page.getByRole("button", { name: "Sign in" }).click();
        await expect(page).toHaveURL("/");

        await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0);
        const response = await page.goto("/users");
        expect(response?.status()).toBe(404);

        const api = await page.request.get("/api/v1/users");
        expect(api.status()).toBe(403);
        expect((await api.json()).error.code).toBe("FORBIDDEN");
    });
});

test("change password in settings", async ({ browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();

    await page.goto("/settings");
    await page.getByLabel("Current password").fill("wrong-password");
    await page.getByLabel("New password", { exact: true }).fill("changed-password");
    await page.getByLabel("Confirm new password").fill("changed-password");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("The current password is incorrect")).toBeVisible();

    await page.getByLabel("Current password").fill(user.password);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Password changed")).toBeVisible();

    const check = await (
        await browser.newContext({ baseURL, ...signedOut })
    ).request.post("/api/auth/sign-in/email", {
        data: { email: user.email, password: "changed-password" },
        headers: { Origin: baseURL! },
    });
    expect(check.ok()).toBe(true);
    await context.close();
});

test.describe("own identity", () => {
    test("the Profile card keeps the person's own name, phone and birth date", async ({ browser, baseURL }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();

        await page.goto("/settings");
        await expect(page.getByLabel("E-mail", { exact: true })).toHaveValue(user.email);
        await page.getByLabel("Name", { exact: true }).fill("Bruno Lima");
        // No Church yet: the phone is typed with its country code
        await page.getByLabel("Phone (optional)").fill("+254 712 345678");
        await page.getByLabel("Birth date (optional)").fill("1990-05-17");
        await page.getByRole("button", { name: "Save profile" }).click();
        await expect(page.getByText("Profile saved")).toBeVisible();

        await page.reload();
        await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Bruno Lima");
        await expect(page.getByLabel("Birth date (optional)")).toHaveValue("1990-05-17");
        const me = await (await context.request.get("/api/v1/me")).json();
        expect(me).toMatchObject({ name: "Bruno Lima", phone: "+254712345678", birthDate: "1990-05-17" });

        // A wrong phone is refused on its field
        await page.getByLabel("Phone (optional)").fill("12");
        await page.getByRole("button", { name: "Save profile" }).click();
        await expect(page.getByText("This phone number isn’t valid")).toBeVisible();
        await context.close();
    });

    test("the e-mail changes after the old address confirms and the new one verifies", async ({ browser, baseURL }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();
        // A verified address confirms the change before anything reaches the new one
        await context.request.post("/api/auth/send-verification-email", { data: { email: user.email }, headers: { Origin: baseURL! } });
        await page.goto((await waitForEmail(user.email, { subject: /Confirm your e-mail/ })).link!);

        const newEmail = `changed-${Date.now()}@example.com`;
        await page.goto("/settings");
        await page.getByRole("button", { name: "Change", exact: true }).click();
        await page.getByLabel("New e-mail").fill(newEmail);
        await page.getByRole("button", { name: "Send link" }).click();
        await expect(page.getByText(`If the address can be used, we sent a link to ${user.email}`)).toBeVisible();
        await page.getByRole("button", { name: "Done" }).click();

        await page.goto((await waitForEmail(user.email, { subject: /Confirm the change/ })).link!);
        await expect(page).toHaveURL(/\/settings/);
        await expect(page.getByLabel("E-mail", { exact: true })).toHaveValue(user.email);

        await page.goto((await waitForEmail(newEmail, { subject: /Verify your new/ })).link!);
        await expect(page).toHaveURL(/\/settings/);
        await expect(page.getByLabel("E-mail", { exact: true })).toHaveValue(newEmail);
        await context.close();
    });

    test("an e-mail another Person of one of the person's Churches uses is refused, naming the Church", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const taken = `maria-${Date.now()}@example.com`;
        const registered = await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
            data: { name: "Maria Souza", email: taken },
        });
        expect(registered.status()).toBe(201);

        const refused = await administrator.context.request.post("/api/v1/me/email", { data: { email: taken } });
        expect(refused.status()).toBe(409);
        expect((await refused.json()).error).toMatchObject({ code: "EMAIL_TAKEN", details: { church: church.name } });

        const page = await administrator.context.newPage();
        await page.goto("/settings");
        await page.getByRole("button", { name: "Change", exact: true }).click();
        await page.getByLabel("New e-mail").fill(taken);
        await page.getByRole("button", { name: "Send link" }).click();
        await expect(page.getByText(`Another person of ${church.name} uses this e-mail. Talk to its administrator.`)).toBeVisible();
        await administrator.context.close();
    });

    test("the API changes the profile and starts the e-mail change only from a session", async ({ browser, baseURL, playwright }) => {
        const { context, user } = await newUserContext(browser, baseURL!);

        const patched = await context.request.patch("/api/v1/me", { data: { name: "Carla Dias", phone: "+5511988887777" } });
        expect(patched.status()).toBe(200);
        expect(await patched.json()).toMatchObject({ name: "Carla Dias", phone: "+5511988887777", email: user.email });
        const cleared = await context.request.patch("/api/v1/me", { data: { phone: null } });
        expect(await cleared.json()).toMatchObject({ name: "Carla Dias", phone: null });
        const invalid = await context.request.patch("/api/v1/me", { data: { birthDate: "2999-01-01" } });
        expect(invalid.status()).toBe(400);
        expect((await invalid.json()).error.code).toBe("BIRTH_DATE_INVALID");

        // A sign-up's address isn't verified: it is verified first, then the change is asked for again
        const newEmail = `api-${Date.now()}@example.com`;
        const unverified = await context.request.post("/api/v1/me/email", { data: { email: newEmail } });
        expect(unverified.status()).toBe(409);
        expect((await unverified.json()).error.code).toBe("EMAIL_NOT_VERIFIED");
        await context.request.get((await waitForEmail(user.email, { subject: /Confirm your e-mail/ })).link!);
        const started = await context.request.post("/api/v1/me/email", { data: { email: newEmail } });
        expect(started.status()).toBe(202);
        expect(await started.json()).toEqual({ status: "pending" });
        expect((await context.request.post("/api/v1/me/email", { data: { email: "not-an-email" } })).status()).toBe(400);

        const signedOutApi = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await signedOutApi.patch("/api/v1/me", { data: { name: "X" } })).status()).toBe(401);
        expect((await signedOutApi.post("/api/v1/me/email", { data: { email: "x@example.com" } })).status()).toBe(401);

        // An API key edits the profile but never moves the account
        const page = await context.newPage();
        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill("Profile sync");
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const api = await playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
        expect((await api.patch("/api/v1/me", { data: { name: "Carla Souza" } })).status()).toBe(200);
        const refused = await api.post("/api/v1/me/email", { data: { email: "x@example.com" } });
        expect(refused.status()).toBe(403);
        expect((await refused.json()).error.code).toBe("SESSION_REQUIRED");
        await Promise.all([api.dispose(), signedOutApi.dispose(), context.close()]);
    });
});

test.describe("account deletion", () => {
    test("is refused, naming the Church, while the person is its last active administrator", async ({ request, browser, baseURL }) => {
        const login = await newUserContext(browser, baseURL!);
        const church = await createChurchRunBy(request, login);

        const refused = await login.context.request.delete("/api/v1/me", { data: { confirmEmail: login.user.email } });
        expect(refused.status()).toBe(409);
        expect((await refused.json()).error).toMatchObject({ code: "LAST_CHURCH_ADMINISTRATOR", details: { churches: [church.name] } });

        const page = await login.context.newPage();
        await page.goto("/settings");
        await page.getByRole("button", { name: "Delete my account" }).click();
        await page.getByRole("dialog").getByLabel("Your e-mail").fill(login.user.email);
        await page.getByRole("dialog").getByRole("button", { name: "Delete forever" }).click();
        await expect(
            page.getByText(`You are the last active administrator of ${church.name}: name another administrator there first`),
        ).toBeVisible();
        expect((await login.context.request.get("/api/v1/me")).status()).toBe(200);
        await login.context.close();
    });

    test("the export shows what each Church keeps, and deleting tells every Church's webhooks", async ({ request, browser, baseURL }) => {
        const receiver = await startWebhookReceiver();
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const hooked = await api.post(`${base}/webhooks`, { data: { url: receiver.url, events: ["person.removed", "person.updated"] } });
        expect(hooked.status()).toBe(201);
        const endpoint = await hooked.json();
        const member = await newUserContext(browser, baseURL!);
        const personId = await linkToChurch(api, church, member);
        const edited = await api.patch(`${base}/persons/${personId}`, {
            data: { churchOffice: "Deacon", guest: true, guestFrom: "Kisumu" },
        });
        expect(edited.status()).toBe(200);
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        expect((await api.post(`${base}/ministries/${music.id}/people`, { data: { personId } })).status()).toBe(201);

        const exported = await (await member.context.request.get("/api/v1/me/export")).json();
        expect(exported.links).toMatchObject([
            {
                church: { id: church.id },
                link: { churchOffice: "Deacon", guest: true, guestFrom: "Kisumu" },
                ministries: [{ id: music.id, name: "Music", serving: true }],
            },
        ]);

        expect((await member.context.request.delete("/api/v1/me", { data: { confirmEmail: member.user.email } })).status()).toBe(204);

        const removed = await receiver.waitFor((webhook) => webhook.payload.type === "person.removed");
        expect(removed.payload).toMatchObject({ churchId: church.id, data: { personId, churchId: church.id } });
        expect((await api.get(`${base}/persons/${personId}`)).status()).toBe(404);
        expect((await (await api.get(`${base}/ministries/${music.id}/people`)).json()).data).toEqual([]);
        // The deliveries that named the person are erased: only the order to erase them is left
        const deliveries = await (await api.get(`${base}/webhooks/${endpoint.id}/deliveries`)).json();
        expect(deliveries.data.map(({ eventType }: { eventType: string }) => eventType)).toEqual(["person.removed"]);
        await Promise.all([receiver.close(), administrator.context.close(), member.context.close()]);
    });
});

test("My Churches keeps inactive Links visible, exports each block and lets the person revoke and leave", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const personId = await linkToChurch(administrator.context.request, church, member);
    const api = administrator.context.request;
    await api.patch(`/api/v1/churches/${church.id}`, {
        data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } },
    });
    await api.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: {} });
    await api.patch(`/api/v1/churches/${church.id}/persons/${personId}`, { data: { notes: "My Church notes" } });
    const other = await churchRunByNewLogin(request, browser, baseURL!);
    const otherId = await linkToChurch(other.administrator.context.request, other.church, member);
    await other.administrator.context.request.patch(`/api/v1/churches/${other.church.id}/persons/${otherId}`, { data: { active: false } });
    const own = member.context.request;
    const list = await own.get("/api/v1/me/churches");
    expect(list.status()).toBe(200);
    expect((await list.json()).pagination.total).toBe(2);
    const detail = await own.get(`/api/v1/me/churches/${church.id}`);
    expect(detail.headers()["cache-control"]).toBe("no-store");
    expect(await detail.json()).toMatchObject({
        data: { notes: "My Church notes" },
        actions: { answerConsent: true, revokeConsent: false, leave: true },
    });
    const exported = await own.get("/api/v1/me/export");
    expect(exported.status()).toBe(200);
    expect((await exported.json()).links).toHaveLength(2);
    const page = await member.context.newPage();
    await page.goto("/settings");
    await page.getByRole("link", { name: "My Churches", exact: true }).click();
    await expect(page.getByRole("heading", { name: "My Churches", exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Inactive", exact: true })).toBeVisible();
    await page.getByRole("link", { name: church.name, exact: true }).click();
    await expect(page.getByText("My Church notes", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Consent", exact: true }).click();
    await expect(page.getByRole("button", { name: "Revoke consent", exact: true })).toBeVisible();
    await page.goto("/settings/export");
    await expect(page.getByRole("heading", { name: other.church.name, exact: true })).toBeVisible();
    await expect(page.getByText("My Church notes", { exact: true })).toBeVisible();
    await page.goto(`/settings/churches/${church.id}`);
    await page.getByRole("button", { name: "Revoke consent", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(
        page.getByText("Your consent was revoked. Your Link is inactive and your data stays until removal.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Revoke consent", exact: true })).toHaveCount(0);
    expect((await (await own.get(`/api/v1/me/churches/${church.id}`)).json()).data.consent.state).toBe("revoked");
    await page.getByRole("button", { name: "Leave this Church", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Leave this Church", exact: true })).toBeDisabled();
    await dialog.getByRole("textbox").fill(church.name);
    await dialog.getByRole("button", { name: "Leave this Church", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/churches$/);
    expect((await own.get(`/api/v1/me/churches/${church.id}`)).status()).toBe(404);
    await other.administrator.context.request.patch(`/api/v1/churches/${other.church.id}/persons/${otherId}`, {
        data: { guardian: { name: "Guardian", email: "guardian@example.com" } },
    });
    await page.goto(`/settings/churches/${other.church.id}`);
    await expect(page.getByText("Consent is with your Guardian. You can read your data here.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Leave this Church", exact: true })).toHaveCount(0);
    await Promise.all([administrator.context.close(), other.administrator.context.close(), member.context.close()]);
});

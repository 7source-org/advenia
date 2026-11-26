import { expect, test } from "@playwright/test";
import { E2E_USER } from "../setup/accounts";
import { waitForEmail } from "../setup/mailpit";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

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
    await expect(invitee.getByRole("heading", { name: "You're not in a Church yet" })).toBeVisible();
});

test("a deactivated user is signed out and can't sign in until reactivated", async ({ page, browser, baseURL }) => {
    const { context: victim, user } = await newUserContext(browser, baseURL!);
    const me = await (await victim.request.get("/api/v1/me")).json();

    await page.goto(`/users?search=${encodeURIComponent(user.email)}`);
    await page.getByRole("button", { name: `Actions for ${user.name}` }).click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
    await expect(page.getByText("User updated")).toBeVisible();
    await expect(page.getByRole("row", { name: user.email })).toContainText("Inactive");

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

test("an Instance administrator names another one from the users screen, who then operates the Instance", async ({
    page,
    browser,
    baseURL,
}) => {
    const { context, user } = await newUserContext(browser, baseURL!);

    await page.goto(`/users?search=${encodeURIComponent(user.email)}`);
    const row = page.getByRole("row", { name: new RegExp(user.email) });
    await row.getByRole("button", { name: `Actions for ${user.name}` }).click();
    await page.getByRole("menuitem", { name: "Name Instance administrator" }).click();
    await expect(page.getByText("User updated")).toBeVisible();
    await expect(row).toContainText("Instance administrator");

    // Linked to no Church, the new Instance administrator lands on the Church list and has the Instance's menu
    const named = await context.newPage();
    await named.goto("/");
    await expect(named).toHaveURL("/churches");
    await expect(named.getByRole("link", { name: "Users", exact: true })).toBeVisible();

    await row.getByRole("button", { name: `Actions for ${user.name}` }).click();
    await page.getByRole("menuitem", { name: "Remove Instance administrator" }).click();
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

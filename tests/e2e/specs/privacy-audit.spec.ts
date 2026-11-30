import { expect, test } from "@playwright/test";
import { ADMIN } from "../setup/accounts";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

test("users download their data and can delete their account", async ({ browser, baseURL, request }) => {
    const login = await newUserContext(browser, baseURL!);
    const { context, user } = login;
    const { id } = await (await context.request.get("/api/v1/me")).json();
    // The person helps run one Church and was linked to another (then lost access to it)
    const { church: runs, administrator: coAdministrator } = await churchRunByNewLogin(request, browser, baseURL!);
    await linkToChurch(coAdministrator.context.request, runs, login, { asChurchAdministrator: true });
    await coAdministrator.context.close();
    const { church: left, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const personId = await linkToChurch(administrator.context.request, left, login);
    const deactivated = await administrator.context.request.patch(`/api/v1/churches/${left.id}/persons/${personId}`, {
        data: { active: false },
    });
    expect(deactivated.status()).toBe(200);
    await administrator.context.close();
    const page = await context.newPage();
    await page.goto("/settings");

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download my data" }).click()]);
    expect(download.suggestedFilename()).toMatch(/^my-data-\d{4}-\d{2}-\d{2}\.json$/);
    const exported = JSON.parse(await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString()));
    expect(exported.user).toMatchObject({ id, email: user.email });
    expect(exported.sessions.length).toBeGreaterThan(0);
    expect(exported.activity.map((entry: { action: string }) => entry.action)).toContain("user.create");
    expect(exported.links).toEqual(
        expect.arrayContaining([
            expect.objectContaining({
                church: expect.objectContaining({ id: runs.id, name: runs.name }),
                link: expect.objectContaining({ churchAdministrator: true, active: true }),
            }),
            expect.objectContaining({
                church: expect.objectContaining({ id: left.id, name: left.name }),
                link: expect.objectContaining({ churchAdministrator: false, active: false }),
            }),
        ]),
    );
    expect(exported.links).toHaveLength(2);

    await page.getByRole("button", { name: "Delete my account" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Delete forever" })).toBeDisabled();
    await dialog.getByLabel("Your e-mail").fill(user.email);
    await dialog.getByRole("button", { name: "Delete forever" }).click();
    await expect(page).toHaveURL("/sign-in");

    // Gone: the session no longer works and the admin can't find the user
    expect((await context.request.get("/api/v1/me")).status()).toBe(401);
    expect((await request.get(`/api/v1/users/${id}`)).status()).toBe(404);

    // The audit log keeps the record, without resolving to a person
    const audit = await (await request.get(`/api/v1/audit-logs?action=user.delete&entityId=${id}`)).json();
    expect(audit.data).toHaveLength(1);
    expect(audit.data[0].user).toEqual({ id, name: null, email: null });
    await context.close();
});

test.describe("account deletion API", () => {
    test("requires a session, the right e-mail, and never removes the last admin", async ({ browser, baseURL, playwright, request }) => {
        const login = await newUserContext(browser, baseURL!);
        const { context, user } = login;
        const mismatch = await context.request.delete("/api/v1/me", { data: { confirmEmail: "someone-else@example.com" } });
        expect((await mismatch.json()).error.code).toBe("EMAIL_CONFIRMATION_MISMATCH");

        // With an API key (even a write one) the account can't be deleted
        const page = await context.newPage();
        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill("Deletion attempt");
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const integration = await playwright.request.newContext({
            baseURL,
            storageState: { cookies: [], origins: [] },
            extraHTTPHeaders: { "x-api-key": key },
        });
        const viaKey = await integration.delete("/api/v1/me", { data: { confirmEmail: user.email } });
        expect(viaKey.status()).toBe(403);
        expect((await viaKey.json()).error.code).toBe("SESSION_REQUIRED");
        await Promise.all([integration.dispose(), context.close()]);

        // The admin of the tests may not be the last one (sample users), so only check the rule is wired when it is
        const admins = await (await request.get("/api/v1/users?role=admin&pageSize=100")).json();
        const activeAdmins = admins.data.filter((admin: { active: boolean }) => admin.active);
        if (activeAdmins.length === 1) {
            const lastAdmin = await request.delete("/api/v1/me", { data: { confirmEmail: ADMIN.email } });
            expect((await lastAdmin.json()).error.code).toBe("LAST_ADMIN");
        }
    });
});

test("the audit log lists who did what, filtered by action", async ({ page, browser, baseURL }) => {
    const login = await newUserContext(browser, baseURL!);
    const { context, user } = login;
    await context.close();

    await page.goto("/");
    await page.getByRole("link", { name: "Audit log", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
    await page.getByLabel("Filter by action").fill("user.create");
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page).toHaveURL(/action=user\.create/);
    await expect(page.getByRole("row", { name: user.email }).first()).toContainText("user.create");
});

test("regular users can't read the audit log", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    expect((await context.request.get("/api/v1/audit-logs")).status()).toBe(403);
    expect((await (await context.newPage()).goto("/audit-log"))?.status()).toBe(404);
    await context.close();
});

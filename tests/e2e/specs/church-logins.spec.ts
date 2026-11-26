import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { kenyaChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

/** A Church run by a new login (the first administrator), and that login's browser context. */
async function runChurch(request: APIRequestContext, browser: Browser, baseURL: string) {
    const admin = await newUserContext(browser, baseURL);
    const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique(), admin.user.email) })).json();
    return { church, admin };
}

/** A brand-new Instance administrator (never the shared admin: naming themselves would change where it lands). */
async function newInstanceAdministrator(request: APIRequestContext, browser: Browser, baseURL: string) {
    const created = await newUserContext(browser, baseURL);
    const me = await (await created.context.request.get("/api/v1/me")).json();
    const user = await (await request.get(`/api/v1/users/${me.id}`)).json();
    expect(
        (
            await request.patch(`/api/v1/users/${me.id}`, {
                data: { role: "admin" },
                headers: { "If-Match": `"${Date.parse(user.updatedAt)}"` },
            })
        ).status(),
    ).toBe(200);
    return created;
}

test.describe("Church logins (UI)", () => {
    test("a Church administrator gives access, names an administrator and deactivates access", async ({ request, browser, baseURL }) => {
        const { church, admin } = await runChurch(request, browser, baseURL!);
        const bruno = await newUserContext(browser, baseURL!);
        const page = await admin.context.newPage();

        await page.goto(`/${church.slug}`);
        await page.getByRole("link", { name: "Church logins" }).click();
        await expect(page).toHaveURL(`/${church.slug}/users`);
        await expect(page.getByRole("heading", { name: "People with access", level: 1 })).toBeVisible();

        // The only administrator can't step down
        const own = page.getByRole("row", { name: new RegExp(admin.user.email) });
        await own.getByRole("button", { name: /^Actions for/ }).click();
        await page.getByRole("menuitem", { name: "Remove Church administrator" }).click();
        await expect(page.getByText("The Church needs at least one active administrator: name another one first")).toBeVisible();

        await page.getByRole("button", { name: "Give access" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("E-mail").fill(bruno.user.email);
        await dialog.getByRole("button", { name: "Give access" }).click();
        await expect(page.getByText(`${bruno.user.email} now has access`)).toBeVisible();

        const row = page.getByRole("row", { name: new RegExp(bruno.user.email) });
        await expect(row).toContainText("No role");
        await row.getByRole("button", { name: /^Actions for/ }).click();
        await page.getByRole("menuitem", { name: "Name Church administrator" }).click();
        await expect(page.getByText("Access updated")).toBeVisible();
        await expect(row).toContainText("Church administrator");

        const brunoPage = await bruno.context.newPage();
        await brunoPage.goto(`/${church.slug}/users`);
        await expect(brunoPage.getByRole("heading", { name: "People with access", level: 1 })).toBeVisible();

        await row.getByRole("button", { name: /^Actions for/ }).click();
        await page.getByRole("menuitem", { name: "Deactivate access" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate access" }).click();
        await expect(page.getByText("Access updated").last()).toBeVisible();
        await expect(row).toContainText("Deactivated");
        await expect(row).toContainText("No role");
        expect((await brunoPage.goto(`/${church.slug}`))?.status()).toBe(404);

        await admin.context.close();
        await bruno.context.close();
    });

    test("an Instance administrator sees a Church read-only and names themselves its administrator", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, admin } = await runChurch(request, browser, baseURL!);
        const instance = await newInstanceAdministrator(request, browser, baseURL!);
        const page = await instance.context.newPage();

        await page.goto(`/${church.slug}/users`);
        const banner = page.getByRole("complementary", { name: "Read-only view" });
        await expect(banner).toContainText("you can see it, but not run it");
        await expect(page.getByRole("button", { name: "Give access" })).toHaveCount(0);

        await banner.getByRole("button", { name: "Name myself administrator" }).click();
        await expect(page.getByText("You're now one of this Church's administrators")).toBeVisible();
        await expect(banner).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Give access" })).toBeVisible();

        // The Church sees it, as its own kind of act
        const adminPage = await admin.context.newPage();
        await adminPage.goto(`/${church.slug}/audit-log?action=church.administrator-self-name`);
        await expect(adminPage.getByRole("row", { name: /church\.administrator-self-name/ })).toContainText(instance.user.email);

        await admin.context.close();
        await instance.context.close();
    });
});

test.describe("Church logins API", () => {
    test("gives access, changes roles with optimistic concurrency and keeps an administrator", async ({ request, browser, baseURL }) => {
        const { church, admin } = await runChurch(request, browser, baseURL!);
        const bruno = await newUserContext(browser, baseURL!);
        const api = admin.context.request;
        const me = await (await api.get("/api/v1/me")).json();

        const invited = await api.post(`/api/v1/churches/${church.id}/users`, { data: { email: bruno.user.email } });
        expect(invited.status()).toBe(201);
        const login = await invited.json();
        expect(login).toMatchObject({ email: bruno.user.email, churchAdministrator: false, active: true });
        expect(
            (await (await api.post(`/api/v1/churches/${church.id}/users`, { data: { email: bruno.user.email } })).json()).error.code,
        ).toBe("CHURCH_LOGIN_EXISTS");
        expect((await api.post(`/api/v1/churches/${church.id}/users`, { data: { email: "not-an-email" } })).status()).toBe(400);

        const list = await (await api.get(`/api/v1/churches/${church.id}/users?search=${encodeURIComponent(bruno.user.email)}`)).json();
        expect(list).toMatchObject({ data: [{ id: login.id }], pagination: { total: 1 } });

        const last = await api.patch(`/api/v1/churches/${church.id}/users/${me.id}`, { data: { churchAdministrator: false } });
        expect(last.status()).toBe(409);
        expect((await last.json()).error.code).toBe("LAST_CHURCH_ADMINISTRATOR");

        const etag = (await api.get(`/api/v1/churches/${church.id}/users/${login.id}`)).headers().etag!;
        const named = await api.patch(`/api/v1/churches/${church.id}/users/${login.id}`, {
            data: { churchAdministrator: true },
            headers: { "If-Match": etag },
        });
        expect(named.status()).toBe(200);
        expect(await named.json()).toMatchObject({ churchAdministrator: true });
        const stale = await api.patch(`/api/v1/churches/${church.id}/users/${login.id}`, {
            data: { active: false },
            headers: { "If-Match": etag },
        });
        expect(stale.status()).toBe(412);

        // Another administrator now exists: the first one may step down
        expect((await api.patch(`/api/v1/churches/${church.id}/users/${me.id}`, { data: { churchAdministrator: false } })).status()).toBe(
            200,
        );
        await admin.context.close();
        await bruno.context.close();
    });

    test("is forbidden to a member, not found for a stranger and requires credentials", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, admin } = await runChurch(request, browser, baseURL!);
        const member = await newUserContext(browser, baseURL!);
        await admin.context.request.post(`/api/v1/churches/${church.id}/users`, { data: { email: member.user.email } });
        const stranger = await newUserContext(browser, baseURL!);

        expect((await member.context.request.get(`/api/v1/churches/${church.id}/users`)).status()).toBe(403);
        expect(
            (await member.context.request.post(`/api/v1/churches/${church.id}/users`, { data: { email: "x@example.com" } })).status(),
        ).toBe(403);
        const hidden = await stranger.context.request.get(`/api/v1/churches/${church.id}/users`);
        expect(hidden.status()).toBe(404);
        expect((await hidden.json()).error.code).toBe("CHURCH_NOT_FOUND");

        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.get(`/api/v1/churches/${church.id}/users`)).status()).toBe(401);
        await anonymous.dispose();
        for (const { context } of [admin, member, stranger]) await context.close();
    });
});

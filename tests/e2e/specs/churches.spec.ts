import { type APIRequestContext, expect, test } from "@playwright/test";
import { CHURCH } from "../setup/accounts";
import { waitForEmail } from "../setup/mailpit";
import { newUserContext, signedInContext } from "../setup/users";

const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const signedOut = { storageState: { cookies: [], origins: [] } };

/** A Church whose first administrator is a new e-mail (invited), so the shared admin's Links never change. */
const kenyaChurch = (id: string, administratorEmail = `admin-${id}@example.com`) => ({
    name: `Nairobi ${id}`,
    slug: `nairobi-${id}`,
    country: "KE",
    timeZone: "Africa/Nairobi",
    defaultLanguage: "en",
    administratorEmail,
    administratorName: `Admin ${id}`,
});

test.describe("Church list (UI)", () => {
    test("an Instance administrator creates a Church; its invited administrator lands on it", async ({ page, browser, baseURL }) => {
        const id = unique();
        const name = `Église Centrale ${id}`;
        const administratorEmail = `first-admin-${id}@example.com`;

        await page.goto("/churches");
        await expect(page.getByRole("heading", { name: "Churches", level: 1 })).toBeVisible();
        await page.getByRole("button", { name: /^Create (Church|the first Church)$/ }).click();

        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Name", { exact: true }).fill(name);
        // The slug follows the name: accents stripped, words joined by hyphens
        await expect(dialog.getByLabel("Address")).toHaveValue(`eglise-centrale-${id}`);
        await dialog.getByRole("combobox", { name: "Country" }).fill("Kenya");
        await page.getByRole("option", { name: "Kenya" }).click();
        // Kenya has a single time zone: it is preselected
        await expect(dialog.getByRole("combobox", { name: "Time zone" })).toHaveValue("Africa/Nairobi");
        await dialog.getByLabel("Administrator's e-mail").fill(administratorEmail);
        await dialog.getByLabel("Administrator's name").fill("Marie Wanjiru");
        await dialog.getByRole("button", { name: "Create Church" }).click();

        await expect(page.getByText(`Church ${name} created`)).toBeVisible();
        await page.getByRole("searchbox", { name: "Search Churches" }).fill(id);
        await page.getByRole("button", { name: "Search", exact: true }).click();
        const row = page.getByRole("row", { name: new RegExp(name) });
        await expect(row).toContainText(`/eglise-centrale-${id}`);
        await expect(row).toContainText("Kenya");
        await expect(row).toContainText("Active");
        await expect(row.getByRole("cell").nth(3)).toHaveText("1");
        await row.getByRole("link", { name }).click();
        await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

        // The new administrator sets a password from the invitation and lands on their Church
        const invite = await waitForEmail(administratorEmail, { subject: /invited/ });
        const invitee = await (await browser.newContext({ baseURL, ...signedOut })).newPage();
        await invitee.goto(invite.link!);
        await invitee.getByLabel("New password").fill("first-admin-password");
        await invitee.getByLabel("Confirm password").fill("first-admin-password");
        await invitee.getByRole("button", { name: "Save password" }).click();
        await expect(invitee).toHaveURL("/sign-in");
        await invitee.getByLabel("Email").fill(administratorEmail);
        await invitee.getByLabel("Password").fill("first-admin-password");
        await invitee.getByRole("button", { name: "Sign in" }).click();
        await expect(invitee).toHaveURL(`/eglise-centrale-${id}`);
        await expect(invitee.getByRole("heading", { name, level: 1 })).toBeVisible();
        await expect(invitee.getByText("Hello, Marie Wanjiru.")).toBeVisible();
        await invitee.context().close();
    });

    test("a reserved or malformed address is refused in the form", async ({ page }) => {
        await page.goto("/churches");
        await page.getByRole("button", { name: /^Create (Church|the first Church)$/ }).click();
        const dialog = page.getByRole("dialog");

        await dialog.getByLabel("Name", { exact: true }).fill("Settings");
        await dialog.getByRole("button", { name: "Create Church" }).click();
        await expect(dialog.getByText("This address is reserved by the app, choose another")).toBeVisible();
        await expect(dialog.getByText("Choose the country")).toBeVisible();
        await expect(dialog.getByText("Enter a valid email")).toBeVisible();

        await dialog.getByLabel("Address").fill("No Spaces Allowed");
        await expect(dialog.getByText(/Use 3 to 63 lowercase letters/)).toBeVisible();
    });

    test("the Church list and its menu entry don't exist for a regular login", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();

        await page.goto("/settings");
        await expect(page.getByRole("link", { name: "Churches" })).toHaveCount(0);
        const response = await page.goto("/churches");
        expect(response?.status()).toBe(404);
        await context.close();
    });
});

test.describe("Landing", () => {
    test("the admin lands on their Church", async ({ page }) => {
        await page.goto("/");
        await expect(page).toHaveURL(`/${CHURCH.slug}`);
        await expect(page.getByRole("heading", { name: CHURCH.name, level: 1 })).toBeVisible();
    });

    test("a login linked to no Church is told it must be added to one", async ({ browser, baseURL }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();

        await page.goto("/");
        await expect(page.getByRole("heading", { name: "You're not in a Church yet", level: 1 })).toBeVisible();
        await expect(page.getByText(`Ask them to use this e-mail: ${user.email}`)).toBeVisible();
        await context.close();
    });
});

test.describe("Church switcher and last-used Church", () => {
    test("a login with several Churches switches between them and lands on the last one opened", async ({ request, browser, baseURL }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const id = unique();
        const first = await (
            await request.post("/api/v1/churches", { data: { ...kenyaChurch(`a${id}`, user.email), name: `A ${id}` } })
        ).json();
        const second = await (
            await request.post("/api/v1/churches", { data: { ...kenyaChurch(`b${id}`, user.email), name: `B ${id}` } })
        ).json();

        // Nothing opened yet: the first Church by name
        const page = await context.newPage();
        await page.goto("/");
        await expect(page).toHaveURL(`/${first.slug}`);

        const switcher = page.getByRole("button", { name: "Switch Church" });
        await expect(switcher).toContainText(first.name);
        await switcher.click();
        await expect(page.getByRole("menuitem", { name: first.name })).toBeVisible();
        await expect(page.getByRole("menuitem", { name: "All Churches" })).toHaveCount(0);
        await page.getByRole("menuitem", { name: second.name }).click();
        await expect(page).toHaveURL(`/${second.slug}`);
        await expect(page.getByRole("heading", { name: second.name, level: 1 })).toBeVisible();
        await expect(switcher).toContainText(second.name);

        // Another device signs in and lands where they left off
        const elsewhere = await signedInContext(browser, baseURL!, user);
        const other = await elsewhere.newPage();
        await other.goto("/");
        await expect(other).toHaveURL(`/${second.slug}`);
        const own = await (await elsewhere.request.get("/api/v1/me/churches")).json();
        expect(own.data.find((church: { slug: string }) => church.slug === second.slug).lastUsedAt).toEqual(expect.any(String));

        // Two tabs stay on two Churches (nothing is kept in the session)
        await other.goto(`/${first.slug}`);
        await expect(other.getByRole("heading", { name: first.name, level: 1 })).toBeVisible();
        await page.reload();
        await expect(page.getByRole("heading", { name: second.name, level: 1 })).toBeVisible();

        await context.close();
        await elsewhere.close();
    });

    test("a login with a single Church sees no switcher", async ({ request, browser, baseURL }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique(), user.email) })).json();

        const page = await context.newPage();
        await page.goto("/");
        await expect(page.getByRole("heading", { name: church.name, level: 1 })).toBeVisible();
        await expect(page.getByRole("button", { name: "Switch Church" })).toHaveCount(0);
        await context.close();
    });

    test("an Instance administrator's switcher leads to the Church list", async ({ page }) => {
        await page.goto(`/${CHURCH.slug}`);
        await page.getByRole("button", { name: "Switch Church" }).click();
        await expect(page.getByRole("menuitem", { name: CHURCH.name })).toBeVisible();
        await page.getByRole("menuitem", { name: "All Churches" }).click();
        await expect(page).toHaveURL("/churches");
    });
});

test.describe("Churches API", () => {
    test("creates, lists and gets Churches", async ({ request }) => {
        const id = unique();
        const input = kenyaChurch(id);
        const { administratorEmail: _email, administratorName: _name, ...settings } = input;

        const created = await request.post("/api/v1/churches", { data: input });
        expect(created.status()).toBe(201);
        const church = await created.json();
        expect(church).toEqual({
            ...settings,
            active: true,
            id: expect.any(String),
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
        });
        expect(created.headers().etag).toBeTruthy();

        const list = await request.get(`/api/v1/churches?search=${id}`);
        expect(list.status()).toBe(200);
        expect(await list.json()).toMatchObject({
            data: [{ id: church.id, slug: input.slug, administratorCount: 1 }],
            pagination: { total: 1 },
        });

        const fetched = await request.get(`/api/v1/churches/${church.id}`);
        expect(fetched.status()).toBe(200);
        expect(await fetched.json()).toEqual(church);
    });

    test("refuses a slug already taken, reserved or malformed, and invalid settings", async ({ request }) => {
        const input = kenyaChurch(unique());
        expect((await request.post("/api/v1/churches", { data: input })).status()).toBe(201);

        const taken = await request.post("/api/v1/churches", { data: { ...input, name: "Another" } });
        expect(taken.status()).toBe(409);
        expect((await taken.json()).error.code).toBe("CHURCH_SLUG_TAKEN");

        for (const data of [
            { ...input, slug: "api" },
            { ...input, slug: "Bad Slug" },
            { ...input, slug: `x${unique()}`, country: "XX" },
            { ...input, slug: `x${unique()}`, timeZone: "Mars/Olympus" },
            { ...input, slug: `x${unique()}`, defaultLanguage: "fr" },
            { ...input, slug: `x${unique()}`, administratorEmail: "not-an-email" },
        ]) {
            const response = await request.post("/api/v1/churches", { data });
            expect(response.status(), JSON.stringify(data)).toBe(400);
        }
    });

    test("requires credentials", async ({ playwright, baseURL }) => {
        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.get("/api/v1/churches")).status()).toBe(401);
        expect((await anonymous.post("/api/v1/churches", { data: kenyaChurch(unique()) })).status()).toBe(401);
        expect((await anonymous.get("/api/v1/me/churches")).status()).toBe(401);
        await anonymous.dispose();
    });

    test("a linked login sees only its Church; a stranger sees none", async ({ request, browser, baseURL }) => {
        const { context: memberContext, user: member } = await newUserContext(browser, baseURL!);
        const { context: strangerContext } = await newUserContext(browser, baseURL!);
        // The member's existing login becomes the first administrator: linked at once
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique(), member.email) })).json();
        await request.post("/api/v1/churches", { data: kenyaChurch(unique()) });

        const memberApi: APIRequestContext = memberContext.request;
        expect(await (await memberApi.get("/api/v1/me/churches")).json()).toMatchObject({
            data: [{ id: church.id, slug: church.slug, churchAdministrator: true }],
            pagination: { total: 1 },
        });
        expect(await (await memberApi.get("/api/v1/churches")).json()).toMatchObject({
            data: [{ id: church.id }],
            pagination: { total: 1 },
        });
        expect((await memberApi.get(`/api/v1/churches/${church.id}`)).status()).toBe(200);
        const memberPage = await memberContext.newPage();
        await memberPage.goto("/");
        await expect(memberPage).toHaveURL(`/${church.slug}`);

        const strangerApi: APIRequestContext = strangerContext.request;
        expect((await strangerApi.post("/api/v1/churches", { data: kenyaChurch(unique()) })).status()).toBe(403);
        expect(await (await strangerApi.get("/api/v1/churches")).json()).toMatchObject({ data: [], pagination: { total: 0 } });
        expect(await (await strangerApi.get("/api/v1/me/churches")).json()).toMatchObject({ data: [], pagination: { total: 0 } });
        const hidden = await strangerApi.get(`/api/v1/churches/${church.id}`);
        expect(hidden.status()).toBe(404);
        expect((await hidden.json()).error.code).toBe("CHURCH_NOT_FOUND");
        const strangerPage = await strangerContext.newPage();
        expect((await strangerPage.goto(`/${church.slug}`))?.status()).toBe(404);

        await memberContext.close();
        await strangerContext.close();
    });
});

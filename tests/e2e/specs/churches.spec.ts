import { type APIRequestContext, type Page, expect, test } from "@playwright/test";
import { acceptInvitationFrom, createChurchRunBy, kenyaChurch, unique } from "../setup/churches";
import { CHURCH } from "../setup/accounts";
import { waitForEmail } from "../setup/mailpit";
import { newInstanceAdministrator, newUserContext, signedInContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

async function createReadKey(page: Page) {
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill(`Churches read ${Date.now()}`);
    await page.getByLabel("Access").click();
    await page.getByRole("option", { name: "Read only" }).click();
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    await page.getByRole("button", { name: "Done" }).click();
    return key;
}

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
        await expect(page).toHaveURL(new RegExp(`/churches\\?search=${id}`));
        await expect(page.getByRole("columnheader")).toHaveText([
            "Name",
            "Active persons",
            "Administrators",
            "Status",
            "Country",
            "Address",
            "Created",
            "Actions",
        ]);
        const row = page.getByRole("row", { name: new RegExp(name) });
        await expect(row).toContainText(`/eglise-centrale-${id}`);
        await expect(row).toContainText("Kenya");
        await expect(row).toContainText("Active");
        // The invited first administrator already has an active Link (awaiting consent), but no administrator role yet
        await expect(row.getByRole("cell").nth(1)).toHaveText("1");
        await expect(row.getByRole("cell").nth(2)).toHaveText("None");
        await row.getByRole("link", { name }).click();
        await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

        // The new administrator accepts the invitation with a password and lands signed in on their Church
        const invite = await waitForEmail(administratorEmail, { subject: new RegExp(`^${name} invited you to`) });
        const invitee = await (await browser.newContext({ baseURL, ...signedOut })).newPage();
        await invitee.goto(invite.link!);
        await invitee.getByLabel("Choose a password").fill("first-admin-password");
        await invitee.getByLabel("Confirm password").fill("first-admin-password");
        await invitee.getByRole("button", { name: "Accept and sign in" }).click();
        await expect(invitee).toHaveURL(`/eglise-centrale-${id}`);
        await expect(invitee.getByRole("heading", { name, level: 1 })).toBeVisible();
        await expect(invitee.getByText("Hello, Marie Wanjiru.")).toBeVisible();
        await invitee.context().close();
    });

    test("the Church list shows active persons counts including Guests and reflects deactivation", async ({
        request,
        page,
        browser,
        baseURL,
    }) => {
        const { context: adminContext, user: adminUser } = await newUserContext(browser, baseURL!);
        const id = unique();
        const church = await createChurchRunBy(
            request,
            { context: adminContext, user: adminUser },
            { ...kenyaChurch(`cnt${id}`, adminUser.email), name: `Count Church ${id}` },
        );
        const guest = await (
            await adminContext.request.post(`/api/v1/churches/${church.id}/persons`, {
                data: { name: `Guest ${id}`, email: `guest-${id}@example.com`, guest: true, guestFrom: "South" },
            })
        ).json();
        await adminContext.request.post(`/api/v1/churches/${church.id}/persons`, {
            data: { name: `Member ${id}`, email: `member-${id}@example.com` },
        });

        await page.goto(`/churches?search=${id}`);
        const row = page.getByRole("row", { name: new RegExp(church.name) });
        await expect(row.getByRole("cell").nth(1)).toHaveText("3");

        const deactivate = await adminContext.request.patch(`/api/v1/churches/${church.id}/persons/${guest.id}`, {
            data: { active: false },
        });
        expect(deactivate.status()).toBe(200);

        await page.reload();
        await expect(row.getByRole("cell").nth(1)).toHaveText("2");
        await adminContext.close();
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
        await expect(page.getByRole("link", { name: "Churches", exact: true })).toHaveCount(0);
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
        const first = await createChurchRunBy(request, { context, user }, { ...kenyaChurch(`a${id}`, user.email), name: `A ${id}` });
        const second = await createChurchRunBy(request, { context, user }, { ...kenyaChurch(`b${id}`, user.email), name: `B ${id}` });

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
        const own = await (await elsewhere.request.get("/api/v1/me/church-contexts")).json();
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
        const church = await createChurchRunBy(request, { context, user });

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
        const { administratorEmail: _email, administratorName: _name, defaultMinistries: _ministries, ...settings } = input;

        const created = await request.post("/api/v1/churches", { data: input });
        expect(created.status()).toBe(201);
        const church = await created.json();
        expect(church).toEqual({
            ...settings,
            active: true,
            requireConsent: true,
            retentionMonths: 24,
            confirmationDeadlineDays: null,
            reminderDays: [7, 1],
            // Set by its administrators (the Privacy setup card)
            dataProtectionContact: null,
            id: expect.any(String),
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
        });
        expect(created.headers().etag).toBeTruthy();

        const list = await request.get(`/api/v1/churches?search=${id}`);
        expect(list.status()).toBe(200);
        expect(await list.json()).toMatchObject({
            // The first administrator is registered as an active Link, but has no administrator role until they accept
            data: [{ id: church.id, slug: input.slug, activePersonCount: 1, administratorCount: 0 }],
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
        expect((await anonymous.get("/api/v1/me/church-contexts")).status()).toBe(401);
        await anonymous.dispose();
    });

    test("an Instance administrator naming their own e-mail is its administrator at once, with no invitation", async ({
        request,
        browser,
        baseURL,
    }) => {
        const login = await newInstanceAdministrator(request, browser, baseURL!);
        const api = login.context.request;

        const created = await api.post("/api/v1/churches", { data: kenyaChurch(unique(), login.user.email.toUpperCase()) });
        expect(created.status()).toBe(201);
        const church = await created.json();

        expect(await (await api.get("/api/v1/me/church-contexts")).json()).toMatchObject({
            data: [{ id: church.id, churchAdministrator: true }],
        });
        const people = await (await api.get(`/api/v1/churches/${church.id}/persons`)).json();
        expect(people.data).toEqual([expect.objectContaining({ id: login.personId, churchAdministrator: true, invitation: null })]);
        await login.context.close();
    });

    test("a linked login sees only its Church; a stranger sees none", async ({ request, browser, baseURL }) => {
        const login = await newUserContext(browser, baseURL!);
        const { context: memberContext, user: member } = login;
        const { context: strangerContext } = await newUserContext(browser, baseURL!);
        // The member's existing login is invited as first administrator: tied to the Church only once it accepts
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique(), member.email) })).json();
        await request.post("/api/v1/churches", { data: kenyaChurch(unique()) });

        const memberApi: APIRequestContext = memberContext.request;
        expect(await (await memberApi.get("/api/v1/me/church-contexts")).json()).toMatchObject({ data: [], pagination: { total: 0 } });
        expect((await memberApi.get(`/api/v1/churches/${church.id}`)).status()).toBe(404);
        await acceptInvitationFrom(church, login);

        expect(await (await memberApi.get("/api/v1/me/church-contexts")).json()).toMatchObject({
            data: [{ id: church.id, slug: church.slug, churchAdministrator: true }],
            pagination: { total: 1 },
        });
        expect(await (await memberApi.get("/api/v1/churches")).json()).toMatchObject({
            data: [{ id: church.id, activePersonCount: 1, administratorCount: 1 }],
            pagination: { total: 1 },
        });
        expect((await memberApi.get(`/api/v1/churches/${church.id}`)).status()).toBe(200);
        const memberPage = await memberContext.newPage();
        // API key parity: a read-scoped key sees the exact same activePersonCount for its owner's Churches
        const readKey = await createReadKey(memberPage);
        const keyApi = await memberContext.browser()!.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": readKey } });
        try {
            const keyList = await keyApi.request.get("/api/v1/churches");
            expect(keyList.status()).toBe(200);
            expect(await keyList.json()).toMatchObject({
                data: [{ id: church.id, activePersonCount: 1, administratorCount: 1 }],
                pagination: { total: 1 },
            });
        } finally {
            await keyApi.close();
        }
        await memberPage.goto("/");
        await expect(memberPage).toHaveURL(`/${church.slug}`);

        const strangerApi: APIRequestContext = strangerContext.request;
        expect((await strangerApi.post("/api/v1/churches", { data: kenyaChurch(unique()) })).status()).toBe(403);
        expect(await (await strangerApi.get("/api/v1/churches")).json()).toMatchObject({ data: [], pagination: { total: 0 } });
        expect(await (await strangerApi.get("/api/v1/me/church-contexts")).json()).toMatchObject({ data: [], pagination: { total: 0 } });
        const hidden = await strangerApi.get(`/api/v1/churches/${church.id}`);
        expect(hidden.status()).toBe(404);
        expect((await hidden.json()).error.code).toBe("CHURCH_NOT_FOUND");
        const strangerPage = await strangerContext.newPage();
        expect((await strangerPage.goto(`/${church.slug}`))?.status()).toBe(404);

        await memberContext.close();
        await strangerContext.close();
    });
});

import { type APIRequestContext, expect, test } from "@playwright/test";
import { newUserContext } from "../setup/users";

const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;

const kenyaChurch = (id: string) => ({
    name: `Nairobi ${id}`,
    slug: `nairobi-${id}`,
    country: "KE",
    timeZone: "Africa/Nairobi",
    defaultLanguage: "en",
});

test.describe("Church list (UI)", () => {
    test("an Instance administrator creates a Church and opens its Home", async ({ page }) => {
        const id = unique();
        const name = `Église Centrale ${id}`;

        await page.goto("/churches");
        await expect(page.getByRole("heading", { name: "Churches", level: 1 })).toBeVisible();
        await page.getByRole("button", { name: /^Create (Church|the first Church)$/ }).click();

        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Name").fill(name);
        // The slug follows the name: accents stripped, words joined by hyphens
        await expect(dialog.getByLabel("Address")).toHaveValue(`eglise-centrale-${id}`);

        await dialog.getByRole("combobox", { name: "Country" }).fill("Kenya");
        await page.getByRole("option", { name: "Kenya" }).click();
        // Kenya has a single time zone: it is preselected
        await expect(dialog.getByRole("combobox", { name: "Time zone" })).toHaveValue("Africa/Nairobi");
        await dialog.getByRole("button", { name: "Create Church" }).click();

        await expect(page.getByText(`Church ${name} created`)).toBeVisible();
        await page.getByRole("searchbox", { name: "Search Churches" }).fill(id);
        await page.getByRole("button", { name: "Search", exact: true }).click();
        const row = page.getByRole("row", { name: new RegExp(name) });
        await expect(row).toContainText(`/eglise-centrale-${id}`);
        await expect(row).toContainText("Kenya");
        await expect(row).toContainText("Active");

        await row.getByRole("link", { name }).click();
        await expect(page).toHaveURL(`/eglise-centrale-${id}`);
        await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    });

    test("a reserved or malformed address is refused in the form", async ({ page }) => {
        await page.goto("/churches");
        await page.getByRole("button", { name: /^Create (Church|the first Church)$/ }).click();
        const dialog = page.getByRole("dialog");

        await dialog.getByLabel("Name").fill("Settings");
        await dialog.getByRole("button", { name: "Create Church" }).click();
        await expect(dialog.getByText("This address is reserved by the app, choose another")).toBeVisible();
        await expect(dialog.getByText("Choose the country")).toBeVisible();

        await dialog.getByLabel("Address").fill("No Spaces Allowed");
        await expect(dialog.getByText(/Use 3 to 63 lowercase letters/)).toBeVisible();
    });

    test("the Church list and its menu entry don't exist for a regular login", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();

        await page.goto("/");
        await expect(page.getByRole("link", { name: "Churches" })).toHaveCount(0);
        const response = await page.goto("/churches");
        expect(response?.status()).toBe(404);
        await context.close();
    });
});

test.describe("Churches API", () => {
    test("creates, lists and gets Churches", async ({ request }) => {
        const id = unique();
        const input = kenyaChurch(id);

        const created = await request.post("/api/v1/churches", { data: input });
        expect(created.status()).toBe(201);
        const church = await created.json();
        expect(church).toMatchObject({ ...input, active: true, id: expect.any(String) });
        expect(created.headers().etag).toBeTruthy();

        const list = await request.get(`/api/v1/churches?search=${id}`);
        expect(list.status()).toBe(200);
        expect(await list.json()).toMatchObject({ data: [{ id: church.id, slug: input.slug }], pagination: { total: 1 } });

        const fetched = await request.get(`/api/v1/churches/${church.id}`);
        expect(fetched.status()).toBe(200);
        expect(await fetched.json()).toEqual(church);
    });

    test("refuses a slug already taken, reserved or malformed, and unknown settings", async ({ request }) => {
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
        ]) {
            const response = await request.post("/api/v1/churches", { data });
            expect(response.status(), JSON.stringify(data)).toBe(400);
        }
    });

    test("requires credentials", async ({ playwright, baseURL }) => {
        const anonymous = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        expect((await anonymous.get("/api/v1/churches")).status()).toBe(401);
        expect((await anonymous.post("/api/v1/churches", { data: kenyaChurch(unique()) })).status()).toBe(401);
        await anonymous.dispose();
    });

    test("a regular login can't create Churches and doesn't see any", async ({ request, browser, baseURL }) => {
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        const { context } = await newUserContext(browser, baseURL!);
        const api: APIRequestContext = context.request;

        expect((await api.post("/api/v1/churches", { data: kenyaChurch(unique()) })).status()).toBe(403);
        expect(await (await api.get("/api/v1/churches")).json()).toMatchObject({ data: [], pagination: { total: 0 } });
        const hidden = await api.get(`/api/v1/churches/${church.id}`);
        expect(hidden.status()).toBe(404);
        expect((await hidden.json()).error.code).toBe("CHURCH_NOT_FOUND");

        // Its Home doesn't exist for them either
        const page = await context.newPage();
        expect((await page.goto(`/${church.slug}`))?.status()).toBe(404);
        await context.close();
    });
});

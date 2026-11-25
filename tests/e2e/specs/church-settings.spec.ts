import { expect, test } from "@playwright/test";
import { newUserContext } from "../setup/users";

const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const signedOut = { storageState: { cookies: [], origins: [] } };

/** An English-speaking Church in Kenya; its first administrator is `administratorEmail` (invited when it has no login). */
const kenyaChurch = (id: string, administratorEmail = `admin-${id}@example.com`) => ({
    name: `Nairobi ${id}`,
    slug: `nairobi-${id}`,
    country: "KE",
    timeZone: "Africa/Nairobi",
    defaultLanguage: "en",
    administratorEmail,
    administratorName: `Admin ${id}`,
});

test.describe("Church settings (UI)", () => {
    test("a Church administrator edits the settings; without a preference they see the Church's language", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const id = unique();
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(id, user.email) })).json();
        const page = await context.newPage();

        await page.goto(`/${church.slug}`);
        await page.getByRole("link", { name: "Church settings" }).click();
        await expect(page).toHaveURL(`/${church.slug}/settings`);
        await expect(page.getByRole("heading", { name: "Church settings", level: 1 })).toBeVisible();
        // The address is the Instance administrator's
        await expect(page.getByLabel("Address")).toHaveCount(0);

        await page.getByLabel("Name", { exact: true }).fill(`Igreja Central ${id}`);
        await page.getByRole("combobox", { name: "Country" }).fill("Brazil");
        await page.getByRole("option", { name: "Brazil" }).click();
        await page.getByRole("combobox", { name: "Time zone" }).fill("Sao Paulo");
        await page.getByRole("option", { name: "America/Sao Paulo" }).click();
        await page.getByRole("combobox", { name: "Default language" }).click();
        await page.getByRole("option", { name: "Português (Brasil)" }).click();
        await page.getByRole("button", { name: "Save settings" }).click();

        // The person never chose a language: the Church's pages now speak its new default. (The save re-renders every
        // page of the layout: under a full parallel run on the dev server it can outlast the default 15 s.)
        await expect(page.getByRole("heading", { name: "Configurações da igreja", level: 1 })).toBeVisible({ timeout: 45_000 });
        await expect(page.getByLabel("Nome", { exact: true })).toHaveValue(`Igreja Central ${id}`);
        await page.reload();
        await expect(page.getByRole("combobox", { name: "Fuso horário" })).toHaveValue("America/Sao Paulo");
        // Outside the Church the browser's language still applies
        await page.goto("/settings");
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");

        const fetched = await (await request.get(`/api/v1/churches/${church.id}`)).json();
        expect(fetched).toMatchObject({
            name: `Igreja Central ${id}`,
            country: "BR",
            timeZone: "America/Sao_Paulo",
            defaultLanguage: "pt-BR",
        });
        await context.close();
    });

    test("an Instance administrator changes the address, warned that old links stop working", async ({ page, request }) => {
        const id = unique();
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(id) })).json();

        await page.goto(`/${church.slug}/settings`);
        // Not this Church's administrator: the settings are read-only for them
        await expect(page.getByText("Only this Church's administrators can change these settings.")).toBeVisible();
        await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
        await expect(page.getByText("Africa/Nairobi")).toBeVisible();
        await expect(page.getByRole("button", { name: "Save settings" })).toHaveCount(0);
        await expect(page.getByText(/stop working: they are not redirected/)).toBeVisible();

        await page.getByLabel("Address").fill("settings");
        await page.getByRole("button", { name: "Change address" }).click();
        await expect(page.getByText("This address is reserved by the app, choose another")).toBeVisible();

        await page.getByLabel("Address").fill(`moved-${id}`);
        await page.getByRole("button", { name: "Change address" }).click();
        const dialog = page.getByRole("alertdialog");
        await expect(dialog).toContainText(`/${church.slug} stops working`);
        await dialog.getByRole("button", { name: "Change address" }).click();

        await expect(page).toHaveURL(`/moved-${id}/settings`, { timeout: 45_000 });
        await expect(page.getByLabel("Address")).toHaveValue(`moved-${id}`);
        expect((await page.goto(`/${church.slug}`))?.status()).toBe(404);
    });

    test("the screen doesn't exist for someone not linked to the Church", async ({ browser, baseURL, request }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        const page = await context.newPage();

        expect((await page.goto(`/${church.slug}/settings`))?.status()).toBe(404);
        await context.close();
    });
});

test.describe("Church settings API", () => {
    test("a Church administrator updates the settings with optimistic concurrency", async ({ request, browser, baseURL }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique(), user.email) })).json();
        const api = context.request;
        const etag = (await api.get(`/api/v1/churches/${church.id}`)).headers().etag!;

        const updated = await api.patch(`/api/v1/churches/${church.id}`, {
            data: { name: "Renamed", defaultLanguage: "es-419" },
            headers: { "If-Match": etag },
        });
        expect(updated.status()).toBe(200);
        expect(await updated.json()).toMatchObject({ name: "Renamed", defaultLanguage: "es-419", slug: church.slug, country: "KE" });
        expect(updated.headers().etag).not.toBe(etag);

        const stale = await api.patch(`/api/v1/churches/${church.id}`, { data: { name: "Again" }, headers: { "If-Match": etag } });
        expect(stale.status()).toBe(412);
        expect((await stale.json()).error.code).toBe("STALE_RESOURCE");

        for (const data of [{ name: "" }, { country: "XX" }, { timeZone: "Mars/Olympus" }, { defaultLanguage: "fr" }]) {
            expect((await api.patch(`/api/v1/churches/${church.id}`, { data })).status(), JSON.stringify(data)).toBe(400);
        }

        // The slug is the Instance administrator's
        const slug = await api.patch(`/api/v1/churches/${church.id}`, { data: { slug: `taken-by-admin-${unique()}` } });
        expect(slug.status()).toBe(403);
        await context.close();
    });

    test("an Instance administrator changes the slug, with the creation's rules, but not the settings", async ({ request }) => {
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        const other = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();

        const moved = await request.patch(`/api/v1/churches/${church.id}`, { data: { slug: `moved-${unique()}` } });
        expect(moved.status()).toBe(200);
        expect((await moved.json()).slug).toMatch(/^moved-/);

        const taken = await request.patch(`/api/v1/churches/${church.id}`, { data: { slug: other.slug } });
        expect(taken.status()).toBe(409);
        expect((await taken.json()).error.code).toBe("CHURCH_SLUG_TAKEN");
        expect((await request.patch(`/api/v1/churches/${church.id}`, { data: { slug: "api" } })).status()).toBe(400);
        expect((await request.patch(`/api/v1/churches/${church.id}`, { data: { slug: "Bad Slug" } })).status()).toBe(400);

        // Not linked as its Church administrator: the settings stay read-only
        expect((await request.patch(`/api/v1/churches/${church.id}`, { data: { name: "Nope" } })).status()).toBe(403);
    });

    test("is not found for a stranger and requires credentials", async ({ request, browser, baseURL, playwright }) => {
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        const { context } = await newUserContext(browser, baseURL!);

        const hidden = await context.request.patch(`/api/v1/churches/${church.id}`, { data: { name: "Mine now" } });
        expect(hidden.status()).toBe(404);
        expect((await hidden.json()).error.code).toBe("CHURCH_NOT_FOUND");

        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.patch(`/api/v1/churches/${church.id}`, { data: { name: "Anyone" } })).status()).toBe(401);
        await anonymous.dispose();
        await context.close();
    });
});

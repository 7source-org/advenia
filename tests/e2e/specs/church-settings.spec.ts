import { expect, test } from "@playwright/test";
import { createChurchRunBy, kenyaChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

test.describe("Church settings (UI)", () => {
    test("a Church administrator edits the settings; without a preference they see the Church's language", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const id = unique();
        const church = await createChurchRunBy(request, { context, user }, kenyaChurch(id, user.email));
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

    test("a new Church time zone changes inherited Services and preserves individually arranged hours", async ({
        request,
        browser,
        baseURL,
    }) => {
        const administrator = await newUserContext(browser, baseURL!);
        const church = await createChurchRunBy(request, administrator);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const page = await administrator.context.newPage();
        const year = new Date().getUTCFullYear() + 1;
        const secondSunday = 8 + ((7 - new Date(Date.UTC(year, 2, 8)).getUTCDay()) % 7);
        const month = `${year}-03`;
        const transition = `${month}-${String(secondSunday).padStart(2, "0")}`;
        try {
            const series = await api.post(`${base}/service-series`, {
                data: {
                    name: "Sunday worship",
                    weekday: 7,
                    effectiveStartDate: `${month}-01`,
                    startTime: "02:15",
                    endTime: "04:00",
                    endsNextDay: false,
                },
            });
            expect(series.status()).toBe(201);
            const oneOff = await api.post(`${base}/services`, {
                data: { name: "Vigil", localDate: `${month}-20`, startTime: "23:00", endTime: "01:00", endsNextDay: true },
            });
            expect(oneOff.status()).toBe(201);
            await page.goto(`/${church.slug}/services?month=${month}`);
            const affected = page
                .getByRole("listitem")
                .filter({ has: page.getByRole("heading", { name: "Sunday worship", exact: true }) })
                .filter({ hasText: `March ${secondSunday}, ${year}` });
            await expect(affected).toContainText("Africa/Nairobi");

            await page.goto(`/${church.slug}/settings`);
            await page.getByRole("combobox", { name: "Country" }).fill("United States");
            await page.getByRole("option", { name: "United States", exact: true }).click();
            await page.getByRole("combobox", { name: "Time zone" }).fill("New York");
            await page.getByRole("option", { name: "America/New York" }).click();
            await page.getByRole("button", { name: "Save settings" }).click();
            await expect(page.getByText("Settings saved")).toBeVisible({ timeout: 45_000 });

            await page.goto(`/${church.slug}/services?month=${month}`);
            await expect(affected).toContainText("America/New_York");
            await expect(affected.getByText("Time pending", { exact: true })).toBeVisible();
            const vigil = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Vigil", exact: true }) });
            await expect(vigil).toContainText("Africa/Nairobi");

            const read = await api.get(base);
            expect((await read.json()).timeZone).toBe("America/New_York");
            const updated = await api.patch(base, {
                headers: { "If-Match": read.headers().etag },
                data: { timeZone: "America/Phoenix" },
            });
            expect(updated.status()).toBe(200);

            const march = await (await api.get(`${base}/services?month=${month}`)).json();
            expect(march.data).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        name: "Sunday worship",
                        localDate: transition,
                        timeZone: "America/Phoenix",
                        timeStatus: "resolved",
                        startsAt: `${transition}T09:15:00.000Z`,
                        endsAt: `${transition}T11:00:00.000Z`,
                    }),
                    expect.objectContaining({ name: "Vigil", timeZone: "Africa/Nairobi" }),
                ]),
            );
            await page.reload();
            await expect(affected).toContainText("America/Phoenix");
            await expect(affected.getByText("Time pending", { exact: true })).toHaveCount(0);
        } finally {
            await request.delete(base, { data: { name: church.name } });
            await administrator.context.close();
        }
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

        // Only the server knows that another Church has it: the question closes, and the field says so with the focus in it
        const other = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        await page.getByLabel("Address").fill(other.slug);
        await page.getByRole("button", { name: "Change address" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Change address" }).click();
        await expect(page.getByRole("alertdialog")).toHaveCount(0);
        await expect(page.getByLabel("Address")).toHaveAccessibleDescription("Another Church already uses this address, choose another");
        await expect(page.getByLabel("Address")).toBeFocused();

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
        const church = await createChurchRunBy(request, { context, user });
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

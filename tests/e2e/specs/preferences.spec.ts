import { expect, test } from "@playwright/test";
import { newUserContext, signedInContext } from "../setup/users";

test("language preference follows the user to another device", async ({ browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!, { locale: "en-US" });
    const page = await context.newPage();

    await page.goto("/settings");
    await page.getByLabel("Language", { exact: true }).click();
    await page.getByRole("option", { name: "Português (Brasil)" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Configurações" })).toBeVisible();

    // Another device with an English browser: the profile wins over the browser language
    const otherDevice = await signedInContext(browser, baseURL!, user, { locale: "en-US" });
    const otherPage = await otherDevice.newPage();
    await otherPage.goto("/settings");
    await expect(otherPage.getByRole("heading", { name: "Configurações" })).toBeVisible();

    await Promise.all([context.close(), otherDevice.close()]);
});

test("time zone is detected from the browser and can be overridden", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!, { timezoneId: "Asia/Tokyo" });
    const page = await context.newPage();

    await page.goto("/settings");
    await expect(page.getByText("Detected on this device: Asia/Tokyo")).toBeVisible();
    await expect(page.getByLabel("Time zone")).toHaveAttribute("placeholder", "System default (Asia/Tokyo)");

    await page.getByLabel("Time zone").fill("Sao Pa");
    await page.getByRole("option", { name: "America/Sao Paulo" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Preferences saved")).toBeVisible();

    await page.reload();
    await expect(page.getByLabel("Time zone")).toHaveValue("America/Sao Paulo");
    const preferences = await (await context.request.get("/api/v1/me/preferences")).json();
    expect(preferences.timeZone).toBe("America/Sao_Paulo");

    await context.close();
});

test("the header language switcher saves to the profile when signed in", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();

    await page.goto("/");
    await page.getByRole("button", { name: "Change language" }).click();
    await page.getByRole("menuitemradio", { name: "Español (Latinoamérica)" }).click();
    await expect(page.getByRole("link", { name: "Inicio" })).toBeVisible();

    const preferences = await (await context.request.get("/api/v1/me/preferences")).json();
    expect(preferences.locale).toBe("es-419");

    await context.close();
});

test.describe("preferences API", () => {
    test("reads, updates and resets preferences", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const api = context.request;

        const initial = await (await api.get("/api/v1/me/preferences")).json();
        expect(initial).toMatchObject({ locale: null, timeZone: null, defaults: { locale: "en", timeZone: "UTC" } });

        const updated = await api.patch("/api/v1/me/preferences", { data: { locale: "pt-BR", timeZone: "America/Mexico_City" } });
        expect(await updated.json()).toMatchObject({ locale: "pt-BR", timeZone: "America/Mexico_City" });

        // PATCH only touches the fields sent; null goes back to the default
        const reset = await api.patch("/api/v1/me/preferences", { data: { locale: null } });
        expect(await reset.json()).toMatchObject({ locale: null, timeZone: "America/Mexico_City" });

        await context.close();
    });

    test("rejects unknown time zones and unsupported languages", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);

        for (const data of [{ timeZone: "Mars/Olympus" }, { locale: "fr" }]) {
            const response = await context.request.patch("/api/v1/me/preferences", { data });
            expect(response.status()).toBe(400);
            expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
        }

        await context.close();
    });
});

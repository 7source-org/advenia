import { type BrowserContext, expect, test } from "@playwright/test";
import { rendersDuring } from "../setup/renders";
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

test("changing the language changes the whole page, menu included, in one render", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();
    try {
        await page.goto("/settings");
        const fromHeader = await rendersDuring(page, async () => {
            await page.getByRole("button", { name: "Change language" }).click();
            await page.getByRole("menuitemradio", { name: "Español (Latinoamérica)" }).click();
            await expect(page.locator("html")).toHaveAttribute("lang", "es-419");
            await expect(page.getByRole("heading", { name: "Configuración", level: 1 })).toBeVisible();
            await expect(page.getByRole("link", { name: "Inicio" })).toBeVisible();
        });
        expect(fromHeader).toEqual(["action"]);
        // The menu of languages stays open after a choice
        await page.keyboard.press("Escape");

        const fromSettings = await rendersDuring(page, async () => {
            await page.getByLabel("Idioma", { exact: true }).click();
            await page.getByRole("option", { name: "Português (Brasil)" }).click();
            await page.getByRole("button", { name: "Guardar", exact: true }).click();
            await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
            await expect(page.getByRole("heading", { name: "Configurações", level: 1 })).toBeVisible();
            await expect(page.getByRole("link", { name: "Início" })).toBeVisible();
        });
        expect(fromSettings).toEqual(["action"]);
    } finally {
        await context.close();
    }
});

test.describe("a first visit from another time zone", () => {
    const zoneOf = async (context: BrowserContext) => (await context.cookies()).find(({ name }) => name === "tz")?.value;

    test("renders a page without dates once, and the zone is known when dates come", async ({ browser, baseURL }) => {
        const { context, user } = await newUserContext(browser, baseURL!, { timezoneId: "Asia/Tokyo" });
        await context.clearCookies();
        const page = await context.newPage();
        try {
            const first = await rendersDuring(page, async () => {
                await page.goto("/sign-in");
                await expect.poll(() => zoneOf(context)).toBe("Asia%2FTokyo");
            });
            expect(first).toEqual(["load"]);

            await page.getByLabel("Email").fill(user.email);
            await page.getByLabel("Password", { exact: true }).fill(user.password);
            await page.getByRole("button", { name: "Sign in", exact: true }).click();
            await page.waitForURL((url) => url.pathname !== "/sign-in");
            await page.goto("/settings");
            await expect(page.getByText("Detected on this device: Asia/Tokyo")).toBeVisible();
        } finally {
            await context.close();
        }
    });

    test("renders a page with dates again in that zone, but not for someone who chose one", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!, { timezoneId: "Asia/Tokyo" });
        const page = await context.newPage();
        try {
            const detected = await rendersDuring(page, async () => {
                await page.goto("/settings");
                await expect(page.getByText("Detected on this device: Asia/Tokyo")).toBeVisible();
            });
            expect(detected).toEqual(["load", "read"]);

            expect((await context.request.patch("/api/v1/me/preferences", { data: { timeZone: "America/Sao_Paulo" } })).ok()).toBe(true);
            await context.clearCookies({ name: "tz" });
            const chosen = await rendersDuring(page, async () => {
                await page.goto("/settings");
                await expect(page.getByLabel("Time zone")).toHaveValue("America/Sao Paulo");
                await expect.poll(() => zoneOf(context)).toBe("Asia%2FTokyo");
            });
            expect(chosen).toEqual(["load"]);
        } finally {
            await context.close();
        }
    });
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

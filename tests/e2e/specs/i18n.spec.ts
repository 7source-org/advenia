import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("browser language detection", () => {
    test.use({ locale: "pt-BR" });

    test("uses the browser language when it is supported", async ({ page }) => {
        await page.goto("/sign-in");

        await expect(page.getByText("Acesse com seu e-mail e senha")).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    });
});

test.describe("unsupported browser language", () => {
    test.use({ locale: "fr-FR" });

    test("falls back to English", async ({ page }) => {
        await page.goto("/sign-in");

        await expect(page.getByText("Use your email and password")).toBeVisible();
    });
});

test("language switcher changes and remembers the language", async ({ page }) => {
    await page.goto("/sign-in");

    await page.getByRole("button", { name: "Change language" }).click();
    await page.getByRole("menuitemradio", { name: "Español (Latinoamérica)" }).click();

    await expect(page.getByText("Ingresa con tu correo electrónico y contraseña")).toBeVisible();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "es-419");
});

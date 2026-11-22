import { expect, test } from "@playwright/test";
import { ADMIN } from "../setup/accounts";

test("an API key created in the UI authenticates API calls until it is revoked", async ({ page, playwright, baseURL }) => {
    const name = `Integration ${Date.now()}`;

    // Create the key in the UI (the full value is shown only once)
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Expiration").click();
    await page.getByRole("option", { name: "1 year" }).click();
    await expect(page.getByLabel("Expiration")).toContainText("1 year");
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    expect(key).toMatch(/^sk_/);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
    const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).getUTCFullYear();
    await expect(page.getByRole("row", { name })).toContainText(String(expires));

    // Another system calls the API with the key (no cookies)
    const integration = await playwright.request.newContext({
        baseURL,
        // no cookies: only the key authenticates
        storageState: { cookies: [], origins: [] },
        extraHTTPHeaders: { "x-api-key": key },
    });
    const me = await integration.get("/api/v1/me");
    expect(me.status()).toBe(200);
    expect(await me.json()).toMatchObject({ email: ADMIN.email, authenticatedVia: "apiKey" });

    // Revoke it in the UI
    await page
        .getByRole("row", { name })
        .getByRole("button", { name: /Revoke/ })
        .click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
    await expect(page.getByText("API key revoked")).toBeVisible();

    // The key no longer works
    expect((await integration.get("/api/v1/me")).status()).toBe(401);
    await integration.dispose();
});

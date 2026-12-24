import { type Page, expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin } from "../setup/churches";

/** The menu and the header around the page. */
async function expectShell(page: Page) {
    await expect(page.getByRole("link", { name: "API keys" })).toBeVisible();
    await expect(page.getByRole("banner").getByRole("button", { name: /^Notifications/ })).toBeVisible();
}

test("a page that does not exist keeps the menu and the header", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        const page = await administrator.context.newPage();
        const missing = [
            `/${church.slug}/no-such-page`,
            `/${church.slug}/people/no/such/page`,
            `/${church.slug}/ministries/unknown`,
            `/${church.slug}-unknown`,
            "/settings/no-such-page",
        ];
        for (const path of missing) {
            expect((await page.goto(path))?.status(), path).toBe(404);
            await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
            await expectShell(page);
        }
        await expectAccessible(page, { label: "a 404 inside the app", colorSchemes: ["light", "dark"] });

        // The menu leads out of it
        await page.getByRole("link", { name: "API keys" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "API keys" })).toBeVisible();
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("a clicked menu item shows and says that it is working until its page opens, on a phone too", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}`);
        const item = page.getByRole("link", { name: "Schedules", exact: true });
        await expect(item).toBeVisible();
        const spinner = item.locator("[data-slot=spinner]");
        await expect(spinner).toHaveCount(0);

        let answered = false;
        await page.route(`**/${church.slug}/schedules?*`, async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 2000));
            answered = true;
            await route.continue();
        });
        await item.click();
        await expect(spinner).toBeVisible({ timeout: 500 });
        await expect(page.getByText("Loading page…")).toBeAttached({ timeout: 500 });
        expect(answered).toBe(false);

        await expect(page.getByRole("heading", { level: 1, name: "Schedules" })).toBeVisible();
        await expect(spinner).toHaveCount(0);
        await expect(page.getByText("Loading page…")).toHaveCount(0);

        // On a phone the menu closes with the choice, and the header goes on showing it
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`/${church.slug}`);
        // The server sends the desktop menu, which the page drops once it is ready
        await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);
        await page.getByRole("button", { name: "Toggle Sidebar" }).click();
        answered = false;
        await item.click();
        await expect(page.getByRole("banner").locator("[data-slot=spinner]")).toBeVisible({ timeout: 500 });
        await expect(page.getByText("Loading page…")).toBeAttached({ timeout: 500 });
        expect(answered).toBe(false);
        await expect(page.getByRole("heading", { level: 1, name: "Schedules" })).toBeVisible();
        await expect(page.getByText("Loading page…")).toHaveCount(0);
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("an API address that does not exist answers 404 to a system without a session", async ({ playwright, baseURL }) => {
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        for (const path of ["/api/no-such-route", "/api/v1/no-such-route"]) {
            for (const method of ["GET", "POST"]) {
                const response = await signedOut.fetch(path, { method, maxRedirects: 0 });
                expect(response.status(), `${method} ${path}`).toBe(404);
                expect((await response.json()).error.code).toBe("NOT_FOUND");
            }
        }
    } finally {
        await signedOut.dispose();
    }
});

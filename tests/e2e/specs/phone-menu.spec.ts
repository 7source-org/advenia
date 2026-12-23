import { type Page, expect, test } from "@playwright/test";
import { CHURCH } from "../setup/accounts";
import { expectAccessible } from "../setup/axe";

test.use({ viewport: { width: 390, height: 844 } });

const menuOf = (page: Page) => page.getByRole("dialog", { name: "Menu", exact: true });

async function openMenu(page: Page) {
    await page.getByRole("button", { name: "Toggle Sidebar" }).click();
    await expect(menuOf(page)).toBeVisible();
}

test("choosing a page in the menu shows that page, the one already open too", async ({ page }) => {
    await page.goto(`/${CHURCH.slug}`);
    // The server sends the desktop menu, which the page drops once it is ready
    await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);

    for (const visit of ["another page", "the page already open"]) {
        await test.step(visit, async () => {
            await openMenu(page);
            await menuOf(page).getByRole("link", { name: "People", exact: true }).click();
            await expect(menuOf(page)).toHaveCount(0);
            await expect(page).toHaveURL(`/${CHURCH.slug}/people`);
            await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
        });
    }

    for (const { item, path } of [
        { item: "Settings", path: "/settings" },
        { item: "My history", path: "/history" },
    ]) {
        for (const visit of ["another page", "the page already open"]) {
            await test.step(`${item} in the user menu: ${visit}`, async () => {
                await openMenu(page);
                await menuOf(page).getByRole("button", { name: "User menu" }).click();
                await page.getByRole("menuitem", { name: item }).click();
                await expect(menuOf(page)).toHaveCount(0);
                await expect(page.getByRole("menu")).toHaveCount(0);
                await expect(page).toHaveURL(path);
                await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            });
        }
    }

    await test.step("the logo", async () => {
        await openMenu(page);
        await menuOf(page).getByRole("link", { name: "Advenia" }).click();
        await expect(menuOf(page)).toHaveCount(0);
    });
});

test("the menu has a button that closes it and gives the focus back", async ({ page }) => {
    await page.goto(`/${CHURCH.slug}`);
    await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);
    await openMenu(page);
    await expectAccessible(page, { label: "menu on a phone", colorSchemes: ["light", "dark"] });
    await menuOf(page).getByRole("button", { name: "Close", exact: true }).click();
    await expect(menuOf(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Toggle Sidebar" })).toBeFocused();
});

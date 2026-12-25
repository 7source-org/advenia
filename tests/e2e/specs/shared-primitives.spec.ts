import { expect, type Locator, type Page, test } from "@playwright/test";
import { CHURCH } from "../setup/accounts";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin } from "../setup/churches";

// What the shared primitives and the base layer give every screen: dialogs that fit, a visible focus, the browser's colour,
// touch and the lines of titles.

const PHONE_ON_ITS_SIDE_OR_KEYBOARD = { width: 390, height: 500 };
/** A window of 1280 × 720 with the browser's zoom at 200% */
const ZOOMED = { width: 640, height: 360 };
const SMALL_WINDOWS = [PHONE_ON_ITS_SIDE_OR_KEYBOARD, ZOOMED];

/** The dialog stays inside the window and its title and `last` can both be scrolled to. */
async function expectReachable(page: Page, dialog: Locator, last: Locator, title: Locator = dialog.getByRole("heading").first()) {
    for (const size of SMALL_WINDOWS) {
        await test.step(`${size.width} × ${size.height}`, async () => {
            await page.setViewportSize(size);
            await expect(async () => {
                const box = (await dialog.boundingBox())!;
                expect(box.y).toBeGreaterThanOrEqual(0);
                expect(box.y + box.height).toBeLessThanOrEqual(size.height);
                // Nothing to scroll sideways either
                expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
            }).toPass({ timeout: 5_000 });
            await last.scrollIntoViewIfNeeded();
            await expect(last).toBeInViewport({ ratio: 1 });
            await title.scrollIntoViewIfNeeded();
            await expect(title).toBeInViewport({ ratio: 1 });
        });
    }
}

test("the dialogs of a Church fit a small window and one zoomed to 200%, up to their last button", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const page = await administrator.context.newPage();
    try {
        const base = `/api/v1/churches/${church.id}`;
        const music = await (await administrator.context.request.post(`${base}/ministries`, { data: { name: "Music" } })).json();

        for (const { path, open, submit } of [
            { path: "people", open: "Register person", submit: "Register" },
            { path: "services", open: "New weekly series", submit: "Create series" },
            { path: "webhooks", open: "New endpoint", submit: "Create endpoint" },
            { path: `ministries/${music.id}`, open: "New Position", submit: "Create Position" },
        ]) {
            await test.step(open, async () => {
                await page.setViewportSize({ width: 1280, height: 720 });
                await page.goto(`/${church.slug}/${path}`);
                await page.getByRole("button", { name: open, exact: true }).click();
                const dialog = page.getByRole("dialog", { name: open });
                await expectReachable(page, dialog, dialog.getByRole("button", { name: submit, exact: true }));
            });
        }

        await test.step("the question over a dialog", async () => {
            await page.setViewportSize({ width: 1280, height: 720 });
            await page.goto(`/${church.slug}/services`);
            await page.getByRole("button", { name: "New weekly series" }).click();
            await page.getByRole("dialog", { name: "New weekly series" }).getByLabel("Name").fill("Weekly study");
            await page.keyboard.press("Escape");
            const question = page.getByRole("alertdialog", { name: "Discard the changes?" });
            await expectReachable(page, question, question.getByRole("button", { name: "Discard", exact: true }));
        });
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("a dialog with no size of its own, and the menu of a phone, fit a small window", async ({ page }) => {
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    const dialog = page.getByRole("dialog", { name: "New API key" });
    await expectReachable(page, dialog, dialog.getByRole("button", { name: "Create key" }));
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: "Toggle Sidebar" }).click();
    const menu = page.getByRole("dialog", { name: "Menu", exact: true });
    await expectReachable(page, menu, menu.getByRole("button", { name: "User menu" }), menu.getByRole("link", { name: "Advenia" }));
});

for (const colorScheme of ["light", "dark"] as const) {
    test(`buttons under the pointer keep their contrast in the ${colorScheme} theme`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.goto("/api-keys");
        const primary = page.getByRole("button", { name: "New API key" });
        const atRest = await primary.evaluate((element) => getComputedStyle(element).backgroundColor);
        await primary.hover();
        await expect.poll(() => primary.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(atRest);
        await expectAccessible(page, { label: "primary button hovered" });

        await page.goto("/settings");
        const destructive = page.getByRole("button", { name: "Delete my account", exact: true });
        await destructive.hover();
        await expect(destructive).toBeVisible();
        await expectAccessible(page, { label: "destructive button hovered" });
    });
}

test("a tab panel reached with the keyboard shows its focus", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("tab", { name: "General" }).focus();
    await page.keyboard.press("Tab");
    const panel = page.getByRole("tabpanel", { name: "General" });
    await expect(panel).toBeFocused();
    expect(await panel.evaluate((element) => getComputedStyle(element).boxShadow)).toContain("2px");
});

/** The colour the browser takes for its bar: of the first `theme-color` whose media applies. */
const barColor = (page: Page) =>
    page.evaluate(() => {
        const applies = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].find(
            ({ media }) => !media || matchMedia(media).matches,
        );
        return applies?.content;
    });

test("the browser's bar follows the theme, the system's or the one chosen by hand", async ({ page }) => {
    const LIGHT = "#f3f6fd";
    const DARK = "#0e1a36";
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`/${CHURCH.slug}`);
    await expect.poll(() => barColor(page)).toBe(DARK);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => barColor(page)).toBe(LIGHT);

    await page.getByRole("button", { name: "Change theme" }).click();
    await page.getByRole("menuitemradio", { name: "Dark" }).click();
    await expect.poll(() => barColor(page)).toBe(DARK);
    // Kept by another page and by a reload
    await page.goto("/history");
    await expect.poll(() => barColor(page)).toBe(DARK);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.getByRole("button", { name: "Change theme" }).click();
    await page.getByRole("menuitemradio", { name: "Light" }).click();
    await expect.poll(() => barColor(page)).toBe(LIGHT);
    // The page behind the bar
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(243, 246, 253)");
});

test("touch and the lines of titles are set for every page", async ({ page }) => {
    await page.goto("/settings");
    const root = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return { touch: style.touchAction, overscroll: style.overscrollBehaviorY };
    });
    expect(root).toEqual({ touch: "manipulation", overscroll: "none" });
    for (const level of [1, 2]) {
        const title = page.getByRole("heading", { level }).first();
        expect(await title.evaluate((element) => getComputedStyle(element).getPropertyValue("text-wrap-style"))).toBe("balance");
    }
});

test.describe("on a touch screen", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test("the page keeps the browser's pull to refresh", async ({ page }) => {
        await page.goto("/settings");
        expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)).toBe("auto");
    });
});

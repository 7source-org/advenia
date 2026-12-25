import type { Page } from "@playwright/test";

/**
 * Keeps the page's JavaScript from arriving, as a slow network does: what the server sent is on the screen and can be typed in,
 * and nothing answers yet. The function it returns lets the scripts through.
 */
export async function holdScripts(page: Page) {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_next/static/**/*.js*", async (route) => {
        await released;
        await route.continue();
    });
    return release;
}

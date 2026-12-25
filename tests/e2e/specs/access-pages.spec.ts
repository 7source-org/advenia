import { expect, test } from "@playwright/test";

// What the pages outside the shell share: their frame, the card of a link that opens nothing and their metadata
test.use({ storageState: { cookies: [], origins: [] } });

/** A token that opens nothing on each page opened by one, with the page's `h1` */
const unavailable = {
    "/invitation/no-such-token": "This invitation link isn't valid",
    "/reset-password?token=no-such-token&error=INVALID_TOKEN": "Choose a new password",
    "/consent/no-such-token": "Your consent",
    "/consent-management/no-such-token": "Manage consent",
    "/consent-management/no-such-token/data": "Manage consent",
    "/respond/no-such-token": "Your Assignment",
    "/stop-reminders/no-such-token": "Stop reminders",
    "/whatsapp-action/no-such-token": "Your Notification",
    "/whatsapp-opt-out/no-such-token": "Stop WhatsApp notifications",
};

for (const [path, title] of Object.entries(unavailable)) {
    test(`${path} says in one card that the link is not available, unindexed and with no referrer`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 800 });
        await page.goto(path);
        const card = page.locator("[data-slot='card']");
        await expect(card).toHaveCount(1);
        await expect(card.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(page.locator("meta[name='robots']")).toHaveAttribute("content", "noindex, nofollow");
        await expect(page.locator("meta[name='referrer']")).toHaveAttribute("content", "no-referrer");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
}

test("signing in to return to an Invitation sends no referrer: its address carries the token", async ({ page }) => {
    await page.goto(`/sign-in?callbackUrl=${encodeURIComponent("/invitation/a-token")}`);
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await expect(page.locator("meta[name='referrer']")).toHaveAttribute("content", "no-referrer");
    const [followed] = await Promise.all([
        page.waitForRequest((request) => new URL(request.url()).pathname === "/sign-up"),
        page.getByRole("link", { name: "Sign up" }).click(),
    ]);
    expect((await followed.allHeaders()).referer).toBeUndefined();
});

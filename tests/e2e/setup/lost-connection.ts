import { type Page, expect } from "@playwright/test";

/**
 * Runs `act` on a page without connection and expects the page to say so. Then brings the connection back and checks that
 * nothing was sent again by itself.
 */
export async function withoutConnection(page: Page, act: () => Promise<void>) {
    // The toast of an earlier refusal says the same
    await expect(page.getByText("No connection. Try again.")).toHaveCount(0);
    let sent = 0;
    const count = (request: { method: () => string }) => void (request.method() === "POST" && sent++);
    page.on("request", count);
    await page.context().setOffline(true);
    await act();
    await expect(page.getByText("No connection. Try again.")).toBeVisible();
    await page.context().setOffline(false);
    // A whole round trip after the browser learned that the connection is back
    await page.evaluate(async () => (await fetch("/api/health")).status);
    await page.evaluate(async () => (await fetch("/api/health")).status);
    expect(sent).toBe(1);
    page.off("request", count);
}

import type { Page } from "@playwright/test";

/** Creates a read-only API key for the signed-in session on `/api-keys` and returns the raw key string. */
export async function createReadKey(page: Page, prefix = "Read key"): Promise<string> {
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill(`${prefix} ${Date.now()}`);
    await page.getByLabel("Access").click();
    await page.getByRole("option", { name: "Read only" }).click();
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    await page.getByRole("button", { name: "Done" }).click();
    return key;
}

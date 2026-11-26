import { type APIRequestContext, type Browser, expect } from "@playwright/test";
import { newUserContext } from "./users";

/**
 * An English-speaking Church in Kenya; its first administrator is `administratorEmail` (invited when it has no login).
 * It starts with no default Ministry, so tests see only the Ministries they create.
 */
export const kenyaChurch = (id: string, administratorEmail = `admin-${id}@example.com`) => ({
    name: `Nairobi ${id}`,
    slug: `nairobi-${id}`,
    country: "KE",
    timeZone: "Africa/Nairobi",
    defaultLanguage: "en",
    administratorEmail,
    administratorName: `Admin ${id}`,
    defaultMinistries: [] as string[],
});

/** Unique suffix for names and slugs (tests run in parallel against one database). */
export const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;

/**
 * A Church whose first administrator is a brand-new login, and that login's browser context. The shared admin only
 * reads a Church it doesn't run: acts inside it (giving access, deactivating a Link) go through this administrator.
 */
export async function churchRunByNewLogin(request: APIRequestContext, browser: Browser, baseURL: string) {
    const administrator = await newUserContext(browser, baseURL);
    const response = await request.post("/api/v1/churches", { data: kenyaChurch(unique(), administrator.user.email) });
    expect(response.status()).toBe(201);
    return { church: await response.json(), administrator };
}

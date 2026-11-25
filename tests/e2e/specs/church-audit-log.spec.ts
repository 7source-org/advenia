import { expect, test } from "@playwright/test";
import { ADMIN } from "../setup/accounts";
import { newUserContext } from "../setup/users";

const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const signedOut = { storageState: { cookies: [], origins: [] } };

/** An English-speaking Church whose first administrator is `administratorEmail` (invited when it has no login). */
const kenyaChurch = (id: string, administratorEmail = `admin-${id}@example.com`) => ({
    name: `Nairobi ${id}`,
    slug: `nairobi-${id}`,
    country: "KE",
    timeZone: "Africa/Nairobi",
    defaultLanguage: "en",
    administratorEmail,
    administratorName: `Admin ${id}`,
});

test.describe("Church audit log (UI)", () => {
    test("a Church administrator reads their Church's log, with the Instance administrator's visit", async ({
        page,
        request,
        browser,
        baseURL,
    }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique(), user.email) })).json();
        expect((await context.request.patch(`/api/v1/churches/${church.id}`, { data: { name: `${church.name} renamed` } })).status()).toBe(
            200,
        );
        // The shared admin is an Instance administrator not linked to this Church: opening it is a visit
        await page.goto(`/${church.slug}`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

        const own = await context.newPage();
        await own.goto(`/${church.slug}`);
        await own.getByRole("link", { name: "Church audit log" }).click();
        await expect(own).toHaveURL(`/${church.slug}/audit-log`);
        await expect(own.getByRole("heading", { name: "Audit log", level: 1 })).toBeVisible();
        await expect(own.getByRole("row", { name: /church\.update/ })).toContainText(user.email);
        await expect(own.getByRole("row", { name: /church\.visit/ })).toContainText(ADMIN.email);

        await own.getByLabel("Filter by action").fill("church.visit");
        await own.getByRole("button", { name: "Filter" }).click();
        await expect(own).toHaveURL(/action=church\.visit/);
        await expect(own.getByRole("row", { name: /church\.update/ })).toHaveCount(0);
        await context.close();
    });

    test("the Instance administrator's own log has no Church's inner acts", async ({ page, request, browser, baseURL }) => {
        const { context, user } = await newUserContext(browser, baseURL!);
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique(), user.email) })).json();
        await context.request.patch(`/api/v1/churches/${church.id}`, { data: { name: `${church.name} renamed` } });

        // Entries of this Church only: the shared database keeps every earlier run's
        await page.goto(`/audit-log?action=church.&entityId=${church.id}`);
        await expect(page.getByRole("row", { name: /church\.create/ })).toBeVisible();
        await expect(page.getByRole("row", { name: /church\.update/ })).toHaveCount(0);
        await context.close();
    });

    test("the screen doesn't exist outside the Church", async ({ request, browser, baseURL }) => {
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        const { context } = await newUserContext(browser, baseURL!);

        expect((await (await context.newPage()).goto(`/${church.slug}/audit-log`))?.status()).toBe(404);
        await context.close();
    });
});

test.describe("Church audit log API", () => {
    test("each Church administrator reads only their Church's entries", async ({ request, browser, baseURL }) => {
        const a = await newUserContext(browser, baseURL!);
        const b = await newUserContext(browser, baseURL!);
        const churchA = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique(), a.user.email) })).json();
        const churchB = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique(), b.user.email) })).json();
        await a.context.request.patch(`/api/v1/churches/${churchA.id}`, { data: { name: "A renamed" } });

        const entries = await a.context.request.get(`/api/v1/churches/${churchA.id}/audit-logs?action=church.`);
        expect(entries.status()).toBe(200);
        expect(await entries.json()).toMatchObject({ data: [{ action: "church.update", entityId: churchA.id }], pagination: { total: 1 } });

        const hidden = await b.context.request.get(`/api/v1/churches/${churchA.id}/audit-logs`);
        expect(hidden.status()).toBe(404);
        expect((await hidden.json()).error.code).toBe("CHURCH_NOT_FOUND");
        expect(await (await b.context.request.get(`/api/v1/churches/${churchB.id}/audit-logs?action=church.`)).json()).toMatchObject({
            data: [],
            pagination: { total: 0 },
        });

        // The instance-level log is the Instance administrator's alone
        expect((await a.context.request.get("/api/v1/audit-logs")).status()).toBe(403);
        await a.context.close();
        await b.context.close();
    });

    test("the Instance administrator reads any Church's log; the instance log keeps slug changes", async ({ request }) => {
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        const slug = `moved-${unique()}`;
        await request.patch(`/api/v1/churches/${church.id}`, { data: { slug } });

        expect((await request.get(`/api/v1/churches/${church.id}/audit-logs`)).status()).toBe(200);
        const instance = await (await request.get(`/api/v1/audit-logs?action=church.slug-change&entityId=${church.id}`)).json();
        expect(instance).toMatchObject({ data: [{ metadata: { slug, previousSlug: church.slug } }], pagination: { total: 1 } });
    });

    test("requires credentials", async ({ request, playwright, baseURL }) => {
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.get(`/api/v1/churches/${church.id}/audit-logs`)).status()).toBe(401);
        await anonymous.dispose();
    });
});

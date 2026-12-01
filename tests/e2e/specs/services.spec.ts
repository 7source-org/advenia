import { expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

const input = { name: "Watch night", localDate: "2027-12-31", startTime: "23:00", endTime: "01:00", endsNextDay: true };

test("a Church administrator creates an overnight Service, and only intended readers see it", async ({
    request,
    browser,
    baseURL,
    page,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const path = `/${church.slug}/services`;
    const member = await newUserContext(browser, baseURL!);
    try {
        const adminPage = await administrator.context.newPage();
        await adminPage.goto(`/${church.slug}`);
        await adminPage.getByRole("link", { name: "Services", exact: true }).click();
        await adminPage.getByRole("button", { name: "New Service" }).click();
        const dialog = adminPage.getByRole("dialog", { name: "New Service" });
        await dialog.getByLabel("Name").fill(input.name);
        await dialog.getByLabel("Date", { exact: true }).fill(input.localDate);
        await dialog.getByLabel("Start time").fill(input.startTime);
        await dialog.getByLabel("End time").fill(input.endTime);
        await dialog.getByRole("checkbox", { name: "Ends the next day" }).check();
        await dialog.getByRole("button", { name: "Create Service" }).click();
        await expect(adminPage.getByRole("heading", { name: "Watch night" })).toBeVisible();
        await expect(adminPage.getByText(/December 31, 2027.*11:00 PM.*1:00 AM.*next day.*Africa\/Nairobi/)).toBeVisible();
        await expect(adminPage.getByRole("table").getByText("1 Service", { exact: true })).toBeAttached();
        await adminPage.getByRole("link", { name: "Next month" }).click();
        await expect(adminPage.getByText("No Services this month.")).toBeVisible();
        await adminPage.getByRole("link", { name: "Previous month" }).click();
        await expect(adminPage.getByRole("heading", { name: "Watch night" })).toBeVisible();

        const personId = await linkToChurch(api, church, member);
        const memberPage = await member.context.newPage();
        expect((await memberPage.goto(`${path}?month=2027-12`))?.status()).toBe(404);
        expect((await member.context.request.get(`${base}/services?month=2027-12`)).status()).toBe(403);
        const ministry = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        expect((await api.post(`${base}/ministries/${ministry.id}/leaders`, { data: { personId } })).status()).toBe(201);
        await memberPage.goto(`${path}?month=2027-12`);
        await expect(memberPage.getByRole("heading", { name: "Watch night" })).toBeVisible();
        await expect(memberPage.getByRole("button", { name: "New Service" })).toHaveCount(0);
        expect((await member.context.request.post(`${base}/services`, { data: input })).status()).toBe(403);

        await page.goto(`${path}?month=2027-12`);
        await expect(page.getByRole("heading", { name: "Watch night" })).toBeVisible();
        await expect(page.getByRole("button", { name: "New Service" })).toHaveCount(0);
        expect((await request.post(`${base}/services`, { data: input })).status()).toBe(403);
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), member.context.close()]);
    }
});

test("the versioned API creates and lists Services with a Church-scoped API key", async ({ request, browser, baseURL, playwright }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const other = await churchRunByNewLogin(request, browser, baseURL!);
    const page = await administrator.context.newPage();
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill("Calendar sync");
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    const api = await playwright.request.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
        extraHTTPHeaders: { "x-api-key": key },
    });
    const base = `/api/v1/churches/${church.id}/services`;
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        expect((await signedOut.get(base)).status()).toBe(401);
        expect((await api.post(base, { data: "{", headers: { "Content-Type": "application/json" } })).status()).toBe(400);
        const created = await api.post(base, { data: input });
        expect(created.status()).toBe(201);
        const service = await created.json();
        expect(service).toMatchObject({ ...input, startsAt: "2027-12-31T20:00:00.000Z", endsAt: "2027-12-31T22:00:00.000Z" });
        expect(await (await api.get(`${base}?month=2027-12`)).json()).toMatchObject({
            data: [service],
            days: [{ localDate: input.localDate, count: 1 }],
            month: "2027-12",
        });
        expect((await api.post(base, { data: { ...input, endsNextDay: false } })).status()).toBe(400);
        expect((await api.get(`/api/v1/churches/${other.church.id}/services`)).status()).toBe(404);
        expect((await api.post(`/api/v1/churches/${other.church.id}/services`, { data: input })).status()).toBe(404);
        const outsider = await administrator.context.newPage();
        expect((await outsider.goto(`/${other.church.slug}/services`))?.status()).toBe(404);
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await request.delete(`/api/v1/churches/${other.church.id}`, { data: { name: other.church.name } });
        await Promise.all([api.dispose(), signedOut.dispose(), administrator.context.close(), other.administrator.context.close()]);
    }
});

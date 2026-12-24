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
        const resource = `${base}/${service.id}`;
        const series = `/api/v1/churches/${church.id}/service-series`;
        expect((await signedOut.get(series)).status()).toBe(401);
        expect((await signedOut.post(series, { data: {} })).status()).toBe(401);
        expect((await signedOut.patch(resource, { data: { name: "Other" } })).status()).toBe(401);
        expect((await signedOut.post(`${resource}/cancel`)).status()).toBe(401);
        expect((await signedOut.post(`${resource}/reopen`)).status()).toBe(401);
        expect((await signedOut.delete(resource)).status()).toBe(401);
        expect((await api.patch(resource, { data: {} })).status()).toBe(400);
        expect((await api.delete(`${base}/invalid`)).status()).toBe(400);
        const foreignSeries = `/api/v1/churches/${other.church.id}/service-series`;
        expect((await api.get(foreignSeries)).status()).toBe(404);
        expect((await api.post(foreignSeries, { data: {} })).status()).toBe(404);
        const foreignResource = `/api/v1/churches/${other.church.id}/services/${service.id}`;
        const otherApi = other.administrator.context.request;
        expect((await otherApi.patch(foreignResource, { data: { name: "Other" } })).status()).toBe(404);
        expect((await otherApi.post(`${foreignResource}/cancel`)).status()).toBe(404);
        expect((await otherApi.post(`${foreignResource}/reopen`)).status()).toBe(404);
        expect((await otherApi.delete(foreignResource)).status()).toBe(404);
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

test("future Services can be edited, cancelled, reopened and removed while history stays read-only", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/services`;
    const page = await administrator.context.newPage();
    try {
        const created = await api.post(base, { data: input });
        const service = await created.json();
        const endpoint = `${base}/${service.id}`;
        await page.goto(`/${church.slug}/services?month=2027-12`);
        const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: input.name }) });
        await row.getByRole("button", { name: "Edit", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Edit Watch night" });
        await dialog.getByLabel("Name").fill("Year-end worship");
        await dialog.getByRole("button", { name: "Save changes" }).click();
        const edited = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Year-end worship" }) });
        await expect(edited).toBeVisible();
        expect((await api.patch(endpoint, { data: { name: "Stale" }, headers: { "If-Match": created.headers().etag } })).status()).toBe(
            412,
        );
        const changed = await api.patch(endpoint, { data: { endTime: "02:30" } });
        expect(changed.status()).toBe(200);
        expect(await changed.json()).toMatchObject({ name: "Year-end worship", endTime: "02:30", endsNextDay: true });
        await page.reload();

        await edited.getByRole("button", { name: "Cancel Service" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Cancel Service" }).click();
        await expect(edited.getByText("Cancelled", { exact: true })).toBeVisible();
        expect(await (await api.get(endpoint)).json()).toMatchObject({ status: "cancelled" });
        expect((await api.post(`${endpoint}/reopen`)).status()).toBe(200);
        expect((await api.post(`${endpoint}/cancel`)).status()).toBe(200);
        await page.reload();
        await edited.getByRole("button", { name: "Reopen Service" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Reopen Service" }).click();
        await expect(edited.getByRole("button", { name: "Cancel Service" })).toBeVisible();
        await edited.getByRole("button", { name: "Delete Service" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Delete Service" }).click();
        await expect(page.getByText("Service deleted", { exact: true })).toBeVisible();
        await expect(edited).toHaveCount(0);
        expect((await api.get(endpoint)).status()).toBe(404);
        const another = await (await api.post(base, { data: input })).json();
        expect((await api.delete(`${base}/${another.id}`)).status()).toBe(204);

        const history = await (await api.post(base, { data: { ...input, localDate: "2020-01-01" } })).json();
        const historyPath = `${base}/${history.id}`;
        await page.goto(`/${church.slug}/services?month=2020-01`);
        const past = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: input.name }) });
        await expect(past).toBeVisible();
        await expect(past.getByRole("button")).toHaveCount(0);
        expect((await api.patch(historyPath, { data: { name: "History" } })).status()).toBe(409);
        expect((await api.post(`${historyPath}/cancel`)).status()).toBe(409);
        expect((await api.post(`${historyPath}/reopen`)).status()).toBe(409);
        expect((await api.delete(historyPath)).status()).toBe(409);
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("a Service's form comes when it is asked for, refuses hours that go backwards and closes when nothing changed", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const base = `/api/v1/churches/${church.id}/services`;
    const page = await administrator.context.newPage();
    let updates = 0;
    page.on("request", (sent) => {
        if (sent.method() === "POST" && new URL(sent.url()).pathname === `/${church.slug}/services`) updates += 1;
    });
    try {
        const created = await administrator.context.request.post(base, { data: input });
        expect(created.status()).toBe(201);
        await page.goto(`/${church.slug}/services?month=2027-12`);
        const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: input.name }) });
        const dialog = page.getByRole("dialog", { name: "Edit Watch night" });
        await expect(page.getByLabel("End time")).toHaveCount(0);

        await row.getByRole("button", { name: "Edit", exact: true }).press("Enter");
        await expect(dialog.getByLabel("Name")).toBeFocused();
        await dialog.getByRole("button", { name: "Save changes" }).click();
        await expect(page.getByText("No changes to save")).toBeVisible();
        await expect(dialog).toBeHidden();

        await row.getByRole("button", { name: "Edit", exact: true }).click();
        const end = dialog.getByLabel("End time");
        await dialog.getByText("Ends the next day").click();
        await dialog.getByRole("button", { name: "Save changes" }).click();
        await expect(end).toBeFocused();
        await expect(end).toHaveAccessibleDescription(/^The end must be after the start/);
        expect(updates).toBe(0);

        await end.fill("23:45");
        await dialog.getByRole("button", { name: "Save changes" }).click();
        await expect(dialog).toBeHidden();
        await expect(row.getByText(/11:00 PM.*11:45 PM/)).toBeVisible();
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

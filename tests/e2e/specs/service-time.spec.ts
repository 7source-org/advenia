import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { createChurchRunBy } from "../setup/churches";
import { newUserContext } from "../setup/users";

const execFileAsync = promisify(execFile);

test("a Church administrator reviews a repeated local hour with both offsets in the calendar", async ({
    request,
    browser,
    baseURL,
    page,
}) => {
    const administrator = await newUserContext(browser, baseURL!);
    const church = await createChurchRunBy(request, administrator, { country: "US", timeZone: "America/New_York" });
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/services`;
    const path = `/${church.slug}/services?month=2027-11`;
    try {
        const created = await api.post(base, {
            data: { name: "Early worship", localDate: "2027-11-07", startTime: "01:15", endTime: "02:30", endsNextDay: false },
        });
        expect(created.status()).toBe(201);
        const service = await created.json();

        await page.goto(path);
        await expect(page.getByText("Time pending", { exact: true })).toBeVisible();
        await expect(page.getByText("The start time occurs twice.")).toBeVisible();
        await expect(page.getByRole("table").getByText("1 pending start time", { exact: true })).toBeAttached();
        await expect(page.getByRole("button", { name: "Resolve time" })).toHaveCount(0);

        const adminPage = await administrator.context.newPage();
        await adminPage.goto(path);
        await adminPage.getByRole("button", { name: "Resolve time" }).click();
        const dialog = adminPage.getByRole("dialog");
        await expect(dialog.getByRole("radio", { name: "UTC−04:00" })).toBeVisible();
        await dialog.getByRole("radio", { name: "UTC−05:00" }).check();
        await dialog.getByRole("button", { name: "Save time" }).click();
        await expect(dialog).toBeHidden();
        await expect(adminPage.getByText("Time pending", { exact: true })).toHaveCount(0);
        expect(await (await api.get(`${base}/${service.id}`)).json()).toMatchObject({
            startTime: "01:15",
            startsAt: "2027-11-07T06:15:00.000Z",
            timeStatus: "resolved",
        });
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("the Services API exposes a skipped endpoint and accepts a valid replacement with If-Match", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const administrator = await newUserContext(browser, baseURL!);
    const church = await createChurchRunBy(request, administrator, { country: "US", timeZone: "America/New_York" });
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/services`;
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const created = await api.post(base, {
            data: { name: "Watch night", localDate: "2027-03-13", startTime: "23:00", endTime: "02:15", endsNextDay: true },
        });
        expect(created.status()).toBe(201);
        const service = await created.json();
        expect(service).toMatchObject({
            timeStatus: "pending",
            endsAt: null,
            pendingTimes: { start: null, end: { reason: "skipped", offsets: [] } },
        });
        expect(await (await request.get(`${base}?month=2027-03`)).json()).toMatchObject({ data: [service] });

        const item = `${base}/${service.id}`;
        const time = `${item}/time`;
        const choice = { end: { kind: "time", time: "03:15" } };
        expect((await signedOut.patch(time, { data: choice })).status()).toBe(401);
        expect((await request.patch(time, { data: choice })).status()).toBe(403);
        expect((await api.patch(time, { data: { end: { kind: "time", time: "02:45" } } })).status()).toBe(400);
        const before = await api.get(item);
        const headers = { "If-Match": before.headers().etag };
        const updated = await api.patch(time, { data: choice, headers });
        expect(updated.status()).toBe(200);
        expect(await updated.json()).toMatchObject({
            timeStatus: "resolved",
            endTime: "03:15",
            endsAt: "2027-03-14T07:15:00.000Z",
            startsAt: service.startsAt,
        });
        expect((await api.patch(time, { data: choice, headers })).status()).toBe(412);
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), signedOut.dispose()]);
    }
});

test("updated time zone rules send previously resolved hours to review in the calendar and API", async ({ request, browser, baseURL }) => {
    const administrator = await newUserContext(browser, baseURL!);
    const church = await createChurchRunBy(request, administrator);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const month = `${new Date().getUTCFullYear() + 1}-12`;
    const localDate = `${month}-05`;
    const page = await administrator.context.newPage();
    try {
        const created = await api.post(`${base}/services`, {
            data: { name: "Early worship", localDate, startTime: "09:00", endTime: "10:00", endsNextDay: false },
        });
        expect(created.status()).toBe(201);
        const service = await created.json();
        expect(service.timeStatus).toBe("resolved");
        const resource = `${base}/services/${service.id}`;

        // Exercise the startup reconciliation service against a deterministic replacement for this Church's rules.
        await execFileAsync(process.execPath, [
            "--env-file-if-exists=.env",
            "--import",
            "tsx",
            "tests/e2e/setup/reconcile-service-time.ts",
            church.id,
            localDate,
        ]);
        const pending = await api.get(resource);
        expect(pending.headers().etag).not.toBe(created.headers().etag);
        expect(await pending.json()).toMatchObject({
            timeZone: "Africa/Nairobi",
            startTime: "09:00",
            endTime: "10:00",
            startsAt: null,
            endsAt: null,
            timeStatus: "pending",
            pendingTimes: { start: { reason: "repeated", offsets: ["+04:00", "+03:00"] }, end: { reason: "skipped", offsets: [] } },
        });

        await page.goto(`/${church.slug}/services?month=${month}`);
        await expect(page.getByText("Time pending", { exact: true })).toBeVisible();
        await expect(page.getByText("The start time occurs twice.")).toBeVisible();
        await page.getByRole("button", { name: "Resolve time" }).click();
        const dialog = page.getByRole("dialog", { name: "Resolve time for Early worship" });
        await dialog.getByRole("radio", { name: "UTC+03:00" }).check();
        await dialog.getByRole("button", { name: "Save time" }).click();
        await expect(dialog).toBeHidden();
        await expect(page.getByText("The start time occurs twice.")).toHaveCount(0);

        const partial = await api.get(resource);
        expect(await partial.json()).toMatchObject({ startsAt: `${localDate}T06:00:00.000Z`, timeStatus: "pending" });
        const resolved = await api.patch(`${resource}/time`, {
            data: { end: { kind: "time", time: "10:30" } },
            headers: { "If-Match": partial.headers().etag },
        });
        expect(resolved.status()).toBe(200);
        expect(await resolved.json()).toMatchObject({
            timeStatus: "resolved",
            startsAt: `${localDate}T06:00:00.000Z`,
            endsAt: `${localDate}T07:30:00.000Z`,
        });
        await page.reload();
        await expect(page.getByText("Time pending", { exact: true })).toHaveCount(0);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

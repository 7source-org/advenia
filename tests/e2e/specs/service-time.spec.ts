import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { createChurchRunBy, linkToChurch } from "../setup/churches";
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
        await expect(page.getByRole("list", { name: "Days with pending times" })).toHaveText("November 7, 2027 · 1 pending start time");
        await expect(page.getByRole("button", { name: "Resolve time" })).toHaveCount(0);

        const adminPage = await administrator.context.newPage();
        await adminPage.goto(path);
        await adminPage.getByRole("button", { name: "Resolve time" }).click();
        const dialog = adminPage.getByRole("dialog");
        await expect(dialog.getByRole("radio", { name: "UTC−04:00" })).toBeVisible();
        // Saving with nothing chosen says what is missing, there
        await dialog.getByRole("button", { name: "Save time" }).click();
        await expect(dialog.getByRole("group", { name: "Start time" })).toHaveAccessibleDescription("Choose at least one time to resolve");
        await expect(dialog.getByRole("radio", { name: "UTC−04:00" })).toBeFocused();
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

test("published Schedules keep responses while Service hours are reviewed and request new responses for a replacement hour", async ({
    request,
    browser,
    baseURL,
}) => {
    const administrator = await newUserContext(browser, baseURL!);
    const church = await createChurchRunBy(request, administrator);
    const person = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const personApi = person.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const month = `${new Date().getUTCFullYear() + 1}-12`;
    const localDate = `${month}-05`;
    const page = await administrator.context.newPage();
    try {
        expect((await api.patch(base, { data: { requireConsent: false, confirmationDeadlineDays: 2 } })).status()).toBe(200);
        const personId = await linkToChurch(api, church, person);
        const ministry = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const position = await (
            await api.post(`${base}/ministries/${ministry.id}/positions`, {
                data: { name: "Vocals", defaultCoverage: 1 },
            })
        ).json();
        const created = await api.post(`${base}/services`, {
            data: {
                name: "Early worship",
                localDate,
                startTime: "09:00",
                endTime: "10:00",
                endsNextDay: false,
                ministries: [{ ministryId: ministry.id, positions: [{ positionId: position.id }] }],
            },
        });
        expect(created.status()).toBe(201);
        const service = await created.json();
        expect(service.timeStatus).toBe("resolved");
        const resource = `${base}/services/${service.id}`;

        const schedulePath = `${base}/schedules/${service.id}/${ministry.id}`;
        const draft = await api.post(`${schedulePath}/assignments`, { data: { personId, positionId: position.id } });
        expect(draft.status()).toBe(201);
        const assignmentId = (await draft.json()).positions[0].assignments[0].id;
        const publication = await api.post(`${schedulePath}/publish`);
        expect(publication.status()).toBe(200);
        const publishedAt = (await publication.json()).publishedAt;
        const responsePath = `${schedulePath}/assignments/${assignmentId}/respond`;
        expect((await personApi.post(responsePath, { data: { response: "confirm", publishedAt } })).status()).toBe(200);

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

        const schedule = await personApi.get(schedulePath);
        expect(schedule.status()).toBe(200);
        expect(await schedule.json()).toMatchObject({
            status: "published",
            publishedAt,
            confirmationDeadline: `${month}-03`,
            service: { timeStatus: "pending" },
            positions: [{ assignments: [{ status: "confirmed", id: assignmentId, canDecline: false }] }],
        });
        const suspended = await personApi.post(responsePath, { data: { response: "decline", publishedAt } });
        expect(suspended.status()).toBe(409);
        expect((await suspended.json()).error.code).toBe("SCHEDULE_SERVICE_TIME_PENDING");
        const personPage = await person.context.newPage();
        const detail = `/${church.slug}/schedules/${service.id}/${ministry.id}`;
        await personPage.goto(detail);
        await expect(personPage.getByRole("alert").filter({ hasText: "Responses are suspended." })).toBeVisible();
        await expect(personPage.getByText("Confirmed", { exact: true })).toBeVisible();
        await expect(personPage.getByRole("button", { name: "Decline", exact: true })).toHaveCount(0);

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
        expect(await (await personApi.get(schedulePath)).json()).toMatchObject({
            publishedAt,
            service: { timeStatus: "pending" },
            positions: [{ assignments: [{ status: "confirmed" }] }],
        });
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
        const recovered = await (await personApi.get(schedulePath)).json();
        expect(recovered).toMatchObject({
            service: { timeStatus: "resolved", endTime: "10:30" },
            positions: [{ assignments: [{ status: "pending", id: assignmentId, canConfirm: true }] }],
        });
        expect(recovered.publishedAt).not.toBe(publishedAt);
        const stale = await personApi.post(responsePath, { data: { response: "confirm", publishedAt } });
        expect(stale.status()).toBe(409);
        expect((await stale.json()).error.code).toBe("SCHEDULE_PUBLICATION_CHANGED");
        await personPage.reload();
        await expect(personPage.getByText("Responses are suspended.", { exact: false })).toHaveCount(0);
        await personPage.getByRole("button", { name: "Confirm", exact: true }).click();
        await expect(personPage.getByText("Confirmed", { exact: true })).toBeVisible();
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), person.context.close()]);
    }
});

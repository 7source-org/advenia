import { expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

test("a leader filters the month and creates a private Draft from the Service plan", async ({ request, browser, baseURL, playwright }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!);
    const unsigned = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const personId = await linkToChurch(api, church, leader);
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const welcome = await (await api.post(`${base}/ministries`, { data: { name: "Welcome" } })).json();
        const positionId = `implicit:${music.id}`;
        const created = await api.post(`${base}/services`, {
            data: {
                name: "Watch night",
                localDate: "2028-12-31",
                startTime: "23:00",
                endTime: "01:00",
                endsNextDay: true,
                ministries: [
                    { ministryId: music.id, positions: [{ positionId, coverageOverride: 3 }] },
                    { ministryId: welcome.id, positions: [{ positionId: `implicit:${welcome.id}` }] },
                ],
            },
        });
        expect(created.status()).toBe(201);
        const service = await created.json();
        const month = `${base}/schedules?month=2028-12`;
        const path = `${base}/schedules/${service.id}/${music.id}`;
        expect((await unsigned.get(month)).status()).toBe(401);
        expect((await leader.context.request.get(path)).status()).toBe(403);
        expect((await api.post(`${base}/ministries/${music.id}/leaders`, { data: { personId } })).status()).toBe(201);
        expect((await leader.context.request.get(`${month}&ministryId=${welcome.id}`)).status()).toBe(403);
        expect((await api.get(`${month}&ministryId=invalid`)).status()).toBe(400);

        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/schedules?month=2028-12`);
        await expect(page.getByRole("link", { name: "Welcome" })).toBeVisible();
        await page.getByLabel("Ministry", { exact: true }).selectOption(music.id);
        await page.getByRole("button", { name: "Filter" }).click();
        await expect(page.getByRole("link", { name: "Welcome" })).toHaveCount(0);
        await expect(page.getByText(/December 31, 2028.*next day/)).toBeVisible();
        await page.getByRole("link", { name: "Music" }).click();
        await expect(page.getByText("No schedule")).toBeVisible();
        await expect(page.getByText("Coverage target: 3")).toBeVisible();

        const absent = await leader.context.request.get(path);
        expect(absent.ok()).toBe(true);
        expect(await absent.json()).toMatchObject({ id: null, status: "absent" });
        await page.getByLabel("Target override").fill("4");
        await page.getByRole("button", { name: "Save target" }).click();
        await expect(page.getByText("Coverage target: 4")).toBeVisible();
        await page.getByRole("link", { name: "Back to Schedules" }).click();
        await expect(page.getByText("Draft", { exact: true })).toBeVisible();
        expect((await request.get(path)).ok()).toBe(true);
        expect(await (await request.get(path)).json()).toMatchObject({ status: "absent", canEdit: false });

        const draft = await leader.context.request.get(path);
        expect(
            (
                await leader.context.request.patch(path, {
                    data: { positionId, targetOverride: 5 },
                    headers: { "If-Match": absent.headers().etag! },
                })
            ).status(),
        ).toBe(412);
        const updated = await leader.context.request.patch(path, {
            data: { positionId, targetOverride: 5 },
            headers: { "If-Match": draft.headers().etag! },
        });
        expect(updated.ok()).toBe(true);
        expect(await updated.json()).toMatchObject({ status: "draft", positions: [{ positionId, target: 5 }] });
        expect(await (await leader.context.request.get(month)).json()).toMatchObject({
            data: [{ ministries: [{ ministryId: music.id, status: "draft" }] }],
        });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), leader.context.close(), unsigned.dispose()]);
    }
});

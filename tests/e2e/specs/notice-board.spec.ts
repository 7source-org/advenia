import { type Browser, type APIRequestContext, expect, test } from "@playwright/test";
import { createReadKey } from "../setup/api-keys";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

/** Tomorrow (UTC, the browser's zone): the Church's next Service, so the Home shows it. */
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

/**
 * A Church not requiring Consent whose next Service, tomorrow, expects Music (its implicit Position, two places) and
 * Welcome: Music is published with the member in one place, Welcome is not. `leader` leads Welcome.
 */
async function noticeBoardChurch(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const [member, leader] = [
        await newUserContext(browser, baseURL, {}, "Mia Member"),
        await newUserContext(browser, baseURL, {}, "Leo Leader"),
    ];
    expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
    const memberId = await linkToChurch(api, church, member);
    const leaderId = await linkToChurch(api, church, leader);
    const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
    const welcome = await (await api.post(`${base}/ministries`, { data: { name: "Welcome" } })).json();
    expect((await api.post(`${base}/ministries/${welcome.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
    const localDate = tomorrow();
    const created = await api.post(`${base}/services`, {
        data: {
            name: "Sabbath worship",
            localDate,
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [
                { ministryId: music.id, positions: [{ positionId: `implicit:${music.id}`, coverageOverride: 2 }] },
                { ministryId: welcome.id, positions: [{ positionId: `implicit:${welcome.id}` }] },
            ],
        },
    });
    expect(created.status()).toBe(201);
    const service = await created.json();
    const publishMusic = async () => {
        const path = `${base}/schedules/${service.id}/${music.id}`;
        const added = await api.post(`${path}/assignments`, { data: { personId: memberId, positionId: `implicit:${music.id}` } });
        expect(added.status()).toBe(201);
        expect((await api.post(`${path}/publish`)).status()).toBe(200);
    };
    return {
        ...{ church, administrator, member, leader, api, base, music, welcome, service, localDate, memberId, publishMusic },
        path: `/${church.slug}/schedules/${service.id}`,
        endpoint: `${base}/schedules/${service.id}`,
        close: async () => {
            await request.delete(base, { data: { name: church.name } });
            await Promise.all([administrator, member, leader].map(({ context }) => context.close()));
        },
    };
}

for (const { device, viewport, sideBySide } of [
    { device: "a computer", viewport: { width: 1280, height: 800 }, sideBySide: true },
    { device: "a phone", viewport: { width: 390, height: 844 }, sideBySide: false },
]) {
    test(`a person opens the Unified Schedule from the Schedules page and the Home on ${device}`, async ({ request, browser, baseURL }) => {
        const f = await noticeBoardChurch(request, browser, baseURL!);
        try {
            await f.publishMusic();
            const page = await f.member.context.newPage();
            await page.setViewportSize(viewport);
            const music = page.getByRole("region", { name: "Music" });

            await page.goto(`/${f.church.slug}/schedules?month=${f.localDate.slice(0, 7)}`);
            await page.getByRole("link", { name: "Sabbath worship" }).click();
            await expect(page).toHaveURL(new RegExp(`${f.path}\\?`));
            await expect(page.getByRole("heading", { level: 1, name: "Sabbath worship" })).toBeVisible();
            await expect(music.getByRole("listitem")).toHaveText(["Mia Member", "Open"]);
            // Neither how she responded nor what is not published
            await expect(page.getByText("Pending")).toHaveCount(0);
            await expect(page.getByText("Welcome")).toHaveCount(0);

            await page.goto(`/${f.church.slug}`);
            await page.getByRole("region", { name: "Sabbath worship" }).getByRole("link", { name: "View schedules", exact: true }).click();
            await expect(page).toHaveURL(f.path);
            await expect(music).toBeVisible();

            // A second Ministry: beside the first on a computer, below it on a phone
            const welcomePath = `${f.base}/schedules/${f.service.id}/${f.welcome.id}`;
            const data = { personId: f.memberId, positionId: `implicit:${f.welcome.id}` };
            expect((await f.api.post(`${welcomePath}/assignments`, { data })).status()).toBe(201);
            expect((await f.api.post(`${welcomePath}/publish`)).status()).toBe(200);
            await page.reload();
            const welcome = page.getByRole("region", { name: "Welcome" });
            await expect(welcome).toBeVisible();
            const [first, second] = [(await music.boundingBox())!, (await welcome.boundingBox())!];
            expect(second.x > first.x).toBe(sideBySide);
            expect(second.y > first.y).toBe(!sideBySide);

            await music.getByRole("link", { name: "Music" }).click();
            await expect(page.getByRole("heading", { level: 1, name: "Music" })).toBeVisible();
            await expect(page.getByRole("button", { name: "Confirm", exact: true })).toBeVisible();
        } finally {
            await f.close();
        }
    });
}

test("before anything is published, only those who may print open the Unified Schedule", async ({ request, browser, baseURL }) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    try {
        const leaderPage = await f.leader.context.newPage();
        await leaderPage.goto(`/${f.church.slug}`);
        await leaderPage
            .getByRole("region", { name: "Sabbath worship" })
            .getByRole("link", { name: "View schedules", exact: true })
            .click();
        await expect(leaderPage.getByText("No Schedules published for this Service yet")).toBeVisible();
        await expect(leaderPage.getByRole("main").getByRole("listitem")).toHaveText(["Music", "Welcome"]);

        const memberPage = await f.member.context.newPage();
        await memberPage.goto(f.path);
        await expect(memberPage.getByRole("heading", { name: "Page not found" })).toBeVisible();

        await f.publishMusic();
        expect((await f.api.post(`${f.base}/services/${f.service.id}/cancel`)).status()).toBe(200);
        await memberPage.goto(f.path);
        await expect(memberPage.getByText("Cancelled", { exact: true })).toBeVisible();
        await expect(memberPage.getByText("This Service was cancelled. Responses are closed.")).toBeVisible();
    } finally {
        await f.close();
    }
});

test("the API answers the Unified Schedule as JSON to whoever may see the Church's Schedules", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    const stranger = await newUserContext(browser, baseURL!);
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        expect((await f.member.context.request.get(f.endpoint)).status()).toBe(404);
        await f.publishMusic();

        const answer = await f.member.context.request.get(f.endpoint);
        expect(answer.status()).toBe(200);
        const schedule = await answer.json();
        expect(schedule).toMatchObject({
            service: { id: f.service.id, name: "Sabbath worship", localDate: f.localDate, status: "scheduled" },
            ministries: [
                {
                    ministryId: f.music.id,
                    name: "Music",
                    positions: [
                        {
                            positionId: `implicit:${f.music.id}`,
                            name: null,
                            people: [{ person: { personId: f.memberId, name: "Mia Member" }, awaitingConsent: false, removed: false }],
                            vacancies: 1,
                        },
                    ],
                },
            ],
            unpublished: [],
            canPrint: false,
        });
        expect(await (await f.leader.context.request.get(f.endpoint)).json()).toMatchObject({
            unpublished: [{ ministryId: f.welcome.id, name: "Welcome" }],
            canPrint: true,
        });
        // The Instance administrator reads it, with nothing to print
        expect(await (await request.get(f.endpoint)).json()).toMatchObject({ unpublished: [], canPrint: false });

        const key = await createReadKey(await f.member.context.newPage());
        const byKey = await signedOut.get(f.endpoint, { headers: { "x-api-key": key } });
        expect(byKey.status()).toBe(200);
        expect(await byKey.json()).toEqual(schedule);

        expect((await signedOut.get(f.endpoint)).status()).toBe(401);
        expect((await stranger.context.request.get(f.endpoint)).status()).toBe(404);
        expect((await f.api.get(`${f.base}/schedules/not-an-id`)).status()).toBe(400);
        expect((await f.api.get(`${f.base}/schedules/${f.church.id}`)).status()).toBe(404);
    } finally {
        await f.close();
        await Promise.all([stranger.context.close(), signedOut.dispose()]);
    }
});

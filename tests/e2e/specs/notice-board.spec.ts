import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { type Browser, type APIRequestContext, expect, test } from "@playwright/test";
import { createReadKey } from "../setup/api-keys";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";
import { readPdf } from "../../helpers/pdf";
import { versesIn } from "../../helpers/verses";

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
        ...{ church, administrator, member, leader, api, base, music, welcome, service, localDate, memberId, leaderId, publishMusic },
        month: localDate.slice(0, 7),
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
            await expect(page.getByRole("region", { name: "Welcome" })).toHaveCount(0);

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
            await expect(page.getByRole("button", { name: "Confirm Mia Member", exact: true })).toBeVisible();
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
        expect((await memberPage.goto(f.path))?.status()).toBe(404);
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

test("a refused Schedule and an unknown Ministry in the filter answer 404 inside the menu", async ({ request, browser, baseURL }) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    try {
        const page = await f.member.context.newPage();
        const schedules = `/${f.church.slug}/schedules`;
        const refused = [
            f.path, // Nothing published yet
            `${f.path}/${f.music.id}`, // A Draft of a Ministry the member does not lead
            `${schedules}/unknown`,
            `${schedules}?ministryId=unknown`,
            `${schedules}?ministryId=${f.church.id}`, // An id that is no Ministry's
            `/${f.church.slug}-unknown/schedules`,
        ];
        for (const path of refused) {
            expect((await page.goto(path))?.status(), path).toBe(404);
            await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
            await expect(page.getByRole("link", { name: "API keys" })).toBeVisible();
        }
        expect((await page.goto(schedules))?.status()).toBe(200);
    } finally {
        await f.close();
    }
});

test("a page that failed to be read keeps the menu, and Try again reads it again", async ({ request, browser, baseURL }) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    const setSchedule = (state: "break" | "repair") =>
        promisify(execFile)(process.execPath, [
            "--env-file-if-exists=.env",
            "--import",
            "tsx",
            "tests/e2e/setup/break-schedule.ts",
            f.service.id,
            f.music.id,
            state,
        ]);
    try {
        await f.publishMusic();
        await setSchedule("break");
        const page = await f.administrator.context.newPage();
        await page.goto(`${f.path}/${f.music.id}`);
        const failed = page.getByRole("heading", { level: 1, name: "Something went wrong" });
        await expect(failed).toBeVisible();
        await expect(page.getByRole("link", { name: "API keys" })).toBeVisible();
        await expect(page.getByRole("banner")).toBeVisible();
        await expectAccessible(page, { label: "a page error inside the app", colorSchemes: ["light", "dark"] });

        await setSchedule("repair");
        await page.getByRole("button", { name: "Try again" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Music" })).toBeVisible();
        await expect(failed).toHaveCount(0);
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

test("a leader downloads the sheet after reading what is not published; who only serves has no button", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    try {
        const page = await f.leader.context.newPage();
        const panel = page.getByRole("region", { name: "Notice board" });
        await page.goto(f.path);
        await expect(page.getByText("No Schedules published for this Service yet")).toBeVisible();
        await expect(panel).toHaveCount(0);

        await f.publishMusic();
        await page.reload();
        await expect(panel.getByText("These Ministries have not published and will not be on the sheet:")).toBeVisible();
        await expect(panel.getByRole("listitem")).toHaveText(["Welcome"]);
        const [download] = await Promise.all([page.waitForEvent("download"), panel.getByRole("button", { name: "Download PDF" }).click()]);
        expect(download.suggestedFilename()).toContain(`Sabbath worship - ${f.localDate}.pdf`);
        const { pages } = await readPdf(await readFile(await download.path()));
        expect(pages).toHaveLength(1);
        expect(pages[0]).toContain("Music Mia Member");
        expect(pages[0]).not.toContain("Welcome");

        // Refused, it says why and can be tried again
        await page.route(`**${f.endpoint}`, (route) => route.fulfill({ status: 429, json: {} }));
        await panel.getByRole("button", { name: "Download PDF" }).click();
        await expect(page.getByText("Too many sheets in a minute: wait a minute and try again.")).toBeVisible();
        await expect(panel.getByRole("button", { name: "Download PDF" })).toBeEnabled();

        const memberPage = await f.member.context.newPage();
        await memberPage.goto(f.path);
        await expect(memberPage.getByRole("region", { name: "Music" })).toBeVisible();
        await expect(memberPage.getByRole("button", { name: "Download PDF" })).toHaveCount(0);
        await expect(memberPage.getByRole("region", { name: "Welcome" })).toHaveCount(0);

        expect((await f.api.post(`${f.base}/services/${f.service.id}/cancel`)).status()).toBe(200);
        await page.reload();
        await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
        await expect(panel).toHaveCount(0);
    } finally {
        await f.close();
    }
});

test("the API answers the sheet as PDF by Accept, to whoever may print", async ({ request, browser, baseURL }) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    const pdf = { headers: { Accept: "application/pdf" } };
    const leader = f.leader.context.request;
    try {
        const nothing = await leader.get(f.endpoint, pdf);
        expect(nothing.status()).toBe(409);
        expect((await nothing.json()).error.code).toBe("SCHEDULE_NOTHING_PUBLISHED");

        await f.publishMusic();
        const sheet = await leader.get(f.endpoint, pdf);
        expect(sheet.status()).toBe(200);
        expect(sheet.headers()["content-type"]).toBe("application/pdf");
        expect(sheet.headers()["content-disposition"]).toMatch(/^attachment;/);
        const { pages } = await readPdf(await sheet.body());
        expect(pages[0]).toContain("Mia Member");
        expect(versesIn(pages[0]!, "en")).toHaveLength(1);

        for (const reader of [f.member.context.request, request]) expect((await reader.get(f.endpoint, pdf)).status()).toBe(403);

        const csv = await leader.get(f.endpoint, { headers: { Accept: "text/csv" } });
        expect(csv.status()).toBe(406);
        expect((await csv.json()).error.code).toBe("REPORT_FORMAT_NOT_ACCEPTABLE");

        expect((await f.api.post(`${f.base}/services/${f.service.id}/cancel`)).status()).toBe(200);
        const cancelled = await leader.get(f.endpoint, pdf);
        expect(cancelled.status()).toBe(409);
        expect((await cancelled.json()).error.code).toBe("SCHEDULE_SERVICE_CANCELLED");
    } finally {
        await f.close();
    }
});

test("a leader prints the month of the Ministries they lead, after reading what is not published", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    try {
        await f.publishMusic();
        const page = await f.leader.context.newPage();
        const dialog = page.getByRole("dialog", { name: /^Notice board/ });
        const ministry = dialog.getByRole("combobox", { name: "What to print" });
        const download = dialog.getByRole("button", { name: "Download PDF" });
        const schedules = `/${f.church.slug}/schedules?month=${f.month}`;

        // Leading Welcome only, which has published nothing: it is chosen, and there is nothing to print
        await page.goto(schedules);
        await page.getByRole("button", { name: "Notice board" }).click();
        await expect(ministry).toContainText("Welcome");
        expect((await dialog.boundingBox())!.width).toBeGreaterThan(450);
        await expect(dialog.getByText("Nothing is published for this month yet, so there is nothing to print.")).toBeVisible();
        await expect(dialog.getByRole("listitem")).toHaveText([/^Sabbath worship/]);
        await expect(download).toHaveCount(0);
        await ministry.click();
        await expect(page.getByRole("option")).toHaveText(["Welcome"]);
        await page.keyboard.press("Escape");

        // Leading Music too, and looking at it
        expect((await f.api.post(`${f.base}/ministries/${f.music.id}/leaders`, { data: { personId: f.leaderId } })).status()).toBe(201);
        const vespers = {
            ...{ name: "Vespers", localDate: f.localDate, startTime: "18:00", endTime: "19:00", endsNextDay: false },
            ministries: [{ ministryId: f.music.id, positions: [{ positionId: `implicit:${f.music.id}` }] }],
        };
        expect((await f.api.post(`${f.base}/services`, { data: vespers })).status()).toBe(201);
        await page.goto(`${schedules}&ministryId=${f.music.id}`);
        await page.getByRole("button", { name: "Notice board" }).click();
        await expect(ministry).toContainText("Music");
        await expect(dialog.getByText("These Services have no published Schedule and will not be on the sheet:")).toBeVisible();
        await expect(dialog.getByRole("listitem")).toHaveText([/^Vespers/]);
        const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
        expect(file.suggestedFilename()).toContain(`Music - ${f.month}.pdf`);
        const { pages } = await readPdf(await readFile(await file.path()));
        expect(pages).toHaveLength(1);
        expect(pages[0]).toContain("Sabbath worship");
        expect(pages[0]).toContain("Mia Member");
        expect(pages[0]).not.toContain("Vespers");

        await ministry.click();
        await page.getByRole("option", { name: "Welcome" }).click();
        await expect(dialog.getByText("Nothing is published for this month yet, so there is nothing to print.")).toBeVisible();
        await expect(download).toHaveCount(0);

        const memberPage = await f.member.context.newPage();
        await memberPage.goto(schedules);
        await expect(memberPage.getByRole("link", { name: "Sabbath worship" })).toBeVisible();
        await expect(memberPage.getByRole("button", { name: "Notice board" })).toHaveCount(0);
    } finally {
        await f.close();
    }
});

test("the API answers a Ministry's month as JSON and PDF to whoever manages it", async ({ request, browser, baseURL, playwright }) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const pdf = { headers: { Accept: "application/pdf" } };
    const of = (ministryId: string, month = f.month) => `${f.base}/schedules/monthly?month=${month}&ministryId=${ministryId}`;
    const leader = f.leader.context.request;
    const codeOf = async (response: { json: () => Promise<{ error: { code: string } }> }) => (await response.json()).error.code;
    try {
        const nothing = await leader.get(of(f.welcome.id), pdf);
        expect(nothing.status()).toBe(409);
        expect(await codeOf(nothing)).toBe("SCHEDULE_NOTHING_PUBLISHED");

        await f.publishMusic();
        const answer = await f.api.get(of(f.music.id));
        expect(answer.status()).toBe(200);
        expect(await answer.json()).toMatchObject({
            month: f.month,
            ministry: { ministryId: f.music.id, name: "Music" },
            services: [
                {
                    service: { id: f.service.id, name: "Sabbath worship", localDate: f.localDate },
                    positions: [{ name: null, people: [{ person: { personId: f.memberId, name: "Mia Member" } }], vacancies: 1 }],
                },
            ],
            unpublished: [],
        });
        expect(await (await leader.get(of(f.welcome.id))).json()).toMatchObject({ services: [], unpublished: [{ id: f.service.id }] });

        const sheet = await f.api.get(of(f.music.id), pdf);
        expect(sheet.status()).toBe(200);
        expect(sheet.headers()["content-type"]).toBe("application/pdf");
        expect(sheet.headers()["content-disposition"]).toMatch(/^attachment;/);
        const { pages } = await readPdf(await sheet.body());
        expect(pages[0]).toContain("Mia Member");
        expect(versesIn(pages[0]!, "en")).toHaveLength(1);

        const key = await createReadKey(await f.leader.context.newPage());
        expect((await signedOut.get(of(f.welcome.id), { headers: { "x-api-key": key } })).status()).toBe(200);

        for (const options of [{}, pdf]) {
            expect((await signedOut.get(of(f.music.id), options)).status()).toBe(401);
            for (const reader of [f.member.context.request, request]) {
                expect((await reader.get(of(f.music.id), options)).status()).toBe(403);
            }
            const another = await leader.get(of(f.music.id), options);
            expect(another.status()).toBe(404);
            expect(await codeOf(another)).toBe("MINISTRY_NOT_FOUND");
        }
        for (const bad of [of(f.music.id, "2028-13"), of("music"), `${f.base}/schedules/monthly?ministryId=${f.music.id}`]) {
            expect((await f.api.get(bad)).status()).toBe(400);
        }
        const csv = await f.api.get(of(f.music.id), { headers: { Accept: "text/csv" } });
        expect(csv.status()).toBe(406);
        expect(await codeOf(csv)).toBe("REPORT_FORMAT_NOT_ACCEPTABLE");
    } finally {
        await f.close();
        await signedOut.dispose();
    }
});

test("a Church administrator prints the whole month at once, by Ministry and by Service", async ({ request, browser, baseURL }) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    try {
        await f.publishMusic();
        const page = await f.administrator.context.newPage();
        const dialog = page.getByRole("dialog", { name: /^Notice board/ });
        const what = dialog.getByRole("combobox", { name: "What to print" });
        const download = async () => {
            const [file] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download PDF" }).click()]);
            return { name: file.suggestedFilename(), pages: (await readPdf(await readFile(await file.path()))).pages };
        };

        await page.goto(`/${f.church.slug}/schedules?month=${f.month}`);
        await page.getByRole("button", { name: "Notice board" }).click();
        await expect(what).toContainText("Every Ministry");
        await expect(dialog.getByText("Not published yet, and will not be on the sheets:")).toBeVisible();
        await expect(dialog.getByRole("listitem")).toHaveText([/^Sabbath worship.*Welcome$/]);
        const ministries = await download();
        expect(ministries.name).toContain(`${f.month}.pdf`);
        expect(ministries.pages).toHaveLength(1);
        expect(ministries.pages[0]).toMatch(/Music .*Sabbath worship .*Mia Member/);

        await what.click();
        await expect(page.getByRole("option")).toHaveText(["Every Ministry", "Every Service of the month", "Music", "Welcome"]);
        await page.getByRole("option", { name: "Every Service of the month" }).click();
        await expect(dialog.getByRole("listitem")).toHaveText([/^Sabbath worship.*Welcome$/]);
        const services = await download();
        expect(services.name).toContain(`${f.month}.pdf`);
        expect(services.name).not.toBe(ministries.name);
        expect(services.pages).toHaveLength(1);
        expect(services.pages[0]).toMatch(/Sabbath worship .*Music Mia Member/);
    } finally {
        await f.close();
    }
});

test("the month's dialog tells which Services have their hours under review, and prints them anyway", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    try {
        expect((await f.api.patch(f.base, { data: { timeZone: "America/New_York" } })).status()).toBe(200);
        const vigil = {
            ...{ name: "Vigil", localDate: "2028-11-04", startTime: "01:30", endTime: "03:00", endsNextDay: false },
            ministries: [{ ministryId: f.music.id, positions: [{ positionId: `implicit:${f.music.id}` }] }],
        };
        const created = await f.api.post(`${f.base}/services`, { data: vigil });
        expect(created.status()).toBe(201);
        const { id } = await created.json();
        const schedule = `${f.base}/schedules/${id}/${f.music.id}`;
        const assignment = { personId: f.memberId, positionId: `implicit:${f.music.id}` };
        expect((await f.api.post(`${schedule}/assignments`, { data: assignment })).status()).toBe(201);
        expect((await f.api.post(`${schedule}/publish`)).status()).toBe(200);
        // 01:30 happens twice on this night in New York
        const moved = await f.api.patch(`${f.base}/services/${id}`, { data: { localDate: "2028-11-05" } });
        expect(moved.status()).toBe(200);
        expect((await moved.json()).timeStatus).toBe("pending");

        const page = await f.administrator.context.newPage();
        const dialog = page.getByRole("dialog", { name: /^Notice board/ });
        await page.goto(`/${f.church.slug}/schedules?month=2028-11`);
        await page.getByRole("button", { name: "Notice board" }).click();
        for (const option of ["Every Ministry", "Every Service of the month", "Music"]) {
            await dialog.getByRole("combobox", { name: "What to print" }).click();
            await page.getByRole("option", { name: option }).click();
            await expect(
                dialog.getByText("The hours of these Services are under review: they will be printed as announced."),
            ).toBeVisible();
            await expect(dialog.getByRole("listitem")).toHaveText([/^Vigil/]);
            const [file] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download PDF" }).click()]);
            expect((await readPdf(await readFile(await file.path()))).pages[0]).toMatch(/1:30\sAM – 3:00\sAM/);
        }
    } finally {
        await f.close();
    }
});

test("the API prints a whole month as PDF to Church administrators only", async ({ request, browser, baseURL, playwright }) => {
    const f = await noticeBoardChurch(request, browser, baseURL!);
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const codeOf = async (response: { json: () => Promise<{ error: { code: string } }> }) => (await response.json()).error.code;
    const pdf = { headers: { Accept: "application/pdf" } };
    try {
        for (const address of ["monthly", "unified"]) {
            const nothing = await f.api.get(`${f.base}/schedules/${address}?month=${f.month}`, pdf);
            expect(nothing.status(), address).toBe(409);
            expect(await codeOf(nothing)).toBe("SCHEDULE_NOTHING_PUBLISHED");
        }
        await f.publishMusic();
        const key = await createReadKey(await f.administrator.context.newPage());
        for (const address of ["monthly", "unified"]) {
            const path = `${f.base}/schedules/${address}?month=${f.month}`;
            const sheets = await f.api.get(path, pdf);
            expect(sheets.status(), address).toBe(200);
            expect(sheets.headers()["content-type"]).toBe("application/pdf");
            expect(sheets.headers()["content-disposition"]).toMatch(/^attachment;/);
            expect((await readPdf(await sheets.body())).pages[0]).toContain("Mia Member");
            expect((await signedOut.get(path, { headers: { ...pdf.headers, "x-api-key": key } })).status(), address).toBe(200);

            const json = await f.api.get(path, { headers: { Accept: "application/json" } });
            expect(json.status(), address).toBe(406);
            expect(await codeOf(json)).toBe("REPORT_FORMAT_NOT_ACCEPTABLE");
            expect((await signedOut.get(path, pdf)).status(), address).toBe(401);
            for (const reader of [f.leader.context.request, f.member.context.request, request]) {
                expect((await reader.get(path, pdf)).status(), address).toBe(403);
            }
            for (const query of ["", "?month=2028-13"]) {
                expect((await f.api.get(`${f.base}/schedules/${address}${query}`, pdf)).status(), address).toBe(400);
            }
        }
    } finally {
        await f.close();
        await signedOut.dispose();
    }
});

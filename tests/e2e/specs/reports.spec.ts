import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { createReadKey } from "../setup/api-keys";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

const BOM = [0xef, 0xbb, 0xbf];

/**
 * A Church without Require consent, Sound and Music, and a Service in November 2028 whose published Schedules assign
 * Amara (Sound) and Bongani (Music); Chidi serves in Sound without an Assignment.
 */
async function reportedChurch(api: APIRequestContext, church: { id: string }) {
    const base = `/api/v1/churches/${church.id}`;
    expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
    const ministry = async (name: string) => (await api.post(`${base}/ministries`, { data: { name: `${name} ${unique()}` } })).json();
    const sound = await ministry("Sound");
    const music = await ministry("Music");
    let phone = 0;
    const person = async (name: string, ministryId: string) => {
        phone += 1;
        const created = await api.post(`${base}/persons`, { data: { name, phone: `0712 345 0${10 + phone}`, ministryIds: [ministryId] } });
        expect(created.status()).toBe(201);
        return created.json();
    };
    const amara = await person("Amara Okafor", sound.id);
    const bongani = await person("Bongani Dlamini", music.id);
    const chidi = await person("Chidi Eze", sound.id);
    const service = await (
        await api.post(`${base}/services`, {
            data: {
                name: `Sabbath ${unique()}`,
                localDate: "2028-11-04",
                startTime: "09:00",
                endTime: "10:30",
                endsNextDay: false,
                ministries: [
                    { ministryId: sound.id, positions: [{ positionId: `implicit:${sound.id}` }] },
                    { ministryId: music.id, positions: [{ positionId: `implicit:${music.id}` }] },
                ],
            },
        })
    ).json();
    for (const [ministry, someone] of [
        [sound, amara],
        [music, bongani],
    ]) {
        const path = `${base}/schedules/${service.id}/${ministry.id}`;
        expect(
            (await api.post(`${path}/assignments`, { data: { personId: someone.id, positionId: `implicit:${ministry.id}` } })).status(),
        ).toBe(201);
        expect((await api.post(`${path}/publish`)).ok()).toBe(true);
    }
    return { base, sound, music, amara, bongani, chidi };
}

const november = "from=2028-11-01&to=2028-11-30";

test("an administrator opens Participation per Person, filters, sorts and downloads it as CSV; a leader sees their Ministry only", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const leader = await newUserContext(browser, baseURL!, {}, "Kofi Leader");
    try {
        const { base, sound, music } = await reportedChurch(api, church);
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}`);
        await page.getByRole("link", { name: "Reports" }).click();
        // The first visit compiles the page on `next dev`
        await expect(page.getByRole("heading", { name: "Participation per Person" })).toBeVisible({ timeout: 60_000 });
        await expect(page).toHaveURL(new RegExp(`/${church.slug}/reports/participation`));

        // This month has nothing yet: November 2028 has the Service
        await page.goto(`/${church.slug}/reports/participation?${november}`);
        const table = page.getByRole("table");
        await expect(table.getByRole("row").filter({ hasText: "Amara Okafor" })).toContainText("1");
        await expect(table.getByRole("row").filter({ hasText: "Bongani Dlamini" })).toBeVisible();
        await expect(table.getByRole("row").filter({ hasText: "Chidi Eze" })).toBeVisible();
        await expect(page.getByRole("definition").nth(2)).toHaveText("2");

        // Sorting goes through the address, most Pending first
        await table.getByRole("button", { name: "Pending/No response" }).click();
        await expect(page).toHaveURL(/sort=pendingOrNoResponse%3Aasc/);
        await table.getByRole("button", { name: "Pending/No response" }).click();
        await expect(page).toHaveURL(/sort=pendingOrNoResponse%3Adesc/);
        await expect(table.getByRole("row").nth(3)).toContainText("Chidi Eze");

        // One Ministry only
        await page.getByRole("button", { name: /Ministries/ }).click();
        await page.getByRole("menuitemcheckbox", { name: sound.name }).click();
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Show Report" }).click();
        await expect(page).toHaveURL(new RegExp(`ministryId=${sound.id}`));
        await expect(table.getByRole("row").filter({ hasText: "Bongani Dlamini" })).toHaveCount(0);

        // The CSV follows the filters on screen, named after the Church and period, with a byte order mark
        const downloading = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download CSV" }).click();
        const download = await downloading;
        expect(download.suggestedFilename()).toBe(`participation-${church.slug}-2028-11-01-2028-11-30.csv`);
        const bytes = await readFile((await download.path())!);
        expect([...bytes.subarray(0, 3)]).toEqual(BOM);
        const lines = bytes.subarray(3).toString("utf8").trim().split("\n");
        expect(lines[0]).toBe("Person,Notes,Served,Confirmed (upcoming),Pending/No response,Declined");
        expect(lines.slice(1)).toEqual(["Amara Okafor,,0,0,1,0", "Chidi Eze,,0,0,0,0"]);

        // A period too long is explained in place
        await page.goto(`/${church.slug}/reports/participation?from=2028-01-01&to=2029-01-01`);
        await expect(page.getByRole("alert")).toHaveText("A Report covers at most one year: shorten the period");

        // A Music leader sees Music only
        const leaderId = await linkToChurch(api, church, leader);
        expect((await api.post(`${base}/ministries/${music.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const leaderPage = await leader.context.newPage();
        await leaderPage.goto(`/${church.slug}/reports/participation?${november}`);
        const leaderTable = leaderPage.getByRole("table");
        await expect(leaderTable.getByRole("row").filter({ hasText: "Bongani Dlamini" })).toBeVisible();
        await expect(leaderTable.getByRole("row").filter({ hasText: "Amara Okafor" })).toHaveCount(0);
        await leaderPage.getByRole("button", { name: /Ministries/ }).click();
        await expect(leaderPage.getByRole("menuitemcheckbox")).toHaveText([music.name]);
    } finally {
        await administrator.context.close();
        await leader.context.close();
    }
});

test("a person without a role in the Church gets the not-found page and no Reports entry", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    try {
        await linkToChurch(administrator.context.request, church, member);
        const page = await member.context.newPage();
        await page.goto(`/${church.slug}`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(page.getByRole("link", { name: "Reports" })).toHaveCount(0);
        await page.goto(`/${church.slug}/reports/participation`);
        await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    } finally {
        await administrator.context.close();
        await member.context.close();
    }
});

test("API: Participation per Person as JSON or CSV by Accept, with its errors, scope and an API key", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const member = await newUserContext(browser, baseURL!);
    const unsigned = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const { base, sound, music, amara, chidi } = await reportedChurch(api, church);
        const path = `${base}/reports/participation?${november}`;

        // JSON for application/json, no Accept and */*
        for (const accept of ["application/json", "", "*/*"]) {
            const response = await api.get(path, { headers: accept ? { Accept: accept } : { Accept: "" } });
            expect(response.status()).toBe(200);
            expect(response.headers()["content-type"]).toContain("application/json");
            const report = await response.json();
            expect(report.totals).toEqual({ served: 0, confirmedUpcoming: 0, pendingOrNoResponse: 2, declined: 0 });
            expect(report.filters).toMatchObject({ from: "2028-11-01", to: "2028-11-30", includeGuests: true, sort: "name:asc" });
        }
        const scoped = await (await api.get(`${path}&ministryId=${sound.id}&sort=pendingOrNoResponse:desc`)).json();
        expect(scoped.rows).toEqual([
            {
                person: { id: amara.id, name: "Amara Okafor", guest: false, inactive: false },
                removed: false,
                awaitingConsent: false,
                served: 0,
                confirmedUpcoming: 0,
                pendingOrNoResponse: 1,
                declined: 0,
            },
            {
                person: { id: chidi.id, name: "Chidi Eze", guest: false, inactive: false },
                removed: false,
                awaitingConsent: false,
                served: 0,
                confirmedUpcoming: 0,
                pendingOrNoResponse: 0,
                declined: 0,
            },
        ]);

        // CSV for text/csv, as an attachment
        const csv = await api.get(path, { headers: { Accept: "text/csv" } });
        expect(csv.status()).toBe(200);
        expect(csv.headers()["content-type"]).toBe("text/csv; charset=utf-8");
        expect(csv.headers()["content-disposition"]).toBe(
            `attachment; filename*=UTF-8''participation-${church.slug}-2028-11-01-2028-11-30.csv`,
        );
        expect(csv.headers()["cache-control"]).toContain("no-store");
        expect([...(await csv.body()).subarray(0, 3)]).toEqual(BOM);

        // 406, 400, 404, 401
        const notAcceptable = await api.get(path, { headers: { Accept: "application/pdf" } });
        expect(notAcceptable.status()).toBe(406);
        expect((await notAcceptable.json()).error.code).toBe("REPORT_FORMAT_NOT_ACCEPTABLE");
        const tooLong = await api.get(`${base}/reports/participation?from=2028-01-01&to=2029-01-01`);
        expect(tooLong.status()).toBe(400);
        expect((await tooLong.json()).error.code).toBe("REPORT_PERIOD_TOO_LONG");
        const invalid = await api.get(`${base}/reports/participation?from=2028-11-02&to=2028-11-01`);
        expect((await invalid.json()).error.code).toBe("REPORT_PERIOD_INVALID");
        expect((await api.get(`${base}/reports/participation`)).status()).toBe(400);
        const unknownMinistry = await api.get(`${path}&ministryId=${crypto.randomUUID()}`);
        expect(unknownMinistry.status()).toBe(404);
        expect((await unknownMinistry.json()).error.code).toBe("MINISTRY_NOT_FOUND");
        expect((await unsigned.get(path)).status()).toBe(401);

        // A linked person without a role, and another Church's caller, get 404
        await linkToChurch(api, church, member);
        expect((await member.context.request.get(path)).status()).toBe(404);
        expect((await member.context.request.get(`${base}/reports/ministries`)).status()).toBe(404);
        const other = await churchRunByNewLogin(request, browser, baseURL!);
        expect((await other.administrator.context.request.get(path)).status()).toBe(404);
        await other.administrator.context.close();

        // The filter's choices
        const choices = await (await api.get(`${base}/reports/ministries`)).json();
        expect(choices.data.map(({ name }: { name: string }) => name).toSorted()).toEqual([music.name, sound.name].toSorted());

        // A read API key follows its owner's access
        const key = await createReadKey(await administrator.context.newPage(), "Reports");
        const withKey = await unsigned.get(path, { headers: { "x-api-key": key, Accept: "text/csv" } });
        expect(withKey.status()).toBe(200);
        expect((await withKey.text()).trim().split("\n")).toHaveLength(4);
    } finally {
        await administrator.context.close();
        await member.context.close();
        await unsigned.dispose();
    }
});

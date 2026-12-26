import { readFile } from "node:fs/promises";
import { type APIRequestContext, type Browser, type Locator, type Page, expect, test } from "@playwright/test";
import { createReadKey } from "../setup/api-keys";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { newInstanceAdministrator, newUserContext } from "../setup/users";
import { readPdf } from "../../helpers/pdf";
import { readXlsx, valuesOf } from "../../helpers/xlsx";

const BOM = [0xef, 0xbb, 0xbf];
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Downloads the Report on screen as xlsx with its button, checks its name and reads its sheet back. */
async function downloadXlsx(page: Page, fileName: string) {
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download XLSX" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(fileName);
    return readXlsx(await readFile((await download.path())!));
}

/** Downloads the Report on screen as PDF with its button, checks its name and reads its pages back. */
async function downloadPdf(page: Page, fileName: string) {
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download PDF" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(fileName);
    return readPdf(await readFile((await download.path())!));
}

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

test("an administrator opens Participation per Person, filters, sorts and downloads it as CSV, xlsx and PDF; a leader sees their Ministry only", async ({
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
        await page.getByRole("link", { name: /Participation per Person/ }).click();
        // The first visit compiles the page on `next dev`
        await expect(page.getByRole("heading", { name: "Participation per Person" })).toBeVisible({ timeout: 60_000 });
        await expect(page).toHaveURL(new RegExp(`/${church.slug}/reports/participation$`));

        // An address without filters shows this month, and its files cover the same period
        const thisMonth = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download CSV" }).click();
        expect((await thisMonth).suggestedFilename()).toMatch(new RegExp(`^participation-${church.slug}-\\d{4}-\\d{2}-01-`));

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

        // The xlsx: the same rows under the Church, Report, period and filters, its header row frozen
        const sheet = await downloadXlsx(page, `participation-${church.slug}-2028-11-01-2028-11-30.xlsx`);
        expect(sheet.rows.slice(0, 5).map(valuesOf)).toEqual([
            [church.name],
            ["Participation per Person"],
            ["Period: November 1, 2028 to November 30, 2028"],
            [`Ministries: ${sound.name}`],
            ["Guests included"],
        ]);
        expect(valuesOf(sheet.rows[6])).toEqual(["Person", "Notes", "Served", "Confirmed (upcoming)", "Pending/No response", "Declined"]);
        expect(sheet.frozenRows).toBe(7);
        expect(sheet.rows.slice(7).map(valuesOf)).toEqual([
            ["Amara Okafor", null, 0, 0, 1, 0],
            ["Chidi Eze", null, 0, 0, 0, 0],
        ]);

        // The PDF: the same table under the Church, Report, period and filters, in Outfit, with page numbers
        const pdf = await downloadPdf(page, `participation-${church.slug}-2028-11-01-2028-11-30.pdf`);
        expect(pdf.fonts).toEqual(["Outfit-Regular", "Outfit-SemiBold"]);
        expect(pdf.pages).toHaveLength(1);
        for (const text of [church.name, "Participation per Person", `Ministries: ${sound.name}`, "Amara Okafor 0 0 1 0", "Page 1 of 1"]) {
            expect(pdf.pages[0]).toContain(text);
        }
        expect(pdf.pages[0]).not.toContain("Bongani Dlamini");

        // A period too long is explained in place with a Try again button
        await page.goto(`/${church.slug}/reports/participation?from=2028-01-01&to=2029-01-01`);
        await expect(page.getByRole("main").getByRole("alert")).toHaveText("A Report covers at most one year: shorten the period");
        await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

        // An invalid filter in the address returns to the default and says so
        await page.goto(`/${church.slug}/reports/participation?from=not-a-date&to=2028-11-30`);
        await expect(page.getByText("Some filters in the address were invalid, so the default filters were used.")).toBeVisible();

        // Clearing a date explains what is missing and keeps Ministries and Guests; Enter applies; focus stays on Apply
        await page.goto(`/${church.slug}/reports/participation?${november}`);
        await page.getByRole("button", { name: /Ministries/ }).click();
        await page.getByRole("menuitemcheckbox", { name: sound.name }).click();
        await page.keyboard.press("Escape");
        await page.getByRole("checkbox", { name: "Include Guests" }).click();
        const from = page.getByLabel("From", { exact: true });
        await from.fill("");
        const apply = page.getByRole("button", { name: "Show Report" });
        await apply.click();
        await expect(from).toHaveAttribute("aria-invalid", "true");
        await expect(from).toBeFocused();
        await expect(page.getByText("Choose a date.")).toBeVisible();
        await expect(page.getByRole("button", { name: /Ministries/ })).toContainText(sound.name);
        await expect(page.getByRole("checkbox", { name: "Include Guests" })).not.toBeChecked();
        await from.fill("2028-11-02");
        await from.press("Enter");
        await expect(page).toHaveURL(/from=2028-11-02/);
        await expect(page).toHaveURL(new RegExp(`ministryId=${sound.id}`));
        await apply.click();
        await expect(apply).toBeFocused();

        // On a phone, the cards can be sorted
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`/${church.slug}/reports/participation?${november}`);
        await page.getByRole("button", { name: "Sort descending" }).click();
        await expect(page).toHaveURL(/sort=name%3Adesc/);
        await page.setViewportSize({ width: 1280, height: 720 });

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

/** Whether the page on the viewer's canvas has anything drawn: more than its white background. */
const isDrawn = (canvas: Locator) =>
    canvas.evaluate((element) => {
        const { width, height } = element as HTMLCanvasElement;
        const pixels = (element as HTMLCanvasElement).getContext("2d")!.getImageData(0, 0, width, height).data;
        return pixels.some((value, index) => index % 4 !== 3 && value < 200);
    });

test("an administrator opens Schedules per period and reads its PDF in the page, on a computer and on a phone, and downloads it as PDF, xlsx and CSV; a leader sees their Ministry only", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const leader = await newUserContext(browser, baseURL!, {}, "Kofi Leader");
    try {
        const { base, sound, music, amara } = await reportedChurch(api, church);
        // December takes more than one page: a Service a day for twelve days
        for (let day = 1; day <= 12; day += 1) {
            const positionId = `implicit:${sound.id}`;
            const service = await (
                await api.post(`${base}/services`, {
                    data: {
                        name: `Week of prayer ${day}`,
                        localDate: `2028-12-${String(day).padStart(2, "0")}`,
                        startTime: "19:00",
                        endTime: "20:00",
                        endsNextDay: false,
                        ministries: [{ ministryId: sound.id, positions: [{ positionId }] }],
                    },
                })
            ).json();
            const schedule = `${base}/schedules/${service.id}/${sound.id}`;
            expect((await api.post(`${schedule}/assignments`, { data: { personId: amara.id, positionId } })).status()).toBe(201);
            expect((await api.post(`${schedule}/publish`)).ok()).toBe(true);
        }

        // The first Report: "Reports" opens on it
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}`);
        await page.getByRole("link", { name: "Reports" }).click();
        await expect(page.getByRole("heading", { name: "Schedules per period" })).toBeVisible({ timeout: 60_000 });
        await expect(page).toHaveURL(new RegExp(`/${church.slug}/reports/schedules`));

        // November on screen: the PDF drawn, its text there for screen readers
        await page.goto(`/${church.slug}/reports/schedules?${november}`);
        const viewer = page.getByRole("region", { name: "Report pages" });
        const canvas = viewer.locator("canvas");
        await expect(viewer).toContainText(/Saturday, November 4, 2028 · 9:00\sAM – 10:30\sAM/);
        await expect(viewer).toContainText(/Amara Okafor\s+Pending/);
        await expect(viewer).toContainText(/Bongani Dlamini\s+Pending/);
        await expect.poll(() => isDrawn(canvas)).toBe(true);
        // Parsed in PDF.js's worker, which this app serves
        expect(page.workers().map((worker) => worker.url())).toEqual([
            expect.stringMatching(new RegExp(`^${new URL(page.url()).origin}/_next/static/.*pdf\\.worker`)),
        ]);
        await expect(page.getByText("Page 1 of 1", { exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();

        // Zoom widens the page from the viewer's width
        const widthOf = async () => (await canvas.boundingBox())!.width;
        const fitted = await widthOf();
        await page.getByRole("button", { name: "Zoom in" }).click();
        await expect(page.getByText("125%", { exact: true })).toBeVisible();
        await expect.poll(widthOf).toBeGreaterThan(fitted * 1.2);
        await page.getByRole("button", { name: "Zoom out" }).click();
        await page.getByRole("button", { name: "Zoom out" }).click();
        await expect.poll(widthOf).toBeLessThan(fitted);
        await expectAccessible(page, { label: "Schedules per period with its PDF", colorSchemes: ["light", "dark"] });

        // One Ministry only, through the filters
        await page.getByRole("button", { name: /Ministries/ }).click();
        await page.getByRole("menuitemcheckbox", { name: sound.name }).click();
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Show Report" }).click();
        await expect(page).toHaveURL(new RegExp(`ministryId=${sound.id}`));
        await expect(viewer).toContainText("Amara Okafor");
        await expect(viewer).not.toContainText("Bongani Dlamini");

        // The files follow the filters on screen
        const fileName = `schedules-${church.slug}-2028-11-01-2028-11-30`;
        const pdf = await downloadPdf(page, `${fileName}.pdf`);
        expect(pdf.pages).toHaveLength(1);
        for (const text of [church.name, "Schedules per period", `Ministries: ${sound.name}`, "1 of 1 filled", "Amara Okafor Pending"]) {
            expect(pdf.pages[0]).toContain(text);
        }
        const sheet = await downloadXlsx(page, `${fileName}.xlsx`);
        expect(sheet.rows.slice(7).map((row) => valuesOf(row).slice(3))).toEqual([
            [sound.name, "General", 1, 1, 0, 0, "Amara Okafor", null, "Pending"],
        ]);
        const downloading = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download CSV" }).click();
        const download = await downloading;
        expect(download.suggestedFilename()).toBe(`${fileName}.csv`);
        const lines = (await readFile((await download.path())!)).subarray(3).toString("utf8").trim().split("\n");
        expect(lines[0]).toBe("Date,Hours,Service,Ministry,Position,Target,Filled,Vacant,Over target,Person,Notes,Status");
        expect(lines).toHaveLength(2);

        // A period too long is explained in place
        await page.goto(`/${church.slug}/reports/schedules?from=2028-01-01&to=2029-01-01`);
        await expect(page.getByRole("alert").filter({ hasText: "A Report covers at most one year: shorten the period" })).toBeVisible();

        // The same on a phone, page by page
        const phone = await administrator.context.newPage();
        await phone.setViewportSize({ width: 390, height: 844 });
        await phone.goto(`/${church.slug}/reports/schedules?from=2028-12-01&to=2028-12-31`);
        const phoneViewer = phone.getByRole("region", { name: "Report pages" });
        const phoneCanvas = phoneViewer.locator("canvas");
        await expect(phoneViewer).toContainText("Week of prayer 1");
        await expect.poll(() => isDrawn(phoneCanvas)).toBe(true);
        expect((await phoneCanvas.boundingBox())!.width).toBeLessThanOrEqual(390);
        await expect(phone.getByText(/^Page 1 of \d$/)).toBeVisible();
        await phone.getByRole("button", { name: "Next page" }).click();
        await expect(phone.getByText(/^Page 2 of \d$/)).toBeVisible();
        await expect(phoneViewer).toContainText("Week of prayer 12");
        await expect.poll(() => isDrawn(phoneCanvas)).toBe(true);
        await phone.getByRole("button", { name: "Previous page" }).click();
        await expect(phone.getByText(/^Page 1 of \d$/)).toBeVisible();
        await phone.getByRole("button", { name: "Zoom in" }).click();
        await expect.poll(async () => (await phoneCanvas.boundingBox())!.width).toBeGreaterThan(390);
        // The zoomed page scrolls inside the viewer, never the whole screen
        expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        await expectAccessible(phone, { label: "Schedules per period on a phone" });

        // A Music leader sees Music only
        const leaderId = await linkToChurch(api, church, leader);
        expect((await api.post(`${base}/ministries/${music.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const leaderPage = await leader.context.newPage();
        await leaderPage.goto(`/${church.slug}/reports/schedules?${november}`);
        const leaderViewer = leaderPage.getByRole("region", { name: "Report pages" });
        await expect(leaderViewer).toContainText("Bongani Dlamini");
        await expect(leaderViewer).not.toContainText("Amara Okafor");
    } finally {
        await administrator.context.close();
        await leader.context.close();
    }
});

test("API: Schedules per period as JSON, CSV, xlsx or PDF by Accept, each request audited, with its errors and scope", async ({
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
        const { base, sound, music, amara } = await reportedChurch(api, church);
        const path = `${base}/reports/schedules?${november}`;

        const response = await api.get(path);
        expect(response.status()).toBe(200);
        expect(response.headers()["cache-control"]).toContain("no-store");
        const report = await response.json();
        expect(report.filters).toMatchObject({ from: "2028-11-01", to: "2028-11-30", includeGuests: true });
        expect(report.services).toHaveLength(1);
        expect(report.services[0]).toMatchObject({
            localDate: "2028-11-04",
            startTime: "09:00",
            endTime: "10:30",
            cancelled: false,
            ended: false,
        });
        expect(report.services[0].ministries.map(({ id }: { id: string }) => id).toSorted()).toEqual([music.id, sound.id].toSorted());
        expect(report.services[0].ministries.find(({ id }: { id: string }) => id === sound.id).positions).toEqual([
            {
                positionId: `implicit:${sound.id}`,
                name: null,
                target: 1,
                filled: 1,
                vacant: 0,
                overTarget: 0,
                assignments: [
                    {
                        id: expect.any(String),
                        person: { id: amara.id, name: "Amara Okafor", guest: false, inactive: false },
                        removed: false,
                        awaitingConsent: false,
                        status: "pending",
                    },
                ],
            },
        ]);
        const scoped = await (await api.get(`${path}&ministryId=${music.id}`)).json();
        expect(scoped.services[0].ministries.map(({ id }: { id: string }) => id)).toEqual([music.id]);

        const attachment = (extension: string) =>
            `attachment; filename*=UTF-8''schedules-${church.slug}-2028-11-01-2028-11-30.${extension}`;
        const csv = await api.get(path, { headers: { Accept: "text/csv" } });
        expect(csv.headers()["content-type"]).toBe("text/csv; charset=utf-8");
        expect(csv.headers()["content-disposition"]).toBe(attachment("csv"));
        expect((await csv.text()).trim().split("\n")).toHaveLength(3);

        const xlsx = await api.get(path, { headers: { Accept: XLSX } });
        expect(xlsx.headers()["content-type"]).toBe(XLSX);
        expect(xlsx.headers()["content-disposition"]).toBe(attachment("xlsx"));
        expect(readXlsx(await xlsx.body()).rows.slice(7)).toHaveLength(2);

        const pdf = await api.get(path, { headers: { Accept: "application/pdf" } });
        expect(pdf.headers()["content-type"]).toBe("application/pdf");
        expect(pdf.headers()["content-disposition"]).toBe(attachment("pdf"));
        expect((await readPdf(await pdf.body())).pages[0]).toContain("Amara Okafor Pending");

        // Each one in the Church's audit log, with its format
        const audit = await (await api.get(`${base}/audit-logs?action=report.generated`)).json();
        expect(audit.data.map(({ metadata }: { metadata: { report: string; format: string } }) => metadata.format).toSorted()).toEqual([
            "csv",
            "json",
            "json",
            "pdf",
            "xlsx",
        ]);

        // A cancelled Service stays, marked and without anyone
        expect((await api.post(`${base}/services/${report.services[0].id}/cancel`)).ok()).toBe(true);
        expect((await (await api.get(path)).json()).services).toMatchObject([{ cancelled: true, ministries: [] }]);
        expect(await (await api.get(path, { headers: { Accept: "text/csv" } })).text()).toContain(",Cancelled");

        // 406, 400, 401, 404
        const notAcceptable = await api.get(path, { headers: { Accept: "text/html" } });
        expect(notAcceptable.status()).toBe(406);
        expect((await notAcceptable.json()).error.code).toBe("REPORT_FORMAT_NOT_ACCEPTABLE");
        expect((await (await api.get(`${base}/reports/schedules?from=2028-01-01&to=2029-01-01`)).json()).error.code).toBe(
            "REPORT_PERIOD_TOO_LONG",
        );
        expect((await unsigned.get(path)).status()).toBe(401);
        await linkToChurch(api, church, member);
        expect((await member.context.request.get(path)).status()).toBe(404);
    } finally {
        await administrator.context.close();
        await member.context.close();
        await unsigned.dispose();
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

test("API: Participation per Person as JSON, CSV, xlsx or PDF by Accept, with its errors, scope and an API key", async ({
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

        // xlsx for its media type, first in the header's quality order
        const xlsx = await api.get(path, { headers: { Accept: `text/csv;q=0.5, ${XLSX}` } });
        expect(xlsx.status()).toBe(200);
        expect(xlsx.headers()["content-type"]).toBe(XLSX);
        expect(xlsx.headers()["content-disposition"]).toBe(
            `attachment; filename*=UTF-8''participation-${church.slug}-2028-11-01-2028-11-30.xlsx`,
        );
        expect(xlsx.headers()["cache-control"]).toContain("no-store");
        expect(
            readXlsx(await xlsx.body())
                .rows.slice(7)
                .map((row) => row[0]?.value),
        ).toEqual(["Amara Okafor", "Bongani Dlamini", "Chidi Eze"]);

        // PDF for application/pdf, as an attachment
        const pdf = await api.get(path, { headers: { Accept: "application/pdf" } });
        expect(pdf.status()).toBe(200);
        expect(pdf.headers()["content-type"]).toBe("application/pdf");
        expect(pdf.headers()["content-disposition"]).toBe(
            `attachment; filename*=UTF-8''participation-${church.slug}-2028-11-01-2028-11-30.pdf`,
        );
        expect(pdf.headers()["cache-control"]).toContain("no-store");
        const [page] = (await readPdf(await pdf.body())).pages;
        expect(page).toContain("Participation per Person");
        expect(page).toContain("Bongani Dlamini 0 0 1 0");

        // 406, 400, 404, 401
        const notAcceptable = await api.get(path, { headers: { Accept: "text/html" } });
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

test("an administrator opens Frequency per Ministry from the rail, sorts it and downloads it as CSV, xlsx and PDF; a leader sees their Ministry only", async ({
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
        await page.goto(`/${church.slug}/reports/participation?${november}`);
        // The rail keeps the period
        await page.getByRole("link", { name: /Frequency per Ministry/ }).click();
        await expect(page.getByRole("heading", { name: "Frequency per Ministry" })).toBeVisible({ timeout: 60_000 });
        await expect(page).toHaveURL(new RegExp(`/${church.slug}/reports/frequency\\?.*from=2028-11-01`));

        // Each Ministry with its implicit Position beneath, nobody confirmed yet
        const table = page.getByRole("table");
        const soundRow = table.getByRole("row").filter({ hasText: sound.name }).first();
        await expect(soundRow).toContainText("0%");
        await expect(table.getByRole("row").filter({ hasText: "General" })).toHaveCount(2);
        const totals = page.getByRole("definition");
        await expect(totals.nth(0)).toHaveText("1");
        await expect(totals.nth(1)).toHaveText("2");

        // Sorting goes through the address
        await table.getByRole("button", { name: "Ministry / Position" }).click();
        await expect(page).toHaveURL(/sort=name%3Adesc/);
        await expect(table.getByRole("row").nth(1)).toContainText(sound.name);

        // The CSV: a row per Ministry and per Position
        const downloading = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download CSV" }).click();
        const download = await downloading;
        expect(download.suggestedFilename()).toBe(`frequency-${church.slug}-2028-11-01-2028-11-30.csv`);
        const bytes = await readFile((await download.path())!);
        expect([...bytes.subarray(0, 3)]).toEqual(BOM);
        const lines = bytes.subarray(3).toString("utf8").trim().split("\n");
        expect(lines[0]).toBe(
            "Ministry,Position,Services,Target,Filled,Vacant,Over target,Confirmed,Pending,Declined,Confirmation rate (%),Decline rate (%)",
        );
        expect(lines.slice(1).map((line) => line.split(",").slice(0, 2).join(","))).toEqual([
            `${sound.name},`,
            `${sound.name},General`,
            `${music.name},`,
            `${music.name},General`,
        ]);

        // The xlsx: the same rows in the same order, each Ministry's in bold
        const sheet = await downloadXlsx(page, `frequency-${church.slug}-2028-11-01-2028-11-30.xlsx`);
        expect(sheet.rows.slice(7).map((row) => valuesOf(row).slice(0, 2))).toEqual([
            [sound.name, null],
            [sound.name, "General"],
            [music.name, null],
            [music.name, "General"],
        ]);
        expect(sheet.rows[7]![0]!.bold).toBe(true);

        // The PDF: the same table, rates with a percent column
        const pdf = await downloadPdf(page, `frequency-${church.slug}-2028-11-01-2028-11-30.pdf`);
        expect(pdf.pages[0]).toContain("Frequency per Ministry");
        expect(pdf.pages[0]).toContain("Confirmation rate (%)");
        expect(pdf.pages[0]!.indexOf(sound.name)).toBeLessThan(pdf.pages[0]!.lastIndexOf(music.name));

        // A Music leader sees Music only
        const leaderId = await linkToChurch(api, church, leader);
        expect((await api.post(`${base}/ministries/${music.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const leaderPage = await leader.context.newPage();
        await leaderPage.goto(`/${church.slug}/reports/frequency?${november}`);
        const leaderTable = leaderPage.getByRole("table");
        await expect(leaderTable.getByRole("row").filter({ hasText: music.name }).first()).toBeVisible();
        await expect(leaderTable.getByRole("row").filter({ hasText: sound.name })).toHaveCount(0);
    } finally {
        await administrator.context.close();
        await leader.context.close();
    }
});

test("API: Frequency per Ministry as JSON, CSV, xlsx or PDF by Accept, with its errors and scope", async ({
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
        const { base, sound, music } = await reportedChurch(api, church);
        const path = `${base}/reports/frequency?${november}`;

        const response = await api.get(path);
        expect(response.status()).toBe(200);
        expect(response.headers()["cache-control"]).toContain("no-store");
        const report = await response.json();
        expect(report.filters).toMatchObject({ from: "2028-11-01", to: "2028-11-30", includeGuests: true, sort: "name:asc" });
        expect(report.totals).toMatchObject({
            services: 1,
            filled: 2,
            confirmed: 0,
            pending: 2,
            declined: 0,
            confirmationRate: 0,
            declineRate: 0,
        });
        expect(report.ministries.map(({ id }: { id: string }) => id).toSorted()).toEqual([music.id, sound.id].toSorted());
        const soundFigures = report.ministries.find(({ id }: { id: string }) => id === sound.id);
        expect(soundFigures).toMatchObject({ name: sound.name, deleted: false, services: 1, filled: 1, pending: 1 });
        expect(soundFigures.positions).toEqual([expect.objectContaining({ positionId: `implicit:${sound.id}`, name: null, filled: 1 })]);

        const scoped = await (await api.get(`${path}&ministryId=${music.id}`)).json();
        expect(scoped.ministries.map(({ id }: { id: string }) => id)).toEqual([music.id]);

        const csv = await api.get(path, { headers: { Accept: "text/csv" } });
        expect(csv.status()).toBe(200);
        expect(csv.headers()["content-disposition"]).toBe(
            `attachment; filename*=UTF-8''frequency-${church.slug}-2028-11-01-2028-11-30.csv`,
        );
        expect((await csv.text()).trim().split("\n")).toHaveLength(5);

        const xlsx = await api.get(path, { headers: { Accept: XLSX } });
        expect(xlsx.headers()["content-type"]).toBe(XLSX);
        expect(xlsx.headers()["content-disposition"]).toBe(
            `attachment; filename*=UTF-8''frequency-${church.slug}-2028-11-01-2028-11-30.xlsx`,
        );
        expect(readXlsx(await xlsx.body()).rows.slice(7)).toHaveLength(4);

        const pdf = await api.get(path, { headers: { Accept: "application/pdf" } });
        expect(pdf.headers()["content-type"]).toBe("application/pdf");
        expect(pdf.headers()["content-disposition"]).toBe(
            `attachment; filename*=UTF-8''frequency-${church.slug}-2028-11-01-2028-11-30.pdf`,
        );
        expect((await readPdf(await pdf.body())).pages[0]).toContain(music.name);

        const notAcceptable = await api.get(path, { headers: { Accept: "text/html" } });
        expect(notAcceptable.status()).toBe(406);
        expect((await (await api.get(`${base}/reports/frequency?from=2028-01-01&to=2029-01-01`)).json()).error.code).toBe(
            "REPORT_PERIOD_TOO_LONG",
        );
        expect((await unsigned.get(path)).status()).toBe(401);
        expect((await api.get(path, { headers: { Accept: "text/*" } })).headers()["content-type"]).toBe("text/csv; charset=utf-8");
        await linkToChurch(api, church, member);
        expect((await member.context.request.get(path)).status()).toBe(404);
        // Not found comes before not acceptable
        expect((await member.context.request.get(path, { headers: { Accept: "text/html" } })).status()).toBe(404);
    } finally {
        await administrator.context.close();
        await member.context.close();
        await unsigned.dispose();
    }
});

/**
 * A Church without Require consent and Sound, where Amara and Bongani (with logins) are each assigned on a Service of
 * November 2028: Amara asks Bongani for a Swap with a reason and is refused, then Bongani asks Amara for a Handover,
 * still Pending. Both requests are made today, so the period around today holds them.
 */
async function swappedChurch(api: APIRequestContext, browser: Browser, baseURL: string, church: { id: string; name: string }) {
    const base = `/api/v1/churches/${church.id}`;
    expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
    const sound = await (await api.post(`${base}/ministries`, { data: { name: `Sound ${unique()}` } })).json();
    const amara = await newUserContext(browser, baseURL, {}, "Amara Okafor");
    const bongani = await newUserContext(browser, baseURL, {}, "Bongani Dlamini");
    const amaraId = await linkToChurch(api, church, amara);
    const bonganiId = await linkToChurch(api, church, bongani);
    for (const personId of [amaraId, bonganiId]) {
        expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId } })).status()).toBe(201);
    }
    const positionId = `implicit:${sound.id}`;
    const assigned = async (localDate: string, personId: string) => {
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: `Sabbath ${localDate}`,
                    localDate,
                    startTime: "09:00",
                    endTime: "10:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId }] }],
                },
            })
        ).json();
        const path = `${base}/schedules/${service.id}/${sound.id}`;
        expect((await api.post(`${path}/assignments`, { data: { personId, positionId } })).status()).toBe(201);
        const schedule = await (await api.post(`${path}/publish`)).json();
        const assignment = (schedule.positions as { assignments: { id: string; person: { personId: string } | null }[] }[])
            .flatMap(({ assignments }) => assignments)
            .find((entry) => entry.person?.personId === personId)!;
        return { service, assignmentId: assignment.id, publishedAt: schedule.publishedAt as string };
    };
    const amaraOn = await assigned("2028-11-04", amaraId);
    const bonganiOn = await assigned("2028-11-11", bonganiId);
    const swap = await amara.context.request.post(`${base}/swaps`, {
        data: {
            kind: "swap",
            requesterAssignmentId: amaraOn.assignmentId,
            requesterSchedulePublishedAt: amaraOn.publishedAt,
            targetAssignmentId: bonganiOn.assignmentId,
            targetSchedulePublishedAt: bonganiOn.publishedAt,
            reason: "Family trip",
        },
    });
    expect(swap.status()).toBe(201);
    const refused = await swap.json();
    expect((await bongani.context.request.post(`${base}/swaps/${refused.id}/refuse`)).status()).toBe(200);
    const handover = await bongani.context.request.post(`${base}/swaps`, {
        data: {
            kind: "handover",
            requesterAssignmentId: bonganiOn.assignmentId,
            requesterSchedulePublishedAt: bonganiOn.publishedAt,
            recipientPersonId: amaraId,
        },
    });
    expect(handover.status()).toBe(201);
    return {
        base,
        sound,
        refused,
        pending: await handover.json(),
        close: () => Promise.all([amara.context.close(), bongani.context.close()]),
    };
}

/** A period around today, wide enough for any time zone. */
function aroundToday() {
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    return { from: day(-30), to: day(30), query: `from=${day(-30)}&to=${day(30)}` };
}

test("an administrator opens the Swap history, narrows it by outcome, sorts it and downloads it as CSV, xlsx and PDF; a leader of another Ministry sees none", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const leader = await newUserContext(browser, baseURL!, {}, "Kofi Leader");
    const swapped = await swappedChurch(api, browser, baseURL!, church);
    try {
        const period = aroundToday();
        const page = await administrator.context.newPage();
        // This month (the default period) holds today's requests
        await page.goto(`/${church.slug}/reports/participation`);
        await page.getByRole("link", { name: /Swap history/ }).click();
        await expect(page.getByRole("heading", { name: "Swap history" })).toBeVisible({ timeout: 60_000 });
        await page.goto(`/${church.slug}/reports/swaps?${period.query}`);

        // Newest first: the Pending Handover, then the refused Swap with its reason
        const table = page.getByRole("table");
        const rows = table.getByRole("row");
        await expect(rows).toHaveCount(3);
        await expect(rows.nth(1)).toContainText("Handover");
        await expect(rows.nth(1)).toContainText("Pending");
        await expect(rows.nth(2)).toContainText("Refused");
        await expect(rows.nth(2)).toContainText("Amara Okafor");
        await expect(rows.nth(2)).toContainText("Family trip");
        await expect(rows.nth(2)).toContainText(/Nov 4, 2028 · 9:00\sAM – 10:30\sAM/);

        // Sorting goes through the address
        await table.getByRole("button", { name: "Requested at" }).click();
        await expect(page).toHaveURL(/sort=requestedAt%3Aasc/);
        await expect(rows.nth(1)).toContainText("Refused");

        // Refused only, kept in the address
        await page.getByRole("button", { name: /Outcomes/ }).click();
        await page.getByRole("menuitemcheckbox", { name: "Refused" }).click();
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Show Report" }).click();
        await expect(page).toHaveURL(/outcome=refused/);
        await expect(rows).toHaveCount(2);

        // The CSV follows the filters on screen
        const downloading = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download CSV" }).click();
        const download = await downloading;
        expect(download.suggestedFilename()).toBe(`swaps-${church.slug}-${period.from}-${period.to}.csv`);
        const bytes = await readFile((await download.path())!);
        expect([...bytes.subarray(0, 3)]).toEqual(BOM);
        const lines = bytes.subarray(3).toString("utf8").trim().split("\n");
        expect(lines[0]).toBe(
            "Requested at,Kind,Outcome,Void reason,Ministry,Requested by,Requester’s Service,Requester’s Service date,Requester’s Position,Asked,Service asked for,Date of the Service asked for,Position asked for,Answered at,Reason",
        );
        expect(lines).toHaveLength(2);
        expect(lines[1]).toContain(`,Swap,Refused,,${swapped.sound.name},Amara Okafor,Sabbath 2028-11-04,2028-11-04 09:00–10:30,General,`);
        expect(lines[1]!.endsWith(",Family trip")).toBe(true);

        // The xlsx: the same row, with the outcome filter in its heading and its instants as dates
        const sheet = await downloadXlsx(page, `swaps-${church.slug}-${period.from}-${period.to}.xlsx`);
        expect(valuesOf(sheet.rows[5])).toEqual(["Outcomes: Refused"]);
        expect(valuesOf(sheet.rows[8])[0]).toBe("Requested at");
        expect(sheet.rows.slice(9)).toHaveLength(1);
        expect(sheet.rows[9]![0]!.type).toBe("date");
        expect(valuesOf(sheet.rows[9]).slice(1, 6)).toEqual(["Swap", "Refused", null, swapped.sound.name, "Amara Okafor"]);
        expect(valuesOf(sheet.rows[9]).at(-1)).toBe("Family trip");

        // The PDF: the same row, with its filters in the heading
        const pdf = await downloadPdf(page, `swaps-${church.slug}-${period.from}-${period.to}.pdf`);
        expect(pdf.pages[0]).toContain("Outcomes: Refused");
        expect(pdf.pages[0]).toContain("Amara Okafor");
        expect(pdf.pages[0]).toContain("Family trip");

        // A leader of another Ministry sees no request
        const music = await (await api.post(`${swapped.base}/ministries`, { data: { name: `Music ${unique()}` } })).json();
        const leaderId = await linkToChurch(api, church, leader);
        expect((await api.post(`${swapped.base}/ministries/${music.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const leaderPage = await leader.context.newPage();
        await leaderPage.goto(`/${church.slug}/reports/swaps?${period.query}`);
        await expect(leaderPage.getByRole("table").getByText("No Swap or Handover requests for these filters")).toBeVisible();
    } finally {
        await swapped.close();
        await administrator.context.close();
        await leader.context.close();
    }
});

test("API: Swap history as JSON, CSV, xlsx or PDF by Accept, with its filters, errors, and no reasons for the Instance administrator", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const member = await newUserContext(browser, baseURL!);
    const instance = await newInstanceAdministrator(request, browser, baseURL!);
    const unsigned = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const swapped = await swappedChurch(api, browser, baseURL!, church);
    try {
        const period = aroundToday();
        const path = `${swapped.base}/reports/swaps?${period.query}`;

        const response = await api.get(path);
        expect(response.status()).toBe(200);
        expect(response.headers()["cache-control"]).toContain("no-store");
        const report = await response.json();
        expect(report.filters).toMatchObject({ from: period.from, to: period.to, outcome: [], kind: [], sort: "requestedAt:desc" });
        expect(report.rows.map(({ id, kind, outcome }: { id: string; kind: string; outcome: string }) => [id, kind, outcome])).toEqual([
            [swapped.pending.id, "handover", "pending"],
            [swapped.refused.id, "swap", "refused"],
        ]);
        expect(report.rows[1]).toMatchObject({
            voidReason: null,
            ministry: { id: swapped.sound.id, deleted: false },
            requester: { person: { name: "Amara Okafor", guest: false, inactive: false }, removed: false, awaitingConsent: false },
            recipient: { person: { name: "Bongani Dlamini" } },
            requesterAssignment: { service: { localDate: "2028-11-04", startTime: "09:00", endTime: "10:30" }, positionName: null },
            targetAssignment: { service: { localDate: "2028-11-11" }, positionName: null },
            reason: "Family trip",
        });
        expect(report.rows[0].targetAssignment).toBeNull();

        // Filters by outcome and kind (repeatable)
        const narrowed = await (await api.get(`${path}&outcome=refused&outcome=void&kind=swap`)).json();
        expect(narrowed.rows.map(({ id }: { id: string }) => id)).toEqual([swapped.refused.id]);
        expect((await (await api.get(`${path}&kind=handover`)).json()).rows).toHaveLength(1);
        expect((await api.get(`${path}&outcome=lost`)).status()).toBe(400);

        // CSV, as an attachment
        const csv = await api.get(path, { headers: { Accept: "text/csv" } });
        expect(csv.status()).toBe(200);
        expect(csv.headers()["content-disposition"]).toBe(
            `attachment; filename*=UTF-8''swaps-${church.slug}-${period.from}-${period.to}.csv`,
        );
        expect((await csv.text()).trim().split("\n")).toHaveLength(3);

        const xlsx = await api.get(path, { headers: { Accept: XLSX } });
        expect(xlsx.headers()["content-type"]).toBe(XLSX);
        expect(xlsx.headers()["content-disposition"]).toBe(
            `attachment; filename*=UTF-8''swaps-${church.slug}-${period.from}-${period.to}.xlsx`,
        );
        expect(readXlsx(await xlsx.body()).rows.slice(9)).toHaveLength(2);

        const pdf = await api.get(path, { headers: { Accept: "application/pdf" } });
        expect(pdf.headers()["content-type"]).toBe("application/pdf");
        expect(pdf.headers()["content-disposition"]).toBe(
            `attachment; filename*=UTF-8''swaps-${church.slug}-${period.from}-${period.to}.pdf`,
        );
        expect((await readPdf(await pdf.body())).pages[0]).toContain("Family trip");

        // The Instance administrator reads it without reasons, in JSON and CSV
        const forInstance = await (await instance.context.request.get(path)).json();
        expect(forInstance.rows).toHaveLength(2);
        expect(forInstance.rows.every((row: object) => !("reason" in row))).toBe(true);
        const instanceCsv = await (await instance.context.request.get(path, { headers: { Accept: "text/csv" } })).text();
        expect(instanceCsv).not.toContain("Family trip");
        expect(instanceCsv.split("\n")[0]).not.toContain("Reason");

        // 406, 400, 401, 404
        expect((await api.get(path, { headers: { Accept: "text/html" } })).status()).toBe(406);
        expect((await (await api.get(`${swapped.base}/reports/swaps?from=2028-01-01&to=2029-01-01`)).json()).error.code).toBe(
            "REPORT_PERIOD_TOO_LONG",
        );
        expect((await unsigned.get(path)).status()).toBe(401);
        await linkToChurch(api, church, member);
        expect((await member.context.request.get(path)).status()).toBe(404);
    } finally {
        await swapped.close();
        await administrator.context.close();
        await member.context.close();
        await instance.context.close();
        await unsigned.dispose();
    }
});

test("a person opens My history from the user menu, sees their timeline by month with counts across Churches, and downloads it as CSV", async ({
    request,
    browser,
    baseURL,
}) => {
    const first = await churchRunByNewLogin(request, browser, baseURL!);
    const second = await churchRunByNewLogin(request, browser, baseURL!);
    const person = await newUserContext(browser, baseURL!, {}, "Ngozi Adeyemi");
    try {
        // Ngozi serves in a Church on two Sabbaths of November 2028, and in another on one in December
        const assign = async (api: APIRequestContext, church: { id: string; name: string }, dates: string[]) => {
            const base = `/api/v1/churches/${church.id}`;
            expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
            const personId = await linkToChurch(api, church, person);
            const ministry = await (await api.post(`${base}/ministries`, { data: { name: `Choir ${unique()}` } })).json();
            expect((await api.post(`${base}/ministries/${ministry.id}/people`, { data: { personId } })).status()).toBe(201);
            for (const localDate of dates) {
                const service = await (
                    await api.post(`${base}/services`, {
                        data: {
                            name: `Sabbath ${localDate}`,
                            localDate,
                            startTime: "09:00",
                            endTime: "10:30",
                            endsNextDay: false,
                            ministries: [{ ministryId: ministry.id, positions: [{ positionId: `implicit:${ministry.id}` }] }],
                        },
                    })
                ).json();
                const path = `${base}/schedules/${service.id}/${ministry.id}`;
                expect(
                    (await api.post(`${path}/assignments`, { data: { personId, positionId: `implicit:${ministry.id}` } })).status(),
                ).toBe(201);
                expect((await api.post(`${path}/publish`)).ok()).toBe(true);
            }
        };
        await assign(first.administrator.context.request, first.church, ["2028-11-04", "2028-11-11"]);
        await assign(second.administrator.context.request, second.church, ["2028-12-02"]);

        const page = await person.context.newPage();
        await page.goto("/");
        await page.getByRole("button", { name: /User menu/ }).click();
        await page.getByRole("menuitem", { name: "My history" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "My Assignment history" })).toBeVisible({ timeout: 60_000 });

        // Counts: three Pending; months newest first
        await expect(page.getByRole("definition").nth(2)).toHaveText("3");
        await expect(page.getByRole("heading", { level: 2 })).toHaveText(["December 2028", "November 2028"]);
        const december = page.getByRole("region", { name: "December 2028" });
        await expect(december.getByRole("listitem")).toHaveCount(1);
        await expect(december).toContainText(second.church.name);
        await expect(december).toContainText("Pending");
        await expect(december).toContainText(/9:00\sAM – 10:30\sAM/);
        await expect(page.getByRole("region", { name: "November 2028" }).getByRole("listitem")).toHaveCount(2);
        await expectAccessible(page, { label: "My history with entries", colorSchemes: ["light", "dark"] });

        // On a short screen the oldest month is not laid out, and searching in the page finds it and brings it there
        await page.setViewportSize({ width: 390, height: 200 });
        await page.reload();
        const oldest = page.getByText("Sabbath 2028-11-04");
        const laidOut = () => oldest.evaluate((element) => element.checkVisibility({ contentVisibilityAuto: true }));
        await expect(oldest).toHaveCount(1);
        expect(await laidOut()).toBe(false);
        expect(await page.evaluate(() => (window as unknown as { find: (text: string) => boolean }).find("Sabbath 2028-11-04"))).toBe(true);
        await expect(oldest).toBeInViewport();
        expect(await laidOut()).toBe(true);

        const downloading = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download CSV" }).click();
        const download = await downloading;
        expect(download.suggestedFilename()).toMatch(/^assignment-history-\d{4}-\d{2}-\d{2}\.csv$/);
        const bytes = await readFile((await download.path())!);
        expect([...bytes.subarray(0, 3)]).toEqual(BOM);
        const lines = bytes.subarray(3).toString("utf8").trim().split("\n");
        expect(lines[0]).toBe("Church,Ministry,Service,Date,Hours,Time zone,Position,Status");
        expect(lines.slice(1).map((line) => [...line.split(",").slice(2, 5), ...line.split(",").slice(6)].join(","))).toEqual([
            "Sabbath 2028-12-02,2028-12-02,09:00–10:30,General,Pending",
            "Sabbath 2028-11-11,2028-11-11,09:00–10:30,General,Pending",
            "Sabbath 2028-11-04,2028-11-04,09:00–10:30,General,Pending",
        ]);
    } finally {
        await first.administrator.context.close();
        await second.administrator.context.close();
        await person.context.close();
    }
});

test("API: my Assignment history as JSON or CSV by Accept, 406 for anything else, never audited", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const person = await newUserContext(browser, baseURL!, {}, "Tunde Bello");
    const unsigned = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const personId = await linkToChurch(api, church, person);
        const ministry = await (await api.post(`${base}/ministries`, { data: { name: `Ushers ${unique()}` } })).json();
        expect((await api.post(`${base}/ministries/${ministry.id}/people`, { data: { personId } })).status()).toBe(201);
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Sabbath",
                    localDate: "2028-11-04",
                    startTime: "09:00",
                    endTime: "10:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: ministry.id, positions: [{ positionId: `implicit:${ministry.id}` }] }],
                },
            })
        ).json();
        const schedule = `${base}/schedules/${service.id}/${ministry.id}`;
        expect((await api.post(`${schedule}/assignments`, { data: { personId, positionId: `implicit:${ministry.id}` } })).status()).toBe(
            201,
        );
        expect((await api.post(`${schedule}/publish`)).ok()).toBe(true);
        const path = "/api/v1/me/assignment-history";
        const mine = person.context.request;

        for (const accept of ["application/json", "*/*"]) {
            const response = await mine.get(path, { headers: { Accept: accept } });
            expect(response.status()).toBe(200);
            expect(response.headers()["cache-control"]).toContain("no-store");
            expect(await response.json()).toEqual({
                counts: { served: 0, confirmedUpcoming: 0, pending: 1, declined: 0 },
                entries: [
                    {
                        id: expect.any(String),
                        church: { id: church.id, name: church.name, slug: church.slug, deactivated: false },
                        ministry: { id: ministry.id, name: ministry.name, deleted: false },
                        service: {
                            id: service.id,
                            name: "Sabbath",
                            localDate: "2028-11-04",
                            startTime: "09:00",
                            endTime: "10:30",
                            endsNextDay: false,
                            timeZone: expect.any(String),
                        },
                        positionName: null,
                        status: "pending",
                    },
                ],
            });
        }

        const csv = await mine.get(path, { headers: { Accept: "text/csv" } });
        expect(csv.status()).toBe(200);
        expect(csv.headers()["content-type"]).toBe("text/csv; charset=utf-8");
        expect(csv.headers()["content-disposition"]).toMatch(/^attachment; filename\*=UTF-8''assignment-history-\d{4}-\d{2}-\d{2}\.csv$/);
        expect((await csv.text()).trim().split("\n")).toHaveLength(2);

        for (const accept of ["application/pdf", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/html"]) {
            const refused = await mine.get(path, { headers: { Accept: accept } });
            expect(refused.status()).toBe(406);
            expect((await refused.json()).error.code).toBe("REPORT_FORMAT_NOT_ACCEPTABLE");
        }
        expect((await unsigned.get(path)).status()).toBe(401);
        // The administrator's own history is theirs only: empty
        expect((await (await api.get(path)).json()).entries).toEqual([]);

        // Never in the Church's audit log
        const audit = await (await api.get(`${base}/audit-logs?action=report.generated`)).json();
        expect(audit.data).toEqual([]);
    } finally {
        await administrator.context.close();
        await person.context.close();
        await unsigned.dispose();
    }
});

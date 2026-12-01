import { expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

const effectiveStartDate = "2028-01-01";
const pattern = { name: "Midweek prayer", weekday: 3, effectiveStartDate, startTime: "19:30", endTime: "21:00", endsNextDay: false };

test("weekly series start with optional suggestions and generate the month we open", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const path = `/${church.slug}/services?month=2028-01`;
    try {
        const suggestionList = await (await api.get(`${base}/service-series`)).json();
        expect(suggestionList).toMatchObject({
            data: [],
            suggestions: [
                { key: "sabbath", weekday: 6 },
                { key: "wednesday", weekday: 3 },
                { key: "sunday", weekday: 7 },
            ],
        });
        const page = await administrator.context.newPage();
        await page.goto(path);
        await expect(page.getByText("No Services this month.")).toBeVisible();
        await page.getByRole("button", { name: "New weekly series" }).click();
        const dialog = page.getByRole("dialog", { name: "New weekly series" });
        await expect(dialog.getByLabel("Effective start date")).toHaveValue(suggestionList.today);
        await dialog.getByLabel("Name").fill("Weekly study");
        await dialog.getByLabel("Weekday").click();
        await page.getByRole("option", { name: "Tuesday" }).click();
        await dialog.getByLabel("Effective start date").fill(effectiveStartDate);
        await dialog.getByLabel("Start time").fill("18:00");
        await dialog.getByLabel("End time").fill("19:00");
        await dialog.getByRole("button", { name: "Create series" }).click();
        const seriesSection = page.getByRole("region", { name: "Weekly Service series" });
        await expect(seriesSection.getByRole("heading", { name: "Weekly study" })).toBeVisible();

        await page.getByRole("button", { name: "New weekly series" }).click();
        await dialog.getByLabel("Start from").click();
        await page.getByRole("option", { name: "Sabbath worship" }).click();
        await expect(dialog.getByLabel("Name")).toHaveValue("Sabbath worship");
        await expect(dialog.getByLabel("Weekday")).toContainText("Saturday");
        await expect(dialog.getByLabel("Start time")).toHaveValue("");
        await dialog.getByRole("button", { name: "Create series" }).click();
        await expect(dialog).toBeVisible();
        await dialog.getByLabel("Effective start date").fill(effectiveStartDate);
        await dialog.getByLabel("Start time").fill("09:30");
        await dialog.getByLabel("End time").fill("11:00");
        await dialog.getByRole("button", { name: "Create series" }).click();
        await expect(seriesSection.getByRole("heading", { name: "Sabbath worship" })).toBeVisible();

        const apiCreated = await api.post(`${base}/service-series`, { data: pattern });
        expect(apiCreated.status()).toBe(201);
        const suggested = await api.post(`${base}/service-series`, {
            data: { ...pattern, name: "Sunday worship", weekday: suggestionList.suggestions[2].weekday },
        });
        expect(suggested.status()).toBe(201);
        expect((await api.post(`${base}/service-series`, { data: { ...pattern, weekday: 8 } })).status()).toBe(400);
        await page.reload();
        const agenda = page.getByRole("region", { name: "Services this month" });
        await expect(agenda.getByRole("heading", { name: "Sabbath worship" })).toHaveCount(5);
        await expect(agenda.getByRole("heading", { name: "Weekly study" })).toHaveCount(4);
        const january = await (await api.get(`${base}/services?month=2028-01`)).json();
        expect(january.pagination.total).toBe(18);
        expect(january.data).toContainEqual(
            expect.objectContaining({
                name: "Sabbath worship",
                localDate: "2028-01-01",
                originalWeek: "2027-12-27",
                startsAt: "2028-01-01T06:30:00.000Z",
            }),
        );
        const february = await (await api.get(`${base}/services?month=2028-02`)).json();
        expect(february.data).toContainEqual(expect.objectContaining({ name: "Weekly study", localDate: "2028-02-01" }));

        const personId = await linkToChurch(api, church, member);
        const ministry = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        expect((await api.post(`${base}/ministries/${ministry.id}/leaders`, { data: { personId } })).status()).toBe(201);
        const leader = await member.context.newPage();
        await leader.goto(path);
        await expect(
            leader.getByRole("region", { name: "Services this month" }).getByRole("heading", { name: "Sabbath worship" }),
        ).toHaveCount(5);
        await expect(leader.getByRole("button", { name: "New weekly series" })).toHaveCount(0);
        expect((await member.context.request.post(`${base}/service-series`, { data: pattern })).status()).toBe(403);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), member.context.close()]);
    }
});

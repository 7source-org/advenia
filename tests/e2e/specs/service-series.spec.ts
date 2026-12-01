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
                { key: "sabbath", weekday: 6, name: "Sabbath worship" },
                { key: "wednesday", weekday: 3, name: "Wednesday worship" },
                { key: "sunday", weekday: 7, name: "Sunday worship" },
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
        const { name, weekday } = suggestionList.suggestions[2];
        const suggested = await api.post(`${base}/service-series`, { data: { ...pattern, name, weekday } });
        expect(suggested.status()).toBe(201);
        expect(await suggested.json()).toMatchObject({ name, weekday });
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

test("moving and deleting one occurrence preserves the original series week across month opens", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const path = `/${church.slug}/services`;
    const page = await administrator.context.newPage();
    try {
        const response = await api.post(`${base}/service-series`, { data: { ...pattern, name: "Weekly worship", weekday: 6 } });
        expect(response.status()).toBe(201);
        const series = await response.json();
        const january = await (await api.get(`${base}/services?month=2028-01`)).json();
        const [first, second] = january.data;
        await page.goto(`${path}?month=2028-01`);
        const agenda = page.getByRole("region", { name: "Services this month" });
        const source = agenda.getByRole("listitem").filter({ hasText: "January 1, 2028" });
        await source.getByRole("button", { name: "Edit", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Edit Weekly worship" });
        await dialog.getByLabel("Name").fill("Special worship");
        await dialog.getByLabel("Date", { exact: true }).fill("2028-02-05");
        await dialog.getByRole("button", { name: "Save changes" }).click();
        await expect(page.getByRole("heading", { name: "February 2028" })).toBeVisible();
        const moved = agenda.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Special worship" }) });
        await expect(moved.getByText("Series exception")).toBeVisible();
        await expect(agenda.getByRole("listitem").filter({ hasText: "February 5, 2028" })).toHaveCount(2);
        const february = await (await api.get(`${base}/services?month=2028-02`)).json();
        expect(february.data).toContainEqual(
            expect.objectContaining({
                id: first.id,
                seriesId: series.id,
                originalWeek: "2027-12-27",
                exceptionFields: ["name", "localDate"],
            }),
        );
        const reopenedJanuary = await (await api.get(`${base}/services?month=2028-01`)).json();
        expect(reopenedJanuary.data).toEqual(january.data.slice(1));

        await moved.getByRole("button", { name: "Delete Service" }).click();
        const confirm = page.getByRole("alertdialog");
        await expect(confirm.getByText(/will not return/)).toBeVisible();
        await confirm.getByRole("button", { name: "Delete Service" }).click();
        await expect(page.getByText("Service deleted", { exact: true })).toBeVisible();
        await page.reload();
        await expect(moved).toHaveCount(0);
        await expect(agenda.getByRole("listitem").filter({ hasText: "February 5, 2028" })).toHaveCount(1);

        const movedByApi = await api.patch(`${base}/services/${second.id}`, { data: { localDate: "2028-02-12" } });
        expect(movedByApi.status()).toBe(200);
        expect(await movedByApi.json()).toMatchObject({ originalWeek: "2028-01-03", exceptionFields: ["localDate"] });
        expect((await api.delete(`${base}/services/${second.id}`)).status()).toBe(204);
        await page.goto(`${path}?month=2028-01`);
        await expect(agenda.getByRole("heading", { name: "Weekly worship", exact: true })).toHaveCount(3);
        expect((await api.get(`${base}/services/${first.id}`)).status()).toBe(404);
        expect((await api.get(`${base}/services/${second.id}`)).status()).toBe(404);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("effective-dated series edits update eligible Services while keeping exceptions", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const other = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const path = `/${church.slug}/services?month=2028-01`;
    try {
        const created = await api.post(`${base}/service-series`, {
            data: { ...pattern, name: "Weekly worship", weekday: 6, startTime: "10:00", endTime: "11:00" },
        });
        expect(created.status()).toBe(201);
        const series = await created.json();
        const january = await (await api.get(`${base}/services?month=2028-01`)).json();
        const third = january.data[2];
        expect(
            (await api.patch(`${base}/services/${third.id}`, { data: { name: "Youth worship", localDate: "2028-01-16" } })).status(),
        ).toBe(200);

        const page = await administrator.context.newPage();
        await page.goto(path);
        const seriesSection = page.getByRole("region", { name: "Weekly Service series" });
        await seriesSection.getByRole("button", { name: "Edit", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Edit Weekly worship" });
        await dialog.getByLabel("Name").fill("Morning worship");
        await dialog.getByLabel("Weekday").click();
        await page.getByRole("option", { name: "Sunday" }).click();
        await dialog.getByLabel("Effective date").fill("2028-01-10");
        await dialog.getByRole("button", { name: "Save changes" }).click();
        await expect(page.getByText("Service series updated", { exact: true })).toBeVisible();
        await expect(seriesSection.getByRole("heading", { name: "Morning worship" })).toBeVisible();
        await expect(seriesSection.getByText(/Updated from January 10, 2028/)).toBeVisible();

        const agenda = page.getByRole("region", { name: "Services this month" });
        await expect(agenda.getByRole("heading", { name: "Weekly worship" })).toHaveCount(2);
        await expect(agenda.getByRole("heading", { name: "Youth worship" })).toHaveCount(1);
        await expect(agenda.getByRole("heading", { name: "Morning worship" })).toHaveCount(2);
        const afterEdit = await (await api.get(`${base}/services?month=2028-01`)).json();
        expect(afterEdit.data.map(({ localDate, name }: { localDate: string; name: string }) => ({ localDate, name }))).toEqual([
            { localDate: "2028-01-01", name: "Weekly worship" },
            { localDate: "2028-01-08", name: "Weekly worship" },
            { localDate: "2028-01-16", name: "Youth worship" },
            { localDate: "2028-01-23", name: "Morning worship" },
            { localDate: "2028-01-30", name: "Morning worship" },
        ]);

        const fetched = await api.get(`${base}/service-series/${series.id}`);
        expect(fetched.status()).toBe(200);
        const etag = fetched.headers()["etag"];
        expect(etag).toBeTruthy();
        expect(await fetched.json()).toMatchObject({ name: "Morning worship", weekday: 7, patternEffectiveDate: "2028-01-10" });

        const febChange = await api.patch(`${base}/service-series/${series.id}`, {
            headers: { "If-Match": etag },
            data: { effectiveDate: "2028-02-01", startTime: "09:00", endTime: "10:30" },
        });
        expect(febChange.status()).toBe(200);
        expect(
            (
                await api.patch(`${base}/service-series/${series.id}`, {
                    headers: { "If-Match": etag },
                    data: { effectiveDate: "2028-02-01", name: "Stale" },
                })
            ).status(),
        ).toBe(412);
        expect(
            (await api.patch(`${base}/service-series/${series.id}`, { data: { effectiveDate: "2027-12-31", name: "Too early" } })).status(),
        ).toBe(400);
        expect(
            (
                await other.administrator.context.request.patch(`${base}/service-series/${series.id}`, {
                    data: { effectiveDate: "2028-02-01", name: "Other" },
                })
            ).status(),
        ).toBe(404);

        const february = await (await api.get(`${base}/services?month=2028-02`)).json();
        expect(february.data[0]).toMatchObject({ name: "Morning worship", localDate: "2028-02-06", startTime: "09:00", endTime: "10:30" });

        const personId = await linkToChurch(api, church, member);
        const ministry = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        expect((await api.post(`${base}/ministries/${ministry.id}/leaders`, { data: { personId } })).status()).toBe(201);
        expect((await member.context.request.get(`${base}/service-series/${series.id}`)).status()).toBe(200);
        expect(
            (
                await member.context.request.patch(`${base}/service-series/${series.id}`, {
                    data: { effectiveDate: "2028-02-01", name: "Denied" },
                })
            ).status(),
        ).toBe(403);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await request.delete(`/api/v1/churches/${other.church.id}`, { data: { name: other.church.name } });
        await Promise.all([administrator.context.close(), other.administrator.context.close(), member.context.close()]);
    }
});

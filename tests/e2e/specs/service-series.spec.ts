import { expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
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

        // Renaming from an earlier date in the UI sends only the changed field, keeping February's scheduled hours intact.
        await page.reload();
        await seriesSection.getByRole("button", { name: "Edit", exact: true }).click();
        const renameDialog = page.getByRole("dialog", { name: "Edit Morning worship" });
        await renameDialog.getByLabel("Name").fill("Sunday worship");
        await renameDialog.getByLabel("Effective date").fill("2028-01-20");
        await renameDialog.getByRole("button", { name: "Save changes" }).click();
        await expect(page.getByText("Service series updated", { exact: true })).toBeVisible();
        const janAfterRename = await (await api.get(`${base}/services?month=2028-01`)).json();
        expect(janAfterRename.data[3]).toMatchObject({ name: "Sunday worship", startTime: "10:00", endTime: "11:00" });
        const febAfterRename = await (await api.get(`${base}/services?month=2028-02`)).json();
        expect(febAfterRename.data[0]).toMatchObject({ name: "Sunday worship", startTime: "09:00", endTime: "10:30" });

        const anonymous = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        try {
            expect((await anonymous.request.get(`${base}/service-series/${series.id}`)).status()).toBe(401);
            expect(
                (
                    await anonymous.request.patch(`${base}/service-series/${series.id}`, {
                        data: { effectiveDate: "2028-02-01", name: "Anon" },
                    })
                ).status(),
            ).toBe(401);
        } finally {
            await anonymous.close();
        }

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

test("pausing and resuming a series hides series-owned Services while keeping exceptions and identities", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const other = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const path = `/${church.slug}/services`;
    try {
        const created = await api.post(`${base}/service-series`, {
            data: { ...pattern, name: "Sabbath worship", weekday: 6, startTime: "10:00", endTime: "11:00" },
        });
        expect(created.status()).toBe(201);
        const series = await created.json();
        const january = await (await api.get(`${base}/services?month=2028-01`)).json();
        const februaryBefore = await (await api.get(`${base}/services?month=2028-02`)).json();
        // Edit Jan 15 (exception), cancel Jan 22 (history), delete Jan 29 (suppressed).
        expect((await api.patch(`${base}/services/${january.data[2].id}`, { data: { name: "Special evening" } })).status()).toBe(200);
        expect((await api.post(`${base}/services/${january.data[3].id}/cancel`)).status()).toBe(200);
        expect((await api.delete(`${base}/services/${january.data[4].id}`)).status()).toBe(204);

        const page = await administrator.context.newPage();
        await page.goto(`${path}?month=2028-01`);
        const seriesSection = page.getByRole("region", { name: "Weekly Service series" });
        await seriesSection.getByRole("button", { name: "Pause", exact: true }).click();
        const pauseDialog = page.getByRole("dialog", { name: "Pause Sabbath worship" });
        await pauseDialog.getByLabel("Pause date").fill("2028-01-08");
        await pauseDialog.getByRole("button", { name: "Pause series" }).click();
        await expect(page.getByText("Service series paused", { exact: true })).toBeVisible();
        await expect(seriesSection.getByText("Paused", { exact: true })).toBeVisible();
        await expect(seriesSection.getByText(/Paused from January 8, 2028/)).toBeVisible();

        const agenda = page.getByRole("region", { name: "Services this month" });
        // Jan 1 (< pause), Jan 15 (exception), Jan 22 (cancelled) stay visible; Jan 8 is hidden, Jan 29 stays deleted.
        await expect(agenda.getByRole("listitem")).toHaveCount(3);
        await expect(agenda.getByRole("heading", { name: "Special evening" })).toBeVisible();
        expect(await (await api.get(`${base}/services?month=2028-02`)).json()).toMatchObject({ data: [] });
        expect(await (await api.get(`${base}/services?month=2028-03`)).json()).toMatchObject({ data: [] });

        await seriesSection.getByRole("button", { name: "Resume", exact: true }).click();
        const resumeDialog = page.getByRole("dialog", { name: "Resume Sabbath worship" });
        await resumeDialog.getByLabel("Restart date").fill("2028-02-12");
        await resumeDialog.getByRole("button", { name: "Resume series" }).click();
        await expect(page.getByText("Service series resumed", { exact: true })).toBeVisible();
        await expect(seriesSection.getByText(/Resumes February 12, 2028/)).toBeVisible();

        // Already-generated February 12, 19, 26 return with their original IDs; March generates fresh occurrences; Jan 29 stays deleted.
        const februaryAfter = await (await api.get(`${base}/services?month=2028-02`)).json();
        expect(februaryAfter.data.map(({ id, localDate }: { id: string; localDate: string }) => ({ id, localDate }))).toEqual([
            { id: februaryBefore.data[1].id, localDate: "2028-02-12" },
            { id: februaryBefore.data[2].id, localDate: "2028-02-19" },
            { id: februaryBefore.data[3].id, localDate: "2028-02-26" },
        ]);
        const marchAfter = await (await api.get(`${base}/services?month=2028-03`)).json();
        expect(marchAfter.data).toHaveLength(4);
        expect((await api.get(`${base}/services/${january.data[4].id}`)).status()).toBe(404);

        const fetched = await api.get(`${base}/service-series/${series.id}`);
        const etag = fetched.headers()["etag"];
        expect((await api.post(`${base}/service-series/${series.id}/pause`, { data: { pauseDate: "2028-04-01" } })).status()).toBe(409);

        // Clear the scheduled pause on its start date, then exercise bounded pause + stale If-Match on both pause and resume.
        const cleared = await api.post(`${base}/service-series/${series.id}/resume`, {
            headers: { "If-Match": etag },
            data: { resumeDate: "2028-01-08" },
        });
        expect(cleared.status()).toBe(200);
        const clearedEtag = cleared.headers()["etag"];
        expect(
            (
                await api.post(`${base}/service-series/${series.id}/pause`, {
                    headers: { "If-Match": etag },
                    data: { pauseDate: "2028-04-01" },
                })
            ).status(),
        ).toBe(412);
        const aprilBreak = await api.post(`${base}/service-series/${series.id}/pause`, {
            headers: { "If-Match": clearedEtag },
            data: { pauseDate: "2028-04-01", resumeDate: "2028-05-01" },
        });
        expect(aprilBreak.status()).toBe(200);
        expect(
            (
                await api.post(`${base}/service-series/${series.id}/resume`, {
                    headers: { "If-Match": clearedEtag },
                    data: { resumeDate: "2028-04-15" },
                })
            ).status(),
        ).toBe(412);
        expect((await api.post(`${base}/service-series/${series.id}/pause`, { data: { pauseDate: "2027-12-31" } })).status()).toBe(400);
        expect(
            (
                await other.administrator.context.request.post(`${base}/service-series/${series.id}/pause`, {
                    data: { pauseDate: "2028-06-01" },
                })
            ).status(),
        ).toBe(404);

        const anonymous = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        try {
            expect(
                (await anonymous.request.post(`${base}/service-series/${series.id}/pause`, { data: { pauseDate: "2028-06-01" } })).status(),
            ).toBe(401);
            expect(
                (
                    await anonymous.request.post(`${base}/service-series/${series.id}/resume`, {
                        data: { resumeDate: "2028-04-15" },
                    })
                ).status(),
            ).toBe(401);
        } finally {
            await anonymous.close();
        }

        const personId = await linkToChurch(api, church, member);
        const ministry = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        expect((await api.post(`${base}/ministries/${ministry.id}/leaders`, { data: { personId } })).status()).toBe(201);
        expect(
            (
                await member.context.request.post(`${base}/service-series/${series.id}/pause`, { data: { pauseDate: "2028-06-01" } })
            ).status(),
        ).toBe(403);
        expect(
            (
                await member.context.request.post(`${base}/service-series/${series.id}/resume`, {
                    data: { resumeDate: "2028-04-15" },
                })
            ).status(),
        ).toBe(403);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await request.delete(`/api/v1/churches/${other.church.id}`, { data: { name: other.church.name } });
        await Promise.all([administrator.context.close(), other.administrator.context.close(), member.context.close()]);
    }
});

test("administrators plan Ministries, Positions and coverage targets on a series and override one Service", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const other = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const page = await administrator.context.newPage();
    try {
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        const welcome = await (await api.post(`${base}/ministries`, { data: { name: "Welcome" } })).json();
        const foreignMinistry = await (
            await other.administrator.context.request.post(`/api/v1/churches/${other.church.id}/ministries`, { data: { name: "Music" } })
        ).json();
        const projection = await (
            await api.post(`${base}/ministries/${sound.id}/positions`, { data: { name: "Projection", defaultCoverage: 2 } })
        ).json();
        const mixer = await (
            await api.post(`${base}/ministries/${sound.id}/positions`, { data: { name: "Mixer", defaultCoverage: 1 } })
        ).json();

        await page.goto(`/${church.slug}/services?month=2028-01`);
        await page.getByRole("button", { name: "New weekly series" }).click();
        const createDialog = page.getByRole("dialog", { name: "New weekly series" });
        await createDialog.getByLabel("Name").fill("Sabbath worship");
        await createDialog.getByLabel("Weekday").click();
        await page.getByRole("option", { name: "Saturday" }).click();
        await createDialog.getByLabel("Effective start date").fill(effectiveStartDate);
        await createDialog.getByLabel("Start time").fill("09:00");
        await createDialog.getByLabel("End time").fill("11:00");

        await createDialog.getByLabel("Add Ministry").click();
        await page.getByRole("option", { name: "Sound" }).click();
        await expect(createDialog.getByRole("checkbox", { name: "Projection" })).toBeChecked();
        await expect(createDialog.getByRole("checkbox", { name: "Mixer" })).toBeChecked();
        await createDialog.getByRole("checkbox", { name: "Mixer" }).uncheck();
        await createDialog.getByLabel("Coverage target for Projection").fill("3");

        await createDialog.getByLabel("Add Ministry").click();
        await page.getByRole("option", { name: "Welcome" }).click();
        await expect(createDialog.getByRole("checkbox", { name: "General" })).toBeChecked();
        await createDialog.getByRole("button", { name: "Create series" }).click();
        await expect(createDialog).toBeHidden();

        const seriesSection = page.getByRole("region", { name: "Weekly Service series" });
        const seriesItem = seriesSection.getByRole("listitem").filter({ hasText: "Sabbath worship" });
        await expect(seriesItem).toContainText("Sound");
        await expect(seriesItem).toContainText("Projection (3)");
        await expect(seriesItem).toContainText("Welcome");
        await expect(seriesItem).toContainText("General (1)");

        const agenda = page.getByRole("region", { name: "Services this month" });
        const jan1 = agenda.getByRole("listitem").filter({ hasText: "January 1, 2028" });
        const jan8 = agenda.getByRole("listitem").filter({ hasText: "January 8, 2028" });
        await expect(jan1).toContainText("Projection (3)");
        await expect(jan1).toContainText("General (1)");

        await jan1.getByRole("button", { name: "Edit", exact: true }).click();
        const editDialog = page.getByRole("dialog", { name: "Edit Sabbath worship" });
        await editDialog.getByLabel("Coverage target for Projection").fill("5");
        await editDialog.getByRole("button", { name: "Remove Welcome" }).click();
        await editDialog.getByRole("button", { name: "Save changes" }).click();
        await expect(editDialog).toBeHidden();

        await expect(jan1).toContainText("Series exception");
        await expect(jan1).toContainText("Projection (5)");
        await expect(jan1).not.toContainText("Welcome");
        await expect(jan8).toContainText("Projection (3)");
        await expect(jan8).toContainText("General (1)");

        const january = await (await api.get(`${base}/services?month=2028-01`)).json();
        const jan1Api = january.data.find((s: { localDate: string }) => s.localDate === "2028-01-01");
        const jan8Api = january.data.find((s: { localDate: string }) => s.localDate === "2028-01-08");
        expect(jan1Api.exceptionFields).toEqual(["ministries"]);
        expect(jan1Api.ministries).toEqual([
            expect.objectContaining({
                ministryId: sound.id,
                positions: [
                    expect.objectContaining({
                        positionId: projection.id,
                        coverage: 5,
                        coverageOverride: 5,
                        coverageSource: "service",
                    }),
                ],
            }),
        ]);
        expect(jan8Api.ministries).toEqual([
            expect.objectContaining({
                ministryId: sound.id,
                positions: [
                    expect.objectContaining({
                        positionId: projection.id,
                        coverage: 3,
                        coverageOverride: null,
                        coverageSource: "series",
                    }),
                ],
            }),
            expect.objectContaining({
                ministryId: welcome.id,
                positions: [
                    expect.objectContaining({
                        positionId: `implicit:${welcome.id}`,
                        coverage: 1,
                        coverageOverride: null,
                        coverageSource: "position",
                    }),
                ],
            }),
        ]);

        await jan1.getByRole("button", { name: "Edit", exact: true }).click();
        await editDialog.getByRole("button", { name: "Reset", exact: true }).click();
        await expect(editDialog.getByLabel("Coverage target for Projection")).toHaveValue("3");
        await editDialog.getByRole("button", { name: "Save changes" }).click();
        await expect(editDialog).toBeHidden();
        await expect(jan1).toContainText("Projection (3)");

        const updated = await api.patch(`${base}/services/${jan1Api.id}`, {
            data: { ministries: [{ ministryId: sound.id, positions: [{ positionId: projection.id, coverageOverride: 7 }] }] },
        });
        expect(updated.status()).toBe(200);
        expect((await updated.json()).ministries[0].positions[0]).toMatchObject({ coverage: 7, coverageSource: "service" });

        const seriesList = await (await api.get(`${base}/service-series`)).json();
        const series = seriesList.data.find((entry: { name: string }) => entry.name === "Sabbath worship");
        const revised = await api.patch(`${base}/service-series/${series.id}`, {
            data: {
                effectiveDate: "2028-01-15",
                ministries: [{ ministryId: sound.id, positions: [{ positionId: projection.id, coverageOverride: 4 }] }],
            },
        });
        expect(revised.status()).toBe(200);
        expect((await revised.json()).patterns).toMatchObject([
            { effectiveDate: "2028-01-01", ministries: [{ ministryId: sound.id }, { ministryId: welcome.id }] },
            { effectiveDate: "2028-01-15", ministries: [{ ministryId: sound.id, positions: [{ coverage: 4 }] }] },
        ]);

        await page.reload();
        await seriesItem.getByRole("button", { name: "Edit", exact: true }).click();
        const seriesEditor = page.getByRole("dialog", { name: "Edit Sabbath worship" });
        await expect(seriesEditor.getByRole("button", { name: "Remove Welcome" })).toBeVisible();
        await seriesEditor.getByLabel("Effective date").fill("2028-01-15");
        await expect(seriesEditor.getByRole("button", { name: "Remove Welcome" })).toHaveCount(0);
        await expect(seriesEditor.getByLabel("Coverage target for Projection")).toHaveValue("4");
        await seriesEditor.press("Escape");
        await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
        await expect(seriesEditor).toBeHidden();

        expect(
            (
                await api.post(`${base}/services`, {
                    data: {
                        name: "Foreign plan",
                        localDate: "2028-01-12",
                        startTime: "19:00",
                        endTime: "20:00",
                        endsNextDay: false,
                        ministries: [{ ministryId: foreignMinistry.id, positions: [{ positionId: `implicit:${foreignMinistry.id}` }] }],
                    },
                })
            ).status(),
        ).toBe(400);
        expect(
            (
                await api.post(`${base}/services`, {
                    data: {
                        name: "Empty positions",
                        localDate: "2028-01-12",
                        startTime: "19:00",
                        endTime: "20:00",
                        endsNextDay: false,
                        ministries: [{ ministryId: sound.id, positions: [] }],
                    },
                })
            ).status(),
        ).toBe(400);
        expect(
            (
                await api.post(`${base}/services`, {
                    data: {
                        name: "Bad target",
                        localDate: "2028-01-12",
                        startTime: "19:00",
                        endTime: "20:00",
                        endsNextDay: false,
                        ministries: [{ ministryId: sound.id, positions: [{ positionId: mixer.id, coverageOverride: 0 }] }],
                    },
                })
            ).status(),
        ).toBe(400);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await request.delete(`/api/v1/churches/${other.church.id}`, { data: { name: other.church.name } });
        await Promise.all([administrator.context.close(), other.administrator.context.close()]);
    }
});

test("an invalid Coverage target is marked and focused, and an empty one goes back to the default", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const page = await administrator.context.newPage();
    try {
        const ministries = [];
        for (const [name, position] of [
            ["Sound", "Projection"],
            ["Welcome", "Door"],
        ]) {
            const { id } = await (await api.post(`${base}/ministries`, { data: { name } })).json();
            const created = await api.post(`${base}/ministries/${id}/positions`, { data: { name: position, defaultCoverage: 2 } });
            ministries.push({ ministryId: id, positions: [{ positionId: (await created.json()).id, coverageOverride: 4 }] });
        }
        const service = { name: "Vespers", localDate: "2028-01-07", startTime: "18:00", endTime: "19:00", endsNextDay: false, ministries };
        expect((await api.post(`${base}/services`, { data: service })).status()).toBe(201);
        expect((await api.post(`${base}/service-series`, { data: { ...pattern, ministries } })).status()).toBe(201);

        await page.goto(`/${church.slug}/services?month=2028-01`);
        const vespers = page.getByRole("region", { name: "Services this month" }).getByRole("listitem").filter({ hasText: "Vespers" });
        const series = page.getByRole("region", { name: "Weekly Service series" }).getByRole("listitem").filter({ hasText: pattern.name });
        for (const [item, name] of [
            [vespers, "Vespers"],
            [series, pattern.name],
        ] as const) {
            await item.getByRole("button", { name: "Edit", exact: true }).click();
            const dialog = page.getByRole("dialog", { name: `Edit ${name}` });
            const projection = dialog.getByLabel("Coverage target for Projection");
            const door = dialog.getByLabel("Coverage target for Door");
            await door.fill("0");
            await projection.fill("1.5");
            await dialog.getByRole("button", { name: "Save changes" }).click();
            await expect(projection).toBeFocused();
            await expect(projection).toHaveAccessibleDescription("Enter a positive whole number");
            await expect(door).toHaveAccessibleDescription("Enter a positive whole number");
            await expectAccessible(page, { label: `Refused Coverage targets of ${name}` });

            await projection.fill("");
            await door.fill("3");
            await dialog.getByRole("button", { name: "Save changes" }).click();
            await expect(dialog).toBeHidden();
            await expect(item).toContainText("Projection (2)");
            await expect(item).toContainText("Door (3)");
        }
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

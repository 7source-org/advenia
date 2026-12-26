import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { withoutConnection } from "../setup/lost-connection";
import { newUserContext } from "../setup/users";

const execFileAsync = promisify(execFile);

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
        expect(await (await leader.context.request.get(`${month}&ministryId=${welcome.id}`)).json()).toMatchObject({ data: [] });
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

test("a Ministry leader staffs a Draft in the browser and changes its roster through the API", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const leaderId = await linkToChurch(api, church, leader);
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const positions = `${base}/ministries/${music.id}/positions`;
        const keyboard = await (await api.post(positions, { data: { name: "Keyboard", defaultCoverage: 2 } })).json();
        const vocals = await (await api.post(positions, { data: { name: "Vocals", defaultCoverage: 1 } })).json();
        const guest = await (
            await api.post(`${base}/persons`, { data: { name: "Ari Guest", email: "ari@example.com", guest: true } })
        ).json();
        const newSinger = await api.post(`${base}/persons`, { data: { name: "Zoe Singer", email: "zoe@example.com" } });
        expect(newSinger.status()).toBe(201);
        const singer = await newSinger.json();
        expect((await api.post(`${base}/ministries/${music.id}/people`, { data: { personId: singer.id } })).status()).toBe(201);
        expect((await api.post(`${base}/ministries/${music.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Worship",
                    localDate: "2028-12-02",
                    startTime: "10:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] }],
                },
            })
        ).json();
        const path = `${base}/schedules/${service.id}/${music.id}`;
        const leaderApi = leader.context.request;
        const candidates = await leaderApi.get(`${path}/candidates`);
        expect(candidates.ok()).toBe(true);
        expect((await candidates.json()).data[0]).toMatchObject({ personId: singer.id, serving: true });
        expect((await request.get(`${path}/candidates`)).status()).toBe(403);

        const page = await leader.context.newPage();
        await page.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        const keys = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Keyboard" }) });
        await keys.getByRole("button", { name: "Add person" }).click();
        const picker = page.getByRole("dialog");
        await picker.getByLabel("Find by name").fill("Ari");
        await picker.getByRole("button", { name: "Search" }).click();
        await expect(picker.getByText("ari@example.com")).toHaveCount(0);
        await picker.getByRole("button", { name: "Add Ari Guest" }).click();
        await expect(keys.getByText("Ari Guest")).toBeVisible();
        await expect(keys.getByText("Awaiting consent")).toBeVisible();
        await expect(keys.getByText("Vacancies: 1")).toBeVisible();

        const fresh = await leaderApi.get(path);
        const body = await fresh.json();
        const assignment = body.positions[0].assignments[0];
        expect(assignment.person).toMatchObject({ personId: guest.id, name: "Ari Guest" });
        expect(assignment.person).not.toHaveProperty("email");
        expect((await request.post(`${path}/assignments`, { data: { personId: guest.id, positionId: vocals.id } })).status()).toBe(403);
        expect(
            (
                await leaderApi.patch(`${path}/assignments/${assignment.id}`, {
                    data: { positionId: vocals.id },
                    headers: { "If-Match": fresh.headers().etag! },
                })
            ).status(),
        ).toBe(200);
        await page.reload();
        const voices = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Vocals" }) });
        await expect(voices.getByText("Ari Guest")).toBeVisible();
        await expect(voices.getByText("Vacancies: 0")).toBeVisible();
        await voices.getByRole("button", { name: "Remove" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
        await expect(voices.getByText("Vacancies: 1")).toBeVisible();
        await expect(voices.getByText("Ari Guest")).toHaveCount(0);
        expect(await (await leaderApi.get(path)).json()).toMatchObject({
            status: "draft",
            positions: [
                { positionId: keyboard.id, vacancies: 2, assignments: [] },
                { positionId: vocals.id, vacancies: 1, assignments: [] },
            ],
        });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), leader.context.close()]);
    }
});

test("position review differs from unresolved Assignments and removing the Ministry confirms discard", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const positions = `${base}/ministries/${music.id}/positions`;
        const keyboard = await (await api.post(positions, { data: { name: "Keyboard", defaultCoverage: 2 } })).json();
        const vocals = await (await api.post(positions, { data: { name: "Vocals", defaultCoverage: 1 } })).json();
        const singer = await (await api.post(`${base}/persons`, { data: { name: "Casey Singer", email: "casey@example.com" } })).json();
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Choir practice",
                    localDate: "2028-12-09",
                    startTime: "09:00",
                    endTime: "10:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] }],
                },
            })
        ).json();
        const servicePath = `${base}/services/${service.id}`;
        const schedulePath = `${base}/schedules/${service.id}/${music.id}`;
        const editor = `/${church.slug}/schedules/${service.id}/${music.id}`;
        const assignment = await api.post(`${schedulePath}/assignments`, { data: { personId: singer.id, positionId: vocals.id } });
        expect(assignment.status()).toBe(201);
        const draft = await assignment.json();
        expect((await api.post(`${positions}/${vocals.id}/archive`)).status()).toBe(200);
        expect(await (await api.get(schedulePath)).json()).toMatchObject({ planNeedsReview: true, unresolvedAssignments: [] });
        const page = await administrator.context.newPage();
        await page.goto(editor);
        await expect(page.getByText("The Service plan needs review by a Church administrator.")).toBeVisible();
        expect(
            (
                await api.patch(servicePath, {
                    data: {
                        ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }] }],
                    },
                })
            ).ok(),
        ).toBe(true);
        expect(await (await api.get(schedulePath)).json()).toMatchObject({
            planNeedsReview: false,
            unresolvedAssignments: [{ positionId: vocals.id }],
        });
        await page.reload();
        const review = page.getByRole("region", { name: "Assignments to resolve" });
        await expect(review.getByText("Casey Singer")).toBeVisible();
        await review.getByRole("button", { name: /^Move / }).click();
        await expect(review).toHaveCount(0);
        await expect(page.getByText("Casey Singer")).toBeVisible();

        const blocked = await api.patch(servicePath, { data: { ministries: [] } });
        expect(blocked.status()).toBe(409);
        expect(await blocked.json()).toMatchObject({
            error: { code: "SERVICE_DRAFT_DISCARD_REQUIRED", details: { draftIds: [draft.id] } },
        });
        await page.goto(`/${church.slug}/services?month=2028-12`);
        await page.getByRole("button", { name: "Edit Choir practice" }).click();
        const form = page.getByRole("dialog", { name: "Edit Choir practice" });
        await form.getByRole("button", { name: "Remove Music" }).click();
        await form.getByRole("button", { name: "Save changes" }).click();
        const confirm = page.getByRole("alertdialog");
        await expect(confirm).toBeVisible();
        await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
        expect((await api.get(schedulePath)).ok()).toBe(true);
        await form.getByRole("button", { name: "Save changes" }).click();
        await confirm.getByRole("button", { name: "Discard Drafts" }).click();
        await expect.poll(async () => (await api.get(schedulePath)).status()).toBe(404);
        await expect(form).toBeHidden();
        expect(
            (
                await api.patch(servicePath, {
                    data: {
                        ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }] }],
                    },
                })
            ).ok(),
        ).toBe(true);
        const replacement = await api.patch(schedulePath, { data: { positionId: keyboard.id, targetOverride: 3 } });
        expect(replacement.ok()).toBe(true);
        expect((await replacement.json()).id).not.toBe(draft.id);
        await page.goto(editor);
        await page.getByRole("button", { name: "Discard Draft" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Discard Draft" }).click();
        await expect(page.getByText("No schedule")).toBeVisible();
        expect(await (await api.get(schedulePath)).json()).toMatchObject({ status: "absent" });
        const secondReplacement = await api.patch(schedulePath, { data: { positionId: keyboard.id, targetOverride: 3 } });
        expect(secondReplacement.ok()).toBe(true);
        expect((await api.delete(schedulePath, { headers: { "If-Match": secondReplacement.headers().etag! } })).status()).toBe(204);
        expect(await (await api.get(schedulePath)).json()).toMatchObject({ status: "absent" });
        const apiDraft = await api.patch(schedulePath, { data: { positionId: keyboard.id, targetOverride: 4 } });
        expect(apiDraft.ok()).toBe(true);
        const draftId = (await apiDraft.json()).id;
        expect((await api.patch(servicePath, { data: { ministries: [], discardDraftIds: [draftId] } })).ok()).toBe(true);
        expect((await api.get(schedulePath)).status()).toBe(404);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("deactivating or removing a Person frees their future Draft place in the UI and API", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const keyboard = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Keyboard", defaultCoverage: 2 } })
        ).json();
        const deactivated = await (
            await api.post(`${base}/persons`, { data: { name: "Dana Deactivate", email: "dana@example.com" } })
        ).json();
        const removed = await (await api.post(`${base}/persons`, { data: { name: "Rory Remove", email: "rory@example.com" } })).json();
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Sabbath worship",
                    localDate: "2028-12-16",
                    startTime: "09:00",
                    endTime: "10:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }] }],
                },
            })
        ).json();
        const schedulePath = `${base}/schedules/${service.id}/${music.id}`;
        expect(
            (await api.post(`${schedulePath}/assignments`, { data: { personId: deactivated.id, positionId: keyboard.id } })).status(),
        ).toBe(201);
        expect((await api.post(`${schedulePath}/assignments`, { data: { personId: removed.id, positionId: keyboard.id } })).status()).toBe(
            201,
        );

        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        const keys = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Keyboard" }) });
        await expect(keys.getByText("Dana Deactivate")).toBeVisible();
        await expect(keys.getByText("Rory Remove")).toBeVisible();
        await expect(keys.getByText("Vacancies: 0")).toBeVisible();

        expect((await api.patch(`${base}/persons/${deactivated.id}`, { data: { active: false } })).ok()).toBe(true);
        expect(await (await api.get(schedulePath)).json()).toMatchObject({
            positions: [{ positionId: keyboard.id, vacancies: 1, assignments: [{ person: { personId: removed.id } }] }],
        });
        await page.reload();
        await expect(keys.getByText("Dana Deactivate")).toHaveCount(0);
        await expect(keys.getByText("Rory Remove")).toBeVisible();
        await expect(keys.getByText("Vacancies: 1")).toBeVisible();

        expect((await api.delete(`${base}/persons/${removed.id}`, { data: { confirmation: "Rory Remove" } })).status()).toBe(204);
        expect(await (await api.get(schedulePath)).json()).toMatchObject({
            positions: [{ positionId: keyboard.id, vacancies: 2, assignments: [] }],
        });
        await page.reload();
        await expect(keys.getByText("Rory Remove")).toHaveCount(0);
        await expect(keys.getByText("Vacancies: 2")).toBeVisible();

        expect((await api.patch(`${base}/persons/${deactivated.id}`, { data: { active: true } })).ok()).toBe(true);
        expect(await (await api.get(schedulePath)).json()).toMatchObject({
            positions: [{ positionId: keyboard.id, vacancies: 2, assignments: [] }],
        });
        expect(
            (await api.post(`${schedulePath}/assignments`, { data: { personId: deactivated.id, positionId: keyboard.id } })).status(),
        ).toBe(201);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("a manager publishes a Schedule and Church members browse published Schedules with consent masking", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const other = await churchRunByNewLogin(request, browser, baseURL!);
    const unsigned = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const member = await newUserContext(browser, baseURL!, {}, "Marco Member");
    const awaiting = await newUserContext(browser, baseURL!, {}, "Nina Pending");
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const memberPersonId = await linkToChurch(api, church, member);
        const awaitingPersonId = await linkToChurch(api, church, awaiting);
        expect(
            (
                await api.patch(base, {
                    data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } },
                })
            ).ok(),
        ).toBe(true);
        const noticeRes = await api.post(`${base}/privacy-notice/publish`, { data: {} });
        expect(noticeRes.status()).toBe(201);
        const notice = await noticeRes.json();
        expect(
            (
                await member.context.request.post(`/api/v1/me/churches/${church.id}/consent/give`, {
                    data: { version: notice.number, language: church.defaultLanguage },
                })
            ).ok(),
        ).toBe(true);

        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const welcome = await (await api.post(`${base}/ministries`, { data: { name: "Welcome" } })).json();
        const musicPos = `implicit:${music.id}`;
        const welcomePos = `implicit:${welcome.id}`;
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Sabbath morning",
                    localDate: "2028-12-23",
                    startTime: "09:00",
                    endTime: "10:30",
                    endsNextDay: false,
                    ministries: [
                        { ministryId: music.id, positions: [{ positionId: musicPos, coverageOverride: 2 }] },
                        { ministryId: welcome.id, positions: [{ positionId: welcomePos }] },
                    ],
                },
            })
        ).json();
        const musicPath = `${base}/schedules/${service.id}/${music.id}`;
        const welcomePath = `${base}/schedules/${service.id}/${welcome.id}`;

        // Empty Draft shows actionable blocker and cannot publish via API.
        expect((await api.patch(musicPath, { data: { positionId: musicPos, targetOverride: 3 } })).ok()).toBe(true);
        const blocked = await api.post(`${musicPath}/publish`);
        expect(blocked.status()).toBe(409);
        expect(await blocked.json()).toMatchObject({
            error: { code: "SCHEDULE_NOT_PUBLISHABLE", details: { blockers: ["noAssignments"] } },
        });
        const adminPage = await administrator.context.newPage();
        await adminPage.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await expect(adminPage.getByText("Add at least one person before publishing.")).toBeVisible();

        // Add consented member and awaiting-consent person to Music; create a private Draft in Welcome.
        const firstAssigned = await api.post(`${musicPath}/assignments`, { data: { personId: memberPersonId, positionId: musicPos } });
        expect(firstAssigned.status()).toBe(201);
        expect((await api.post(`${musicPath}/assignments`, { data: { personId: awaitingPersonId, positionId: musicPos } })).status()).toBe(
            201,
        );
        expect(
            (await api.post(`${welcomePath}/assignments`, { data: { personId: memberPersonId, positionId: welcomePos } })).status(),
        ).toBe(201);

        // Stale If-Match returns 412, unauthenticated returns 401 and cross-Church returns 404 on publish.
        expect((await api.post(`${musicPath}/publish`, { headers: { "If-Match": firstAssigned.headers().etag! } })).status()).toBe(412);
        expect((await unsigned.post(`${musicPath}/publish`)).status()).toBe(401);
        expect((await api.post(`/api/v1/churches/${other.church.id}/schedules/${service.id}/${music.id}/publish`)).status()).toBe(404);

        // Publish Music Schedule from the browser.
        await adminPage.reload();
        await adminPage.getByRole("button", { name: "Publish Schedule" }).click();
        await adminPage.getByRole("alertdialog").getByRole("button", { name: "Publish Schedule" }).click();
        await expect(adminPage.getByText("Published", { exact: true })).toBeVisible();
        await expect(adminPage.getByText("Pending", { exact: true }).first()).toBeVisible();

        // Retried publication through API is idempotent; member and Instance admin cannot publish.
        const retried = await api.post(`${musicPath}/publish`);
        expect(retried.status()).toBe(200);
        expect(await retried.json()).toMatchObject({ status: "published" });
        expect((await member.context.request.post(`${welcomePath}/publish`)).status()).toBe(403);
        expect((await request.post(`${welcomePath}/publish`)).status()).toBe(403);

        // Ordinary member browses the published month, filters by Ministry, sees no private Welcome Draft, and sees masked awaiting-consent name without contacts.
        const memberMonth = await member.context.request.get(`${base}/schedules?month=2028-12`);
        expect(memberMonth.ok()).toBe(true);
        expect(await memberMonth.json()).toMatchObject({
            data: [{ service: { id: service.id }, ministries: [{ ministryId: music.id, status: "published" }] }],
        });
        expect((await member.context.request.get(welcomePath)).status()).toBe(403);

        const memberPublished = await (await member.context.request.get(musicPath)).json();
        expect(memberPublished.positions[0].assignments).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    status: "pending",
                    awaitingConsent: false,
                    person: expect.objectContaining({ personId: memberPersonId }),
                }),
                expect.objectContaining({ status: "pending", awaitingConsent: true, person: null }),
            ]),
        );
        expect(memberPublished.positions[0].assignments[0].person).not.toHaveProperty("email");

        const memberPage = await member.context.newPage();
        await memberPage.goto(`/${church.slug}/schedules?month=2028-12`);
        await expect(memberPage.getByRole("link", { name: "Music" })).toBeVisible();
        await expect(memberPage.getByRole("link", { name: "Welcome" })).toHaveCount(0);
        await memberPage.getByLabel("Ministry", { exact: true }).selectOption(welcome.id);
        await memberPage.getByRole("button", { name: "Filter" }).click();
        await expect(memberPage.getByText("No planned Services for this month.")).toBeVisible();
        await memberPage.getByLabel("Ministry", { exact: true }).selectOption(music.id);
        await memberPage.getByRole("button", { name: "Filter" }).click();
        await memberPage.getByRole("link", { name: "Music" }).click();
        await expect(memberPage.getByText("Published", { exact: true })).toBeVisible();
        await expect(memberPage.getByText("Name unavailable")).toBeVisible();
        await expect(memberPage.getByText(awaiting.user.name)).toHaveCount(0);

        // The person awaiting consent sees their own name on the published Schedule.
        const awaitingPage = await awaiting.context.newPage();
        await awaitingPage.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await expect(awaitingPage.getByRole("main").getByText(awaiting.user.name, { exact: true })).toBeVisible();
        await expect(awaitingPage.getByRole("main").getByText("Awaiting consent", { exact: true })).toBeVisible();
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await request.delete(`/api/v1/churches/${other.church.id}`, { data: { name: other.church.name } });
        await Promise.all([
            administrator.context.close(),
            other.administrator.context.close(),
            member.context.close(),
            awaiting.context.close(),
            unsigned.dispose(),
        ]);
    }
});

test("a manager previews a Ministry month, refreshes a stale selection and publishes the ready Drafts", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const other = await churchRunByNewLogin(request, browser, baseURL!);
    const unsigned = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const member = await newUserContext(browser, baseURL!, {}, "Blocked Member");
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        await linkToChurch(api, church, member);
        expect((await api.patch(base, { data: { timeZone: "America/New_York" } })).ok()).toBe(true);
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const pos = `implicit:${music.id}`;
        const pat = await (await api.post(`${base}/persons`, { data: { name: "Pat Player", email: "pat@example.com" } })).json();
        const sam = await (await api.post(`${base}/persons`, { data: { name: "Sam Backup", email: "sam@example.com" } })).json();

        const readyServices = [];
        for (const [index, localDate] of ["2028-11-04", "2028-11-11", "2028-11-18"].entries()) {
            const service = await (
                await api.post(`${base}/services`, {
                    data: {
                        name: `Saturday ${index + 1}`,
                        localDate,
                        startTime: "09:00",
                        endTime: "10:30",
                        endsNextDay: false,
                        ministries: [{ ministryId: music.id, positions: [{ positionId: pos, coverageOverride: 2 }] }],
                    },
                })
            ).json();
            expect(
                (
                    await api.post(`${base}/schedules/${service.id}/${music.id}/assignments`, {
                        data: { personId: pat.id, positionId: pos },
                    })
                ).status(),
            ).toBe(201);
            readyServices.push(service);
        }
        const pendingTime = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "DST fallback",
                    localDate: "2028-11-05",
                    startTime: "01:30",
                    endTime: "02:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
                },
            })
        ).json();
        expect(
            (
                await api.post(`${base}/schedules/${pendingTime.id}/${music.id}/assignments`, {
                    data: { personId: pat.id, positionId: pos },
                })
            ).status(),
        ).toBe(201);

        // API preview and publish-month enforce 400, 401, 403 and 404.
        expect((await unsigned.get(`${base}/schedules/publish-preview?month=2028-11&ministryId=${music.id}`)).status()).toBe(401);
        expect((await unsigned.post(`${base}/schedules/publish-month`, { data: {} })).status()).toBe(401);
        expect((await api.get(`${base}/schedules/publish-preview?month=invalid&ministryId=${music.id}`)).status()).toBe(400);
        expect(
            (
                await api.post(`${base}/schedules/publish-month`, { data: { month: "2028-11", ministryId: music.id, selection: [] } })
            ).status(),
        ).toBe(400);
        expect(
            (await api.get(`/api/v1/churches/${other.church.id}/schedules/publish-preview?month=2028-11&ministryId=${music.id}`)).status(),
        ).toBe(404);
        expect((await member.context.request.get(`${base}/schedules/publish-preview?month=2028-11&ministryId=${music.id}`)).status()).toBe(
            403,
        );
        const initialPreviewRes = await api.get(`${base}/schedules/publish-preview?month=2028-11&ministryId=${music.id}`);
        expect(initialPreviewRes.ok()).toBe(true);
        const initialPreview = await initialPreviewRes.json();
        const initialSelection = initialPreview.ready.map(({ scheduleId, fingerprint }: { scheduleId: string; fingerprint: string }) => ({
            scheduleId,
            fingerprint,
        }));
        expect(
            (
                await member.context.request.post(`${base}/schedules/publish-month`, {
                    data: { month: "2028-11", ministryId: music.id, selection: initialSelection },
                })
            ).status(),
        ).toBe(403);
        expect(
            (
                await api.post(`/api/v1/churches/${other.church.id}/schedules/publish-month`, {
                    data: { month: "2028-11", ministryId: music.id, selection: initialSelection },
                })
            ).status(),
        ).toBe(404);
        expect(initialPreview.ready).toHaveLength(3);
        expect(initialPreview.blocked).toMatchObject([{ serviceId: pendingTime.id, blockers: ["serviceTimePending"] }]);

        // Open the monthly publish preview dialog in the browser.
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/schedules?month=2028-11&ministryId=${music.id}`);
        await page.getByRole("button", { name: "Publish month" }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog.getByText("Ready to publish (3)")).toBeVisible();
        await expect(dialog.getByText("Blocked Drafts (1)")).toBeVisible();
        await expect(dialog.getByText("A Church administrator needs to resolve the Service’s hours first.")).toBeVisible();

        // Change one selected Draft while the dialog is open -> stale selection is rejected and refreshed.
        expect(
            (
                await api.post(`${base}/schedules/${readyServices[1].id}/${music.id}/assignments`, {
                    data: { personId: sam.id, positionId: pos },
                })
            ).status(),
        ).toBe(201);

        // Also check API rejects stale selection with 409 and fresh preview.
        const staleApi = await api.post(`${base}/schedules/publish-month`, {
            data: {
                month: "2028-11",
                ministryId: music.id,
                selection: initialPreview.ready.map(({ scheduleId, fingerprint }: { scheduleId: string; fingerprint: string }) => ({
                    scheduleId,
                    fingerprint,
                })),
            },
        });
        expect(staleApi.status()).toBe(409);
        const staleBody = await staleApi.json();
        expect(staleBody.error.code).toBe("SCHEDULE_PREVIEW_STALE");
        const freshSelection = staleBody.error.details.preview.ready.map(
            ({ scheduleId, fingerprint }: { scheduleId: string; fingerprint: string }) => ({ scheduleId, fingerprint }),
        );

        await dialog.getByRole("button", { name: "Publish 3 Schedules" }).click();
        await expect(dialog.getByRole("alert")).toContainText("The selected Drafts changed");
        // None of the three Saturdays were published yet.
        expect(await (await api.get(`${base}/schedules/${readyServices[0].id}/${music.id}`)).json()).toMatchObject({ status: "draft" });

        // Fresh confirmation publishes all three ready Saturdays and leaves the pending-time Service as Draft.
        await dialog.getByRole("button", { name: "Publish 3 Schedules" }).click();
        await expect(dialog).toBeHidden();
        for (const service of readyServices) {
            expect(await (await api.get(`${base}/schedules/${service.id}/${music.id}`)).json()).toMatchObject({ status: "published" });
        }
        expect(await (await api.get(`${base}/schedules/${pendingTime.id}/${music.id}`)).json()).toMatchObject({ status: "draft" });

        // Retrying the exact accepted selection through the API returns the same published set idempotently.
        const retryApi = await api.post(`${base}/schedules/publish-month`, {
            data: { month: "2028-11", ministryId: music.id, selection: freshSelection },
        });
        expect(retryApi.status()).toBe(200);
        expect((await retryApi.json()).published).toHaveLength(3);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await request.delete(`/api/v1/churches/${other.church.id}`, { data: { name: other.church.name } });
        await Promise.all([administrator.context.close(), other.administrator.context.close(), member.context.close(), unsigned.dispose()]);
    }
});

test("Publish month publishes nothing when the Ministry chosen after a preview cannot be read", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const welcome = await (await api.post(`${base}/ministries`, { data: { name: "Welcome" } })).json();
        const pat = await (await api.post(`${base}/persons`, { data: { name: "Pat Player", email: "pat@example.com" } })).json();
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Sabbath worship",
                    localDate: "2028-11-04",
                    startTime: "09:00",
                    endTime: "10:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: `implicit:${music.id}` }] }],
                },
            })
        ).json();
        const assigned = await api.post(`${base}/schedules/${service.id}/${music.id}/assignments`, {
            data: { personId: pat.id, positionId: `implicit:${music.id}` },
        });
        expect(assigned.status()).toBe(201);

        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/schedules?month=2028-11&ministryId=${music.id}`);
        await page.getByRole("button", { name: "Publish month" }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog.getByRole("region", { name: "Music" })).toContainText("Sabbath worship");

        // Another administrator deletes Welcome meanwhile, so its preview is refused
        expect((await api.delete(`${base}/ministries/${welcome.id}`, { data: { name: "Welcome" } })).ok()).toBe(true);
        await dialog.getByRole("combobox", { name: "Ministry" }).click();
        await page.getByRole("option", { name: "Welcome", exact: true }).click();
        await expect(dialog.getByRole("alert")).toBeVisible();
        await expect(dialog.getByText("Sabbath worship")).toBeHidden();
        await expect(dialog.getByRole("button", { name: /^Publish \d+ Schedule/ })).toBeDisabled();
        await expectAccessible(page, { label: "Publish month, preview refused" });
        expect(await (await api.get(`${base}/schedules/${service.id}/${music.id}`)).json()).toMatchObject({ status: "draft" });

        await dialog.getByRole("combobox", { name: "Ministry" }).click();
        await page.getByRole("option", { name: "Music", exact: true }).click();
        await dialog.getByRole("button", { name: "Publish 1 Schedule" }).click();
        await expect(dialog).toBeHidden();
        expect(await (await api.get(`${base}/schedules/${service.id}/${music.id}`)).json()).toMatchObject({ status: "published" });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("a Person sees upcoming published Assignments on Home, responds with consent pending, and declining frees the place immediately", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const peer = await newUserContext(browser, baseURL!);
    const unsigned = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        // Link member and peer before publishing the Privacy notice so member starts awaiting consent when scheduled.
        const memberPersonId = await linkToChurch(api, church, member);
        const peerPersonId = await linkToChurch(api, church, peer);

        expect(
            (
                await api.patch(base, {
                    data: {
                        dataProtectionContact: { name: "Privacy Office", email: "privacy@example.com", phone: null },
                    },
                })
            ).status(),
        ).toBe(200);
        expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).status()).toBe(201);

        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const welcome = await (await api.post(`${base}/ministries`, { data: { name: "Welcome" } })).json();
        const musicPos = `implicit:${music.id}`;
        const welcomePos = `implicit:${welcome.id}`;

        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Sabbath Worship",
                    localDate: "2028-11-04",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [
                        { ministryId: music.id, positions: [{ positionId: musicPos, coverageOverride: 2 }] },
                        { ministryId: welcome.id, positions: [{ positionId: welcomePos, coverageOverride: 1 }] },
                    ],
                },
            })
        ).json();

        // Assign member and peer to Music (published) and member to Welcome (left as Draft).
        const musicPath = `${base}/schedules/${service.id}/${music.id}`;
        const welcomePath = `${base}/schedules/${service.id}/${welcome.id}`;
        const draftMusic = await (
            await api.post(`${musicPath}/assignments`, { data: { personId: memberPersonId, positionId: musicPos } })
        ).json();
        const memberAssignmentId = draftMusic.positions[0].assignments[0].id as string;
        await api.post(`${musicPath}/assignments`, { data: { personId: peerPersonId, positionId: musicPos } });
        const draftWelcome = await (
            await api.post(`${welcomePath}/assignments`, { data: { personId: memberPersonId, positionId: welcomePos } })
        ).json();
        const draftAssignmentId = draftWelcome.positions[0].assignments[0].id as string;

        // API auth & Draft guards before publication.
        expect((await unsigned.get(`${base}/schedules/my-assignments`)).status()).toBe(401);
        expect(
            (await unsigned.post(`${musicPath}/assignments/${memberAssignmentId}/respond`, { data: { response: "confirm" } })).status(),
        ).toBe(401);
        expect(
            (
                await member.context.request.post(`${welcomePath}/assignments/${draftAssignmentId}/respond`, {
                    data: { response: "confirm" },
                })
            ).status(),
        ).toBe(404);

        expect((await api.post(`${musicPath}/publish`)).status()).toBe(200);

        // API checks: peer cannot respond to member's Assignment; invalid body -> 400; member sees only Music (not Welcome Draft).
        expect(
            (
                await peer.context.request.post(`${musicPath}/assignments/${memberAssignmentId}/respond`, {
                    data: { response: "confirm" },
                })
            ).status(),
        ).toBe(403);
        expect(
            (
                await member.context.request.post(`${musicPath}/assignments/${memberAssignmentId}/respond`, {
                    data: { response: "maybe" },
                })
            ).status(),
        ).toBe(400);
        const myAssignments = await (await member.context.request.get(`${base}/schedules/my-assignments`)).json();
        expect(myAssignments.data).toHaveLength(1);
        expect(myAssignments.data[0]).toMatchObject({
            id: memberAssignmentId,
            status: "pending",
            needsResponse: true,
            canConfirm: true,
            canDecline: true,
        });

        // General viewer (peer) sees member's name masked (consent pending) and no response buttons for member's row.
        const peerSchedule = await (await peer.context.request.get(musicPath)).json();
        const maskedRow = peerSchedule.positions[0].assignments.find(({ id }: { id: string }) => id === memberAssignmentId);
        expect(maskedRow).toMatchObject({ person: null, awaitingConsent: true, isMine: false, canConfirm: false, canDecline: false });

        // Browser: member opens Church Home while consent is still pending, sees the Assignment and confirms from Home.
        const page = await member.context.newPage();
        await page.goto(`/${church.slug}`);
        const homeSection = page.getByRole("region", { name: "Your upcoming Assignments" });
        await expect(homeSection.getByRole("link", { name: "Sabbath Worship" })).toBeVisible();
        await expect(homeSection.getByText("Needs response")).toBeVisible();
        await expect(homeSection.getByText("Welcome")).toHaveCount(0);

        await homeSection.getByRole("button", { name: "Confirm" }).click();
        await expect(homeSection.getByText("Confirmed", { exact: true })).toBeVisible();
        await expect(homeSection.getByRole("button", { name: "Confirm" })).toHaveCount(0);

        // Open the published Schedule from Home: vacancies = 0 before decline, declines there -> vacancies = 1 immediately.
        await homeSection.getByRole("link", { name: "Sabbath Worship" }).click();
        await expect(page.getByText("Vacancies: 0")).toBeVisible();
        await page.getByRole("button", { name: "Decline" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Decline" }).click();
        await expect(page.getByText("Declined", { exact: true })).toBeVisible();
        await expect(page.getByText("Vacancies: 1")).toBeVisible();

        // API confirms idempotent decline retry and rejects confirming after decline.
        expect(
            (
                await member.context.request.post(`${musicPath}/assignments/${memberAssignmentId}/respond`, {
                    data: { response: "decline" },
                })
            ).status(),
        ).toBe(200);
        const reconfirm = await member.context.request.post(`${musicPath}/assignments/${memberAssignmentId}/respond`, {
            data: { response: "confirm" },
        });
        expect(reconfirm.status()).toBe(409);
        expect((await reconfirm.json()).error.code).toBe("SCHEDULE_ASSIGNMENT_DECLINED");
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), member.context.close(), peer.context.close(), unsigned.dispose()]);
    }
});

test("a Church administrator configures confirmation deadlines, sees overdue Pending Assignments, and a late response is accepted", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const peer = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        expect((await api.patch(base, { data: { timeZone: "UTC", requireConsent: false } })).status()).toBe(200);
        const memberPersonId = await linkToChurch(api, church, member);
        await linkToChurch(api, church, peer);

        // Non-admin cannot change deadline setting; invalid days rejected with 400.
        expect((await member.context.request.patch(base, { data: { confirmationDeadlineDays: 2 } })).status()).toBe(403);
        expect((await api.patch(base, { data: { confirmationDeadlineDays: 0 } })).status()).toBe(400);

        // Configure a 5-day confirmation deadline in Church settings UI.
        const adminPage = await administrator.context.newPage();
        await adminPage.goto(`/${church.slug}/settings`);
        await adminPage.getByRole("checkbox", { name: "Set a confirmation deadline for published Schedules" }).click();
        await adminPage.getByLabel("Days before the Service").fill("5");
        await adminPage.getByRole("button", { name: "Save deadline" }).click();
        await expect(adminPage.getByText("Confirmation deadline saved")).toBeVisible();
        expect((await (await api.get(base)).json()).confirmationDeadlineDays).toBe(5);

        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const pos = `implicit:${music.id}`;

        // Tomorrow's Service with a 5-day deadline is immediately overdue upon publication while still accepting late responses.
        const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
        const expectedOverdueDeadline = new Date(Date.now() - 4 * 86_400_000).toISOString().slice(0, 10);
        const soonService = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Tomorrow Worship",
                    localDate: tomorrow,
                    startTime: "22:00",
                    endTime: "23:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
                },
            })
        ).json();
        const soonPath = `${base}/schedules/${soonService.id}/${music.id}`;
        const soonDraft = await (await api.post(`${soonPath}/assignments`, { data: { personId: memberPersonId, positionId: pos } })).json();
        const soonAssignmentId = soonDraft.positions[0].assignments[0].id as string;
        const soonPub = await (await api.post(`${soonPath}/publish`)).json();
        expect(soonPub.confirmationDeadline).toBe(expectedOverdueDeadline);
        expect(soonPub.positions[0].assignments[0]).toMatchObject({ status: "pending", overdue: true });

        // General peer sees Pending without the manager-only overdue flag.
        const peerView = await (await peer.context.request.get(soonPath)).json();
        expect(peerView.confirmationDeadline).toBe(expectedOverdueDeadline);
        expect(peerView.positions[0].assignments[0]).toMatchObject({ status: "pending", overdue: false });

        // Manager opens published Schedule in browser and sees Confirm by <date>, Pending and Overdue badges.
        await adminPage.goto(`/${church.slug}/schedules/${soonService.id}/${music.id}`);
        await expect(adminPage.getByText(/^Confirm by /)).toBeVisible();
        await expect(adminPage.getByText("Pending", { exact: true })).toBeVisible();
        await expect(adminPage.getByText("Overdue", { exact: true })).toBeVisible();

        // Update setting to 2 days -> existing announced deadline stays intact; monthly publication uses 2 days.
        expect((await api.patch(base, { data: { confirmationDeadlineDays: 2 } })).status()).toBe(200);
        const futureService = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "November Sabbath",
                    localDate: "2028-11-04",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
                },
            })
        ).json();
        const futurePath = `${base}/schedules/${futureService.id}/${music.id}`;
        await api.post(`${futurePath}/assignments`, { data: { personId: memberPersonId, positionId: pos } });
        const preview = await (await api.get(`${base}/schedules/publish-preview?month=2028-11&ministryId=${music.id}`)).json();
        expect(preview.ready[0].confirmationDeadline).toBe("2028-11-02");
        const publishedMonth = await (
            await api.post(`${base}/schedules/publish-month`, {
                data: {
                    month: "2028-11",
                    ministryId: music.id,
                    selection: [{ scheduleId: preview.ready[0].scheduleId, fingerprint: preview.ready[0].fingerprint }],
                },
            })
        ).json();
        expect(publishedMonth.published[0].confirmationDeadline).toBe("2028-11-02");

        // Disable the setting in Church settings UI -> existing published deadlines remain intact.
        await adminPage.goto(`/${church.slug}/settings`);
        await adminPage.getByRole("checkbox", { name: "Set a confirmation deadline for published Schedules" }).click();
        await adminPage.getByRole("button", { name: "Save deadline" }).click();
        await expect(adminPage.getByText("Confirmation deadline saved")).toBeVisible();
        expect((await (await api.get(base)).json()).confirmationDeadlineDays).toBeNull();
        expect((await (await api.get(soonPath)).json()).confirmationDeadline).toBe(expectedOverdueDeadline);
        expect((await (await api.get(futurePath)).json()).confirmationDeadline).toBe("2028-11-02");

        // Assigned person opens Home, sees the deadline and Needs response (without manager-only Overdue badge), and confirms late!
        const memberPage = await member.context.newPage();
        await memberPage.goto(`/${church.slug}`);
        const homeSection = memberPage.getByRole("region", { name: "Your upcoming Assignments" });
        const tomorrowRow = homeSection.getByRole("listitem").filter({ hasText: "Tomorrow Worship" });
        await expect(tomorrowRow.getByText(/^Confirm by /)).toBeVisible();
        await expect(tomorrowRow.getByText("Overdue", { exact: true })).toHaveCount(0);
        await tomorrowRow.getByRole("button", { name: "Confirm" }).click();
        await expect(tomorrowRow.getByText("Confirmed", { exact: true })).toBeVisible();

        const afterLateConfirm = await (await api.get(soonPath)).json();
        expect(afterLateConfirm.positions[0].assignments.find(({ id }: { id: string }) => id === soonAssignmentId)).toMatchObject({
            status: "confirmed",
            overdue: false,
        });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), member.context.close(), peer.context.close()]);
    }
});

test("privacy removal detaches historical Assignments as Removed person while authorised exports include Church-scoped Assignment history", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const other = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!, {}, "Clara Removed");
    const memberName = member.user.name;
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const otherBase = `/api/v1/churches/${other.church.id}`;
    try {
        expect((await api.patch(base, { data: { timeZone: "UTC", requireConsent: false } })).status()).toBe(200);
        expect(
            (await other.administrator.context.request.patch(otherBase, { data: { timeZone: "UTC", requireConsent: false } })).status(),
        ).toBe(200);

        const memberPersonId = await linkToChurch(api, church, member);
        await linkToChurch(other.administrator.context.request, other.church, member);

        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const welcome = await (await api.post(`${base}/ministries`, { data: { name: "Welcome" } })).json();
        const vocals = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Vocals", defaultCoverage: 1 } })
        ).json();
        const welcomePos = `implicit:${welcome.id}`;

        const otherMusic = await (
            await other.administrator.context.request.post(`${otherBase}/ministries`, { data: { name: "Sound" } })
        ).json();
        const otherPos = `implicit:${otherMusic.id}`;

        const historicalService = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Historical Sabbath",
                    localDate: "2028-11-04",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [
                        { ministryId: music.id, positions: [{ positionId: vocals.id }] },
                        { ministryId: welcome.id, positions: [{ positionId: welcomePos }] },
                    ],
                },
            })
        ).json();
        const futureService = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Upcoming Sabbath",
                    localDate: "2028-12-09",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: vocals.id }] }],
                },
            })
        ).json();
        const otherService = await (
            await other.administrator.context.request.post(`${otherBase}/services`, {
                data: {
                    name: "Other Church Sabbath",
                    localDate: "2028-11-04",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: otherMusic.id, positions: [{ positionId: otherPos }] }],
                },
            })
        ).json();

        const histMusicPath = `${base}/schedules/${historicalService.id}/${music.id}`;
        const histWelcomePath = `${base}/schedules/${historicalService.id}/${welcome.id}`;
        const futureMusicPath = `${base}/schedules/${futureService.id}/${music.id}`;
        const otherMusicPath = `${otherBase}/schedules/${otherService.id}/${otherMusic.id}`;

        const histDraft = await (
            await api.post(`${histMusicPath}/assignments`, { data: { personId: memberPersonId, positionId: vocals.id } })
        ).json();
        const histAssignmentId = histDraft.positions[0].assignments[0].id as string;
        await api.post(`${histWelcomePath}/assignments`, { data: { personId: memberPersonId, positionId: welcomePos } });
        await api.post(`${futureMusicPath}/assignments`, { data: { personId: memberPersonId, positionId: vocals.id } });
        await other.administrator.context.request.post(`${otherMusicPath}/assignments`, {
            data: { personId: memberPersonId, positionId: otherPos },
        });

        expect((await api.post(`${histMusicPath}/publish`)).status()).toBe(200);
        // Leave Welcome as Draft (must be excluded from exports)
        expect((await api.post(`${futureMusicPath}/publish`)).status()).toBe(200);
        expect((await other.administrator.context.request.post(`${otherMusicPath}/publish`)).status()).toBe(200);

        // Member confirms their Assignment on Historical Sabbath.
        expect(
            (
                await member.context.request.post(`${histMusicPath}/assignments/${histAssignmentId}/respond`, {
                    data: { response: "confirm" },
                })
            ).status(),
        ).toBe(200);

        // Backdate Historical Sabbath so it is in the past.
        await execFileAsync(process.execPath, [
            "--env-file-if-exists=.env",
            "--import",
            "tsx",
            "tests/e2e/setup/backdate-service.ts",
            historicalService.id,
        ]);

        // Admin API export includes only this Church's published Assignments (excludes Draft & other Church); unauthorised caller gets 403.
        expect((await member.context.request.get(`${base}/persons/${memberPersonId}/export`)).status()).toBe(403);
        const adminExportRes = await api.get(`${base}/persons/${memberPersonId}/export`);
        expect(adminExportRes.status()).toBe(200);
        const adminExport = await adminExportRes.json();
        expect(adminExport.assignments).toHaveLength(2);
        expect(adminExport.assignments).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    status: "confirmed",
                    service: expect.objectContaining({ name: "Historical Sabbath" }),
                    ministry: { id: music.id, name: "Music" },
                    position: { id: vocals.id, name: "Vocals" },
                }),
                expect.objectContaining({
                    status: "pending",
                    service: expect.objectContaining({ name: "Upcoming Sabbath" }),
                }),
            ]),
        );
        expect(JSON.stringify(adminExport)).not.toContain("Other Church Sabbath");

        // Admin printable export page and member's My Churches page both render the Assignments section.
        const adminPage = await administrator.context.newPage();
        await adminPage.goto(`/${church.slug}/people/${memberPersonId}/export`);
        await expect(adminPage.getByRole("heading", { name: "Assignments" })).toBeVisible();
        await expect(adminPage.getByText("Historical Sabbath", { exact: true })).toBeVisible();
        await expect(adminPage.getByText(/Music · Vocals · Confirmed/)).toBeVisible();

        const memberPage = await member.context.newPage();
        await memberPage.goto(`/settings/churches/${church.id}`);
        await expect(memberPage.getByRole("heading", { name: "Assignments" })).toBeVisible();
        await expect(memberPage.getByText("Historical Sabbath", { exact: true })).toBeVisible();
        await expect(memberPage.getByText("Other Church Sabbath")).toHaveCount(0);

        // Full account export separates Assignments per Church.
        const meExport = await (await member.context.request.get("/api/v1/me/export")).json();
        const myChurchBlock = meExport.links.find((block: { church: { id: string } }) => block.church.id === church.id);
        const myOtherBlock = meExport.links.find((block: { church: { id: string } }) => block.church.id === other.church.id);
        expect(myChurchBlock.assignments).toHaveLength(2);
        expect(myOtherBlock.assignments).toHaveLength(1);

        // Privacy removal: frees Upcoming Sabbath, detaches Historical Sabbath with preserved Confirmed status and Removed person!
        expect((await api.delete(`${base}/persons/${memberPersonId}`, { data: { confirmation: memberName } })).status()).toBe(204);

        const futureAfterRemoval = await (await api.get(futureMusicPath)).json();
        expect(futureAfterRemoval.positions[0].assignments).toEqual([]);
        expect(futureAfterRemoval.positions[0].vacancies).toBe(1);

        const histAfterRemoval = await (await api.get(histMusicPath)).json();
        expect(histAfterRemoval.positions[0].assignments).toEqual([
            expect.objectContaining({
                id: histAssignmentId,
                status: "confirmed",
                person: null,
                awaitingConsent: false,
            }),
        ]);
        expect(JSON.stringify(histAfterRemoval)).not.toContain(memberName);
        expect(JSON.stringify(histAfterRemoval)).not.toContain(member.user.email);

        await adminPage.goto(`/${church.slug}/schedules/${historicalService.id}/${music.id}`);
        await expect(adminPage.getByText("Removed person", { exact: true })).toBeVisible();
        await expect(adminPage.getByText("Confirmed", { exact: true })).toBeVisible();
        await expect(adminPage.getByText(memberName)).toHaveCount(0);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await request.delete(otherBase, { data: { name: other.church.name } });
        await Promise.all([administrator.context.close(), other.administrator.context.close(), member.context.close()]);
    }
});

test("a Ministry leader edits a published Schedule, preserves Confirmed on Position move, sees vacancies and removes it", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        const leaderId = await linkToChurch(api, church, leader);
        const memberId = await linkToChurch(api, church, member);
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const keyboard = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Keyboard", defaultCoverage: 1 } })
        ).json();
        const vocals = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Vocals", defaultCoverage: 1 } })
        ).json();
        const extra = await (
            await api.post(`${base}/persons`, { data: { name: "Ben Backup", email: `ben-${Date.now()}@example.com` } })
        ).json();
        expect((await api.post(`${base}/ministries/${music.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);

        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Published Edit Sabbath",
                    localDate: "2028-11-11",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] }],
                },
            })
        ).json();
        const secondService = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "API Removal Sabbath",
                    localDate: "2028-11-18",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }] }],
                },
            })
        ).json();

        const schedulePath = `${base}/schedules/${service.id}/${music.id}`;
        const secondPath = `${base}/schedules/${secondService.id}/${music.id}`;

        const created = await leader.context.request.post(`${schedulePath}/assignments`, {
            data: { personId: memberId, positionId: keyboard.id },
        });
        expect(created.status()).toBe(201);
        const assignmentId = (await created.json()).positions.find((p: { positionId: string }) => p.positionId === keyboard.id)
            .assignments[0].id as string;
        expect((await leader.context.request.post(`${schedulePath}/publish`)).status()).toBe(200);
        expect(
            (
                await member.context.request.post(`${schedulePath}/assignments/${assignmentId}/respond`, {
                    data: { response: "confirm" },
                })
            ).status(),
        ).toBe(200);

        // Ordinary member cannot edit or remove the published Schedule through the API.
        expect(
            (
                await member.context.request.post(`${schedulePath}/assignments`, { data: { personId: extra.id, positionId: vocals.id } })
            ).status(),
        ).toBe(403);
        expect(
            (
                await member.context.request.patch(`${schedulePath}/assignments/${assignmentId}`, {
                    data: { positionId: vocals.id },
                })
            ).status(),
        ).toBe(403);
        expect((await member.context.request.delete(`${schedulePath}/assignments/${assignmentId}`)).status()).toBe(403);
        expect((await member.context.request.delete(schedulePath)).status()).toBe(403);

        const beforeBrowserMove = await leader.context.request.get(schedulePath);
        // In the browser, the leader moves Confirmed Alice from Keyboard to Vocals and keeps Confirmed intact.
        const leaderPage = await leader.context.newPage();
        await leaderPage.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await expect(leaderPage.getByText("Published", { exact: true })).toBeVisible();
        await expect(leaderPage.getByLabel("Target override")).toHaveCount(0);
        const keyboardItem = leaderPage.locator("li", { has: leaderPage.getByRole("heading", { name: "Keyboard" }) });
        const vocalsItem = leaderPage.locator("li", { has: leaderPage.getByRole("heading", { name: "Vocals" }) });
        await expect(keyboardItem.getByText("Confirmed", { exact: true })).toBeVisible();
        const move = keyboardItem.getByRole("button", { name: /^Move / });
        await withoutConnection(leaderPage, () => move.click());
        await expect(keyboardItem.getByText("Confirmed", { exact: true })).toBeVisible();
        // Adding runs inside a transition, whose failures used to take the whole page away
        await vocalsItem.getByRole("button", { name: "Add person" }).click();
        const adding = leaderPage.getByRole("dialog", { name: "Add person to Vocals" });
        const addExtra = adding.getByRole("button", { name: /^Add / }).first();
        await expect(addExtra).toBeEnabled();
        await withoutConnection(leaderPage, () => addExtra.click());
        await expect(addExtra).toBeEnabled();
        await adding.getByRole("button", { name: "Close" }).click();
        await move.click();
        await expect(leaderPage.getByText("Assignment moved.")).toBeVisible();
        await expect(vocalsItem.getByText("Confirmed", { exact: true })).toBeVisible();
        await expect(keyboardItem.getByText("Vacancies: 1")).toBeVisible();

        const leaderApi = leader.context.request;
        const assignmentPath = `${schedulePath}/assignments/${assignmentId}`;
        const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        try {
            expect((await signedOut.patch(assignmentPath, { data: { positionId: keyboard.id } })).status()).toBe(401);
        } finally {
            await signedOut.dispose();
        }
        expect((await leaderApi.patch(assignmentPath, { data: {} })).status()).toBe(400);
        const staleMove = await leaderApi.patch(assignmentPath, {
            data: { positionId: keyboard.id },
            headers: { "If-Match": beforeBrowserMove.headers().etag! },
        });
        expect(staleMove.status()).toBe(412);
        const moved = await leaderApi.patch(assignmentPath, { data: { positionId: keyboard.id } });
        expect(moved.status()).toBe(200);
        expect((await moved.json()).positions).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    positionId: keyboard.id,
                    assignments: [expect.objectContaining({ id: assignmentId, status: "confirmed" })],
                }),
            ]),
        );

        // API parity: add Pending person, reject stale ETag on delete, then delete with current ETag.
        const beforeAdd = await leader.context.request.get(schedulePath);
        const staleEtag = beforeAdd.headers().etag!;
        const addedRes = await leader.context.request.post(`${schedulePath}/assignments`, {
            data: { personId: extra.id, positionId: keyboard.id },
            headers: { "If-Match": staleEtag },
        });
        expect(addedRes.status()).toBe(201);
        const addedBody = await addedRes.json();
        const extraAssignmentId = addedBody.positions
            .find((p: { positionId: string }) => p.positionId === keyboard.id)
            .assignments.find((assignment: { person: { personId: string } }) => assignment.person.personId === extra.id).id as string;
        expect(addedBody.positions.find((p: { positionId: string }) => p.positionId === keyboard.id).assignments).toEqual(
            expect.arrayContaining([expect.objectContaining({ id: extraAssignmentId, status: "pending" })]),
        );
        expect(
            (
                await leader.context.request.delete(`${schedulePath}/assignments/${extraAssignmentId}`, {
                    headers: { "If-Match": staleEtag },
                })
            ).status(),
        ).toBe(412);
        expect(
            (
                await leader.context.request.delete(`${schedulePath}/assignments/${extraAssignmentId}`, {
                    headers: { "If-Match": addedRes.headers().etag! },
                })
            ).status(),
        ).toBe(204);

        // Removing the last active Assignment in the browser keeps the published Schedule visible with vacancies.
        await leaderPage.reload();
        await keyboardItem.getByRole("button", { name: /^Remove / }).click();
        await leaderPage.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
        await expect(keyboardItem.getByText("Vacancies: 1")).toBeVisible({ timeout: 60_000 });
        await expect(leaderPage.getByText("Published", { exact: true })).toBeVisible();
        expect((await member.context.request.get(schedulePath)).status()).toBe(200);

        // Ministry cannot be unlinked from the Service while the published Schedule exists.
        expect((await api.patch(`${base}/services/${service.id}`, { data: { ministries: [] } })).status()).toBe(409);

        // Explicitly removing the published Schedule in the browser hides it and unlocks unlinking the Ministry.
        await leaderPage.getByRole("button", { name: "Remove Schedule" }).click();
        await leaderPage.getByRole("alertdialog").getByRole("button", { name: "Remove Schedule" }).click();
        await expect(leaderPage.getByText("Schedule removed.")).toBeVisible();
        await expect(leaderPage.getByText("No schedule", { exact: true })).toBeVisible();
        expect((await member.context.request.get(schedulePath)).status()).toBe(403);
        expect((await api.patch(`${base}/services/${service.id}`, { data: { ministries: [] } })).status()).toBe(200);

        // API parity for explicit Schedule removal: stale If-Match 412, fresh 204, idempotent repeat 204.
        const secondDraft = await leader.context.request.post(`${secondPath}/assignments`, {
            data: { personId: memberId, positionId: keyboard.id },
        });
        const draftEtag = secondDraft.headers().etag!;
        const secondPublished = await leader.context.request.post(`${secondPath}/publish`);
        expect(secondPublished.status()).toBe(200);
        expect((await leader.context.request.delete(secondPath, { headers: { "If-Match": draftEtag } })).status()).toBe(412);
        expect(
            (await leader.context.request.delete(secondPath, { headers: { "If-Match": secondPublished.headers().etag! } })).status(),
        ).toBe(204);
        expect((await leader.context.request.delete(secondPath)).status()).toBe(204);
        expect((await member.context.request.get(secondPath)).status()).toBe(403);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), leader.context.close(), member.context.close()]);
    }
});

test("cancelling a Service keeps its published Schedule visible with responses suspended, and reopening recovers a Draft to republish", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!);
    const alice = await newUserContext(browser, baseURL!);
    const bob = await newUserContext(browser, baseURL!);
    const carol = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        expect((await api.patch(base, { data: { requireConsent: false, confirmationDeadlineDays: 2 } })).status()).toBe(200);
        const leaderId = await linkToChurch(api, church, leader);
        const aliceId = await linkToChurch(api, church, alice);
        const bobId = await linkToChurch(api, church, bob);
        const carolId = await linkToChurch(api, church, carol);
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const keyboard = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Keyboard", defaultCoverage: 2 } })
        ).json();
        const vocals = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Vocals", defaultCoverage: 1 } })
        ).json();
        expect((await api.post(`${base}/ministries/${music.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);

        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Cancelled Cycle Sabbath",
                    localDate: "2028-11-18",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] }],
                },
            })
        ).json();
        const schedulePath = `${base}/schedules/${service.id}/${music.id}`;

        await leader.context.request.post(`${schedulePath}/assignments`, { data: { personId: aliceId, positionId: keyboard.id } });
        await leader.context.request.post(`${schedulePath}/assignments`, { data: { personId: bobId, positionId: keyboard.id } });
        await leader.context.request.post(`${schedulePath}/assignments`, { data: { personId: carolId, positionId: vocals.id } });
        const publishedRes = await leader.context.request.post(`${schedulePath}/publish`);
        expect(publishedRes.status()).toBe(200);
        const published = await publishedRes.json();
        const keyboardAssignments = published.positions.find((p: { positionId: string }) => p.positionId === keyboard.id)
            .assignments as Array<{
            id: string;
            person: { personId: string };
        }>;
        const aliceAssignmentId = keyboardAssignments.find(({ person }) => person.personId === aliceId)!.id;
        const bobAssignmentId = keyboardAssignments.find(({ person }) => person.personId === bobId)!.id;
        const carolAssignmentId = published.positions.find((p: { positionId: string }) => p.positionId === vocals.id).assignments[0]
            .id as string;

        expect(
            (
                await alice.context.request.post(`${schedulePath}/assignments/${aliceAssignmentId}/respond`, {
                    data: { response: "confirm" },
                })
            ).status(),
        ).toBe(200);
        expect(
            (
                await carol.context.request.post(`${schedulePath}/assignments/${carolAssignmentId}/respond`, {
                    data: { response: "decline" },
                })
            ).status(),
        ).toBe(200);

        // Church administrator cancels the Service in the browser.
        const adminPage = await administrator.context.newPage();
        await adminPage.goto(`/${church.slug}/services?month=2028-11`);
        await adminPage.getByRole("button", { name: "Cancel Service" }).click();
        await adminPage.getByRole("alertdialog").getByRole("button", { name: "Cancel Service" }).click();
        await expect(adminPage.getByText("Cancelled", { exact: true })).toBeVisible();

        // Alice sees the Schedule visibly cancelled with responses suspended in both browser and API.
        const alicePage = await alice.context.newPage();
        await alicePage.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await expect(alicePage.getByText("Published", { exact: true })).toBeVisible();
        await expect(alicePage.getByText("Cancelled", { exact: true })).toBeVisible();
        await expect(alicePage.getByText("This Service was cancelled. Responses are closed.")).toBeVisible();
        await expect(alicePage.getByText("Confirmed", { exact: true })).toBeVisible();
        await expect(alicePage.getByRole("button", { name: "Confirm" })).toHaveCount(0);
        await expect(alicePage.getByRole("button", { name: "Decline" })).toHaveCount(0);

        await alicePage.goto(`/${church.slug}`);
        await expect(alicePage.getByRole("link", { name: "Cancelled Cycle Sabbath" })).toBeVisible();
        await expect(alicePage.getByText("Cancelled", { exact: true })).toBeVisible();
        await expect(alicePage.getByRole("button", { name: "Decline" })).toHaveCount(0);

        const suspendedRes = await alice.context.request.post(`${schedulePath}/assignments/${aliceAssignmentId}/respond`, {
            data: { response: "decline" },
        });
        expect(suspendedRes.status()).toBe(409);
        expect((await suspendedRes.json()).error.code).toBe("SCHEDULE_SERVICE_CANCELLED");

        // Update Church confirmation deadline to 4 days, then reopen the Service in the browser.
        expect((await api.patch(base, { data: { confirmationDeadlineDays: 4 } })).status()).toBe(200);
        await adminPage.getByRole("button", { name: "Reopen Service" }).click();
        await adminPage.getByRole("alertdialog").getByRole("button", { name: "Reopen Service" }).click();
        await expect(adminPage.getByText("Cancelled", { exact: true })).toHaveCount(0);

        // Ordinary member loses access while recovered Schedule is a private Draft.
        expect((await alice.context.request.get(schedulePath)).status()).toBe(403);
        await alicePage.goto(`/${church.slug}`);
        await expect(alicePage.getByRole("link", { name: "Cancelled Cycle Sabbath" })).toHaveCount(0);

        // Ministry leader reviews recovered Draft in the browser and republishes it.
        const leaderPage = await leader.context.newPage();
        await leaderPage.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await expect(leaderPage.getByText("Draft", { exact: true })).toBeVisible();
        await expect(leaderPage.getByText("Declined", { exact: true })).toBeVisible();
        await leaderPage.getByRole("button", { name: "Publish Schedule" }).click();
        await leaderPage.getByRole("alertdialog").getByRole("button", { name: "Publish Schedule" }).click();
        await expect(leaderPage.getByText("Schedule published.")).toBeVisible();
        await expect(leaderPage.getByText("Published", { exact: true })).toBeVisible();
        await expect(leaderPage.getByText("Confirm by November 14, 2028")).toBeVisible();

        // API verifies retained Alice & Bob were reset to Pending while Carol stays Declined out of the active roster.
        const republished = await (await leader.context.request.get(schedulePath)).json();
        expect(republished.confirmationDeadline).toBe("2028-11-14");
        const repKeyboard = republished.positions.find((p: { positionId: string }) => p.positionId === keyboard.id);
        const repVocals = republished.positions.find((p: { positionId: string }) => p.positionId === vocals.id);
        expect(repKeyboard.assignments).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ id: aliceAssignmentId, status: "pending", respondedAt: null }),
                expect.objectContaining({ id: bobAssignmentId, status: "pending", respondedAt: null }),
            ]),
        );
        expect(repVocals).toMatchObject({
            vacancies: 1,
            assignments: [expect.objectContaining({ id: carolAssignmentId, status: "declined" })],
        });

        // Keep the current publication open while the API cancels, reopens and republishes it.
        await alicePage.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await expect(alicePage.getByRole("button", { name: /^Confirm / })).toBeVisible();
        const servicePath = `${base}/services/${service.id}`;
        const aliceResponsePath = `${schedulePath}/assignments/${aliceAssignmentId}/respond`;
        expect((await api.post(`${servicePath}/cancel`)).status()).toBe(200);
        const cancelled = await alice.context.request.get(schedulePath);
        expect(await cancelled.json()).toMatchObject({ service: { status: "cancelled" } });
        const suspended = await alice.context.request.post(aliceResponsePath, {
            data: { response: "confirm", publishedAt: republished.publishedAt },
        });
        expect(suspended.status()).toBe(409);
        expect((await suspended.json()).error.code).toBe("SCHEDULE_SERVICE_CANCELLED");
        expect((await api.post(`${servicePath}/reopen`)).status()).toBe(200);
        expect(await (await leader.context.request.get(schedulePath)).json()).toMatchObject({ status: "draft" });
        const publishedAgain = await leader.context.request.post(`${schedulePath}/publish`);
        expect(publishedAgain.status()).toBe(200);
        const latest = await publishedAgain.json();

        const oldResponse = await alice.context.request.post(aliceResponsePath, {
            data: { response: "confirm", publishedAt: republished.publishedAt },
        });
        expect(oldResponse.status()).toBe(409);
        expect((await oldResponse.json()).error.code).toBe("SCHEDULE_PUBLICATION_CHANGED");
        const malformed = await alice.context.request.post(aliceResponsePath, { data: { response: "confirm", publishedAt: "invalid" } });
        expect(malformed.status()).toBe(400);

        await alicePage.getByRole("button", { name: /^Confirm / }).click();
        await expect(alicePage.getByText("This Schedule has a new publication. Refresh it before responding.")).toBeVisible();

        // A fresh browser view submits the new publication while the prior decline remains closed.
        await alicePage.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await alicePage.getByRole("button", { name: /^Confirm / }).click();
        await expect(alicePage.getByText("Assignment confirmed.")).toBeVisible();
        const freshResponse = await bob.context.request.post(`${schedulePath}/assignments/${bobAssignmentId}/respond`, {
            data: { response: "confirm", publishedAt: latest.publishedAt },
        });
        expect(freshResponse.status()).toBe(200);
        expect((await freshResponse.json()).positions).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    positionId: keyboard.id,
                    assignments: expect.arrayContaining([expect.objectContaining({ id: bobAssignmentId, status: "confirmed" })]),
                }),
            ]),
        );
        const oldDecline = await carol.context.request.post(`${schedulePath}/assignments/${carolAssignmentId}/respond`, {
            data: { response: "confirm", publishedAt: latest.publishedAt },
        });
        expect(oldDecline.status()).toBe(409);
        expect((await oldDecline.json()).error.code).toBe("SCHEDULE_ASSIGNMENT_DECLINED");
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([
            administrator.context.close(),
            leader.context.close(),
            alice.context.close(),
            bob.context.close(),
            carol.context.close(),
        ]);
    }
});

test("rescheduling a published overnight Service keeps its Assignments and asks for fresh responses", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const person = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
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
                name: "Overnight Worship",
                localDate: "2028-12-20",
                startTime: "22:00",
                endTime: "01:00",
                endsNextDay: true,
                ministries: [{ ministryId: ministry.id, positions: [{ positionId: position.id }] }],
            },
        });
        expect(created.status()).toBe(201);
        const service = await created.json();
        const servicePath = `${base}/services/${service.id}`;
        const schedulePath = `${base}/schedules/${service.id}/${ministry.id}`;
        const draft = await api.post(`${schedulePath}/assignments`, { data: { personId, positionId: position.id } });
        expect(draft.status()).toBe(201);
        const assignmentId = (await draft.json()).positions[0].assignments[0].id;
        const publication = await api.post(`${schedulePath}/publish`);
        expect(publication.status()).toBe(200);
        const publishedAt = (await publication.json()).publishedAt;
        const responsePath = `${schedulePath}/assignments/${assignmentId}/respond`;
        const personApi = person.context.request;
        expect((await personApi.post(responsePath, { data: { response: "confirm", publishedAt } })).status()).toBe(200);
        expect((await api.patch(base, { data: { confirmationDeadlineDays: 4 } })).status()).toBe(200);

        const rescheduled = await api.patch(servicePath, {
            data: { localDate: "2028-12-23", endTime: "02:00" },
            headers: { "If-Match": created.headers().etag },
        });
        expect(rescheduled.status()).toBe(200);
        expect(await rescheduled.json()).toMatchObject({ localDate: "2028-12-23", endTime: "02:00", endsNextDay: true });
        const current = await (await personApi.get(schedulePath)).json();
        expect(current).toMatchObject({
            status: "published",
            confirmationDeadline: "2028-12-19",
            positions: [{ assignments: [{ id: assignmentId, status: "pending" }] }],
        });
        const stale = await personApi.post(responsePath, { data: { response: "confirm", publishedAt } });
        expect(stale.status()).toBe(409);
        expect((await stale.json()).error.code).toBe("SCHEDULE_PUBLICATION_CHANGED");

        const personPage = await person.context.newPage();
        await personPage.goto(`/${church.slug}`);
        const assignment = personPage.getByRole("listitem").filter({ has: personPage.getByRole("link", { name: "Overnight Worship" }) });
        await expect(assignment.getByText("Confirm by December 19, 2028")).toBeVisible();
        await expect(assignment).toContainText("December 23");
        await assignment.getByRole("button", { name: "Confirm", exact: true }).click();
        await expect(assignment.getByText("Confirmed", { exact: true })).toBeVisible();
        expect(await (await personApi.get(schedulePath)).json()).toMatchObject({
            positions: [{ assignments: [{ id: assignmentId, status: "confirmed" }] }],
        });

        const adminPage = await administrator.context.newPage();
        await adminPage.goto(`/${church.slug}/services?month=2028-12`);
        const row = adminPage.getByRole("listitem").filter({ has: adminPage.getByRole("heading", { name: "Overnight Worship" }) });
        await row.getByRole("button", { name: "Edit Overnight Worship" }).click();
        const dialog = adminPage.getByRole("dialog", { name: "Edit Overnight Worship" });
        await dialog.getByLabel("End time").fill("03:00");
        await dialog.getByRole("button", { name: "Save changes" }).click();
        await expect(dialog).toBeHidden();
        const changedAgain = await (await personApi.get(schedulePath)).json();
        expect(changedAgain).toMatchObject({
            service: { endTime: "03:00" },
            positions: [{ assignments: [{ id: assignmentId, status: "pending" }] }],
        });
        const replied = await personApi.post(responsePath, { data: { response: "confirm", publishedAt: changedAgain.publishedAt } });
        expect(replied.status()).toBe(200);
        expect(await replied.json()).toMatchObject({ positions: [{ assignments: [{ id: assignmentId, status: "confirmed" }] }] });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), person.context.close()]);
    }
});

test("manual staffing orders candidates qualified for the target Position first in the UI and API without blocking others", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const page = await administrator.context.newPage();
    try {
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const keyboard = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Keyboard", defaultCoverage: 2 } })
        ).json();
        const vocals = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Vocals", defaultCoverage: 1 } })
        ).json();

        const register = async (name: string, slug: string) => {
            const res = await api.post(`${base}/persons`, { data: { name, email: `${slug}@example.com` } });
            expect(res.status()).toBe(201);
            return (await res.json()) as { id: string };
        };
        const alice = await register("ZAlice Any", "zalice");
        const bob = await register("ZBob Keyboard", "zbob");
        const carol = await register("ACarol Vocals", "acarol");
        const eve = await register("AEve Outside", "aeve");
        const frank = await register("AFrank Unavailable", "afrank");

        for (const member of [alice, bob, carol, frank]) {
            expect((await api.post(`${base}/ministries/${music.id}/people`, { data: { personId: member.id } })).status()).toBe(201);
        }
        expect(
            (
                await api.patch(`${base}/ministries/${music.id}/people/${bob.id}`, {
                    data: { allPositions: false, positionIds: [keyboard.id] },
                })
            ).status(),
        ).toBe(200);
        expect(
            (
                await api.patch(`${base}/ministries/${music.id}/people/${carol.id}`, {
                    data: { allPositions: false, positionIds: [vocals.id] },
                })
            ).status(),
        ).toBe(200);
        expect(
            (
                await api.patch(`${base}/ministries/${music.id}/people/${frank.id}`, {
                    data: { allPositions: false, positionIds: [keyboard.id] },
                })
            ).status(),
        ).toBe(200);
        expect(
            (
                await api.post(`${base}/persons/${frank.id}/unavailabilities`, {
                    data: { kind: "dates", startDate: "2028-11-18" },
                })
            ).status(),
        ).toBe(201);

        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Sabbath Worship",
                    localDate: "2028-11-18",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] }],
                },
            })
        ).json();

        // API candidate ordering with positionId
        const candidatesPath = `${base}/schedules/${service.id}/${music.id}/candidates`;
        const forKeyboard = await (await api.get(`${candidatesPath}?positionId=${keyboard.id}`)).json();
        const names = (forKeyboard.data as { name: string }[]).map(({ name }) => name);
        expect(names.slice(0, 2)).toEqual(["ZAlice Any", "ZBob Keyboard"]);
        expect(names[2]).toBe("ACarol Vocals");
        expect(names.indexOf("ACarol Vocals")).toBeLessThan(names.indexOf("AEve Outside"));
        expect(names.at(-1)).toBe("AFrank Unavailable");

        // Schedule page add-person dialog passes target positionId and allows assigning anyone
        await page.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        const keyboardSection = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Keyboard", exact: true }) });
        await keyboardSection.getByRole("button", { name: "Add person" }).click();
        const dialog = page.getByRole("dialog", { name: "Add person to Keyboard" });
        await expect(dialog.getByRole("listitem").first()).toContainText("ZAlice Any");
        await expect(dialog.getByRole("listitem").nth(1)).toContainText("ZBob Keyboard");
        await expect(dialog.getByRole("listitem").nth(2)).toContainText("ACarol Vocals");
        // Assigning Carol (Vocals-only) to Keyboard still succeeds
        await dialog.getByRole("button", { name: "Add ACarol Vocals" }).click();
        await expect(dialog).toBeHidden();
        await expect(keyboardSection).toContainText("ACarol Vocals");
        // Assigning Eve (non-Ministry) to Keyboard via API also succeeds
        expect(
            (
                await api.post(`${base}/schedules/${service.id}/${music.id}/assignments`, {
                    data: { personId: eve.id, positionId: keyboard.id },
                })
            ).status(),
        ).toBe(201);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("single Draft Schedule auto-fill previews, cycles alternatives, applies, publishes, checks accessibility, and enforces API contract", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const otherLeader = await newUserContext(browser, baseURL!);
    const anonApi = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const page = await administrator.context.newPage();

    // Create an API key for the Church administrator to verify API-key access
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill("Schedule auto-fill sync");
    await page.getByRole("button", { name: "Create key" }).click();
    const apiKey = await page.getByLabel("Key", { exact: true }).inputValue();
    const keyApi = await playwright.request.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
        extraHTTPHeaders: { "x-api-key": apiKey },
    });

    try {
        await linkToChurch(api, church, member);
        const otherLeaderId = await linkToChurch(api, church, otherLeader);

        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        await api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: otherLeaderId } });

        const keyboard = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Keyboard", defaultCoverage: 1 } })
        ).json();
        const vocals = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Vocals", defaultCoverage: 1 } })
        ).json();

        const registerInMusic = async (name: string, slug: string) => {
            const person = await (await api.post(`${base}/persons`, { data: { name, email: `${slug}@example.com` } })).json();
            expect((await api.post(`${base}/ministries/${music.id}/people`, { data: { personId: person.id } })).status()).toBe(201);
            return person as { id: string; name: string };
        };

        const alice = await registerInMusic("Alice Keys", "alice-af");
        const bob = await registerInMusic("Bob Voices", "bob-af");
        const carol = await registerInMusic("Carol Voices", "carol-af");
        const dave = await registerInMusic("Dave Voices", "dave-af");

        expect(
            (
                await api.patch(`${base}/ministries/${music.id}/people/${alice.id}`, {
                    data: { allPositions: false, positionIds: [keyboard.id] },
                })
            ).status(),
        ).toBe(200);
        for (const singer of [bob, carol, dave]) {
            expect(
                (
                    await api.patch(`${base}/ministries/${music.id}/people/${singer.id}`, {
                        data: { allPositions: false, positionIds: [vocals.id] },
                    })
                ).status(),
            ).toBe(200);
        }

        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Sabbath Auto-fill",
                    localDate: "2028-12-09",
                    startTime: "10:30",
                    endTime: "12:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] }],
                },
            })
        ).json();

        const previewUrl = `${base}/schedules/${service.id}/${music.id}/auto-fill-preview`;
        const applyUrl = `${base}/schedules/${service.id}/${music.id}/auto-fill`;

        // API contract status codes: 401, 403, 400, 404
        expect((await anonApi.get(previewUrl)).status()).toBe(401);
        expect((await anonApi.post(applyUrl, { data: { variant: 0, fingerprint: "0".repeat(64) } })).status()).toBe(401);
        expect((await member.context.request.get(previewUrl)).status()).toBe(403);
        expect((await otherLeader.context.request.get(previewUrl)).status()).toBe(403);
        expect((await request.get(previewUrl)).status()).toBe(403); // Instance administrator without Church role
        expect((await keyApi.get(`${previewUrl}?variant=-1`)).status()).toBe(400);
        expect((await keyApi.post(applyUrl, { data: { variant: 0, fingerprint: "bad" } })).status()).toBe(400);
        expect((await keyApi.get(`${base}/schedules/${service.id}/${sound.id}/auto-fill-preview`)).status()).toBe(404);

        // API 200 preview & 409 SCHEDULE_PREVIEW_STALE via API key
        const previewRes = await keyApi.get(previewUrl);
        expect(previewRes.status()).toBe(200);
        const initialPreview = await previewRes.json();
        expect(initialPreview).toMatchObject({ scope: "single", proposedCount: 2, unfilledCount: 0, skippedCount: 0 });

        // Edit Draft coverage concurrently -> 409 SCHEDULE_PREVIEW_STALE with refreshed details.preview
        const scheduleUrl = `${base}/schedules/${service.id}/${music.id}`;
        const initialSchedule = await keyApi.get(scheduleUrl);
        expect(
            (
                await keyApi.patch(scheduleUrl, {
                    data: { positionId: vocals.id, targetOverride: 2 },
                    headers: { "If-Match": initialSchedule.headers().etag! },
                })
            ).status(),
        ).toBe(200);
        const staleRes = await keyApi.post(applyUrl, {
            data: { variant: initialPreview.variant, fingerprint: initialPreview.fingerprint },
        });
        expect(staleRes.status()).toBe(409);
        const staleBody = await staleRes.json();
        expect(staleBody.error.code).toBe("SCHEDULE_PREVIEW_STALE");
        expect(staleBody.error.details.preview).toMatchObject({ proposedCount: 3 });

        // Reset override back to 1 before UI flow
        const afterOverride = await keyApi.get(scheduleUrl);
        expect(
            (
                await keyApi.patch(scheduleUrl, {
                    data: { positionId: vocals.id, targetOverride: null },
                    headers: { "If-Match": afterOverride.headers().etag! },
                })
            ).status(),
        ).toBe(200);

        // UI flow: open Schedule, preview, check light/dark accessibility, cycle alternative, apply, publish
        await page.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await page.getByRole("button", { name: "Auto-fill" }).click();
        const dialog = page.getByRole("dialog", { name: "Auto-fill Music" });
        await expect(dialog.getByText("Suggested additions (2)")).toBeVisible();
        await expect(dialog.getByText("Alice Keys")).toBeVisible();
        await expect(dialog.getByText("Awaiting consent").first()).toBeVisible();

        await expectAccessible(page, { label: "single auto-fill dialog", colorSchemes: ["light", "dark"] });

        // Generate another suggestion, trigger a concurrent Draft change to verify UI stale-preview alert, then apply refreshed preview
        await dialog.getByRole("button", { name: "Generate another suggestion" }).click();
        await expect(dialog.getByText("Suggested additions (2)")).toBeVisible();

        const beforeStaleUi = await keyApi.get(scheduleUrl);
        expect(
            (
                await keyApi.patch(scheduleUrl, {
                    data: { positionId: vocals.id, targetOverride: 2 },
                    headers: { "If-Match": beforeStaleUi.headers().etag! },
                })
            ).status(),
        ).toBe(200);
        await dialog.getByRole("button", { name: "Apply to drafts" }).click();
        await expect(
            dialog.getByRole("alert").filter({ hasText: "The schedule state changed since you opened this preview." }),
        ).toBeVisible();
        await expect(dialog.getByText("Suggested additions (3)")).toBeVisible();

        await dialog.getByRole("button", { name: "Apply to drafts" }).click();
        await expect(dialog).toBeHidden();

        // Draft now holds the applied Assignments; edit an applied Assignment before publishing
        const keyboardSection = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Keyboard", exact: true }) });
        await expect(keyboardSection).toContainText("Alice Keys");
        await expect(keyboardSection).toContainText("Vacancies: 0");

        const vocalsSection = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Vocals", exact: true }) });
        await expect(vocalsSection).toContainText("Vacancies: 0");
        await vocalsSection.getByRole("button", { name: "Remove" }).first().click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
        await expect(vocalsSection).toContainText("Vacancies: 1");

        await page.getByRole("button", { name: "Publish Schedule" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Publish Schedule" }).click();
        await expect(page.getByText("Published", { exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "Auto-fill" })).toHaveCount(0);

        // API apply on a second Service via API key succeeds (200)
        const service2 = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Evening Worship",
                    localDate: "2028-12-16",
                    startTime: "18:00",
                    endTime: "19:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }] }],
                },
            })
        ).json();
        const preview2 = await (await keyApi.get(`${base}/schedules/${service2.id}/${music.id}/auto-fill-preview`)).json();
        const applied2 = await keyApi.post(`${base}/schedules/${service2.id}/${music.id}/auto-fill`, {
            data: { variant: preview2.variant, fingerprint: preview2.fingerprint },
        });
        expect(applied2.status()).toBe(200);
        expect(await applied2.json()).toMatchObject({ addedCount: 1, unfilledCount: 0 });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([
            administrator.context.close(),
            member.context.close(),
            otherLeader.context.close(),
            anonApi.dispose(),
            keyApi.dispose(),
        ]);
    }
});

test("monthly auto-fill supports All Ministries and single Ministry, omits selector for single-Ministry leader, applies, publishes, and enforces API contract", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const soundLeader = await newUserContext(browser, baseURL!);
    const anonApi = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const page = await administrator.context.newPage();

    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill("Monthly auto-fill sync");
    await page.getByRole("button", { name: "Create key" }).click();
    const apiKey = await page.getByLabel("Key", { exact: true }).inputValue();
    const keyApi = await playwright.request.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
        extraHTTPHeaders: { "x-api-key": apiKey },
    });

    try {
        await linkToChurch(api, church, member);
        const soundLeaderId = await linkToChurch(api, church, soundLeader);

        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        await api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: soundLeaderId } });

        const register = async (name: string, slug: string) => {
            const person = await (await api.post(`${base}/persons`, { data: { name, email: `${slug}@example.com` } })).json();
            return person as { id: string; name: string };
        };
        const alice = await register("Alice Tech", "alice-maf");
        const bob = await register("Bob Singer", "bob-maf");
        const carol = await register("Carol Singer", "carol-maf");
        await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId: alice.id } });
        await api.post(`${base}/ministries/${music.id}/people`, { data: { personId: alice.id } });
        await api.post(`${base}/ministries/${music.id}/people`, { data: { personId: bob.id } });
        await api.post(`${base}/ministries/${music.id}/people`, { data: { personId: carol.id } });

        for (const [name, localDate] of [
            ["First Sabbath", "2029-01-06"],
            ["Second Sabbath", "2029-01-13"],
        ] as const) {
            expect(
                (
                    await api.post(`${base}/services`, {
                        data: {
                            name,
                            localDate,
                            startTime: "10:00",
                            endTime: "11:30",
                            endsNextDay: false,
                            ministries: [
                                { ministryId: sound.id, positions: [{ positionId: `implicit:${sound.id}` }] },
                                { ministryId: music.id, positions: [{ positionId: `implicit:${music.id}` }] },
                            ],
                        },
                    })
                ).status(),
            ).toBe(201);
        }

        const previewUrl = `${base}/schedules/auto-fill-preview`;
        const applyUrl = `${base}/schedules/auto-fill`;

        // API status codes: 401, 403, 400, 404
        expect((await anonApi.get(`${previewUrl}?month=2029-01`)).status()).toBe(401);
        expect((await anonApi.post(applyUrl, { data: { month: "2029-01", variant: 0, fingerprint: "0".repeat(64) } })).status()).toBe(401);
        expect((await member.context.request.get(`${previewUrl}?month=2029-01`)).status()).toBe(403);
        expect((await request.get(`${previewUrl}?month=2029-01`)).status()).toBe(403);
        expect((await soundLeader.context.request.get(`${previewUrl}?month=2029-01&ministryId=${music.id}`)).status()).toBe(403);
        expect((await keyApi.get(`${previewUrl}?month=bad`)).status()).toBe(400);
        expect((await keyApi.get(`${previewUrl}?month=2029-01&variant=-1`)).status()).toBe(400);
        expect((await keyApi.post(applyUrl, { data: { month: "2029-01", variant: 0, fingerprint: "bad" } })).status()).toBe(400);
        expect((await keyApi.get(`${previewUrl}?month=2029-01&ministryId=00000000-0000-4000-8000-000000000000`)).status()).toBe(404);

        // API 200 preview + 409 SCHEDULE_PREVIEW_STALE via API key
        const previewRes = await keyApi.get(`${previewUrl}?month=2029-01`);
        expect(previewRes.status()).toBe(200);
        const monthlyPreview = await previewRes.json();
        expect(monthlyPreview).toMatchObject({ scope: "month", month: "2029-01", proposedCount: 4, unfilledCount: 0 });

        const unavail = await (
            await api.post(`${base}/persons/${alice.id}/unavailabilities`, {
                data: { kind: "dates", startDate: "2029-01-06" },
            })
        ).json();
        const staleRes = await keyApi.post(applyUrl, {
            data: { month: "2029-01", variant: monthlyPreview.variant, fingerprint: monthlyPreview.fingerprint },
        });
        expect(staleRes.status()).toBe(409);
        expect(await staleRes.json()).toMatchObject({
            error: { code: "SCHEDULE_PREVIEW_STALE", details: { preview: { scope: "month", proposedCount: 3, unfilledCount: 1 } } },
        });
        expect((await api.delete(`${base}/persons/${alice.id}/unavailabilities/${unavail.id}`)).status()).toBe(204);

        // Single-Ministry leader sees no Ministry selector and loads Sound immediately
        const leaderPage = await soundLeader.context.newPage();
        await leaderPage.goto(`/${church.slug}/schedules?month=2029-01`);
        await leaderPage.getByRole("button", { name: "Auto-fill" }).click();
        const leaderDialog = leaderPage.getByRole("dialog", { name: /Auto-fill January 2029/ });
        await expect(leaderDialog.getByText("Suggested additions (2)")).toBeVisible();
        await expect(leaderDialog.getByRole("combobox")).toHaveCount(0);
        await leaderDialog.getByRole("button", { name: "Cancel" }).click();
        await expect(leaderDialog).toBeHidden();

        // Multi-Ministry admin: unfiltered opens on All ministries, switches to Music and back, checks accessibility
        await page.goto(`/${church.slug}/schedules?month=2029-01`);
        await page.getByRole("button", { name: "Auto-fill" }).click();
        const dialog = page.getByRole("dialog", { name: /Auto-fill January 2029/ });
        await expect(dialog.getByText("Suggested additions (4)")).toBeVisible();
        await expect(dialog.getByRole("combobox", { name: "Ministry" })).toContainText("All ministries");
        expect((await dialog.boundingBox())!.width).toBeGreaterThan(450);

        await expectAccessible(page, { label: "monthly auto-fill dialog", colorSchemes: ["light", "dark"] });

        await dialog.getByRole("combobox", { name: "Ministry" }).click();
        await page.getByRole("option", { name: "Music", exact: true }).click();
        await expect(dialog.getByText("Suggested additions (2)")).toBeVisible();

        await dialog.getByRole("button", { name: "Cancel" }).click();
        await expect(dialog).toBeHidden();

        // Filtered page pre-selects the filtered Ministry; switching to All ministries, cycling alternative, and applying
        await page.getByLabel("Ministry", { exact: true }).selectOption(music.id);
        await page.getByRole("button", { name: "Filter" }).click();
        await page.waitForURL(new RegExp(`ministryId=${music.id}`));
        await page.getByRole("button", { name: "Auto-fill" }).click();
        const filteredDialog = page.getByRole("dialog", { name: /Auto-fill January 2029/ });
        await expect(filteredDialog.getByRole("combobox", { name: "Ministry" })).toContainText("Music");
        await expect(filteredDialog.getByText("Suggested additions (2)")).toBeVisible();

        await filteredDialog.getByRole("combobox", { name: "Ministry" }).click();
        await page.getByRole("option", { name: "All ministries", exact: true }).click();
        await expect(filteredDialog.getByText("Suggested additions (4)")).toBeVisible();

        await filteredDialog.getByRole("button", { name: "Generate another suggestion" }).click();
        await expect(filteredDialog.getByText("Suggested additions (4)")).toBeVisible();
        await filteredDialog.getByRole("button", { name: "Apply to drafts" }).click();
        await expect(filteredDialog).toBeHidden();

        // Publish the resulting Music Drafts via Publish month
        await page.getByRole("button", { name: "Publish month" }).click();
        const publishDialog = page.getByRole("dialog", { name: /Publish January 2029/ });
        await expect(publishDialog.getByText("Ready to publish (2)")).toBeVisible();
        expect((await publishDialog.boundingBox())!.width).toBeGreaterThan(450);
        await publishDialog.getByRole("button", { name: "Publish 2 Schedules" }).click();
        await expect(publishDialog).toBeHidden();
        await expect(page.getByText("Published", { exact: true }).first()).toBeVisible();

        // API key monthly apply succeeds (200) on a separate month
        expect(
            (
                await api.post(`${base}/services`, {
                    data: {
                        name: "February Sabbath",
                        localDate: "2029-02-03",
                        startTime: "10:00",
                        endTime: "11:30",
                        endsNextDay: false,
                        ministries: [{ ministryId: sound.id, positions: [{ positionId: `implicit:${sound.id}` }] }],
                    },
                })
            ).status(),
        ).toBe(201);
        const febPreview = await (await keyApi.get(`${previewUrl}?month=2029-02&ministryId=${sound.id}`)).json();
        const febApplied = await keyApi.post(applyUrl, {
            data: { month: "2029-02", ministryId: sound.id, variant: febPreview.variant, fingerprint: febPreview.fingerprint },
        });
        expect(febApplied.status()).toBe(200);
        expect(await febApplied.json()).toMatchObject({ addedCount: 1, unfilledCount: 0 });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([
            administrator.context.close(),
            member.context.close(),
            soundLeader.context.close(),
            anonApi.dispose(),
            keyApi.dispose(),
        ]);
    }
});

test("staffing a Schedule by keyboard and screen reader keeps focus, names every control, trims serialized data and fits a phone", async ({
    browser,
    request,
    baseURL,
}) => {
    const suffix = Date.now();
    const longName = "W".repeat(80);
    const plantedReason = `PLANTED_CONFLICT_REASON_${suffix}`;
    const plantedEmail = `planted-hidden-${suffix}@example.test`;
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const base = `/api/v1/churches/${church.id}`;
    const api = administrator.context.request;
    const page = await administrator.context.newPage();

    try {
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const welcome = await (await api.post(`${base}/ministries`, { data: { name: "Welcome" } })).json();
        const keyboard = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Keyboard", defaultCoverage: 2 } })
        ).json();
        const vocals = await (
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Vocals", defaultCoverage: 2 } })
        ).json();

        const people = await Promise.all(
            Array.from({ length: 10 }, (_, index) =>
                api
                    .post(`${base}/persons`, {
                        data: {
                            name: index === 0 ? longName : `Staff Person ${index + 1}`,
                            email: index === 0 ? plantedEmail : `staff-${index}-${suffix}@example.test`,
                        },
                    })
                    .then((response) => response.json()),
            ),
        );
        await Promise.all(
            people.map((person, index) =>
                api.post(`${base}/ministries/${music.id}/people`, {
                    data: { personId: person.id, positionIds: [index < 5 ? keyboard.id : vocals.id] },
                }),
            ),
        );

        // Plant an Unavailability on person 0 so a Conflict with a reason appears on the Schedule
        expect(
            (
                await api.post(`${base}/persons/${people[0].id}/unavailabilities`, {
                    data: { kind: "dates", startDate: "2029-03-03", endDate: "2029-03-03", reason: plantedReason },
                })
            ).status(),
        ).toBe(201);

        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: longName,
                    localDate: "2029-03-03",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [
                        { ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] },
                        { ministryId: welcome.id, positions: [{ positionId: `implicit:${welcome.id}` }] },
                    ],
                },
            })
        ).json();

        const schedulePath = `${base}/schedules/${service.id}/${music.id}`;
        await api.post(`${schedulePath}/assignments`, { data: { personId: people[0].id, positionId: keyboard.id } });
        for (let index = 1; index < 10; index++) {
            await api.post(`${schedulePath}/assignments`, {
                data: { personId: people[index].id, positionId: index < 5 ? keyboard.id : vocals.id },
            });
        }

        // Check raw HTML for SC-15 & SC-20: the planted Unavailability reason and person contact appear only where rendered,
        // never serialized as JSON object props (`"reason":...` / `"email":...`) for a client component.
        const htmlResponse = await api.get(`/${church.slug}/schedules/${service.id}/${music.id}`);
        expect(htmlResponse.status()).toBe(200);
        const html = await htmlResponse.text();
        expect(html).toContain(plantedReason);
        expect(html).not.toMatch(new RegExp(String.raw`\\?"reason\\?":\\?"${plantedReason}\\?"`));
        expect(html).toContain(plantedEmail);
        expect(html).not.toMatch(new RegExp(String.raw`\\?"email\\?":\\?"${plantedEmail}\\?"`));

        await page.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await expect(page.getByRole("heading", { level: 1, name: "Music" })).toBeVisible();

        // SC-10: with 10 people, each Remove, Move and Add person has a distinct accessible name starting with its visible text
        const readButtonNames = async (prefix: string) => {
            const buttons = page.getByRole("button", { name: new RegExp(`^${prefix} `) });
            const count = await buttons.count();
            const names = await Promise.all(
                Array.from({ length: count }, (_, i) =>
                    buttons
                        .nth(i)
                        .evaluate((el: HTMLElement) => (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim()),
                ),
            );
            return names;
        };
        const removeNames = await readButtonNames("Remove");
        expect(removeNames).toHaveLength(10);
        expect(new Set(removeNames).size).toBe(10);
        const moveNames = await readButtonNames("Move");
        expect(moveNames).toHaveLength(10);
        expect(new Set(moveNames).size).toBe(10);
        const addNames = await readButtonNames("Add person");
        expect(addNames).toHaveLength(2);
        expect(new Set(addNames).size).toBe(2);

        // SC-11: focus stays on Save target after saving
        const keyboardRegion = page.getByRole("region", { name: "Keyboard" });
        await keyboardRegion.getByLabel("Target override Keyboard").fill("3");
        const saveTarget = keyboardRegion.getByRole("button", { name: "Save target Keyboard" });
        await saveTarget.click();
        await expect(page.getByText("Coverage target saved.")).toBeVisible();
        await expect(keyboardRegion.getByText("Coverage target: 3")).toBeVisible();
        await expect(saveTarget).toBeFocused();

        // SC-11: focus stays on Move after moving a person to another Position
        const movePerson2 = page.getByRole("button", { name: "Move Staff Person 2", exact: true });
        await movePerson2.click();
        await expect(page.getByText("Assignment moved.")).toBeVisible();
        await expect(
            page.getByRole("region", { name: "Vocals" }).getByRole("button", { name: "Move Staff Person 2", exact: true }),
        ).toBeFocused();

        // SC-10 & SC-11: Remove asks naming the person and Position, and focuses the Position's heading afterwards
        await page.getByRole("region", { name: "Vocals" }).getByRole("button", { name: "Remove Staff Person 2" }).click();
        const confirm = page.getByRole("alertdialog");
        await expect(confirm).toContainText("Staff Person 2");
        await expect(confirm).toContainText("Vocals");
        await confirm.getByRole("button", { name: "Remove" }).click();
        await expect(page.getByText("Assignment removed.")).toBeVisible();
        await expect(page.getByRole("heading", { level: 2, name: "Vocals" })).toBeFocused();

        // SC-26: publish and cancel the Service so the static cancelled notice shows, and verify no initial notice is role="alert"
        expect((await api.post(`${schedulePath}/publish`)).status()).toBe(200);
        expect((await api.post(`${base}/services/${service.id}/cancel`)).status()).toBe(200);
        await page.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        await expect(page.getByText("This Service was cancelled. Responses are closed.")).toBeVisible();
        await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);

        await page.goto(`/${church.slug}/schedules/${service.id}`);
        await expect(page.getByText("This Service was cancelled. Responses are closed.")).toBeVisible();
        await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);

        // SC-24 & SC-25 on a 390 px phone: 80-letter name wraps without horizontal overflow, and both selects are >= 16 px
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`/${church.slug}/schedules?month=2029-03`);
        await expect(page.getByText(longName).first()).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        expect(overflow).toBe(false);

        const filterFontSize = await page
            .getByLabel("Ministry", { exact: true })
            .evaluate((el: HTMLElement) => parseFloat(getComputedStyle(el).fontSize));
        expect(filterFontSize).toBeGreaterThanOrEqual(16);

        await page.getByRole("button", { name: "Publish month" }).click();
        const publishDialog = page.getByRole("dialog");
        const dialogSelectFontSize = await publishDialog
            .getByRole("combobox", { name: "Ministry" })
            .evaluate((el: HTMLElement) => parseFloat(getComputedStyle(el).fontSize));
        expect(dialogSelectFontSize).toBeGreaterThanOrEqual(16);

        // SC-10 on Services: each Edit button has a distinct accessible name starting with "Edit"
        await page.goto(`/${church.slug}/services?month=2029-03`);
        await expect(page.getByRole("button", { name: `Edit ${longName}` })).toBeVisible();
        await expectAccessible(page, { label: "Services on phone with long name" });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

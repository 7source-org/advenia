import { type APIRequestContext, expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { emailHeaders, waitForEmail } from "../setup/mailpit";
import { backdateNotification, stopRemindersToken } from "../setup/reminders";
import { newUserContext, signedInContext } from "../setup/users";

/** Local date and HH:MM in Nairobi (UTC+3, the test Churches' time zone) of an instant. */
function nairobi(instant: Date) {
    const local = new Date(instant.getTime() + 3 * 3_600_000).toISOString();
    return { localDate: local.slice(0, 10), time: local.slice(11, 16) };
}

/**
 * A Person without a login on a published Music Schedule whose Service starts a day minus five minutes from now, so its
 * 1-day reminder is already due; their Assignment Notification is backdated, and the reminder goes out with the next
 * every-minute dispatch.
 */
async function personDueForReminder(api: APIRequestContext, church: { id: string; name: string }, note: string) {
    const base = `/api/v1/churches/${church.id}`;
    expect((await api.patch(base, { data: { requireConsent: false, reminderDays: [1] } })).ok()).toBe(true);
    const music = await (await api.post(`${base}/ministries`, { data: { name: `Music ${unique()}` } })).json();
    expect((await api.patch(`${base}/ministries/${music.id}`, { data: { note } })).ok()).toBe(true);
    const email = `remind-${unique()}@example.com`;
    const person = await (await api.post(`${base}/persons`, { data: { name: "Grace Wanjiru", email } })).json();
    const start = new Date(Date.now() + 24 * 3_600_000 - 5 * 60_000);
    const assignment = await publishMusic(api, church, music, person.id, email, start);
    await backdateNotification(assignment.id);
    return { base, music, person, email };
}

async function publishMusic(
    api: APIRequestContext,
    church: { id: string; name: string },
    music: { id: string },
    personId: string,
    email: string,
    start: Date,
) {
    const base = `/api/v1/churches/${church.id}`;
    const from = nairobi(start);
    const to = nairobi(new Date(start.getTime() + 3_600_000));
    const positionId = `implicit:${music.id}`;
    const service = await (
        await api.post(`${base}/services`, {
            data: {
                name: `Evening ${unique()}`,
                localDate: from.localDate,
                startTime: from.time,
                endTime: to.time,
                endsNextDay: to.localDate !== from.localDate,
                ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
            },
        })
    ).json();
    const path = `${base}/schedules/${service.id}/${music.id}`;
    const schedule = await (await api.post(`${path}/assignments`, { data: { personId, positionId } })).json();
    const [assignment] = schedule.positions.flatMap(({ assignments }: { assignments: { id: string }[] }) => assignments);
    expect((await api.post(`${path}/publish`)).ok()).toBe(true);
    await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`) });
    return assignment;
}

test("a member syncs upcoming alerts and disables them on another device", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const member = await newUserContext(browser, baseURL!);
    const web = await signedInContext(browser, baseURL!, member.user);
    try {
        const base = `/api/v1/churches/${church.id}`;
        expect((await api.patch(base, { data: { requireConsent: false, reminderDays: [1] } })).ok()).toBe(true);
        const personId = await linkToChurch(api, church, member);
        const music = await (await api.post(`${base}/ministries`, { data: { name: `Music ${unique()}` } })).json();
        const assignment = await publishMusic(api, church, music, personId, member.user.email, new Date(Date.now() + 72 * 3_600_000));
        const read = async () => (await member.context.request.get("/api/v1/me/reminders")).json();
        expect(await read()).toMatchObject({
            complete: true,
            reminders: [{ kind: "reminder", days: 1, church: { id: church.id }, assignments: [{ assignmentId: assignment.id }] }],
        });
        expect(await (await api.get("/api/v1/me/reminders")).json()).toMatchObject({ complete: true, reminders: [] });
        expect((await web.request.patch("/api/v1/me/preferences", { data: { receiveReminders: false } })).ok()).toBe(true);
        expect(await read()).toMatchObject({ complete: true, reminders: [] });
    } finally {
        await web.close();
        await member.context.close();
        await administrator.context.close();
    }
});

test("a reminder reaches the Person by e-mail with the Ministry's note, a Response link and a way to stop reminders", async ({
    request,
    browser,
    baseURL,
}) => {
    test.slow();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        const { email, person } = await personDueForReminder(administrator.context.request, church, "Arrive 30 minutes early.");
        const personId = person.id;
        const reminder = await waitForEmail(email, { subject: new RegExp(`^${church.name}: you serve tomorrow$`), timeout: 120_000 });
        expect(reminder.Text).toContain("Hi Grace Wanjiru");
        expect(reminder.Text).toContain("Awaiting your confirmation");
        expect(reminder.Text).toContain("Note from Music");
        expect(reminder.Text).toContain("Arrive 30 minutes early.");
        expect(reminder.Text).toMatch(/\/respond\/\S+/);
        expect(reminder.Text).toMatch(/\/stop-reminders\/\S+/);
        const headers = await emailHeaders(reminder.ID);
        expect(headers["List-Unsubscribe"]?.[0]).toMatch(/^<http.+\/api\/v1\/stop-reminders\/\S+\/stop>$/);
        expect(headers["List-Unsubscribe-Post"]).toEqual(["List-Unsubscribe=One-Click"]);

        // The link opens a page that changes nothing until its button is pressed
        const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        try {
            const page = await visitor.newPage();
            await page.goto(reminder.Text.match(/https?:\/\/\S+\/stop-reminders\/\S+/)![0]);
            await expect(page.getByRole("heading", { level: 1, name: "Stop reminders" })).toBeVisible();
            await expect(page.getByText("Hi Grace Wanjiru.")).toBeVisible();
            const person = await (await administrator.context.request.get(`/api/v1/churches/${church.id}/persons/${personId}`)).json();
            expect(person.receiveReminders).toBe(true);
            await page.getByRole("button", { name: "Stop reminders" }).click();
            await expect(page.getByRole("heading", { level: 1, name: "Reminders are off" })).toBeFocused();
            const after = await (await administrator.context.request.get(`/api/v1/churches/${church.id}/persons/${personId}`)).json();
            expect(after.receiveReminders).toBe(false);
        } finally {
            await visitor.close();
        }
    } finally {
        await administrator.context.close();
    }
});

test("a Church administrator sets the reminder days in the settings and through the API", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/settings`);
        const card = page.locator("[data-slot=card]").filter({ has: page.getByText("Reminders", { exact: true }) });
        await expect(card.getByLabel("Reminder 1 (days before)")).toHaveValue("7");
        await expect(card.getByLabel("Reminder 2 (days before)")).toHaveValue("1");
        await card.getByLabel("Reminder 3 (days before)").fill("7");
        await card.getByRole("button", { name: "Save reminders" }).click();
        await expect(card.getByText("Each reminder day can be chosen only once")).toBeVisible();
        await card.getByLabel("Reminder 3 (days before)").fill("14");
        await card.getByRole("button", { name: "Save reminders" }).click();
        await expect(page.getByText("Reminders saved")).toBeVisible();
        expect((await (await api.get(base)).json()).reminderDays).toEqual([14, 7, 1]);
        await page.reload();
        await expect(card.getByLabel("Reminder 1 (days before)")).toHaveValue("14");

        // API: empty turns reminders off; invalid values are refused; only its administrators may change them
        expect((await (await api.patch(base, { data: { reminderDays: [] } })).json()).reminderDays).toEqual([]);
        for (const reminderDays of [[0], [31], [2, 2], [1, 2, 3, 4]])
            expect((await api.patch(base, { data: { reminderDays } })).status()).toBe(400);
        const member = await newUserContext(browser, baseURL!);
        try {
            await linkToChurch(api, church, member);
            expect((await member.context.request.patch(base, { data: { reminderDays: [3] } })).status()).toBe(403);
        } finally {
            await member.context.close();
        }
    } finally {
        await administrator.context.close();
    }
});

test("a Ministry leader writes the Ministry's note in the app and through the API, and nothing else", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/ministries`;
    const leader = await newUserContext(browser, baseURL!, {}, "Ana Leader");
    try {
        const music = await (await api.post(base, { data: { name: `Music ${unique()}` } })).json();
        const personId = await linkToChurch(api, church, leader);
        expect((await api.post(`${base}/${music.id}/leaders`, { data: { personId } })).ok()).toBe(true);

        const page = await leader.context.newPage();
        await page.goto(`/${church.slug}/ministries/${music.id}`);
        await expect(page.getByRole("heading", { name: "Note for Notifications" })).toBeVisible();
        await page.getByLabel("Note", { exact: true }).fill("Bring your own stand.");
        await page.getByRole("button", { name: "Save note" }).click();
        await expect(page.getByText("Note saved")).toBeVisible();
        expect((await (await api.get(`${base}/${music.id}`)).json()).note).toBe("Bring your own stand.");

        const own = leader.context.request;
        const patched = await own.patch(`${base}/${music.id}`, { data: { note: "Arrive early." } });
        expect(patched.status()).toBe(200);
        expect((await patched.json()).note).toBe("Arrive early.");
        expect((await own.patch(`${base}/${music.id}`, { data: { name: "Praise" } })).status()).toBe(403);
        expect((await own.patch(`${base}/${music.id}`, { data: { note: "x".repeat(301) } })).status()).toBe(400);
        expect((await (await own.patch(`${base}/${music.id}`, { data: { note: null } })).json()).note).toBeNull();
    } finally {
        await leader.context.close();
        await administrator.context.close();
    }
});

test.describe("stopping reminders", () => {
    test("the API reads and confirms a stop link with its token alone, also as a mail client's one-click", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const outside = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        try {
            const base = `/api/v1/churches/${church.id}/persons`;
            const people = [];
            for (const name of ["Ruth Mwangi", "Peter Otieno"])
                people.push(await (await api.post(base, { data: { name, email: `stop-${unique()}@example.com` } })).json());
            const [ruth, peter] = people;
            const path = `/api/v1/stop-reminders/${await stopRemindersToken(ruth.id)}`;

            const read = await outside.get(path);
            expect(read.status()).toBe(200);
            expect(await read.json()).toEqual({ language: "en", person: { name: "Ruth Mwangi" }, receiveReminders: true });
            expect((await (await api.get(`${base}/${ruth.id}`)).json()).receiveReminders).toBe(true);
            // A mail client without one-click opens the List-Unsubscribe address: it lands on the page, changing nothing
            const opened = await outside.get(`${path}/stop`, { maxRedirects: 0 });
            expect(opened.status()).toBe(303);
            expect(opened.headers().location).toMatch(new RegExp(`/stop-reminders/${path.split("/").at(-1)}$`));
            expect((await (await api.get(`${base}/${ruth.id}`)).json()).receiveReminders).toBe(true);
            const stopped = await outside.post(`${path}/stop`);
            expect(stopped.status()).toBe(200);
            expect((await stopped.json()).receiveReminders).toBe(false);
            expect((await (await api.get(`${base}/${ruth.id}`)).json()).receiveReminders).toBe(false);

            // RFC 8058: the mail client posts a form body, which is ignored
            const oneClick = await outside.post(`/api/v1/stop-reminders/${await stopRemindersToken(peter.id)}/stop`, {
                form: { "List-Unsubscribe": "One-Click" },
            });
            expect(oneClick.status()).toBe(200);
            expect((await (await api.get(`${base}/${peter.id}`)).json()).receiveReminders).toBe(false);

            const forged = await outside.get(`/api/v1/stop-reminders/${ruth.id}.forged`);
            expect(forged.status()).toBe(404);
            expect((await forged.json()).error.code).toBe("STOP_REMINDERS_LINK_NOT_FOUND");
            expect((await outside.post(`/api/v1/stop-reminders/${ruth.id}.forged/stop`)).status()).toBe(404);
            expect((await outside.get(path, { headers: { "x-api-key": "not-a-key" } })).status()).toBe(401);
            // A valid API key is refused too: the link answers for its Person, never for an integration
            const keys = await administrator.context.newPage();
            await keys.goto("/api-keys");
            await keys.getByRole("button", { name: "New API key" }).click();
            await keys.getByLabel("Name").fill(`Stop reminders ${unique()}`);
            await keys.getByRole("button", { name: "Create key" }).click();
            const key = await keys.getByLabel("Key", { exact: true }).inputValue();
            for (const refused of [
                await outside.get(path, { headers: { "x-api-key": key } }),
                await outside.post(`${path}/stop`, { headers: { "x-api-key": key } }),
            ]) {
                expect(refused.status()).toBe(403);
                expect((await refused.json()).error.code).toBe("SESSION_REQUIRED");
            }
        } finally {
            await outside.dispose();
            await administrator.context.close();
        }
    });

    test("a person turns reminders off in their preferences and through the API", async ({ browser, baseURL }) => {
        const person = await newUserContext(browser, baseURL!);
        try {
            const page = await person.context.newPage();
            await page.goto("/settings");
            const reminders = page.getByRole("checkbox", { name: "Receive reminders" });
            await expect(reminders).toBeChecked();
            await reminders.click();
            await page.getByRole("button", { name: "Save", exact: true }).click();
            await expect(page.getByText("Preferences saved")).toBeVisible();
            const api = person.context.request;
            expect((await (await api.get("/api/v1/me/preferences")).json()).receiveReminders).toBe(false);
            await page.reload();
            await expect(page.getByRole("checkbox", { name: "Receive reminders" })).not.toBeChecked();

            const patched = await api.patch("/api/v1/me/preferences", { data: { receiveReminders: true } });
            expect(patched.status()).toBe(200);
            expect((await patched.json()).receiveReminders).toBe(true);
            expect((await api.patch("/api/v1/me/preferences", { data: { receiveReminders: "no" } })).status()).toBe(400);
        } finally {
            await person.context.close();
        }
    });

    test("a Church administrator turns reminders off for a Person without a login, never for a login", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const member = await newUserContext(browser, baseURL!);
        try {
            const base = `/api/v1/churches/${church.id}/persons`;
            const ruth = await (
                await api.post(base, { data: { name: "Ruth Mwangi", email: `admin-stop-${unique()}@example.com` } })
            ).json();
            const page = await administrator.context.newPage();
            await page.goto(`/${church.slug}/people?person=${ruth.id}&tab=data`);
            await page.getByRole("dialog", { name: "Ruth Mwangi" }).getByRole("button", { name: "Edit" }).click();
            const dialog = page.getByRole("dialog", { name: "Edit Ruth Mwangi" });
            const reminders = dialog.getByRole("checkbox", { name: "Receives reminders" });
            await expect(reminders).toBeChecked();
            await reminders.click();
            await dialog.getByRole("button", { name: "Save", exact: true }).click();
            await expect(page.getByText("Ruth Mwangi was saved")).toBeVisible();
            expect((await (await api.get(`${base}/${ruth.id}`)).json()).receiveReminders).toBe(false);

            const patched = await api.patch(`${base}/${ruth.id}`, { data: { receiveReminders: true } });
            expect(patched.status()).toBe(200);
            expect((await patched.json()).receiveReminders).toBe(true);
            const memberId = await linkToChurch(api, church, member);
            const refused = await api.patch(`${base}/${memberId}`, { data: { receiveReminders: false } });
            expect(refused.status()).toBe(409);
            expect((await refused.json()).error.code).toBe("PERSON_HAS_LOGIN");
            expect((await member.context.request.patch(`${base}/${ruth.id}`, { data: { receiveReminders: false } })).status()).toBe(403);
        } finally {
            await Promise.all([member.context.close(), administrator.context.close()]);
        }
    });
});

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { emailHeaders, waitForEmail } from "../setup/mailpit";
import { newUserContext } from "../setup/users";

const execFileAsync = promisify(execFile);

/** Makes the Person look told about the Assignment long ago (the server runs on the real clock). */
const backdateNotification = (assignmentId: string) =>
    execFileAsync(process.execPath, [
        "--env-file-if-exists=.env",
        "--import",
        "tsx",
        "tests/e2e/setup/backdate-notification.ts",
        assignmentId,
    ]);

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
    const schedule = await (await api.post(`${path}/assignments`, { data: { personId: person.id, positionId } })).json();
    const [assignment] = schedule.positions.flatMap(({ assignments }: { assignments: { id: string }[] }) => assignments);
    expect((await api.post(`${path}/publish`)).ok()).toBe(true);
    await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`) });
    await backdateNotification(assignment.id);
    return { base, music, person, email };
}

test("a reminder reaches the Person by e-mail with the Ministry's note, a Response link and a way to stop reminders", async ({
    request,
    browser,
    baseURL,
}) => {
    test.slow();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        const { email } = await personDueForReminder(administrator.context.request, church, "Arrive 30 minutes early.");
        const reminder = await waitForEmail(email, { subject: new RegExp(`^${church.name}: you serve tomorrow$`), timeout: 120_000 });
        expect(reminder.Text).toContain("Hi Grace Wanjiru");
        expect(reminder.Text).toContain("Awaiting your confirmation");
        expect(reminder.Text).toContain("Note from Music");
        expect(reminder.Text).toContain("Arrive 30 minutes early.");
        expect(reminder.Text).toMatch(/\/respond\/\S+/);
        expect(reminder.Text).toMatch(/\/stop-reminders\/\S+/);
        const headers = await emailHeaders(reminder.ID);
        expect(headers["List-Unsubscribe"]?.[0]).toMatch(/^<http.+\/api\/v1\/stop-reminders\/\S+>$/);
        expect(headers["List-Unsubscribe-Post"]).toEqual(["List-Unsubscribe=One-Click"]);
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

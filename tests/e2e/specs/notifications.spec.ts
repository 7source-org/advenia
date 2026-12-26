import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { withoutConnection } from "../setup/lost-connection";
import { countEmails, waitForEmail } from "../setup/mailpit";
import { publishAssignments, waitForUnread } from "../setup/notifications";
import { newUserContext } from "../setup/users";

/** A Church without Require consent, a Ministry and one Person without a login assigned to `dates` Services. */
async function scheduledPerson(api: APIRequestContext, church: { id: string }, dates: string[]) {
    const base = `/api/v1/churches/${church.id}`;
    expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
    const music = await (await api.post(`${base}/ministries`, { data: { name: `Music ${unique()}` } })).json();
    const positionId = `implicit:${music.id}`;
    const email = `serve-${unique()}@example.com`;
    const person = await (await api.post(`${base}/persons`, { data: { name: "Grace Wanjiru", email } })).json();
    const services = [];
    for (const localDate of dates) {
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: `Sabbath ${localDate}`,
                    localDate,
                    startTime: "09:00",
                    endTime: "10:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
                },
            })
        ).json();
        const path = `${base}/schedules/${service.id}/${music.id}`;
        expect((await api.post(`${path}/assignments`, { data: { personId: person.id, positionId } })).status()).toBe(201);
        services.push(service);
    }
    return { base, music, email, person, services };
}

test("publishing a month e-mails each scheduled Person once, listing every Assignment", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    try {
        const { base, music, email } = await scheduledPerson(api, church, ["2028-11-04", "2028-11-11"]);
        const preview = await (await api.get(`${base}/schedules/publish-preview?month=2028-11&ministryId=${music.id}`)).json();
        const published = await api.post(`${base}/schedules/publish-month`, {
            data: {
                month: "2028-11",
                ministryId: music.id,
                selection: preview.ready.map(({ scheduleId, fingerprint }: { scheduleId: string; fingerprint: string }) => ({
                    scheduleId,
                    fingerprint,
                })),
            },
        });
        expect(published.ok()).toBe(true);

        const message = await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`) });
        expect(message.Text).toContain("Hi Grace Wanjiru");
        expect(message.Text).toContain("Saturday, November 4");
        expect(message.Text).toContain("Saturday, November 11");
        expect(message.Text).toContain(music.name);
        // A Person without a login gets no link into the app
        expect(message.Text).not.toContain(`/${church.slug}`);
    } finally {
        await administrator.context.close();
    }
});

test("an edit and a cancellation of published Schedules reach the Person by e-mail", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    try {
        const { base, music, email, services } = await scheduledPerson(api, church, ["2028-11-04", "2028-11-11"]);
        const paths = services.map(({ id }) => `${base}/schedules/${id}/${music.id}`);
        for (const path of paths) expect((await api.post(`${path}/publish`)).ok()).toBe(true);
        await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`), text: /November 11/ });

        // An edit goes out after the quiet window, as the net change
        const schedule = await (await api.get(paths[0]!)).json();
        const [assignment] = schedule.positions.flatMap(({ assignments }: { assignments: { id: string }[] }) => assignments);
        expect((await api.delete(`${paths[0]}/assignments/${assignment.id}`)).status()).toBe(204);
        const changed = new RegExp(`^${church.name}: your Schedule changed$`);
        const removal = await waitForEmail(email, { subject: changed, text: /Removed from the Schedule/ });
        expect(removal.Text).toContain("Saturday, November 4");

        // A cancellation goes out at once
        expect((await api.post(`${base}/services/${services[1].id}/cancel`)).ok()).toBe(true);
        const cancellation = await waitForEmail(email, { subject: changed, text: /Service cancelled/ });
        expect(cancellation.Text).toContain("Saturday, November 11");
        expect(cancellation.Text).not.toContain("November 4");
    } finally {
        await administrator.context.close();
    }
});

test("the bell gathers a person's Notifications from two Churches and marks them as read", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const first = await churchRunByNewLogin(request, browser, baseURL!);
    const second = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!, {}, "Esther Akinyi");
    const outsider = await newUserContext(browser, baseURL!);
    const unsigned = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        for (const { church, administrator } of [first, second]) {
            const personId = await linkToChurch(administrator.context.request, church, member);
            await publishAssignments(administrator.context.request, church, personId, ["2028-11-04"]);
        }
        const api = member.context.request;
        await waitForUnread(api, 2);

        // An individual publication e-mails the login too, with a link into the Church
        const message = await waitForEmail(member.user.email, { subject: new RegExp(`^${first.church.name}: your Schedule$`) });
        expect(message.Text).toContain("Hi Esther Akinyi");
        expect(message.Text).toContain("Saturday, November 4");
        expect(message.Text).toContain(`/${first.church.slug}`);

        // API: list, count, one read, all read; another person's id is not found; signed out is refused
        const list = await (await api.get("/api/v1/me/notifications")).json();
        expect(list.pagination.total).toBe(2);
        expect(list.data.map(({ church }: { church: { id: string } }) => church.id).toSorted()).toEqual(
            [first.church.id, second.church.id].toSorted(),
        );
        expect(list.data[0]).toMatchObject({ kind: "assignments", readAt: null, assignments: [{ service: "Sabbath 2028-11-04" }] });
        expect((await unsigned.get("/api/v1/me/notifications")).status()).toBe(401);
        expect((await api.get("/api/v1/me/notifications?unread=maybe")).status()).toBe(400);
        const notFound = await outsider.context.request.post(`/api/v1/me/notifications/${list.data[0].id}/read`);
        expect(notFound.status()).toBe(404);
        expect((await notFound.json()).error.code).toBe("NOTIFICATION_NOT_FOUND");
        const read = await api.post(`/api/v1/me/notifications/${list.data[0].id}/read`);
        expect(read.status()).toBe(200);
        expect((await read.json()).readAt).not.toBeNull();
        await waitForUnread(api, 1);
        expect((await (await api.get("/api/v1/me/notifications?unread=true")).json()).data).toHaveLength(1);

        // Browser: the bell shows the unread one, opens it in its Church, then marks all as read
        const page = await member.context.newPage();
        await page.goto("/settings");
        const bell = page.getByRole("button", { name: "Notifications, 1 unread" });
        await bell.click();
        const menu = page.getByRole("menu");
        await expect(menu.getByText(first.church.name).or(menu.getByText(second.church.name)).first()).toBeVisible();
        await expect(menu.getByRole("menuitem", { name: /New Assignment/ })).toHaveCount(2);
        await menu.getByRole("menuitem", { name: "Mark all as read" }).click();
        await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
        await waitForUnread(api, 0);
        expect(await (await api.post("/api/v1/me/notifications/read-all")).json()).toEqual({ updated: 0 });

        await page.getByRole("button", { name: "Notifications", exact: true }).click();
        const unreadChurch = list.data[1].church as { slug: string; name: string };
        await page.getByRole("menuitem", { name: new RegExp(unreadChurch.name) }).click();
        await expect(page).toHaveURL(new RegExp(`/${unreadChurch.slug}$`));
    } finally {
        await Promise.all([
            first.administrator.context.close(),
            second.administrator.context.close(),
            member.context.close(),
            outsider.context.close(),
        ]);
        await unsigned.dispose();
    }
});

test("opening a Notification behaves as a link and keeps the unread count right", async ({ request, browser, baseURL }) => {
    const first = await churchRunByNewLogin(request, browser, baseURL!);
    const second = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!, {}, "Esther Akinyi");
    try {
        for (const { church, administrator } of [first, second]) {
            const personId = await linkToChurch(administrator.context.request, church, member);
            await publishAssignments(administrator.context.request, church, personId, ["2028-11-04"]);
        }
        const api = member.context.request;
        await waitForUnread(api, 2);

        const page = await member.context.newPage();
        await page.goto("/settings");

        // Ctrl/Cmd+click opens a new tab and marks the Notification as read
        await page.getByRole("button", { name: "Notifications, 2 unread" }).click();
        const [newTab] = await Promise.all([
            member.context.waitForEvent("page"),
            page.getByRole("menuitem", { name: new RegExp(first.church.name) }).click({ modifiers: ["ControlOrMeta"] }),
        ]);
        await expect(newTab).toHaveURL(new RegExp(`/${first.church.slug}$`));
        await newTab.close();
        await expect(page).toHaveURL(/\/settings$/);
        await expect(page.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();
        await waitForUnread(api, 1);

        // Plain click navigates to the Church and shows the updated unread count without disturbing the navigation
        await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
        await page.getByRole("menuitem", { name: new RegExp(second.church.name) }).click();
        await expect(page).toHaveURL(new RegExp(`/${second.church.slug}$`));
        await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
        await waitForUnread(api, 0);
    } finally {
        await Promise.all([first.administrator.context.close(), second.administrator.context.close(), member.context.close()]);
    }
});

test("a decline reaches the Ministry's leader by e-mail and in the bell", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!, {}, "Lydia Leader");
    const member = await newUserContext(browser, baseURL!, {}, "Samuel Singer");
    const api = administrator.context.request;
    try {
        const leaderId = await linkToChurch(api, church, leader);
        const memberId = await linkToChurch(api, church, member);
        const { ministry, services } = await publishAssignments(api, church, memberId, ["2028-11-04"]);
        const base = `/api/v1/churches/${church.id}`;
        expect((await api.post(`${base}/ministries/${ministry.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const path = `${base}/schedules/${services[0].id}/${ministry.id}`;
        const schedule = await (await api.get(path)).json();
        const [assignment] = schedule.positions.flatMap(({ assignments }: { assignments: { id: string }[] }) => assignments);
        const declined = await member.context.request.post(`${path}/assignments/${assignment.id}/respond`, {
            data: { response: "decline", publishedAt: schedule.publishedAt },
        });
        expect(declined.status()).toBe(200);

        const message = await waitForEmail(leader.user.email, { subject: new RegExp(`^${church.name}: an Assignment was declined$`) });
        expect(message.Text).toContain("Declined by Samuel Singer");
        expect(message.Text).toContain(ministry.name);
        expect(message.Text).toContain(`/${church.slug}/schedules`);
        await waitForUnread(leader.context.request, 1);
        const list = await (await leader.context.request.get("/api/v1/me/notifications")).json();
        expect(list.data[0]).toMatchObject({ kind: "declines", assignments: [{ change: "declined", person: "Samuel Singer" }] });
    } finally {
        await Promise.all([administrator.context.close(), leader.context.close(), member.context.close()]);
    }
});

/** A member scheduled in a Ministry with a leader on each date, the Schedules published; their API contexts. */
async function memberUnderLeader(request: APIRequestContext, browser: Browser, baseURL: string, dates: string[]) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const leader = await newUserContext(browser, baseURL, {}, "Lydia Leader");
    const member = await newUserContext(browser, baseURL, {}, "Samuel Singer");
    const api = administrator.context.request;
    const leaderId = await linkToChurch(api, church, leader);
    const memberId = await linkToChurch(api, church, member);
    const { ministry, services } = await publishAssignments(api, church, memberId, dates);
    const base = `/api/v1/churches/${church.id}`;
    expect((await api.post(`${base}/ministries/${ministry.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
    const close = () => Promise.all([administrator.context.close(), leader.context.close(), member.context.close()]);
    return { church, leader, member, ministry, services, close };
}

// A decline and a kept Assignment sharing one message is covered by kept.db.test.ts, whose clock controls the window
test("an Assignment kept over an Unavailability reaches the leader by e-mail and in the bell, without the reason", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, leader, member, close } = await memberUnderLeader(request, browser, baseURL!, ["2030-03-14"]);
    try {
        const declared = await member.context.request.post("/api/v1/me/unavailabilities", {
            data: { kind: "dates", startDate: "2030-03-14", reason: "Hospital stay" },
        });
        const [kept] = (await declared.json()).affectedAssignments;

        const message = await waitForEmail(leader.user.email, {
            subject: new RegExp(`^${church.name}: an Assignment was kept over an Unavailability$`),
        });
        expect(message.Text).toContain(`Samuel Singer marked an Unavailability on ${kept.service.name} and kept the Assignment`);
        expect(message.Text).toContain(`/${church.slug}/schedules`);
        expect(message.Text).not.toContain("Hospital stay");
        await waitForUnread(leader.context.request, 1);
        const page = await leader.context.newPage();
        await page.goto("/settings");
        await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
        await expect(page.getByRole("menuitem", { name: /Assignment kept over an Unavailability/ })).toBeVisible();
    } finally {
        await close();
    }
});

/** The Response link of each Assignment in an e-mail, in order. */
const responseLinks = (text: string) =>
    [...text.matchAll(/https?:\/\/\S+\/respond\/([\w.-]+)/g)].map(([url, token]) => ({ url, token: token! }));

/** A browser with nobody signed in, as a Person opening the link from their e-mail. */
const signedOut = (browser: Browser, baseURL: string) => browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });

test("a Person without a login confirms and declines from Response links, and is asked again after a change", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const visitor = await signedOut(browser, baseURL!);
    try {
        const { base, music, email, services } = await scheduledPerson(api, church, ["2028-11-04", "2028-11-11"]);
        for (const { id } of services) expect((await api.post(`${base}/schedules/${id}/${music.id}/publish`)).ok()).toBe(true);
        const message = await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`), text: /November 11/ });
        const [first, second] = responseLinks(message.Text);
        expect(message.Text).toContain("Confirm or decline");

        // Opening the link shows the Assignment and answers nothing
        const page = await visitor.newPage();
        await page.goto(first!.url);
        await expect(page.getByRole("heading", { level: 1, name: "Your Assignment" })).toBeVisible();
        await expect(page.getByText("Saturday, November 4")).toBeVisible();
        await expect(page.getByText("Not answered yet")).toBeVisible();
        await withoutConnection(page, () => page.getByRole("button", { name: "Confirm" }).click());
        await expect(page.getByText("Saturday, November 4")).toBeVisible();
        await page.getByRole("button", { name: "Confirm" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Thank you! Your Assignment is confirmed" })).toBeFocused();

        await page.goto(second!.url);
        await page.getByRole("button", { name: "Decline" }).click();
        const decline = page.getByRole("alertdialog").getByRole("button", { name: "Decline" });
        await withoutConnection(page, () => decline.click());
        await decline.click();
        await expect(page.getByRole("heading", { level: 1, name: "You declined this Assignment" })).toBeFocused();

        // A rescheduled Service: the old link shows the new hours and asks again
        const moved = await api.patch(`${base}/services/${services[0].id}`, { data: { startTime: "18:00", endTime: "19:30" } });
        expect(moved.ok()).toBe(true);
        await page.goto(first!.url);
        await expect(page.getByText("This Schedule changed after your e-mail was sent.")).toBeVisible();
        await expect(page.getByText("Not answered yet")).toBeVisible();
        await page.getByRole("button", { name: "Confirm" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Thank you! Your Assignment is confirmed" })).toBeFocused();

        // A cancelled Service: nothing left to answer
        expect((await api.post(`${base}/services/${services[1].id}/cancel`)).ok()).toBe(true);
        await page.goto(second!.url);
        await expect(page.getByRole("heading", { level: 1, name: "This Assignment no longer applies" })).toBeVisible();
        await page.goto("/respond/not-a-link");
        await expect(page.getByText("This link is not valid.")).toBeVisible();
    } finally {
        await Promise.all([administrator.context.close(), visitor.close()]);
    }
});

test("the API reads and answers a Response link with its token alone", async ({ request, browser, baseURL, playwright }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const outside = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const { base, music, email, services } = await scheduledPerson(api, church, ["2028-11-04"]);
        expect((await api.post(`${base}/schedules/${services[0].id}/${music.id}/publish`)).ok()).toBe(true);
        const [link] = responseLinks((await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`) })).Text);
        const path = `/api/v1/response-links/${link!.token}`;

        const read = await outside.get(path);
        expect(read.status()).toBe(200);
        const view = await read.json();
        expect(view).toMatchObject({
            state: "open",
            language: "en",
            person: { name: "Grace Wanjiru" },
            assignment: { ministry: music.name, status: "pending", outdated: false, canConfirm: true },
        });
        expect((await outside.get(path)).status()).toBe(200);
        expect((await (await outside.get(path)).json()).assignment.status).toBe("pending");

        const confirmed = await outside.post(`${path}/confirm`, { data: { publishedAt: view.assignment.publishedAt } });
        expect(confirmed.status()).toBe(200);
        expect((await confirmed.json()).assignment.status).toBe("confirmed");
        // Replayed: the same answer, no error
        expect((await (await outside.post(`${path}/confirm`)).json()).assignment.status).toBe("confirmed");

        // An outdated publication is refused until the current one is named
        expect((await api.patch(`${base}/services/${services[0].id}`, { data: { startTime: "18:00", endTime: "19:30" } })).ok()).toBe(true);
        const stale = await outside.post(`${path}/decline`);
        expect(stale.status()).toBe(409);
        expect((await stale.json()).error.code).toBe("SCHEDULE_PUBLICATION_CHANGED");
        const current = await (await outside.get(path)).json();
        expect(current.assignment.outdated).toBe(true);
        const declined = await outside.post(`${path}/decline`, { data: { publishedAt: current.assignment.publishedAt } });
        expect((await declined.json()).assignment.status).toBe("declined");
        const again = await outside.post(`${path}/confirm`, { data: { publishedAt: current.assignment.publishedAt } });
        expect((await again.json()).error.code).toBe("SCHEDULE_ASSIGNMENT_DECLINED");

        const unknown = await outside.get(`/api/v1/response-links/${link!.token.slice(0, -2)}xx`);
        expect(unknown.status()).toBe(404);
        expect((await unknown.json()).error.code).toBe("RESPONSE_LINK_NOT_FOUND");
        expect((await outside.post(`${path}/confirm`, { data: { publishedAt: "yesterday" } })).status()).toBe(400);
        expect((await outside.get(path, { headers: { "x-api-key": "not-a-key" } })).status()).toBe(401);
        // A valid API key is refused too: a Response link answers for its Person, never for an integration
        const keys = await administrator.context.newPage();
        await keys.goto("/api-keys");
        await keys.getByRole("button", { name: "New API key" }).click();
        await keys.getByLabel("Name").fill(`Response links ${Date.now()}`);
        await keys.getByRole("button", { name: "Create key" }).click();
        const key = await keys.getByLabel("Key", { exact: true }).inputValue();
        for (const refused of [
            await outside.get(path, { headers: { "x-api-key": key } }),
            await outside.post(`${path}/confirm`, { headers: { "x-api-key": key } }),
        ]) {
            expect(refused.status()).toBe(403);
            expect((await refused.json()).error.code).toBe("SESSION_REQUIRED");
        }

        // A cancelled Service no longer applies
        expect((await api.post(`${base}/services/${services[0].id}/cancel`)).ok()).toBe(true);
        expect((await (await outside.get(path)).json()).state).toBe("noLongerApplies");
        const closed = await outside.post(`${path}/confirm`);
        expect((await closed.json()).error.code).toBe("RESPONSE_LINK_NO_LONGER_APPLIES");
    } finally {
        await administrator.context.close();
        await outside.dispose();
    }
});

test("a Person awaiting Consent hears only the Consent request, then one message with their Assignments once they consent", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const { base, music, email, services } = await scheduledPerson(api, church, ["2028-11-04"]);
        expect(
            (
                await api.patch(base, {
                    data: { requireConsent: true, dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } },
                })
            ).ok(),
        ).toBe(true);
        expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
        expect((await api.post(`${base}/schedules/${services[0].id}/${music.id}/publish`)).ok()).toBe(true);

        const consentRequest = await waitForEmail(email, { subject: /your consent/ });
        const schedule = new RegExp(`^${church.name}: your Schedule$`);
        // Past the quiet window (3 s in tests) and the dispatch that follows it: still nothing but the Consent request
        await new Promise((resolve) => setTimeout(resolve, 8_000));
        expect(await countEmails(email, schedule)).toBe(0);

        const page = await visitor.newPage();
        await page.goto(consentRequest.link!);
        await page.getByRole("button", { name: "Consent", exact: true }).click();
        await expect(page.getByText("Your consent was recorded", { exact: true })).toBeVisible();

        const release = await waitForEmail(email, { subject: schedule });
        expect(release.Text).toContain("Saturday, November 4");
        expect(release.Text).toContain(music.name);
        expect(release.Text).toMatch(/\/respond\//);
        expect(await countEmails(email, schedule)).toBe(1);
    } finally {
        await Promise.all([administrator.context.close(), visitor.close()]);
    }
});

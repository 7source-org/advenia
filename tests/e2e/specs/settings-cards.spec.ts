import { expect, type Page, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin } from "../setup/churches";
import { rendersDuring } from "../setup/renders";

// Several cards filled in on one page: saving one, changing tab, following a link of the page or reading it again loses nothing.

/** The page reads its data again by itself, as after a Server Action. Next.js keeps the router of the app on `window.next`. */
const refresh = (page: Page) =>
    page.evaluate(() => (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh());

const questionOf = (page: Page) => page.getByRole("alertdialog", { name: "Discard the changes?" });
const refusalOf = (page: Page) => page.getByRole("alert").filter({ hasText: "Someone else changed this before you saved." });

test("targets typed in three Positions of a Schedule are saved in turn", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const page = await administrator.context.newPage();
    try {
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        const positions: { positionId: string }[] = [];
        for (const name of ["Keyboard", "Vocals", "Sound"]) {
            const created = await api.post(`${base}/ministries/${music.id}/positions`, { data: { name, defaultCoverage: 1 } });
            expect(created.status()).toBe(201);
            positions.push({ positionId: (await created.json()).id });
        }
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Sabbath worship",
                    localDate: "2028-11-11",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions }],
                },
            })
        ).json();
        const schedule = `${base}/schedules/${service.id}/${music.id}`;
        const targets = async () =>
            ((await (await api.get(schedule)).json()).positions as { targetOverride: number | null }[]).map(
                (entry) => entry.targetOverride,
            );

        await page.goto(`/${church.slug}/schedules/${service.id}/${music.id}`);
        const target = page.getByLabel("Target override");
        const save = page.getByRole("button", { name: "Save target" });
        await expect(target).toHaveCount(3);
        for (const index of [0, 1, 2]) await target.nth(index).fill(String(index + 2));

        await save.nth(0).click();
        await expect.poll(async () => (await targets()).filter((value) => value !== null)).toHaveLength(1);
        await refresh(page);
        await expect(target.nth(1)).toHaveValue("3");
        await expect(target.nth(2)).toHaveValue("4");
        // The other two at once: the second waits for the first and goes over the version it left
        await save.nth(1).click();
        await save.nth(2).click();
        await expect.poll(async () => (await targets()).toSorted()).toEqual([2, 3, 4]);
        await expect(refusalOf(page)).toHaveCount(0);
        for (const index of [0, 1, 2]) await expect(target.nth(index)).toHaveValue(String(index + 2));
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("a deadline being edited in Church settings survives Consent, tabs, an export and its Notification", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const settings = `/${church.slug}/settings`;
    const page = await administrator.context.newPage();
    const churchNow = async () => (await api.get(base)).json();
    const someoneElseSaves = async (data: object) => expect((await api.patch(base, { data })).status()).toBe(200);
    const tab = (name: string) => page.getByRole("tab", { name, exact: true });
    const general = page.getByRole("tabpanel", { name: "General" });
    const exports = page.getByRole("tabpanel", { name: "Export" });
    const days = general.getByLabel("Days before the Service");
    const password = "a long export password";
    try {
        await page.goto(settings);
        await general.getByRole("checkbox", { name: /Set a confirmation deadline/ }).check();
        await days.fill("5");

        await test.step("saving Require consent keeps it", async () => {
            const { requireConsent } = await churchNow();
            await general.getByRole("checkbox", { name: "Require consent" }).click();
            await general.getByRole("button", { name: "Save consent setting" }).click();
            await expect.poll(async () => (await churchNow()).requireConsent).toBe(!requireConsent);
            await refresh(page);
            await expect(days).toHaveValue("5");
        });

        await test.step("a change of tab while a card is still being saved keeps it, and does not load the page again", async () => {
            const { requireConsent } = await churchNow();
            await page.evaluate(() => Object.assign(window, { sameDocument: true }));
            await page.route(`**${settings}`, async (route) => {
                const answer = await route.fetch();
                await tab("WhatsApp").click();
                await tab("Export").click();
                await route.fulfill({ response: answer });
            });
            await general.getByRole("checkbox", { name: "Require consent" }).click();
            await general.getByRole("button", { name: "Save consent setting" }).click();
            await expect.poll(async () => (await churchNow()).requireConsent).toBe(!requireConsent);
            await expect(page).toHaveURL(`${settings}?tab=export`);
            await page.unrouteAll({ behavior: "wait" });
            await tab("General").click();
            await expect(page).toHaveURL(settings);
            await refresh(page);
            await expect(days).toHaveValue("5");
            expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);
        });

        await test.step("the open tab replaces the address, and a reload opens it", async () => {
            const visited = await page.evaluate(() => history.length);
            await tab("WhatsApp").click();
            await expect(page).toHaveURL(`${settings}?tab=whatsapp`);
            await tab("Export").click();
            await expect(page).toHaveURL(`${settings}?tab=export`);
            expect(await page.evaluate(() => history.length)).toBe(visited);
            const other = await administrator.context.newPage();
            await other.goto(`${settings}?tab=whatsapp`);
            await expect(other.getByRole("tab", { name: "WhatsApp" })).toHaveAttribute("aria-selected", "true");
            await other.close();
        });

        const followed = await test.step("an export requested meanwhile keeps it", async () => {
            await exports.getByRole("checkbox", { name: "I have read and understood what is and is not exported" }).check();
            await exports.getByRole("button", { name: "Continue" }).click();
            await exports.getByLabel("Export password").fill(password);
            await exports.getByLabel("Repeat the password").fill(password);
            // A look at another tab does not empty the passwords
            await tab("General").click();
            await expect(days).toHaveValue("5");
            await tab("Export").click();
            await expect(exports.getByLabel("Repeat the password")).toHaveValue(password);
            await exports.getByRole("button", { name: "Generate export" }).click();
            await expect(exports.getByText("The export is ready")).toBeVisible({ timeout: 30_000 });
            await expect(page).toHaveURL(/\?tab=export&export=[\w-]+$/);
            return page.url();
        });

        await test.step("saving in General stays there, with what someone else changed in an untouched card", async () => {
            await tab("General").click();
            await expect(days).toHaveValue("5");
            await someoneElseSaves({ reminderDays: [9] });
            await refresh(page);
            await expect(general.getByLabel("Reminder 1 (days before)")).toHaveValue("9");
            await expect(days).toHaveValue("5");
            await general.getByRole("button", { name: "Save deadline" }).click();
            await expect(page.getByText("Confirmation deadline saved")).toBeVisible();
            expect((await churchNow()).confirmationDeadlineDays).toBe(5);
            await general.getByLabel("Name", { exact: true }).fill(`${church.name} Hill`);
            await general.getByRole("button", { name: "Save settings" }).click();
            await expect(page.getByText("Settings saved")).toBeVisible();
            await refresh(page);
            await expect(tab("General")).toHaveAttribute("aria-selected", "true");
            // The hovered primary button is below 4.5:1 on every screen
            await page.mouse.move(0, 0);
            await expectAccessible(page, { label: "Church settings, cards saved", colorSchemes: ["light", "dark"] });
        });

        await test.step("the Notification of another export opens it from this very page, without asking", async () => {
            await days.fill("6");
            const next = await api.post(`${base}/exports`, { data: { acknowledged: true, password } });
            expect(next.status()).toBeLessThan(300);
            const { id } = await next.json();
            await expect
                .poll(async () => (await (await api.get(`${base}/exports/${id}`)).json()).status, { timeout: 30_000 })
                .toBe("ready");
            // The first export's Notification is there already: the newest one has to have arrived
            await expect
                .poll(async () => (await (await api.get("/api/v1/me/notifications")).json()).data[0]?.churchExport?.id, { timeout: 30_000 })
                .toBe(id);
            await refresh(page);
            await page.getByRole("button", { name: /^Notifications/ }).click();
            // The bell shows what the page read: the newest first
            const ready = page.getByText("Your Church export is ready");
            await expect(ready).toHaveCount(2);
            await ready.first().click();
            await expect(page).toHaveURL(`${settings}?tab=export&export=${id}`);
            expect(page.url()).not.toBe(followed);
            await expect(exports.getByRole("link", { name: /^Download the file/ })).toHaveAttribute("href", new RegExp(id));
            await expect(questionOf(page)).toBeHidden();
            await tab("General").click();
            await expect(days).toHaveValue("6");
        });

        await test.step("a deadline someone else set is not overwritten, and is loaded only after asking", async () => {
            await someoneElseSaves({ confirmationDeadlineDays: 3 });
            await refresh(page);
            await general.getByRole("button", { name: "Save deadline" }).click();
            await expect(refusalOf(page)).toBeVisible();
            await expect(days).toHaveValue("6");
            expect((await churchNow()).confirmationDeadlineDays).toBe(3);
            await page.getByRole("button", { name: "Load the current version" }).click();
            await questionOf(page).getByRole("button", { name: "Discard" }).click();
            await expect(days).toHaveValue("3");
        });

        await test.step("a link to another page asks", async () => {
            await days.fill("8");
            await page.getByRole("link", { name: "People", exact: true }).click();
            await questionOf(page).getByRole("button", { name: "Discard" }).click();
            await expect(page).toHaveURL(`/${church.slug}/people`);
        });
    } finally {
        await request.delete(base, { data: { name: (await churchNow()).name } });
        await administrator.context.close();
    }
});

test("a profile being edited survives saving the preferences and a change of their tab", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const page = await administrator.context.newPage();
    try {
        await page.goto("/settings");
        const name = page.getByLabel("Name", { exact: true });
        await name.fill("Miriam Written");
        await page.getByRole("checkbox", { name: "Receive reminders" }).click();
        await page.getByRole("tab", { name: "Notification channels" }).click();
        await expect(page).toHaveURL("/settings?tab=channels");
        await page.getByRole("tab", { name: "General" }).click();
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByText("Preferences saved")).toBeVisible();
        await refresh(page);
        await expect(name).toHaveValue("Miriam Written");
        await expect(questionOf(page)).toBeHidden();
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("saving a profile and a Church setting renders the page once each", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const page = await administrator.context.newPage();
    try {
        await page.goto("/settings");
        const profile = page.locator("form").filter({ has: page.getByLabel("Name", { exact: true }) });
        const savedProfile = await rendersDuring(page, async () => {
            await profile.getByLabel("Name", { exact: true }).fill("Miriam Once");
            await profile.getByRole("button", { name: /^Save/ }).click();
            // The name in the menu comes from the page the save brought back
            await expect(page.getByRole("button", { name: /Miriam Once/ })).toBeVisible();
        });
        expect(savedProfile).toEqual(["action"]);

        await page.goto(`/${church.slug}/settings`);
        const name = page.getByLabel("Name", { exact: true });
        const settings = page.locator("form").filter({ has: name });
        const renamed = `${church.name} once`;
        const savedChurch = await rendersDuring(page, async () => {
            await name.fill(renamed);
            await settings.getByRole("button", { name: "Save settings" }).click();
            // In the menu and in the description of the page
            await expect(page.getByText(renamed, { exact: true })).toBeVisible();
            await expect(page.getByText(`How ${renamed} is named`)).toBeVisible();
        });
        expect(savedChurch).toEqual(["action"]);
        church.name = renamed;
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("someone who may only read Church settings receives summaries and no forms for those cards", async ({
    request,
    browser,
    baseURL,
    page,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        // Signed in as the Instance administrator (not a Church administrator of this Church)
        await page.goto(`/${church.slug}/settings`);
        await expect(page.getByRole("heading", { level: 1, name: "Church settings" })).toBeVisible();
        await expect(page.getByText("Only this Church’s administrators can change these settings.")).toBeVisible();
        // No forms for the read-only cards, and no tabs for WhatsApp or Export
        await expect(page.getByRole("button", { name: "Save settings" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Save deadline" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Save reminders" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Save consent setting" })).toHaveCount(0);
        await expect(page.getByRole("tab")).toHaveCount(0);
        await expectAccessible(page, { label: "Church settings, read-only" });
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

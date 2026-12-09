import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";
import { churchRunByNewLogin, createChurchRunBy, linkToChurch, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { publishAssignments, waitForUnread } from "../setup/notifications";
import { stopRemindersToken } from "../setup/reminders";
import { newUserContext } from "../setup/users";

// Automated WCAG 2.2 AA checks (axe-core) on every screen, light and dark. Automated tools catch roughly a third
// of accessibility problems — keyboard and screen-reader checks by a person are still needed.

/** Scans once animations and transitions settle: mid-fade (a dialog opening, a tab's colour) colours read wrong. */
async function scan(page: Page) {
    await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
    return new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
}

const summarize = (violations: Awaited<ReturnType<typeof scan>>["violations"]) =>
    violations.map(({ id, impact, nodes }) => `${impact} ${id}: ${nodes.map((node) => node.html).join(" | ")}`);

const signedInPages = [
    "/",
    "/churches",
    "/churches/whatsapp-settings",
    "/users",
    "/api-keys",
    "/audit-log",
    "/settings",
    "/settings/churches",
    "/settings/export",
];
const signedOutPages = [
    "/sign-in",
    "/sign-up",
    "/forgot-password",
    "/reset-password?token=invalid",
    "/two-factor",
    "/invitation/invalid",
    "/consent/invalid",
    "/consent-management/invalid",
    "/respond/invalid",
    "/whatsapp-opt-out/invalid",
    "/whatsapp-action/invalid",
];

for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${colorScheme} theme`, () => {
        test.use({ colorScheme });

        for (const path of signedInPages) {
            test(`${path} has no WCAG violations`, async ({ page }) => {
                await page.goto(path);
                await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
                expect(summarize((await scan(page)).violations)).toEqual([]);
            });
        }

        test("notification channel preferences have no WCAG violations", async ({ page }) => {
            await page.goto("/settings");
            await page.getByRole("tab", { name: "Notification channels" }).click();
            await expect(page.getByRole("tabpanel", { name: "Notification channels" })).toBeVisible();
            expect(summarize((await scan(page)).violations)).toEqual([]);
        });

        test("a Church's pages have no WCAG violations", async ({ page, request }) => {
            const slug = `a11y-${colorScheme}-${Date.now()}`;
            const data = {
                ...{ name: `A11y ${slug}`, slug, country: "KE", timeZone: "Africa/Nairobi", defaultLanguage: "en" },
                ...{ administratorEmail: `${slug}@example.com`, administratorName: "A11y Admin" },
            };
            expect((await request.post("/api/v1/churches", { data })).status()).toBe(201);
            for (const path of [`/${slug}`, `/${slug}/settings`, `/${slug}/audit-log`, `/${slug}/people`, `/${slug}/privacy-notice`]) {
                await page.goto(path);
                await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
                expect(summarize((await scan(page)).violations), path).toEqual([]);
            }
        });

        test("a Church's pages as its administrator (Home, settings, webhooks, Ministries, People) have no WCAG violations", async ({
            request,
            browser,
            baseURL,
        }) => {
            // The shared admin only reads a Church it doesn't run: a new login runs this one, with every action offered
            const { context, user } = await newUserContext(browser, baseURL!, { colorScheme });
            const church = await createChurchRunBy(request, { context, user });
            const created = await context.request.post(`/api/v1/churches/${church.id}/webhooks`, {
                data: { url: "https://example.com/a11y", events: ["church.updated"] },
            });
            const endpoint = await created.json();
            const ministry = await (
                await context.request.post(`/api/v1/churches/${church.id}/ministries`, {
                    data: { name: "Music", description: "Sabbath worship" },
                })
            ).json();
            // Its administrator leads it too: the page shows every action (name, remove, step down)
            const me = await (await context.request.get("/api/v1/me")).json();
            await context.request.post(`/api/v1/churches/${church.id}/ministries/${ministry.id}/leaders`, {
                data: { personId: me.personId },
            });
            const page = await context.newPage();
            const paths = [
                // Its administrator's Home shows the privacy setup card, and the settings the editable Privacy section
                `/${church.slug}`,
                `/${church.slug}/settings`,
                `/${church.slug}/webhooks`,
                `/${church.slug}/delivery-log`,
                `/${church.slug}/webhooks/${endpoint.id}`,
                `/${church.slug}/services`,
                `/${church.slug}/schedules`,
                `/${church.slug}/swaps`,
                `/${church.slug}/ministries`,
                `/${church.slug}/ministries/${ministry.id}`,
                `/${church.slug}/people`,
                `/${church.slug}/people/${me.personId}/export`,
                `/settings/churches/${church.id}`,
                // The Person dialog open over the list
                `/${church.slug}/people?person=${me.personId}&tab=data`,
                `/${church.slug}/people?person=${me.personId}&tab=privacy`,
                `/${church.slug}/people?person=${me.personId}&tab=access`,
                `/${church.slug}/people?person=${me.personId}&tab=unavailability`,
                // The Privacy notice's draft in its editor
                `/${church.slug}/privacy-notice`,
            ];
            for (const path of paths) {
                await page.goto(path);
                // With the Person dialog open the page behind it leaves the accessibility tree (its h1 included): wait
                // for the dialog's tab itself, so the scan covers the open dialog rather than the list before it opens
                if (path.includes("person=")) await expect(page.getByRole("dialog").getByRole("tabpanel")).toBeVisible();
                else await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
                expect(summarize((await scan(page)).violations), path).toEqual([]);
            }
            await page.goto(`/${church.slug}/settings`);
            await page.getByRole("tab", { name: "WhatsApp" }).click();
            await expect(page.getByRole("tabpanel", { name: "WhatsApp" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "WhatsApp settings").toEqual([]);
            await page.goto(`/${church.slug}/ministries/${ministry.id}`);
            await page.getByRole("button", { name: "New Position" }).click();
            await expect(page.getByRole("dialog", { name: "New Position" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "new Position").toEqual([]);
            await page.goto(`/${church.slug}/services`);
            await page.getByRole("button", { name: "New weekly series" }).click();
            const newSeries = page.getByRole("dialog", { name: "New weekly series" });
            await expect(newSeries).toBeVisible();
            expect(summarize((await scan(page)).violations), "new weekly Service series").toEqual([]);
            await page.keyboard.press("Escape");
            await expect(newSeries).toBeHidden();
            await page.getByRole("button", { name: "New Service" }).click();
            await expect(page.getByRole("dialog", { name: "New Service" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "new Service").toEqual([]);
            await context.request.patch(`/api/v1/churches/${church.id}`, { data: { timeZone: "America/New_York" } });
            const pending = await context.request.post(`/api/v1/churches/${church.id}/services`, {
                data: { name: "Early worship", localDate: "2027-11-07", startTime: "01:15", endTime: "02:30", endsNextDay: false },
            });
            expect(pending.status()).toBe(201);
            await page.goto(`/${church.slug}/services?month=2027-11`);
            await page.getByRole("button", { name: "Resolve time" }).click();
            await expect(page.getByRole("dialog", { name: "Resolve time for Early worship" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "resolve Service time").toEqual([]);
            await page.keyboard.press("Escape");
            await page.getByRole("button", { name: "Edit", exact: true }).click();
            await expect(page.getByRole("dialog", { name: "Edit Early worship" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "edit Service").toEqual([]);
            await page.keyboard.press("Escape");
            for (const action of ["Cancel Service", "Delete Service"]) {
                await page.getByRole("button", { name: action }).click();
                const confirmation = page.getByRole("alertdialog");
                await expect(confirmation).toBeVisible();
                expect(summarize((await scan(page)).violations), action).toEqual([]);
                await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
                await expect(confirmation).toBeHidden();
            }
            const planned = await context.request.post(`/api/v1/churches/${church.id}/services`, {
                data: {
                    name: "Choir practice",
                    localDate: "2028-11-07",
                    startTime: "18:00",
                    endTime: "19:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: ministry.id, positions: [{ positionId: `implicit:${ministry.id}` }] }],
                },
            });
            expect(planned.status()).toBe(201);
            const plannedService = await planned.json();
            // Unavailable that day: the picker and the editor show the Conflict
            expect(
                (await context.request.post("/api/v1/me/unavailabilities", { data: { kind: "dates", startDate: "2028-11-07" } })).status(),
            ).toBe(201);
            await page.goto(`/${church.slug}/schedules/${plannedService.id}/${ministry.id}`);
            await expect(page.getByRole("heading", { name: "Music" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "Schedule editor").toEqual([]);
            await page.getByRole("button", { name: "Add person" }).click();
            const schedulePicker = page.getByRole("dialog", { name: "Add person" });
            await expect(schedulePicker.getByRole("button", { name: /^Add / }).first()).toBeVisible();
            // The picker searches as it opens: scanned mid-search, its buttons fade back from disabled
            await expect(schedulePicker.locator('[aria-busy="true"]')).toHaveCount(0);
            await expect(schedulePicker.getByRole("button", { name: /^Add / }).first()).toBeEnabled();
            expect(summarize((await scan(page)).violations), "Schedule Person picker").toEqual([]);
            await page.keyboard.press("Escape");
            const draft = await context.request.patch(`/api/v1/churches/${church.id}/schedules/${plannedService.id}/${ministry.id}`, {
                data: { positionId: `implicit:${ministry.id}`, targetOverride: 2 },
            });
            expect(draft.ok()).toBe(true);
            await page.reload();
            await page.getByRole("button", { name: "Discard Draft" }).click();
            const discard = page.getByRole("alertdialog");
            await expect(discard).toBeVisible();
            expect(summarize((await scan(page)).violations), "Discard Schedule Draft").toEqual([]);
            await discard.getByRole("button", { name: "Cancel", exact: true }).click();
            await expect(discard).toBeHidden();
            expect(
                (
                    await context.request.post(`/api/v1/churches/${church.id}/schedules/${plannedService.id}/${ministry.id}/assignments`, {
                        data: { personId: me.personId, positionId: `implicit:${ministry.id}` },
                    })
                ).status(),
            ).toBe(201);
            await page.reload();
            await expect(page.getByText(/^Unavailable: /).first()).toBeVisible();
            await expect(page.getByRole("heading", { name: "Conflicts to review (1)" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "Schedule editor with a Conflict").toEqual([]);
            await page.getByRole("button", { name: "Publish Schedule" }).click();
            const publishConfirm = page.getByRole("alertdialog");
            await expect(publishConfirm).toBeVisible();
            expect(summarize((await scan(page)).violations), "Publish Schedule confirmation").toEqual([]);
            await publishConfirm.getByRole("button", { name: "Publish Schedule" }).click();
            await expect(page.getByText("Published", { exact: true })).toBeVisible();
            await page.reload();
            await expect(page.getByText("Published", { exact: true })).toBeVisible();
            expect(summarize((await scan(page)).violations), "Published Schedule").toEqual([]);
            await page.getByRole("button", { name: "Decline" }).click();
            const declineConfirm = page.getByRole("alertdialog");
            await expect(declineConfirm).toBeVisible();
            expect(summarize((await scan(page)).violations), "Decline Assignment confirmation").toEqual([]);
            await declineConfirm.getByRole("button", { name: "Cancel", exact: true }).click();
            await expect(declineConfirm).toBeHidden();
            await page.getByRole("button", { name: "Remove Schedule" }).click();
            const removeScheduleConfirm = page.getByRole("alertdialog");
            await expect(removeScheduleConfirm).toBeVisible();
            expect(summarize((await scan(page)).violations), "Remove published Schedule confirmation").toEqual([]);
            await removeScheduleConfirm.getByRole("button", { name: "Cancel", exact: true }).click();
            await expect(removeScheduleConfirm).toBeHidden();
            await page.goto(`/${church.slug}`);
            await expect(page.getByRole("region", { name: "Your upcoming Assignments" })).toBeVisible();
            await expect(page.getByText("You are unavailable then")).toBeVisible();
            expect(summarize((await scan(page)).violations), "Home with upcoming Assignments").toEqual([]);
            await page.goto(`/${church.slug}/schedules?month=2028-11`);
            await page.getByRole("button", { name: "Publish month" }).click();
            const publishMonthDialog = page.getByRole("dialog");
            await expect(publishMonthDialog.getByText("Ready to publish (0)")).toBeVisible();
            expect(summarize((await scan(page)).violations), "Publish month preview").toEqual([]);
            await page.keyboard.press("Escape");
            await expect(publishMonthDialog).toBeHidden();
            await page.goto(`/${church.slug}/services?month=2027-11`);
            const { id: serviceId } = await pending.json();
            expect((await context.request.post(`/api/v1/churches/${church.id}/services/${serviceId}/cancel`)).status()).toBe(200);
            await page.reload();
            await page.getByRole("button", { name: "Reopen Service" }).click();
            await expect(page.getByRole("alertdialog")).toBeVisible();
            expect(summarize((await scan(page)).violations), "reopen Service").toEqual([]);
            const createdSeries = await context.request.post(`/api/v1/churches/${church.id}/service-series`, {
                data: {
                    name: "Weekly worship",
                    weekday: 6,
                    effectiveStartDate: "2028-01-01",
                    startTime: "10:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: ministry.id, positions: [{ positionId: `implicit:${ministry.id}` }] }],
                },
            });
            expect(createdSeries.status()).toBe(201);
            const { id: seriesId } = await createdSeries.json();
            await page.reload();
            const seriesRegion = page.getByRole("region", { name: "Weekly Service series" });
            await seriesRegion.getByRole("button", { name: "Edit", exact: true }).click();
            await expect(page.getByRole("dialog", { name: "Edit Weekly worship" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "edit Service series").toEqual([]);
            await page.keyboard.press("Escape");
            await seriesRegion.getByRole("button", { name: "Pause", exact: true }).click();
            await expect(page.getByRole("dialog", { name: "Pause Weekly worship" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "pause Service series").toEqual([]);
            await page.keyboard.press("Escape");
            expect(
                (
                    await context.request.post(`/api/v1/churches/${church.id}/service-series/${seriesId}/pause`, {
                        data: { pauseDate: "2028-01-08" },
                    })
                ).status(),
            ).toBe(200);
            await page.reload();
            expect(summarize((await scan(page)).violations), "paused Service series").toEqual([]);
            await seriesRegion.getByRole("button", { name: "Resume", exact: true }).click();
            await expect(page.getByRole("dialog", { name: "Resume Weekly worship" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "resume Service series").toEqual([]);
            await page.keyboard.press("Escape");
            await page.goto(`/${church.slug}/ministries`);
            await page.getByRole("button", { name: "Actions for Music" }).click();
            await page.getByRole("menuitem", { name: "Delete" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Delete Ministry" }).click();
            await expect(page.getByRole("dialog", { name: "Cannot delete Music" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "blocked Ministry deletion").toEqual([]);
            await page.keyboard.press("Escape");
            // Published: the notice with its versions, and the public page anyone reads
            await context.request.patch(`/api/v1/churches/${church.id}`, {
                data: { dataProtectionContact: { name: "Church secretary", email: "secretary@example.com", phone: "+254712345678" } },
            });
            expect((await context.request.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: {} })).status()).toBe(201);
            await page.goto(`/${church.slug}/privacy-notice`);
            await expect(page.getByText("Published versions")).toBeVisible();
            expect(summarize((await scan(page)).violations), "privacy-notice published").toEqual([]);
            await page.getByRole("button", { name: "Read version 1" }).click();
            await expect(page.getByRole("dialog", { name: "Version 1" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "privacy-notice version").toEqual([]);
            const anonymous = await browser.newContext({ storageState: { cookies: [], origins: [] }, colorScheme });
            const reader = await anonymous.newPage();
            await reader.goto(`/${church.slug}/privacy`);
            await expect(reader.getByRole("heading", { level: 1 })).toBeVisible();
            expect(summarize((await scan(reader)).violations), "public privacy").toEqual([]);
            await anonymous.close();
            // Deleting the Church deletes its endpoint
            await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
            await context.close();
        });

        test("an invitation page has no WCAG violations", async ({ request, browser, baseURL }) => {
            const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
            const email = `a11y-invitee-${unique()}@example.com`;
            const person = await (
                await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, { data: { name: "Rosa", email } })
            ).json();
            await administrator.context.request.post(`/api/v1/churches/${church.id}/persons/${person.id}/invitation`);
            const { link } = await waitForEmail(email, { subject: /invited you to/ });
            // The invitee opens it signed out
            const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, colorScheme });
            const page = await context.newPage();
            await page.goto(new URL(link!).pathname);
            await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            expect(summarize((await scan(page)).violations)).toEqual([]);
            await context.close();
        });

        test.describe("signed out", () => {
            test.use({ storageState: { cookies: [], origins: [] } });

            for (const path of signedOutPages) {
                test(`${path} has no WCAG violations`, async ({ page }) => {
                    await page.goto(path);
                    await expect(page.getByRole("button").or(page.getByRole("link")).first()).toBeVisible();
                    expect(summarize((await scan(page)).violations)).toEqual([]);
                });
            }
        });
    });
}

for (const colorScheme of ["light", "dark"] as const) {
    test(`the Unavailability card and form have no WCAG violations (${colorScheme})`, async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!, { colorScheme });
        try {
            const api = context.request;
            await api.post("/api/v1/me/unavailabilities", { data: { kind: "dates", startDate: "2030-03-14", reason: "Personal reason" } });
            await api.post("/api/v1/me/unavailabilities", { data: { kind: "weekly", weekday: 3, startTime: "19:00", endTime: "21:00" } });
            const page = await context.newPage();
            await page.goto("/settings");
            await expect(page.getByText("Every Wednesday · 7:00 PM–9:00 PM")).toBeVisible();
            expect(summarize((await scan(page)).violations), "Unavailability card").toEqual([]);
            await page.getByRole("button", { name: "Edit Every Wednesday · 7:00 PM–9:00 PM" }).click();
            await expect(page.getByRole("dialog", { name: "Edit Unavailability" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "Unavailability form").toEqual([]);
        } finally {
            await context.close();
        }
    });
}

for (const colorScheme of ["light", "dark"] as const) {
    test(`the offer to decline over a new Unavailability has no WCAG violations (${colorScheme})`, async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const member = await newUserContext(browser, baseURL!, { colorScheme });
        try {
            const personId = await linkToChurch(administrator.context.request, church, member);
            await publishAssignments(administrator.context.request, church, personId, ["2030-03-14", "2030-03-15"]);
            const page = await member.context.newPage();
            await page.goto("/settings");
            const card = page.locator("[data-slot=card]").filter({ has: page.getByText("When I can't serve", { exact: true }) });
            await card.getByRole("button", { name: "Add" }).click();
            await page.getByRole("dialog").getByLabel("First day").fill("2030-03-14");
            await page.getByRole("dialog").getByLabel("Last day (optional)").fill("2030-03-15");
            await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
            const offer = page.getByRole("dialog", { name: "You are scheduled at these times" });
            await expect(offer.getByRole("checkbox")).toHaveCount(2);
            expect(summarize((await scan(page)).violations), "offer to decline").toEqual([]);
        } finally {
            await Promise.all([administrator.context.close(), member.context.close()]);
        }
    });
}

for (const colorScheme of ["light", "dark"] as const) {
    test(`the open notification bell has no WCAG violations (${colorScheme})`, async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const member = await newUserContext(browser, baseURL!, { colorScheme });
        try {
            const personId = await linkToChurch(administrator.context.request, church, member);
            await publishAssignments(administrator.context.request, church, personId, ["2028-11-04"]);
            await waitForUnread(member.context.request, 1);
            const page = await member.context.newPage();
            await page.goto("/settings");
            await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
            await expect(page.getByRole("menu")).toBeVisible();
            expect(summarize((await scan(page)).violations), "notification bell").toEqual([]);
        } finally {
            await Promise.all([administrator.context.close(), member.context.close()]);
        }
    });
}

for (const colorScheme of ["light", "dark"] as const) {
    test(`a Response link page has no WCAG violations (${colorScheme})`, async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const visitor = await browser.newContext({ baseURL, colorScheme, storageState: { cookies: [], origins: [] } });
        try {
            const base = `/api/v1/churches/${church.id}`;
            const email = `a11y-respond-${unique()}@example.com`;
            const person = await (await api.post(`${base}/persons`, { data: { name: "Ruth Mwangi", email } })).json();
            const { services } = await publishAssignments(api, church, person.id, ["2028-11-04"]);
            const { Text } = await waitForEmail(email);
            const link = Text.match(/https?:\/\/\S+\/respond\/\S+/)![0];
            const page = await visitor.newPage();
            await page.goto(link);
            await expect(page.getByRole("heading", { level: 1, name: "Your Assignment" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "Response link").toEqual([]);
            await page.getByRole("button", { name: "Decline" }).click();
            await expect(page.getByRole("alertdialog")).toBeVisible();
            expect(summarize((await scan(page)).violations), "decline dialog").toEqual([]);
            await page.keyboard.press("Escape");

            expect((await api.post(`${base}/services/${services[0].id}/cancel`)).ok()).toBe(true);
            await page.reload();
            await expect(page.getByRole("heading", { level: 1, name: "This Assignment no longer applies" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "no longer applies").toEqual([]);
        } finally {
            await Promise.all([administrator.context.close(), visitor.close()]);
        }
    });

    test(`the stop reminders page has no WCAG violations (${colorScheme})`, async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const visitor = await browser.newContext({ baseURL, colorScheme, storageState: { cookies: [], origins: [] } });
        try {
            const person = await (
                await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
                    data: { name: "Ruth Mwangi", email: `a11y-stop-${unique()}@example.com` },
                })
            ).json();
            const page = await visitor.newPage();
            await page.goto(`/stop-reminders/${await stopRemindersToken(person.id)}`);
            await expect(page.getByRole("heading", { level: 1, name: "Stop reminders" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "stop reminders").toEqual([]);
            await page.getByRole("button", { name: "Stop reminders" }).click();
            await expect(page.getByRole("status")).toHaveText(/Reminders are off/);
            expect(summarize((await scan(page)).violations), "reminders stopped").toEqual([]);
            await page.goto(`/stop-reminders/${person.id}.forged`);
            await expect(page.getByText("This link is not valid")).toBeVisible();
            expect(summarize((await scan(page)).violations), "invalid stop link").toEqual([]);
        } finally {
            await Promise.all([administrator.context.close(), visitor.close()]);
        }
    });

    test(`Swaps split view and inline Composer have no WCAG violations (${colorScheme})`, async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const alice = await newUserContext(browser, baseURL!, { colorScheme }, "Alice A11y");
        const bob = await newUserContext(browser, baseURL!, { colorScheme }, "Bob A11y");
        try {
            expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
            const aliceId = await linkToChurch(api, church, alice);
            const bobId = await linkToChurch(api, church, bob);
            const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
            const posId = `implicit:${sound.id}`;
            expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId: bobId } })).status()).toBe(201);
            const makePublished = async (name: string, localDate: string, personId: string) => {
                const svc = await (
                    await api.post(`${base}/services`, {
                        data: {
                            name,
                            localDate,
                            startTime: "09:00",
                            endTime: "11:00",
                            endsNextDay: false,
                            ministries: [{ ministryId: sound.id, positions: [{ positionId: posId }] }],
                        },
                    })
                ).json();
                expect(
                    (
                        await api.post(`${base}/schedules/${svc.id}/${sound.id}/assignments`, { data: { personId, positionId: posId } })
                    ).status(),
                ).toBe(201);
                const pub = await (await api.post(`${base}/schedules/${svc.id}/${sound.id}/publish`)).json();
                return { schedule: pub, assignmentId: pub.positions[0].assignments[0].id as string };
            };
            const s1 = await makePublished("Sabbath 1", "2029-07-07", aliceId);
            const s2 = await makePublished("Sabbath 2", "2029-07-14", bobId);
            const s3 = await makePublished("Sabbath 3", "2029-07-21", aliceId);
            expect(
                (
                    await bob.context.request.post("/api/v1/me/unavailabilities", { data: { kind: "dates", startDate: "2029-07-07" } })
                ).status(),
            ).toBe(201);
            expect(
                (
                    await alice.context.request.post(`${base}/swaps`, {
                        data: {
                            kind: "swap",
                            requesterAssignmentId: s1.assignmentId,
                            requesterSchedulePublishedAt: s1.schedule.publishedAt,
                            targetAssignmentId: s2.assignmentId,
                            targetSchedulePublishedAt: s2.schedule.publishedAt,
                            reason: "Family trip",
                        },
                    })
                ).status(),
            ).toBe(201);
            const bobPage = await bob.context.newPage();
            await bobPage.goto(`/${church.slug}`);
            await expect(bobPage.getByRole("region", { name: "Swaps and handovers awaiting your answer" })).toBeVisible();
            expect(summarize((await scan(bobPage)).violations), "Church Home with inline received Swap").toEqual([]);
            await bobPage.goto(`/${church.slug}/swaps`);
            await expect(bobPage.getByText("Your conflicts for this Service")).toBeVisible();
            expect(summarize((await scan(bobPage)).violations), "Swaps split view with Conflict and action bar").toEqual([]);
            const adminSwapsPage = await administrator.context.newPage();
            await adminSwapsPage.goto(`/${church.slug}/swaps?scope=church`);
            await expect(adminSwapsPage.getByText("Read-only (leadership)")).toBeVisible();
            expect(summarize((await scan(adminSwapsPage)).violations), "Swaps leadership view with scope switch").toEqual([]);
            const page = await alice.context.newPage();
            await page.goto(`/${church.slug}/swaps`);
            await expect(page.getByRole("heading", { level: 2, name: "Alice A11y → Bob A11y" })).toBeVisible();
            expect(summarize((await scan(page)).violations), "Swaps split view").toEqual([]);
            await page.getByRole("button", { name: "New request" }).click();
            await expect(page.getByRole("heading", { level: 1, name: "New Swap or Handover request" })).toBeVisible();
            await page.getByRole("button", { name: "Handover", exact: true }).click();
            await expect(page.getByRole("button", { name: "Bob A11y", exact: true })).toBeVisible();
            expect(summarize((await scan(page)).violations), "Swaps inline Composer").toEqual([]);
            void s3;
        } finally {
            await Promise.all([administrator.context.close(), alice.context.close(), bob.context.close()]);
        }
    });
}

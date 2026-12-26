import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, createChurchRunBy, linkToChurch, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { publishAssignments, waitForUnread } from "../setup/notifications";
import { stopRemindersToken } from "../setup/reminders";
import { newUserContext } from "../setup/users";

// Automated WCAG 2.2 AA checks (axe-core) on every screen, light and dark. Automated tools catch roughly a third
// of accessibility problems — keyboard and screen-reader checks by a person are still needed.

const signedInPages = [
    "/",
    "/churches",
    "/churches/whatsapp-settings",
    "/churches/ai",
    "/churches/ai/usage",
    "/users",
    "/api-keys",
    "/history",
    "/audit-log",
    "/settings",
    "/settings/churches",
    "/settings/export",
    "/settings/assistant",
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
    "/consent-management/invalid/data",
    "/respond/invalid",
    "/whatsapp-opt-out/invalid",
    "/whatsapp-action/invalid",
];

/** A Church with the Ministry "Music". The shared admin only reads a Church it doesn't run: a new login runs this one, with every action offered. */
async function churchRunByItsLeader(request: APIRequestContext, browser: Browser, baseURL: string, colorScheme: "light" | "dark") {
    const { context, user } = await newUserContext(browser, baseURL, { colorScheme });
    const church = await createChurchRunBy(request, { context, user });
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
    return {
        ...{ church, context, ministry, me },
        page: await context.newPage(),
        /** Deleting the Church deletes its endpoints too */
        close: async () => {
            await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
            await context.close();
        },
    };
}

/** Opens each address in turn and scans it. */
async function expectPagesAccessible(page: Page, paths: string[]) {
    for (const path of paths) {
        await page.goto(path);
        // With the Person dialog open the page behind it leaves the accessibility tree (its h1 included): wait
        // for the dialog's tab itself, so the scan covers the open dialog rather than the list before it opens
        if (path.includes("person=")) await expect(page.getByRole("dialog").getByRole("tabpanel")).toBeVisible();
        else await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expectAccessible(page, { label: path });
    }
}

for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${colorScheme} theme`, () => {
        test.use({ colorScheme });

        for (const path of signedInPages) {
            test(`${path} has no WCAG violations`, async ({ page }) => {
                await page.goto(path);
                await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
                // A best practice the WCAG scan leaves out: screen readers jump to one main landmark
                await expect(page.getByRole("main")).toHaveCount(1);
                await expectAccessible(page);
            });
        }

        test("notification channel preferences have no WCAG violations", async ({ page }) => {
            await page.goto("/settings");
            await page.getByRole("tab", { name: "Notification channels" }).click();
            await expect(page.getByRole("tabpanel", { name: "Notification channels" })).toBeVisible();
            await expectAccessible(page);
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
                await expectAccessible(page, { label: path });
            }
        });

        test("a Church's Home, settings and webhooks, as its administrator, have no WCAG violations", async ({
            request,
            browser,
            baseURL,
        }) => {
            const { church, context, page, close } = await churchRunByItsLeader(request, browser, baseURL!, colorScheme);
            const created = await context.request.post(`/api/v1/churches/${church.id}/webhooks`, {
                data: { url: "https://example.com/a11y", events: ["church.updated"] },
            });
            const endpoint = await created.json();
            await expectPagesAccessible(page, [
                // Its administrator's Home shows the privacy setup card, and the settings the editable Privacy section
                `/${church.slug}`,
                `/${church.slug}/settings`,
                `/${church.slug}/webhooks`,
                `/${church.slug}/webhooks/${endpoint.id}`,
                `/${church.slug}/delivery-log`,
                `/settings/churches/${church.id}`,
                // Without assistant acceptance: the way to My assistant (the chat itself is scanned in assistant.spec.ts)
                `/${church.slug}/chat`,
            ]);
            await page.goto(`/${church.slug}/settings`);
            await page.getByRole("tab", { name: "WhatsApp" }).click();
            await expect(page.getByRole("tabpanel", { name: "WhatsApp" })).toBeVisible();
            await expectAccessible(page, { label: "WhatsApp settings" });
            await page.getByRole("tab", { name: "Export" }).click();
            await expect(page.getByRole("tabpanel", { name: "Export" })).toBeVisible();
            await expectAccessible(page, { label: "Church export" });
            await close();
        });

        test("a Church's Reports, Services, Schedules and Swaps, as its administrator, have no WCAG violations", async ({
            request,
            browser,
            baseURL,
        }) => {
            const { church, page, close } = await churchRunByItsLeader(request, browser, baseURL!, colorScheme);
            await expectPagesAccessible(page, [
                `/${church.slug}/reports/schedules`,
                `/${church.slug}/reports/participation`,
                `/${church.slug}/reports/frequency`,
                `/${church.slug}/reports/swaps`,
                `/${church.slug}/services`,
                `/${church.slug}/schedules`,
                `/${church.slug}/swaps`,
            ]);
            await close();
        });

        test("a Church's Ministries, People and Privacy notice, as its administrator, have no WCAG violations", async ({
            request,
            browser,
            baseURL,
        }) => {
            const { church, ministry, me, page, close } = await churchRunByItsLeader(request, browser, baseURL!, colorScheme);
            await expectPagesAccessible(page, [
                `/${church.slug}/ministries`,
                `/${church.slug}/ministries/${ministry.id}`,
                `/${church.slug}/people`,
                `/${church.slug}/people/${me.personId}/export`,
                // The Person dialog open over the list
                `/${church.slug}/people?person=${me.personId}&tab=data`,
                `/${church.slug}/people?person=${me.personId}&tab=privacy`,
                `/${church.slug}/people?person=${me.personId}&tab=access`,
                `/${church.slug}/people?person=${me.personId}&tab=unavailability`,
                // The Privacy notice's draft in its editor
                `/${church.slug}/privacy-notice`,
            ]);
            await page.goto(`/${church.slug}/ministries/${ministry.id}`);
            await page.getByRole("button", { name: "New Position" }).click();
            await expect(page.getByRole("dialog", { name: "New Position" })).toBeVisible();
            await expectAccessible(page, { label: "new Position" });
            await close();
        });

        test("a Church's Services and their dialogs, as its administrator, have no WCAG violations", async ({
            request,
            browser,
            baseURL,
        }) => {
            const { church, context, ministry, page, close } = await churchRunByItsLeader(request, browser, baseURL!, colorScheme);
            await page.goto(`/${church.slug}/services`);
            await page.getByRole("button", { name: "New weekly series" }).click();
            const newSeries = page.getByRole("dialog", { name: "New weekly series" });
            await expect(newSeries).toBeVisible();
            await expectAccessible(page, { label: "new weekly Service series" });
            await page.keyboard.press("Escape");
            await expect(newSeries).toBeHidden();
            await page.getByRole("button", { name: "New Service" }).click();
            await expect(page.getByRole("dialog", { name: "New Service" })).toBeVisible();
            await expectAccessible(page, { label: "new Service" });
            await context.request.patch(`/api/v1/churches/${church.id}`, { data: { timeZone: "America/New_York" } });
            const pending = await context.request.post(`/api/v1/churches/${church.id}/services`, {
                data: { name: "Early worship", localDate: "2027-11-07", startTime: "01:15", endTime: "02:30", endsNextDay: false },
            });
            expect(pending.status()).toBe(201);
            await page.goto(`/${church.slug}/services?month=2027-11`);
            await page.getByRole("button", { name: "Resolve time" }).click();
            await expect(page.getByRole("dialog", { name: "Resolve time for Early worship" })).toBeVisible();
            await expectAccessible(page, { label: "resolve Service time" });
            await page.keyboard.press("Escape");
            await page.getByRole("button", { name: "Edit Early worship", exact: true }).click();
            await expect(page.getByRole("dialog", { name: "Edit Early worship" })).toBeVisible();
            await expectAccessible(page, { label: "edit Service" });
            await page.keyboard.press("Escape");
            for (const action of ["Cancel Service", "Delete Service"]) {
                await page.getByRole("button", { name: action }).click();
                const confirmation = page.getByRole("alertdialog");
                await expect(confirmation).toBeVisible();
                await expectAccessible(page, { label: action });
                await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
                await expect(confirmation).toBeHidden();
            }
            await page.goto(`/${church.slug}/services?month=2027-11`);
            const { id: serviceId } = await pending.json();
            expect((await context.request.post(`/api/v1/churches/${church.id}/services/${serviceId}/cancel`)).status()).toBe(200);
            await page.reload();
            await page.getByRole("button", { name: "Reopen Service" }).click();
            await expect(page.getByRole("alertdialog")).toBeVisible();
            await expectAccessible(page, { label: "reopen Service" });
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
            await seriesRegion.getByRole("button", { name: "Edit Weekly worship", exact: true }).click();
            await expect(page.getByRole("dialog", { name: "Edit Weekly worship" })).toBeVisible();
            await expectAccessible(page, { label: "edit Service series" });
            await page.keyboard.press("Escape");
            await seriesRegion.getByRole("button", { name: "Pause Weekly worship", exact: true }).click();
            await expect(page.getByRole("dialog", { name: "Pause Weekly worship" })).toBeVisible();
            await expectAccessible(page, { label: "pause Service series" });
            await page.keyboard.press("Escape");
            expect(
                (
                    await context.request.post(`/api/v1/churches/${church.id}/service-series/${seriesId}/pause`, {
                        data: { pauseDate: "2028-01-08" },
                    })
                ).status(),
            ).toBe(200);
            await page.reload();
            await expectAccessible(page, { label: "paused Service series" });
            await seriesRegion.getByRole("button", { name: "Resume Weekly worship", exact: true }).click();
            await expect(page.getByRole("dialog", { name: "Resume Weekly worship" })).toBeVisible();
            await expectAccessible(page, { label: "resume Service series" });
            await page.keyboard.press("Escape");
            await page.goto(`/${church.slug}/ministries`);
            await page.getByRole("button", { name: "Actions for Music" }).click();
            await page.getByRole("menuitem", { name: "Delete" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Delete Ministry" }).click();
            await expect(page.getByRole("dialog", { name: "Cannot delete Music" })).toBeVisible();
            await expectAccessible(page, { label: "blocked Ministry deletion" });
            await page.keyboard.press("Escape");
            await close();
        });

        test("a Church's Schedules and their dialogs, as its administrator, have no WCAG violations", async ({
            request,
            browser,
            baseURL,
        }) => {
            const { church, context, ministry, me, page, close } = await churchRunByItsLeader(request, browser, baseURL!, colorScheme);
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
            await page.goto(`/${church.slug}/schedules/${plannedService.id}`);
            await expect(page.getByRole("heading", { name: "No Schedules published for this Service yet" })).toBeVisible();
            await expectAccessible(page, { label: "Unified Schedule with nothing published" });
            await page.goto(`/${church.slug}/schedules/${plannedService.id}/${ministry.id}`);
            await expect(page.getByRole("heading", { name: "Music" })).toBeVisible();
            await expectAccessible(page, { label: "Schedule editor" });
            await page.getByRole("button", { name: "Add person" }).click();
            const schedulePicker = page.getByRole("dialog", { name: "Add person" });
            await expect(schedulePicker.getByRole("button", { name: /^Add / }).first()).toBeVisible();
            // The picker searches as it opens (aria-busy, which expectAccessible waits out) and its buttons fade back from disabled
            await expect(schedulePicker.getByRole("button", { name: /^Add / }).first()).toBeEnabled();
            await expectAccessible(page, { label: "Schedule Person picker" });
            await page.keyboard.press("Escape");
            const draft = await context.request.patch(`/api/v1/churches/${church.id}/schedules/${plannedService.id}/${ministry.id}`, {
                data: { positionId: `implicit:${ministry.id}`, targetOverride: 2 },
            });
            expect(draft.ok()).toBe(true);
            await page.reload();
            await page.getByRole("button", { name: "Discard Draft" }).click();
            const discard = page.getByRole("alertdialog");
            await expect(discard).toBeVisible();
            await expectAccessible(page, { label: "Discard Schedule Draft" });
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
            await expectAccessible(page, { label: "Schedule editor with a Conflict" });
            await page.getByRole("button", { name: "Publish Schedule" }).click();
            const publishConfirm = page.getByRole("alertdialog");
            await expect(publishConfirm).toBeVisible();
            await expectAccessible(page, { label: "Publish Schedule confirmation" });
            await publishConfirm.getByRole("button", { name: "Publish Schedule" }).click();
            await expect(page.getByText("Published", { exact: true })).toBeVisible();
            await page.reload();
            await expect(page.getByText("Published", { exact: true })).toBeVisible();
            await expectAccessible(page, { label: "Published Schedule" });
            await page.goto(`/${church.slug}/schedules/${plannedService.id}`);
            await expect(page.getByRole("region", { name: "Music" })).toBeVisible();
            await expect(page.getByRole("region", { name: "Notice board" })).toBeVisible();
            await expectAccessible(page, { label: "Unified Schedule" });
            await page.goto(`/${church.slug}/schedules/${plannedService.id}/${ministry.id}`);
            await page.getByRole("button", { name: "Decline" }).click();
            const declineConfirm = page.getByRole("alertdialog");
            await expect(declineConfirm).toBeVisible();
            await expectAccessible(page, { label: "Decline Assignment confirmation" });
            await declineConfirm.getByRole("button", { name: "Cancel", exact: true }).click();
            await expect(declineConfirm).toBeHidden();
            await page.getByRole("button", { name: "Remove Schedule" }).click();
            const removeScheduleConfirm = page.getByRole("alertdialog");
            await expect(removeScheduleConfirm).toBeVisible();
            await expectAccessible(page, { label: "Remove published Schedule confirmation" });
            await removeScheduleConfirm.getByRole("button", { name: "Cancel", exact: true }).click();
            await expect(removeScheduleConfirm).toBeHidden();
            await page.goto(`/${church.slug}`);
            await expect(page.getByRole("region", { name: "Your upcoming Assignments" })).toBeVisible();
            await expect(page.getByText("You are unavailable then")).toBeVisible();
            await expectAccessible(page, { label: "Home with upcoming Assignments" });
            await page.goto(`/${church.slug}/schedules?month=2028-11`);
            await page.getByRole("button", { name: "Publish month" }).click();
            const publishMonthDialog = page.getByRole("dialog");
            await expect(publishMonthDialog.getByText("Ready to publish (0)")).toBeVisible();
            await expectAccessible(page, { label: "Publish month preview" });
            await page.keyboard.press("Escape");
            await expect(publishMonthDialog).toBeHidden();
            await page.getByRole("button", { name: "Notice board" }).click();
            const noticeBoard = page.getByRole("dialog", { name: /^Notice board/ });
            await expect(noticeBoard.getByRole("button", { name: "Download PDF" })).toBeVisible();
            await expectAccessible(page, { label: "Notice board dialog" });
            await noticeBoard.getByRole("combobox", { name: "What to print" }).click();
            await expect(page.getByRole("option", { name: "Every Service of the month" })).toBeVisible();
            await expectAccessible(page, { label: "Notice board dialog, choosing what to print" });
            await page.keyboard.press("Escape");
            await expect(page.getByRole("listbox")).toBeHidden();
            await page.keyboard.press("Escape");
            await expect(noticeBoard).toBeHidden();
            await close();
        });

        test("a Church's published Privacy notice has no WCAG violations", async ({ request, browser, baseURL }) => {
            const { church, context, page, close } = await churchRunByItsLeader(request, browser, baseURL!, colorScheme);
            // Published: the notice with its versions, and the public page anyone reads
            await context.request.patch(`/api/v1/churches/${church.id}`, {
                data: { dataProtectionContact: { name: "Church secretary", email: "secretary@example.com", phone: "+254712345678" } },
            });
            expect((await context.request.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: {} })).status()).toBe(201);
            await page.goto(`/${church.slug}/privacy-notice`);
            await expect(page.getByText("Published versions")).toBeVisible();
            await expectAccessible(page, { label: "privacy-notice published" });
            await page.getByRole("button", { name: "Read version 1" }).click();
            await expect(page.getByRole("dialog", { name: "Version 1" })).toBeVisible();
            await expectAccessible(page, { label: "privacy-notice version" });
            const anonymous = await browser.newContext({ storageState: { cookies: [], origins: [] }, colorScheme });
            const reader = await anonymous.newPage();
            await reader.goto(`/${church.slug}/privacy`);
            await expect(reader.getByRole("heading", { level: 1 })).toBeVisible();
            await expectAccessible(reader, { label: "public privacy" });
            await anonymous.close();
            await close();
        });

        test("Church assistant access has no WCAG violations", async ({ request, browser, baseURL }) => {
            const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
            try {
                const page = await administrator.context.newPage();
                await page.goto("/" + church.slug + "/assistant");
                await expect(page.getByRole("heading", { level: 1, name: "Church assistant" })).toBeVisible();
                await expectAccessible(page, { colorSchemes: [colorScheme] });
                await page.goto("/" + church.slug + "/assistant/usage");
                await expect(page.getByRole("heading", { level: 1, name: "Assistant usage and costs" })).toBeVisible();
                await expectAccessible(page, { colorSchemes: [colorScheme], label: "assistant usage" });
            } finally {
                await administrator.context.close();
            }
        });

        test("a delegated editor's Church knowledge has no WCAG violations", async ({ request, browser, baseURL }) => {
            const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
            const editor = await newUserContext(browser, baseURL!, { colorScheme });
            try {
                const api = administrator.context.request;
                const root = `/api/v1/churches/${church.id}/assistant/knowledge`;
                const category = await (await api.post(root + "/categories", { data: { title: "Youth" } })).json();
                const personId = await linkToChurch(api, church, editor);
                expect(
                    (await api.post(root + "/delegates", { data: { categoryId: category.id, personId, mode: "approval" } })).status(),
                ).toBe(201);
                const page = await editor.context.newPage();
                await page.goto(`/${church.slug}/knowledge`);
                await expect(page.getByRole("heading", { level: 1, name: "Knowledge" })).toBeVisible();
                await expectAccessible(page, { colorSchemes: [colorScheme] });
            } finally {
                await editor.context.close();
                await administrator.context.close();
            }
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
            await expectAccessible(page);
            await context.close();
        });

        test.describe("signed out", () => {
            test.use({ storageState: { cookies: [], origins: [] } });

            for (const path of signedOutPages) {
                test(`${path} has no WCAG violations`, async ({ page }) => {
                    await page.goto(path);
                    await expect(page.getByRole("button").or(page.getByRole("link")).first()).toBeVisible();
                    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
                    await expectAccessible(page);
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
            await expectAccessible(page, { label: "Unavailability card" });
            await page.getByRole("button", { name: "Edit Every Wednesday · 7:00 PM–9:00 PM" }).click();
            await expect(page.getByRole("dialog", { name: "Edit Unavailability" })).toBeVisible();
            await expectAccessible(page, { label: "Unavailability form" });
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
            const card = page.locator("[data-slot=card]").filter({ has: page.getByText("When I can’t serve", { exact: true }) });
            await card.getByRole("button", { name: "Add" }).click();
            await page.getByRole("dialog").getByLabel("First day").fill("2030-03-14");
            await page.getByRole("dialog").getByLabel("Last day (optional)").fill("2030-03-15");
            await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
            const offer = page.getByRole("dialog", { name: "You are scheduled at these times" });
            await expect(offer.getByRole("checkbox")).toHaveCount(2);
            await expectAccessible(page, { label: "offer to decline" });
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
            await expectAccessible(page, { label: "notification bell" });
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
            await expectAccessible(page, { label: "Response link" });
            await page.getByRole("button", { name: "Decline" }).click();
            await expect(page.getByRole("alertdialog")).toBeVisible();
            await expectAccessible(page, { label: "decline dialog" });
            await page.keyboard.press("Escape");

            expect((await api.post(`${base}/services/${services[0].id}/cancel`)).ok()).toBe(true);
            await page.reload();
            await expect(page.getByRole("heading", { level: 1, name: "This Assignment no longer applies" })).toBeVisible();
            await expectAccessible(page, { label: "no longer applies" });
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
            await expectAccessible(page, { label: "stop reminders" });
            await page.getByRole("button", { name: "Stop reminders" }).click();
            await expect(page.getByRole("heading", { level: 1, name: "Reminders are off" })).toBeFocused();
            await expectAccessible(page, { label: "reminders stopped" });
            await page.goto(`/stop-reminders/${person.id}.forged`);
            await expect(page.getByText("This link is not valid")).toBeVisible();
            await expectAccessible(page, { label: "invalid stop link" });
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
            await expectAccessible(bobPage, { label: "Church Home with inline received Swap" });
            await bobPage.goto(`/${church.slug}/swaps`);
            await expect(bobPage.getByText("Your conflicts for this Service")).toBeVisible();
            await expectAccessible(bobPage, { label: "Swaps split view with Conflict and action bar" });
            const adminSwapsPage = await administrator.context.newPage();
            await adminSwapsPage.goto(`/${church.slug}/swaps?scope=church`);
            await expect(adminSwapsPage.getByText("Read-only (leadership)")).toBeVisible();
            await expectAccessible(adminSwapsPage, { label: "Swaps leadership view with scope switch" });
            const page = await alice.context.newPage();
            await page.goto(`/${church.slug}/swaps`);
            await expect(page.getByRole("heading", { level: 2, name: "Alice A11y → Bob A11y" })).toBeVisible();
            await expectAccessible(page, { label: "Swaps split view" });
            await page.getByRole("link", { name: "New request" }).click();
            await expect(page.getByRole("heading", { level: 1, name: "New Swap or Handover request" })).toBeVisible();
            await page.getByRole("button", { name: "Handover", exact: true }).click();
            await expect(page.getByRole("button", { name: "Bob A11y", exact: true })).toBeVisible();
            await expectAccessible(page, { label: "Swaps inline Composer" });
            void s3;
        } finally {
            await Promise.all([administrator.context.close(), alice.context.close(), bob.context.close()]);
        }
    });
}

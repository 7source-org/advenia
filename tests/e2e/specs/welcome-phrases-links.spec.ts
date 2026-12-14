import { type APIRequestContext, type Page, expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { publishAssignments } from "../setup/notifications";
import { stopRemindersToken, whatsAppActionTokens, whatsAppOptOutToken } from "../setup/reminders";
import { expectPhraseOf, phraseOf } from "../setup/welcome-phrases";

// The Welcome phrase on the pages opened without a login: access, and the links of messages
const signedOut = { storageState: { cookies: [], origins: [] } };

const colorSchemes = ["light", "dark"] as const;

test.describe("on the access pages", () => {
    test.use(signedOut);

    for (const path of ["/sign-in", "/sign-up", "/forgot-password", "/reset-password?token=a-token", "/two-factor"]) {
        test(`${path} has one under the card, on a phone and on a computer`, async ({ page }) => {
            for (const viewport of [
                { width: 1280, height: 900 },
                { width: 320, height: 640 },
            ]) {
                await page.setViewportSize(viewport);
                await page.goto(path);
                await expectPhraseOf(page, "access");
                const card = (await page.locator("[data-slot='card']").boundingBox())!;
                const phrase = (await phraseOf(page).boundingBox())!;
                expect(phrase.y).toBeGreaterThanOrEqual(card.y + card.height);
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            }
            await expectAccessible(page, { colorSchemes });
        });
    }

    test("comes in the language of the page", async ({ page }) => {
        await page.goto("/sign-in");
        await page.getByRole("button", { name: "Change language" }).click();
        await page.getByRole("menuitemradio", { name: "Português (Brasil)" }).click();

        await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
        await expectPhraseOf(page, "access", { language: "pt-BR" });
    });

    test("leaves a password reset link that is not valid with its explanation alone", async ({ page }) => {
        for (const path of ["/reset-password", "/reset-password?error=INVALID_TOKEN"]) {
            await page.goto(path);
            await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();
            await expect(phraseOf(page)).toHaveCount(0);
        }

        // Only the answer tells that this one is not
        await page.goto("/reset-password?token=not-a-token");
        await page.getByLabel("New password", { exact: true }).fill("a-long-password");
        await page.getByLabel("Confirm password", { exact: true }).fill("a-long-password");
        await page.getByRole("button", { name: "Save password" }).click();
        await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();
        await expect(phraseOf(page)).toHaveCount(0);
    });

    test("does not change by itself on a first visit, when the browser reports its time zone", async ({ browser, baseURL, request }) => {
        const phraseIn = async (timeZone: string) => {
            const { phrases } = await (await request.get(`/api/v1/welcome-phrases?language=en&timeZone=${timeZone}`)).json();
            return phrases.find(({ subject }: { subject: string }) => subject === "access").phrase as string;
        };
        // A zone with another phrase than the Instance's: in the 24 hours of the world there always is one
        const instance = await phraseIn("UTC");
        let timezoneId = "";
        for (const zone of [
            "Asia/Tokyo",
            "America/Los_Angeles",
            "Asia/Karachi",
            "America/Sao_Paulo",
            "Pacific/Auckland",
            "Pacific/Honolulu",
        ])
            if (!timezoneId && (await phraseIn(zone)) !== instance) timezoneId = zone;
        expect(timezoneId).not.toBe("");

        const context = await browser.newContext({ baseURL, timezoneId, locale: "en-US", ...signedOut });
        const page = await context.newPage();
        const title = "Sign in";
        // The refresh that follows the browser's time zone brings another title, to tell when it is in
        await page.route(/\/sign-in\?.*_rsc=/, async (route) => {
            const response = await route.fetch();
            await route.fulfill({ response, body: (await response.text()).replaceAll(title, "Refreshed") });
        });
        await page.goto("/sign-in");
        await expect(page).toHaveTitle(/Refreshed/);
        await expectPhraseOf(page, "access", { timeZone: "UTC" });

        await page.goto("/sign-in");
        await expectPhraseOf(page, "access", { timeZone: timezoneId });
        await context.close();
    });
});

/** A Person without a login who reads Spanish, on a published Schedule per date; the links of their e-mail. */
async function assignedReader(api: APIRequestContext, church: { id: string; name: string }, dates: string[]) {
    const base = `/api/v1/churches/${church.id}`;
    const email = `welcome-${unique()}@example.com`;
    const person = await (await api.post(`${base}/persons`, { data: { name: "Lucía Pérez", email, language: "es-419" } })).json();
    const { services } = await publishAssignments(api, church, person.id, dates);
    const last = new RegExp(`${Number(dates.at(-1)!.slice(-2))} de noviembre`, "i");
    const { Text } = await waitForEmail(email, { subject: new RegExp(`^${church.name}`), text: last });
    const links = [...Text.matchAll(/https?:\/\/\S+\/respond\/[\w.-]+/g)].map(([url]) => url);
    expect(links).toHaveLength(dates.length);
    return { base, person, services, links };
}

test("a Response link has one only with the thanks, right after confirming, in the Person's language", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const visitor = await browser.newContext({ baseURL, ...signedOut });
    const page = await visitor.newPage();
    try {
        const { base, services, links } = await assignedReader(administrator.context.request, church, [
            "2028-11-04",
            "2028-11-11",
            "2028-11-18",
        ]);
        const [confirmed, declined, cancelled] = links;

        await page.goto(confirmed!);
        await expect(page.getByRole("button", { name: "Confirmar" })).toBeVisible();
        await expect(phraseOf(page)).toHaveCount(0);

        await page.getByRole("button", { name: "Confirmar" }).click();
        await expect(page.getByRole("status")).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("lang", "en");
        await expectPhraseOf(page, "schedules", { language: "es-419" });
        await expect(page.locator("[data-slot='card']").locator("[data-slot='welcome-phrase']")).toHaveCount(1);
        await expect(page.locator("[lang='es-419']").locator("[data-slot='welcome-phrase']")).toHaveCount(1);
        await expectAccessible(page, { colorSchemes });

        // Opened again, already confirmed
        await page.goto(confirmed!);
        await expect(page.getByRole("button", { name: "Rechazar" })).toBeVisible();
        await expect(phraseOf(page)).toHaveCount(0);

        await page.goto(declined!);
        await page.getByRole("button", { name: "Rechazar" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Rechazar" }).click();
        await expect(page.getByRole("status")).toBeVisible();
        await expect(phraseOf(page)).toHaveCount(0);

        // Open while its Service is cancelled: the confirmation is refused, and the link no longer applies
        await page.goto(cancelled!);
        expect((await administrator.context.request.post(`${base}/services/${services[2].id}/cancel`)).ok()).toBe(true);
        await page.getByRole("button", { name: "Confirmar" }).click();
        await expect(page.locator("[data-sonner-toast]")).toBeVisible();
        await expect(phraseOf(page)).toHaveCount(0);
        await page.reload();
        await expect(page.getByRole("button", { name: "Confirmar" })).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(phraseOf(page)).toHaveCount(0);
    } finally {
        await Promise.all([administrator.context.close(), visitor.close()]);
    }
});

test("the page of a WhatsApp button has one for a fully confirmed reminder and an accepted Swap or Handover alone", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const visitor = await browser.newContext({ baseURL, ...signedOut });
    const page = await visitor.newPage();
    try {
        const api = administrator.context.request;
        const data = { name: "Ana Souza", email: `welcome-${unique()}@example.com` };
        const registered = await api.post(`/api/v1/churches/${church.id}/persons`, { data });
        expect(registered.status()).toBe(201);
        const person = await registered.json();
        const message = (kind: string, { statuses = ["confirmed"], recipient, ...extra }: Partial<Case> = {}) => ({
            kind,
            locale: "pt-BR",
            recipient,
            content: {
                church: { name: church.name, slug: church.slug },
                assignments: statuses.map((status, index) => ({
                    assignmentId: `${kind}-${index}`,
                    service: "Culto",
                    ministry: `Louvor ${index}`,
                    position: null,
                    startsAt: "2028-11-04T12:00:00.000Z",
                    endsAt: "2028-11-04T13:30:00.000Z",
                    timeZone: "America/Sao_Paulo",
                    status,
                })),
                ...extra,
            },
        });
        type Case = { statuses: string[]; recipient: "guardian"; days: number; deadline: string; swap: object };
        const swap = (kind: "swap" | "handover") => ({ requestId: "request", kind, ministry: "Louvor", counterpart: "João" });
        const cases: [string | null, ReturnType<typeof message>][] = [
            ["schedules", message("reminder", { days: 1, statuses: ["confirmed", "confirmed", "confirmed"] })],
            [null, message("reminder", { days: 1, statuses: ["confirmed", "pending", "confirmed"] })],
            [null, message("deadlineReminder", { deadline: "2028-11-01" })],
            [null, message("assignments")],
            ["swaps", message("swapAccepted", { swap: swap("swap") })],
            ["swaps", message("swapAccepted", { swap: swap("handover"), recipient: "guardian" })],
            ...["swapRequested", "swapRefused", "swapWithdrawn", "swapVoided", "swapCompleted"].map(
                (kind): [null, ReturnType<typeof message>] => [null, message(kind, { swap: swap("swap") })],
            ),
        ];
        const tokens = await whatsAppActionTokens(
            church.id,
            person.id,
            cases.map(([, each]) => each),
        );

        for (const [index, [subject, { kind }]] of cases.entries()) {
            await test.step(`${kind}: ${subject ?? "none"}`, async () => {
                await page.goto(`/whatsapp-action/${tokens[index]}`);
                await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
                await expect(page.getByText("Louvor 0")).toBeVisible();
                const action = await (await page.request.get(`/api/v1/whatsapp-actions/${tokens[index]}`)).json();
                expect(action.welcomeSubject).toBe(subject);
                if (!subject) return expect(phraseOf(page)).toHaveCount(0);

                await expectPhraseOf(page, subject, { language: "pt-BR" });
                await expect(page.locator("[data-slot='card']").locator("[data-slot='welcome-phrase']")).toHaveCount(1);
                await expectAccessible(page, { colorSchemes });
            });
        }
    } finally {
        await Promise.all([administrator.context.close(), visitor.close()]);
    }
});

test("no other page opened without a login has one", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const visitor = await browser.newContext({ baseURL, ...signedOut });
    const page = await visitor.newPage();
    const expectNone = async (tab: Page, path: string) => {
        await tab.goto(path);
        await expect(tab.getByRole("heading", { level: 1 }).first()).toBeVisible();
        await expect(phraseOf(tab), path).toHaveCount(0);
    };
    try {
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const contact = { name: "Church secretary", email: "secretary@example.com", phone: null };
        expect((await api.patch(base, { data: { dataProtectionContact: contact } })).status()).toBe(200);
        expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).status()).toBe(201);
        const email = `none-${unique()}@example.com`;
        const person = await (await api.post(`${base}/persons`, { data: { name: "Ruth Mwangi", email } })).json();
        expect((await api.post(`${base}/persons/${person.id}/invitation`, { data: { asChurchAdministrator: false } })).ok()).toBe(true);
        const invitation = (await waitForEmail(email, { subject: /invited you to/ })).link!;
        const { url } = await (await api.post(`${base}/persons/${person.id}/consent-link`)).json();
        const consent = new URL(url).pathname;

        await expectNone(page, new URL(invitation).pathname);
        await expectNone(page, consent);
        const given = await page.request.post(`/api/v1${consent}/give`, { data: { version: 1, language: "en" } });
        expect(given.status()).toBe(200);
        const management = `/consent-management/${(await given.json()).manageToken}`;

        for (const path of [
            management,
            `${management}/data`,
            `/${church.slug}/privacy`,
            `/stop-reminders/${await stopRemindersToken(person.id)}`,
            `/whatsapp-opt-out/${await whatsAppOptOutToken(person.id)}`,
            "/invitation/not-a-link",
            "/consent/not-a-link",
            "/consent-management/not-a-link",
            "/respond/not-a-link",
            "/whatsapp-action/not-a-link",
            "/stop-reminders/not-a-link",
            "/whatsapp-opt-out/not-a-link",
            "/api-docs",
        ])
            await expectNone(page, path);
    } finally {
        await Promise.all([administrator.context.close(), visitor.close()]);
    }
});

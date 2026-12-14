import { type Page, expect, test } from "@playwright/test";
import { TRANSLATIONS } from "../../../src/features/welcome-phrases/verses";
import { createReadKey } from "../setup/api-keys";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

const SUBJECTS = ["home", "access", "schedules", "services", "ministries", "people", "swaps", "administration"];

test.describe("the Welcome phrases API", () => {
    test.describe("without a login", () => {
        test.use({ storageState: { cookies: [], origins: [] } });

        test("answers one phrase for each subject, with its verse, until the next part of the day", async ({ request }) => {
            const response = await request.get("/api/v1/welcome-phrases?language=pt-BR&timeZone=America/Sao_Paulo");
            const body = await response.json();

            expect(response.status()).toBe(200);
            expect(body.language).toBe("pt-BR");
            expect(body.phrases.map(({ subject }: { subject: string }) => subject)).toEqual(SUBJECTS);
            for (const phrase of body.phrases) {
                expect(phrase).toEqual({
                    subject: expect.any(String),
                    phrase: expect.stringMatching(/\S/),
                    emoji: expect.stringMatching(/^\p{Extended_Pictographic}/u),
                    verse: expect.stringMatching(/\S/),
                    reference: expect.stringMatching(/ \d+:\d+/),
                    translation: "ARA",
                });
            }
            const untilNext = new Date(body.validUntil).getTime() - Date.now();
            expect(untilNext).toBeGreaterThan(-60_000);
            expect(untilNext).toBeLessThanOrEqual(11 * 3_600_000);
            // 05:00, 12:00 or 18:00 in São Paulo
            expect(body.validUntil).toMatch(/T(08|15|21):00:00\.000Z$/);
        });

        test("uses the language the device asks for, else the Instance's default", async ({ request }) => {
            const language = async (acceptLanguage: string) =>
                (await (await request.get("/api/v1/welcome-phrases", { headers: { "accept-language": acceptLanguage } })).json()).language;

            expect(await language("es-MX,en;q=0.5")).toBe("es-419");
            expect(await language("fr-FR")).toBe("en");
        });

        for (const query of ["language=fr", "language=pt", "timeZone=Mars/Olympus", "timeZone=%2B03:00"]) {
            test(`refuses ${query}`, async ({ request }) => {
                const response = await request.get(`/api/v1/welcome-phrases?${query}`);

                expect(response.status()).toBe(400);
                expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
            });
        }

        test("refuses an API key that isn't valid instead of answering as anonymous", async ({ request }) => {
            const response = await request.get("/api/v1/welcome-phrases", { headers: { "x-api-key": "sk_not-a-real-key" } });

            expect(response.status()).toBe(401);
        });

        test("is documented as public, with the subject of each screen and those without a phrase", async ({ request }) => {
            const operation = (await (await request.get("/api/docs")).json()).paths["/api/v1/welcome-phrases"].get;

            expect(operation.security).toEqual([]);
            for (const subject of SUBJECTS) expect(operation.description).toContain(`| \`${subject}\` |`);
            expect(operation.description).toContain("a Response link before confirming");
        });
    });

    test("follows the caller's preferences, and what the client names over them", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        await context.request.patch("/api/v1/me/preferences", { data: { locale: "es-419", timeZone: "Asia/Tokyo" } });

        const own = await (await context.request.get("/api/v1/welcome-phrases")).json();
        expect(own.language).toBe("es-419");
        // 05:00, 12:00 or 18:00 in Tokyo
        expect(own.validUntil).toMatch(/T(20|03|09):00:00\.000Z$/);

        const named = await (await context.request.get("/api/v1/welcome-phrases?language=en")).json();
        expect(named.language).toBe("en");
        expect(named.phrases[0].translation).toBe("KJV");
        await context.close();
    });
});

test.describe("the Welcome phrase on signed-in screens", () => {
    const phraseOf = (page: Page) => page.locator("[data-slot='welcome-phrase']");

    /** The screen shows the phrase the API answers for its subject, and only that one. */
    async function expectPhraseOf(page: Page, subject: string, { language = "en", timeZone = "UTC" } = {}) {
        const { phrases } = await (await page.request.get(`/api/v1/welcome-phrases?${new URLSearchParams({ language, timeZone })}`)).json();
        const { phrase, emoji, verse, reference, translation } = phrases.find((each: { subject: string }) => each.subject === subject);

        await expect(phraseOf(page)).toHaveCount(1);
        await expect(phraseOf(page).locator("p")).toHaveText([`${phrase} ${emoji}`, `${verse} ${reference} (${translation})`]);
        await expect(phraseOf(page).locator("[aria-hidden='true']")).toHaveText(emoji);
        await expect(phraseOf(page).locator("i")).toHaveText(verse);
    }

    test("speaks of what the person does on each screen", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const page = await administrator.context.newPage();

        for (const [path, subject] of [
            ["", "home"],
            ["/schedules", "schedules"],
            ["/services", "services"],
            ["/ministries", "ministries"],
            ["/people", "people"],
            ["/swaps", "swaps"],
            ["/reports/swaps", "administration"],
            ["/privacy-notice", "administration"],
        ]) {
            await page.goto(`/${church.slug}${path}`);
            await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            await expectPhraseOf(page, subject!);
        }

        // By the menu, with the frame kept: the page brings its own
        await page.getByRole("link", { name: "Schedules", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`/${church.slug}/schedules`));
        await expectPhraseOf(page, "schedules");
        await page.getByRole("link", { name: "Swaps and handovers", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`/${church.slug}/swaps`));
        await expectPhraseOf(page, "swaps");
        await administrator.context.close();
    });

    test("comes in the person's language and time zone, also for a login without a Church", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();

        // Half a day apart: at any moment, at least one of them is in another part of the day than UTC
        for (const [language, timeZone] of [
            ["en", "Pacific/Auckland"],
            ["pt-BR", "America/Sao_Paulo"],
            ["es-419", "Asia/Tokyo"],
        ] as const) {
            const changed = await context.request.patch("/api/v1/me/preferences", { data: { locale: language, timeZone } });
            expect(changed.status()).toBe(200);
            await page.goto("/");
            await expect(page.locator("html")).toHaveAttribute("lang", language);
            await expectPhraseOf(page, "home", { language, timeZone });
        }
        await context.close();
    });

    test("stays the same while the page is open, until the person's own action renders it again", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();
        await page.clock.install();
        await page.goto("/settings");
        await expectPhraseOf(page, "administration");
        const shown = await phraseOf(page).locator("p").allTextContents();

        await page.clock.fastForward("12:00:00");
        await expect(phraseOf(page).locator("p")).toHaveText(shown);

        // The language switcher renders the page again: the phrase follows
        await page.getByRole("button", { name: "Change language" }).click();
        await page.getByRole("menuitemradio", { name: "Español (Latinoamérica)" }).click();
        await expect(page.locator("html")).toHaveAttribute("lang", "es-419");
        await expectPhraseOf(page, "administration", { language: "es-419" });
        await context.close();
    });

    test("stays the same when the page refreshes by itself, as the list of Churches does while an import runs", async ({
        browser,
        baseURL,
    }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();
        await page.goto("/settings");
        await expectPhraseOf(page, "administration");
        const shown = await phraseOf(page).locator("p").allTextContents();
        const { phrases } = await (await context.request.get("/api/v1/welcome-phrases?language=en&timeZone=UTC")).json();
        const { phrase } = phrases.find(({ subject }: { subject: string }) => subject === "administration");

        // The server's clock cannot be moved: its next answer brings the phrase, and the title, of another moment
        let replaced = false;
        await page.route(/\/settings(\?|$)/, async (route) => {
            const response = await route.fetch();
            const body = await response.text();
            replaced ||= body.includes(phrase);
            await route.fulfill({
                response,
                body: body.replaceAll(phrase, "Another phrase").replaceAll('"children":"Settings"', '"children":"Settings later"'),
            });
        });
        await page.evaluate(() => (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh());

        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings later");
        expect(replaced).toBe(true);
        await expect(phraseOf(page).locator("p")).toHaveText(shown);
        await context.close();
    });

    test("is absent from My Churches, the exports of personal data and pages not found", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const { personId } = await (await administrator.context.request.get("/api/v1/me")).json();
        const page = await administrator.context.newPage();

        for (const path of [
            "/settings/churches",
            `/settings/churches/${church.id}`,
            "/settings/export",
            `/${church.slug}/people/${personId}/export`,
            `/${church.slug}/nothing-here`,
            "/users",
        ]) {
            await page.goto(path);
            await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            await expect(phraseOf(page)).toHaveCount(0);
        }
        await administrator.context.close();
    });

    test("is not repeated by a dialog", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();
        await createReadKey(page);
        await page.getByRole("button", { name: /^Revoke/ }).click();

        await expect(page.getByRole("alertdialog")).toBeVisible();
        await expect(page.getByRole("alertdialog").locator("[data-slot='welcome-phrase']")).toHaveCount(0);
        await expect(phraseOf(page)).toHaveCount(1);
        await context.close();
    });

    test("waits for the answer when Church Home asks for Consent, and is not shown to who only reads the Privacy notice", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const member = await newUserContext(browser, baseURL!);
        await linkToChurch(api, church, member);
        const contact = { name: "Church secretary", email: "secretary@example.com", phone: null };
        expect((await api.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: contact } })).status()).toBe(200);
        expect((await api.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: {} })).status()).toBe(201);

        const page = await member.context.newPage();
        await page.goto(`/${church.slug}`);
        const question = page.getByRole("region", { name: "Your consent" });
        await expect(question).toBeVisible();
        await expect(phraseOf(page)).toHaveCount(0);

        await question.getByRole("button", { name: "Consent", exact: true }).click();
        await expect(question).toBeHidden();
        await expectPhraseOf(page, "home");

        await page.goto(`/${church.slug}/privacy-notice`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(phraseOf(page)).toHaveCount(0);
        await member.context.close();
        await administrator.context.close();
    });

    test("follows the content, at the bottom of a short page, within a phone's width and out of print", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        const page = await context.newPage();

        for (const viewport of [
            { width: 1280, height: 900 },
            { width: 320, height: 640 },
        ]) {
            await page.setViewportSize(viewport);
            // Short: the phrase ends at the window's bottom, but for the page's margin
            await page.goto("/");
            const short = (await phraseOf(page).boundingBox())!;
            expect(viewport.height - (short.y + short.height)).toBeGreaterThanOrEqual(0);
            expect(viewport.height - (short.y + short.height)).toBeLessThanOrEqual(32);

            // Long: after everything else
            await page.goto("/settings");
            const long = (await phraseOf(page).boundingBox())!;
            expect(long.y).toBeGreaterThan(viewport.height);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        }

        await expect(phraseOf(page).getByRole("heading")).toHaveCount(0);
        await page.emulateMedia({ media: "print" });
        await expect(phraseOf(page)).toBeHidden();
        await context.close();
    });

    for (const colorScheme of ["light", "dark"] as const) {
        test(`fits a phone with the longest verse and reference (${colorScheme})`, async ({ browser, baseURL }) => {
            const { context } = await newUserContext(browser, baseURL!);
            const page = await context.newPage();
            await page.emulateMedia({ colorScheme });
            await page.setViewportSize({ width: 320, height: 640 });
            await page.goto("/");
            await expect(phraseOf(page)).toBeVisible();
            await page.evaluate(() => document.fonts.ready.then(() => undefined));

            for (const { abbreviation, verses } of Object.values(TRANSLATIONS)) {
                const longest = (texts: string[]) => texts.reduce((one, other) => (other.length > one.length ? other : one));
                const verse = longest(Object.values(verses).map(({ text }) => text));
                const source = `${longest(Object.values(verses).map(({ reference }) => reference))} (${abbreviation})`;
                // Written and measured in one step: React, still starting, could bring the page's own text back in between
                const fit = await phraseOf(page).evaluate(
                    (element, texts) => {
                        const [quote, where] = [element.querySelector("i")!, element.querySelector("i + span")!];
                        quote.textContent = texts.verse;
                        where.textContent = texts.source;
                        const { left, right } = where.getBoundingClientRect();
                        return { pageWidth: document.documentElement.scrollWidth, left, right };
                    },
                    { verse, source },
                );

                expect(fit.pageWidth).toBeLessThanOrEqual(320);
                expect(fit.left).toBeGreaterThanOrEqual(0);
                expect(fit.right).toBeLessThanOrEqual(320);
            }
            await context.close();
        });
    }
});

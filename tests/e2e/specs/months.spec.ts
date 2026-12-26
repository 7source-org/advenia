import { type Browser, type Page, expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin } from "../setup/churches";

// The months of Services and Schedules: the calendar, the way between months and pages, and the filter by Ministry.

let church: { id: string; slug: string; name: string } | undefined;

test.afterEach(async ({ request }) => {
    if (church) await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
    church = undefined;
});

/** A Church with the Ministries "Music" and "Sound" and this many Services planned for Music in November 2028. */
async function plannedMonth(request: Parameters<typeof churchRunByNewLogin>[0], browser: Browser, baseURL: string, services: number) {
    const run = await churchRunByNewLogin(request, browser, baseURL);
    church = run.church as NonNullable<typeof church>;
    const api = run.administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
    const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
    for (let number = 1; number <= services; number += 1) {
        const created = await api.post(`${base}/services`, {
            data: {
                name: `Service ${String(number).padStart(2, "0")}`,
                localDate: `2028-11-${String(number).padStart(2, "0")}`,
                startTime: "09:00",
                endTime: "10:00",
                endsNextDay: false,
                ministries: [{ ministryId: music.id, positions: [{ positionId: `implicit:${music.id}` }] }],
            },
        });
        expect(created.status()).toBe(201);
    }
    return { church, api, base, context: run.administrator.context, music, sound };
}

/** What this page asks the server for from here on: whole documents, and pages read before anyone asks for them. */
function requestsOf(page: Page) {
    const documents: string[] = [];
    const prefetched: string[] = [];
    page.on("request", (asked) => {
        if (asked.isNavigationRequest()) documents.push(asked.url());
        if (asked.headers()["next-router-prefetch"]) prefetched.push(asked.url());
    });
    return { documents, prefetched };
}

test("a page past the end of a month opens the last one, with its page links in a named navigation", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, context } = await plannedMonth(request, browser, baseURL!, 3);
    const page = await context.newPage();

    await page.goto(`/${church.slug}/schedules?month=2028-11&pageSize=2&page=9`);
    await expect(page.getByRole("heading", { name: /^Service \d/ })).toHaveText(["Service 03"]);
    const pages = page.getByRole("navigation", { name: "Pages" });
    await expect(pages.getByText("Page 2 of 2")).toBeVisible();
    await expectAccessible(page, { label: "the last page of a month's Schedules" });
    await pages.getByRole("link", { name: "Previous" }).click();
    await expect(page.getByRole("heading", { name: /^Service \d/ })).toHaveCount(2);

    await page.goto(`/${church.slug}/services?month=2028-11&pageSize=2&page=9&seriesPage=9`);
    await expect(page.getByRole("heading", { name: /^Service \d/ })).toHaveText(["Service 03"]);
    await expect(page.getByText("No weekly series yet.")).toBeVisible();
    await page.getByRole("navigation", { name: "Services this month" }).getByRole("link", { name: "Previous" }).click();
    await expect(page.getByRole("heading", { name: /^Service \d/ })).toHaveCount(2);
    await expect(page.getByRole("heading", { name: "Services this month" })).toBeInViewport();
    await context.close();
});

test("filtering Schedules by Ministry keeps the application open, and works before the page is interactive", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, context, music, sound } = await plannedMonth(request, browser, baseURL!, 1);
    const month = `/${church.slug}/schedules?month=2028-11`;
    const page = await context.newPage();
    const { documents, prefetched } = requestsOf(page);
    await page.goto(month);
    const filter = page.getByLabel("Ministry", { exact: true });
    const service = page.getByRole("heading", { name: "Service 01" });
    await expect(service).toBeVisible();

    await filter.selectOption(sound.id);
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page.getByText("No planned Services for this month.")).toBeVisible();
    await expect(page).toHaveURL(`${month}&ministryId=${sound.id}`);
    await expect(page.getByRole("button", { name: "Filter" })).toBeFocused();
    // The month arrows keep the Ministry
    await page.getByRole("link", { name: "Next month" }).click();
    await expect(page.getByRole("heading", { name: "December 2028" })).toBeVisible();
    await page.getByRole("link", { name: "Previous month" }).click();
    await expect(page.getByRole("heading", { name: "November 2028" })).toBeVisible();
    await expect(filter).toHaveValue(sound.id);
    await filter.selectOption("");
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(service).toBeVisible();
    await expect(page).toHaveURL(month);
    // The menu opens the page without a filter
    await filter.selectOption(sound.id);
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page).toHaveURL(`${month}&ministryId=${sound.id}`);
    await page.getByRole("link", { name: "Schedules", exact: true }).click();
    await expect(page).toHaveURL(`/${church.slug}/schedules`);
    await expect(filter).toHaveValue("");
    expect(documents).toHaveLength(1);
    expect(prefetched.filter((url) => url.includes("/schedules"))).toEqual([]);

    const still = await browser.newContext({
        baseURL: baseURL!,
        storageState: await context.storageState(),
        javaScriptEnabled: false,
    });
    const early = await still.newPage();
    await early.goto(month);
    await early.getByLabel("Ministry", { exact: true }).selectOption(sound.id);
    await early.getByRole("button", { name: "Filter" }).click();
    await expect(early.getByText("No planned Services for this month.")).toBeVisible();
    await early.getByLabel("Ministry", { exact: true }).selectOption(music.id);
    await early.getByRole("button", { name: "Filter" }).click();
    await expect(early.getByRole("heading", { name: "Service 01" })).toBeVisible();
    await early.getByLabel("Ministry", { exact: true }).selectOption("");
    await early.getByRole("button", { name: "Filter" }).click();
    await expect(early.getByRole("heading", { name: "Service 01" })).toBeVisible();
    await Promise.all([still.close(), context.close()]);
});

test("another month links back to the current one, in Services and in Schedules", async ({ request, browser, baseURL }) => {
    const { church, context, music } = await plannedMonth(request, browser, baseURL!, 0);
    const page = await context.newPage();
    const monthNow = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "Africa/Nairobi" }).format();
    for (const path of ["services", "schedules"]) {
        const filtered = path === "schedules" ? `ministryId=${music.id}` : "";
        await page.goto(`/${church.slug}/${path}?${filtered}`);
        const title = page.getByRole("heading", { level: 2, name: monthNow });
        const back = page.getByRole("link", { name: "Current month" });
        await expect(title).toBeVisible();
        await expect(back).toHaveCount(0);

        await page.getByRole("link", { name: "Previous month" }).click();
        await expect(title).toHaveCount(0);
        await back.click();
        await expect(title).toBeVisible();
        await expect(back).toHaveCount(0);
        // The link went away with the focus on it
        await expect(title).toBeFocused();
        if (filtered) await expect(page.getByLabel("Ministry", { exact: true })).toHaveValue(music.id);
        await page.goBack();
        await expect(back).toBeVisible();
    }
    await context.close();
});

test("a series on Sunday has one Service per week, one row below the Sabbath of its week", async ({ request, browser, baseURL }) => {
    const { church, api, base, context } = await plannedMonth(request, browser, baseURL!, 0);
    const pattern = { effectiveStartDate: "2028-01-01", startTime: "09:00", endTime: "10:00", endsNextDay: false };
    for (const [name, weekday] of [
        ["Sabbath", 6],
        ["Sunday", 7],
    ])
        expect((await api.post(`${base}/service-series`, { data: { ...pattern, name, weekday } })).status()).toBe(201);
    const page = await context.newPage();
    // January 2028 starts on a Saturday
    await page.goto(`/${church.slug}/services?month=2028-01`);
    const weeks = page.getByRole("table").getByRole("row");
    await expect(weeks).toHaveCount(7);
    await expect(page.getByRole("columnheader")).toHaveText(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    const daysWithServices = async () => {
        const rows = await weeks.all();
        return Promise.all(
            rows.slice(1).map((row) => row.getByRole("cell").filter({ hasText: "1 Service" }).locator("time").allInnerTexts()),
        );
    };
    expect(await daysWithServices()).toEqual([["1"], ["2", "8"], ["9", "15"], ["16", "22"], ["23", "29"], ["30"]]);

    const { data } = await (await api.get(`${base}/services?month=2028-01`)).json();
    const weekOf = (localDate: string) => data.filter((service: { localDate: string }) => service.localDate === localDate)[0].originalWeek;
    expect(weekOf("2028-01-01")).toBe("2027-12-27");
    expect(weekOf("2028-01-02")).toBe("2027-12-27");
    await expectAccessible(page, { label: "the calendar of Services" });
    await context.close();
});

type SlideAnimation = { name: string; pseudo: string; from: string };

/** Records every view-transition CSS animation seen while `act` runs and settles. */
async function slideAnimationsDuring(page: Page, act: () => Promise<void>): Promise<SlideAnimation[]> {
    await page.evaluate(() => {
        const seen = new Map<string, { name: string; pseudo: string; from: string }>();
        const w = window as unknown as { __slides: { seen: typeof seen; stop: boolean } };
        w.__slides = { seen, stop: false };
        const sample = () => {
            for (const animation of document.getAnimations()) {
                const effect = animation.effect as KeyframeEffect | null;
                if (!effect?.pseudoElement?.includes("view-transition")) continue;
                const name = (animation as CSSAnimation).animationName ?? "";
                const pseudo = effect.pseudoElement.replace(/\(.*\)/, "");
                const from = getComputedStyle(document.documentElement, effect.pseudoElement).getPropertyValue("--slide-from").trim();
                seen.set(`${name}|${pseudo}|${from}`, { name, pseudo, from });
            }
            if (!w.__slides.stop) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
    });
    await act();
    // Wait long enough for the 200 ms slide to finish, then stop sampling
    return page.evaluate(async () => {
        await new Promise((resolve) => setTimeout(resolve, 350));
        const w = window as unknown as { __slides: { seen: Map<string, { name: string; pseudo: string; from: string }>; stop: boolean } };
        w.__slides.stop = true;
        return [...w.__slides.seen.values()];
    });
}

test("changing month slides in the direction of time in Schedules and Services, with a 900 ms delay too, and Back is instant", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, context } = await plannedMonth(request, browser, baseURL!, 1);
    const page = await context.newPage();

    let delay = 0;
    await page.route(`**/${church.slug}/*`, async (route) => {
        if (delay > 0 && route.request().headers()["rsc"] === "1") {
            await new Promise((resolve) => setTimeout(resolve, delay));
        }
        await route.continue();
    });

    for (const screen of ["schedules", "services"] as const) {
        delay = 0;
        await page.goto(`/${church.slug}/${screen}?month=2028-11`);
        const next = page.getByRole("link", { name: "Next month" });
        const previous = page.getByRole("link", { name: "Previous month" });

        // Later month slides from the right (+24px)
        const forward = await slideAnimationsDuring(page, async () => {
            await next.click();
            await expect(page).toHaveURL(new RegExp(`/${screen}\\?month=2028-12`));
        });
        expect(forward).toEqual(
            expect.arrayContaining([
                { name: "slide-in", pseudo: "::view-transition-new", from: "24px" },
                { name: "slide-out", pseudo: "::view-transition-old", from: "24px" },
            ]),
        );

        // Earlier month with a 900 ms delayed server answer slides from the left (-24px)
        delay = 900;
        const backward = await slideAnimationsDuring(page, async () => {
            await previous.click();
            await expect(page).toHaveURL(new RegExp(`/${screen}\\?month=2028-11`));
        });
        expect(backward).toEqual(
            expect.arrayContaining([
                { name: "slide-in", pseudo: "::view-transition-new", from: "calc(24px * -1)" },
                { name: "slide-out", pseudo: "::view-transition-old", from: "calc(24px * -1)" },
            ]),
        );

        // Browser's Back changes at once (no slide animation)
        delay = 0;
        const back = await slideAnimationsDuring(page, async () => {
            await page.goBack();
            await expect(page).toHaveURL(new RegExp(`/${screen}\\?month=2028-12`));
        });
        expect(back.filter((a) => a.name.startsWith("slide-"))).toEqual([]);
    }

    // Header stays in its own transition layer on top; month title and arrows stay still
    await expect(page.locator("header")).toHaveCSS("view-transition-name", "app-header");
    await expect(page.getByRole("heading", { level: 2, name: "December 2028" })).toHaveCSS("view-transition-name", "none");
    await expect(page.getByRole("link", { name: "Next month" })).toHaveCSS("view-transition-name", "none");

    await context.close();
});

test("four quick presses move four months with slow answers, showing the requested title dimmed while loading", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, context } = await plannedMonth(request, browser, baseURL!, 1);
    const page = await context.newPage();
    await page.goto(`/${church.slug}/schedules?month=2028-08`);

    await page.route(`**/${church.slug}/schedules*`, async (route) => {
        if (route.request().headers()["rsc"] === "1") {
            await new Promise((resolve) => setTimeout(resolve, 600));
        }
        await route.continue();
    });

    const next = page.getByRole("link", { name: "Next month" });
    await next.click();
    await next.click();
    await next.click();
    await next.click();

    // Title updates immediately to +4 months and dims while loading
    const title = page.getByRole("heading", { level: 2, name: "December 2028" });
    await expect(title).toBeVisible();
    await expect(title).toHaveCSS("opacity", "0.6");

    // Once answers arrive, URL settles four months ahead and title is no longer dimmed
    await expect(page).toHaveURL(`/${church.slug}/schedules?month=2028-12`, { timeout: 10_000 });
    await expect(title).toHaveCSS("opacity", "1");
    await context.close();
});

test("filtering, saving a form, reduced motion and browsers without view transitions do not slide", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, context, sound } = await plannedMonth(request, browser, baseURL!, 1);
    const page = await context.newPage();

    // 1. Filtering Schedules by Ministry does not slide
    await page.goto(`/${church.slug}/schedules?month=2028-11`);
    const filterSlide = await slideAnimationsDuring(page, async () => {
        await page.getByLabel("Ministry", { exact: true }).selectOption(sound.id);
        await page.getByRole("button", { name: "Filter" }).click();
        await expect(page).toHaveURL(`/${church.slug}/schedules?month=2028-11&ministryId=${sound.id}`);
    });
    expect(filterSlide.filter((a) => a.name.startsWith("slide-"))).toEqual([]);

    // 2. Saving a form on Services does not slide
    await page.goto(`/${church.slug}/services?month=2028-11`);
    await page.getByRole("button", { name: "New Service" }).click();
    const dialog = page.getByRole("dialog", { name: "New Service" });
    await dialog.getByLabel("Name").fill("Vespers");
    await dialog.getByLabel("Date").fill("2028-11-10");
    await dialog.getByLabel("Start time").fill("18:00");
    await dialog.getByLabel("End time").fill("19:00");
    const saveSlide = await slideAnimationsDuring(page, async () => {
        await dialog.getByRole("button", { name: "Create Service" }).click();
        await expect(page.getByRole("heading", { name: "Vespers" })).toBeVisible();
    });
    expect(saveSlide.filter((a) => a.name.startsWith("slide-"))).toEqual([]);

    // 3. Reduced motion runs no view-transition animations
    const storageState = await context.storageState();
    const reducedContext = await browser.newContext({ baseURL: baseURL!, storageState, reducedMotion: "reduce" });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto(`/${church.slug}/schedules?month=2028-11`);
    const reducedSlide = await slideAnimationsDuring(reducedPage, async () => {
        await reducedPage.getByRole("link", { name: "Next month" }).click();
        await expect(reducedPage).toHaveURL(`/${church.slug}/schedules?month=2028-12`);
    });
    expect(reducedSlide.filter((a) => a.name)).toEqual([]);
    await reducedContext.close();

    // 4. Browser without startViewTransition changes month cleanly with no errors
    const legacyContext = await browser.newContext({ baseURL: baseURL!, storageState });
    await legacyContext.addInitScript(() => {
        delete (Document.prototype as { startViewTransition?: unknown }).startViewTransition;
    });
    const legacyPage = await legacyContext.newPage();
    const errors: string[] = [];
    legacyPage.on("pageerror", (error) => errors.push(error.message));
    await legacyPage.goto(`/${church.slug}/schedules?month=2028-11`);
    const legacySlide = await slideAnimationsDuring(legacyPage, async () => {
        await legacyPage.getByRole("link", { name: "Next month" }).click();
        await expect(legacyPage).toHaveURL(`/${church.slug}/schedules?month=2028-12`);
    });
    expect(legacySlide).toEqual([]);
    expect(errors).toEqual([]);
    await Promise.all([legacyContext.close(), context.close()]);
});

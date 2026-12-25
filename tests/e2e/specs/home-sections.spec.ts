import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { type APIRequestContext, type Browser, expect, type Page, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, createChurchRunBy, kenyaChurch, linkToChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

const script = (name: string, ...args: string[]) => ["--env-file-if-exists=.env", "--import", "tsx", `tests/e2e/setup/${name}.ts`, ...args];

/** A Church whose administrator has nothing of their own to do, and whose Music waits for a member's answer about tomorrow. */
async function churchWithPendingAnswer(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const member = await newUserContext(browser, baseURL, {}, "Mia Member");
    expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
    const personId = await linkToChurch(api, church, member);
    const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
    const positionId = `implicit:${music.id}`;
    const created = await api.post(`${base}/services`, {
        data: {
            name: "Sabbath worship",
            localDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
        },
    });
    expect(created.status()).toBe(201);
    const service = await created.json();
    const schedule = `${base}/schedules/${service.id}/${music.id}`;
    expect((await api.post(`${schedule}/assignments`, { data: { personId, positionId } })).status()).toBe(201);
    expect((await api.post(`${schedule}/publish`)).status()).toBe(200);
    return {
        church,
        administrator,
        music,
        service,
        close: async () => {
            await request.delete(base, { data: { name: church.name } });
            await Promise.all([administrator, member].map(({ context }) => context.close()));
        },
    };
}

const sectionsOf = (page: Page, church: { name: string }) => ({
    header: page.getByRole("heading", { level: 1, name: church.name }),
    personal: page.getByRole("heading", { level: 2, name: "Your upcoming Assignments" }),
    nextService: page.getByRole("heading", { level: 2, name: "Sabbath worship" }),
    churchAttention: page.getByRole("heading", { level: 2, name: "Church attention" }),
    ministryAttention: page.getByRole("heading", { level: 2, name: "Ministry attention" }),
});

/** Runs `act` while the Ministry attention cannot be read, for two seconds at least. */
async function whileMinistryAttentionWaits(act: () => Promise<void>) {
    const holder = spawn(process.execPath, script("hold-unavailabilities"), { stdio: ["pipe", "pipe", "inherit"] });
    const exited = once(holder, "exit");
    try {
        await once(holder.stdout, "data");
        await act();
    } finally {
        holder.stdin.end();
        await exited;
    }
}

test("Home shows the header and the person's own part without waiting for the Ministry attention", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await churchWithPendingAnswer(request, browser, baseURL!);
    try {
        const page = await f.administrator.context.newPage();
        const home = sectionsOf(page, f.church);

        await whileMinistryAttentionWaits(async () => {
            // "commit": the answer has started and goes on while the page shows what has come
            expect((await page.goto(`/${f.church.slug}`, { waitUntil: "commit" }))?.status()).toBe(200);
            await expect(home.header).toBeVisible();
            await expect(home.personal).toBeVisible();
            await expect(home.ministryAttention).toHaveCount(0);
        });
        await expect(home.ministryAttention).toBeVisible();
        await expect(home.nextService).toBeVisible();

        // Following a link shows them in the same order
        await page.getByRole("link", { name: "People", exact: true }).click();
        await expect(page).toHaveURL(`/${f.church.slug}/people`);
        await whileMinistryAttentionWaits(async () => {
            await page.getByRole("link", { name: "Home", exact: true }).click();
            await expect(home.header).toBeVisible();
            await expect(home.personal).toBeVisible();
            await expect(home.ministryAttention).toHaveCount(0);
        });
        await expect(home.ministryAttention).toBeVisible();

        expect((await page.goto(`/${f.church.slug}-unknown`))?.status()).toBe(404);
        await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    } finally {
        await f.close();
    }
});

test("a part of Home that fails keeps the others, and Try again reads it again", async ({ request, browser, baseURL }) => {
    const f = await churchWithPendingAnswer(request, browser, baseURL!);
    const setSchedule = (state: "break" | "repair") =>
        promisify(execFile)(process.execPath, script("break-schedule", f.service.id, f.music.id, state));
    try {
        await setSchedule("break");
        const page = await f.administrator.context.newPage();
        expect((await page.goto(`/${f.church.slug}`))?.status()).toBe(200);

        const home = sectionsOf(page, f.church);
        const failed = page.getByRole("region", { name: "Ministry attention" }).getByRole("alert");
        await expect(failed).toHaveText("This part of the page could not be loaded. Try again.");
        for (const part of [home.header, home.personal, home.nextService, home.churchAttention]) await expect(part).toBeVisible();
        await expectAccessible(page, { label: "Home with a part that failed", colorSchemes: ["light", "dark"] });

        await setSchedule("repair");
        await page.getByRole("button", { name: "Try again" }).click();
        await expect(page.getByRole("heading", { level: 3, name: "Music" })).toBeVisible();
        await expect(failed).toHaveCount(0);
        await expect(home.ministryAttention).toBeFocused();
    } finally {
        await f.close();
    }
});

test("opening a Church and then / lands on it, every time", async ({ request, browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const id = unique();
    const churches = [
        await createChurchRunBy(request, { context, user }, { ...kenyaChurch(`a${id}`, user.email), name: `A ${id}` }),
        await createChurchRunBy(request, { context, user }, { ...kenyaChurch(`b${id}`, user.email), name: `B ${id}` }),
    ];
    const page = await context.newPage();
    for (let turn = 0; turn < 20; turn++) {
        const { slug } = churches[turn % 2]!;
        await page.goto(`/${slug}`);
        await page.goto("/");
        expect(new URL(page.url()).pathname, `turn ${turn}`).toBe(`/${slug}`);
    }
    await context.close();
});

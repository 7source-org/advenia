import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { churchRunByNewLogin } from "../setup/churches";
import { newUserContext } from "../setup/users";

// A Church's Ministries: seen by everyone linked to it (and read-only by the Instance administrator), created by its
// Church administrators. The shared admin is the Instance administrator: it creates each test's Church, run by a new
// login, and deletes it afterwards.

type Church = { id: string; slug: string; name: string };

let churches: Church[] = [];

async function newChurch(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    churches.push(church);
    return { church: church as Church, administrator };
}

/** A new login with a plain Link in the Church (given by its administrator). */
async function plainLink(browser: Browser, baseURL: string, church: Church, administrator: APIRequestContext) {
    const member = await newUserContext(browser, baseURL);
    const linked = await administrator.post(`/api/v1/churches/${church.id}/users`, { data: { email: member.user.email } });
    expect(linked.status()).toBe(201);
    return member;
}

test.afterEach(async ({ request }) => {
    for (const church of churches) await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
    churches = [];
});

test("a Church administrator creates Ministries, listed as cards in alphabetical order and searched by name", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await newChurch(request, browser, baseURL!);
    const page = await administrator.context.newPage();

    await page.goto(`/${church.slug}`);
    await page.getByRole("link", { name: "Ministries" }).click();
    await expect(page).toHaveURL(`/${church.slug}/ministries`);
    await expect(page.getByRole("heading", { name: "No Ministry yet" })).toBeVisible();

    await page.getByRole("button", { name: "Create the first Ministry" }).click();
    const dialog = page.getByRole("dialog");
    // A new Ministry starts with the generic icon and the first colour
    await expect(dialog.getByRole("radio", { name: "People" })).toBeChecked();
    await expect(dialog.getByRole("radio", { name: "Red" })).toBeChecked();
    await dialog.getByRole("button", { name: "Create Ministry" }).click();
    await expect(dialog.getByText("Enter the Ministry's name")).toBeVisible();
    await dialog.getByLabel("Name").fill("Music");
    await dialog.getByLabel("Description (optional)").fill("Sabbath worship");
    await dialog.getByRole("radio", { name: "Music" }).check();
    await dialog.getByRole("radio", { name: "Violet" }).check();
    await dialog.getByRole("button", { name: "Create Ministry" }).click();
    await expect(dialog).toBeHidden();

    const list = page.getByRole("list", { name: "Ministries of the Church" });
    await expect(list.getByRole("heading", { name: "Music" })).toBeVisible();
    await expect(list.getByText("Sabbath worship")).toBeVisible();

    await page.getByRole("button", { name: "New Ministry" }).click();
    await dialog.getByLabel("Name").fill("Audio/Visual");
    await dialog.getByRole("button", { name: "Create Ministry" }).click();
    await expect(dialog).toBeHidden();
    await expect(list.getByRole("heading")).toHaveText(["Audio/Visual", "Music"]);

    // A name already used, whatever its case and spaces, is refused
    await page.getByRole("button", { name: "New Ministry" }).click();
    await dialog.getByLabel("Name").fill("  music ");
    await dialog.getByRole("button", { name: "Create Ministry" }).click();
    await expect(page.getByText("Another Ministry of this Church already has this name, choose another")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("searchbox", { name: "Search Ministries" }).fill("audio");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(list.getByRole("heading")).toHaveText(["Audio/Visual"]);
    await page.getByRole("searchbox", { name: "Search Ministries" }).fill("nothing like it");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByText("No Ministry matches this search.")).toBeVisible();
    await administrator.context.close();
});

test("a plain Link sees the Ministries without creating them; the Instance administrator sees them read-only", async ({
    page,
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await newChurch(request, browser, baseURL!);
    expect(
        (await administrator.context.request.post(`/api/v1/churches/${church.id}/ministries`, { data: { name: "Music" } })).status(),
    ).toBe(201);
    const member = await plainLink(browser, baseURL!, church, administrator.context.request);

    const memberPage = await member.context.newPage();
    await memberPage.goto(`/${church.slug}`);
    await memberPage.getByRole("link", { name: "Ministries" }).click();
    await expect(memberPage.getByRole("heading", { name: "Music" })).toBeVisible();
    await expect(memberPage.getByRole("button", { name: "New Ministry" })).toHaveCount(0);

    // The shared admin is the Instance administrator, not this Church's administrator
    await page.goto(`/${church.slug}/ministries`);
    await expect(page.getByRole("complementary", { name: "Read-only view" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Music" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New Ministry" })).toHaveCount(0);

    // Someone not linked to the Church doesn't find it
    const stranger = await newUserContext(browser, baseURL!);
    const strangerPage = await stranger.context.newPage();
    const response = await strangerPage.goto(`/${church.slug}/ministries`);
    expect(response?.status()).toBe(404);
    await Promise.all([administrator.context.close(), member.context.close(), stranger.context.close()]);
});

test.describe("Ministries API", () => {
    test("lists, reads and creates a Church's Ministries with an API key", async ({ request, browser, baseURL, playwright }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const page = await administrator.context.newPage();
        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill("Ministries sync");
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const api = await playwright.request.newContext({
            baseURL,
            storageState: { cookies: [], origins: [] },
            extraHTTPHeaders: { "x-api-key": key },
        });
        const base = `/api/v1/churches/${church.id}/ministries`;

        // Defaults: the generic icon, the first colour not used yet
        const created = await api.post(base, { data: { name: "Sound", color: "red" } });
        expect(created.status()).toBe(201);
        expect(created.headers().etag).toBeTruthy();
        const sound = await created.json();
        expect(sound).toMatchObject({ name: "Sound", description: null, icon: "users", color: "red" });
        const retried = { data: { name: " Welcome ", icon: "door-open" }, headers: { "Idempotency-Key": `welcome-${Date.now()}` } };
        const welcome = await (await api.post(base, retried)).json();
        expect(welcome).toMatchObject({ name: "Welcome", icon: "door-open", color: "orange" });
        // Retrying with the same Idempotency-Key replays the answer instead of creating it twice
        expect(await (await api.post(base, retried)).json()).toEqual(welcome);

        const list = await (await api.get(base)).json();
        expect(list).toMatchObject({ pagination: { page: 1, total: 2 } });
        expect(list.data.map((m: { name: string }) => m.name)).toEqual(["Sound", "Welcome"]);
        expect((await (await api.get(`${base}?search=WEL`)).json()).data.map((m: { id: string }) => m.id)).toEqual([welcome.id]);
        const one = await api.get(`${base}/${sound.id}`);
        expect(one.status()).toBe(200);
        expect(one.headers().etag).toBe(created.headers().etag);

        const taken = await api.post(base, { data: { name: "SOUND" } });
        expect(taken.status()).toBe(409);
        expect((await taken.json()).error.code).toBe("MINISTRY_NAME_TAKEN");
        expect((await api.post(base, { data: { name: "Music", icon: "not-an-icon" } })).status()).toBe(400);
        expect((await api.post(base, { data: { name: "" } })).status()).toBe(400);
        const missing = await api.get(`${base}/not-a-ministry`);
        expect(missing.status()).toBe(404);
        expect((await missing.json()).error.code).toBe("MINISTRY_NOT_FOUND");
        await Promise.all([api.dispose(), administrator.context.close()]);
    });

    test("answers 401 without credentials, 404 to a login not linked and 403 to a Link creating", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const base = `/api/v1/churches/${church.id}/ministries`;
        const music = await (await administrator.context.request.post(base, { data: { name: "Music" } })).json();

        const anonymous = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        expect((await anonymous.get(base)).status()).toBe(401);

        const stranger = await newUserContext(browser, baseURL!);
        const notFound = await stranger.context.request.get(`${base}/${music.id}`);
        expect(notFound.status()).toBe(404);
        expect((await notFound.json()).error.code).toBe("CHURCH_NOT_FOUND");
        expect((await stranger.context.request.post(base, { data: { name: "Sound" } })).status()).toBe(404);

        const member = await plainLink(browser, baseURL!, church, administrator.context.request);
        expect((await (await member.context.request.get(base)).json()).data.map((m: { id: string }) => m.id)).toEqual([music.id]);
        const forbidden = await member.context.request.post(base, { data: { name: "Sound" } });
        expect(forbidden.status()).toBe(403);
        // The Instance administrator reads it, but doesn't create in a Church they don't run
        expect((await request.get(`${base}/${music.id}`)).status()).toBe(200);
        expect((await request.post(base, { data: { name: "Sound" } })).status()).toBe(403);
        await Promise.all([anonymous.dispose(), administrator.context.close(), stranger.context.close(), member.context.close()]);
    });
});

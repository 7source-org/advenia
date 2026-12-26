import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, kenyaChurch, linkToChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

// A Church's Ministries: seen by everyone linked to it (and read-only by the Instance administrator), created by its
// Church administrators. The shared admin is the Instance administrator: it creates each test's Church, run by a new
// login, and deletes it afterwards.

type Church = { id: string; slug: string; name: string };

let churches: Church[] = [];

/** The default Ministries in English, in catalogue order. */
const ENGLISH = ["Audio/Visual", "Music", "Greeters", "Preaching", "Cleaning", "Sabbath School", "Deacons", "Deaconesses"];

async function newChurch(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    churches.push(church);
    return { church: church as Church, administrator };
}

/** A new login with a plain Link in the Church (invited by its administrator, accepted), with its Person id. */
async function plainLink(browser: Browser, baseURL: string, church: Church, administrator: APIRequestContext, name?: string) {
    const member = await newUserContext(browser, baseURL, {}, name);
    return { ...member, personId: await linkToChurch(administrator, church, member) };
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
    await expect(dialog.getByText("Enter the Ministry’s name")).toBeVisible();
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
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole("searchbox", { name: "Search Ministries" }).fill("audio");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(list.getByRole("heading")).toHaveText(["Audio/Visual"]);
    await page.getByRole("searchbox", { name: "Search Ministries" }).fill("nothing like it");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByText("No Ministry matches this search.")).toBeVisible();
    await administrator.context.close();
});

test("a Church administrator edits a Ministry, is told when someone changed it meanwhile, and deletes it", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await newChurch(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}/ministries`;
    const music = await (await api.post(base, { data: { name: "Music", color: "violet" } })).json();
    await api.post(base, { data: { name: "Sound" } });
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/ministries`);
    const list = page.getByRole("list", { name: "Ministries of the Church" });
    const dialog = page.getByRole("dialog");

    await page.getByRole("button", { name: "Actions for Music" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect(dialog.getByLabel("Name")).toHaveValue("Music");
    await expect(dialog.getByRole("radio", { name: "Violet" })).toBeChecked();
    // Same name rule as creation
    await dialog.getByLabel("Name").fill(" sound ");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Another Ministry of this Church already has this name, choose another")).toBeVisible();
    await dialog.getByLabel("Name").fill("Praise");
    await dialog.getByLabel("Description (optional)").fill("Sabbath worship");
    await dialog.getByRole("radio", { name: "Guitar" }).check();
    await dialog.getByRole("radio", { name: "Rose" }).check();
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog).toBeHidden();
    await expect(list.getByRole("heading")).toHaveText(["Praise", "Sound"]);
    await expect(list.getByText("Sabbath worship")).toBeVisible();
    expect(await (await api.get(`${base}/${music.id}`)).json()).toMatchObject({ name: "Praise", icon: "guitar", color: "rose" });

    // Someone else changes it while the dialog is open: saving is refused, nothing is overwritten
    await page.getByRole("button", { name: "Actions for Praise" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    expect((await api.patch(`${base}/${music.id}`, { data: { description: "Changed elsewhere" } })).status()).toBe(200);
    await dialog.getByLabel("Name").fill("Worship");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Someone else changed this before you saved.")).toBeVisible();
    expect(await (await api.get(`${base}/${music.id}`)).json()).toMatchObject({ name: "Praise", description: "Changed elsewhere" });
    await expect(dialog.getByLabel("Name")).toHaveValue("Worship");
    await dialog.getByRole("button", { name: "Load the current version" }).click();
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(dialog.getByLabel("Description (optional)")).toHaveValue("Changed elsewhere");
    await expect(dialog.getByLabel("Name")).toHaveValue("Praise");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.reload();
    await page.getByRole("button", { name: "Actions for Praise" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByText("It disappears for everyone in the Church and can't be undone from the screen.")).toBeVisible();
    await confirm.getByRole("button", { name: "Delete Ministry" }).click();
    await expect(confirm).toBeHidden();
    await expect(list.getByRole("heading")).toHaveText(["Sound"]);
    // Gone for everyone, and its name is free again
    expect((await api.get(`${base}/${music.id}`)).status()).toBe(404);
    expect((await request.get(`${base}/${music.id}`)).status()).toBe(404);
    expect((await api.post(base, { data: { name: "Praise" } })).status()).toBe(201);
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
    await expect(memberPage.getByRole("button", { name: "Actions for Music" })).toHaveCount(0);

    // The shared admin is the Instance administrator, not this Church's administrator
    await page.goto(`/${church.slug}/ministries`);
    await expect(page.getByRole("complementary", { name: "Read-only view" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Music" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New Ministry" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Actions for Music" })).toHaveCount(0);

    // Someone not linked to the Church doesn't find it
    const stranger = await newUserContext(browser, baseURL!);
    const strangerPage = await stranger.context.newPage();
    const response = await strangerPage.goto(`/${church.slug}/ministries`);
    expect(response?.status()).toBe(404);
    await Promise.all([administrator.context.close(), member.context.close(), stranger.context.close()]);
});

test.describe("Catalogue of default Ministries", () => {
    test("the create-Church dialog offers the eight defaults, all ticked, named in the chosen default language", async ({
        page,
        request,
    }) => {
        const id = unique();
        await page.goto("/churches");
        await page.getByRole("button", { name: /^Create (Church|the first Church)$/ }).click();
        const dialog = page.getByRole("dialog");
        const defaults = dialog.getByRole("group", { name: "Default Ministries" });

        for (const name of ENGLISH) await expect(defaults.getByRole("checkbox", { name, exact: true })).toBeChecked();
        await dialog.getByRole("combobox", { name: "Default language" }).click();
        await page.getByRole("option", { name: "Português (Brasil)" }).click();
        await expect(defaults.getByRole("checkbox", { name: "Sonoplastia" })).toBeChecked();
        await defaults.getByRole("checkbox", { name: "Limpeza" }).click();
        await expect(defaults.getByRole("checkbox", { name: "Limpeza" })).not.toBeChecked();

        await dialog.getByLabel("Name", { exact: true }).fill(`Catálogo ${id}`);
        await dialog.getByRole("combobox", { name: "Country" }).fill("Kenya");
        await page.getByRole("option", { name: "Kenya" }).click();
        await dialog.getByLabel("Administrator’s e-mail").fill(`catalog-${id}@example.com`);
        await dialog.getByRole("button", { name: "Create Church" }).click();
        await expect(page.getByText(`Church Catálogo ${id} created`)).toBeVisible();

        const [church] = (await (await request.get(`/api/v1/churches?search=catalogo-${id}`)).json()).data;
        churches.push(church);
        const ministries = (await (await request.get(`/api/v1/churches/${church.id}/ministries`)).json()).data;
        expect(ministries.map((m: { name: string }) => m.name)).toEqual([
            "Diaconisas",
            "Diáconos",
            "Escola Sabatina",
            "Louvor",
            "Pregação",
            "Recepção",
            "Sonoplastia",
        ]);
        expect(ministries.find((m: { name: string }) => m.name === "Louvor")).toMatchObject({ icon: "music", color: "violet" });
    });

    test("a Church administrator adds from the catalogue the defaults the Church doesn't have", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        // Named as the default is, ignoring case and spaces: that entry is no longer offered
        await administrator.context.request.post(`/api/v1/churches/${church.id}/ministries`, { data: { name: " music " } });
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/ministries`);
        const dialog = page.getByRole("dialog");
        const list = page.getByRole("list", { name: "Ministries of the Church" });

        await page.getByRole("button", { name: "Add from catalog" }).click();
        await expect(dialog.getByRole("checkbox")).toHaveCount(7);
        await expect(dialog.getByRole("checkbox", { name: "Music", exact: true })).toHaveCount(0);
        await dialog.getByRole("button", { name: "Add Ministries" }).click();
        await expect(dialog.getByText("Choose at least one Ministry")).toBeVisible();
        await dialog.getByRole("checkbox", { name: "Greeters" }).click();
        await dialog.getByRole("checkbox", { name: "Preaching" }).click();
        await dialog.getByRole("button", { name: "Add Ministries" }).click();
        await expect(dialog).toBeHidden();
        await expect(page.getByText("2 Ministries added")).toBeVisible();
        await expect(list.getByRole("heading")).toHaveText(["Greeters", "music", "Preaching"]);

        await page.getByRole("button", { name: "Add from catalog" }).click();
        await expect(dialog.getByRole("checkbox")).toHaveCount(5);
        await administrator.context.close();
    });
});

test.describe("Ministries API", () => {
    test("creates a Church with all, some or none of the defaults; reads and adds from the catalogue", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const omitted = { ...kenyaChurch(unique()), defaultMinistries: undefined };
        const all = await request.post("/api/v1/churches", { data: omitted });
        expect(all.status()).toBe(201);
        const allChurch = await all.json();
        churches.push(allChurch);
        const allNames = (await (await request.get(`/api/v1/churches/${allChurch.id}/ministries`)).json()).data.map(
            (m: { name: string }) => m.name,
        );
        expect(allNames).toHaveLength(8);
        const unknown = await request.post("/api/v1/churches", {
            data: { ...kenyaChurch(unique()), defaultMinistries: ["music", "choir"] },
        });
        expect(unknown.status()).toBe(400);

        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/ministry-catalog`;
        const catalog = (await (await api.get(base)).json()).data;
        expect(catalog.map((entry: { name: string }) => entry.name)).toEqual(ENGLISH);
        expect(catalog[0]).toEqual({ key: "sound", name: "Audio/Visual", icon: "audio-lines", color: "slate", available: true });

        const added = await api.post(base, { data: { keys: ["music", "sound"] } });
        expect(added.status()).toBe(201);
        expect((await added.json()).data).toEqual([
            expect.objectContaining({ name: "Audio/Visual", description: null, icon: "audio-lines", color: "slate" }),
            expect.objectContaining({ name: "Music", description: null, icon: "music", color: "violet" }),
        ]);
        const after = (await (await api.get(base)).json()).data;
        expect(after.filter((entry: { available: boolean }) => !entry.available).map((entry: { key: string }) => entry.key)).toEqual([
            "sound",
            "music",
        ]);
        const unavailable = await api.post(base, { data: { keys: ["music", "welcome"] } });
        expect(unavailable.status()).toBe(409);
        expect((await unavailable.json()).error.code).toBe("MINISTRY_CATALOG_ENTRY_UNAVAILABLE");
        expect((await api.post(base, { data: { keys: [] } })).status()).toBe(400);
        expect((await api.post(base, { data: { keys: ["choir"] } })).status()).toBe(400);
        // The Instance administrator reads it, but doesn't add to a Church they don't run
        expect((await request.get(base)).status()).toBe(200);
        expect((await request.post(base, { data: { keys: ["welcome"] } })).status()).toBe(403);
        const stranger = await newUserContext(browser, baseURL!);
        expect((await stranger.context.request.get(base)).status()).toBe(404);
        const anonymous = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        expect((await anonymous.get(base)).status()).toBe(401);
        expect((await anonymous.post(base, { data: { keys: ["welcome"] } })).status()).toBe(401);
        await Promise.all([anonymous.dispose(), administrator.context.close(), stranger.context.close()]);
    });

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

        // The catalogue too: "Greeters" is not "Welcome", so it is still available
        const catalog = `/api/v1/churches/${church.id}/ministry-catalog`;
        const greeters = (await (await api.get(catalog)).json()).data.find((entry: { key: string }) => entry.key === "welcome");
        expect(greeters).toMatchObject({ name: "Greeters", available: true });
        const added = await api.post(catalog, { data: { keys: ["welcome"] } });
        expect(added.status()).toBe(201);
        expect((await added.json()).data).toEqual([expect.objectContaining({ name: "Greeters", icon: "door-open", color: "amber" })]);
        await Promise.all([api.dispose(), administrator.context.close()]);
    });

    test("updates (If-Match) and deletes a Ministry with an API key", async ({ request, browser, baseURL, playwright }) => {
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
        const created = await api.post(base, { data: { name: "Music", description: "Sabbath worship", color: "violet" } });
        const music = await created.json();
        await api.post(base, { data: { name: "Sound" } });

        // Only the fields sent change; null clears the description
        const updated = await api.patch(`${base}/${music.id}`, {
            data: { name: " Praise ", description: null },
            headers: { "If-Match": created.headers().etag! },
        });
        expect(updated.status()).toBe(200);
        expect(await updated.json()).toMatchObject({ name: "Praise", description: null, icon: "users", color: "violet" });
        expect(updated.headers().etag).not.toBe(created.headers().etag);
        // A stale If-Match changes nothing
        const stale = await api.patch(`${base}/${music.id}`, { data: { color: "rose" }, headers: { "If-Match": created.headers().etag! } });
        expect(stale.status()).toBe(412);
        expect((await stale.json()).error.code).toBe("STALE_RESOURCE");
        const taken = await api.patch(`${base}/${music.id}`, { data: { name: "SOUND" } });
        expect(taken.status()).toBe(409);
        expect((await taken.json()).error.code).toBe("MINISTRY_NAME_TAKEN");
        expect((await api.patch(`${base}/${music.id}`, { data: { name: " " } })).status()).toBe(400);
        expect((await api.patch(`${base}/${music.id}`, { data: { color: "not-a-color" } })).status()).toBe(400);
        expect((await api.get(`${base}/${music.id}`)).headers().etag).toBe(updated.headers().etag);

        expect((await api.delete(`${base}/${music.id}`)).status()).toBe(204);
        const gone = await api.get(`${base}/${music.id}`);
        expect(gone.status()).toBe(404);
        expect((await gone.json()).error.code).toBe("MINISTRY_NOT_FOUND");
        expect((await api.patch(`${base}/${music.id}`, { data: { name: "Music" } })).status()).toBe(404);
        expect((await api.delete(`${base}/${music.id}`)).status()).toBe(404);
        expect((await (await api.get(base)).json()).data.map((m: { name: string }) => m.name)).toEqual(["Sound"]);
        // Its name is free again
        expect((await api.post(base, { data: { name: "Praise" } })).status()).toBe(201);
        await Promise.all([api.dispose(), administrator.context.close()]);
    });

    test("answers 401 without credentials, 404 to a login not linked and 403 to a Link creating, editing or deleting", async ({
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
        // Nor do they, or a Link, edit or delete it
        for (const caller of [member.context.request, request]) {
            expect((await caller.patch(`${base}/${music.id}`, { data: { name: "Praise" } })).status()).toBe(403);
            expect((await caller.delete(`${base}/${music.id}`)).status()).toBe(403);
        }
        expect((await stranger.context.request.delete(`${base}/${music.id}`)).status()).toBe(404);
        expect((await anonymous.patch(`${base}/${music.id}`, { data: { name: "Praise" } })).status()).toBe(401);
        await Promise.all([anonymous.dispose(), administrator.context.close(), stranger.context.close(), member.context.close()]);
    });
});

test.describe("Ministry leaders", () => {
    test("a Church administrator names leaders; a leader names and removes a co-leader and steps down", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const base = `/api/v1/churches/${church.id}/ministries`;
        for (const name of ["Music", "Sound"]) {
            expect((await administrator.context.request.post(base, { data: { name } })).status()).toBe(201);
        }
        const suffix = unique();
        const ana = await plainLink(browser, baseURL!, church, administrator.context.request, `Ana ${suffix}`);
        const bruno = await plainLink(browser, baseURL!, church, administrator.context.request, `Bruno ${suffix}`);

        // The administrator opens Music from its card and names Ana
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/ministries`);
        await page.getByRole("link", { name: "Music", exact: true }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Music" })).toBeVisible();
        await expect(page.getByText("No leader yet")).toBeVisible();
        await page.getByRole("button", { name: "Name leader" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: "Name leader" }).click();
        await expect(dialog.getByText("Choose the person to name leader")).toBeVisible();
        await dialog.getByLabel("Person").fill("ana");
        await dialog
            .page()
            .getByRole("option", { name: `Ana ${suffix}` })
            .click();
        await dialog.getByRole("button", { name: "Name leader" }).click();
        await expect(dialog).toBeHidden();
        const leaders = page.getByRole("list", { name: "Leaders" });
        await expect(leaders.getByRole("listitem")).toHaveCount(1);
        await expect(leaders.getByText(`Ana ${suffix}`)).toBeVisible();
        await expect(leaders.getByRole("button", { name: `Remove Ana ${suffix} as leader` })).toBeVisible();

        // Ana sees she leads Music (only Music), and names Bruno as co-leader
        const anaPage = await ana.context.newPage();
        await anaPage.goto(`/${church.slug}/ministries`);
        const cards = anaPage.getByRole("list", { name: "Ministries of the Church" }).getByRole("listitem");
        await expect(cards.filter({ hasText: "Music" }).getByText("You lead")).toBeVisible();
        await expect(cards.filter({ hasText: "Music" }).getByText(`Ana ${suffix}`)).toBeVisible();
        await expect(cards.filter({ hasText: "Sound" }).getByText("You lead")).toHaveCount(0);
        await anaPage.getByRole("link", { name: "Sound", exact: true }).click();
        await expect(anaPage.getByRole("heading", { level: 1, name: "Sound" })).toBeVisible();
        await expect(anaPage.getByRole("button", { name: "Name leader" })).toHaveCount(0);

        await anaPage.goto(`/${church.slug}/ministries`);
        await anaPage.getByRole("link", { name: "Music", exact: true }).click();
        await anaPage.getByRole("button", { name: "Name leader" }).click();
        const anaDialog = anaPage.getByRole("dialog");
        await anaDialog.getByLabel("Person").fill("bruno");
        await anaPage.getByRole("option", { name: `Bruno ${suffix}` }).click();
        await anaDialog.getByRole("button", { name: "Name leader" }).click();
        await expect(anaDialog).toBeHidden();
        await expect(anaPage.getByText(`Bruno ${suffix} now leads Music`)).toBeVisible();

        // Ana removes Bruno, then steps down, leaving Music without a leader
        await anaPage.getByRole("button", { name: `Remove Bruno ${suffix} as leader` }).click();
        await anaPage.getByRole("alertdialog").getByRole("button", { name: "Remove leader" }).click();
        await expect(anaPage.getByText(`Bruno ${suffix} no longer leads Music`)).toBeVisible();
        await anaPage.getByRole("button", { name: "Step down" }).click();
        await anaPage.getByRole("alertdialog").getByRole("button", { name: "Step down" }).click();
        await expect(anaPage.getByText("You no longer lead Music")).toBeVisible();
        await expect(anaPage.getByText("No leader yet")).toBeVisible();
        await expect(anaPage.getByRole("button", { name: "Name leader" })).toHaveCount(0);
        await Promise.all([administrator.context.close(), ana.context.close(), bruno.context.close()]);
    });

    test("a plain Link sees leaders without managing them; the Instance administrator reads them", async ({
        page,
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const base = `/api/v1/churches/${church.id}/ministries`;
        const music = await (await administrator.context.request.post(base, { data: { name: "Music" } })).json();
        const suffix = unique();
        const ana = await plainLink(browser, baseURL!, church, administrator.context.request, `Ana ${suffix}`);
        expect(
            (await administrator.context.request.post(`${base}/${music.id}/leaders`, { data: { personId: ana.personId } })).status(),
        ).toBe(201);
        const member = await plainLink(browser, baseURL!, church, administrator.context.request);

        const memberPage = await member.context.newPage();
        await memberPage.goto(`/${church.slug}/ministries/${music.id}`);
        await expect(memberPage.getByRole("list", { name: "Leaders" }).getByText(`Ana ${suffix}`)).toBeVisible();
        await expect(memberPage.getByRole("button", { name: "Name leader" })).toHaveCount(0);
        await expect(memberPage.getByRole("button", { name: /Remove/ })).toHaveCount(0);

        await page.goto(`/${church.slug}/ministries/${music.id}`);
        await expect(page.getByRole("complementary", { name: "Read-only view" })).toBeVisible();
        await expect(page.getByRole("list", { name: "Leaders" }).getByText(`Ana ${suffix}`)).toBeVisible();
        await expect(page.getByRole("button", { name: "Name leader" })).toHaveCount(0);

        // Another Church's or an unknown Ministry is not found
        expect((await memberPage.goto(`/${church.slug}/ministries/unknown`))?.status()).toBe(404);
        await Promise.all([administrator.context.close(), ana.context.close(), member.context.close()]);
    });

    test("names, lists and removes leaders and searches candidates with an API key", async ({ request, browser, baseURL, playwright }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const page = await administrator.context.newPage();
        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill("Leaders sync");
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const api = await playwright.request.newContext({
            baseURL,
            storageState: { cookies: [], origins: [] },
            extraHTTPHeaders: { "x-api-key": key },
        });
        const base = `/api/v1/churches/${church.id}/ministries`;
        const music = await (await api.post(base, { data: { name: "Music" } })).json();
        const suffix = unique();
        const ana = await plainLink(browser, baseURL!, church, administrator.context.request, `Ana ${suffix}`);

        // Candidates: Person id, name and photo, never the e-mail
        const candidates = await (await api.post(`${base}/${music.id}/leader-candidates/search`, { data: { search: "ana" } })).json();
        expect(candidates.data).toEqual([{ personId: ana.personId, name: `Ana ${suffix}`, photo: null }]);
        const byEmail = await api.post(`${base}/${music.id}/leader-candidates/search`, { data: { search: ana.user.email } });
        expect((await byEmail.json()).data).toEqual([]);

        const named = await api.post(`${base}/${music.id}/leaders`, { data: { personId: ana.personId } });
        expect(named.status()).toBe(201);
        expect(await named.json()).toEqual({ personId: ana.personId, name: `Ana ${suffix}`, photo: null });
        // Naming again changes nothing: 200, not 201
        expect((await api.post(`${base}/${music.id}/leaders`, { data: { personId: ana.personId } })).status()).toBe(200);
        expect(await (await api.get(`${base}/${music.id}/leaders`)).json()).toMatchObject({
            data: [{ personId: ana.personId, name: `Ana ${suffix}` }],
            pagination: { total: 1 },
        });
        const list = await (await api.get(base)).json();
        expect(list.data[0]).toMatchObject({ leaders: [{ personId: ana.personId }], leading: false, canManageLeaders: true });

        expect((await api.delete(`${base}/${music.id}/leaders/${ana.personId}`)).status()).toBe(204);
        const gone = await api.delete(`${base}/${music.id}/leaders/${ana.personId}`);
        expect(gone.status()).toBe(404);
        expect((await gone.json()).error.code).toBe("MINISTRY_LEADER_NOT_FOUND");
        await Promise.all([api.dispose(), administrator.context.close(), ana.context.close()]);
    });

    test("answers 400, 401, 403 to a plain Link and the Instance administrator, and 404 for anyone without an active Link", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const base = `/api/v1/churches/${church.id}/ministries`;
        const music = await (await administrator.context.request.post(base, { data: { name: "Music" } })).json();
        const leaders = `${base}/${music.id}/leaders`;
        const member = await plainLink(browser, baseURL!, church, administrator.context.request);

        expect((await administrator.context.request.post(leaders, { data: {} })).status()).toBe(400);
        const anonymous = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        expect((await anonymous.get(leaders)).status()).toBe(401);
        expect((await anonymous.post(leaders, { data: { personId: member.personId } })).status()).toBe(401);

        // A plain Link and the Instance administrator see the leaders but can't name, remove or search
        for (const caller of [member.context.request, request]) {
            expect((await caller.get(leaders)).status()).toBe(200);
            expect((await caller.post(leaders, { data: { personId: member.personId } })).status()).toBe(403);
            expect((await caller.get(`${base}/${music.id}/leader-candidates`)).status()).toBe(403);
            expect((await caller.delete(`${leaders}/${member.personId}`)).status()).toBe(403);
        }

        // A login without an active Link in the Church can't be named
        const stranger = await newUserContext(browser, baseURL!);
        const strangerId = (await (await stranger.context.request.get("/api/v1/me")).json()).personId;
        const notLinked = await administrator.context.request.post(leaders, { data: { personId: strangerId } });
        expect(notLinked.status()).toBe(404);
        expect((await notLinked.json()).error.code).toBe("LEADER_CANDIDATE_NOT_FOUND");
        // Nor do they reach the Church
        expect((await stranger.context.request.get(leaders)).status()).toBe(404);
        expect((await administrator.context.request.get(`${base}/unknown/leaders`)).status()).toBe(404);
        await Promise.all([anonymous.dispose(), administrator.context.close(), member.context.close(), stranger.context.close()]);
    });
});

test.describe("Who serves in a Ministry", () => {
    test("leaders and administrators add and remove people; everyone sees them by name and a person serving leaves", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/ministries`;
        const music = await (await api.post(base, { data: { name: "Music" } })).json();
        const suffix = unique();
        await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name: `Carla ${suffix}`, phone: "+5511987650011" } });
        const member = await plainLink(browser, baseURL!, church, administrator.context.request, `Eva ${suffix}`);

        // The administrator adds Carla (no login) from the Ministry page and sees her phone
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/ministries/${music.id}`);
        await expect(page.getByText("No one serves in this Ministry yet")).toBeVisible();
        await page.getByRole("button", { name: "Add person" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Person").fill("carla");
        await page.getByRole("option", { name: `Carla ${suffix}` }).click();
        await dialog.getByRole("button", { name: "Add person" }).click();
        await expect(dialog).toBeHidden();
        await expect(page.getByText(`Carla ${suffix} now serves in Music`)).toBeVisible();
        const people = page.getByRole("list", { name: "People" });
        await expect(people.getByRole("listitem")).toHaveCount(1);
        await expect(people.getByRole("listitem").first()).toContainText("+55 11 98765 0011");

        // Registering from the Ministry starts in it
        await page.getByRole("button", { name: "Register person" }).click();
        const register = page.getByRole("dialog", { name: "Register person" });
        await expect(register.getByRole("checkbox", { name: "Music" })).toBeChecked();
        await register.getByLabel("Name").fill(`Davi ${suffix}`);
        await register.getByLabel("E-mail").fill(`davi-${suffix}@example.com`);
        await register.getByRole("button", { name: "Register", exact: true }).click();
        await expect(register).toBeHidden();
        await expect(people.getByRole("listitem")).toHaveCount(2);

        // Eva, linked without a role, is added through the API: she sees names only, can't add, and leaves
        expect((await api.post(`${base}/${music.id}/people`, { data: { personId: member.personId } })).status()).toBe(201);
        const evaPage = await member.context.newPage();
        await evaPage.goto(`/${church.slug}/ministries/${music.id}`);
        const evaPeople = evaPage.getByRole("list", { name: "People" });
        await expect(evaPeople.getByText(`Carla ${suffix}`)).toBeVisible();
        await expect(evaPeople).not.toContainText("98765");
        await expect(evaPage.getByRole("button", { name: "Add person" })).toHaveCount(0);
        await expect(evaPage.getByText("You serve")).toBeVisible();
        await evaPage.getByRole("button", { name: "Leave this Ministry" }).click();
        await evaPage.getByRole("alertdialog").getByRole("button", { name: "Leave Ministry" }).click();
        await expect(evaPage.getByText("You no longer serve in Music")).toBeVisible();
        await expect(evaPeople.getByText(`Eva ${suffix}`)).toHaveCount(0);
        await expect(evaPage.getByRole("button", { name: "Leave this Ministry" })).toHaveCount(0);

        // The administrator removes Carla
        await page.reload();
        await page.getByRole("button", { name: `Remove Carla ${suffix} from this Ministry` }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Remove person" }).click();
        await expect(page.getByText(`Carla ${suffix} no longer serves in Music`)).toBeVisible();
        await expect(people.getByRole("listitem")).toHaveCount(1);
        await Promise.all([administrator.context.close(), member.context.close()]);
    });

    test("the People list shows Ministries as chips, filters by them and edits them on the Ministries tab", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/ministries`;
        const music = await (await api.post(base, { data: { name: "Music" } })).json();
        await api.post(base, { data: { name: "Sound" } });
        const suffix = unique();
        const carla = await (
            await api.post(`/api/v1/churches/${church.id}/persons`, {
                data: { name: `Carla ${suffix}`, phone: "+5511987650012", ministryIds: [music.id] },
            })
        ).json();
        expect(carla.ministries).toMatchObject([{ id: music.id, name: "Music", serving: true, leader: false }]);

        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/people`);
        await expect(page.getByRole("row", { name: new RegExp(`Carla ${suffix}`) })).toContainText("Music");
        const filters = page.getByRole("navigation", { name: "Filter people" });
        await filters.getByRole("link", { name: "No Ministry 1" }).click();
        await expect(page.getByRole("row", { name: new RegExp(`Carla ${suffix}`) })).toHaveCount(0);
        await expect(page.getByRole("row", { name: new RegExp(administrator.user.name) })).toBeVisible();

        await page.goto(`/${church.slug}/people`);
        await page.getByRole("combobox", { name: "Filter by Ministry" }).click();
        await page.getByRole("option", { name: "Music" }).click();
        await expect(page).toHaveURL(new RegExp(`ministryId=${music.id}`));
        await expect(page.getByRole("row")).toHaveCount(2);

        // Ministries tab: remove Music, add Sound
        await page.getByRole("link", { name: new RegExp(`Carla ${suffix}`) }).click();
        const person = page.getByRole("dialog", { name: `Carla ${suffix}` });
        await person.getByRole("tab", { name: "Ministries" }).click();
        const removeFromMusic = person.getByRole("button", { name: `Remove Carla ${suffix} from Music` });
        const target = await removeFromMusic.boundingBox();
        expect(target!.width).toBeGreaterThanOrEqual(24);
        expect(target!.height).toBeGreaterThanOrEqual(24);
        await removeFromMusic.click();
        const question = page.getByRole("alertdialog", { name: `Remove Carla ${suffix} from Music?` });
        await expect(question).toContainText("Their Positions in this Ministry are lost");
        await expectAccessible(page, { label: "Remove from a Ministry, confirmation" });
        await question.getByRole("button", { name: "Cancel" }).click();
        await expect(question).toHaveCount(0);
        await expect(person.getByRole("list", { name: `Ministries of Carla ${suffix}` })).toContainText("Music");
        await removeFromMusic.click();
        await question.getByRole("button", { name: "Remove person" }).click();
        await expect(page.getByText(`Carla ${suffix} no longer serves in Music`)).toBeVisible();
        await expect(person.getByText("Doesn’t serve in any Ministry yet.")).toBeVisible();
        await person.getByRole("combobox", { name: "Add to a Ministry" }).click();
        await page.getByRole("option", { name: "Sound" }).click();
        await expect(page.getByText(`Carla ${suffix} now serves in Sound`)).toBeVisible();
        await expect(person.getByRole("list", { name: `Ministries of Carla ${suffix}` })).toContainText("Sound");
        await administrator.context.close();
    });

    test("lists, adds and removes people and searches candidates through the API, with its 400, 401, 403 and 404", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const page = await administrator.context.newPage();
        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill("Serving sync");
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const api = await playwright.request.newContext({
            baseURL,
            storageState: { cookies: [], origins: [] },
            extraHTTPHeaders: { "x-api-key": key },
        });
        const base = `/api/v1/churches/${church.id}/ministries`;
        const music = await (await api.post(base, { data: { name: "Music" } })).json();
        const people = `${base}/${music.id}/people`;
        const suffix = unique();
        const carla = await (
            await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name: `Carla ${suffix}`, phone: "+5511987650013" } })
        ).json();
        const member = await plainLink(browser, baseURL!, church, administrator.context.request, `Eva ${suffix}`);

        // Candidates: id, name and photo, by name only
        const candidates = await api.post(`${base}/${music.id}/people-candidates/search`, { data: { search: "carla" } });
        expect((await candidates.json()).data).toEqual([{ personId: carla.id, name: `Carla ${suffix}`, photo: null }]);
        const added = await api.post(people, { data: { personId: carla.id } });
        expect(added.status()).toBe(201);
        expect(await added.json()).toEqual({ personId: carla.id, name: `Carla ${suffix}`, photo: null });
        expect((await api.post(people, { data: { personId: carla.id } })).status()).toBe(200);
        expect(await (await api.get(people)).json()).toEqual({
            data: [
                {
                    personId: carla.id,
                    name: `Carla ${suffix}`,
                    photo: null,
                    minor: false,
                    phone: "+5511987650013",
                    email: null,
                    active: true,
                    allPositions: true,
                    positions: [],
                    hasNoActivePositions: false,
                    updatedAt: expect.any(String),
                },
            ],
            pagination: { page: 1, pageSize: 20, total: 1 },
        });
        expect((await api.post(people, { data: {} })).status()).toBe(400);
        const unknown = await api.post(people, { data: { personId: "unknown" } });
        expect(unknown.status()).toBe(404);
        expect((await unknown.json()).error.code).toBe("MINISTRY_PERSON_CANDIDATE_NOT_FOUND");

        // A plain Link sees names, photos and Position tags only, can't add (not even themselves) nor see the inactive, and may leave
        const memberApi = member.context.request;
        expect((await (await memberApi.get(people)).json()).data).toEqual([
            { personId: carla.id, name: `Carla ${suffix}`, photo: null, allPositions: true, positions: [] },
        ]);
        expect((await memberApi.post(people, { data: { personId: member.personId } })).status()).toBe(403);
        expect((await memberApi.get(`${people}?filter=inactive`)).status()).toBe(403);
        expect((await memberApi.delete(`${people}/${carla.id}`)).status()).toBe(403);
        expect((await api.post(people, { data: { personId: member.personId } })).status()).toBe(201);
        expect((await memberApi.delete(`${people}/${member.personId}`)).status()).toBe(204);

        const anonymous = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        expect((await anonymous.get(people)).status()).toBe(401);
        expect((await api.delete(`${people}/${carla.id}`)).status()).toBe(204);
        const gone = await api.delete(`${people}/${carla.id}`);
        expect(gone.status()).toBe(404);
        expect((await gone.json()).error.code).toBe("MINISTRY_PERSON_NOT_FOUND");
        // Leaders need a login
        const leader = await api.post(`${base}/${music.id}/leaders`, { data: { personId: carla.id } });
        expect(leader.status()).toBe(409);
        expect((await leader.json()).error.code).toBe("PERSON_WITHOUT_LOGIN");
        await Promise.all([api.dispose(), anonymous.dispose(), administrator.context.close(), member.context.close()]);
    });
});

test("minor Ministry leaders are marked in cards and leader lists only for administrators and leaders", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const young = await newUserContext(browser, baseURL!, {}, "Young Leader");
    const personId = await linkToChurch(api, church, young);
    expect(
        (
            await api.patch(`/api/v1/churches/${church.id}/persons/${personId}`, {
                data: { guardian: { name: "Guardian", email: `guardian-${unique()}@example.com` } },
            })
        ).ok(),
    ).toBe(true);
    const ministry = await (await api.post(`/api/v1/churches/${church.id}/ministries`, { data: { name: "Young musicians" } })).json();
    expect((await api.post(`/api/v1/churches/${church.id}/ministries/${ministry.id}/leaders`, { data: { personId } })).status()).toBe(201);
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/ministries`);
    await expect(page.getByText("Young Leader", { exact: true })).toBeVisible();
    await expect(page.getByText("Minor", { exact: true })).toBeVisible();
    await page.goto(`/${church.slug}/ministries/${ministry.id}`);
    await expect(page.getByRole("list", { name: "Leaders", exact: true }).getByText("Minor", { exact: true })).toBeVisible();
    const leaderPage = await young.context.newPage();
    await leaderPage.goto(`/${church.slug}/ministries/${ministry.id}`);
    await expect(leaderPage.getByRole("list", { name: "Leaders", exact: true }).getByText("Minor", { exact: true })).toBeVisible();
    const reader = await newUserContext(browser, baseURL!, {}, "Ordinary reader");
    await linkToChurch(api, church, reader);
    const readerPage = await reader.context.newPage();
    await readerPage.goto(`/${church.slug}/ministries/${ministry.id}`);
    await expect(readerPage.getByText("Young Leader", { exact: true })).toBeVisible();
    await expect(readerPage.getByText("Minor", { exact: true })).toHaveCount(0);
    expect(
        (await (await reader.context.request.get(`/api/v1/churches/${church.id}/ministries/${ministry.id}/leaders`)).json()).data[0],
    ).not.toHaveProperty("minor");
    await Promise.all([administrator.context.close(), young.context.close(), reader.context.close()]);
});

test("deleting a Ministry is blocked with named Service and series references until those plans are cleared", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const page = await administrator.context.newPage();
    try {
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        const implicitSound = `implicit:${sound.id}`;

        // A past Service (should not block and should keep history), a future one-off Service and an active series.
        const past = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Past assembly",
                    localDate: "2020-01-10",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitSound }] }],
                },
            })
        ).json();
        const future = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Youth night",
                    localDate: "2028-03-18",
                    startTime: "18:00",
                    endTime: "20:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitSound }] }],
                },
            })
        ).json();
        const series = await (
            await api.post(`${base}/service-series`, {
                data: {
                    name: "Sabbath worship",
                    weekday: 6,
                    effectiveStartDate: "2028-03-01",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitSound }] }],
                },
            })
        ).json();

        // API returns 409 MINISTRY_IN_USE naming the future Service and active series (never the past Service).
        const blockedApi = await api.delete(`${base}/ministries/${sound.id}`);
        expect(blockedApi.status()).toBe(409);
        expect(await blockedApi.json()).toMatchObject({
            error: {
                code: "MINISTRY_IN_USE",
                details: {
                    services: [expect.objectContaining({ id: future.id, name: "Youth night", localDate: "2028-03-18" })],
                    series: [expect.objectContaining({ id: series.id, name: "Sabbath worship", weekday: 6 })],
                    totalServices: 1,
                    totalSeries: 1,
                },
            },
        });

        // Browser attempt shows the blocking references dialog naming both references.
        await page.goto(`/${church.slug}/ministries`);
        await page.getByRole("button", { name: "Actions for Sound" }).click();
        await page.getByRole("menuitem", { name: "Delete" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Delete Ministry" }).click();

        const blockedDialog = page.getByRole("dialog", { name: "Cannot delete Sound" });
        await expect(blockedDialog).toBeVisible();
        await expect(blockedDialog.getByRole("link", { name: "Youth night" })).toBeVisible();
        await expect(blockedDialog.getByRole("link", { name: "Sabbath worship" })).toBeVisible();
        await blockedDialog.getByRole("button", { name: "Close" }).click();
        await expect(blockedDialog).toBeHidden();

        // Clear the references from the future Service and the weekly series, then delete Sound.
        expect((await api.patch(`${base}/services/${future.id}`, { data: { ministries: [] } })).status()).toBe(200);
        expect(
            (await api.patch(`${base}/service-series/${series.id}`, { data: { effectiveDate: "2028-03-01", ministries: [] } })).status(),
        ).toBe(200);

        await page.getByRole("button", { name: "Actions for Sound" }).click();
        await page.getByRole("menuitem", { name: "Delete" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Delete Ministry" }).click();
        await expect(page.getByText("Ministry Sound deleted", { exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Sound", exact: true })).toHaveCount(0);

        // Past Service retains Sound's name for history.
        const history = await (await api.get(`${base}/services/${past.id}`)).json();
        expect(history.ministries).toEqual([expect.objectContaining({ ministryId: sound.id, name: "Sound" })]);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test.describe("Person Positions in a Ministry", () => {
    test("manager edits specific Positions, sees post-archive warning, non-manager sees badges read-only, and passes accessibility", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const suffix = unique();
        const ana = await plainLink(browser, baseURL!, church, api, `Ana ${suffix}`);
        const bruno = await plainLink(browser, baseURL!, church, api, `Bruno ${suffix}`);
        const member = await plainLink(browser, baseURL!, church, api, `Clara ${suffix}`);

        const adminPage = await administrator.context.newPage();
        const memberPage = await member.context.newPage();
        try {
            const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
            const guitar = await (
                await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Guitar", defaultCoverage: 1 } })
            ).json();
            await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Vocals", defaultCoverage: 2 } });
            expect((await api.post(`${base}/ministries/${music.id}/people`, { data: { personId: ana.personId } })).status()).toBe(201);
            expect((await api.post(`${base}/ministries/${music.id}/people`, { data: { personId: bruno.personId } })).status()).toBe(201);

            await adminPage.goto(`/${church.slug}/ministries/${music.id}`);
            const peopleList = adminPage.getByRole("list", { name: "People" });
            const anaRow = peopleList.getByRole("listitem").filter({ hasText: `Ana ${suffix}` });
            const brunoRow = peopleList.getByRole("listitem").filter({ hasText: `Bruno ${suffix}` });

            // Newly added people default to any Position (no extra badge shown)
            await expect(anaRow.getByText("Guitar", { exact: true })).toHaveCount(0);
            await expect(brunoRow.getByText("Guitar", { exact: true })).toHaveCount(0);

            // Manager opens dialog, validates empty specific selection, then selects Guitar
            await anaRow.getByRole("button", { name: `Edit Positions for Ana ${suffix}` }).click();
            const dialog = adminPage.getByRole("dialog", { name: `Positions for Ana ${suffix}` });
            await expect(dialog).toBeVisible();
            await dialog.getByRole("radio", { name: /Specific Positions/ }).check();
            await dialog.getByRole("button", { name: "Save Positions" }).click();
            await expect(dialog.getByText("Choose at least one Position")).toBeVisible();
            await dialog.getByRole("checkbox", { name: "Guitar", exact: true }).click();
            await expectAccessible(adminPage, { label: "edit person Positions dialog", colorSchemes: ["light", "dark"] });
            await dialog.getByRole("button", { name: "Save Positions" }).click();
            await expect(dialog).toBeHidden();
            await expect(adminPage.getByText(`Positions updated for Ana ${suffix}`, { exact: true })).toBeVisible();
            await expect(anaRow.getByText("Guitar", { exact: true })).toBeVisible();
            await expect(brunoRow.getByText("Guitar", { exact: true })).toHaveCount(0);

            // Non-manager sees discrete Position badge without edit controls or warnings
            await memberPage.goto(`/${church.slug}/ministries/${music.id}`);
            const memberPeopleList = memberPage.getByRole("list", { name: "People" });
            const memberAnaRow = memberPeopleList.getByRole("listitem").filter({ hasText: `Ana ${suffix}` });
            await expect(memberAnaRow.getByText("Guitar", { exact: true })).toBeVisible();
            await expect(memberPeopleList.getByRole("button", { name: /Edit Positions/ })).toHaveCount(0);

            // Archive Guitar -> manager sees "No active Positions" warning badge; non-manager does not
            expect((await api.post(`${base}/ministries/${music.id}/positions/${guitar.id}/archive`)).status()).toBe(200);
            await adminPage.reload();
            await expect(anaRow.getByText("No active Positions", { exact: true })).toBeVisible();
            await expect(anaRow.getByText("Guitar", { exact: true })).toHaveCount(0);
            await expectAccessible(adminPage, { label: "Ministry page with no active Positions warning", colorSchemes: ["light", "dark"] });

            await memberPage.reload();
            await expect(memberAnaRow.getByText("No active Positions", { exact: true })).toHaveCount(0);
            await expect(memberAnaRow.getByText("Guitar", { exact: true })).toHaveCount(0);

            // Manager switches Ana to Vocals -> warning clears; then switches back to Any Position -> badge clears
            await anaRow.getByRole("button", { name: `Edit Positions for Ana ${suffix}` }).click();
            await dialog.getByRole("checkbox", { name: "Vocals", exact: true }).click();
            await dialog.getByRole("button", { name: "Save Positions" }).click();
            await expect(dialog).toBeHidden();
            await expect(anaRow.getByText("No active Positions", { exact: true })).toHaveCount(0);
            await expect(anaRow.getByText("Vocals", { exact: true })).toBeVisible();

            await anaRow.getByRole("button", { name: `Edit Positions for Ana ${suffix}` }).click();
            await dialog.getByRole("radio", { name: /Any Position/ }).check();
            await dialog.getByRole("button", { name: "Save Positions" }).click();
            await expect(dialog).toBeHidden();
            await expect(anaRow.getByText("Vocals", { exact: true })).toHaveCount(0);
        } finally {
            await ana.context.close();
            await bruno.context.close();
            await member.context.close();
            await administrator.context.close();
        }
    });

    test("API exposes Person Positions and enforces status codes (200, 400, 401, 403, 404) and API-key access", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator } = await newChurch(request, browser, baseURL!);
        const adminApi = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const suffix = unique();
        const ana = await plainLink(browser, baseURL!, church, adminApi, `Ana ${suffix}`);
        const soundLeader = await plainLink(browser, baseURL!, church, adminApi, `Leo ${suffix}`);
        const member = await plainLink(browser, baseURL!, church, adminApi, `Eva ${suffix}`);

        const adminPage = await administrator.context.newPage();
        await adminPage.goto("/api-keys");
        await adminPage.getByRole("button", { name: "New API key" }).click();
        await adminPage.getByLabel("Name").fill("Person positions sync");
        await adminPage.getByRole("button", { name: "Create key" }).click();
        const key = await adminPage.getByLabel("Key", { exact: true }).inputValue();
        const keyApi = await playwright.request.newContext({
            baseURL,
            storageState: { cookies: [], origins: [] },
            extraHTTPHeaders: { "x-api-key": key },
        });
        const anonApi = await playwright.request.newContext({
            baseURL,
            storageState: { cookies: [], origins: [] },
        });

        try {
            const music = await (await adminApi.post(`${base}/ministries`, { data: { name: "Music" } })).json();
            const sound = await (await adminApi.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
            const keyboard = await (
                await adminApi.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Keyboard", defaultCoverage: 1 } })
            ).json();
            const archived = await (
                await adminApi.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Drums", defaultCoverage: 1 } })
            ).json();
            await adminApi.post(`${base}/ministries/${music.id}/positions/${archived.id}/archive`);
            const mixer = await (
                await adminApi.post(`${base}/ministries/${sound.id}/positions`, { data: { name: "Mixer", defaultCoverage: 1 } })
            ).json();

            await adminApi.post(`${base}/ministries/${music.id}/people`, { data: { personId: ana.personId } });
            await adminApi.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: soundLeader.personId } });

            const personUrl = `${base}/ministries/${music.id}/people/${ana.personId}`;

            // 401 unauthenticated
            expect((await anonApi.patch(personUrl, { data: { allPositions: true } })).status()).toBe(401);

            // 403 for regular member and leader of another Ministry
            expect(
                (await member.context.request.patch(personUrl, { data: { allPositions: false, positionIds: [keyboard.id] } })).status(),
            ).toBe(403);
            expect(
                (
                    await soundLeader.context.request.patch(personUrl, { data: { allPositions: false, positionIds: [keyboard.id] } })
                ).status(),
            ).toBe(403);

            // 400 for empty list, archived Position, other Ministry Position, unknown Position
            expect((await keyApi.patch(personUrl, { data: { allPositions: false, positionIds: [] } })).status()).toBe(400);
            for (const badId of [archived.id, mixer.id, "unknown-pos"]) {
                const res = await keyApi.patch(personUrl, { data: { allPositions: false, positionIds: [badId] } });
                expect(res.status()).toBe(400);
                expect(await res.json()).toMatchObject({ error: { code: "MINISTRY_PERSON_POSITION_INVALID" } });
            }

            // 404 for person not serving in Music and unknown Ministry
            const notServing = await keyApi.patch(`${base}/ministries/${music.id}/people/${member.personId}`, {
                data: { allPositions: true },
            });
            expect(notServing.status()).toBe(404);
            expect(await notServing.json()).toMatchObject({ error: { code: "MINISTRY_PERSON_NOT_FOUND" } });
            expect(
                (await keyApi.patch(`${base}/ministries/unknown/people/${ana.personId}`, { data: { allPositions: true } })).status(),
            ).toBe(404);

            // 200 via API key: set specific Position and verify GET + ETag / 412 If-Match
            const updated = await keyApi.patch(personUrl, { data: { allPositions: false, positionIds: [keyboard.id] } });
            expect(updated.status()).toBe(200);
            const updatedEtag = updated.headers().etag;
            expect(updatedEtag).toBeTruthy();
            expect(await updated.json()).toMatchObject({
                personId: ana.personId,
                allPositions: false,
                positions: [{ id: keyboard.id, name: "Keyboard" }],
                hasNoActivePositions: false,
                updatedAt: expect.any(String),
            });

            const listManager = await (await keyApi.get(`${base}/ministries/${music.id}/people`)).json();
            expect(listManager.data).toEqual([
                expect.objectContaining({
                    personId: ana.personId,
                    allPositions: false,
                    positions: [{ id: keyboard.id, name: "Keyboard" }],
                    hasNoActivePositions: false,
                    updatedAt: expect.any(String),
                }),
            ]);

            const listMember = await (await member.context.request.get(`${base}/ministries/${music.id}/people`)).json();
            expect(listMember.data).toEqual([
                expect.objectContaining({
                    personId: ana.personId,
                    allPositions: false,
                    positions: [{ id: keyboard.id, name: "Keyboard" }],
                }),
            ]);
            expect(listMember.data[0]).not.toHaveProperty("hasNoActivePositions");
            expect(listMember.data[0]).not.toHaveProperty("updatedAt");

            // 200 back to any Position with current ETag, then 412 with stale ETag
            const reset = await keyApi.patch(personUrl, {
                data: { allPositions: true },
                headers: { "If-Match": updatedEtag },
            });
            expect(reset.status()).toBe(200);
            expect(await reset.json()).toMatchObject({ allPositions: true, positions: [], hasNoActivePositions: false });
            expect((await keyApi.patch(personUrl, { data: { allPositions: true }, headers: { "If-Match": updatedEtag } })).status()).toBe(
                412,
            );
        } finally {
            await keyApi.dispose();
            await anonApi.dispose();
            await ana.context.close();
            await soundLeader.context.close();
            await member.context.close();
            await administrator.context.close();
        }
    });
});

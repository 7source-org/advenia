import { type Page, expect, test } from "@playwright/test";
import { ADMIN, CHURCH } from "../setup/accounts";
import { churchRunByNewLogin, createChurchRunBy, kenyaChurch, linkToChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

/** Creates a key on the API keys screen (reached from the menu of `churchSlug`) and returns its value. */
async function createKey(page: Page, churchSlug: string, name: string, access: "Read only" | "Read and write" = "Read and write") {
    await page.goto(`/${churchSlug}`);
    await page.getByRole("link", { name: "API keys" }).click();
    await expect(page).toHaveURL("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill(name);
    if (access === "Read only") {
        await page.getByLabel("Access").click();
        await page.getByRole("option", { name: access }).click();
    }
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    await page.getByRole("button", { name: "Done" }).click();
    return key;
}

test("an API key created in the UI authenticates API calls until it is revoked", async ({ page, playwright, baseURL }) => {
    const name = `Integration ${Date.now()}`;

    // Create the key in the UI, reached from the Church's menu (the full value is shown only once)
    await page.goto(`/${CHURCH.slug}`);
    await page.getByRole("link", { name: "API keys" }).click();
    await expect(page).toHaveURL("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Expiration").click();
    await page.getByRole("option", { name: "1 year" }).click();
    await expect(page.getByLabel("Expiration")).toContainText("1 year");
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    expect(key).toMatch(/^sk_/);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
    const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).getUTCFullYear();
    await expect(page.getByRole("row", { name })).toContainText(String(expires));

    // Another system calls the API with the key (no cookies)
    const integration = await playwright.request.newContext({
        baseURL,
        // no cookies: only the key authenticates
        ...signedOut,
        extraHTTPHeaders: { "x-api-key": key },
    });
    const me = await integration.get("/api/v1/me");
    expect(me.status()).toBe(200);
    expect(await me.json()).toMatchObject({ email: ADMIN.email, authenticatedVia: "apiKey" });

    expect((await integration.get("/api/v1/instance/ai")).status()).toBe(403);
    expect((await integration.patch("/api/v1/instance/ai", { data: { op: "configure", enabled: false } })).status()).toBe(403);

    // Revoke it in the UI
    await page
        .getByRole("row", { name })
        .getByRole("button", { name: /Revoke/ })
        .click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
    await expect(page.getByText("API key revoked")).toBeVisible();

    // The key no longer works
    expect((await integration.get("/api/v1/me")).status()).toBe(401);
    await integration.dispose();
});

test("the confirmation shows that it works, stays while it saves and, refused, tells why", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();
    const name = `Revoked twice ${Date.now()}`;
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByRole("button", { name: "Create key" }).click();
    await page.getByRole("button", { name: "Done" }).click();
    const other = await context.newPage();
    await other.goto("/api-keys");

    // Held on its way, so what shows meanwhile can be looked at
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api-keys", async (route) => {
        if (route.request().method() === "POST") await held;
        await route.continue();
    });
    await page.getByRole("button", { name: `Revoke ${name}` }).click();
    const question = page.getByRole("alertdialog");
    await question.getByRole("button", { name: "Revoke" }).click();
    const working = question.getByRole("button", { name: "Please wait…" });
    await expect(working).toBeFocused();
    const spinner = working.locator("[data-slot=spinner]");
    await expect(spinner).toHaveCSS("animation-name", "spin");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(spinner).toHaveCSS("animation-name", "none");
    await page.keyboard.press("Escape");
    await expect(working).toBeFocused();

    // Revoked in another tab meanwhile
    await other.getByRole("button", { name: `Revoke ${name}` }).click();
    await other.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
    await expect(other.getByRole("alertdialog")).toBeHidden();
    release();
    await expect(question.getByRole("alert")).not.toBeEmpty();
    await expect(question.getByRole("button", { name: "Revoke" })).toBeFocused();
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(question).toBeHidden();
    await context.close();
});

test("an API key acts with its owner's standing, Church by Church", async ({ request, browser, playwright, baseURL }) => {
    const owner = await newUserContext(browser, baseURL!);
    // Run by the key's owner, merely linked, and out of reach
    const runs = await createChurchRunBy(request, owner);
    const { church: linked, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    await linkToChurch(administrator.context.request, linked, owner);
    const outside = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();

    const page = await owner.context.newPage();
    const writeKey = await createKey(page, runs.slug, `Write ${unique()}`);
    const readKey = await createKey(page, runs.slug, `Read ${unique()}`, "Read only");
    const asKey = (key: string) => playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
    const write = await asKey(writeKey);
    const read = await asKey(readKey);

    const assistant = "/api/v1/me/assistant";
    const ownLink = (await (await owner.context.request.get(assistant)).json()).data[0].id;
    for (const accepted of [true, false]) {
        const denied = await write.patch(assistant + "/" + ownLink, { data: { accepted } });
        expect(denied.status()).toBe(403);
        expect((await denied.json()).error.code).toBe("SESSION_REQUIRED");
    }

    // It sees the owner's Churches only
    const mine = await (await write.get("/api/v1/me/church-contexts")).json();
    expect(mine.data.map((church: { id: string }) => church.id).sort()).toEqual([runs.id, linked.id].sort());

    // Where the owner is Church administrator, a write key runs the Church
    const renamed = await write.patch(`/api/v1/churches/${runs.id}`, { data: { name: `${runs.name} renamed` } });
    expect(renamed.status()).toBe(200);
    expect((await write.get(`/api/v1/churches/${runs.id}/persons`)).status()).toBe(200);

    // Where the owner is only linked: reads the Church, any act of the role is 403
    expect((await write.get(`/api/v1/churches/${linked.id}`)).status()).toBe(200);
    const forbidden = await write.patch(`/api/v1/churches/${linked.id}`, { data: { name: "Taken over" } });
    expect(forbidden.status()).toBe(403);
    expect((await forbidden.json()).error.code).toBe("FORBIDDEN");
    expect((await write.get(`/api/v1/churches/${linked.id}/persons`)).status()).toBe(403);

    // Outside the owner's Churches, the Church doesn't exist for the key
    for (const call of [
        write.get(`/api/v1/churches/${outside.id}`),
        write.patch(`/api/v1/churches/${outside.id}`, { data: { name: "Taken over" } }),
    ]) {
        const response = await call;
        expect(response.status()).toBe(404);
        expect((await response.json()).error.code).toBe("CHURCH_NOT_FOUND");
    }

    // A read key reads what its owner may, and changes nothing even where the owner could
    expect((await read.get(`/api/v1/churches/${runs.id}/persons`)).status()).toBe(200);
    const readOnly = await read.patch(`/api/v1/churches/${runs.id}`, { data: { name: "Read only" } });
    expect(readOnly.status()).toBe(403);
    expect((await readOnly.json()).error.code).toBe("INSUFFICIENT_SCOPE");

    await Promise.all([write.dispose(), read.dispose(), owner.context.close(), administrator.context.close()]);
});

import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { churchRunByNewLogin, unique } from "../setup/churches";
import { onChunkWith } from "../setup/hold-chunk";
import { waitForEmail } from "../setup/mailpit";
import { newUserContext } from "../setup/users";

/** A Church whose Privacy notice is published, with a phone in its Data protection contact. */
async function churchWithNotice(request: APIRequestContext, browser: Browser, baseURL: string) {
    const run = await churchRunByNewLogin(request, browser, baseURL);
    const api = run.administrator.context.request;
    const base = `/api/v1/churches/${run.church.id}`;
    const contact = { name: "Privacy desk", email: "privacy@example.com", phone: "+254712345678" };
    expect((await api.patch(base, { data: { dataProtectionContact: contact } })).ok()).toBe(true);
    expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
    return { ...run, api, base };
}

test("the Privacy notice can be read while its editor loads, and nothing moves when it arrives", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    for (const width of [390, 1280]) {
        const page = await administrator.context.newPage();
        await page.setViewportSize({ width, height: 800 });
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        const met = await onChunkWith(page, "ProseMirror", () => held);
        await page.goto(`/${church.slug}/privacy-notice`);
        await expect.poll(() => met.times).toBeGreaterThan(0);
        const heading = page.getByRole("heading", { name: `${church.name} privacy notice` });
        await expect(heading).toBeVisible();
        const editor = page.getByRole("textbox", { name: "Draft" });
        await expect(editor).toHaveCount(0);
        const save = page.getByRole("button", { name: "Save draft" });
        const before = { text: await heading.boundingBox(), under: await save.boundingBox() };

        release();
        await expect(editor).toBeVisible();
        expect({ text: await heading.boundingBox(), under: await save.boundingBox() }).toEqual(before);
        await page.close();
    }
    await administrator.context.close();
});

test("a Report whose viewer was lost on the way is shown by Try again", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const page = await administrator.context.newPage();
    // Turbopack asks for a lost file once more by itself: it stays lost until the person tries again
    let offline = true;
    await onChunkWith(page, 'No "GlobalWorkerOptions.workerSrc" specified', async () => {
        if (offline) return "lost";
    });
    await page.goto(`/${church.slug}/reports/schedules`);
    // The alert of Next.js's own announcer is empty
    await expect(page.getByRole("alert").filter({ hasText: "The Report could not be shown. Try again." })).toBeVisible();
    offline = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText(/^Page 1 of \d+$/)).toBeVisible();
    await administrator.context.close();
});

test("settings and the Church list arrive without the countries and time zones, which a field brings", async ({
    page,
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    // Neither the Church's nor the reader's
    const elsewhere = /Pacific\/Pitcairn|Pitcairn Islands/;
    const own = administrator.context.request;
    // Read by who may change them, and by an Instance administrator who may not
    for (const [reader, path] of [
        [own, `/${church.slug}/settings`],
        [request, `/${church.slug}/settings`],
        [own, "/settings"],
        [request, "/churches"],
    ] as const) {
        const answer = await reader.get(path);
        expect(answer.status(), path).toBe(200);
        expect(await answer.text(), path).not.toMatch(elsewhere);
    }
    await page.goto(`/${church.slug}/settings`);
    await expect(page.getByText("Kenya", { exact: true })).toBeVisible();

    const settings = await administrator.context.newPage();
    await settings.goto(`/${church.slug}/settings`);
    const country = settings.getByRole("combobox", { name: "Country" });
    await expect(country).toHaveValue("Kenya");
    await country.fill("Pitcairn");
    await settings.getByRole("option", { name: "Pitcairn Islands" }).click();
    await expect(settings.getByRole("combobox", { name: "Time zone" })).toHaveValue("Pacific/Pitcairn");
    await administrator.context.close();
});

test("a Privacy notice opened from a link shows its phone formatted", async ({ request, browser, baseURL }) => {
    const { church, administrator, api, base } = await churchWithNotice(request, browser, baseURL!);
    const email = `reader-${unique()}@example.com`;
    expect((await api.post(`${base}/persons`, { data: { name: "Notice Reader", email } })).status()).toBe(201);
    const message = await waitForEmail(email, { subject: /your consent/ });
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const page = await visitor.newPage();
    const phone = page.getByText("+254 712 345678", { exact: true });

    await page.goto(`/${church.slug}/privacy`);
    await expect(phone).toBeVisible();
    await page.goto(message.link!);
    await expect(phone).toBeVisible();
    await page.getByRole("button", { name: "Consent", exact: true }).click();
    await page.getByRole("link", { name: "Manage consent" }).click();
    // Same version consented to and current: shown once
    await expect(phone).toHaveCount(1);
    await visitor.close();
    await administrator.context.close();
});

test("the font arrives as WOFF2", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    const page = await context.newPage();
    const fonts: string[] = [];
    page.on("response", (response) => {
        if (response.request().resourceType() === "font") fonts.push(new URL(response.url()).pathname);
    });
    await page.goto("/settings");
    await page.evaluate(() => document.fonts.ready);
    expect(fonts).toEqual([expect.stringMatching(/\.woff2$/)]);
    expect(await page.evaluate(() => [...document.fonts].filter(({ status }) => status === "loaded").length)).toBeGreaterThan(0);
    await context.close();
});

import { newUserContext } from "../setup/users";
import { expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { withoutConnection } from "../setup/lost-connection";
import { waitForEmail } from "../setup/mailpit";

async function readyChurch(...args: Parameters<typeof churchRunByNewLogin>) {
    const result = await churchRunByNewLogin(...args);
    const api = result.administrator.context.request;
    expect(
        (
            await api.patch(`/api/v1/churches/${result.church.id}`, {
                data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } },
            })
        ).ok(),
    ).toBe(true);
    expect((await api.post(`/api/v1/churches/${result.church.id}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
    return result;
}

test("Consent request from Mailpit: read the notice, consent, and see proof in the Person dialog", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const email = `consent-${unique()}@example.com`;
    const created = await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
        data: { name: "Consent Reader", email },
    });
    expect(created.status()).toBe(201);
    const person = await created.json();
    expect(person.consent.state).toBe("pending");
    const message = await waitForEmail(email, { subject: /your consent/ });
    expect(message.link).toContain("/consent/");
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const page = await visitor.newPage();
    await page.goto(message.link!);
    await expect(page.getByRole("heading", { name: "Your consent", exact: true })).toBeVisible();
    await expect(page.getByText("Privacy desk", { exact: true })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Consent", exact: true }).click();
    await expect(page.getByText("Your consent was recorded", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Manage consent" })).toHaveAttribute("href", /\/consent-management\//);
    await expectAccessible(page);
    // The whole address is shown, copied, and opens on its own
    await visitor.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy link", exact: true }).click();
    await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
    const kept = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(kept).pathname).toMatch(/^\/consent-management\//);
    await expect(page.getByText(kept, { exact: true })).toBeVisible();
    await page.goto(kept);
    await expect(page.getByRole("heading", { name: "Manage consent", exact: true })).toBeVisible();
    const confirmation = await waitForEmail(email, { subject: /consent recorded/ });
    expect(confirmation.link).toContain("/consent-management/");
    await page.goto(message.link!);
    await expect(page.getByText(/This link is no longer valid/)).toBeVisible();
    const adminPage = await administrator.context.newPage();
    await adminPage.goto(`/${church.slug}/people?person=${person.id}&tab=privacy`);
    const dialog = adminPage.getByRole("dialog");
    await expect(dialog.getByText("Given", { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText(/version 1/)).toBeVisible();
    await visitor.close();
    await administrator.context.close();
});

test("Consent API: replaced links, refuse, reactivate, bad input and authentication", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const api = administrator.context.request;
    const email = `refuses-${unique()}@example.com`;
    const p = await (await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name: "Refuses Reader", email } })).json();
    const message = await waitForEmail(email, { subject: /your consent/ });
    const token = new URL(message.link!).pathname.split("/").at(-1)!;
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    expect((await visitor.request.post(`/api/v1/churches/${church.id}/persons/${p.id}/consent-request`)).status()).toBe(401);
    const url = `/api/v1/consent/${token}`;
    const read = await visitor.request.get(`${url}?language=en`);
    expect(read.status()).toBe(200);
    expect(read.headers()["cache-control"]).toBe("no-store");
    expect((await visitor.request.post(`${url}/give`, { data: {} })).status()).toBe(400);
    expect((await visitor.request.post(`${url}/refuse`, { data: { language: "en", version: 1 } })).status()).toBe(204);
    expect((await api.get(`/api/v1/churches/${church.id}/persons/${p.id}`)).status()).toBe(200);
    const inactive = await (await api.get(`/api/v1/churches/${church.id}/persons/${p.id}`)).json();
    expect(inactive).toMatchObject({ active: false, deactivationCause: "consentRefused", consent: { state: "refused" } });
    expect((await api.post(`/api/v1/churches/${church.id}/persons/${p.id}/consent-request`)).status()).toBe(409);
    expect((await api.patch(`/api/v1/churches/${church.id}/persons/${p.id}`, { data: { active: true } })).status()).toBe(200);
    expect((await api.post(`/api/v1/churches/${church.id}/persons/${p.id}/consent-request`)).status()).toBe(200);
    expect((await visitor.request.get(url)).status()).toBe(404);
    expect((await visitor.request.get("/api/v1/consent/unknown")).status()).toBe(404);
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/people?person=${p.id}&tab=privacy`);
    await page.getByRole("button", { name: "Resend", exact: true }).click();
    await expect(page.getByText("Consent request sent", { exact: true })).toBeVisible();
    await page.goto(`/${church.slug}/settings`);
    const require = page.getByRole("checkbox", { name: "Require consent", exact: true });
    await expect(require).toBeChecked();
    await require.click();
    await page.getByRole("button", { name: "Save consent setting" }).click();
    await expect(page.getByText("Consent setting saved", { exact: true })).toBeVisible();
    expect((await (await api.get(`/api/v1/churches/${church.id}`)).json()).requireConsent).toBe(false);
    await visitor.close();
    await administrator.context.close();
});

test("Copying a phone-only Person's consent link is recorded, and pending people can be filtered", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const api = administrator.context.request;
    const person = await (
        await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name: "Phone consent", phone: "+254712334455" } })
    ).json();
    await administrator.context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/people?person=${person.id}&tab=privacy`);
    await page.getByRole("button", { name: "Copy link", exact: true }).click();
    await expect(page.getByText("Link copied. This copy was recorded.", { exact: true })).toBeVisible();
    const url = await page.evaluate(() => navigator.clipboard.readText());
    const token = new URL(url).pathname.split("/").at(-1)!;
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await page
        .getByRole("navigation", { name: "Filter people" })
        .getByRole("link", { name: /^Consent pending/ })
        .click();
    await expect(page.getByRole("row", { name: /Phone consent/ })).toBeVisible();
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    expect((await visitor.request.get(`/api/v1/consent/${token}`)).status()).toBe(200);
    expect((await visitor.request.post(`/api/v1/consent/${token}/give`, { data: { language: "en", version: 1 } })).status()).toBe(200);
    const proof = await (await api.get(`/api/v1/churches/${church.id}/persons/${person.id}`)).json();
    expect(proof.consent.channel).toMatch(/^link:/);
    await page.reload();
    await expect(page.getByRole("row", { name: /Phone consent/ })).toHaveCount(0);
    await visitor.close();
    await administrator.context.close();
});

test("Copies keep the e-mailed token working; sending to all pending queues e-mails without replacing current requests", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const api = administrator.context.request;
    const email = `copy-email-${unique()}@example.com`;
    const person = await (await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name: "Current request", email } })).json();
    const message = await waitForEmail(email, { subject: /your consent/ });
    expect((await api.post(`/api/v1/churches/${church.id}/persons/${person.id}/consent-link`)).status()).toBe(200);
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const token = new URL(message.link!).pathname.split("/").at(-1)!;
    expect((await visitor.request.get(`/api/v1/consent/${token}`)).status()).toBe(200);
    expect((await api.patch(`/api/v1/churches/${church.id}`, { data: { requireConsent: false } })).status()).toBe(200);
    const bulkEmail = `bulk-${unique()}@example.com`;
    await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name: "Bulk request", email: bulkEmail } });
    await api.patch(`/api/v1/churches/${church.id}`, { data: { requireConsent: true } });
    const queued = await api.post(`/api/v1/churches/${church.id}/consent-requests`);
    expect(queued.status()).toBe(202);
    expect(await queued.json()).toEqual({ count: 2 }); // Administrator and Bulk request.
    await waitForEmail(bulkEmail, { subject: /your consent/ });
    expect((await visitor.request.get(`/api/v1/consent/${token}`)).status()).toBe(200);
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/settings`);
    await page.getByRole("button", { name: "Send to all pending", exact: true }).click();
    await expect(page.getByText("0 consent requests queued", { exact: true })).toBeVisible();
    await visitor.close();
    await administrator.context.close();
});

test("Sending to all pending says how many people it messages, and sends nothing when they changed meanwhile", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const api = administrator.context.request;
    const register = async (name: string) => {
        const email = `${name.toLowerCase()}-${unique()}@example.com`;
        expect((await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name, email } })).status()).toBe(201);
        return email;
    };
    const requireConsent = async (value: boolean) =>
        expect((await api.patch(`/api/v1/churches/${church.id}`, { data: { requireConsent: value } })).status()).toBe(200);
    // Registered while Consent is not required: nobody asks them by itself
    await requireConsent(false);
    const first = await register("First");
    await requireConsent(true);
    const bulk = `/api/v1/churches/${church.id}/consent-requests`;
    const before = await (await api.get(`${bulk}/preview?scope=all`)).json();
    expect(before).toEqual({ count: 2, digest: expect.any(String) }); // The administrator and First.

    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/settings`);
    await page.getByRole("button", { name: "Send to all pending", exact: true }).click();
    const question = page.getByRole("alertdialog");
    await expect(question).toHaveAccessibleName("Ask 2 people for consent?");
    await expectAccessible(page, { label: "Bulk Consent request, confirmation" });

    // Someone is registered while the question is open: nothing is sent, and it asks again with the new number
    await requireConsent(false);
    const second = await register("Second");
    await requireConsent(true);
    await question.getByRole("button", { name: "Send requests" }).click();
    await expect(question).toHaveAccessibleName("Ask 3 people for consent?");
    await expect(page.getByText("The people to message changed meanwhile, so nothing was sent.")).toBeVisible();

    // The same through the API, for the people counted before; and what it refuses
    expect((await api.post(bulk, { data: { expectedRecipients: before.digest } })).status()).toBe(412);
    expect((await api.post(`${bulk}/resend`, { data: { expectedRecipients: before.digest } })).status()).toBe(412);
    expect((await api.post(bulk, { data: { expectedRecipients: "" } })).status()).toBe(400);
    expect((await api.get(`${bulk}/preview?scope=everyone`)).status()).toBe(400);
    const outsider = await newUserContext(browser, baseURL!);
    expect((await outsider.context.request.get(`${bulk}/preview?scope=all`)).status()).toBe(404);
    expect((await (await api.get(`${bulk}/preview?scope=all`)).json()).count).toBe(3);

    await question.getByRole("button", { name: "Send requests" }).click();
    await expect(page.getByText("3 consent requests queued", { exact: true })).toBeVisible();
    await expect(question).toHaveCount(0);
    await waitForEmail(first, { subject: /your consent/ });
    await waitForEmail(second, { subject: /your consent/ });
    await Promise.all([outsider.context.close(), administrator.context.close()]);
});

test("A Ministry leader sees request dates and copy/resend actions only for people they reach", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const api = administrator.context.request;
    const leader = await newUserContext(browser, baseURL!);
    const leaderId = await linkToChurch(api, church, leader);
    const ministry = await (await api.post(`/api/v1/churches/${church.id}/ministries`, { data: { name: "Consent Music" } })).json();
    await api.post(`/api/v1/churches/${church.id}/ministries/${ministry.id}/leaders`, { data: { personId: leaderId } });
    const inside = await (
        await api.post(`/api/v1/churches/${church.id}/persons`, {
            data: { name: "Inside consent", email: `inside-${unique()}@example.com`, ministryIds: [ministry.id] },
        })
    ).json();
    const outside = await (
        await api.post(`/api/v1/churches/${church.id}/persons`, {
            data: { name: "Outside consent", email: `outside-${unique()}@example.com` },
        })
    ).json();
    const read = await (await leader.context.request.get(`/api/v1/churches/${church.id}/persons/${inside.id}`)).json();
    expect(Object.keys(read.consent).sort()).toEqual(["expiresAt", "sentAt", "state"]);
    expect((await leader.context.request.post(`/api/v1/churches/${church.id}/persons/${outside.id}/consent-link`)).status()).toBe(403);
    expect((await leader.context.request.post(`/api/v1/churches/${church.id}/consent-requests`)).status()).toBe(403);
    const page = await leader.context.newPage();
    await page.goto(`/${church.slug}/people?person=${inside.id}&tab=privacy`);
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Resend", exact: true }).click();
    await expect(page.getByText("Consent request sent", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Deactivate", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Remove data", exact: true })).toHaveCount(0);
    await leader.context.close();
    await administrator.context.close();
});

test("Consent API reads the notice in Accept-Language without a query override", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const api = administrator.context.request;
    const draft = await api.get(`/api/v1/churches/${church.id}/privacy-notice/draft`);
    expect(
        (
            await api.put(`/api/v1/churches/${church.id}/privacy-notice/draft`, {
                data: { texts: { "pt-BR": "<p>Dados da nossa igreja.</p>" } },
                headers: { "If-Match": draft.headers().etag },
            })
        ).status(),
    ).toBe(200);
    expect(
        (await api.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: { summary: "Portuguese translation" } })).status(),
    ).toBe(201);
    const email = `reader-locale-${unique()}@example.com`;
    await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name: "Locale reader", email } });
    const message = await waitForEmail(email, { subject: /your consent/ });
    const token = new URL(message.link!).pathname.split("/").at(-1)!;
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const read = await visitor.request.get(`/api/v1/consent/${token}`, { headers: { "Accept-Language": "pt-BR,pt;q=0.9" } });
    expect(read.status()).toBe(200);
    expect((await read.json()).notice.language).toBe("pt-BR");
    await visitor.close();
    await administrator.context.close();
});

test("A Guardian receives and confirms a minor's consent request", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const email = `guardian-${unique()}@example.com`;
    const created = await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
        data: { name: "Young Reader", guardian: { name: "Reader's Parent", email } },
    });
    expect(created.status()).toBe(201);
    const person = await created.json();
    expect(person).toMatchObject({ minor: true, email: null, guardian: { email } });
    const message = await waitForEmail(email, { subject: /your consent/ });
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const page = await visitor.newPage();
    await page.goto(message.link!);
    await expect(page.getByText(/Young Reader/)).toBeVisible();
    const consent = page.getByRole("button", { name: "Consent", exact: true });
    // Pressed too early, the button says what is missing, there, and sends nothing
    const confirmation = page.getByRole("checkbox", { name: "I confirm I am their Guardian" });
    await consent.click();
    await expect(confirmation).toBeFocused();
    await expect(confirmation).toHaveAccessibleDescription("Confirm you are this minor’s Guardian.");
    await expectAccessible(page, { label: "not confirmed", colorSchemes: ["light", "dark"] });
    await confirmation.check();
    await expect(page.getByText("Confirm you are this minor’s Guardian.")).toHaveCount(0);
    await expectAccessible(page);
    await withoutConnection(page, () => consent.click());
    await expect(page.getByRole("checkbox", { name: "I confirm I am their Guardian" })).toBeChecked();
    await consent.click();
    await expect(page.getByText("Your consent was recorded", { exact: true })).toBeVisible();
    expect(
        (await (await administrator.context.request.get(`/api/v1/churches/${church.id}/persons/${person.id}`)).json()).consent,
    ).toMatchObject({ givenBy: "guardian", state: "given" });
    await visitor.close();
    await administrator.context.close();
});

test("A private link's page: choices before the notices, what the Church changed, and refusals explained in place", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const api = administrator.context.request;
    const email = `private-link-${unique()}@example.com`;
    await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name: "Link Reader", email } });
    const requested = new URL((await waitForEmail(email, { subject: /your consent/ })).link!).pathname;
    const visitor = await browser.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
        viewport: { width: 390, height: 844 },
    });
    const given = await visitor.request.post(`/api/v1${requested}/give`, { data: { version: 1, language: "en" } });
    const { manageToken } = await given.json();
    const page = await visitor.newPage();
    const path = `/consent-management/${manageToken}`;
    await page.goto(path);

    // The same notice, once
    const same = page.getByRole("heading", { name: "The notice you consented to, which is still the current one" });
    await expect(same).toBeVisible();
    await expect(page.getByText(/^Version 1, published on/)).toHaveCount(1);
    const remove = page.getByRole("button", { name: "Remove my data from this Church", exact: true });
    expect((await remove.boundingBox())!.y).toBeLessThan((await same.boundingBox())!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download (JSON)" }).click()]);
    expect(file.suggestedFilename()).toBe("church-data.json");

    const summary = "Data kept for <b>12</b> months\nNew contact";
    expect((await api.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: { summary } })).status()).toBe(201);
    const read = await (await visitor.request.get(`/api/v1${path}`)).json();
    expect(read).toMatchObject({ notice: { version: 2, summary }, consentedNotice: { version: 1, summary: null } });
    await page.reload();
    await expect(page.getByText("What changed in version 2")).toBeVisible();
    // Text, never HTML, with its lines
    await expect(page.getByText("Data kept for <b>12</b> months")).toHaveText(/^Data kept for <b>12<\/b> months\nNew contact$/, {
        useInnerText: true,
    });
    await expect(page.getByRole("heading", { name: "The notice you consented to", exact: true })).toBeVisible();
    await expectAccessible(page, { label: "two notices", colorSchemes: ["light", "dark"] });

    // The link ends while its page is open
    expect((await visitor.request.post(`/api/v1${path}/revoke`)).ok()).toBe(true);
    await page.getByRole("button", { name: "Download (JSON)" }).click();
    await expect(page.getByText("This consent link is no longer valid. Ask the church for a new one.")).toBeVisible();
    await expect(page).toHaveURL(path);
    await page.getByRole("link", { name: "See my data", exact: true }).click();
    await expect(page.getByText(/^This link is no longer valid\. Use the link in the latest message/)).toBeVisible();
    await expect(page.getByRole("main").getByRole("link")).toHaveCount(0);
    await visitor.close();
    await administrator.context.close();
});

test("Manage consent: notices, private JSON and print view, removal confirmation and revocation", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    for (const action of ["revoke", "remove"] as const) {
        const email = `manage-${action}-${unique()}@example.com`;
        const person = await (
            await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
                data: { name: "Manage Reader", email, notes: "My private notes" },
            })
        ).json();
        const message = await waitForEmail(email, { subject: /your consent/ });
        const requestToken = new URL(message.link!).pathname.split("/").at(-1)!;
        const given = await visitor.request.post(`/api/v1/consent/${requestToken}/give`, { data: { version: 1, language: "en" } });
        expect(given.status()).toBe(200);
        const { manageToken } = await given.json();
        const url = `/api/v1/consent-management/${manageToken}`;
        const read = await visitor.request.get(url);
        expect(read.status()).toBe(200);
        expect(read.headers()["cache-control"]).toBe("no-store");
        expect(await read.json()).toMatchObject({ consent: { state: "given" }, consentedNotice: { version: 1 } });
        const download = await visitor.request.get(`${url}/data`);
        expect(download.headers()["content-disposition"]).toContain("attachment");
        expect(await download.json()).toMatchObject({ notes: "My private notes" });
        expect((await visitor.request.post(`${url}/remove`, { data: {} })).status()).toBe(400);
        expect((await visitor.request.post(`${url}/remove`, { data: { confirmation: "wrong" } })).status()).toBe(400);
        const page = await visitor.newPage();
        await page.goto(`/consent-management/${manageToken}`);
        await expect(page.getByRole("heading", { name: "Manage consent", exact: true })).toBeVisible();
        await expectAccessible(page);
        await page.getByRole("link", { name: "See my data", exact: true }).click();
        await expect(page.getByText("My private notes", { exact: true })).toBeVisible();
        await expectAccessible(page);
        await page.goBack();
        await page
            .getByRole("button", { name: action === "remove" ? "Remove my data from this Church" : "Revoke consent", exact: true })
            .click();
        if (action === "remove") {
            const removal = page.getByRole("dialog");
            const confirm = removal.getByRole("button", { name: "Remove my data from this Church", exact: true });
            await expect(confirm).toBeDisabled();
            await removal.getByRole("textbox", { name: `Type ${church.name} to confirm removal` }).fill(church.name);
            await confirm.click();
        } else await page.getByRole("alertdialog").getByRole("button", { name: "Confirm", exact: true }).click();
        const result = action === "remove" ? "Your data was removed from this Church" : "Your consent was revoked";
        await expect(page.getByRole("heading", { level: 1, name: result })).toBeFocused();
        expect((await visitor.request.get(url)).status()).toBe(404);
        expect((await visitor.request.get(`${url}/data`)).status()).toBe(404);
        const current = await administrator.context.request.get(`/api/v1/churches/${church.id}/persons/${person.id}`);
        if (action === "remove") expect(current.status()).toBe(404);
        else expect(await current.json()).toMatchObject({ active: false, deactivationCause: "consentRevoked" });
        await page.close();
    }
    expect((await visitor.request.get("/api/v1/consent-management/unknown")).status()).toBe(404);
    await visitor.close();
    await administrator.context.close();
});

test("Manage consent API revokes or removes using only the private token", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    for (const action of ["revoke", "remove"] as const) {
        const person = await (
            await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
                data: { name: "API Manage Reader", phone: action === "revoke" ? "+5511999995555" : "+5511999995556" },
            })
        ).json();
        const copied = await (
            await administrator.context.request.post(`/api/v1/churches/${church.id}/persons/${person.id}/consent-link`)
        ).json();
        const token = new URL(copied.url).pathname.split("/").at(-1)!;
        const { manageToken } = await (
            await visitor.request.post(`/api/v1/consent/${token}/give`, { data: { version: 1, language: "en" } })
        ).json();
        const url = `/api/v1/consent-management/${manageToken}`;
        expect(
            (await visitor.request.post(`${url}/${action}`, { data: action === "remove" ? { confirmation: church.name } : {} })).status(),
        ).toBe(204);
        expect((await visitor.request.get(url)).status()).toBe(404);
        expect((await visitor.request.post(`${url}/${action}`, { data: { confirmation: church.name } })).status()).toBe(404);
    }
    await visitor.close();
    await administrator.context.close();
});

test("A logged-in person reads and answers the Church Home prompt; API consent belongs to their session", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const personId = await linkToChurch(administrator.context.request, church, member);
    // The Invitation's acceptance is already consent.
    const given = await (await administrator.context.request.get(`/api/v1/churches/${church.id}/persons/${personId}`)).json();
    expect(given.consent).toMatchObject({ state: "given", channel: "invitation" });
    const url = `/api/v1/me/churches/${church.id}/consent`;
    expect((await member.context.request.post(`${url}/refuse`, { data: { version: 1, language: "en" } })).status()).toBe(409);
    // Already given consent must be revoked, rather than overwritten by refusal.
    const pending = await newUserContext(browser, baseURL!);
    const beforeChurch = await churchRunByNewLogin(request, browser, baseURL!);
    const pendingId = await linkToChurch(beforeChurch.administrator.context.request, beforeChurch.church, pending);
    const refuser = await newUserContext(browser, baseURL!);
    const refuserId = await linkToChurch(beforeChurch.administrator.context.request, beforeChurch.church, refuser);
    const api = beforeChurch.administrator.context.request;
    await api.patch(`/api/v1/churches/${beforeChurch.church.id}`, {
        data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } },
    });
    await api.post(`/api/v1/churches/${beforeChurch.church.id}/privacy-notice/publish`, { data: {} });
    const ownUrl = `/api/v1/me/churches/${beforeChurch.church.id}/consent`;
    const page = await pending.context.newPage();
    await page.goto(`/${beforeChurch.church.slug}`);
    await expect(page.getByRole("heading", { name: "Your consent", exact: true })).toBeVisible();
    expect((await pending.context.request.post(`${ownUrl}/give`, { data: {} })).status()).toBe(400);
    expect((await pending.context.request.post(`${ownUrl}/give`, { data: { version: 99, language: "en" } })).status()).toBe(409);
    await page.getByRole("button", { name: "Consent", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Your consent", exact: true })).toHaveCount(0);
    const after = await (await api.get(`/api/v1/churches/${beforeChurch.church.id}/persons/${pendingId}`)).json();
    expect(after.consent).toMatchObject({ state: "given", channel: "app" });
    const refusalPage = await refuser.context.newPage();
    await refusalPage.goto(`/${beforeChurch.church.slug}`);
    await refusalPage.getByRole("button", { name: "Refuse", exact: true }).click();
    await refusalPage.getByRole("alertdialog").getByRole("button", { name: "Refuse", exact: true }).click();
    await expect(refusalPage).toHaveURL(/\/settings\/churches$/);
    expect(await (await api.get(`/api/v1/churches/${beforeChurch.church.id}/persons/${refuserId}`)).json()).toMatchObject({
        active: false,
        deactivationCause: "consentRefused",
    });
    await api.patch(`/api/v1/churches/${beforeChurch.church.id}/persons/${pendingId}`, {
        data: { guardian: { name: "Guardian", email: "guardian@example.com" } },
    });
    expect((await pending.context.request.post(`${ownUrl}/give`, { data: { version: 1, language: "en" } })).status()).toBe(403);
    const stranger = await newUserContext(browser, baseURL!);
    expect((await stranger.context.request.post(`${ownUrl}/give`, { data: { version: 1, language: "en" } })).status()).toBe(404);
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    expect((await signedOut.post(`${ownUrl}/give`, { data: { version: 1, language: "en" } })).status()).toBe(401);
    await signedOut.dispose();
    await Promise.all([
        member.context.close(),
        administrator.context.close(),
        pending.context.close(),
        refuser.context.close(),
        stranger.context.close(),
        beforeChurch.administrator.context.close(),
    ]);
});

test("A person with a Login who consents from the link is shown no private link", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    // Linked before the Privacy notice exists: their consent is still to be given
    const personId = await linkToChurch(administrator.context.request, church, member);
    const api = administrator.context.request;
    await api.patch(`/api/v1/churches/${church.id}`, {
        data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } },
    });
    expect((await api.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
    const copied = await (await api.post(`/api/v1/churches/${church.id}/persons/${personId}/consent-link`)).json();
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const page = await visitor.newPage();
    await page.goto(copied.url);
    await page.getByRole("button", { name: "Consent", exact: true }).click();
    await expect(page.getByText("Your consent was recorded", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Manage consent" })).toHaveAttribute("href", "/settings/churches");
    await expect(page.getByText(/Keep this private link/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Copy link" })).toHaveCount(0);
    await expect(page.getByText("/settings/churches")).toHaveCount(0);
    await Promise.all([visitor.close(), administrator.context.close(), member.context.close()]);
});

test("A login's consent confirmation reaches the bell, the API and its e-mail", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    try {
        // Linked before the Privacy notice exists: their consent is still to be given
        await linkToChurch(administrator.context.request, church, member);
        const api = administrator.context.request;
        await api.patch(`/api/v1/churches/${church.id}`, {
            data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } },
        });
        expect((await api.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
        const own = member.context.request;
        expect((await own.post(`/api/v1/me/churches/${church.id}/consent/give`, { data: { version: 1, language: "en" } })).ok()).toBe(true);

        const confirmation = await waitForEmail(member.user.email, { subject: /consent recorded/ });
        expect(confirmation.link).toContain(`/settings/churches/${church.id}`);
        await expect
            .poll(async () => (await (await own.get("/api/v1/me/notifications")).json()).data.map(({ kind }: { kind: string }) => kind))
            .toContain("consentConfirmation");

        const page = await member.context.newPage();
        await page.goto("/settings");
        await page.getByRole("button", { name: /^Notifications, \d+ unread$/ }).click();
        await page.getByRole("menuitem", { name: /Consent recorded/ }).click();
        await expect(page).toHaveURL(new RegExp(`/settings/churches/${church.id}$`));
    } finally {
        await Promise.all([administrator.context.close(), member.context.close()]);
    }
});

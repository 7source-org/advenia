import { type Page, expect, test } from "@playwright/test";
import { churchRunByNewLogin, kenyaChurch, linkToChurch, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

/** The Home's "Set up your church's privacy" card. */
const setupCard = (page: Page) => page.locator("[data-slot='card']", { hasText: "Set up your church’s privacy" });

test.describe("Privacy setup (UI)", () => {
    test("a Church administrator sets the Data protection contact from the Home's setup card, prefilled with their own", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const page = await administrator.context.newPage();

        await page.goto(`/${church.slug}`);
        const card = setupCard(page);
        await expect(card).toBeVisible();
        await expect(card.getByRole("listitem")).toHaveCount(2);
        await expect(card.getByRole("listitem").first()).toContainText("Name the data protection contact");
        await expect(card.getByRole("listitem").first()).toContainText("Why?");
        await expect(card.getByRole("listitem").first()).toHaveAttribute("aria-current", "step");
        await expect(card.getByRole("listitem").nth(1)).toContainText("Review and publish the privacy notice");
        await expect(card.getByRole("listitem").nth(1)).toContainText("Next");

        await card.getByRole("button", { name: "Set the contact" }).click();
        const dialog = page.getByRole("dialog", { name: "Data protection contact" });
        await expect(dialog.getByLabel("Name or role")).toHaveValue(administrator.user.name);
        await expect(dialog.getByLabel("E-mail")).toHaveValue(administrator.user.email);
        // Prefilled, not saved
        expect((await (await administrator.context.request.get(`/api/v1/churches/${church.id}`)).json()).dataProtectionContact).toBeNull();

        await dialog.getByLabel("Name or role").fill("Church secretary");
        await dialog.getByLabel("Phone (optional)").fill("0712 345 678");
        await dialog.getByRole("button", { name: "Save contact" }).click();
        await expect(page.getByText("Data protection contact saved")).toBeVisible();
        await expect(dialog).toBeHidden();

        // Step 1 done, the notice next
        await expect(card.getByRole("listitem").first()).toContainText("Done");
        await expect(card.getByRole("listitem").nth(1)).toHaveAttribute("aria-current", "step");
        await expect(card.getByRole("button", { name: "Change contact" })).toBeVisible();
        const fetched = await (await administrator.context.request.get(`/api/v1/churches/${church.id}`)).json();
        expect(fetched.dataProtectionContact).toEqual({
            name: "Church secretary",
            email: administrator.user.email,
            phone: "+254712345678",
        });
        await administrator.context.close();
    });

    test("the contact lives in the settings' Privacy section, and a change shows at once", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const page = await administrator.context.newPage();

        await page.goto(`/${church.slug}/settings`);
        await expect(page.getByText("Data protection contact", { exact: true })).toBeVisible();
        await page.getByLabel("Name or role").fill("Pastor's office");
        await page.getByLabel("E-mail").fill("Office@Example.com");
        await page.getByRole("button", { name: "Save contact" }).click();
        await expect(page.getByText("Data protection contact saved")).toBeVisible();

        await page.goto(`/${church.slug}`);
        await expect(setupCard(page).getByRole("listitem").first()).toContainText("Done");
        await page.getByRole("button", { name: "Change contact" }).click();
        await expect(page.getByRole("dialog").getByLabel("Name or role")).toHaveValue("Pastor's office");
        await expect(page.getByRole("dialog").getByLabel("E-mail")).toHaveValue("office@example.com");
        await administrator.context.close();
    });

    test("registering and inviting people stay open while the card shows", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const registered = await api.post(`/api/v1/churches/${church.id}/persons`, {
            data: { name: "Rosa", email: `rosa-${unique()}@example.com` },
        });
        expect(registered.status()).toBe(201);
        const person = await registered.json();
        const invited = await api.post(`/api/v1/churches/${church.id}/persons/${person.id}/invitation`, { data: {} });
        expect(invited.status()).toBe(201);
        await administrator.context.close();
    });

    test("an Instance administrator who doesn't run the Church sees no card and reads the contact", async ({ page, request }) => {
        const id = unique();
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(id) })).json();

        await page.goto(`/${church.slug}`);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(church.name);
        await expect(page.getByText("Set up your church’s privacy")).toHaveCount(0);
        await page.goto(`/${church.slug}/settings`);
        await expect(page.getByText("Not set yet.")).toBeVisible();
        await expect(page.getByRole("button", { name: "Save contact" })).toHaveCount(0);
    });
});

test.describe("Data protection contact (API)", () => {
    const contact = { name: "Church secretary", email: "Secretary@Example.com", phone: "+254 712 345 678" };

    test("a Church administrator sets it through PATCH; it can be replaced, invalid values refused", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;

        const set = await api.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: contact } });
        expect(set.status()).toBe(200);
        expect((await set.json()).dataProtectionContact).toEqual({
            name: "Church secretary",
            email: "secretary@example.com",
            phone: "+254712345678",
        });

        const withoutPhone = await api.patch(`/api/v1/churches/${church.id}`, {
            data: { dataProtectionContact: { name: "Church secretary", email: "secretary@example.com" } },
        });
        expect((await withoutPhone.json()).dataProtectionContact.phone).toBeNull();

        const badPhone = await api.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: { ...contact, phone: "12" } } });
        expect(badPhone.status()).toBe(400);
        expect((await badPhone.json()).error.code).toBe("PHONE_INVALID");
        const badEmail = await api.patch(`/api/v1/churches/${church.id}`, {
            data: { dataProtectionContact: { ...contact, email: "nope" } },
        });
        expect(badEmail.status()).toBe(400);
        const noName = await api.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: { email: "a@example.com" } } });
        expect(noName.status()).toBe(400);
        await administrator.context.close();
    });

    test("a stale If-Match is refused with 412", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const etag = (await api.get(`/api/v1/churches/${church.id}`)).headers().etag!;
        await api.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: contact } });

        const stale = await api.patch(`/api/v1/churches/${church.id}`, {
            data: { dataProtectionContact: { ...contact, name: "Other" } },
            headers: { "If-Match": etag },
        });
        expect(stale.status()).toBe(412);
        await administrator.context.close();
    });

    test("is refused to an Instance administrator who doesn't run the Church, and without credentials", async ({ request, playwright }) => {
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();

        const forbidden = await request.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: contact } });
        expect(forbidden.status()).toBe(403);

        const anonymous = await playwright.request.newContext(signedOut);
        const unauthenticated = await anonymous.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: contact } });
        expect(unauthenticated.status()).toBe(401);
        await anonymous.dispose();
    });
});

const secretary = { name: "Church secretary", email: "secretary@example.com", phone: null };

test.describe("Privacy notice (UI)", () => {
    test("a Church administrator reviews the ready text, edits it and publishes version 1 from the setup card", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        await administrator.context.request.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: secretary } });
        const page = await administrator.context.newPage();

        await page.goto(`/${church.slug}`);
        await setupCard(page).getByRole("link", { name: "Review the notice" }).click();
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy notice");
        // The generic English ready text, filled with the Church's name
        const editor = page.getByRole("textbox", { name: "Draft" });
        await expect(editor).toContainText(`${church.name} privacy notice`);
        await expect(editor).toContainText("for 24 months");
        await expect(page.getByText("Nothing published yet.")).toBeVisible();

        await editor.click();
        await page.keyboard.press("Control+End");
        await page.keyboard.press("Enter");
        await page.keyboard.type("We meet every Sabbath.");
        await page.getByRole("button", { name: "Save draft" }).click();
        await expect(page.getByText("Draft saved")).toBeVisible();

        await page.getByRole("button", { name: "Publish version 1" }).click();
        const dialog = page.getByRole("dialog", { name: "Publish version 1?" });
        await expect(dialog.getByText("Your church answers for this text.")).toBeVisible();
        await dialog.getByRole("button", { name: "Publish version 1" }).click();
        await expect(page.getByText("Version 1 published")).toBeVisible();
        await expect(dialog).toBeHidden();
        await expect(page.getByRole("button", { name: "Publish version 2" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Read version 1" })).toBeVisible();

        // The setup card goes away
        await page.goto(`/${church.slug}`);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(church.name);
        await expect(page.getByText("Set up your church’s privacy")).toHaveCount(0);

        // Anyone reads it on the public page, without signing in
        const anonymous = await browser.newContext(signedOut);
        const reader = await anonymous.newPage();
        await reader.goto(`/${church.slug}/privacy`);
        await expect(reader.getByRole("heading", { level: 1 })).toHaveText("Privacy notice");
        await expect(reader.getByText("We meet every Sabbath.")).toBeVisible();
        await expect(reader.getByText(/^Version 1, published on/)).toBeVisible();
        await expect(reader.getByRole("link", { name: secretary.email })).toBeVisible();
        await anonymous.close();
        await administrator.context.close();
    });

    test("the public page says nothing is published before version 1, and is not found for a deleted Church", async ({
        request,
        browser,
    }) => {
        const church = await (await request.post("/api/v1/churches", { data: kenyaChurch(unique()) })).json();
        const anonymous = await browser.newContext(signedOut);
        const reader = await anonymous.newPage();

        await reader.goto(`/${church.slug}/privacy`);
        await expect(reader.getByText(`${church.name} hasn’t published its privacy notice yet.`)).toBeVisible();

        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        const gone = await reader.goto(`/${church.slug}/privacy`);
        expect(gone?.status()).toBe(404);
        await anonymous.close();
    });

    test("someone linked to the Church reads the current notice from the menu, without the draft or the versions", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        await api.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: secretary } });
        await api.put(`/api/v1/churches/${church.id}/privacy-notice/draft`, { data: { texts: { en: "<p>Our notice.</p>" } } });
        expect((await api.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: {} })).status()).toBe(201);
        const member = await newUserContext(browser, baseURL!);
        await linkToChurch(api, church, member);
        const page = await member.context.newPage();

        await page.goto(`/${church.slug}`);
        await page.getByRole("link", { name: "Privacy notice" }).click();
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy notice");
        await expect(page.getByText("Our notice.")).toBeVisible();
        await expect(page.getByText(secretary.email)).toBeVisible();
        await expect(page.getByRole("textbox", { name: "Draft" })).toHaveCount(0);
        await expect(page.getByText("Published versions")).toHaveCount(0);
        await member.context.close();
        await administrator.context.close();
    });
});

test.describe("Privacy notice (API)", () => {
    test("the draft starts from the ready text, saves sanitised with If-Match, and refuses a text too long", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/privacy-notice`;

        const read = await api.get(`${base}/draft`);
        expect(read.status()).toBe(200);
        const draft = await read.json();
        expect(draft).toMatchObject({
            defaultLanguage: "en",
            readyText: { id: "generic", version: expect.any(Number) },
            retentionMonths: 24,
            nextVersion: 1,
        });
        expect(draft.texts.en).toContain(`${church.name} privacy notice`);
        const etag = read.headers().etag!;

        const saved = await api.put(`${base}/draft`, {
            data: {
                texts: { "pt-BR": '<p onclick="x()">Olá <img src="x"><a href="javascript:alert(1)">aqui</a></p><script>bad()</script>' },
            },
            headers: { "If-Match": etag },
        });
        expect(saved.status()).toBe(200);
        expect((await saved.json()).texts).toEqual({ en: draft.texts.en, "pt-BR": "<p>Olá <a>aqui</a></p>" });

        const stale = await api.put(`${base}/draft`, { data: { texts: { "pt-BR": "<p>Outro</p>" } }, headers: { "If-Match": etag } });
        expect(stale.status()).toBe(412);
        const tooLong = await api.put(`${base}/draft`, { data: { texts: { en: `<p>${"a".repeat(20_001)}</p>` } } });
        expect(tooLong.status()).toBe(400);
        expect((await tooLong.json()).error.code).toBe("NOTICE_TOO_LONG");
        await administrator.context.close();
    });

    test("publishing needs the contact for version 1, numbers each version and serves the current one publicly", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/privacy-notice`;
        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });

        expect((await anonymous.get(base)).status()).toBe(404);
        const withoutContact = await api.post(`${base}/publish`);
        expect(withoutContact.status()).toBe(409);
        expect((await withoutContact.json()).error.code).toBe("DATA_PROTECTION_CONTACT_REQUIRED");

        await api.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: secretary } });
        await api.put(`${base}/draft`, { data: { texts: { en: "<p>Version one</p>", "es-419": "<p>Versión uno</p>" } } });
        const first = await api.post(`${base}/publish`, { data: {} });
        expect(first.status()).toBe(201);
        expect(await first.json()).toMatchObject({ number: 1, summary: null, fromReadyText: true, retentionMonths: 24 });
        expect((await (await anonymous.get(base)).json()).summary).toBeNull();
        await api.put(`${base}/draft`, { data: { texts: { en: "<p>Version two</p>" } } });
        const second = await api.post(`${base}/publish`, { data: { summary: "Shorter" } });
        expect((await second.json()).number).toBe(2);

        const versions = await (await api.get(`${base}/versions?pageSize=1`)).json();
        expect(versions.pagination.total).toBe(2);
        expect(versions.data.map(({ number }: { number: number }) => number)).toEqual([2]);
        expect((await (await api.get(`${base}/versions/1`)).json()).texts.en).toBe("<p>Version one</p>");
        expect((await api.get(`${base}/versions/3`)).status()).toBe(404);

        const current = await (await anonymous.get(base)).json();
        expect(current).toMatchObject({ version: 2, language: "en", html: "<p>Version two</p>", summary: "Shorter" });
        expect(current.dataProtectionContact).toEqual(secretary);
        expect((await (await anonymous.get(`${base}?language=es-419`)).json()).html).toBe("<p>Versión uno</p>");
        await anonymous.dispose();
        await administrator.context.close();
    });

    test("only the Church's administrators write it and read its draft and versions; an API key may publish", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/privacy-notice`;
        await api.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: secretary } });

        // The Instance administrator reads, never writes
        expect((await request.get(`${base}/draft`)).status()).toBe(200);
        expect((await request.put(`${base}/draft`, { data: { texts: { en: "<p>x</p>" } } })).status()).toBe(403);
        expect((await request.post(`${base}/publish`)).status()).toBe(403);
        expect((await request.post(`${base}/draft/pull-ready-text`)).status()).toBe(403);
        // Someone linked without the role reads neither the draft nor the versions
        const member = await newUserContext(browser, baseURL!);
        await linkToChurch(api, church, member);
        expect((await member.context.request.get(`${base}/draft`)).status()).toBe(403);
        expect((await member.context.request.get(`${base}/versions`)).status()).toBe(403);
        // Without credentials
        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.get(`${base}/draft`)).status()).toBe(401);
        expect((await anonymous.post(`${base}/publish`)).status()).toBe(401);
        expect((await anonymous.post(`${base}/draft/pull-ready-text`)).status()).toBe(401);
        await anonymous.dispose();

        // The administrator's API key publishes
        const page = await administrator.context.newPage();
        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill(`Notice ${unique()}`);
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const integration = await playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
        expect((await integration.post(`${base}/draft/pull-ready-text`)).status()).toBe(200);
        const published = await integration.post(`${base}/publish`, { data: {} });
        expect(published.status()).toBe(201);
        expect((await published.json()).number).toBe(1);
        await integration.dispose();
        await member.context.close();
        await administrator.context.close();
    });
});

test.describe("Inactive Link retention", () => {
    test("a Church administrator previews a shorter period and saves it, including never", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/settings`);
        const period = page.getByRole("combobox", { name: "Retention period" });
        await expect(period).toContainText("24 months");
        await period.click();
        await page.getByRole("option", { name: "6 months", exact: true }).click();
        await page.getByRole("button", { name: "Preview removal", exact: true }).click();
        await expect(page.getByRole("status").filter({ hasText: "No inactive people would be scheduled for removal." })).toBeVisible();
        await page.getByRole("button", { name: "Save retention period", exact: true }).click();
        await expect(page.getByText("Retention period saved", { exact: true })).toBeVisible();
        await period.click();
        await page.getByRole("option", { name: "Never", exact: true }).click();
        await expect(
            page.getByText("Keeping inactive people forever requires a continuing purpose. Review this choice regularly."),
        ).toBeVisible();
        await page.getByRole("button", { name: "Save retention period", exact: true }).click();
        await expect
            .poll(async () => (await (await administrator.context.request.get(`/api/v1/churches/${church.id}`)).json()).retentionMonths)
            .toBeNull();
        await administrator.context.close();
    });

    test("the API validates periods, protects the preview and keeps optimistic concurrency", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const before = await api.get(base);
        expect((await before.json()).retentionMonths).toBe(24);
        expect((await api.get(`${base}/retention-preview?months=6`)).status()).toBe(200);
        expect((await api.get(`${base}/retention-preview?months=7`)).status()).toBe(400);
        expect((await api.patch(base, { data: { retentionMonths: 7 } })).status()).toBe(400);
        expect((await api.patch(base, { data: { retentionMonths: 12 }, headers: { "If-Match": before.headers().etag } })).status()).toBe(
            200,
        );
        expect((await api.patch(base, { data: { retentionMonths: 6 }, headers: { "If-Match": before.headers().etag } })).status()).toBe(
            412,
        );
        const anonymous = await browser.newContext(signedOut);
        expect((await anonymous.request.get(`${base}/retention-preview?months=6`)).status()).toBe(401);
        expect((await request.get(`${base}/retention-preview?months=6`)).status()).toBe(403);
        const elsewhere = await newUserContext(browser, baseURL!);
        expect((await elsewhere.context.request.get(`${base}/retention-preview?months=6`)).status()).toBe(404);
        await elsewhere.context.close();
        await anonymous.close();
        await administrator.context.close();
    });
});

test.describe("Privacy notice updates", () => {
    test("refreshes the ready text, shows retention mismatch and publishes version 2 with a required summary", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        await api.patch(base, { data: { dataProtectionContact: secretary } });
        expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).status()).toBe(201);
        expect((await api.post(`/api/v1/me/churches/${church.id}/consent/give`, { data: { language: "en", version: 1 } })).status()).toBe(
            204,
        );
        await api.patch(base, { data: { retentionMonths: 6 } });
        const page = await administrator.context.newPage();
        const mismatch = page.getByRole("alert").filter({ hasText: "Your published privacy notice" });
        await page.goto(`/${church.slug}/settings`);
        await expect(mismatch).toContainText("Your published privacy notice says 24 months: publish a new version.");
        await page.getByRole("link", { name: "Review the draft", exact: true }).click();
        await expect(mismatch).toContainText("24 months");
        await page.getByRole("button", { name: "Pull the ready text", exact: true }).click();
        const replacement = page.getByRole("alertdialog", { name: "Replace the saved draft text?" });
        await replacement.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(replacement).toBeHidden();
        await expect(page.getByRole("textbox", { name: "Draft (English)", exact: true })).toContainText("for 24 months");
        await page.getByRole("button", { name: "Pull the ready text", exact: true }).click();
        await replacement.getByRole("button", { name: "Pull the ready text", exact: true }).click();
        await expect(page.getByText("Ready text updated", { exact: true })).toBeVisible();
        await expect(page.getByRole("textbox", { name: "Draft (English)", exact: true })).toContainText("for 6 months");
        await expect(mismatch).toBeVisible();
        await page.getByRole("button", { name: "Publish version 2", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Publish version 2?" });
        await dialog.getByRole("button", { name: "Publish version 2", exact: true }).click();
        await expect(dialog.getByRole("alert")).toContainText("Say what changed before publishing.");
        await expect(dialog.getByLabel("What changed", { exact: true })).toBeFocused();
        await dialog.getByLabel("What changed", { exact: true }).fill("Updated the retention period to six months.");
        await dialog.getByRole("button", { name: "Publish version 2", exact: true }).click();
        await expect(page.getByText("Version 2 published", { exact: true })).toBeVisible();
        await expect(mismatch).toHaveCount(0);
        const email = await waitForEmail(administrator.user.email, { subject: /privacy notice changed/ });
        expect(email.Text).toContain("Updated the retention period to six months.");
        expect(email.Text).toContain(`/settings/churches/${church.id}`);
        const own = await (await api.get(`/api/v1/me/churches/${church.id}`)).json();
        expect(own.data.consent.version).toBe(1);
        await administrator.context.close();
    });

    test("the API validates version 2 summaries and pulls only the default-language text with If-Match", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/privacy-notice`;
        await api.patch(`/api/v1/churches/${church.id}`, { data: { dataProtectionContact: secretary } });
        await api.post(`${base}/publish`, { data: {} });
        for (const summary of [null, " ", "x".repeat(301)])
            expect((await api.post(`${base}/publish`, { data: { summary } })).status()).toBe(400);
        const noSummary = await api.post(`${base}/publish`, { data: {} });
        expect((await noSummary.json()).error.code).toBe("CHANGE_SUMMARY_REQUIRED");
        const saved = await api.put(`${base}/draft`, {
            data: { texts: { en: "<p>Custom draft</p>", "pt-BR": "<p>Tradução preservada</p>" } },
        });
        const etag = saved.headers().etag;
        const pulled = await api.post(`${base}/draft/pull-ready-text`, { headers: { "If-Match": etag } });
        expect(pulled.status()).toBe(200);
        const draft = await pulled.json();
        expect(draft.texts.en).toContain(`${church.name} privacy notice`);
        expect(draft.texts["pt-BR"]).toBe("<p>Tradução preservada</p>");
        expect(draft.newerReadyTextAvailable).toBe(false);
        expect((await api.post(`${base}/draft/pull-ready-text`, { headers: { "If-Match": etag } })).status()).toBe(412);
        await administrator.context.close();
    });

    test("personal data view and export show specific active Ministry Positions and exclude archived ones", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const member = await newUserContext(browser, baseURL!, {}, `Daniel ${unique()}`);
        try {
            const personId = await linkToChurch(api, church, member);
            const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
            const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
            const keyboard = await (
                await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Keyboard", defaultCoverage: 1 } })
            ).json();
            const guitar = await (
                await api.post(`${base}/ministries/${music.id}/positions`, { data: { name: "Guitar", defaultCoverage: 1 } })
            ).json();

            expect((await api.post(`${base}/ministries/${music.id}/people`, { data: { personId } })).status()).toBe(201);
            expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId } })).status()).toBe(201);
            expect(
                (
                    await api.patch(`${base}/ministries/${music.id}/people/${personId}`, {
                        data: { allPositions: false, positionIds: [keyboard.id, guitar.id] },
                    })
                ).status(),
            ).toBe(200);
            expect((await api.post(`${base}/ministries/${music.id}/positions/${guitar.id}/archive`)).status()).toBe(200);

            // Personal data API export (`/api/v1/me/export`) includes active Positions only
            const meExport = await (await member.context.request.get("/api/v1/me/export")).json();
            const churchBlock = (meExport.links as { church: { id: string }; ministries: unknown[] }[]).find(
                (block) => block.church.id === church.id,
            )!;
            expect(churchBlock.ministries).toEqual([
                expect.objectContaining({ name: "Music", serving: true, allPositions: false, positions: ["Keyboard"] }),
                expect.objectContaining({ name: "Sound", serving: true, allPositions: true, positions: [] }),
            ]);
            expect(JSON.stringify(churchBlock.ministries)).not.toContain("Guitar");

            // Personal data web view renders the Position scopes cleanly
            const page = await member.context.newPage();
            await page.goto(`/settings/churches/${church.id}`);
            const ministriesSection = page.locator("section", { has: page.getByRole("heading", { name: "Ministries", exact: true }) });
            await expect(ministriesSection).toContainText("Music");
            await expect(ministriesSection).toContainText("Positions: Keyboard");
            await expect(ministriesSection).toContainText("Sound");
            await expect(ministriesSection).toContainText("Positions: Any Position");
            await expect(ministriesSection).not.toContainText("Guitar");
        } finally {
            await request.delete(base, { data: { name: church.name } });
            await Promise.all([administrator.context.close(), member.context.close()]);
        }
    });
});

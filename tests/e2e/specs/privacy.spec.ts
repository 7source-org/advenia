import { type Page, expect, test } from "@playwright/test";
import { churchRunByNewLogin, kenyaChurch, unique } from "../setup/churches";

const signedOut = { storageState: { cookies: [], origins: [] } };

/** The Home's "Set up your church's privacy" card. */
const setupCard = (page: Page) => page.locator("[data-slot='card']", { hasText: "Set up your church's privacy" });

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
        await expect(page.getByText("Set up your church's privacy")).toHaveCount(0);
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

import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { churchRunByNewLogin, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

/** A Kenyan Church run by a new login, with one more login linked to it as a plain member. */
async function churchWithMember(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const member = await newUserContext(browser, baseURL);
    const linked = await administrator.context.request.post(`/api/v1/churches/${church.id}/users`, { data: { email: member.user.email } });
    expect(linked.status()).toBe(201);
    return { church, administrator, member };
}

test.describe("People (UI)", () => {
    test("a Church administrator registers people, filters the list and opens a Person", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const id = unique();
        const page = await administrator.context.newPage();

        await page.goto(`/${church.slug}`);
        await page.getByRole("link", { name: "People", exact: true }).click();
        await expect(page).toHaveURL(`/${church.slug}/people`);
        await expect(page.getByRole("heading", { name: "People", level: 1 })).toBeVisible();
        await expect(page.getByRole("row", { name: new RegExp(administrator.user.name) })).toContainText("Church administrator");

        // A phone typed national for the Church's country; the new Person opens over the list
        await page.getByRole("button", { name: "Register person" }).click();
        let dialog = page.getByRole("dialog", { name: "Register person" });
        await dialog.getByLabel("Full name").fill(`Davi ${id}`);
        await dialog.getByLabel("Phone (WhatsApp)").fill("0712 345 678");
        await dialog.getByRole("button", { name: "Register", exact: true }).click();
        await expect(page.getByText(`Davi ${id} was registered`)).toBeVisible();
        const person = page.getByRole("dialog", { name: `Davi ${id}` });
        await expect(person).toContainText("0712 345678");
        await expect(page).toHaveURL(/[?&]person=[^&]+&tab=data/);
        await person.getByRole("button", { name: "Close" }).click();
        await expect(page).toHaveURL(`/${church.slug}/people`);

        // The same phone only warns; a contact is required
        await page.getByRole("button", { name: "Register person" }).click();
        dialog = page.getByRole("dialog", { name: "Register person" });
        await dialog.getByLabel("Full name").fill(`Grace ${id}`);
        await dialog.getByRole("button", { name: "Register", exact: true }).click();
        await expect(dialog.getByText("Enter a phone or an e-mail, so the Church can reach them")).toBeVisible();
        await dialog.getByLabel("Phone (WhatsApp)").fill("+254 712 345 678");
        await dialog.getByLabel("E-mail").fill(`grace-${id}@example.com`);
        await dialog.getByText("Guest from another church or place").click();
        await dialog.getByLabel("Where they come from (optional)").fill("Kisumu SDA Church");
        await dialog.getByLabel("Notes (optional)").fill("Sings on the 13th Sabbath");
        await dialog.getByRole("button", { name: "Register", exact: true }).click();
        await expect(dialog.getByRole("alert")).toContainText(`Already with this phone: Davi ${id}`);
        await dialog.getByRole("button", { name: "Register anyway" }).click();
        await expect(page.getByRole("dialog", { name: `Grace ${id}` })).toContainText("Sings on the 13th Sabbath");
        await expect(page.getByRole("dialog", { name: `Grace ${id}` })).toContainText("Kisumu SDA Church");
        await page
            .getByRole("dialog", { name: `Grace ${id}` })
            .getByRole("button", { name: "Close" })
            .click();

        // A taken e-mail is refused inline, naming who has it
        await page.getByRole("button", { name: "Register person" }).click();
        dialog = page.getByRole("dialog", { name: "Register person" });
        await dialog.getByLabel("Full name").fill(`Copy ${id}`);
        await dialog.getByLabel("E-mail").fill(`GRACE-${id}@example.com`);
        await dialog.getByRole("button", { name: "Register", exact: true }).click();
        await expect(dialog.getByText(`Grace ${id} already uses this e-mail in this Church.`)).toBeVisible();
        await dialog.getByRole("button", { name: "Cancel" }).click();

        // Filter chips with counts, and search by name, all in the URL
        const filters = page.getByRole("navigation", { name: "Filter people" });
        await expect(filters.getByRole("link", { name: "Active 3" })).toHaveAttribute("aria-current", "true");
        await filters.getByRole("link", { name: "Guests 1" }).click();
        await expect(page).toHaveURL(`/${church.slug}/people?filter=guests`);
        await expect(page.getByRole("row")).toHaveCount(2);
        await expect(page.getByRole("row", { name: new RegExp(`Grace ${id}`) })).toContainText("Guest");
        await page.getByRole("searchbox", { name: "Search people" }).fill("davi");
        await page.getByRole("button", { name: "Search" }).click();
        await expect(page).toHaveURL(`/${church.slug}/people?filter=guests&search=davi`);
        await expect(page.getByText("No one matches this search.")).toBeVisible();
        await page
            .getByRole("navigation", { name: "Filter people" })
            .getByRole("link", { name: /^Active/ })
            .click();
        await page.getByRole("link", { name: `Davi ${id}` }).click();
        await expect(page.getByRole("dialog", { name: `Davi ${id}` })).toBeVisible();

        // A link opens the Person directly
        const url = page.url();
        const other = await administrator.context.newPage();
        await other.goto(url);
        await expect(other.getByRole("dialog", { name: `Davi ${id}` })).toContainText("0712 345678");
        await administrator.context.close();
    });

    test("the Instance administrator reads the Church's people without notes nor registering", async ({
        page,
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const marta = await (
            await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
                data: { name: "Marta Oliveira", phone: "+254712000111", churchOffice: "Deaconess", notes: "Private note" },
            })
        ).json();

        await page.goto(`/${church.slug}/people?person=${marta.id}&tab=data`);
        const dialog = page.getByRole("dialog", { name: "Marta Oliveira" });
        await expect(dialog).toContainText("Deaconess");
        await expect(dialog).not.toContainText("Private note");
        await expect(dialog).not.toContainText("Notes");
        await dialog.getByRole("button", { name: "Close" }).click();
        await expect(page.getByRole("button", { name: "Register person" })).toHaveCount(0);
        await administrator.context.close();
    });

    test("is not found for a member without the role", async ({ request, browser, baseURL }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const page = await member.context.newPage();
        await page.goto(`/${church.slug}`);
        await expect(page.getByRole("link", { name: "People", exact: true })).toHaveCount(0);
        expect((await page.goto(`/${church.slug}/people`))?.status()).toBe(404);
        await Promise.all([administrator.context.close(), member.context.close()]);
    });
});

test.describe("People API", () => {
    test("registers, lists, counts and reads people with an API key", async ({ request, browser, baseURL, playwright }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const page = await administrator.context.newPage();
        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill("People sync");
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const api = await playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
        const base = `/api/v1/churches/${church.id}/persons`;
        const id = unique();

        const created = await api.post(base, { data: { name: ` Davi ${id} `, phone: "0712 345 678", guest: true, guestFrom: "Kisumu" } });
        expect(created.status()).toBe(201);
        expect(created.headers().etag).toBeTruthy();
        const davi = await created.json();
        expect(davi).toMatchObject({
            name: `Davi ${id}`,
            phone: "+254712345678",
            email: null,
            guest: true,
            guestFrom: "Kisumu",
            active: true,
            hasLogin: false,
            churchAdministrator: false,
            language: null,
            notes: null,
        });

        const noContact = await api.post(base, { data: { name: "Nobody" } });
        expect(noContact.status()).toBe(400);
        expect((await noContact.json()).error.code).toBe("CONTACT_REQUIRED");
        expect((await (await api.post(base, { data: { name: "Bad", phone: "123" } })).json()).error.code).toBe("PHONE_INVALID");
        expect((await api.post(base, { data: { name: "", email: "not-an-email" } })).status()).toBe(400);

        const duplicate = await api.post(base, { data: { name: `Marta ${id}`, phone: "+254712345678", email: `marta-${id}@example.com` } });
        expect(duplicate.status()).toBe(409);
        expect((await duplicate.json()).error).toMatchObject({ code: "POSSIBLE_DUPLICATE", details: { names: [`Davi ${id}`] } });
        const marta = await (
            await api.post(base, {
                data: { name: `Marta ${id}`, phone: "+254712345678", email: `Marta-${id}@example.com`, confirmDuplicate: true },
            })
        ).json();
        expect(marta.email).toBe(`marta-${id}@example.com`);
        const taken = await api.post(base, { data: { name: "Copy", email: `marta-${id}@example.com` } });
        expect(taken.status()).toBe(409);
        expect((await taken.json()).error).toMatchObject({
            code: "EMAIL_TAKEN",
            details: { name: `Marta ${id}`, inactive: false, personId: marta.id },
        });

        const guests = await (await api.get(`${base}?filter=guests`)).json();
        expect(guests).toMatchObject({ data: [{ id: davi.id }], pagination: { total: 1 } });
        const found = await (await api.get(`${base}?search=${encodeURIComponent(`marta ${id}`)}`)).json();
        expect(found.data.map((person: { id: string }) => person.id)).toEqual([marta.id]);
        expect(await (await api.get(`${base}/counts`)).json()).toEqual({ active: 3, guests: 1, inactive: 0 });
        expect((await api.get(`${base}?filter=everyone`)).status()).toBe(400);

        const read = await api.get(`${base}/${davi.id}`);
        expect(read.headers().etag).toBeTruthy();
        expect(await read.json()).toEqual(davi);
        const missing = await api.get(`${base}/no-such-person`);
        expect(missing.status()).toBe(404);
        expect((await missing.json()).error.code).toBe("PERSON_NOT_FOUND");
        await Promise.all([api.dispose(), administrator.context.close()]);
    });

    test("is read-only without notes for the Instance administrator, forbidden to a member and requires credentials", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const base = `/api/v1/churches/${church.id}/persons`;
        const created = await administrator.context.request.post(base, {
            data: { name: "Marta", phone: "+254712000222", notes: "Private" },
        });
        const marta = await created.json();

        // The shared admin is an Instance administrator
        const read = await (await request.get(`${base}/${marta.id}`)).json();
        expect(read).toMatchObject({ name: "Marta", phone: "+254712000222" });
        expect(read).not.toHaveProperty("notes");
        const refused = await request.post(base, { data: { name: "Instance", phone: "+254712000333" } });
        expect(refused.status()).toBe(403);

        expect((await member.context.request.get(base)).status()).toBe(403);
        expect((await member.context.request.get(`${base}/${marta.id}`)).status()).toBe(403);
        expect((await member.context.request.post(base, { data: { name: "X", phone: "+254712000444" } })).status()).toBe(403);
        const stranger = await newUserContext(browser, baseURL!);
        const hidden = await stranger.context.request.get(base);
        expect(hidden.status()).toBe(404);
        expect((await hidden.json()).error.code).toBe("CHURCH_NOT_FOUND");

        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.get(base)).status()).toBe(401);
        expect((await anonymous.get(`${base}/counts`)).status()).toBe(401);
        await anonymous.dispose();
        await Promise.all([administrator.context.close(), member.context.close(), stranger.context.close()]);
    });
});

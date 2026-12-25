import { type APIRequestContext, type APIResponse, type Browser, expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { withoutConnection } from "../setup/lost-connection";
import { waitForEmail } from "../setup/mailpit";
import { startWebhookReceiver } from "../setup/webhook-receiver";
import { newInstanceAdministrator, newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

/** A Kenyan Church run by a new login, with one more login linked to it as a plain member (with its Person's id). */
async function churchWithMember(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const login = await newUserContext(browser, baseURL, {}, `Member ${unique()}`);
    const personId = await linkToChurch(administrator.context.request, church, login);
    const member = { ...login, user: { ...login.user, personId } };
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
        const register = dialog.getByRole("button", { name: "Register", exact: true });
        await withoutConnection(page, () => register.click());
        await expect(dialog.getByLabel("Full name")).toHaveValue(`Davi ${id}`);
        // As the field writes it on leaving
        await expect(dialog.getByLabel("Phone (WhatsApp)")).toHaveValue("0712 345678");
        await register.click();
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
        await page.getByRole("alertdialog", { name: "Discard the changes?" }).getByRole("button", { name: "Discard" }).click();

        // Filter chips with counts, in the URL, and search by name, out of it
        const filters = page.getByRole("navigation", { name: "Filter people" });
        await expect(filters.getByRole("link", { name: "Removal scheduled 0" })).toBeVisible();
        await expect(filters.getByRole("link", { name: "Active 3" })).toHaveAttribute("aria-current", "true");
        await filters.getByRole("link", { name: "Guests 1" }).click();
        await expect(page).toHaveURL(`/${church.slug}/people?filter=guests`);
        await expect(page.getByRole("row")).toHaveCount(2);
        await expect(page.getByRole("row", { name: new RegExp(`Grace ${id}`) })).toContainText("Guest");
        await page.getByRole("searchbox", { name: "Search people" }).fill("davi");
        await page.getByRole("button", { name: "Search" }).click();
        await expect(page).toHaveURL(`/${church.slug}/people?filter=guests`);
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

    test("a phone or an e-mail refused out of view comes back into it, with the reason beside it and the focus in it", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const id = unique();
        const page = await administrator.context.newPage();
        await page.setViewportSize({ width: 390, height: 500 });
        await page.goto(`/${church.slug}/people`);
        await page.getByRole("button", { name: "Register person" }).click();
        const dialog = page.getByRole("dialog", { name: "Register person" });
        const phone = dialog.getByLabel("Phone (WhatsApp)");
        const email = dialog.getByLabel("E-mail");
        const register = dialog.getByRole("button", { name: "Register", exact: true });
        await dialog.getByLabel("Full name").fill(`Davi ${id}`);
        await phone.fill("0712 345 678");
        await email.fill(`davi-${id}@example.com`);
        await register.click();
        await expect(page.getByText(`Davi ${id} was registered`)).toBeVisible();
        await page
            .getByRole("dialog", { name: `Davi ${id}` })
            .getByRole("button", { name: "Close" })
            .click();

        await page.getByRole("button", { name: "Register person" }).click();
        await dialog.getByLabel("Full name").fill(`Grace ${id}`);
        await phone.fill("0712 345 678");
        await register.scrollIntoViewIfNeeded();
        await expect(phone).not.toBeInViewport();
        await register.click();
        await expect(phone).toBeFocused();
        await expect(phone).toBeInViewport({ ratio: 1 });
        await expect(phone).toHaveAccessibleDescription(new RegExp(`Already with this phone: Davi ${id}`));
        await expect(dialog.getByText(`Already with this phone: Davi ${id}`)).toBeInViewport();

        await phone.fill("0712 345 679");
        await email.fill(`davi-${id}@example.com`);
        await register.scrollIntoViewIfNeeded();
        await expect(email).not.toBeInViewport();
        await register.click();
        await expect(email).toBeFocused();
        await expect(email).toBeInViewport({ ratio: 1 });
        await expect(email).toHaveAccessibleDescription(new RegExp(`Davi ${id} already uses this e-mail in this Church`));
        await expect(dialog.getByText(`Davi ${id} already uses this e-mail in this Church.`)).toBeInViewport();
        await administrator.context.close();
    });

    test("a form arrives as its button is approached, shows its place on a slow network, and can be asked for again", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const page = await administrator.context.newPage();
        const chunks = "**/_next/static/chunks/**";
        const scripts: Promise<string>[] = [];
        page.on("response", (response) => {
            if (response.url().includes("/_next/static/chunks/")) scripts.push(response.text().catch(() => ""));
        });
        /** Whether the form has arrived, told by the id of a field that only the forms have */
        const received = async () => (await Promise.all(scripts)).some((source) => source.includes("person-church-office"));
        const open = async () => {
            await page.goto(`/${church.slug}/people`);
            // The menu opens once the page is ready
            await page.getByRole("button", { name: "User menu" }).click();
            await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
            await page.keyboard.press("Escape");
            await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeHidden();
        };
        const register = page.getByRole("button", { name: "Register person" });
        const dialog = page.getByRole("dialog", { name: "Register person" });
        const choosePhoto = dialog.getByRole("button", { name: "Choose photo" });

        await open();
        expect(scripts.length).toBeGreaterThan(0);
        expect(await received()).toBe(false);
        await register.hover();
        await expect.poll(received).toBe(true);
        await expect(dialog).toBeHidden();

        await open();
        let release = () => {};
        const slow = new Promise<void>((resolve) => (release = resolve));
        await page.route(chunks, async (route) => {
            await slow;
            await route.continue();
        });
        await register.click();
        await expect(dialog.getByText("Loading…")).toBeAttached();
        await expect(dialog.getByLabel("Full name")).toHaveCount(0);
        release();
        await expect(choosePhoto).toBeFocused();
        await page.unroute(chunks);

        await open();
        await page.route(chunks, (route) => route.abort());
        await register.click();
        await expect(dialog.getByText("No connection. Try again.")).toBeVisible();
        await page.unroute(chunks);
        await dialog.getByRole("button", { name: "Try again" }).click();
        await expect(choosePhoto).toBeFocused();
        await administrator.context.close();
    });

    test("registering from a Ministry someone whose e-mail exists leads to them in People", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const id = unique();
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        const music = await (await api.post(`${base}/ministries`, { data: { name: `Music ${id}` } })).json();
        const email = `grace-${id}@example.com`;
        const grace = await (await api.post(`${base}/persons`, { data: { name: `Grace ${id}`, email } })).json();
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/ministries/${music.id}`);
        await page.getByRole("button", { name: "Register person" }).click();
        const dialog = page.getByRole("dialog", { name: "Register person" });
        await dialog.getByLabel("Full name").fill(`Copy ${id}`);
        await dialog.getByLabel("E-mail").fill(email);
        await dialog.getByRole("button", { name: "Register", exact: true }).click();
        await dialog.getByRole("link", { name: `Open Grace ${id}` }).click();
        await page.getByRole("alertdialog", { name: "Discard the changes?" }).getByRole("button", { name: "Discard" }).click();

        await expect(page).toHaveURL(`/${church.slug}/people?person=${grace.id}&tab=data`);
        await expect(page.getByRole("dialog", { name: `Grace ${id}` })).toContainText(email);
        await expect(dialog).toBeHidden();
        await administrator.context.close();
    });

    test("a Church administrator edits a Person, a login's Person only in what the Church keeps", async ({ request, browser, baseURL }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const id = unique();
        const davi = await (
            await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
                data: { name: `Davi ${id}`, phone: "+254712345678", guest: true, guestFrom: "Kisumu" },
            })
        ).json();
        const page = await administrator.context.newPage();

        // Every field of a Person without a login, from the registration's form, filled
        await page.goto(`/${church.slug}/people?person=${davi.id}&tab=data`);
        let person = page.getByRole("dialog", { name: `Davi ${id}` });
        await person.getByRole("button", { name: "Edit" }).click();
        let edit = page.getByRole("dialog", { name: `Edit Davi ${id}` });
        await expect(edit.getByLabel("Phone (WhatsApp)")).toHaveValue("0712 345678");
        await edit.getByLabel("Full name").fill(`Davi Souza ${id}`);
        await edit.getByLabel("Phone (WhatsApp)").fill("");
        await edit.getByRole("button", { name: "Save", exact: true }).click();
        await expect(edit.getByText("Enter a phone or an e-mail, so the Church can reach them")).toBeVisible();
        await edit.getByLabel("E-mail").fill(`davi-${id}@example.com`);
        // Turning the Guest mark off clears where from
        await edit.getByText("Guest from another church or place").click();
        await edit.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByText(`Davi Souza ${id} was saved`)).toBeVisible();
        person = page.getByRole("dialog", { name: `Davi Souza ${id}`, exact: true });
        await expect(person).toContainText(`davi-${id}@example.com`);
        await expect(person).not.toContainText("Kisumu");

        // Someone else's change in the meantime is reported, not overwritten
        const other = await administrator.context.newPage();
        await other.goto(page.url());
        await person.getByRole("button", { name: "Edit" }).click();
        edit = page.getByRole("dialog", { name: `Edit Davi Souza ${id}` });
        await other
            .getByRole("dialog", { name: `Davi Souza ${id}`, exact: true })
            .getByRole("button", { name: "Edit" })
            .click();
        const otherEdit = other.getByRole("dialog", { name: `Edit Davi Souza ${id}` });
        await otherEdit.getByLabel("Church office (optional)").fill("Deacon");
        await otherEdit.getByRole("button", { name: "Save", exact: true }).click();
        await expect(other.getByText(`Davi Souza ${id} was saved`)).toBeVisible();
        await edit.getByLabel("Church office (optional)").fill("Elder");
        await edit.getByRole("button", { name: "Save", exact: true }).click();
        await expect(edit.getByRole("alert")).toContainText("Someone else changed this before you saved.");
        await edit.getByRole("button", { name: "Load the current version" }).click();
        await page.getByRole("alertdialog", { name: "Discard the changes?" }).getByRole("button", { name: "Discard" }).click();
        await expect(edit.getByLabel("Church office (optional)")).toHaveValue("Deacon");
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog", { name: `Davi Souza ${id}`, exact: true })).toContainText("Deacon");

        // A login's Person: name and contacts are their own
        await page.goto(`/${church.slug}/people?person=${member.user.personId}&tab=data`);
        await page.getByRole("dialog", { name: member.user.name, exact: true }).getByRole("button", { name: "Edit" }).click();
        edit = page.getByRole("dialog", { name: `Edit ${member.user.name}` });
        await expect(edit).toContainText("Name and contacts are the person's own");
        await expect(edit.getByLabel("Full name")).toHaveCount(0);
        await expect(edit.getByLabel("E-mail")).toHaveCount(0);
        await edit.getByLabel("Church office (optional)").fill("Treasurer");
        await edit.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByRole("dialog", { name: member.user.name, exact: true })).toContainText("Treasurer");
        await Promise.all([administrator.context.close(), member.context.close()]);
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
        await dialog.getByRole("tab", { name: "Privacy", exact: true }).click();
        await expect(dialog.getByRole("button", { name: "Copy link", exact: true })).toHaveCount(0);
        await expect(dialog.getByRole("button", { name: "Request consent", exact: true })).toHaveCount(0);
        await dialog.getByRole("button", { name: "Close" }).click();
        await expect(page.getByRole("button", { name: "Register person" })).toHaveCount(0);
        await administrator.context.close();
    });

    test("a Church administrator deactivates, reactivates and names Church administrators", async ({ request, browser, baseURL }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const page = await administrator.context.newPage();
        const name = member.user.name;

        // Access: last used and the role
        await page.goto(`/${church.slug}/people?person=${member.user.personId}&tab=access`);
        let person = page.getByRole("dialog", { name, exact: true });
        await expect(person.getByRole("tab", { name: "Access" })).toHaveAttribute("aria-selected", "true");
        await expect(person).toContainText("Last used the Church");
        await person.getByRole("button", { name: "Make Church administrator" }).click();
        await page
            .getByRole("alertdialog", { name: `Make ${name} a Church administrator?` })
            .getByRole("button", { name: "Make Church administrator" })
            .click();
        await expect(page.getByText(`${name} is now a Church administrator`)).toBeVisible();
        await expect(person.getByRole("button", { name: "Remove Church administrator" })).toBeVisible();
        const memberPage = await member.context.newPage();
        await memberPage.goto(`/${church.slug}/people`);
        await expect(memberPage.getByRole("heading", { name: "People", level: 1 })).toBeVisible();

        // Privacy: deactivating is told reversible, drops the role and takes the person out of the default list
        await person.getByRole("tab", { name: "Privacy" }).click();
        await expect(page).toHaveURL(/tab=privacy/);
        await expect(person).toContainText("You can reactivate them at any time");
        await person.getByRole("button", { name: "Deactivate" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
        await expect(page.getByText(`${name} was deactivated`)).toBeVisible();
        await expect(person.getByText("Inactive", { exact: true })).toBeVisible();
        await expect(person.getByText("Church administrator", { exact: true })).toHaveCount(0);
        expect((await memberPage.goto(`/${church.slug}/people`))?.status()).toBe(404);

        await person.getByRole("button", { name: "Close" }).click();
        await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);
        const filters = page.getByRole("navigation", { name: "Filter people" });
        await filters.getByRole("link", { name: "Inactive 1" }).click();
        await page
            .getByRole("row", { name: new RegExp(name) })
            .getByRole("link", { name })
            .click();
        person = page.getByRole("dialog", { name, exact: true });
        await person.getByRole("tab", { name: "Privacy" }).click();
        // Since when, in the reader's language and zone (the browser's: English, UTC)
        const today = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date());
        await expect(person.getByText(`Inactive since ${today}`)).toBeVisible();
        await person.getByRole("button", { name: "Reactivate" }).click();
        await expect(page.getByText(`${name} was reactivated`)).toBeVisible();
        await person.getByRole("tab", { name: "Access" }).click();
        await expect(person.getByRole("button", { name: "Make Church administrator" })).toBeVisible();

        // The last active administrator is kept
        await page.goto(
            `/${church.slug}/people?person=${(await (await administrator.context.request.get("/api/v1/me")).json()).personId}&tab=access`,
        );
        await page.getByRole("dialog").getByRole("button", { name: "Remove Church administrator" }).click();
        const own = page.getByRole("alertdialog", { name: `Remove ${administrator.user.name} as Church administrator?` });
        await expect(own).toContainText("This is you.");
        await own.getByRole("button", { name: "Remove Church administrator" }).click();
        await expect(page.getByText("The Church needs at least one active administrator")).toBeVisible();
        await Promise.all([administrator.context.close(), member.context.close()]);
    });

    test("a Church administrator removes a Person's data by typing their name, or deactivates instead", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const api = administrator.context.request;
        const name = `Davi ${unique()}`;
        const davi = await (await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name, phone: "+254712345671" } })).json();
        const page = await administrator.context.newPage();

        await page.goto(`/${church.slug}/people?person=${davi.id}&tab=privacy`);
        const person = page.getByRole("dialog", { name, exact: true });
        await person.getByRole("button", { name: "Remove data" }).click();
        const removal = page.getByRole("dialog", { name: `Remove ${name}'s data?` });
        await expect(removal).toContainText("This can't be undone.");
        await expect(removal).toContainText("past Schedules will show “Removed person”");
        await expect(removal).toContainText("The person goes too, with their photo.");
        const confirm = removal.getByRole("button", { name: "Remove for good" });
        await expect(confirm).toBeDisabled();
        await removal.getByLabel("Type the person's name to confirm").fill("Davi");
        await expect(confirm).toBeDisabled();
        await removal.getByLabel("Type the person's name to confirm").fill(name);
        await confirm.click();
        await expect(page.getByText(`${name}'s data was removed from the Church`)).toBeVisible();
        await expect(page).toHaveURL(`/${church.slug}/people`);
        await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);
        expect((await api.get(`/api/v1/churches/${church.id}/persons/${davi.id}`)).status()).toBe(404);

        // The audit history stays, about no one by name
        await page.goto(`/${church.slug}/audit-log?action=link.remove`);
        await expect(page.getByRole("row", { name: /link\.remove/ }).getByText("Removed person")).toBeVisible();

        // A login's Person: their login stays; deactivating is offered instead, and taken
        await page.goto(`/${church.slug}/people?person=${member.user.personId}&tab=privacy`);
        const memberDialog = page.getByRole("dialog", { name: member.user.name, exact: true });
        await memberDialog.getByRole("button", { name: "Remove data" }).click();
        const memberRemoval = page.getByRole("dialog", { name: `Remove ${member.user.name}'s data?` });
        await expect(memberRemoval).toContainText("Their login and their other Churches stay.");
        await memberRemoval.getByRole("button", { name: "Deactivate instead" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
        await expect(page.getByText(`${member.user.name} was deactivated`)).toBeVisible();
        await Promise.all([administrator.context.close(), member.context.close()]);
    });

    test("the Instance administrator names themselves from the read-only banner", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const instance = await newInstanceAdministrator(request, browser, baseURL!);
        const page = await instance.context.newPage();

        await page.goto(`/${church.slug}/people`);
        const banner = page.getByRole("complementary", { name: "Read-only view" });
        await expect(page.getByRole("button", { name: "Register person" })).toHaveCount(0);
        const nameMyself = banner.getByRole("button", { name: "Name myself administrator" });
        expect((await nameMyself.boundingBox())!.height).toBeGreaterThanOrEqual(24);
        await expectAccessible(page, { label: "the read-only banner", colorSchemes: ["light", "dark"] });
        await nameMyself.click();
        await expect(page.getByText("You're now one of this Church's administrators")).toBeVisible();
        await expect(banner).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await expect(page.getByRole("button", { name: "Register person" })).toBeVisible();

        const audit = await administrator.context.newPage();
        await audit.goto(`/${church.slug}/audit-log?action=church.administrator-self-name`);
        await expect(audit.getByRole("row", { name: /church\.administrator-self-name/ })).toHaveCount(1);
        await Promise.all([administrator.context.close(), instance.context.close()]);
    });

    test("People replaces Church logins: in the menu, and the old screen and routes are gone", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const page = await administrator.context.newPage();

        await page.goto(`/${church.slug}`);
        await expect(page.getByRole("link", { name: "People", exact: true })).toBeVisible();
        await expect(page.getByRole("link", { name: "Church logins" })).toHaveCount(0);
        expect((await page.goto(`/${church.slug}/users`))?.status()).toBe(404);
        const api = administrator.context.request;
        expect((await api.get(`/api/v1/churches/${church.id}/users`)).status()).toBe(404);
        expect((await api.post(`/api/v1/churches/${church.id}/users`, { data: { email: "x@example.com" } })).status()).toBe(404);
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

/**
 * A Church whose member leads Sound <id>, where Carla serves; Davi, a deacon, serves in Music <id>, which they don't
 * lead.
 */
async function churchWithLeader(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator, member: leader } = await churchWithMember(request, browser, baseURL);
    const api = administrator.context.request;
    const id = unique();
    const ministries = `/api/v1/churches/${church.id}/ministries`;
    const sound = await (await api.post(ministries, { data: { name: `Sound ${id}` } })).json();
    const music = await (await api.post(ministries, { data: { name: `Music ${id}` } })).json();
    expect((await api.post(`${ministries}/${sound.id}/leaders`, { data: { personId: leader.user.personId } })).status()).toBe(201);
    const persons = `/api/v1/churches/${church.id}/persons`;
    const carla = await (await api.post(persons, { data: { name: `Carla ${id}`, phone: "0712 345 001", ministryIds: [sound.id] } })).json();
    const davi = await (
        await api.post(persons, { data: { name: `Davi ${id}`, phone: "0712 345 002", churchOffice: "Deacon", ministryIds: [music.id] } })
    ).json();
    return { church, administrator, leader, id, sound, music, carla, davi };
}

test.describe("People of a Ministry leader", () => {
    test("a leader sees the whole Church, contacts only of their Ministry, and registers a newcomer into it", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator, leader, id } = await churchWithLeader(request, browser, baseURL!);
        const page = await leader.context.newPage();

        await page.goto(`/${church.slug}`);
        await page.getByRole("link", { name: "People", exact: true }).click();
        await expect(page).toHaveURL(`/${church.slug}/people`);
        await expect(page.getByRole("row", { name: new RegExp(`Carla ${id}`) })).toContainText("0712 345001");
        const davi = page.getByRole("row", { name: new RegExp(`Davi ${id}`) });
        await expect(davi).toContainText("Deacon");
        await expect(davi).not.toContainText("345002");
        // No administrator badges, no "Login invitation" filter
        await expect(page.getByRole("row", { name: new RegExp(administrator.user.name) })).not.toContainText("Church administrator");
        const filters = page.getByRole("navigation", { name: "Filter people" });
        await expect(filters.getByRole("link", { name: /^Active/ })).toBeVisible();
        await expect(filters.getByRole("link", { name: /^Login invitation/ })).toHaveCount(0);
        await expect(filters.getByRole("link", { name: /^Removal scheduled/ })).toHaveCount(0);

        // Davi's dialog: "—" and why, no Edit, no Privacy nor Access
        await page.getByRole("link", { name: `Davi ${id}` }).click();
        const person = page.getByRole("dialog", { name: `Davi ${id}` });
        await expect(person.getByText("You see the contacts of the people in the Ministries you lead only.")).toBeVisible();
        await expect(person.getByRole("button", { name: "Edit" })).toHaveCount(0);
        await expect(person.getByRole("tab")).toHaveText(["Data", "Ministries"]);
        await person.getByRole("button", { name: "Close" }).click();

        // Registering: their single Ministry checked, no church office, notes nor invitation
        await page.getByRole("button", { name: "Register person" }).click();
        const dialog = page.getByRole("dialog", { name: "Register person" });
        await expect(dialog.getByRole("checkbox", { name: `Sound ${id}` })).toBeChecked();
        await expect(dialog.getByLabel("Church office (optional)")).toHaveCount(0);
        await expect(dialog.getByLabel("Notes (optional)")).toHaveCount(0);
        await expect(dialog.getByText("Invite to Advenia")).toHaveCount(0);
        await dialog.getByRole("checkbox", { name: `Sound ${id}` }).click();
        await dialog.getByLabel("Full name").fill(`Nina ${id}`);
        await dialog.getByLabel("Phone (WhatsApp)").fill("0712 345 003");
        await dialog.getByRole("button", { name: "Register", exact: true }).click();
        await expect(dialog.getByText("Choose at least one of the Ministries you lead")).toBeVisible();
        await dialog.getByRole("checkbox", { name: `Sound ${id}` }).click();
        await dialog.getByRole("button", { name: "Register", exact: true }).click();
        const nina = page.getByRole("dialog", { name: `Nina ${id}` });
        await expect(nina).toContainText("0712 345003");
        await expect(nina.getByRole("button", { name: "Edit" })).toHaveCount(0);
        await nina.getByRole("tab", { name: "Ministries" }).click();
        await expect(nina).toContainText(`Sound ${id}`);
        await Promise.all([administrator.context.close(), leader.context.close()]);
    });

    test("through the API a leader reads what the screen shows and registers only into their Ministries", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator, leader, sound, music, carla, davi } = await churchWithLeader(request, browser, baseURL!);
        const api = leader.context.request;
        const base = `/api/v1/churches/${church.id}/persons`;

        const list = (await (await api.get(base)).json()).data as Record<string, unknown>[];
        expect(list.find(({ id }) => id === carla.id)).toMatchObject({ phone: "+254712345001", email: null });
        const other = list.find(({ id }) => id === davi.id)!;
        expect(other).toMatchObject({ name: davi.name, churchOffice: "Deacon" });
        const hidden = ["phone", "email", "language", "birthDate", "hasLogin", "churchAdministrator", "invitation", "notes"];
        for (const field of [...hidden, "deactivatedAt", "deactivationCause"]) expect(other).not.toHaveProperty(field);
        // Not even of their own Ministry's people
        for (const field of ["deactivatedAt", "deactivationCause"])
            expect(list.find(({ id }) => id === carla.id)).not.toHaveProperty(field);
        expect(await (await api.get(`${base}/counts`)).json()).not.toHaveProperty("invitation");
        expect((await api.get(`${base}?filter=invitation`)).status()).toBe(403);

        const code = async (data: Record<string, unknown>) => (await (await api.post(base, { data })).json()).error?.code;
        expect(await code({ name: "No Ministry", phone: "0712 345 004" })).toBe("MINISTRY_REQUIRED");
        expect(await code({ name: "Not mine", phone: "0712 345 004", ministryIds: [music.id] })).toBe("FORBIDDEN");
        expect(await code({ name: "Office", phone: "0712 345 004", ministryIds: [sound.id], churchOffice: "Elder" })).toBe("FORBIDDEN");
        const created = await api.post(base, { data: { name: "Mine", phone: "0712 345 004", ministryIds: [sound.id] } });
        expect(created.status()).toBe(201);
        const mine = await created.json();
        expect(mine).toMatchObject({ phone: "+254712345004", ministries: [{ id: sound.id, serving: true }] });
        expect((await api.patch(`${base}/${mine.id}`, { data: { name: "Edited" } })).status()).toBe(403);
        await Promise.all([administrator.context.close(), leader.context.close()]);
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
        const found = await (await api.post(`${base}/search`, { data: { search: `marta ${id}` } })).json();
        expect(found.data.map((person: { id: string }) => person.id)).toEqual([marta.id]);
        expect(await (await api.get(`${base}/counts`)).json()).toEqual({
            active: 3,
            guests: 1,
            invitation: 0,
            "no-ministry": 3,
            "consent-pending": 3,
            "removal-scheduled": 0,
            inactive: 0,
        });
        expect((await api.get(`${base}?filter=everyone`)).status()).toBe(400);

        const read = await api.get(`${base}/${davi.id}`);
        expect(read.headers().etag).toBeTruthy();
        expect(await read.json()).toEqual(davi);

        // Edited with the key, If-Match taken from the read
        const edited = await api.patch(`${base}/${davi.id}`, {
            headers: { "If-Match": read.headers().etag! },
            data: { guest: false, churchOffice: "Deacon" },
        });
        expect(edited.status()).toBe(200);
        expect(await edited.json()).toMatchObject({ guest: false, guestFrom: null, churchOffice: "Deacon" });
        const stale = await api.patch(`${base}/${davi.id}`, {
            headers: { "If-Match": read.headers().etag! },
            data: { churchOffice: "Elder" },
        });
        expect(stale.status()).toBe(412);

        // A read-only key reads but doesn't edit
        await page.getByRole("button", { name: "Done" }).click();
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill("People read");
        await page.getByLabel("Access").click();
        await page.getByRole("option", { name: "Read only" }).click();
        await page.getByRole("button", { name: "Create key" }).click();
        const readKey = await page.getByLabel("Key", { exact: true }).inputValue();
        const reader = await playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": readKey } });
        expect((await reader.get(`${base}/${davi.id}`)).status()).toBe(200);
        expect((await reader.patch(`${base}/${davi.id}`, { data: { churchOffice: "Elder" } })).status()).toBe(403);
        await reader.dispose();
        const missing = await api.get(`${base}/no-such-person`);
        expect(missing.status()).toBe(404);
        expect((await missing.json()).error.code).toBe("PERSON_NOT_FOUND");
        await Promise.all([api.dispose(), administrator.context.close()]);
    });

    test("edits a Person with If-Match, only the Link fields of a login's Person", async ({ request, browser, baseURL }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/persons`;
        const id = unique();
        const created = await api.post(base, { data: { name: `Davi ${id}`, phone: "+254712345678", guest: true, guestFrom: "Kisumu" } });
        const etag = created.headers().etag!;
        const davi = await created.json();

        const edited = await api.patch(`${base}/${davi.id}`, {
            headers: { "If-Match": etag },
            data: { name: `Davi Souza ${id}`, email: `DAVI-${id}@example.com`, guest: false, churchOffice: "Deacon" },
        });
        expect(edited.status()).toBe(200);
        expect(edited.headers().etag).not.toBe(etag);
        expect(await edited.json()).toMatchObject({
            name: `Davi Souza ${id}`,
            phone: "+254712345678",
            email: `davi-${id}@example.com`,
            guest: false,
            guestFrom: null,
            churchOffice: "Deacon",
        });

        const stale = await api.patch(`${base}/${davi.id}`, { headers: { "If-Match": etag }, data: { churchOffice: "Elder" } });
        expect(stale.status()).toBe(412);
        expect((await stale.json()).error.code).toBe("STALE_RESOURCE");
        const noContact = await api.patch(`${base}/${davi.id}`, { data: { phone: null, email: null } });
        expect(noContact.status()).toBe(400);
        expect((await noContact.json()).error.code).toBe("CONTACT_REQUIRED");

        const own = await api.patch(`${base}/${member.user.personId}`, { data: { name: "Renamed", churchOffice: "Elder" } });
        expect(own.status()).toBe(409);
        expect((await own.json()).error.code).toBe("PERSON_HAS_LOGIN");
        const link = await api.patch(`${base}/${member.user.personId}`, { data: { churchOffice: "Elder", notes: "Leads the choir" } });
        expect(await link.json()).toMatchObject({ name: member.user.name, churchOffice: "Elder", notes: "Leads the choir" });

        // The Instance administrator reads but doesn't edit; a member is refused; another Church's Person is unknown
        expect((await request.patch(`${base}/${davi.id}`, { data: { churchOffice: "X" } })).status()).toBe(403);
        expect((await member.context.request.patch(`${base}/${davi.id}`, { data: { churchOffice: "X" } })).status()).toBe(403);
        const missing = await api.patch(`${base}/no-such-person`, { data: { churchOffice: "X" } });
        expect(missing.status()).toBe(404);
        expect((await missing.json()).error.code).toBe("PERSON_NOT_FOUND");
        await Promise.all([administrator.context.close(), member.context.close()]);
    });

    test("deactivates, reactivates and names administrators with PATCH, keeping an active administrator", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/persons`;
        const memberPerson = `${base}/${member.user.personId}`;
        const davi = await (await api.post(base, { data: { name: `Davi ${unique()}`, phone: "+254712345679" } })).json();

        const read = await api.get(memberPerson);
        expect(await read.json()).toMatchObject({ hasLogin: true, churchAdministrator: false, lastUsedAt: null });
        const named = await api.patch(memberPerson, { headers: { "If-Match": read.headers().etag! }, data: { churchAdministrator: true } });
        expect(named.status()).toBe(200);
        expect(await named.json()).toMatchObject({ churchAdministrator: true });
        const stale = await api.patch(memberPerson, { headers: { "If-Match": read.headers().etag! }, data: { active: false } });
        expect(stale.status()).toBe(412);

        const withoutLogin = await api.patch(`${base}/${davi.id}`, { data: { churchAdministrator: true } });
        expect(withoutLogin.status()).toBe(409);
        expect((await withoutLogin.json()).error.code).toBe("PERSON_WITHOUT_LOGIN");

        // Deactivating drops the role and the login's access to the Church
        const deactivated = await (await api.patch(memberPerson, { data: { active: false } })).json();
        expect(deactivated).toMatchObject({ active: false, churchAdministrator: false, deactivationCause: "administrator" });
        expect(Date.now() - Date.parse(deactivated.deactivatedAt)).toBeLessThan(60_000);
        expect((await member.context.request.get(base)).status()).toBe(404);
        const inactive = await (await api.get(`${base}?filter=inactive`)).json();
        expect(inactive.data.map((person: { id: string }) => person.id)).toEqual([member.user.personId]);
        expect(await (await api.patch(memberPerson, { data: { active: true } })).json()).toMatchObject({
            active: true,
            churchAdministrator: false,
            deactivatedAt: null,
            deactivationCause: null,
        });

        const { personId: ownId } = await (await api.get("/api/v1/me")).json();
        const last = await api.patch(`${base}/${ownId}`, { data: { active: false } });
        expect(last.status()).toBe(409);
        expect((await last.json()).error.code).toBe("LAST_CHURCH_ADMINISTRATOR");
        // Only the Church's administrators deactivate; the role is theirs to give
        expect((await member.context.request.patch(`${base}/${davi.id}`, { data: { active: false } })).status()).toBe(403);
        expect((await request.patch(`${base}/${davi.id}`, { data: { active: false } })).status()).toBe(403);

        // The Instance administrator (the shared admin) names themselves on their own Person
        const { personId: instanceId } = await (await request.get("/api/v1/me")).json();
        const self = await request.patch(`${base}/${instanceId}`, { data: { churchAdministrator: true } });
        expect(self.status()).toBe(200);
        expect(await self.json()).toMatchObject({ id: instanceId, active: true, churchAdministrator: true });
        // Leaving again, as one of its administrators, so the shared admin isn't tied to the Church
        expect((await request.patch(`${base}/${instanceId}`, { data: { active: false } })).status()).toBe(200);
        await Promise.all([administrator.context.close(), member.context.close()]);
    });

    test("removes a Person's data with DELETE from a session, telling integrations to erase them", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/persons`;
        const receiver = await startWebhookReceiver();
        const endpoint = await (
            await api.post(`/api/v1/churches/${church.id}/webhooks`, { data: { url: receiver.url, events: ["person.removed"] } })
        ).json();
        try {
            const name = `Davi ${unique()}`;
            const davi = await (await api.post(base, { data: { name, phone: "+254712345672" } })).json();
            const remove = (context: typeof api, personId: string, confirmation: unknown) =>
                context.delete(`${base}/${personId}`, { data: { confirmation } });
            const code = async (response: APIResponse) => ((await response.json()) as { error: { code: string } }).error.code;

            // An API key never erases people, its owner's though it is
            const page = await administrator.context.newPage();
            await page.goto("/api-keys");
            await page.getByRole("button", { name: "New API key" }).click();
            await page.getByLabel("Name").fill("Removal");
            await page.getByRole("button", { name: "Create key" }).click();
            const key = await page.getByLabel("Key", { exact: true }).inputValue();
            const withKey = await playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
            const byKey = await remove(withKey, davi.id, name);
            expect(byKey.status()).toBe(403);
            expect(await code(byKey)).toBe("SESSION_REQUIRED");
            await withKey.dispose();

            const mismatch = await remove(api, davi.id, "Davi");
            expect(mismatch.status()).toBe(400);
            expect(await code(mismatch)).toBe("CONFIRMATION_MISMATCH");
            expect((await remove(api, davi.id, "")).status()).toBe(400);
            // Credentials are required, and another Church's administrator doesn't reach the Church
            const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
            expect((await remove(anonymous, davi.id, name)).status()).toBe(401);
            await anonymous.dispose();
            const another = await churchRunByNewLogin(request, browser, baseURL!);
            const foreign = await remove(another.administrator.context.request, davi.id, name);
            expect(foreign.status()).toBe(404);
            expect(await code(foreign)).toBe("CHURCH_NOT_FOUND");
            await another.administrator.context.close();
            // Only the Church's administrators remove
            expect((await remove(member.context.request, davi.id, name)).status()).toBe(403);
            const { personId: ownId } = await (await api.get("/api/v1/me")).json();
            const last = await remove(api, ownId, administrator.user.name);
            expect(last.status()).toBe(409);
            expect(await code(last)).toBe("LAST_CHURCH_ADMINISTRATOR");

            expect((await remove(api, davi.id, ` ${name} `)).status()).toBe(204);
            const removed = await receiver.waitFor(({ payload }) => payload.type === "person.removed");
            expect(removed.payload.data).toEqual({ personId: davi.id, churchId: church.id });
            for (const path of ["", "/photo"]) expect((await api.get(`${base}/${davi.id}${path}`)).status()).toBe(404);
            expect((await remove(api, davi.id, name)).status()).toBe(404);

            // A login's Person leaves this Church only: the login stays
            expect((await remove(api, member.user.personId, member.user.name)).status()).toBe(204);
            expect((await member.context.request.get("/api/v1/me")).status()).toBe(200);
            expect((await member.context.request.get(base)).status()).toBe(404);
        } finally {
            await api.delete(`/api/v1/churches/${church.id}/webhooks/${endpoint.id}`);
            await receiver.close();
            await Promise.all([administrator.context.close(), member.context.close()]);
        }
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
        expect((await anonymous.patch(`${base}/${marta.id}`, { data: { churchOffice: "X" } })).status()).toBe(401);
        await anonymous.dispose();
        await Promise.all([administrator.context.close(), member.context.close(), stranger.context.close()]);
    });
});

test.describe("Invitations (UI)", () => {
    test("a Church administrator invites, resends and cancels, and an e-mail change cancels", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const id = unique();
        const email = `eva-${id}@example.com`;
        const name = `Eva ${id}`;
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/people`);

        // Registering and inviting in one step: one e-mail naming the Church and the inviter
        await page.getByRole("button", { name: "Register person" }).click();
        const form = page.getByRole("dialog", { name: "Register person" });
        await form.getByLabel("Full name").fill(name);
        await form.getByLabel("E-mail").fill(email);
        await form.getByText("Invite to Advenia", { exact: true }).click();
        await form.getByRole("button", { name: "Register", exact: true }).click();
        await expect(page.getByText(`${name} was registered and invited`)).toBeVisible();
        const first = await waitForEmail(email, { subject: new RegExp(`${church.name} invited you to`) });
        expect(first.Text).toContain(administrator.user.name);
        expect(first.link).toMatch(/\/invitation\/[\w-]+$/);

        const person = page.getByRole("dialog", { name, exact: true });
        await expect(person.getByText("Invitation pending", { exact: true })).toBeVisible();
        await person.getByRole("tab", { name: "Access" }).click();
        await expect(person).toContainText("Pending");
        await expect(person).toContainText("Expires");

        // Resending sends a new link
        await person.getByRole("button", { name: "Resend invitation" }).click();
        await expect(page.getByText(`Invitation sent to ${email}`)).toBeVisible();
        await expect.poll(async () => (await waitForEmail(email)).link).not.toBe(first.link);

        // Cancelling, then inviting again as Church administrator
        await person.getByRole("button", { name: "Cancel invitation" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Cancel invitation" }).click();
        await expect(page.getByText(`${name}'s invitation was cancelled`)).toBeVisible();
        await person.getByText("As Church administrator, applied when they accept").click();
        await person.getByRole("button", { name: "Invite to Advenia" }).click();
        await expect(person).toContainText("Accepting makes them a Church administrator.");

        // The Login invitation filter
        await person.getByRole("button", { name: "Close" }).click();
        const filters = page.getByRole("navigation", { name: "Filter people" });
        await filters.getByRole("link", { name: "Login invitation 1" }).click();
        await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Invitation pending");

        // Changing the e-mail warns before saving, and cancels the Invitation
        await page
            .getByRole("row", { name: new RegExp(name) })
            .getByRole("link", { name })
            .click();
        await person.getByRole("button", { name: "Edit" }).click();
        const edit = page.getByRole("dialog", { name: `Edit ${name}` });
        await edit.getByLabel("E-mail").fill(`eva-${id}@example.org`);
        await expect(edit.getByRole("alert")).toContainText(`Changing or clearing the e-mail cancels ${name}'s invitation`);
        await edit.getByRole("button", { name: "Save" }).click();
        await expect(page.getByText(`${name} was saved`)).toBeVisible();
        await person.getByRole("tab", { name: "Access" }).click();
        await expect(person.getByRole("button", { name: "Invite to Advenia" })).toBeVisible();
        await administrator.context.close();
    });

    test("says why a Person without an e-mail or inactive can't be invited", async ({ request, browser, baseURL }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const base = `/api/v1/churches/${church.id}/persons`;
        const phoneOnly = await (await administrator.context.request.post(base, { data: { name: "Davi", phone: "+254712000555" } })).json();
        const page = await administrator.context.newPage();

        await page.goto(`/${church.slug}/people?person=${phoneOnly.id}&tab=access`);
        const person = page.getByRole("dialog", { name: "Davi" });
        await expect(person).toContainText("Register an e-mail first to invite this person to Advenia.");
        await expect(person.getByRole("button", { name: "Invite to Advenia" })).toHaveCount(0);

        const inactive = await (
            await administrator.context.request.post(base, { data: { name: "Fábio", email: `fabio-${unique()}@example.com` } })
        ).json();
        await administrator.context.request.patch(`${base}/${inactive.id}`, { data: { active: false } });
        await page.goto(`/${church.slug}/people?person=${inactive.id}&tab=access`);
        await expect(page.getByRole("dialog", { name: "Fábio" })).toContainText("Reactivate this person to invite them to Advenia.");
        await administrator.context.close();
    });
});

test.describe("Invitations API", () => {
    test("sends, resends and cancels with an API key, and refuses who can't be invited", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const page = await administrator.context.newPage();
        await page.goto("/api-keys");
        await page.getByRole("button", { name: "New API key" }).click();
        await page.getByLabel("Name").fill("Onboarding");
        await page.getByRole("button", { name: "Create key" }).click();
        const key = await page.getByLabel("Key", { exact: true }).inputValue();
        const api = await playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
        const base = `/api/v1/churches/${church.id}/persons`;
        const id = unique();

        // Registering with `invite`
        const registered = await api.post(base, { data: { name: `Grace ${id}`, email: `grace-${id}@example.com`, invite: true } });
        expect(registered.status()).toBe(201);
        const grace = await registered.json();
        expect(grace.invitation).toMatchObject({ state: "pending", asChurchAdministrator: false });
        await waitForEmail(`grace-${id}@example.com`, { subject: /invited you to/ });
        const noEmail = await api.post(base, { data: { name: "Nobody", phone: "+254712000666", invite: true } });
        expect(noEmail.status()).toBe(409);
        expect((await noEmail.json()).error.code).toBe("EMAIL_REQUIRED");

        // Sending again (a resend), with an empty body or as Church administrator
        const invitation = `${base}/${grace.id}/invitation`;
        const resent = await api.post(invitation);
        expect(resent.status()).toBe(201);
        expect(await resent.json()).toMatchObject({ state: "pending", asChurchAdministrator: false });
        const asAdministrator = await api.post(invitation, { data: { asChurchAdministrator: true } });
        const sent = await asAdministrator.json();
        expect(sent).toMatchObject({ state: "pending", asChurchAdministrator: true });
        expect(new Date(sent.expiresAt).getTime() - new Date(sent.sentAt).getTime()).toBe(7 * 24 * 60 * 60 * 1000);
        expect((await (await api.get(`${base}/${grace.id}`)).json()).invitation).toEqual(sent);

        // Who can't be invited
        const phoneOnly = await (await api.post(base, { data: { name: `Davi ${id}`, phone: "+254712000777" } })).json();
        const refusal = async (personId: string) => (await (await api.post(`${base}/${personId}/invitation`)).json()).error.code;
        expect(await refusal(phoneOnly.id)).toBe("EMAIL_REQUIRED");
        expect(await refusal(member.user.personId)).toBe("PERSON_HAS_LOGIN");
        expect((await api.post(`${base}/unknown/invitation`)).status()).toBe(404);
        const malformed = await api.post(`${base}/${grace.id}/invitation`, {
            data: Buffer.from("{not json"),
            headers: { "content-type": "application/json" },
        });
        expect(malformed.status()).toBe(400);
        expect((await malformed.json()).error.code).toBe("INVALID_JSON");

        // Cancelling
        expect((await api.delete(invitation)).status()).toBe(204);
        expect((await (await api.get(`${base}/${grace.id}`)).json()).invitation).toBeNull();
        const gone = await api.delete(invitation);
        expect(gone.status()).toBe(404);
        expect((await gone.json()).error.code).toBe("INVITATION_NOT_FOUND");

        // Only the Church's administrators, and with credentials
        expect((await member.context.request.post(invitation)).status()).toBe(403);
        expect((await request.post(invitation)).status()).toBe(403);
        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.post(invitation)).status()).toBe(401);
        expect((await anonymous.delete(invitation)).status()).toBe(401);
        await Promise.all([anonymous.dispose(), api.dispose()]);
        await Promise.all([administrator.context.close(), member.context.close()]);
    });
});

// Smallest valid PNG (1x1, transparent)
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

test.describe("A Person's photo", () => {
    test("a Church administrator adds a framed photo when registering and clears it when editing", async ({
        request,
        browser,
        baseURL,
    }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const id = unique();
        const page = await administrator.context.newPage();

        await page.goto(`/${church.slug}/people`);
        await page.getByRole("button", { name: "Register person" }).click();
        const form = page.getByRole("dialog", { name: "Register person" });
        await form.getByLabel("Choose photo").setInputFiles({ name: "davi.png", mimeType: "image/png", buffer: PNG });
        // Framed before it is sent: dragged, zoomed, then used
        const framing = form.getByRole("img", { name: "Photo framing" });
        // The drag is the frame's, not the page's
        expect(await framing.evaluate((element) => getComputedStyle(element).touchAction)).toBe("none");
        await framing.press("+");
        await framing.press("ArrowLeft");
        await form.getByRole("button", { name: "Use this photo" }).click();
        await expect(form.getByRole("button", { name: "Change photo" })).toBeVisible();
        await form.getByLabel("Full name").fill(`Davi ${id}`);
        await form.getByLabel("Phone (WhatsApp)").fill("0712 345678");
        await form.getByRole("button", { name: "Register", exact: true }).click();

        // The Person opens with the photo, served by the Church's route, and the list shows it too
        const person = page.getByRole("dialog", { name: `Davi ${id}` });
        const photo = person.getByRole("img", { name: `Davi ${id}` });
        // The <img> only appears once the image has loaded — the first request compiles the route in `next dev`
        await expect(photo).toHaveAttribute("src", new RegExp(`/api/v1/churches/${church.id}/persons/.+/photo\\?v=[\\w-]+`), {
            timeout: 60_000,
        });
        const src = (await photo.getAttribute("src"))!;
        const served = await administrator.context.request.get(src);
        expect(served.status()).toBe(200);
        expect(served.headers()["content-type"]).toMatch(/^image\/(webp|png)$/);
        // Everyone linked to the Church sees it
        expect((await member.context.request.get(src)).status()).toBe(200);

        await person.getByRole("button", { name: "Edit" }).click();
        const edit = page.getByRole("dialog", { name: `Edit Davi ${id}` });
        await edit.getByRole("button", { name: "Remove photo" }).click();
        await edit.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByText(`Davi ${id} was saved`)).toBeVisible();
        await expect(page.getByRole("dialog", { name: `Davi ${id}` }).getByRole("img")).toHaveCount(0);
        expect((await administrator.context.request.get(src)).status()).toBe(404);
        await Promise.all([administrator.context.close(), member.context.close()]);
    });
});

test.describe("A Person's photo (API)", () => {
    test("is set from an upload, read by the Church's people, cleared, and refused when not an image", async ({
        request,
        browser,
        baseURL,
        playwright,
    }) => {
        const { church, administrator, member } = await churchWithMember(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}/persons`;
        const upload = async (buffer: Buffer) =>
            (
                await (
                    await api.post("/api/v1/uploads?fileName=photo.png", { headers: { "Content-Type": "image/png" }, data: buffer })
                ).json()
            ).id as string;

        const created = await api.post(base, {
            data: { name: `Davi ${unique()}`, phone: "+254712345678", photoUploadId: await upload(PNG) },
        });
        expect(created.status()).toBe(201);
        const davi = await created.json();
        expect(davi.photo).toMatch(new RegExp(`^/api/v1/churches/${church.id}/persons/${davi.id}/photo\\?v=[\\w-]+$`));
        const photo = `${base}/${davi.id}/photo`;
        for (const reader of [api, member.context.request, request]) {
            const served = await reader.get(photo);
            expect(served.status()).toBe(200);
            expect(served.headers()["content-type"]).toBe("image/png");
            expect(Buffer.from(await served.body())).toEqual(PNG);
        }
        // A login's Person shows their avatar through the same route, set only by them
        const avatar = await member.context.request.post("/api/v1/me/avatar", {
            multipart: { file: { name: "me.png", mimeType: "image/png", buffer: PNG } },
        });
        expect(avatar.status()).toBe(200);
        const memberPerson = await (await api.get(`${base}/${member.user.personId}`)).json();
        expect((await api.get(memberPerson.photo)).status()).toBe(200);
        const theirs = await api.patch(`${base}/${member.user.personId}`, { data: { photoUploadId: null } });
        expect((await theirs.json()).error.code).toBe("PERSON_HAS_LOGIN");

        const fake = await api.patch(`${base}/${davi.id}`, { data: { photoUploadId: await upload(Buffer.from("<svg onload=alert(1)>")) } });
        expect(fake.status()).toBe(400);
        expect((await fake.json()).error.code).toBe("UNSUPPORTED_FILE_TYPE");
        const cleared = await api.patch(`${base}/${davi.id}`, { data: { photoUploadId: null } });
        expect((await cleared.json()).photo).toBeNull();
        const gone = await api.get(photo);
        expect(gone.status()).toBe(404);
        expect((await gone.json()).error.code).toBe("PHOTO_NOT_FOUND");

        // Outside the Church, or signed out
        const stranger = await newUserContext(browser, baseURL!);
        expect((await stranger.context.request.get(photo)).status()).toBe(404);
        const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
        expect((await anonymous.get(photo)).status()).toBe(401);
        await Promise.all([administrator.context.close(), member.context.close(), stranger.context.close(), anonymous.dispose()]);
    });
});

test("registers and edits a minor with a Guardian and no personal contact", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/people`);
    await page.getByRole("button", { name: "Register person" }).click();
    const form = page.getByRole("dialog", { name: "Register person" });
    await form.getByLabel("Full name").fill("Young Person");
    await form.getByRole("checkbox", { name: "Minor", exact: true }).check();
    await form.getByRole("button", { name: "Register", exact: true }).click();
    await expect(form.getByLabel("Guardian’s name")).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByText("Enter the Guardian’s name", { exact: true })).toBeVisible();
    await form.getByLabel("Guardian’s name").fill("Parent Person");
    await form.getByLabel("Guardian’s phone").fill("invalid");
    await form.getByRole("button", { name: "Register", exact: true }).click();
    await expect(form.getByLabel("Guardian’s phone")).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByLabel("Phone (WhatsApp)")).not.toHaveAttribute("aria-invalid", "true");
    await form.getByLabel("Guardian’s phone").fill("");
    await form.getByLabel("Guardian’s e-mail").fill(`parent-${unique()}@example.com`);
    await form.getByRole("button", { name: "Register", exact: true }).click();
    const person = page.getByRole("dialog", { name: "Young Person", exact: true });
    await expect(person.getByText("Minor", { exact: true })).toBeVisible();
    await person.getByRole("tab", { name: "Privacy" }).click();
    await expect(person.getByText(/Parent Person/)).toBeVisible();
    await person.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Edit Young Person" });
    await expect(edit.getByLabel("Guardian’s name")).toHaveValue("Parent Person");
    await edit.getByLabel("Guardian’s e-mail").fill("invalid");
    await edit.getByRole("checkbox", { name: "Minor", exact: true }).uncheck();
    await edit.getByLabel("E-mail", { exact: true }).fill(`young-${unique()}@example.com`);
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    await expect(edit).toBeHidden();
    await expect(person.getByText("Minor", { exact: true })).toHaveCount(0);
    await administrator.context.close();
});

test("a Church administrator downloads and prints a Person's data from Privacy", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    expect(
        (
            await api.patch(`/api/v1/churches/${church.id}`, {
                data: { dataProtectionContact: { name: "Privacy contact", email: "privacy@example.com" } },
            })
        ).ok(),
    ).toBe(true);
    expect((await api.post(`/api/v1/churches/${church.id}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
    const person = await (
        await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
            data: { name: "Export Reader", email: `export-${unique()}@example.com`, notes: "Private Church notes" },
        })
    ).json();
    const copied = await (await api.post(`/api/v1/churches/${church.id}/persons/${person.id}/consent-link`)).json();
    const token = new URL(copied.url).pathname.split("/").at(-1)!;
    expect((await api.post(`/api/v1/consent/${token}/give`, { data: { language: "en", version: 1 } })).status()).toBe(200);
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/people?person=${person.id}&tab=privacy`);
    const dialog = page.getByRole("dialog");
    const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download JSON" }).click()]);
    expect(download.suggestedFilename()).toBe("person-data.json");
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream!) chunks.push(chunk);
    expect(JSON.parse(Buffer.concat(chunks).toString())).toMatchObject({
        church: { id: church.id },
        notes: "Private Church notes",
        consent: { channel: expect.stringMatching(/^link:/) },
    });
    await dialog.getByRole("link", { name: "Print-ready view" }).click();
    await expect(page.getByRole("heading", { name: "Export Reader’s data", exact: true })).toBeVisible();
    await expect(page.getByText("Private Church notes", { exact: true })).toBeVisible();
    await expect(page.getByText("Copied link", { exact: true })).toBeVisible();
    await expect(page.getByRole("article")).not.toContainText("link:");
    await page.evaluate(() => {
        window.print = () => {
            document.documentElement.dataset.printRequested = "true";
        };
    });
    await page.getByRole("button", { name: "Print / save PDF" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-print-requested", "true");
    await page.emulateMedia({ media: "print", colorScheme: "dark" });
    await expect(page.getByRole("button", { name: "Print / save PDF" })).toBeHidden();
    await expect(page.getByRole("heading", { name: "Export Reader’s data", exact: true })).toBeVisible();
    const paper = await page
        .getByRole("article")
        .evaluate((node) => ({ color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }));
    expect(paper).toEqual({ color: "rgb(20, 37, 77)", background: "rgb(255, 255, 255)" });
    await administrator.context.close();
});

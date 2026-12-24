import { expect, type Page, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, unique } from "../setup/churches";

// Long text against someone else's save, a page read again and a link followed: the Privacy notice, a Ministry's note and a
// Person, on the real services.

/** The page reads its data again by itself, as after a Server Action. Next.js keeps the router of the app on `window.next`. */
const refresh = (page: Page) =>
    page.evaluate(() => (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh());

const questionOf = (page: Page) => page.getByRole("alertdialog", { name: "Discard the changes?" });
const refusalOf = (page: Page) => page.getByRole("alert").filter({ hasText: "Someone else changed this before you saved." });

test("the Privacy notice keeps what is written when someone else saves first", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const draft = `/api/v1/churches/${church.id}/privacy-notice/draft`;
    const someoneElseSaves = async (texts: object) => expect((await api.put(draft, { data: { texts } })).status()).toBe(200);
    const textsNow = async () => (await (await api.get(draft)).json()).texts;
    const page = await administrator.context.newPage();
    const editor = page.getByRole("textbox", { name: "Draft" });
    const save = page.getByRole("button", { name: "Save draft" });
    const load = page.getByRole("button", { name: "Load the current version" });
    const question = questionOf(page);
    const link = '<p>Ask <a href="https://example.org">us</a>.</p>';

    async function write(text: string) {
        await editor.click();
        await page.keyboard.press("Control+End");
        await page.keyboard.type(text);
    }

    try {
        await someoneElseSaves({ en: link });
        await page.goto(`/${church.slug}/privacy-notice`);
        await expect(editor).toHaveText("Ask us.");

        await test.step("an untouched text is updated when the page is read again", async () => {
            await someoneElseSaves({ en: `${link}<p>Write to the secretary.</p>` });
            await refresh(page);
            await expect(editor).toContainText("Write to the secretary.");
        });

        await test.step("a letter typed and deleted, even after a look at another language, is no change", async () => {
            await write("x");
            await expect(save).toBeEnabled();
            await page.getByRole("tab", { name: /Español/ }).click();
            await page.getByRole("tab", { name: /English/ }).click();
            await editor.click();
            await page.keyboard.press("Control+End");
            await page.keyboard.press("Backspace");
            await expect(save).toBeDisabled();
        });

        await test.step("saved by someone else while it was written, and read again by the page meanwhile", async () => {
            await page.getByRole("tab", { name: /Português/ }).click();
            await write("Nosso aviso");
            await page.getByRole("tab", { name: /English/ }).click();
            await write(" We meet every Sabbath.");
            await someoneElseSaves({ en: "<p>Their text</p>", "es-419": "<p>Su texto</p>" });
            await refresh(page);
            // The language nobody writes in here shows that the page has the new version
            await expect(page.getByRole("tab", { name: "Español (Latinoamérica)", exact: true })).toBeVisible();
            await expect(editor).toContainText("We meet every Sabbath.");
            await save.click();
            await expect(refusalOf(page)).toBeVisible();
            await expect(editor).toContainText("We meet every Sabbath.");
            expect((await textsNow()).en).toBe("<p>Their text</p>");
            await expectAccessible(page, { label: "a refused Privacy notice", colorSchemes: ["light", "dark"] });
        });

        await test.step("Copy my text copies the language on the screen", async () => {
            await administrator.context.grantPermissions(["clipboard-read", "clipboard-write"]);
            await page.getByRole("button", { name: "Copy my text" }).click();
            await expect(page.getByText("Text copied")).toBeVisible();
            const copied = await page.evaluate(() => navigator.clipboard.readText());
            expect(copied).toContain("We meet every Sabbath.");
            expect(copied).not.toContain("Nosso aviso");
        });

        await test.step("Load the current version asks, then shows it in every language", async () => {
            await load.click();
            await question.getByRole("button", { name: "Keep editing" }).click();
            await expect(editor).toContainText("We meet every Sabbath.");
            await load.click();
            await question.getByRole("button", { name: "Discard" }).click();
            await expect(editor).toHaveText("Their text");
            await expect(editor).toBeFocused();
            await expect(refusalOf(page)).toHaveCount(0);
            await expect(page.getByRole("tab", { name: "Português (Brasil) (none)" })).toBeVisible();
        });

        await test.step("what is written over it is saved", async () => {
            await write(" and ours");
            await save.click();
            await expect(page.getByText("Draft saved")).toBeVisible();
            expect(await textsNow()).toEqual({ en: "<p>Their text and ours</p>", "es-419": "<p>Su texto</p>" });
            await write(", twice");
            await save.click();
            await expect.poll(async () => (await textsNow()).en).toBe("<p>Their text and ours, twice</p>");
        });

        await test.step("saved by someone else before the first letter, with the page not read again", async () => {
            await expect(save).toBeDisabled();
            await someoneElseSaves({ en: "<p>Theirs again</p>" });
            await write(" and mine");
            await save.click();
            await expect(refusalOf(page)).toBeVisible();
            expect((await textsNow()).en).toBe("<p>Theirs again</p>");
        });

        await test.step("a menu link asks for text in a language that is not on the screen", async () => {
            await page.getByRole("tab", { name: /Español/ }).click();
            await page.getByRole("link", { name: "People", exact: true }).click();
            await question.getByRole("button", { name: "Keep editing" }).click();
            await expect(page).toHaveURL(`/${church.slug}/privacy-notice`);
            await page.getByRole("link", { name: "People", exact: true }).click();
            await question.getByRole("button", { name: "Discard" }).click();
            await expect(page).toHaveURL(`/${church.slug}/people`);
        });
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("a Ministry's note being written survives a page read again, a filter and a link", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const page = await administrator.context.newPage();
    const field = page.getByLabel("Note", { exact: true });
    const save = page.getByRole("button", { name: "Save note" });
    const question = questionOf(page);
    try {
        const created = await api.post(`/api/v1/churches/${church.id}/ministries`, { data: { name: "Music", note: "Arrive early." } });
        expect(created.status()).toBe(201);
        const { id } = await created.json();
        const ministry = `/api/v1/churches/${church.id}/ministries/${id}`;
        const someoneElseSaves = async (data: object) => expect((await api.patch(ministry, { data })).status()).toBe(200);
        const noteNow = async () => (await (await api.get(ministry)).json()).note;
        await someoneElseSaves({ note: "Arrive early." });
        const address = `/${church.slug}/ministries/${id}`;
        await page.goto(address);

        await test.step("untouched, it shows what someone else wrote", async () => {
            await expect(field).toHaveValue("Arrive early.");
            await someoneElseSaves({ note: "Bring water." });
            await refresh(page);
            await expect(field).toHaveValue("Bring water.");
        });

        await test.step("a filter of the page neither asks nor loses it", async () => {
            await field.fill("Bring a coat.");
            await page.getByRole("link", { name: /^Inactive/ }).click();
            await expect(page).toHaveURL(`${address}?people=inactive`);
            await expect(question).toBeHidden();
            await expect(field).toHaveValue("Bring a coat.");
        });

        await test.step("a new name of the Ministry does not stop it from being saved", async () => {
            await someoneElseSaves({ name: "Praise" });
            await refresh(page);
            await expect(page.getByRole("heading", { level: 1, name: "Praise" })).toBeVisible();
            await expect(field).toHaveValue("Bring a coat.");
            await save.click();
            await expect(page.getByText("Note saved")).toBeVisible();
            expect(await noteNow()).toBe("Bring a coat.");
        });

        await test.step("someone else's note is not overwritten, and is loaded only after asking", async () => {
            await field.fill("Bring a hat.");
            await someoneElseSaves({ note: "Bring an umbrella.", name: "Choir" });
            await refresh(page);
            await expect(page.getByRole("heading", { level: 1, name: "Choir" })).toBeVisible();
            await expect(field).toHaveValue("Bring a hat.");
            await save.click();
            await expect(refusalOf(page)).toBeVisible();
            expect(await noteNow()).toBe("Bring an umbrella.");
            await page.getByRole("button", { name: "Load the current version" }).click();
            await question.getByRole("button", { name: "Discard" }).click();
            await expect(field).toHaveValue("Bring an umbrella.");
            await expect(field).toBeFocused();
        });

        await test.step("a link of the phone's menu asks, closes the menu and gives the note back", async () => {
            await page.setViewportSize({ width: 390, height: 844 });
            await field.fill("Bring a hat.");
            const menu = page.getByRole("dialog", { name: "Menu", exact: true });
            const follow = async () => {
                await page.getByRole("button", { name: "Toggle Sidebar" }).click();
                await menu.getByRole("link", { name: "People", exact: true }).click();
                await expect(question).toBeVisible();
                await expect(menu).toHaveCount(0);
            };
            await follow();
            await question.getByRole("button", { name: "Keep editing" }).click();
            await expect(question).toBeHidden();
            await expect(field).toBeFocused();
            await expect(field).toHaveValue("Bring a hat.");

            await follow();
            await question.getByRole("button", { name: "Discard" }).click();
            await expect(page).toHaveURL(`/${church.slug}/people`);
            await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
        });
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("a Person changed by someone else is not overwritten, whenever that was, and their version can be loaded", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const persons = `/api/v1/churches/${church.id}/persons`;
    const page = await administrator.context.newPage();
    const name = `Davi ${unique()}`;
    const dialog = page.getByRole("dialog", { name: `Edit ${name}` });
    const office = dialog.getByLabel("Church office (optional)");
    try {
        const { id } = await (await api.post(persons, { data: { name, phone: "+254712345678" } })).json();
        const someoneElseSaves = async (notes: string) =>
            expect((await api.patch(`${persons}/${id}`, { data: { notes } })).status()).toBe(200);

        for (const [when, change] of Object.entries({
            "before the dialog opened": async () => {
                await someoneElseSaves("First");
                await page.getByRole("button", { name: "Edit", exact: true }).click();
                await office.fill("Elder");
            },
            "while it was open": async () => {
                await page.getByRole("button", { name: "Edit", exact: true }).click();
                await office.fill("Elder");
                await someoneElseSaves("Second");
            },
            "while it was open, with the page read again": async () => {
                await page.getByRole("button", { name: "Edit", exact: true }).click();
                await office.fill("Elder");
                await someoneElseSaves("Third");
                await refresh(page);
                await expect(page.getByText("Third", { exact: true })).toBeAttached();
            },
        })) {
            await test.step(when, async () => {
                await page.goto(`/${church.slug}/people?person=${id}&tab=data`);
                await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
                await change();
                await dialog.getByRole("button", { name: "Save", exact: true }).click();
                await expect(refusalOf(page)).toBeVisible();
                await expect(office).toHaveValue("Elder");
                expect((await (await api.get(`${persons}/${id}`)).json()).churchOffice).toBeNull();

                await page.getByRole("button", { name: "Load the current version" }).click();
                await questionOf(page).getByRole("button", { name: "Discard" }).click();
                await expect(office).toHaveValue("");
                await expect(dialog.getByLabel("Notes (optional)")).toHaveValue(/First|Second|Third/);
                await expect(refusalOf(page)).toHaveCount(0);
            });
        }

        await test.step("written again over their version, it is saved", async () => {
            await office.fill("Elder");
            await dialog.getByRole("button", { name: "Save", exact: true }).click();
            await expect(dialog).toBeHidden();
            expect(await (await api.get(`${persons}/${id}`)).json()).toMatchObject({ churchOffice: "Elder", notes: "Third" });
        });
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

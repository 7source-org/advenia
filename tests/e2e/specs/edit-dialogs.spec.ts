import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, unique } from "../setup/churches";

// Someone else's change against an open edit dialog, on the real services: the dialog sends the version it opened with.
// Then what is typed in one against each gesture that would discard it.

/**
 * The page reads its data again without closing what is open, as it does after a Server Action or a `router.refresh()`
 * that ends late. Next.js keeps the router of the app on `window.next`.
 */
const refresh = (page: Page) =>
    page.evaluate(() => (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh());

test("an edit dialog opened before someone else's change is refused, even when the page has read it since", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const page = await administrator.context.newPage();
    const refused = page.getByRole("alert").filter({ hasText: "Someone else changed this before you saved." });

    async function create(path: string, data: object) {
        const response = await api.post(`${base}/${path}`, { data });
        expect(response.status()).toBe(201);
        return `${base}/${path}/${(await response.json()).id}`;
    }
    async function rename(url: string, data: object) {
        expect((await api.patch(url, { data })).status()).toBe(200);
    }
    const nameOf = async (url: string) => (await (await api.get(url)).json()).name;

    /** Someone else renames the record under the open dialog, the page shows it, and saving what was typed is refused. */
    async function refuseUnder(dialog: Locator, change: () => Promise<void>, shown: Locator, save: string, refusal = refused) {
        await change();
        await refresh(page);
        // The page behind the dialog is hidden from assistive technology, not from sight
        await expect(shown).toBeVisible();
        await dialog.getByRole("button", { name: save, exact: true }).click();
        await expect(refusal).toBeVisible();
        await expect(dialog).toBeVisible();
    }

    try {
        await test.step("Ministry: the dialog shows a change made before it opened and refuses one made after", async () => {
            const music = await create("ministries", { name: "Music" });
            await page.goto(`/${church.slug}/ministries`);
            await expect(page.getByRole("heading", { name: "Music" })).toBeVisible();
            await rename(music, { name: "Praise" });
            await refresh(page);
            await page.getByRole("button", { name: "Actions for Praise" }).click();
            await page.getByRole("menuitem", { name: "Edit" }).click();
            const dialog = page.getByRole("dialog", { name: "Edit Ministry" });
            await expect(dialog.getByLabel("Name")).toHaveValue("Praise");

            await dialog.getByRole("radio", { name: "Rose" }).check();
            const shown = page.getByText("Worship team", { exact: true });
            const refusal = page.getByText("This was changed by someone else. Reload the page and try again.");
            await refuseUnder(dialog, () => rename(music, { name: "Worship team" }), shown, "Save changes", refusal);
            expect(await nameOf(music)).toBe("Worship team");

            // Closed and opened again: the record as it is now
            await page.keyboard.press("Escape");
            await expect(dialog).toBeHidden();
            await page.getByRole("button", { name: "Actions for Worship team" }).click();
            await page.getByRole("menuitem", { name: "Edit" }).click();
            await expect(dialog.getByLabel("Name")).toHaveValue("Worship team");
            await expect(dialog.getByRole("radio", { name: "Rose" })).not.toBeChecked();
        });

        await test.step("Person", async () => {
            const [before, after] = [`Davi ${unique()}`, `Davi Souza ${unique()}`];
            const davi = await create("persons", { name: before, phone: "+254712345678" });
            await page.goto(`/${church.slug}/people?person=${davi.split("/").at(-1)}&tab=data`);
            await page.getByRole("dialog", { name: before }).getByRole("button", { name: "Edit" }).click();
            const dialog = page.getByRole("dialog", { name: `Edit ${before}` });
            await dialog.getByLabel("Church office (optional)").fill("Elder");
            const shown = page.getByRole("heading", { name: after, includeHidden: true });
            await refuseUnder(dialog, () => rename(davi, { name: after }), shown, "Save");
            await expect(dialog.getByLabel("Church office (optional)")).toHaveValue("Elder");
            expect(await nameOf(davi)).toBe(after);
        });

        await test.step("Service", async () => {
            const hours = { startTime: "19:00", endTime: "20:00", endsNextDay: false };
            const service = await create("services", { ...hours, name: "Vigil", localDate: "2028-03-01" });
            await page.goto(`/${church.slug}/services?month=2028-03`);
            const agenda = page.getByRole("region", { name: "Services this month" });
            await agenda.getByRole("button", { name: "Edit", exact: true }).click();
            const dialog = page.getByRole("dialog", { name: "Edit Vigil" });
            await dialog.getByLabel("End time").fill("21:00");
            const shown = page.getByText("Watch night", { exact: true });
            await refuseUnder(dialog, () => rename(service, { name: "Watch night" }), shown, "Save changes");
            expect(await nameOf(service)).toBe("Watch night");
        });

        await test.step("series and pause", async () => {
            const effectiveStartDate = "2028-01-01";
            const hours = { startTime: "10:00", endTime: "11:00", endsNextDay: false };
            const series = await create("service-series", { ...hours, name: "Study", weekday: 6, effectiveStartDate });
            const path = `/${church.slug}/services?month=2028-04`;
            await page.goto(path);
            const section = page.getByRole("region", { name: "Weekly Service series" });
            await section.getByRole("button", { name: "Edit", exact: true }).click();
            const edit = page.getByRole("dialog", { name: "Edit Study" });
            await edit.getByLabel("End time").fill("12:00");
            const renamed = page.getByRole("heading", { name: "Bible study", includeHidden: true }).first();
            const change = () => rename(series, { effectiveDate: effectiveStartDate, name: "Bible study" });
            await refuseUnder(edit, change, renamed, "Save changes");
            expect(await nameOf(series)).toBe("Bible study");

            await page.goto(path);
            await section.getByRole("button", { name: "Pause", exact: true }).click();
            const pause = page.getByRole("dialog", { name: "Pause Bible study" });
            await pause.getByLabel("Pause date").fill("2028-05-01");
            const again = page.getByRole("heading", { name: "Family study", includeHidden: true }).first();
            await refuseUnder(
                pause,
                () => rename(series, { effectiveDate: effectiveStartDate, name: "Family study" }),
                again,
                "Pause series",
            );
            expect(await (await api.get(series)).json()).toMatchObject({ name: "Family study", pausedFrom: null });
        });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test("a Service being written is discarded only after asking", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const page = await administrator.context.newPage();
    const dialog = page.getByRole("dialog", { name: "New Service" });
    const question = page.getByRole("alertdialog", { name: "Discard the changes?" });
    const keepEditing = question.getByRole("button", { name: "Keep editing" });
    const opener = page.getByRole("button", { name: "New Service" });
    const name = dialog.getByLabel("Name");
    // The menu behind the dialog is out of reach of the pointer: the link is followed from the page itself
    const followPeople = () => page.getByRole("link", { name: "People", exact: true, includeHidden: true }).dispatchEvent("click");
    const gestures: Record<string, () => Promise<void>> = {
        Esc: () => page.keyboard.press("Escape"),
        "a tap outside": () => page.mouse.click(5, 5),
        X: () => dialog.getByRole("button", { name: "Close" }).click(),
        Cancel: () => dialog.getByRole("button", { name: "Cancel" }).click(),
        "a menu link": followPeople,
    };
    const services = new RegExp(`/${church.slug}/services`);
    try {
        await page.goto(`/${church.slug}/services?month=2028-03`);

        for (const [gesture, leave] of Object.entries(gestures)) {
            if (leave === followPeople) continue;

            await test.step(`${gesture} closes it at once without changes`, async () => {
                await opener.click();
                await name.fill("V");
                await name.press("Backspace");
                await leave();
                await expect(dialog).toBeHidden();
                await expect(question).toBeHidden();
            });
        }

        await opener.click();
        await name.fill("Vigil");
        for (const [gesture, leave] of Object.entries(gestures)) {
            await test.step(`${gesture} asks, and keeps the text and the focus`, async () => {
                await leave();
                await keepEditing.click();
                await expect(question).toBeHidden();
                await expect(name).toBeFocused();
                await expect(name).toHaveValue("Vigil");
                await expect(page).toHaveURL(services);
            });
        }

        await test.step("Esc on the question closes only the question", async () => {
            await page.keyboard.press("Escape");
            await expect(question).toBeVisible();
            await expectAccessible(page, { label: "Discard question", colorSchemes: ["light", "dark"] });
            await page.keyboard.press("Escape");
            await expect(question).toBeHidden();
            await expect(name).toBeFocused();
        });

        await test.step("reloading or closing the tab asks through the browser", async () => {
            const asked: string[] = [];
            page.on("dialog", async (native) => {
                asked.push(native.type());
                await native.dismiss();
            });
            await page.close({ runBeforeUnload: true });
            await expect.poll(() => asked).toEqual(["beforeunload"]);
            await expect(name).toHaveValue("Vigil");
            page.removeAllListeners("dialog");
        });

        await test.step("Discard closes it, gives the focus back and leaves nothing typed", async () => {
            await page.keyboard.press("Escape");
            await question.getByRole("button", { name: "Discard" }).click();
            await expect(dialog).toBeHidden();
            await expect(opener).toBeFocused();
            await opener.click();
            await expect(name).toHaveValue("");
        });

        await test.step("Discard follows the menu link", async () => {
            await name.fill("Vigil");
            await followPeople();
            await question.getByRole("button", { name: "Discard" }).click();
            await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
            await expect(page).toHaveURL(new RegExp(`/${church.slug}/people`));
            await expect(dialog).toBeHidden();
        });

        await test.step("the browser's Back does not ask", async () => {
            await page.goBack();
            await opener.click();
            await name.fill("Vigil");
            await page.goForward();
            await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
            await expect(question).toBeHidden();
        });
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

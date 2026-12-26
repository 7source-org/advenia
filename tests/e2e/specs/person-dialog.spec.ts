import { randomUUID } from "node:crypto";
import { type APIRequestContext, type Page, expect, test } from "@playwright/test";
import { churchRunByNewLogin } from "../setup/churches";

// Opening a Person over the People list, going through their tabs and closing, by the address and at once.

const TABS = ["Data", "Ministries", "Unavailability", "Privacy", "Access"];

async function register(api: APIRequestContext, church: { id: string }, data: object) {
    const response = await api.post(`/api/v1/churches/${church.id}/persons`, { data });
    expect(response.status()).toBe(201);
    return (await response.json()) as { id: string; name: string };
}

/** The server stops answering this page until `release`: whatever still shows did not wait for it. */
async function holdServer(page: Page) {
    const asked: string[] = [];
    const { promise: answered, resolve: release } = Promise.withResolvers<void>();
    await page.route(/\/people(\?|$)/, async (route) => {
        asked.push(`${route.request().method()} ${route.request().url()}`);
        await answered;
        await route.continue();
    });
    return { asked, release };
}

test("a Person's tabs and closing answer without the server, and the address follows", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const ana = await register(administrator.context.request, church, { name: "Ana Quintela", phone: "+254712345601" });
    const list = `/${church.slug}/people`;
    const page = await administrator.context.newPage();
    await page.goto(list);
    const search = page.getByRole("searchbox", { name: "Search people" });
    await search.fill("quintela");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const people = page.getByRole("table").getByRole("link");
    await expect(people).toHaveCount(1);

    // The clicked name says at once that it is opening
    const opening = await holdServer(page);
    await people.click();
    await expect(page.getByText("Loading page…")).toBeAttached();
    opening.release();
    const dialog = page.getByRole("dialog", { name: "Ana Quintela" });
    await expect(dialog.getByRole("tab", { name: "Data" })).toHaveAttribute("aria-selected", "true");

    const held = await holdServer(page);
    for (const name of [...TABS.slice(1), "Ministries"]) {
        await dialog.getByRole("tab", { name, exact: true }).click();
        await expect(dialog.getByRole("tabpanel", { name, exact: true })).toBeVisible();
        await expect(page).toHaveURL(`${list}?person=${ana.id}&tab=${name.toLowerCase()}`);
    }
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(list);
    await expect(people).toBeFocused();
    await expect(search).toHaveValue("quintela");
    await expect(people).toHaveText([/Ana Quintela/]);
    // Not even the WhatsApp authorization of the Privacy tab was asked for
    expect(held.asked).toEqual([]);
    held.release();

    // Tabs replaced the address: from the Person, Back is the list
    await people.click();
    await dialog.getByRole("tab", { name: "Ministries" }).click();
    await dialog.getByRole("tab", { name: "Access" }).click();
    await expect(page).toHaveURL(/tab=access/);
    await page.reload();
    await expect(dialog.getByRole("tab", { name: "Access" })).toHaveAttribute("aria-selected", "true");
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(list);
    await page.goForward();
    await expect(dialog.getByRole("tab", { name: "Access" })).toHaveAttribute("aria-selected", "true");
    await administrator.context.close();
});

test("a Person opened, changed and closed shows the change, and Back returns to them", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const ana = await register(administrator.context.request, church, { name: "Ana Quintela", phone: "+254712345601" });
    const bia = await register(administrator.context.request, church, { name: "Bia Quintela", phone: "+254712345602" });
    const list = `/${church.slug}/people`;
    const page = await administrator.context.newPage();
    await page.goto(`${list}?person=${ana.id}&tab=ministries`);
    const dialog = page.getByRole("dialog", { name: "Ana Quintela", exact: true });
    await expect(dialog.getByRole("tab", { name: "Ministries" })).toHaveAttribute("aria-selected", "true");
    await dialog.getByRole("tab", { name: "Privacy" }).click();
    await dialog.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
    await expect(dialog.getByRole("button", { name: "Reactivate" })).toBeVisible();
    await expect(dialog.getByRole("tab", { name: "Privacy" })).toHaveAttribute("aria-selected", "true");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("link", { name: "Ana Quintela" })).toHaveCount(0);

    await page.getByRole("link", { name: "Bia Quintela" }).click();
    await expect(page.getByRole("dialog", { name: "Bia Quintela" })).toContainText("0712 345602");
    await expect(page).toHaveURL(`${list}?person=${bia.id}&tab=data`);
    await page.goBack();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.goBack();
    await expect(dialog.getByRole("button", { name: "Reactivate" })).toBeVisible();

    // Their data removed, nothing says that they are "not available" on the way back to the list
    await page.evaluate(() => {
        new MutationObserver(() => {
            const dialogs = [...document.querySelectorAll("[role=dialog]")];
            if (dialogs.some(({ textContent }) => textContent.includes("not available to you")))
                document.documentElement.dataset.seen = "true";
        }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await dialog.getByRole("button", { name: "Remove data" }).click();
    const removal = page.getByRole("dialog", { name: "Remove Ana Quintela’s data?" });
    await removal.getByLabel("Type the person’s name to confirm").fill("Ana Quintela");
    await removal.getByRole("button", { name: "Remove for good" }).click();
    await expect(page.getByText("Ana Quintela’s data was removed from the Church")).toBeVisible();
    await expect(page).toHaveURL(list);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("data-seen");
    await administrator.context.close();
});

test("a tab or closing chosen while something is saved keeps the page, and shows what was saved", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const ana = await register(api, church, { name: "Ana Quintela", phone: "+254712345601" });
    for (const name of ["Choir", "Media", "Welcome"]) {
        expect((await api.post(`/api/v1/churches/${church.id}/ministries`, { data: { name } })).status()).toBe(201);
    }
    const list = `/${church.slug}/people`;
    const page = await administrator.context.newPage();
    await page.goto(list);
    const search = page.getByRole("searchbox", { name: "Search people" });
    await search.fill("quintela");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const people = page.getByRole("table").getByRole("link");
    await expect(people).toHaveCount(1);
    // A page loaded again would forget it
    await page.evaluate(() => (document.documentElement.dataset.same = "true"));
    const dialog = page.getByRole("dialog", { name: "Ana Quintela" });
    const add = async (ministry: string) => {
        await dialog.getByRole("combobox", { name: "Add to a Ministry" }).click();
        await page.getByRole("option", { name: ministry }).click();
    };

    await people.click();
    await dialog.getByRole("tab", { name: "Ministries" }).click();
    const tabChange = await holdServer(page);
    await add("Choir");
    await expect.poll(() => tabChange.asked.length).toBeGreaterThan(0);
    await dialog.getByRole("tab", { name: "Access" }).click();
    await expect(dialog.getByRole("tabpanel", { name: "Access" })).toBeVisible();
    tabChange.release();
    await expect(page.getByText("Ana Quintela now serves in Choir")).toBeVisible();
    await expect(page.getByRole("table", { includeHidden: true })).toContainText("Choir");
    await expect(page).toHaveURL(`${list}?person=${ana.id}&tab=access`);
    await expect(dialog.getByRole("tab", { name: "Access" })).toHaveAttribute("aria-selected", "true");

    await dialog.getByRole("tab", { name: "Ministries" }).click();
    const closing = await holdServer(page);
    await add("Media");
    await expect.poll(() => closing.asked.length).toBeGreaterThan(0);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    closing.release();
    await expect(page.getByText("Ana Quintela now serves in Media")).toBeVisible();
    await expect(people).toHaveCount(1);
    await expect(page.getByRole("table")).toContainText("Media");
    await expect(page).toHaveURL(list);
    await expect(dialog).toBeHidden();
    await expect(search).toHaveValue("quintela");
    await expect(page.locator("html")).toHaveAttribute("data-same", "true");

    // The same on a page that a link opened there
    await page.goto(`${list}?person=${ana.id}&tab=ministries`);
    await expect(dialog.getByRole("tabpanel", { name: "Ministries" })).toBeVisible();
    await page.evaluate(() => (document.documentElement.dataset.same = "true"));
    const linked = await holdServer(page);
    await add("Welcome");
    await expect.poll(() => linked.asked.length).toBeGreaterThan(0);
    await dialog.getByRole("tab", { name: "Privacy" }).click();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    linked.release();
    await expect(page.getByText("Ana Quintela now serves in Welcome")).toBeVisible();
    await expect(page.getByRole("table")).toContainText("Welcome");
    await expect(page).toHaveURL(list);
    await expect(page.locator("html")).toHaveAttribute("data-same", "true");
    await administrator.context.close();
});

test("a Person who can't be read is said to be not available, over the list and its search", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const other = await churchRunByNewLogin(request, browser, baseURL!);
    const stranger = await register(other.administrator.context.request, other.church, { name: "Someone Else", phone: "+254712345603" });
    const list = `/${church.slug}/people`;
    const page = await administrator.context.newPage();
    for (const id of [randomUUID(), stranger.id, "not-an-id"]) {
        expect((await page.goto(`${list}?person=${id}&tab=privacy`))?.status()).toBe(200);
        const dialog = page.getByRole("dialog", { name: "This Person is not available to you." });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole("tab")).toHaveCount(0);
        await expect(page.getByText("Someone Else")).toHaveCount(0);
        await dialog.getByRole("button", { name: "Close" }).click();
        await expect(dialog).toBeHidden();
        await expect(page).toHaveURL(list);
        await expect(page.getByRole("row", { name: new RegExp(administrator.user.name) })).toBeVisible();
        await expect(page.getByRole("searchbox", { name: "Search people" })).toBeEditable();
    }
    await Promise.all([administrator.context.close(), other.administrator.context.close()]);
});

test("on a phone the five tabs scroll in their own box, and the dialog is not wider than the window", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const person = await register(api, church, { name: "Ana Quintela", phone: "+254712345601" });
    // The longest names of the three languages
    expect((await api.patch("/api/v1/me/preferences", { data: { locale: "pt-BR" } })).ok()).toBe(true);
    const page = await administrator.context.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${church.slug}/people?person=${person.id}&tab=access`);
    const dialog = page.getByRole("dialog", { name: "Ana Quintela" });
    await expect(dialog.getByRole("tab")).toHaveCount(5);
    await expect(dialog.getByRole("tab", { name: "Acesso" })).toHaveAttribute("aria-selected", "true");
    // The tab of the link is in sight, and the first one within reach
    await expect(dialog.getByRole("tab", { name: "Acesso" })).toBeInViewport({ ratio: 1 });
    const sizes = () => dialog.evaluate((element) => ({ content: element.scrollWidth, box: element.clientWidth }));
    const { content, box } = await sizes();
    expect(box).toBeLessThanOrEqual(390);
    expect(content).toBe(box);
    await dialog.getByRole("tab", { name: "Dados" }).click();
    await expect(dialog.getByRole("tab", { name: "Dados" })).toBeInViewport({ ratio: 1 });
    expect(await dialog.evaluate((element) => element.scrollLeft)).toBe(0);
    await administrator.context.close();
});

test("a name of 100 letters leaves the other columns in view, and fits the open Person", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const name = "Wolfeschlegel".repeat(8).slice(0, 100);
    await register(administrator.context.request, church, { name, phone: "+254712345601", churchOffice: "Deaconess ".repeat(9).trim() });
    const page = await administrator.context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/${church.slug}/people`);
    for (const column of ["Name", "Ministries", "Contact", "Status"]) {
        await expect(page.getByRole("columnheader", { name: column })).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 390, height: 400 });
    const link = page.getByRole("link", { name });
    await link.scrollIntoViewIfNeeded();
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(scrolled).toBeGreaterThan(0);
    await link.click();
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog.getByRole("tab", { name: "Data" })).toBeVisible();
    expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    await administrator.context.close();
});

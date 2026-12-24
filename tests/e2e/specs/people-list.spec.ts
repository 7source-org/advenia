import { type Page, expect, test } from "@playwright/test";
import { churchRunByNewLogin } from "../setup/churches";

// What the People list sends to the browser, and where a name typed in its search may go: never into an address.

const planted = (key: string) => ({
    notes: `Private note ${key}`,
    birthDate: key === "ana" ? "2015-03-04" : "2016-05-06",
    guardian: { name: `Guardian ${key}`, phone: key === "ana" ? "+254712000001" : "+254712000002", email: `guardian-${key}@example.com` },
});

/** Every private value planted in a Person, as text that must not travel. */
const secrets = (key: string) => {
    const { notes, birthDate, guardian } = planted(key);
    return [notes, birthDate, ...Object.values(guardian)];
};

/** Every address the page asks for or stays at, history entries included. */
function addressesOf(page: Page) {
    const addresses: string[] = [];
    page.on("request", (request) => addresses.push(request.url()));
    page.on("framenavigated", (frame) => addresses.push(frame.url()));
    return addresses;
}

test("the People list sends only what it shows, and a searched name stays out of every address", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const register = async (data: object) => {
        const response = await api.post(`/api/v1/churches/${church.id}/persons`, { data });
        expect(response.status()).toBe(201);
        return (await response.json()) as { id: string };
    };
    const ana = await register({ name: "Quintela Ana", phone: "+254712345601", ...planted("ana") });
    await register({ name: "Quintela Bia", phone: "+254712345602", guest: true, ...planted("bia") });
    await register({ name: "Marcos Lima", phone: "+254712345603" });
    const list = `/${church.slug}/people`;

    const html = await (await api.get(list)).text();
    expect(html).toContain("Quintela Ana");
    for (const secret of [...secrets("ana"), ...secrets("bia")]) expect(html).not.toContain(secret);
    // Only the open Person comes whole
    const open = await (await api.get(`${list}?person=${ana.id}&tab=data`)).text();
    for (const secret of secrets("ana")) expect(open).toContain(secret);
    for (const secret of secrets("bia")) expect(open).not.toContain(secret);

    const page = await administrator.context.newPage();
    const addresses = addressesOf(page);
    await page.goto(`${list}?sort=name%3Adesc&pageSize=1`);
    const box = page.getByRole("searchbox", { name: "Search people" });
    const people = page.getByRole("table").getByRole("link");
    const filters = page.getByRole("navigation", { name: "Filter people" });
    await box.fill("quintela");
    const answered = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes(list));
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const answer = await (await answered).text();
    expect(answer).toContain("Quintela Bia");
    for (const secret of [...secrets("ana"), ...secrets("bia")]) expect(answer).not.toContain(secret);
    await expect(people).toHaveText([/Quintela Bia/]);
    await expect(filters.getByRole("link", { name: "Active 2" })).toBeVisible();
    await expect(filters.getByRole("link", { name: "Guests 1" })).toBeVisible();

    // A page is turned, a Person opened and closed, a filter changed: the text and its results stay
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(people).toHaveText([/Quintela Ana/]);
    await expect(box).toHaveValue("quintela");
    await people.click();
    const dialog = page.getByRole("dialog", { name: "Quintela Ana" });
    await expect(dialog).toContainText("Private note ana");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    await expect(people).toBeFocused();
    await expect(box).toHaveValue("quintela");
    await expect(people).toHaveText([/Quintela Ana/]);
    await filters.getByRole("link", { name: "Guests 1" }).click();
    await expect(page).toHaveURL(/filter=guests/);
    await expect(people).toHaveText([/Quintela Bia/]);
    await expect(box).toHaveValue("quintela");

    // A new search starts at its first page
    await filters.getByRole("link", { name: "Active 2" }).click();
    await page.goto(`${list}?pageSize=1&page=3`);
    await box.fill("quintela");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(people).toHaveText([/Quintela Ana/]);
    await expect(page).not.toHaveURL(/page=3/);

    // A reload clears the text; the filter, order and page stay in the address
    await page.goto(`${list}?filter=active&sort=name%3Adesc&pageSize=1`);
    await box.fill("quintela");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(people).toHaveText([/Quintela Bia/]);
    await page.getByRole("button", { name: "Next" }).click();
    await expect(people).toHaveText([/Quintela Ana/]);
    const address = page.url();
    await page.reload();
    await expect(box).toHaveValue("");
    await expect(filters.getByRole("link", { name: /^Active [34]/ })).toBeVisible();
    expect(page.url()).toBe(address);
    expect(new URL(address).searchParams.toString()).toBe("filter=active&sort=name%3Adesc&pageSize=1&page=2");

    expect(addresses.length).toBeGreaterThan(0);
    expect(addresses.filter((url) => /quintela/i.test(url))).toEqual([]);
    await administrator.context.close();
    await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
});

test("a name in an old link to the People or Users page searches nothing", async ({ page, request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const own = await administrator.context.newPage();
    await own.goto(`/${church.slug}/people?search=nobody-has-this-name`);
    await expect(own.getByRole("row", { name: new RegExp(administrator.user.name) })).toBeVisible();
    await expect(own.getByRole("searchbox", { name: "Search people" })).toHaveValue("");

    await page.goto("/users?search=nobody-has-this-name");
    await expect(page.getByRole("button", { name: /^Actions for/ }).first()).toBeVisible();
    await expect(page.getByRole("searchbox")).toHaveCount(0);
    await administrator.context.close();
    await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
});

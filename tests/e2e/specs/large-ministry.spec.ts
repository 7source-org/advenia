import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type Browser, type Page, expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

// A Ministry with more people than a page holds, and the search of the Church's Ministries.

let church: { id: string; slug: string; name: string } | undefined;

test.afterEach(async ({ request }) => {
    if (church) await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
    church = undefined;
});

/** A Church with the Ministry "Music", where this many people serve and lead, and its administrator's API. */
async function largeMinistry(
    request: Parameters<typeof churchRunByNewLogin>[0],
    browser: Browser,
    baseURL: string,
    people = 0,
    leaders = 0,
) {
    const run = await churchRunByNewLogin(request, browser, baseURL);
    church = run.church as NonNullable<typeof church>;
    const api = run.administrator.context.request;
    const music = await (await api.post(`/api/v1/churches/${church.id}/ministries`, { data: { name: "Music" } })).json();
    await promisify(execFile)(process.execPath, [
        "--env-file-if-exists=.env",
        "--import",
        "tsx",
        "tests/e2e/setup/fill-ministry.ts",
        church.id,
        music.id,
        String(people),
        String(leaders),
    ]);
    return {
        church,
        administrator: run.administrator,
        api,
        ministryId: music.id as string,
        path: `/${church.slug}/ministries/${music.id}`,
    };
}

/** Goes through a list's pages with "Next" and gives every name found there. */
async function namesOfEveryPage(page: Page, list: string, pages: number) {
    const region = page.getByRole("region", { name: list, exact: true });
    const items = region.getByRole("list", { name: list, exact: true }).getByRole("listitem");
    const names: string[] = [];
    for (let number = 1; number <= pages; number += 1) {
        await expect(region.getByText(`Page ${number} of ${pages}`)).toBeVisible();
        for (const text of await items.allInnerTexts()) names.push(/(Person|Leader) \d{3}/.exec(text)![0]);
        if (number < pages) await region.getByRole("link", { name: "Next" }).click();
    }
    return names;
}

const numbered = (label: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${label} ${String(index + 1).padStart(3, "0")}`);

test("everyone who serves in a Ministry or leads it is reached by page, each list with its own", async ({ request, browser, baseURL }) => {
    const { administrator, path } = await largeMinistry(request, browser, baseURL!, 130, 21);
    const page = await administrator.context.newPage();
    await page.goto(path);
    await expect(page.getByRole("link", { name: "Active 130" })).toBeVisible();
    expect(await namesOfEveryPage(page, "People", 7)).toEqual(numbered("Person", 130));
    // The start of the list is what the next page shows
    await expect(page.getByRole("heading", { name: "People", exact: true })).toBeInViewport();

    expect(await namesOfEveryPage(page, "Leaders", 2)).toEqual(numbered("Leader", 21));
    const people = page.getByRole("region", { name: "People", exact: true });
    await expect(people.getByText("Page 7 of 7")).toBeVisible();
    await expectAccessible(page, { label: "a Ministry with several pages of people" });

    // Another filter starts at its first page, and leaves the leaders where they are
    await people.getByRole("link", { name: "Inactive" }).click();
    await expect(people.getByText("No inactive person serves in this Ministry")).toBeVisible();
    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    await people.getByRole("link", { name: "Active", exact: true }).click();
    await expect(people.getByText("Page 1 of 7")).toBeVisible();
    await administrator.context.close();
});

test("removing the last person of the last page opens the page before it", async ({ request, browser, baseURL }) => {
    const { administrator, path } = await largeMinistry(request, browser, baseURL!, 41);
    const page = await administrator.context.newPage();
    await page.goto(path);
    const people = page.getByRole("region", { name: "People", exact: true });
    const rows = people.getByRole("list", { name: "People", exact: true }).getByRole("listitem");
    await people.getByRole("link", { name: "Next" }).click();
    await expect(people.getByText("Page 2 of 3")).toBeVisible();
    await people.getByRole("link", { name: "Next" }).click();
    await expect(rows).toHaveText([/Person 041/]);

    await people.getByRole("button", { name: "Remove Person 041 from this Ministry" }).click();
    await page.getByRole("alertdialog", { name: "Remove Person 041 from Music?" }).getByRole("button", { name: "Remove person" }).click();
    await expect(page.getByText("Person 041 no longer serves in Music")).toBeVisible();
    await expect(people.getByText("Page 2 of 2")).toBeVisible();
    await expect(rows.first()).toContainText("Person 021");
    // The row went away with its button
    await expect(people.getByRole("heading", { name: "People" })).toBeFocused();
    await people.getByRole("link", { name: "Previous" }).click();
    await expect(people.getByText("Page 1 of 2")).toBeVisible();
    await administrator.context.close();
});

test("a Ministry's page brings no contact to who does not see them", async ({ request, browser, baseURL }) => {
    const { church, administrator, api, path } = await largeMinistry(request, browser, baseURL!, 2, 1);
    const member = await newUserContext(browser, baseURL!);
    await linkToChurch(api, church, member);
    const pageOf = async (context: typeof member.context) => (await context.request.get(path)).text();

    const seen = await pageOf(administrator.context);
    expect(seen).toContain("+254712000001");
    // Nobody is shown a leader's e-mail
    expect(seen).not.toMatch(/leader-[\da-f-]+@example\.com/);

    const plain = await pageOf(member.context);
    expect(plain).toContain("Person 001");
    expect(plain).not.toContain("712000001");
    expect(plain).not.toMatch(/leader-[\da-f-]+@example\.com/);
    await Promise.all([administrator.context.close(), member.context.close()]);
});

test("searching Ministries keeps the application open, and works before the page is interactive", async ({ request, browser, baseURL }) => {
    const { church, administrator, api } = await largeMinistry(request, browser, baseURL!);
    expect((await api.post(`/api/v1/churches/${church.id}/ministries`, { data: { name: "Sound" } })).status()).toBe(201);
    const list = `/${church.slug}/ministries`;
    const page = await administrator.context.newPage();
    const documents: string[] = [];
    page.on("request", (asked) => {
        if (asked.isNavigationRequest()) documents.push(asked.url());
    });
    await page.goto(list);
    const search = page.getByRole("searchbox", { name: "Search Ministries" });
    const names = page.getByRole("list", { name: "Ministries of the Church" }).getByRole("heading");
    await search.fill("sou");
    await search.press("Enter");
    await expect(names).toHaveText(["Sound"]);
    await expect(page).toHaveURL(`${list}?search=sou`);
    await expect(search).toBeFocused();
    await search.fill("");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(names).toHaveText(["Music", "Sound"]);
    await expect(page).toHaveURL(list);
    // The menu opens the whole list, and the text goes with the search
    await search.fill("sou");
    await search.press("Enter");
    await expect(names).toHaveText(["Sound"]);
    await page.getByRole("link", { name: "Ministries", exact: true }).click();
    await expect(names).toHaveText(["Music", "Sound"]);
    await expect(search).toHaveValue("");
    expect(documents).toHaveLength(1);

    const still = await browser.newContext({
        baseURL: baseURL!,
        storageState: await administrator.context.storageState(),
        javaScriptEnabled: false,
    });
    const early = await still.newPage();
    await early.goto(list);
    await early.getByRole("searchbox", { name: "Search Ministries" }).fill("sou");
    await early.getByRole("searchbox", { name: "Search Ministries" }).press("Enter");
    await expect(early.getByRole("list", { name: "Ministries of the Church" }).getByRole("heading")).toHaveText(["Sound"]);
    await Promise.all([still.close(), administrator.context.close()]);
});

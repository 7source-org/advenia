import { type Page, expect, test } from "@playwright/test";
import { churchRunByNewLogin } from "../setup/churches";

// The pickers that find a person by name (a Ministry's and Knowledge's): what they ask for, what comes back, and where
// the name typed may go: never into an address.

const SECRETS = ["Private note Quintela", "+254712345601", "712345601", "quintela-ana@example.com", "2015-03-04", "Guardian Quintela"];

/** Every address the page asks for or stays at, and the text of each Server Action's request and answer. */
function watch(page: Page) {
    const addresses: string[] = [];
    const actions: { sent: string; answer: Promise<string> }[] = [];
    page.on("request", (request) => {
        addresses.push(request.url());
        if (request.method() === "POST" && request.headers()["next-action"])
            actions.push({
                sent: request.postData() ?? "",
                // Empty when none can be read: the connection dropped, or the page went elsewhere meanwhile
                answer: request
                    .response()
                    .then((response) => response?.text() ?? "")
                    .catch(() => ""),
            });
    });
    page.on("framenavigated", (frame) => addresses.push(frame.url()));
    return { addresses, actions };
}

test("the Ministry and Knowledge pickers search only what was typed, say when a search failed and keep names out of addresses", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const person = {
        name: "Quintela Ana",
        phone: "+254712345601",
        email: "quintela-ana@example.com",
        notes: "Private note Quintela",
        birthDate: "2015-03-04",
        guardian: { name: "Guardian Quintela", phone: "+254712000001" },
    };
    expect((await api.post(`${base}/persons`, { data: person })).status()).toBe(201);
    expect((await api.post(`${base}/persons`, { data: { name: "Marcos Lima", phone: "+254712345602" } })).status()).toBe(201);
    const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
    expect((await api.post(`${base}/assistant/knowledge/categories`, { data: { title: "Youth" } })).status()).toBe(201);

    const page = await administrator.context.newPage();
    const { addresses, actions } = watch(page);
    const option = page.getByRole("option");

    await page.goto(`/${church.slug}/ministries/${music.id}`);
    await page.getByRole("button", { name: "Add person" }).click();
    const picker = page.getByRole("dialog", { name: /Music/ });
    const box = picker.getByRole("combobox", { name: "Person" });

    // The connection drops: no old results, and the keyboard alone reaches "Try again"
    await box.click();
    await expect(option.filter({ hasText: "Marcos Lima" })).toBeVisible();
    const lost = `**/${church.slug}/ministries/${music.id}`;
    await page.route(lost, (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await box.pressSequentially("quintela");
    await expect(page.getByText("The search didn't finish.")).toBeVisible();
    await expect(option).toHaveCount(0);
    await page.unroute(lost);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Try again" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(option).toHaveText([/Quintela Ana/]);
    await expect(box).toHaveValue("quintela");
    await expect(box).toBeFocused();

    // Choosing asks for nothing: the next action is the one that saves
    const asked = actions.length;
    await option.click();
    await expect(box).toHaveValue("Quintela Ana");
    await picker.getByRole("button", { name: "Add person" }).click();
    await expect(page.getByText("Quintela Ana now serves in Music")).toBeVisible();
    expect(actions.slice(asked).map(({ sent }) => sent.includes("personId"))).toEqual([true]);
    for (const { answer } of actions.slice(0, asked)) for (const secret of SECRETS) expect(await answer).not.toContain(secret);
    expect(await actions[asked - 1]!.answer).toContain("Quintela Ana");

    await page.goto(`/${church.slug}/knowledge`);
    await page.getByRole("button", { name: "New source" }).click();
    const source = page.getByRole("dialog");
    await source.getByRole("combobox", { name: "Who can read this source?" }).click();
    await page.getByRole("option", { name: "Specific people" }).click();
    actions.length = 0;
    const readers = source.getByRole("combobox", { name: "People who can read it" });
    await readers.fill("quintela");
    await expect(option).toHaveText(["Quintela Ana"]);
    await option.click();
    await expect(source.getByRole("list", { name: "Chosen people" }).getByRole("listitem")).toHaveText(["Quintela Ana"]);
    await expect(readers).toHaveValue("");
    await expect(option).toHaveCount(0);
    expect(actions).toHaveLength(1);
    const answer = await actions[0]!.answer;
    expect(answer).toContain("Quintela Ana");
    for (const secret of [...SECRETS, "photo", "minor"]) expect(answer).not.toContain(secret);

    expect(addresses.length).toBeGreaterThan(0);
    expect(addresses.filter((url) => /quintela/i.test(url))).toEqual([]);
    await administrator.context.close();
    await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
});

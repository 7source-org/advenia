import { expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin } from "../setup/churches";

test("lists sort on the server by clicking a column header", async ({ page, request }) => {
    await page.goto("/users");
    const header = page.getByRole("columnheader", { name: "Email" });
    await expect(header).toHaveAttribute("aria-sort", "none");

    await header.getByRole("button").click();
    await expect(page).toHaveURL(/sort=email%3Aasc/);
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    // The screen shows the same page the API returns for that sort
    const { data } = await (await request.get("/api/v1/users?sort=email:asc&pageSize=20")).json();
    await expect(page.getByRole("cell").filter({ hasText: "@" })).toHaveText(data.map((user: { email: string }) => user.email));

    await header.getByRole("button").click();
    await expect(page).toHaveURL(/sort=email%3Adesc/);
    await expect(header).toHaveAttribute("aria-sort", "descending");
});

test("the pages of a list are links that keep its filter and order, and show that they are working", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        for (const [index, name] of ["Ana", "Bia", "Caio"].entries()) {
            const response = await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
                data: { name, guest: true, phone: `+25471234570${index}` },
            });
            expect(response.status()).toBe(201);
        }
        const page = await administrator.context.newPage();
        const asked: string[] = [];
        page.on("request", (sent) => asked.push(sent.url()));
        const list = `/${church.slug}/people?filter=guests&sort=name%3Adesc&pageSize=1`;
        await page.goto(list);
        const table = page.getByRole("table");
        const next = page.getByRole("link", { name: "Next" });
        const previous = page.getByRole("link", { name: "Previous" });
        await expect(table).toContainText("Caio");
        await expect(next).toHaveAttribute("href", `${list}&page=2`);

        const [tab] = await Promise.all([administrator.context.waitForEvent("page"), next.click({ modifiers: ["ControlOrMeta"] })]);
        await expect(tab.getByRole("table")).toContainText("Bia");
        await tab.close();
        // Meanwhile this tab saw the link and pointed at it, and never asked for the page: rendering a Church page records the visit
        expect(asked.filter((url) => url.includes("page=2"))).toEqual([]);
        await expect(page.getByText("Page 1 of 3")).toBeVisible();

        // Only the page itself: the names in it are links too, whose addresses go on after `page=2`
        await page.route(/[?&]page=2&_rsc=/, async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 2000));
            await route.continue();
        });
        await next.click();
        const busy = page.locator('[aria-busy="true"]').filter({ has: table });
        await expect(busy).toBeVisible({ timeout: 500 });
        await expect(page.getByText("Loading page…")).toBeAttached({ timeout: 500 });
        await expect(table).toContainText("Caio");
        await expect(table).toContainText("Bia");
        await expect(busy).toHaveCount(0);
        await page.unrouteAll();
        await page.reload();
        await expect(table).toContainText("Bia");

        // At the last page the link stays, with the focus, and leads nowhere
        await next.press("Enter");
        await expect(table).toContainText("Ana");
        await expect(next).toHaveAttribute("aria-disabled", "true");
        await expect(next).toBeFocused();
        await next.press("Enter");
        await expect(page).toHaveURL(`${list}&page=3`);
        await expectAccessible(page, { label: "the last page of a list", colorSchemes: ["light", "dark"] });

        // An order starts at the first page and takes the place of the address: Back undoes the page before it
        await table.getByRole("button", { name: "Name" }).click();
        await expect(page).toHaveURL(`/${church.slug}/people?filter=guests&sort=name%3Aasc&pageSize=1`);
        await expect(table).toContainText("Ana");
        await expect(previous).toHaveAttribute("aria-disabled", "true");
        await page.goBack();
        await expect(page).toHaveURL(`${list}&page=2`);
        await expect(table).toContainText("Bia");
    } finally {
        await request.delete(`/api/v1/churches/${church.id}`, { data: { name: church.name } });
        await administrator.context.close();
    }
});

test.describe("sorting API", () => {
    test("sorts by an allowed field and rejects the others", async ({ request }) => {
        const newest = await (await request.get("/api/v1/users?sort=createdAt:desc&pageSize=5")).json();
        const dates = newest.data.map((user: { createdAt: string }) => user.createdAt);
        expect(dates).toEqual([...dates].sort().reverse());

        const invalid = await request.get("/api/v1/users?sort=password:asc");
        expect(invalid.status()).toBe(400);
        expect((await invalid.json()).error.code).toBe("VALIDATION_ERROR");
    });
});

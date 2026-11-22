import { expect, test } from "@playwright/test";

test("lists sort on the server by clicking a column header", async ({ page, request }) => {
    await page.goto("/users");
    const header = page.getByRole("columnheader", { name: "Email" });
    await expect(header).toHaveAttribute("aria-sort", "none");

    await header.getByRole("button").click();
    await expect(page).toHaveURL(/sort=email%3Aasc/);
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    // The screen shows the same page the API returns for that sort
    const { data } = await (await request.get("/api/v1/users?sort=email:asc&pageSize=20")).json();
    await expect(page.getByRole("row").locator("td:nth-child(2)")).toHaveText(data.map((user: { email: string }) => user.email));

    await header.getByRole("button").click();
    await expect(page).toHaveURL(/sort=email%3Adesc/);
    await expect(header).toHaveAttribute("aria-sort", "descending");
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

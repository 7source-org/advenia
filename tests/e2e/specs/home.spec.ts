import { expect, test } from "@playwright/test";
import { ADMIN } from "../setup/accounts";

test("home page greets the signed-in user", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByText(`Hello, ${ADMIN.name}.`)).toBeVisible();
});

test("admins see the users list", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Users" }).click();
    await expect(page).toHaveURL("/users");
    // Sample users (seed) may push the admin to another page: filter by e-mail through the URL (same query as the API)
    await page.goto(`/users?search=${encodeURIComponent(ADMIN.email)}`);

    await expect(page.getByRole("cell", { name: ADMIN.email })).toBeVisible();
});

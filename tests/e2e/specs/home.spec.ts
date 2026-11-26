import { expect, test } from "@playwright/test";
import { ADMIN, CHURCH } from "../setup/accounts";
import { churchRunByNewLogin } from "../setup/churches";
import { newUserContext } from "../setup/users";

test("home lands on the person's last-used Church and greets them", async ({ page }) => {
    // The shared admin is in several Churches (seed): open one, and home brings them back to it
    await page.goto(`/${CHURCH.slug}`);
    await page.goto("/");

    await expect(page).toHaveURL(`/${CHURCH.slug}`);
    await expect(page.getByText(`Hello, ${ADMIN.name}.`)).toBeVisible();
});

test("the menu shows the open Church's screens, the Instance's and the person's own", async ({ page }) => {
    await page.goto(`/${CHURCH.slug}`);

    for (const [name, href] of [
        ["Home", `/${CHURCH.slug}`],
        ["Church settings", `/${CHURCH.slug}/settings`],
        ["Church logins", `/${CHURCH.slug}/users`],
        ["Church audit log", `/${CHURCH.slug}/audit-log`],
        ["Church webhooks", `/${CHURCH.slug}/webhooks`],
        ["Churches", "/churches"],
        ["Users", "/users"],
        ["Audit log", "/audit-log"],
        ["API keys", "/api-keys"],
    ]) {
        await expect(page.getByRole("link", { name: name!, exact: true })).toHaveAttribute("href", href!);
    }
});

test("an Instance administrator reaches the instance-level users list from inside a Church", async ({ page }) => {
    await page.goto(`/${CHURCH.slug}`);
    await page.getByRole("link", { name: "Users", exact: true }).click();
    await expect(page).toHaveURL("/users");
    await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
    // Sample users (seed) may push the admin to another page: filter by e-mail through the URL (same query as the API)
    await page.goto(`/users?search=${encodeURIComponent(ADMIN.email)}`);

    await expect(page.getByRole("row", { name: new RegExp(ADMIN.email) })).toContainText("Instance administrator");
});

test("a linked login without a role sees only the Church's Home and their own screens", async ({ request, browser, baseURL }) => {
    const member = await newUserContext(browser, baseURL!);
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const linked = await administrator.context.request.post(`/api/v1/churches/${church.id}/users`, { data: { email: member.user.email } });
    expect(linked.status()).toBe(201);
    const page = await member.context.newPage();

    await page.goto("/");
    await expect(page).toHaveURL(`/${church.slug}`);
    await expect(page.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("href", `/${church.slug}`);
    await expect(page.getByRole("link", { name: "API keys" })).toBeVisible();
    for (const name of ["Church settings", "Church logins", "Church audit log", "Church webhooks", "Churches", "Users"]) {
        await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
    }
    await Promise.all([member.context.close(), administrator.context.close()]);
});

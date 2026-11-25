import { expect, test } from "@playwright/test";
import { E2E_USER } from "../setup/accounts";

// These tests start signed out
test.use({ storageState: { cookies: [], origins: [] } });

test("protected page redirects to sign-in keeping the destination", async ({ page }) => {
    await page.goto("/settings");

    await expect(page).toHaveURL(/\/sign-in\?callbackUrl=%2Fsettings/);
    await expect(page.getByText("Use your email and password")).toBeVisible();
});

test("sign-in with a wrong password shows an error", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(E2E_USER.email);
    await page.getByLabel("Password").fill("wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByText("Incorrect email or password")).toBeVisible();
});

test("sign-in returns to the original page", async ({ page }) => {
    await page.goto("/settings");
    await page.getByLabel("Email").fill(E2E_USER.email);
    await page.getByLabel("Password").fill(E2E_USER.password);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL("/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
});

test("sign-up creates the account and signs in", async ({ page }) => {
    const email = `new-${Date.now()}@example.com`;

    await page.goto("/sign-up");
    await page.getByLabel("Name").fill("New User");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill("secure-password-123");
    await page.getByLabel("Confirm password").fill("secure-password-123");
    await page.getByRole("button", { name: "Sign up" }).click();

    await expect(page).toHaveURL("/");
    // A new account belongs to no Church yet
    await expect(page.getByRole("heading", { name: "You're not in a Church yet" })).toBeVisible();
});

// Signs in on its own: signing out invalidates the session, so it can't use the shared global-setup session
test("sign-out asks for confirmation and returns to sign-in", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(E2E_USER.email);
    await page.getByLabel("Password").fill(E2E_USER.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL("/");

    await page.getByRole("button", { name: "User menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Sign out" }).click();

    await expect(page).toHaveURL("/sign-in");
});

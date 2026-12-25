import { type CDPSession, expect, type Page, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { unique } from "../setup/churches";

// The dialogs whose form was never saved yet: what a real network, focus and navigation do to them. Each dialog's own case is
// in src/app/(app)/form-dialogs.test.tsx, and those that edit a record in edit-dialogs.spec.ts.

const question = (page: Page) => page.getByRole("alertdialog", { name: "Discard the changes?" });

/** Uploads at `bytesPerSecond`, or at full speed. */
const uploadAt = (network: CDPSession, bytesPerSecond = -1) =>
    network.send("Network.emulateNetworkConditions", {
        ...{ offline: false, latency: 0, downloadThroughput: -1 },
        uploadThroughput: bytesPerSecond,
    });

test("an upload can be cancelled, and the new Church's two tabs keep what they were given", async ({ page }) => {
    const network = await page.context().newCDPSession(page);
    await network.send("Network.enable");
    await page.goto("/churches");
    const opener = page.getByRole("button", { name: /^Create (Church|the first Church)$/ });
    const dialog = page.getByRole("dialog");
    const scratch = dialog.getByRole("tab", { name: "From scratch" });
    const fromExport = dialog.getByRole("tab", { name: "Import from another Instance" });
    const name = dialog.getByLabel("Name", { exact: true });
    const input = dialog.locator('input[type="file"]');
    const choose = dialog.getByRole("button", { name: "Choose file" });
    const typed = `Central ${unique()}`;

    await opener.click();
    await name.fill(typed);
    await fromExport.click();

    await test.step("Cancel upload stops the request at once, and the file does not appear", async () => {
        await uploadAt(network, 50 * 1024);
        const stopped = page.waitForEvent("requestfailed", (request) => request.url().includes("/api/v1/uploads"));
        await input.setInputFiles({ name: "wrong.advenia", mimeType: "", buffer: Buffer.alloc(4 * 1024 * 1024, 7) });
        await expect(dialog.getByRole("button", { name: /^Uploading/ })).toBeVisible();
        await dialog.getByRole("button", { name: "Cancel upload" }).click();
        await stopped;
        await expect(choose).toBeFocused();
        await expect(dialog.getByRole("progressbar")).toHaveCount(0);
        await uploadAt(network);
    });

    await test.step("another file can be chosen, and each tab keeps its own", async () => {
        await input.setInputFiles({ name: "right.advenia", mimeType: "", buffer: Buffer.from("a Church") });
        await expect(dialog.getByText("right.advenia was uploaded")).toBeVisible();
        await expect(dialog.getByText(/wrong\.advenia/)).toHaveCount(0);
        await expectAccessible(page, { label: "Import, uploaded", colorSchemes: ["light", "dark"] });
        await scratch.click();
        await expect(name).toHaveValue(typed);
        await fromExport.click();
        await expect(dialog.getByText("right.advenia was uploaded")).toBeVisible();
    });

    await test.step("closing asks, and opens clean after Discard", async () => {
        await page.keyboard.press("Escape");
        await question(page).getByRole("button", { name: "Keep editing" }).click();
        await expect(dialog.getByText("right.advenia was uploaded")).toBeVisible();
        await dialog.getByRole("button", { name: "Close" }).click();
        await question(page).getByRole("button", { name: "Discard" }).click();
        await expect(dialog).toBeHidden();
        await expect(opener).toBeFocused();
        await opener.click();
        await expect(scratch).toHaveAttribute("aria-selected", "true");
        await expect(name).toHaveValue("");
        await fromExport.click();
        await expect(choose).toBeVisible();
    });
});

test("a dialog stays open while it saves, and opens clean after a success", async ({ page }) => {
    await page.goto("/users");
    const opener = page.getByRole("button", { name: "Invite user" });
    const dialog = page.getByRole("dialog", { name: "Invite user" });
    await opener.click();
    await dialog.getByLabel("Name").fill("Dora Lima");
    await dialog.getByLabel("Email").fill(`dora-${unique()}@example.com`);

    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/users", async (route) => {
        if (route.request().method() === "POST") await held;
        await route.continue();
    });
    await dialog.getByRole("button", { name: "Send invite" }).click();
    await expect(dialog.getByRole("button", { name: "Sending..." })).toBeFocused();
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 5);
    await expect(dialog).toBeVisible();
    await expect(question(page)).toBeHidden();

    release();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/^Invitation sent to dora-/)).toBeVisible();
    await opener.click();
    await expect(dialog.getByLabel("Name")).toHaveValue("");
    await expect(dialog.getByLabel("Email")).toHaveValue("");
});

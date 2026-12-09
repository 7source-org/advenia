import { execFile } from "node:child_process";
import { promisify } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createReadKey } from "../setup/api-keys";
import { createChurchRunBy } from "../setup/churches";
import { stopRemindersToken } from "../setup/reminders";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };
const execFileAsync = promisify(execFile);

async function tokenOf(personId: string) {
    const { stdout } = await execFileAsync(process.execPath, [
        "--env-file-if-exists=.env",
        "--import",
        "tsx",
        "tests/e2e/setup/whatsapp-opt-out-token.ts",
        personId,
    ]);
    return stdout.trim();
}

test("a Person sets channel preferences through Settings and the session API", async ({ browser, baseURL }) => {
    const { context } = await newUserContext(browser, baseURL!);
    try {
        const preferences = "/api/v1/me/preferences";
        expect(await (await context.request.get(preferences)).json()).toMatchObject({ receiveEmail: true, receiveWhatsApp: false });
        expect((await context.request.patch("/api/v1/me", { data: { phone: "+254700999118" } })).status()).toBe(200);
        const page = await context.newPage();
        await page.goto("/settings");
        await page.getByRole("tab", { name: "Notification channels" }).click();
        const panel = page.getByRole("tabpanel", { name: "Notification channels" });
        await expect(panel.getByRole("checkbox", { name: "E-mail notifications" })).toBeChecked();
        const whatsapp = panel.getByRole("checkbox", { name: "WhatsApp notifications" });
        await expect(whatsapp).toBeChecked();
        await whatsapp.uncheck();
        await panel.getByRole("button", { name: "Save changes" }).click();
        await expect(page.getByText("Notification channels saved.")).toBeVisible();
        expect(await (await context.request.get(preferences)).json()).toMatchObject({ receiveEmail: true, receiveWhatsApp: false });
        const updated = await context.request.patch(preferences, { data: { receiveEmail: false, receiveWhatsApp: true } });
        expect(updated.status()).toBe(200);
        expect(await updated.json()).toMatchObject({ receiveEmail: false, receiveWhatsApp: true });
        const key = await createReadKey(page, "Channel preferences");
        const legacy = await context.request.get(preferences, { headers: { "x-api-key": key } });
        expect(legacy.status()).toBe(200);
        const publicPreferences = await legacy.json();
        expect(publicPreferences).toHaveProperty("receiveReminders");
        expect(publicPreferences).not.toHaveProperty("receiveEmail");
        expect(publicPreferences).not.toHaveProperty("receiveWhatsApp");
    } finally {
        await context.close();
    }
});

test("a phone-only Person opts out only after confirming, without signing in", async ({ request, browser, baseURL }) => {
    const administrator = await newUserContext(browser, baseURL!);
    const recipient = await browser.newContext({ baseURL, ...signedOut });
    try {
        const church = await createChurchRunBy(request, administrator);
        const path = "/api/v1/churches/" + church.id + "/persons";
        const phone = "+254700821291";
        const firstResponse = await administrator.context.request.post(path, { data: { name: "Pat Okello", phone } });
        const secondResponse = await administrator.context.request.post(path, {
            data: { name: "Sam Okello", phone, confirmDuplicate: true },
        });
        expect(firstResponse.status()).toBe(201);
        expect(secondResponse.status()).toBe(201);
        const [first, second] = await Promise.all([firstResponse.json(), secondResponse.json()]);
        const [token, other, wrongScope] = await Promise.all([tokenOf(first.id), tokenOf(second.id), stopRemindersToken(first.id)]);

        const page = await recipient.newPage();
        const optOutPage = "/whatsapp-opt-out/" + token;
        await page.goto(optOutPage);
        await expect(page).toHaveURL(optOutPage);
        await expect(page.getByRole("heading", { name: "Stop WhatsApp notifications" })).toBeVisible();
        await expect(page.getByText(/Pat Okello/)).toBeVisible();
        const api = "/api/v1/whatsapp-opt-out/";
        const state = () => recipient.request.get(api + token);
        expect(await (await state()).json()).toMatchObject({ receiveWhatsApp: true });
        expect((await recipient.request.post(api + wrongScope + "/confirm")).status()).toBe(404);
        expect((await recipient.request.post(api + token.replace(first.id, second.id) + "/confirm")).status()).toBe(404);

        for (const colorScheme of ["light", "dark"] as const) {
            await page.emulateMedia({ colorScheme });
            await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
            const findings = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
            expect(
                findings.violations.map(({ id }) => id),
                colorScheme,
            ).toEqual([]);
        }
        await page.getByRole("button", { name: "Turn off WhatsApp" }).click();
        await expect(page.getByRole("status")).toHaveText("WhatsApp notifications are off.");
        expect(await (await state()).json()).toMatchObject({ receiveWhatsApp: false });
        expect(await (await recipient.request.post(api + token + "/confirm")).json()).toMatchObject({ receiveWhatsApp: false });
        expect(await (await recipient.request.get(api + other)).json()).toMatchObject({ receiveWhatsApp: true });
        const confirmed = await recipient.request.post(api + other + "/confirm");
        expect(confirmed.status()).toBe(200);
        expect(await confirmed.json()).toMatchObject({ receiveWhatsApp: false, optedOut: true });
    } finally {
        await recipient.close();
        await administrator.context.close();
    }
});

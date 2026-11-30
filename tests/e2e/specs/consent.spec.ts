import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { churchRunByNewLogin, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";

async function readyChurch(...args: Parameters<typeof churchRunByNewLogin>) {
    const result = await churchRunByNewLogin(...args);
    const api = result.administrator.context.request;
    expect(
        (
            await api.patch(`/api/v1/churches/${result.church.id}`, {
                data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } },
            })
        ).ok(),
    ).toBe(true);
    expect((await api.post(`/api/v1/churches/${result.church.id}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
    return result;
}

test("Consent request from Mailpit: read the notice, consent, and see proof in the Person dialog", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const email = `consent-${unique()}@example.com`;
    const created = await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
        data: { name: "Consent Reader", email },
    });
    expect(created.status()).toBe(201);
    const person = await created.json();
    expect(person.consent.state).toBe("pending");
    const message = await waitForEmail(email, { subject: /your consent/ });
    expect(message.link).toContain("/consent/");
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const page = await visitor.newPage();
    await page.goto(message.link!);
    await expect(page.getByRole("heading", { name: "Your consent", exact: true })).toBeVisible();
    await expect(page.getByText("Privacy desk", { exact: true })).toBeVisible();
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()).violations).toEqual([]);
    await page.getByRole("button", { name: "Consent", exact: true }).click();
    await expect(page.getByText("Your consent was recorded.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Manage consent" })).toHaveAttribute("href", /\/consent-management\//);
    const confirmation = await waitForEmail(email, { subject: /consent recorded/ });
    expect(confirmation.link).toContain("/consent-management/");
    await page.goto(message.link!);
    await expect(page.getByText(/This link is no longer valid/)).toBeVisible();
    const adminPage = await administrator.context.newPage();
    await adminPage.goto(`/${church.slug}/people?person=${person.id}&tab=privacy`);
    const dialog = adminPage.getByRole("dialog");
    await expect(dialog.getByText("Given", { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText(/version 1/)).toBeVisible();
    await visitor.close();
    await administrator.context.close();
});

test("Consent API: replaced links, refuse, reactivate, bad input and authentication", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await readyChurch(request, browser, baseURL!);
    const api = administrator.context.request;
    const email = `refuses-${unique()}@example.com`;
    const p = await (await api.post(`/api/v1/churches/${church.id}/persons`, { data: { name: "Refuses Reader", email } })).json();
    const message = await waitForEmail(email, { subject: /your consent/ });
    const token = new URL(message.link!).pathname.split("/").at(-1)!;
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    expect((await visitor.request.post(`/api/v1/churches/${church.id}/persons/${p.id}/consent-request`)).status()).toBe(401);
    const url = `/api/v1/consent/${token}`;
    const read = await visitor.request.get(`${url}?language=en`);
    expect(read.status()).toBe(200);
    expect(read.headers()["cache-control"]).toBe("no-store");
    expect((await visitor.request.post(`${url}/give`, { data: {} })).status()).toBe(400);
    expect((await visitor.request.post(`${url}/refuse`, { data: { language: "en", version: 1 } })).status()).toBe(204);
    expect((await api.get(`/api/v1/churches/${church.id}/persons/${p.id}`)).status()).toBe(200);
    const inactive = await (await api.get(`/api/v1/churches/${church.id}/persons/${p.id}`)).json();
    expect(inactive).toMatchObject({ active: false, deactivationCause: "consentRefused", consent: { state: "refused" } });
    expect((await api.post(`/api/v1/churches/${church.id}/persons/${p.id}/consent-request`)).status()).toBe(409);
    expect((await api.patch(`/api/v1/churches/${church.id}/persons/${p.id}`, { data: { active: true } })).status()).toBe(200);
    expect((await api.post(`/api/v1/churches/${church.id}/persons/${p.id}/consent-request`)).status()).toBe(200);
    expect((await visitor.request.get(url)).status()).toBe(404);
    expect((await visitor.request.get("/api/v1/consent/unknown")).status()).toBe(404);
    const page = await administrator.context.newPage();
    await page.goto(`/${church.slug}/people?person=${p.id}&tab=privacy`);
    await page.getByRole("button", { name: "Resend", exact: true }).click();
    await expect(page.getByText("Consent request sent", { exact: true })).toBeVisible();
    await page.goto(`/${church.slug}/settings`);
    const require = page.getByRole("checkbox", { name: "Require consent", exact: true });
    await expect(require).toBeChecked();
    await require.click();
    await expect(page.getByText("Consent setting saved", { exact: true })).toBeVisible();
    expect((await (await api.get(`/api/v1/churches/${church.id}`)).json()).requireConsent).toBe(false);
    await visitor.close();
    await administrator.context.close();
});

import { type APIRequestContext, type Page, expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { publishAssignments } from "../setup/notifications";
import { stopRemindersToken, whatsAppActionTokens } from "../setup/reminders";

// Answering from a message's link: in the Person's language, what is true now, with a result that is read
const signedOut = { storageState: { cookies: [], origins: [] } };
const colorSchemes = ["light", "dark"] as const;

type Church = { id: string; name: string; slug: string };

/** A Person without a login on a published Schedule, and the Response link of their e-mail. */
async function scheduled(api: APIRequestContext, church: Church, language: string) {
    const base = `/api/v1/churches/${church.id}`;
    const email = `link-${unique()}@example.com`;
    const person = await (await api.post(`${base}/persons`, { data: { name: "Lucía Pérez", email, language } })).json();
    const { services } = await publishAssignments(api, church, person.id, ["2028-11-04"]);
    const { Text } = await waitForEmail(email, { subject: new RegExp(`^${church.name}`) });
    return { base, person, services, link: Text.match(/https?:\/\/\S+\/respond\/[\w.-]+/)![0] };
}

async function chooseLanguage(page: Page, button: string, language: string) {
    await page.getByRole("button", { name: button }).click();
    await page.getByRole("menuitemradio", { name: language }).click();
}

const fitsTheWindow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("a page in Portuguese opened by a browser in English is whole in Portuguese: title, dialog, error and announcements", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const { link } = await scheduled(administrator.context.request, church, "pt-BR");
    const visitor = await browser.newContext({ baseURL, locale: "en-US", ...signedOut });
    const page = await visitor.newPage();
    await page.goto(link);

    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    await expect(page).toHaveTitle(/^Sua escalação/);
    await expect(page.locator("[lang='en']")).toHaveCount(0);
    await page.getByRole("button", { name: "Recusar" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Recusar esta escalação?" });
    await expect(dialog.getByRole("button", { name: "Cancelar" })).toBeVisible();
    await visitor.setOffline(true);
    await dialog.getByRole("button", { name: "Recusar" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Sem conexão. Tente novamente.");
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: "Confirmar" }).click();
    await expect(page.getByRole("region", { name: /^Avisos/ }).getByText("Sem conexão. Tente novamente.")).toBeVisible();
    await Promise.all([visitor.close(), administrator.context.close()]);
});

test("choosing a language on a link page changes that page alone, never the account signed in there", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    expect((await api.patch("/api/v1/me/preferences", { data: { locale: "en" } })).ok()).toBe(true);
    const { link, person } = await scheduled(api, church, "pt-BR");
    const page = await administrator.context.newPage();
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1, name: "Sua escalação" })).toBeVisible();

    await chooseLanguage(page, "Alterar idioma", "Español (Latinoamérica)");
    await expect(page.getByRole("heading", { level: 1, name: "Tu asignación" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "es-419");
    await expect(page.getByText("Sábado, 4 de noviembre")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Tu asignación" })).toBeVisible();

    // Another link of the same Person is still in theirs, and the account in its own
    await page.goto(`/stop-reminders/${await stopRemindersToken(person.id)}`);
    await expect(page.getByRole("heading", { level: 1, name: "Parar lembretes" })).toBeVisible();
    expect(await (await api.get("/api/v1/me/preferences")).json()).toMatchObject({ locale: "en" });
    await page.goto("/settings");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await administrator.context.close();
});

test("a Schedule changed while its page was open: shows what changed, sends nothing again, then takes the answer", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const { base, services, link } = await scheduled(api, church, "en");
    const visitor = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, ...signedOut });
    const page = await visitor.newPage();
    const move = async (startTime: string, endTime: string) =>
        expect((await api.patch(`${base}/services/${services[0].id}`, { data: { startTime, endTime } })).ok()).toBe(true);
    let answers = 0;
    page.on("request", (sent) => void (sent.method() === "POST" && answers++));
    await page.goto(link);

    await move("18:00", "19:30");
    await page.getByRole("button", { name: "Confirm" }).click();
    const changed = page.locator(":focus", { hasText: "This Schedule changed while the page was open, so nothing was sent." });
    await expect(changed).toContainText(
        /When: Saturday, November 4 · 6:00\s–\s7:30\sPM \(it was Saturday, November 4 · 9:00\s–\s10:30\sAM\)/,
    );
    await expect(page.getByText("Not answered yet")).toBeVisible();
    expect(answers).toBe(1);
    expect(await fitsTheWindow(page)).toBe(true);
    await expectAccessible(page, { label: "changed while open", colorSchemes });

    // Again, from the dialog, which gives way to the new content
    await move("19:00", "20:30");
    await page.getByRole("button", { name: "Decline" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Decline" }).click();
    await expect(changed).toContainText(/When: .*7:00\s–\s8:30\sPM \(it was .*6:00\s–\s7:30\sPM\)/);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(answers).toBe(2);

    await page.getByRole("button", { name: "Decline" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Decline" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "You declined this Assignment" })).toBeFocused();
    await expect(page.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    await expectAccessible(page, { label: "declined", colorSchemes });
    await Promise.all([visitor.close(), administrator.context.close()]);
});

test("a Privacy notice published while its page was open is shown before Consent, or an acceptance, counts", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const contact = { name: "Privacy desk", email: "privacy@example.com" };
    expect((await api.patch(base, { data: { dataProtectionContact: contact } })).ok()).toBe(true);
    const publish = async (summary?: string) =>
        expect((await api.post(`${base}/privacy-notice/publish`, { data: { summary } })).status()).toBe(201);
    await publish();
    const register = async (email: string, invite: boolean) =>
        (await api.post(`${base}/persons`, { data: { name: "Reading", email, invite } })).json();

    const asked = `asked-${unique()}@example.com`;
    const person = await register(asked, false);
    const visitor = await browser.newContext({ baseURL, ...signedOut });
    const page = await visitor.newPage();
    await page.goto((await waitForEmail(asked, { subject: /your consent/ })).link!);
    await publish("A new contact");
    await page.getByRole("button", { name: "Consent", exact: true }).click();
    await expect(page.locator(":focus")).toContainText(
        "The privacy notice changed while the page was open, so nothing was sent. Version 2",
    );
    await expect(page.locator(":focus")).toContainText("What changed in version 2");
    await expect(page.locator(":focus").getByText("A new contact", { exact: true })).toBeVisible();
    await expect(page.getByText(/^Version 2/)).toBeVisible();
    expect((await (await api.get(`${base}/persons/${person.id}`)).json()).consent.state).toBe("pending");
    await expectAccessible(page, { label: "notice changed", colorSchemes });
    await page.getByRole("button", { name: "Consent", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Your consent was recorded" })).toBeFocused();
    expect((await (await api.get(`${base}/persons/${person.id}`)).json()).consent).toMatchObject({ state: "given", version: 2 });

    // An Invitation, on a phone, to an e-mail longer than its line: the password typed stays
    const invited = `a-very-long-address-that-no-phone-shows-in-one-line-${unique()}@example.com`;
    await register(invited, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto((await waitForEmail(invited, { subject: /invited you to/ })).link!);
    const address = (await page.getByText(invited, { exact: true }).boundingBox())!;
    const card = (await page.locator("[data-slot='card']").boundingBox())!;
    expect(address.x + address.width).toBeLessThanOrEqual(card.x + card.width);
    expect(await fitsTheWindow(page)).toBe(true);
    await page.getByLabel("Choose a password").fill("a-long-password");
    await page.getByLabel("Confirm password").fill("a-long-password");
    await publish("Another contact");
    await page.getByRole("button", { name: "Accept and sign in" }).click();
    await expect(page.locator(":focus")).toContainText("privacy notice changed while the page was open, so nothing was sent. Version 3");
    await expect(page.locator(":focus").getByText("Another contact", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Choose a password")).toHaveValue("a-long-password");
    await page.getByRole("button", { name: "Accept and sign in" }).click();
    await expect(page).toHaveURL(new RegExp(`/${church.slug}$`));
    await Promise.all([visitor.close(), administrator.context.close()]);
});

test("a WhatsApp message's page keeps the lines of a Ministry's note, and a long e-mail fits a phone", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const data = { name: "Ana Souza", email: `note-${unique()}@example.com` };
    const person = await (await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, { data })).json();
    const [token] = await whatsAppActionTokens(church.id, person.id, [
        {
            kind: "assignments",
            locale: "en",
            content: {
                church: { name: church.name, slug: church.slug },
                assignments: [],
                notes: [{ ministry: "Music", note: "Arrive early.\nBring the blue folder." }],
            },
        },
    ]);
    const visitor = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, ...signedOut });
    const page = await visitor.newPage();
    await page.goto(`/whatsapp-action/${token}`);
    const note = page.getByText("Bring the blue folder.");
    // As shown, not as written: the inner text has the breaks a reader sees
    await expect(note).toHaveText(/^Music: Arrive early\.\nBring the blue folder\.$/, { useInnerText: true });

    const address = `a-very-long-address-that-no-phone-shows-in-one-line-${unique()}@example.com`;
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(address);
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Check your e-mail" })).toBeFocused();
    const sent = (await page.getByText(`If an account exists for ${address}`).boundingBox())!;
    const card = (await page.locator("[data-slot='card']").boundingBox())!;
    expect(sent.x + sent.width).toBeLessThanOrEqual(card.x + card.width);
    await Promise.all([visitor.close(), administrator.context.close()]);
});

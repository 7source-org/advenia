import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import en from "../../../messages/en.json";
import { createChurchRunBy } from "../setup/churches";
import { publishAssignments } from "../setup/notifications";
import { stopRemindersToken } from "../setup/reminders";
import { newInstanceAdministrator } from "../setup/users";

// The browser receives the messages of the page's area only (src/i18n/areas.ts), and no screen misses one
const signedOut = { storageState: { cookies: [], origins: [] } };

const everywhere = ["Common", "Errors"];
const outsideTheShell = [...everywhere, "Language", "Theme", "UnsavedChanges"];
const shell = [
    ...outsideTheShell,
    ...["AssistantChat", "AssistantConfirmations", "AssistantTasks", "AuthErrors", "ChurchExport", "ChurchSwitcher"],
    ...["Nav", "Notifications", "Reports", "Swaps", "UserMenu", "Validation"],
];

/** The namespaces in the HTML of a page: Next.js writes there, in pieces, what the browser's components receive. */
async function namespacesSent(request: APIRequestContext, path: string) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    const pieces = (await response.text()).matchAll(/self\.__next_f\.push\((\[1,".*?"\])\)<\/script>/gs);
    const sent = [...pieces].map(([, piece]) => (JSON.parse(piece!) as [number, string])[1]).join("");
    return Object.entries(en)
        .filter(([namespace, texts]) => sent.includes(`"${namespace}":{"${Object.keys(texts)[0]}":`))
        .map(([namespace]) => namespace)
        .sort();
}

/** What next-intl logs, in the browser, for each text it does not find. */
function missingMessages(page: Page) {
    const missing: string[] = [];
    page.on("console", (message) => {
        if (message.text().includes("MISSING_MESSAGE")) missing.push(`${new URL(page.url()).pathname}: ${message.text()}`);
    });
    return missing;
}

async function visit(page: Page, locale: string, paths: string[]) {
    for (const path of paths) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 }).first(), path).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
    }
}

type Setup = { request: APIRequestContext; browser: Browser; baseURL: string };

/** An Instance administrator who also runs a Church, and reads in this language. */
async function readerOf(locale: string, { request, browser, baseURL }: Setup) {
    const administrator = await newInstanceAdministrator(request, browser, baseURL);
    const api = administrator.context.request;
    const church = await createChurchRunBy(request, administrator);
    expect((await api.patch("/api/v1/me/preferences", { data: { locale } })).ok()).toBe(true);
    return { administrator, church, api };
}

test.describe("signed out", () => {
    test.use(signedOut);

    test("sign-in receives its own messages and not the shell's", async ({ request }) => {
        expect(await namespacesSent(request, "/sign-in")).toEqual([...outsideTheShell, "AuthErrors", "SignIn", "Validation"].sort());
    });

    for (const locale of ["en", "pt-BR", "es-419"]) {
        test(`every page outside the shell has its texts in ${locale}`, async ({ page, context, baseURL }) => {
            await context.addCookies([{ name: "locale", value: locale, url: baseURL! }]);
            const missing = missingMessages(page);
            for (const path of [
                ...["/sign-in", "/sign-up", "/forgot-password", "/reset-password?token=a-token", "/reset-password", "/two-factor"],
                ...["/invitation/invalid", "/consent/invalid", "/consent-management/invalid", "/consent-management/invalid/data"],
                ...["/respond/invalid", "/stop-reminders/invalid", "/whatsapp-opt-out/invalid", "/whatsapp-action/invalid"],
            ]) {
                await page.goto(path);
                await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
                await expect(page.locator("html")).toHaveAttribute("lang", locale);
            }
            expect(missing).toEqual([]);
        });
    }
});

for (const locale of ["en", "pt-BR", "es-419"] as const) {
    test(`every page of the Instance and of the account has its texts in ${locale}`, async ({ request, browser, baseURL }) => {
        const { administrator, church, api } = await readerOf(locale, { request, browser, baseURL: baseURL! });
        const page = await administrator.context.newPage();
        const missing = missingMessages(page);
        await visit(page, locale, [
            ...["/churches", "/churches/whatsapp-settings", "/churches/ai", "/churches/ai/usage", "/users", "/api-keys", "/history"],
            ...["/audit-log", "/settings", "/settings/churches", "/settings/export", "/settings/assistant"],
            `/settings/churches/${church.id}`,
        ]);
        expect(missing).toEqual([]);

        expect(await namespacesSent(api, "/users")).toEqual([...shell, "DataTable", "Users"].sort());
        await administrator.context.close();
    });

    test(`every page of a Church has its texts in ${locale}, and receives only its area's`, async ({ request, browser, baseURL }) => {
        const { administrator, church, api } = await readerOf(locale, { request, browser, baseURL: baseURL! });
        const { personId } = (await (await api.get("/api/v1/me")).json()) as { personId: string };
        const { ministry, services } = await publishAssignments(api, church, personId, ["2028-11-04"]);
        const created = await api.post(`/api/v1/churches/${church.id}/webhooks`, {
            data: { url: "https://example.com/messages", events: ["church.updated"] },
        });
        const webhook = await created.json();

        const home = `/${church.slug}`;
        const page = await administrator.context.newPage();
        const missing = missingMessages(page);
        const pages = [
            ...["", "/assistant", "/assistant/usage", "/audit-log", "/chat", "/delivery-log", "/knowledge", "/ministries"],
            ...[`/ministries/${ministry.id}`, "/people", `/people/${personId}/export`, "/privacy-notice", "/privacy"],
            ...["/reports/schedules", "/reports/participation", "/reports/frequency", "/reports/swaps"],
            ...["/schedules", `/schedules/${services[0].id}`, `/schedules/${services[0].id}/${ministry.id}`],
            ...["/services", "/settings", "/swaps", "/webhooks", `/webhooks/${webhook.id}`],
        ];
        await visit(
            page,
            locale,
            pages.map((path) => home + path),
        );
        for (const tab of ["data", "privacy", "access", "unavailability"]) {
            await page.goto(`${home}/people?person=${personId}&tab=${tab}`);
            await expect(page.getByRole("dialog").getByRole("tabpanel")).toBeVisible();
        }
        expect(missing).toEqual([]);

        expect(await namespacesSent(api, `${home}/ministries`)).toEqual([...shell, "ChurchBanner", "DataTable", "Ministries"].sort());
        await administrator.context.close();
    });
}

test("moving inside the app keeps the shell's messages and brings the page's", async ({ page }) => {
    const missing = missingMessages(page);
    await page.goto("/users");
    for (const [link, title] of [
        [en.Nav.apiKeys, en.ApiKeys.title],
        [en.Nav.users, en.Users.title],
    ] as const) {
        await page.getByRole("link", { name: link, exact: true }).click();
        await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
        await expect(page.getByRole("link", { name: link, exact: true })).toBeVisible();
    }
    // Drawn by the browser alone, from the shell's messages
    await page.getByRole("button", { name: /^Notifications/ }).click();
    await expect(page.getByRole("menu").getByText("Notifications", { exact: true })).toBeVisible();
    expect(missing).toEqual([]);
});

test("a link page in another language than the reader's receives, besides the frame's, only its own messages", async ({
    request,
    browser,
    baseURL,
}) => {
    const administrator = await newInstanceAdministrator(request, browser, baseURL!);
    const church = await createChurchRunBy(request, administrator);
    const person = await (
        await administrator.context.request.post(`/api/v1/churches/${church.id}/persons`, {
            data: { name: "Lucía Pérez", email: `lucia-${church.slug}@example.com`, language: "es-419" },
        })
    ).json();
    const path = `/stop-reminders/${await stopRemindersToken(person.id)}`;

    const visitor = await browser.newContext({ baseURL, locale: "pt-BR", ...signedOut });
    const page = await visitor.newPage();
    const missing = missingMessages(page);
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    await expect(page.locator("[lang='es-419']").getByRole("button")).toBeVisible();
    expect(missing).toEqual([]);
    expect(await namespacesSent(visitor.request, path)).toEqual([...outsideTheShell, "StopReminders"].sort());
    await Promise.all([visitor.close(), administrator.context.close()]);
});

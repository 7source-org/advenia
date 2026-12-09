import { createHmac, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { createChurchRunBy } from "../setup/churches";
import { newUserContext } from "../setup/users";

const settingsPath = "/api/v1/instance/whatsapp-providers/meta";
const templatesPath = `${settingsPath}/templates`;

// The Instance has one Meta sender and the test server one Graph API address (tests/e2e/server.env): run serially.
test.describe.configure({ mode: "serial" });

type Remote = { id: string; name: string; language: string; status: string; category: string; components: unknown[] };

/** A fake Graph API on the port tests/e2e/server.env points the server at. */
async function fakeGraph(accessToken: string, phoneNumberId: string, businessAccountId: string) {
    const templates: Remote[] = [];
    const server: Server = createServer((request, response) => {
        response.setHeader("content-type", "application/json");
        if (request.headers.authorization !== `Bearer ${accessToken}`) {
            response.writeHead(401).end(JSON.stringify({ error: { message: "Invalid OAuth access token" } }));
            return;
        }
        const url = new URL(request.url!, "http://graph.test");
        if (request.method === "GET" && url.pathname === `/v23.0/${phoneNumberId}`) {
            response.end(JSON.stringify({ id: phoneNumberId, display_phone_number: "+1 555 0100" }));
            return;
        }
        if (url.pathname === `/v23.0/${businessAccountId}/message_templates`) {
            if (request.method === "GET") {
                response.end(JSON.stringify({ data: templates.filter(({ name }) => name === url.searchParams.get("name")) }));
                return;
            }
            let body = "";
            request.setEncoding("utf8").on("data", (chunk) => (body += chunk));
            request.on("end", () => {
                const data = JSON.parse(body);
                const id = String(Date.now() + templates.length);
                templates.push({
                    id,
                    name: data.name,
                    language: data.language,
                    status: "PENDING",
                    category: "UTILITY",
                    components: data.components,
                });
                response.end(JSON.stringify({ id, status: "PENDING", category: "UTILITY" }));
            });
            return;
        }
        response.writeHead(404).end("{}");
    });
    await new Promise<void>((resolve) => server.listen(4590, "127.0.0.1", resolve));
    return { templates, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

function signed(payload: unknown, secret: string) {
    const data = JSON.stringify(payload);
    return {
        data,
        headers: {
            "content-type": "application/json",
            "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(data).digest("hex")}`,
        },
    };
}

async function expectAccessible(page: Page) {
    for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
        const findings = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(
            findings.violations.map(({ id }) => id),
            colorScheme,
        ).toEqual([]);
    }
}

test("Instance administrators configure the Meta sender and track template approval; Churches can select Meta", async ({
    browser,
    baseURL,
    page,
    request,
    playwright,
}) => {
    const credentials = {
        businessAccountId: String(Date.now()),
        phoneNumberId: "2000002",
        accessToken: `token-${randomUUID()}`,
        appSecret: `secret-${randomUUID()}`,
        verifyToken: `verify-${randomUUID()}`,
    };
    const graph = await fakeGraph(credentials.accessToken, credentials.phoneNumberId, credentials.businessAccountId);
    const outsider = await newUserContext(browser, baseURL!);
    const administrator = await newUserContext(browser, baseURL!);
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        expect((await signedOut.get(settingsPath)).status()).toBe(401);
        expect((await signedOut.get(templatesPath)).status()).toBe(401);
        expect((await outsider.context.request.get(settingsPath)).status()).toBe(403);
        expect((await outsider.context.request.post(`${templatesPath}/reminder/en/submission`)).status()).toBe(403);
        expect((await request.post(`${templatesPath}/reminder/fr/submission`)).status()).toBe(404);
        expect((await request.patch(settingsPath, { data: { phoneNumberId: "not-a-number" } })).status()).toBe(400);
        const before = await request.get(settingsPath);
        expect(before.status()).toBe(200);

        await test.step("save the sender through the UI; secrets stay write-only", async () => {
            await page.goto("/churches/whatsapp-settings");
            await page.getByRole("tab", { name: "Meta Cloud API" }).click();
            const panel = page.getByRole("tabpanel", { name: "Meta Cloud API" });
            await panel.getByLabel("WhatsApp Business Account ID").fill(credentials.businessAccountId);
            await panel.getByLabel("Phone number ID").fill(credentials.phoneNumberId);
            await panel.getByLabel("Access token").fill(credentials.accessToken);
            await panel.getByLabel("App secret").fill(credentials.appSecret);
            await panel.getByLabel("Webhook verify token").fill(credentials.verifyToken);
            await panel.getByRole("checkbox", { name: /Make Meta Cloud API available/ }).setChecked(true);
            await panel.getByRole("button", { name: "Save changes" }).click();
            await expect(page.getByText("WhatsApp settings saved.")).toBeVisible();
            await expect(panel.getByText("Sender number: +1 555 0100")).toBeVisible();
            await expect(panel.getByLabel("Access token")).toHaveValue("");

            const saved = await request.get(settingsPath);
            expect(await saved.json()).toMatchObject({ enabled: true, hasAccessToken: true, hasAppSecret: true, hasVerifyToken: true });
            for (const secret of [credentials.accessToken, credentials.appSecret, credentials.verifyToken]) {
                expect(await saved.text()).not.toContain(secret);
                expect(await (await request.get(templatesPath)).text()).not.toContain(secret);
                expect(await (await request.get("/api/v1/instance")).text()).not.toContain(secret);
            }
            expect(
                (await request.patch(settingsPath, { headers: { "If-Match": before.headers().etag }, data: { enabled: false } })).status(),
            ).toBe(412);
        });

        await test.step("submit a variant in the UI and see Meta's events", async () => {
            const panel = page.getByRole("tabpanel", { name: "Meta Cloud API" });
            const row = panel.getByRole("row").filter({ hasText: "Assignment updates" }).filter({ hasText: "Português (Brasil)" });
            await expect(row).toContainText("Not submitted");
            await row.getByRole("button", { name: "Submit Assignment updates in Português (Brasil)" }).click();
            await expect(page.getByText("Template submitted for review.")).toBeVisible();
            await expect(row).toContainText("In review");
            const remote = graph.templates.find(({ language }) => language === "pt_BR")!;
            expect(remote.name).toMatch(/^advenia_assignments_[0-9a-f]{10}$/);
            expect(JSON.stringify(remote.components)).toContain(`${new URL(baseURL!).origin}/whatsapp-action/{{1}}`);

            // The API submits another variant and reports it
            const consent = await request.post(`${templatesPath}/consent_request/es-419/submission`);
            expect(consent.status()).toBe(200);
            expect(await consent.json()).toMatchObject({
                name: "consent_request",
                locale: "es-419",
                metaLanguage: "es",
                status: "pending",
            });
            expect((await request.post(`${templatesPath}/consent_request/es-419/submission`)).status()).toBe(409);

            const ref = { message_template_id: remote.id, message_template_name: remote.name, message_template_language: "pt_BR" };
            const event = (field: string, value: object, time: number) => ({
                object: "whatsapp_business_account",
                entry: [{ id: credentials.businessAccountId, time, changes: [{ field, value: { ...ref, ...value } }] }],
            });
            const approved = signed(event("message_template_status_update", { event: "APPROVED" }, 1_800_000_000), credentials.appSecret);
            expect(
                (await signedOut.post("/api/v1/webhooks/meta", { ...approved, headers: { "content-type": "application/json" } })).status(),
            ).toBe(401);
            const forged = signed(JSON.parse(approved.data), "not-the-secret");
            expect((await signedOut.post("/api/v1/webhooks/meta", forged)).status()).toBe(401);
            expect((await signedOut.post("/api/v1/webhooks/meta", approved)).status()).toBe(200);
            expect((await signedOut.post("/api/v1/webhooks/meta", approved)).status()).toBe(200);
            const catalogue = await (await request.get(templatesPath)).json();
            expect(
                catalogue.variants.find(
                    ({ name, locale }: { name: string; locale: string }) => name === "assignments" && locale === "pt-BR",
                ),
            ).toMatchObject({
                status: "approved",
                sendable: true,
            });

            const marketing = signed(
                event("template_category_update", { previous_category: "UTILITY", new_category: "MARKETING" }, 1_800_000_100),
                credentials.appSecret,
            );
            expect((await signedOut.post("/api/v1/webhooks/meta", marketing)).status()).toBe(200);
            await page.reload();
            await page.getByRole("tab", { name: "Meta Cloud API" }).click();
            await expect(row).toContainText("Meta classified it as Marketing");
            await expect(row.getByRole("button", { name: "Submit again Assignment updates in Português (Brasil)" })).toBeVisible();
            await expectAccessible(page);

            const handshake = await signedOut.get("/api/v1/webhooks/meta", {
                params: { "hub.mode": "subscribe", "hub.verify_token": credentials.verifyToken, "hub.challenge": "challenge-42" },
            });
            expect(handshake.status()).toBe(200);
            expect(await handshake.text()).toBe("challenge-42");
            const refused = await signedOut.get("/api/v1/webhooks/meta", {
                params: { "hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "challenge-42" },
            });
            expect(refused.status()).toBe(403);
        });

        await test.step("a Church administrator selects Meta; disabling it keeps the selection", async () => {
            const church = await createChurchRunBy(request, administrator);
            const churchSettings = `/api/v1/churches/${church.id}/whatsapp-settings`;
            expect((await outsider.context.request.patch(churchSettings, { data: { provider: "meta" } })).status()).toBe(404);
            const adminPage = await administrator.context.newPage();
            await adminPage.goto(`/${church.slug}/settings`);
            await adminPage.getByRole("tab", { name: "WhatsApp" }).click();
            const panel = adminPage.getByRole("tabpanel", { name: "WhatsApp" });
            await panel.getByLabel("Provider").click();
            await adminPage.getByRole("option", { name: "Meta Cloud API" }).click();
            await panel.getByRole("button", { name: "Save changes" }).click();
            await expect(panel.getByRole("status")).toHaveText("Connected");
            expect(await (await administrator.context.request.get(churchSettings)).json()).toMatchObject({
                provider: "meta",
                status: "connected",
            });
            const summary = async () =>
                (await (await request.get("/api/v1/churches", { params: { search: church.slug } })).json()).data.find(
                    ({ id }: { id: string }) => id === church.id,
                )?.whatsApp;
            expect(await summary()).toEqual({ provider: "meta", status: "connected" });

            expect((await request.patch(settingsPath, { data: { enabled: false } })).status()).toBe(200);
            expect(await summary()).toEqual({ provider: "meta", status: "unavailable" });
            await page.goto(`/churches?search=${church.slug}`);
            await expect(page.getByRole("row").filter({ hasText: church.name })).toContainText("Meta Cloud API");
        });
    } finally {
        await request.patch(settingsPath, { data: { enabled: false } });
        await graph.close();
        await outsider.context.close();
        await administrator.context.close();
        await signedOut.dispose();
    }
});

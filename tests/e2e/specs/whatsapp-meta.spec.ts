import { createHmac, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { ADMIN } from "../setup/accounts";
import { createReadKey } from "../setup/api-keys";
import { churchRunByNewLogin, createChurchRunBy, linkToChurch, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { publishAssignments } from "../setup/notifications";
import { newUserContext } from "../setup/users";

const settingsPath = "/api/v1/instance/whatsapp-providers/meta";
const templatesPath = `${settingsPath}/templates`;

// The Instance has one Meta sender and the test server one Graph API address (tests/e2e/server.env): run serially.
test.describe.configure({ mode: "serial" });

type Remote = { id: string; name: string; language: string; status: string; category: string; components: unknown[] };
type Sent = { id: string; to: string; template: string; buttonSuffix: string | null; callbackData: string };

/** A fake Graph API on the port tests/e2e/server.env points the server at. */
async function fakeGraph(accessToken: string, phoneNumberId: string, businessAccountId: string) {
    const templates: Remote[] = [];
    const messages: Sent[] = [];
    let refuseSends = false;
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
        if (request.method === "POST" && url.pathname === `/v23.0/${phoneNumberId}/messages` && refuseSends) {
            response.writeHead(401).end(JSON.stringify({ error: { message: "Error validating access token", code: 190 } }));
            return;
        }
        if (request.method === "POST" && url.pathname === `/v23.0/${phoneNumberId}/messages`) {
            let body = "";
            request.setEncoding("utf8").on("data", (chunk) => (body += chunk));
            request.on("end", () => {
                const data = JSON.parse(body);
                const id = `wamid.${randomUUID()}`;
                const button = data.template.components.find(({ type }: { type: string }) => type === "button");
                messages.push({
                    id,
                    to: data.to,
                    template: data.template.name,
                    buttonSuffix: button?.parameters[0].text ?? null,
                    callbackData: data.biz_opaque_callback_data,
                });
                response.end(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id }] }));
            });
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
    return {
        templates,
        messages,
        /** Meta starts refusing sends as it does when the access token was revoked. */
        refuseSends: (refuse: boolean) => {
            refuseSends = refuse;
        },
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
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

test("People authorize Meta WhatsApp by Link and number; staff record it only while Require consent is off", async ({
    browser,
    baseURL,
    request,
    playwright,
}) => {
    const credentials = {
        businessAccountId: String(Date.now()),
        phoneNumberId: "2000003",
        accessToken: `token-${randomUUID()}`,
        appSecret: `secret-${randomUUID()}`,
        verifyToken: `verify-${randomUUID()}`,
    };
    const graph = await fakeGraph(credentials.accessToken, credentials.phoneNumberId, credentials.businessAccountId);
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const outsider = await newUserContext(browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        expect((await request.patch(settingsPath, { data: { ...credentials, enabled: true } })).status()).toBe(200);
        expect(
            (await api.patch(base, { data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } } })).ok(),
        ).toBe(true);
        expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
        expect((await api.patch(`${base}/whatsapp-settings`, { data: { provider: "meta" } })).status()).toBe(200);

        const phone = `+2547${String(Date.now()).slice(-8)}`;
        const created = await api.post(`${base}/persons`, { data: { name: `Phone Only ${unique()}`, phone } });
        expect(created.status()).toBe(201);
        const person = await created.json();
        const personPath = `${base}/persons/${person.id}/whatsapp-authorization`;
        let manageToken = "";

        await test.step("a phone-only first request offers the manual Consent link instead", async () => {
            const refused = await api.post(`${base}/persons/${person.id}/consent-request`);
            expect(refused.status()).toBe(409);
            expect((await refused.json()).error.code).toBe("CONSENT_MANUAL_LINK_REQUIRED");
            const copied = await api.post(`${base}/persons/${person.id}/consent-link`);
            expect(copied.status()).toBe(200);
            const token = new URL((await copied.json()).url).pathname.split("/").at(-1)!;

            // Authorization is independent of Consent: the request page offers it before the answer
            const page = await visitor.newPage();
            await page.goto(`/consent/${token}`);
            const number = page
                .getByRole("region", { name: "WhatsApp authorization" })
                .getByRole("listitem")
                .filter({ hasText: `Your number ending in ${phone.slice(-4)}` });
            await number.getByRole("button", { name: `Authorize Your number ending in ${phone.slice(-4)}` }).click();
            await expect(page.getByText("WhatsApp authorized", { exact: true })).toBeVisible();
            await expect(number).toContainText("Authorized on ");
            await page.reload();
            await expect(number).toContainText("Authorized on ");
            await expectAccessible(page);
            await page.close();
            const requested = `/api/v1/consent/${token}/whatsapp-authorization`;
            expect((await (await visitor.request.get(requested)).json()).destinations[0]).toMatchObject({
                authorized: true,
                grantedBy: "person",
            });
            expect((await visitor.request.put(requested, { data: { recipient: "person", authorized: false } })).status()).toBe(200);
            expect((await visitor.request.get("/api/v1/consent/unknown/whatsapp-authorization")).status()).toBe(404);

            const given = await visitor.request.post(`/api/v1/consent/${token}/give`, { data: { version: 1, language: "en" } });
            expect(given.status()).toBe(200);
            manageToken = (await given.json()).manageToken;
        });

        await test.step("the Person authorizes their number signed out, separately from Consent", async () => {
            const url = `/api/v1/consent-management/${manageToken}/whatsapp-authorization`;
            const read = await visitor.request.get(url);
            expect(read.status()).toBe(200);
            expect(read.headers()["cache-control"]).toBe("no-store");
            expect(await read.json()).toEqual({
                required: true,
                destinations: [
                    { recipient: "person", numberEnding: phone.slice(-4), authorized: false, authorizedAt: null, grantedBy: null },
                ],
            });
            expect((await visitor.request.put(url, { data: { recipient: "nobody", authorized: true } })).status()).toBe(400);
            expect((await visitor.request.get("/api/v1/consent-management/unknown/whatsapp-authorization")).status()).toBe(404);

            const page = await visitor.newPage();
            await page.goto(`/consent-management/${manageToken}`);
            const section = page.getByRole("region", { name: "WhatsApp authorization" });
            const number = section.getByRole("listitem").filter({ hasText: `Your number ending in ${phone.slice(-4)}` });
            await expect(number).toContainText("Not authorized");
            await number.getByRole("button", { name: `Authorize Your number ending in ${phone.slice(-4)}` }).click();
            await expect(page.getByText("WhatsApp authorized", { exact: true })).toBeVisible();
            await expect(number).toContainText("Authorized on ");
            await page.reload();
            await expect(number).toContainText("Authorized on ");
            await expectAccessible(page);
            expect((await (await visitor.request.get(url)).json()).destinations[0]).toMatchObject({
                authorized: true,
                grantedBy: "person",
            });
            expect((await (await api.get(`${base}/persons/${person.id}`)).json()).consent).toMatchObject({ state: "given" });

            const withdrawn = await visitor.request.put(url, { data: { recipient: "person", authorized: false } });
            expect(withdrawn.status()).toBe(200);
            expect((await withdrawn.json()).destinations[0]).toMatchObject({ authorized: false, authorizedAt: null });
            await page.close();
        });

        await test.step("staff read it, and record one only while Require consent is off", async () => {
            const record = { recipient: "person", authorizedAt: "2026-01-15", source: "Signed paper form" };
            expect((await signedOut.get(personPath)).status()).toBe(401);
            expect((await outsider.context.request.get(personPath)).status()).toBe(404);
            expect(await (await api.get(personPath)).json()).toMatchObject({ required: true, recordable: false });
            const strict = await api.put(personPath, { data: record });
            expect(strict.status()).toBe(409);
            expect((await strict.json()).error.code).toBe("WHATSAPP_AUTHORIZATION_CONSENT_REQUIRED");
            expect((await api.put(personPath, { data: { ...record, authorizedAt: "2999-01-01" } })).status()).toBe(400);

            expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
            const page = await administrator.context.newPage();
            await page.goto(`/${church.slug}/people?person=${person.id}&tab=privacy`);
            const form = page.getByRole("dialog").getByRole("form", { name: /Record an authorization for/ });
            await form.getByLabel("Day it was given").fill(record.authorizedAt);
            await form.getByLabel("How it was obtained").fill(record.source);
            await form.getByRole("button", { name: "Record authorization" }).click();
            await expect(page.getByText("WhatsApp authorization recorded", { exact: true })).toBeVisible();
            await page.reload();
            await expect(page.getByRole("dialog").getByText("Recorded by the Church on January 15, 2026")).toBeVisible();
            await expectAccessible(page);
            expect((await (await api.get(personPath)).json()).destinations[0]).toMatchObject({
                authorized: true,
                grantedBy: "administrator",
                authorizedAt: "2026-01-15T00:00:00.000Z",
            });
            await page.close();
        });

        await test.step("a signed-in adult manages their own Link from My Churches", async () => {
            await linkToChurch(api, church, member);
            const own = `/api/v1/me/churches/${church.id}/whatsapp-authorization`;
            expect((await signedOut.get(own)).status()).toBe(401);
            expect((await outsider.context.request.get(own)).status()).toBe(404);
            expect(await (await member.context.request.get(own)).json()).toEqual({
                required: true,
                destinations: [{ recipient: "person", numberEnding: null, authorized: false, authorizedAt: null, grantedBy: null }],
            });
            const page = await member.context.newPage();
            await page.goto(`/settings/churches/${church.id}`);
            await expect(
                page.getByRole("region", { name: "WhatsApp authorization" }).getByText("You have no WhatsApp number in this Church"),
            ).toBeVisible();
            await page.close();
        });
    } finally {
        await request.patch(settingsPath, { data: { enabled: false } });
        await graph.close();
        await visitor.close();
        await signedOut.dispose();
        await outsider.context.close();
        await member.context.close();
        await administrator.context.close();
    }
});

test("A Person receives a Meta summary whose button opens the details and explicit actions without a login", async ({
    browser,
    baseURL,
    page,
    request,
    playwright,
}) => {
    const credentials = {
        businessAccountId: String(Date.now()),
        phoneNumberId: "2000004",
        accessToken: `token-${randomUUID()}`,
        appSecret: `secret-${randomUUID()}`,
        verifyToken: `verify-${randomUUID()}`,
    };
    const graph = await fakeGraph(credentials.accessToken, credentials.phoneNumberId, credentials.businessAccountId);
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        expect((await request.patch(settingsPath, { data: { ...credentials, enabled: true } })).status()).toBe(200);
        for (const locale of ["en", "pt-BR", "es-419"]) {
            expect((await request.post(`${templatesPath}/assignments/${locale}/submission`)).status()).toBe(200);
            const remote = graph.templates.find(({ language }) => language === { en: "en", "pt-BR": "pt_BR", "es-419": "es" }[locale])!;
            const approved = signed(
                {
                    object: "whatsapp_business_account",
                    entry: [
                        {
                            id: credentials.businessAccountId,
                            time: 1_900_000_000,
                            changes: [
                                {
                                    field: "message_template_status_update",
                                    value: {
                                        event: "APPROVED",
                                        message_template_id: remote.id,
                                        message_template_name: remote.name,
                                        message_template_language: remote.language,
                                    },
                                },
                            ],
                        },
                    ],
                },
                credentials.appSecret,
            );
            expect((await signedOut.post("/api/v1/webhooks/meta", approved)).status()).toBe(200);
        }
        expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
        expect((await api.patch(`${base}/whatsapp-settings`, { data: { provider: "meta" } })).status()).toBe(200);
        const phone = `+2547${String(Date.now()).slice(-8)}`;
        const person = await (await api.post(`${base}/persons`, { data: { name: `Meta Reader ${unique()}`, phone } })).json();
        const authorization = { recipient: "person", authorizedAt: "2026-01-15", source: "Signed paper form" };
        expect((await api.put(`${base}/persons/${person.id}/whatsapp-authorization`, { data: authorization })).status()).toBe(200);
        const { ministry, services } = await publishAssignments(api, church, person.id, ["2028-11-04"]);

        await expect.poll(() => graph.messages.filter(({ to }) => to === phone.slice(1)).length, { timeout: 30_000 }).toBe(1);
        const sent = graph.messages.find(({ to }) => to === phone.slice(1))!;
        expect(sent.template).toMatch(/^advenia_assignments_[0-9a-f]{10}$/);
        const suffix = sent.buttonSuffix!;

        await test.step("the API reads the details by the button's token, and nothing else", async () => {
            const read = await signedOut.get(`/api/v1/whatsapp-actions/${suffix}`);
            expect(read.status()).toBe(200);
            expect(read.headers()["cache-control"]).toBe("no-store");
            const details = await read.json();
            expect(details).toMatchObject({
                type: "details",
                guardian: false,
                person: { name: person.name },
                church: { name: church.name },
            });
            expect(details.assignments).toEqual([expect.objectContaining({ ministry: ministry.name, responseToken: expect.any(String) })]);
            const answer = await signedOut.get(`/api/v1/response-links/${details.assignments[0].responseToken}`);
            expect(await answer.json()).toMatchObject({ assignment: { status: "pending" } });
            expect((await signedOut.get(`/api/v1/whatsapp-actions/${suffix}x`)).status()).toBe(404);
            expect((await signedOut.get("/api/v1/whatsapp-actions/unknown~token")).status()).toBe(404);
            const keyed = await playwright.request.newContext({
                baseURL,
                storageState: { cookies: [], origins: [] },
                extraHTTPHeaders: { "x-api-key": await createReadKey(page, "WhatsApp action") },
            });
            expect((await keyed.get(`/api/v1/whatsapp-actions/${suffix}`)).status()).toBe(403);
            await keyed.dispose();
        });

        await test.step("the page opens without a login; only the explicit answer changes the Assignment", async () => {
            const reader = await visitor.newPage();
            await reader.goto(`/whatsapp-action/${suffix}`);
            await expect(reader.getByRole("heading", { name: "Your Notification" })).toBeVisible();
            await expect(reader.getByText(`${church.name} sent this to ${person.name}.`)).toBeVisible();
            await expect(reader.getByRole("list", { name: "Assignments" })).toContainText(ministry.name);
            await expectAccessible(reader);
            await reader.getByRole("link", { name: `Respond for ${ministry.name}` }).click();
            await reader.getByRole("button", { name: "Confirm" }).click();
            await expect(reader.getByText(/confirmed/i).first()).toBeVisible();
            await reader.goto("/whatsapp-action/not-a-valid-token");
            await expect(reader.getByText("This WhatsApp link is not valid.", { exact: false })).toBeVisible();
            await reader.close();
            const schedule = await (await api.get(`${base}/schedules/${services[0].id}/${ministry.id}`)).json();
            expect(schedule.positions[0].assignments[0].status).toBe("confirmed");
        });

        await test.step("Meta's delivery status confirms the send in the Delivery log", async () => {
            const statusOf = async () =>
                (await (await api.get(`${base}/delivery-log`)).json()).data.find(
                    ({ channel, recipient }: { channel: string; recipient: { personId: string } }) =>
                        channel === "whatsapp" && recipient.personId === person.id,
                )?.status;
            await expect.poll(statusOf, { timeout: 15_000 }).toBe("accepted");
            const delivered = signed(
                {
                    object: "whatsapp_business_account",
                    entry: [
                        {
                            id: credentials.businessAccountId,
                            changes: [
                                {
                                    field: "messages",
                                    value: {
                                        messaging_product: "whatsapp",
                                        metadata: { display_phone_number: "15550100", phone_number_id: credentials.phoneNumberId },
                                        statuses: [{ id: sent.id, status: "delivered", biz_opaque_callback_data: sent.callbackData }],
                                    },
                                },
                            ],
                        },
                    ],
                },
                credentials.appSecret,
            );
            expect((await signedOut.post("/api/v1/webhooks/meta", delivered)).status()).toBe(200);
            expect((await signedOut.post("/api/v1/webhooks/meta", delivered)).status()).toBe(200);
            expect(await statusOf()).toBe("sent");
        });

        await test.step("the Church's export about the Person shows the authorization and each WhatsApp attempt", async () => {
            const exported = await (await api.get(`${base}/persons/${person.id}/export`)).json();
            expect(exported.whatsAppAuthorizations).toEqual([
                {
                    recipient: "person",
                    phone,
                    grantedBy: "administrator",
                    authorizedAt: "2026-01-15T00:00:00.000Z",
                    source: "Signed paper form",
                },
            ]);
            const whatsApp = exported.notifications
                .flatMap(({ deliveries }: { deliveries: { channel: string }[] }) => deliveries)
                .filter(({ channel }: { channel: string }) => channel === "whatsapp");
            expect(whatsApp).toEqual([
                expect.objectContaining({
                    status: "sent",
                    attempts: [expect.objectContaining({ provider: "meta", number: 1, status: "sent" })],
                }),
            ]);
            const reader = await administrator.context.newPage();
            await reader.goto(`/${church.slug}/people/${person.id}/export`);
            const authorizations = reader.getByRole("region", { name: "WhatsApp authorizations", exact: true });
            await expect(authorizations).toContainText(`Own number ${phone}`);
            await expect(authorizations).toContainText("Source: Signed paper form");
            const attempts = reader
                .getByRole("region", { name: "Notifications", exact: true })
                .getByRole("list", { name: "WhatsApp attempts" });
            await expect(attempts).toContainText("Meta Cloud API");
            await expect(attempts).toContainText("delivered");
            await expectAccessible(reader);
            await reader.close();
        });
    } finally {
        await request.patch(settingsPath, { data: { enabled: false } });
        await graph.close();
        await visitor.close();
        await signedOut.dispose();
        await administrator.context.close();
    }
});

test("Meta refusing the shared credentials makes WhatsApp Unavailable, tells the Instance administrators, and recovers on save", async ({
    browser,
    baseURL,
    page,
    request,
    playwright,
}) => {
    const credentials = {
        businessAccountId: String(Date.now()),
        phoneNumberId: "2000005",
        accessToken: `token-${randomUUID()}`,
        appSecret: `secret-${randomUUID()}`,
        verifyToken: `verify-${randomUUID()}`,
    };
    const graph = await fakeGraph(credentials.accessToken, credentials.phoneNumberId, credentials.businessAccountId);
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        expect((await request.patch(settingsPath, { data: { ...credentials, enabled: true } })).status()).toBe(200);
        expect((await request.post(`${templatesPath}/assignments/en/submission`)).status()).toBe(200);
        const remote = graph.templates.find(({ language }) => language === "en")!;
        const approved = signed(
            {
                object: "whatsapp_business_account",
                entry: [
                    {
                        id: credentials.businessAccountId,
                        time: 1_900_000_000,
                        changes: [
                            {
                                field: "message_template_status_update",
                                value: {
                                    event: "APPROVED",
                                    message_template_id: remote.id,
                                    message_template_name: remote.name,
                                    message_template_language: remote.language,
                                },
                            },
                        ],
                    },
                ],
            },
            credentials.appSecret,
        );
        expect((await signedOut.post("/api/v1/webhooks/meta", approved)).status()).toBe(200);
        expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
        expect((await api.patch(`${base}/whatsapp-settings`, { data: { provider: "meta" } })).status()).toBe(200);
        expect((await (await api.get(`${base}/whatsapp-settings`)).json()).status).toBe("connected");
        const phone = `+2547${String(Date.now()).slice(-8)}`;
        const person = await (await api.post(`${base}/persons`, { data: { name: `Meta Refused ${unique()}`, phone } })).json();
        const authorization = { recipient: "person", authorizedAt: "2026-01-15", source: "Signed paper form" };
        expect((await api.put(`${base}/persons/${person.id}/whatsapp-authorization`, { data: authorization })).status()).toBe(200);

        graph.refuseSends(true);
        await publishAssignments(api, church, person.id, ["2028-11-11"]);
        await expect.poll(async () => (await (await request.get(settingsPath)).json()).incidentAt, { timeout: 30_000 }).not.toBeNull();
        expect((await (await api.get(`${base}/whatsapp-settings`)).json()).status).toBe("unavailable");
        await waitForEmail(ADMIN.email, { subject: /: Meta refused the WhatsApp credentials$/ });

        await page.goto("/churches/whatsapp-settings");
        await page.getByRole("tab", { name: "Meta Cloud API" }).click();
        await expect(page.getByRole("alert").filter({ hasText: "Meta refused these credentials" })).toBeVisible();
        for (const colorScheme of ["light", "dark"] as const) {
            await page.emulateMedia({ colorScheme });
            const { violations } = await new AxeBuilder({ page })
                .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
                .analyze();
            expect(
                violations.map(({ id }) => id),
                colorScheme,
            ).toEqual([]);
        }
        // The Church administrator sees Unavailable but cannot reach the shared credentials or their incident
        expect((await api.get(settingsPath)).status()).toBe(403);
        await page.goto(`/churches?search=${church.slug}`);
        await expect(page.getByRole("row", { name: new RegExp(church.name) })).toContainText("Unavailable");

        graph.refuseSends(false);
        const current = await request.get(settingsPath);
        const saved = await request.patch(settingsPath, { headers: { "If-Match": current.headers().etag }, data: {} });
        expect(saved.status()).toBe(200);
        expect((await saved.json()).incidentAt).toBeNull();
        expect((await (await api.get(`${base}/whatsapp-settings`)).json()).status).toBe("connected");
        await page.goto("/churches/whatsapp-settings");
        await page.getByRole("tab", { name: "Meta Cloud API" }).click();
        await expect(page.getByText("Meta refused these credentials", { exact: false })).toHaveCount(0);
    } finally {
        await request.patch(settingsPath, { data: { enabled: false } });
        await graph.close();
        await signedOut.dispose();
        await administrator.context.close();
    }
});

import { reserveProvider } from "../setup/provider-lock";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { expectAccessible } from "../setup/axe";
import { createChurchRunBy, linkToChurch } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { draftAssignments } from "../setup/notifications";
import { newUserContext } from "../setup/users";

const instancePath = "/api/v1/instance/whatsapp-providers/evolution";

// The Instance has one EvolutionAPI server: each test points it at its own fake one, so they cannot overlap.
test.describe.configure({ mode: "serial" });
reserveProvider("evolution");
const fakeQr = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==";

async function fakeEvolution(apiKey: string) {
    let state: "connecting" | "open" | "close" = "close";
    let qrRequested = false;
    let name: string | undefined;
    let webhookToken = "";
    let loseResponse = false;
    const messages: { id: string; text: string }[] = [];
    const instanceId = "e2e-evolution-instance";
    const server = createServer((request, response) => {
        response.setHeader("content-type", "application/json");
        if (request.headers.apikey !== apiKey) {
            response.writeHead(401).end("{}");
            return;
        }
        if (request.url === "/instance/create" && request.method === "POST") {
            let chunks = "";
            request
                .setEncoding("utf8")
                .on("data", (chunk) => (chunks += chunk))
                .on("end", () => {
                    const data = JSON.parse(chunks);
                    name = data.instanceName;
                    state = "connecting";
                    // EvolutionAPI waits five seconds on creation when QR pairing is requested.
                    setTimeout(() => {
                        response.writeHead(201).end(JSON.stringify({ instance: { instanceName: name }, qrcode: { count: 0 } }));
                    }, 5200);
                });
            return;
        }
        if (request.url === "/instance/fetchInstances") {
            response.end(JSON.stringify(name ? [{ name, connectionStatus: state }] : []));
            return;
        }
        if (!name && request.url?.startsWith("/instance/connectionState/")) {
            const instanceName = request.url.split("/").at(-1);
            response.end(JSON.stringify({ instance: { instanceName } }));
            return;
        }
        if (request.url === `/instance/connectionState/${name}`) {
            response.end(JSON.stringify({ instance: { instanceName: name, state } }));
            return;
        }
        if (request.url === `/instance/connect/${name}`) {
            if (state === "open") {
                response.end(JSON.stringify({ instance: { instanceName: name, state } }));
                return;
            }
            state = "connecting";
            response.end(JSON.stringify(qrRequested ? { base64: fakeQr, count: 1 } : { count: 0 }));
            qrRequested = true;
            return;
        }
        if (request.method === "POST" && (request.url === `/webhook/set/${name}` || request.url === `/message/sendText/${name}`)) {
            let body = "";
            request.setEncoding("utf8").on("data", (chunk) => {
                body += chunk;
            });
            request.on("end", () => {
                const data = JSON.parse(body);
                if (request.url?.startsWith("/webhook/")) {
                    webhookToken = data.webhook.headers["x-advenia-evolution-token"];
                    response.writeHead(201).end("{}");
                    return;
                }
                const id = randomUUID();
                messages.push({ id, text: data.text });
                if (loseResponse) {
                    loseResponse = false;
                    response.destroy();
                    return;
                }
                response.writeHead(201).end(JSON.stringify({ instanceId, key: { id, fromMe: true }, status: "PENDING" }));
            });
            return;
        }
        response.writeHead(404).end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        messages,
        loseNextResponse: () => {
            loseResponse = true;
        },
        outbound: ({ id, text }: (typeof messages)[number]) => ({
            headers: { "x-advenia-evolution-token": webhookToken },
            data: {
                event: "send.message",
                instance: name,
                data: { instanceId, key: { id, fromMe: true }, message: { conversation: text } },
            },
        }),
        receipt: (id: string, status: string) => ({
            headers: { "x-advenia-evolution-token": webhookToken },
            data: { event: "messages.update", instance: name, data: { instanceId, keyId: id, status, fromMe: true } },
        }),
        connection: (next: "open" | "close") => ({
            headers: { "x-advenia-evolution-token": webhookToken },
            data: { event: "connection.update", instance: name, data: { instance: name, state: next } },
        }),
        pair: () => {
            state = "open";
        },
        disconnect: () => {
            state = "close";
        },
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
}

test("Instance setup, pairing, published WhatsApp delivery, suspension and off work through the UI and API", async ({
    browser,
    baseURL,
    page,
    request,
    playwright,
}) => {
    const apiKey = `test-${randomUUID()}`;
    const evolution = await fakeEvolution(apiKey);
    const administrator = await newUserContext(browser, baseURL!);
    const outsider = await newUserContext(browser, baseURL!);
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const church = await createChurchRunBy(request, administrator);
        const settingsPath = `/api/v1/churches/${church.id}/whatsapp-settings`;
        const latestSummary = async () => {
            const list = await request.get("/api/v1/churches", { params: { search: church.slug } });
            expect(list.status()).toBe(200);
            return (await list.json()).data.find(({ id }: { id: string }) => id === church.id)?.whatsApp;
        };
        expect(await latestSummary()).toEqual({ provider: "off", status: "off" });
        expect((await signedOut.get(instancePath)).status()).toBe(401);
        expect((await outsider.context.request.post(`${settingsPath}/pairing`)).status()).toBe(404);
        expect((await outsider.context.request.patch(instancePath, { data: { enabled: false } })).status()).toBe(403);
        const initial = await request.get(instancePath);
        expect(initial.status()).toBe(200);
        expect(await initial.json()).toMatchObject({ hasApiKey: false });

        await page.goto("/churches/whatsapp-settings");
        await page.getByLabel("Server URL").fill(evolution.url);
        await page.getByLabel("API key", { exact: true }).fill(apiKey);
        await page.getByRole("checkbox", { name: /Make EvolutionAPI available/ }).setChecked(true);
        await page.getByRole("button", { name: "Save changes" }).click();
        await expect(page.getByText("WhatsApp settings saved.")).toBeVisible();
        await expect(page.getByLabel("API key", { exact: true })).toHaveValue("");
        const enabled = await request.get(instancePath);
        expect(await enabled.json()).toMatchObject({ enabled: true, hasApiKey: true, serverUrl: evolution.url });
        expect(await enabled.text()).not.toContain(apiKey);
        expect(await (await request.get("/api/v1/instance")).text()).not.toContain(evolution.url);
        expect(
            (await request.patch(instancePath, { headers: { "If-Match": initial.headers().etag }, data: { enabled: false } })).status(),
        ).toBe(412);

        await test.step("changing provider's tab keeps what is saved and what is typed, and the address says which is open", async () => {
            await page.getByLabel("API key", { exact: true }).fill("not saved yet");
            await page.getByRole("tab", { name: "Meta Cloud API" }).click();
            await expect(page).toHaveURL(/\/churches\/whatsapp-settings\?tab=meta$/);
            await page.getByLabel("Phone number ID").fill("123");
            await page.getByRole("tab", { name: "EvolutionAPI" }).click();
            await expect(page).toHaveURL(/\/churches\/whatsapp-settings$/);
            await expect(page.getByLabel("Server URL")).toHaveValue(evolution.url);
            await expect(page.getByLabel("API key", { exact: true })).toHaveValue("not saved yet");
            await expect(page.getByLabel("Phone number ID")).toHaveValue("123");
            await page.getByLabel("API key", { exact: true }).fill(apiKey);
            const saving = page.waitForResponse((response) => response.request().method() === "PATCH");
            await page.getByRole("button", { name: "Save changes" }).click();
            expect((await saving).status()).toBe(200);
            await expect(page.getByLabel("API key", { exact: true })).toHaveValue("");
        });

        const adminPage = await administrator.context.newPage();
        await adminPage.goto(`/${church.slug}/settings`);
        await adminPage.getByRole("tab", { name: "WhatsApp" }).click();
        const panel = adminPage.getByRole("tabpanel", { name: "WhatsApp" });
        await expect(panel.getByRole("status")).toHaveText("Off");
        const chooseEvolution = async () => {
            await panel.getByLabel("Provider").click();
            await adminPage.getByRole("option", { name: "EvolutionAPI" }).click();
            await panel.getByRole("button", { name: "Save changes" }).click();
        };
        const saveDeadline = async (days: string) => {
            await adminPage.getByRole("tab", { name: "General" }).click();
            const enabled = adminPage.getByRole("checkbox", { name: "Set a confirmation deadline for published Schedules" });
            await enabled.setChecked(true);
            await adminPage.getByLabel("Days before the Service", { exact: true }).fill(days);
            await adminPage.getByRole("button", { name: "Save deadline" }).click();
            // Disabled once the page brings the saved value, and with it the Church's new version
            await expect(adminPage.getByRole("button", { name: "Save deadline" })).toBeDisabled();
            const saved = await administrator.context.request.get(`/api/v1/churches/${church.id}`);
            expect((await saved.json()).confirmationDeadlineDays).toBe(Number(days));
            await adminPage.getByRole("tab", { name: "WhatsApp" }).click();
        };

        await test.step("WhatsApp settings are refused after another administrator changed the Church", async () => {
            const elsewhere = await administrator.context.request.patch(`/api/v1/churches/${church.id}`, { data: { reminderDays: [3] } });
            expect(elsewhere.status()).toBe(200);
            await chooseEvolution();
            await expect(adminPage.getByText("This was changed by someone else. Reload the page and try again.")).toBeVisible();
            expect(await latestSummary()).toEqual({ provider: "off", status: "off" });
            await adminPage.reload();
            await adminPage.getByRole("tab", { name: "WhatsApp" }).click();
        });

        await saveDeadline("5");
        await chooseEvolution();
        await expect(panel.getByRole("status")).toHaveText("Awaiting connection");
        await adminPage.getByRole("tab", { name: "General" }).click();
        await adminPage.getByRole("tab", { name: "WhatsApp" }).click();
        await expect(panel.getByRole("status")).toHaveText("Awaiting connection");
        expect(await latestSummary()).toEqual({ provider: "evolution", status: "awaitingConnection" });
        await panel.getByRole("button", { name: "Connect WhatsApp" }).click();
        await expect(panel.getByRole("img", { name: /QR code/ })).toBeVisible({ timeout: 20000 });

        await test.step("a General card saves after WhatsApp, and the pairing goes on", async () => {
            await saveDeadline("6");
            await expect(panel.getByRole("img", { name: /QR code/ })).toBeVisible();
            await panel.getByRole("button", { name: "Refresh QR code" }).click();
            await expect(panel.getByRole("button", { name: "Refresh QR code" })).toBeEnabled();
            await expect(panel.getByRole("img", { name: /QR code/ })).toBeVisible();
            await expect(adminPage.getByText("This was changed by someone else. Reload the page and try again.")).toBeHidden();
        });

        const pairedThroughApi = await administrator.context.request.post(`${settingsPath}/pairing`);
        expect(pairedThroughApi.status()).toBe(200);
        expect(await pairedThroughApi.json()).toMatchObject({ provider: "evolution", qr: fakeQr });
        await expectAccessible(adminPage, { colorSchemes: ["light", "dark"] });
        evolution.pair();
        await expect(panel.getByRole("status")).toHaveText("Connected", { timeout: 10_000 });

        await test.step("publish Assignments, reconcile callbacks and resend current details", async () => {
            const api = administrator.context.request;
            const base = `/api/v1/churches/${church.id}`;
            expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
            const registered = await api.post(`${base}/persons`, { data: { name: "Amara WhatsApp", phone: "+254712345678" } });
            expect(registered.status()).toBe(201);
            const person = await registered.json();
            const { ministry, services } = await draftAssignments(api, church, person.id, ["2028-11-04", "2028-11-11"]);
            const preview = await api.get(`${base}/schedules/publish-preview`, { params: { month: "2028-11", ministryId: ministry.id } });
            expect(preview.ok()).toBe(true);
            const { ready } = await preview.json();
            expect(
                (
                    await api.post(`${base}/schedules/publish-month`, {
                        data: {
                            month: "2028-11",
                            ministryId: ministry.id,
                            selection: ready.map(({ scheduleId, fingerprint }: { scheduleId: string; fingerprint: string }) => ({
                                scheduleId,
                                fingerprint,
                            })),
                        },
                    })
                ).ok(),
            ).toBe(true);
            const entry = async (id?: string) =>
                (await (await api.get(`${base}/delivery-log`)).json()).data.find(
                    (delivery: { id: string; channel: string; recipient: { personId: string } }) =>
                        delivery.channel === "whatsapp" && delivery.recipient.personId === person.id && (!id || delivery.id === id),
                );
            await expect.poll(async () => (await entry())?.status, { timeout: 90_000 }).toBe("accepted");
            expect(evolution.messages).toHaveLength(1);
            expect(await entry()).toMatchObject({
                channel: "whatsapp",
                status: "accepted",
                canResend: true,
                recipient: { address: "+254712345678" },
                assignments: expect.arrayContaining(
                    services.map(({ name }) => expect.objectContaining({ service: name, ministry: ministry.name })),
                ),
            });
            const { id, text } = evolution.messages[0]!;
            const links = [...text.matchAll(/\/respond\/([\w.-]+)/g)].map(([, token]) => token!);
            expect(links).toHaveLength(2);
            const response = await signedOut.get(`/api/v1/response-links/${links[0]}`);
            expect(response.status()).toBe(200);
            expect(await response.json()).toMatchObject({ assignment: { status: "pending" } });
            const publicBrowser = await browser.newContext({ storageState: { cookies: [], origins: [] } });
            try {
                const responsePage = await publicBrowser.newPage();
                await responsePage.goto(`${baseURL}/respond/${links[1]}`);
                await expect(responsePage.getByRole("button", { name: "Confirm", exact: true })).toBeVisible();
            } finally {
                await publicBrowser.close();
            }
            const endpoint = "/api/v1/webhooks/evolution";
            const callback = evolution.receipt(id, "DELIVERY_ACK");
            expect((await signedOut.post(endpoint, { data: callback.data })).status()).toBe(401);
            expect((await signedOut.post(endpoint, callback)).status()).toBe(204);
            expect((await signedOut.post(endpoint, callback)).status()).toBe(204);
            expect((await entry()).status).toBe("sent");

            await adminPage.goto(`/${church.slug}/delivery-log`);
            const row = adminPage.getByRole("row").filter({ hasText: "Amara WhatsApp" });
            await expect(row.getByText("WhatsApp", { exact: true })).toBeVisible();
            await expect(row.getByText("Sent", { exact: true })).toBeVisible();
            await expectAccessible(adminPage, { colorSchemes: ["light", "dark"] });

            const originalDelivery = await entry();
            expect((await signedOut.post(endpoint, evolution.receipt(id, "ERROR"))).status()).toBe(204);
            expect((await entry(originalDelivery.id)).status).toBe("failed");
            const serviceId = services[0]!.id;
            const schedulePath = `${base}/schedules/${serviceId}/${ministry.id}`;
            const schedule = async () => (await (await api.get(schedulePath)).json()).positions[0].assignments[0];
            expect(await schedule()).toMatchObject({ notNotified: true, canResend: true });
            await adminPage.goto(`/${church.slug}/schedules/${serviceId}/${ministry.id}`);
            await expect(adminPage.getByText("Not notified", { exact: true })).toBeVisible();
            await expectAccessible(adminPage, { label: "schedule", colorSchemes: ["light", "dark"] });
            expect((await api.patch(`${base}/persons/${person.id}`, { data: { phone: "+254712345679" } })).ok()).toBe(true);
            expect((await schedule()).notNotified).toBe(true);
            expect(evolution.messages).toHaveLength(1);

            evolution.loseNextResponse();
            await adminPage.getByRole("button", { name: "Resend to Amara WhatsApp" }).click();
            await adminPage.getByRole("alertdialog").getByRole("button", { name: "Resend" }).click();
            await expect.poll(async () => (await entry())?.status, { timeout: 30_000 }).toBe("unknown");
            expect(await entry()).toMatchObject({
                id: expect.not.stringMatching(originalDelivery.id),
                recipient: { address: "+254712345679" },
            });
            await expect.poll(() => evolution.messages.length).toBe(2);
            const uncertain = evolution.messages[1]!;
            await adminPage.goto(`/${church.slug}/delivery-log?status=unknown`);
            await expect(
                adminPage.getByRole("row").filter({ hasText: "Amara WhatsApp" }).getByText("Unknown", { exact: true }),
            ).toBeVisible();
            expect((await signedOut.post(endpoint, evolution.receipt(uncertain.id, "DELIVERY_ACK"))).status()).toBe(204);
            expect((await signedOut.post(endpoint, evolution.outbound(uncertain))).status()).toBe(204);
            expect((await entry())?.status).toBe("sent");
            expect((await schedule()).notNotified).toBe(false);
            expect(evolution.messages).toHaveLength(2);

            const resend = await api.post(`${base}/delivery-log/${originalDelivery.id}/resend`);
            expect(resend.status()).toBe(200);
            expect(await resend.json()).toEqual({ resent: 2 });
            await expect.poll(async () => (await entry())?.status, { timeout: 30_000 }).toBe("accepted");
            expect(await entry()).toMatchObject({ recipient: { address: "+254712345679" } });
            expect(evolution.messages).toHaveLength(3);
        });

        await page.goto(`/churches?search=${church.slug}`);
        await expect(page.getByRole("row", { name: new RegExp(church.name) })).toContainText("Connected");
        expect(await latestSummary()).toEqual({ provider: "evolution", status: "connected" });
        expect((await request.patch(instancePath, { data: { enabled: false } })).status()).toBe(200);
        evolution.disconnect();
        expect(await latestSummary()).toEqual({ provider: "evolution", status: "unavailable" });
        expect(await (await administrator.context.request.get(settingsPath)).json()).toMatchObject({
            provider: "evolution",
            status: "unavailable",
        });
        expect((await request.patch(instancePath, { data: { enabled: true } })).status()).toBe(200);
        expect(await latestSummary()).toEqual({ provider: "evolution", status: "awaitingConnection" });
        evolution.pair();
        const resumed = await administrator.context.request.get(settingsPath);
        expect(await resumed.json()).toMatchObject({ status: "connected" });
        const off = await administrator.context.request.patch(settingsPath, {
            headers: { "If-Match": resumed.headers().etag },
            data: { provider: "off" },
        });
        expect(await off.json()).toMatchObject({ provider: "off", status: "off" });
    } finally {
        const current = await request.get(instancePath);
        if (current.ok() && (await current.json()).serverUrl === evolution.url) {
            await request.patch(instancePath, {
                headers: { "If-Match": current.headers().etag },
                data: { enabled: false, serverUrl: null, apiKey: null },
            });
        }
        await evolution.close();
        await administrator.context.close();
        await outsider.context.close();
        await signedOut.dispose();
    }
});

/** Points the Instance at `evolution`, selects EvolutionAPI in the Church and pairs it, through the API. */
async function connectThroughApi(
    request: APIRequestContext,
    api: APIRequestContext,
    churchId: string,
    evolution: Awaited<ReturnType<typeof fakeEvolution>>,
    apiKey: string,
) {
    expect((await request.patch(instancePath, { data: { enabled: true, serverUrl: evolution.url, apiKey } })).status()).toBe(200);
    const settingsPath = `/api/v1/churches/${churchId}/whatsapp-settings`;
    const current = await api.get(settingsPath);
    expect(
        (await api.patch(settingsPath, { headers: { "If-Match": current.headers().etag }, data: { provider: "evolution" } })).status(),
    ).toBe(200);
    expect((await api.post(`${settingsPath}/pairing`)).status()).toBe(200);
    evolution.pair();
    await expect.poll(async () => (await (await api.get(settingsPath)).json()).status, { timeout: 20_000 }).toBe("connected");
}

async function forgetEvolution(request: APIRequestContext, url: string) {
    const current = await request.get(instancePath);
    if (current.ok() && (await current.json()).serverUrl === url) {
        await request.patch(instancePath, {
            headers: { "If-Match": current.headers().etag },
            data: { enabled: false, serverUrl: null, apiKey: null },
        });
    }
}

test("A phone-only adult is asked for Consent on WhatsApp through the UI and API, and answers signed out", async ({
    browser,
    baseURL,
    request,
}) => {
    const apiKey = `test-${randomUUID()}`;
    const evolution = await fakeEvolution(apiKey);
    const administrator = await newUserContext(browser, baseURL!);
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const church = await createChurchRunBy(request, administrator);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        expect(
            (await api.patch(base, { data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } } })).ok(),
        ).toBe(true);
        expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
        await connectThroughApi(request, api, church.id, evolution, apiKey);
        const consentTokens = () =>
            evolution.messages.flatMap(({ text }) => [...text.matchAll(/\/consent\/([\w.-]+)/g)].map(([, token]) => token!));

        const registered = await api.post(`${base}/persons`, { data: { name: "Wanjiru Phone", phone: "+254712345601" } });
        expect(registered.status()).toBe(201);
        const person = await registered.json();
        await expect.poll(() => consentTokens().length, { timeout: 30_000 }).toBe(1);
        expect((await (await api.get(`${base}/persons/${person.id}`)).json()).consent.state).toBe("pending");

        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/people?person=${person.id}&tab=privacy`);
        await page.getByRole("dialog").getByRole("button", { name: "Resend", exact: true }).click();
        await expect(page.getByText("Consent request sent", { exact: true })).toBeVisible();
        await expect.poll(() => consentTokens().length, { timeout: 30_000 }).toBe(2);

        const requested = await api.post(`${base}/persons/${person.id}/consent-request`);
        expect(requested.status()).toBe(200);
        await expect.poll(() => consentTokens().length, { timeout: 30_000 }).toBe(3);
        const log = await (await api.get(`${base}/delivery-log`)).json();
        expect(
            log.data.filter(
                (entry: { kind: string; channel: string; recipient: { personId: string } }) =>
                    entry.kind === "consentRequest" && entry.channel === "whatsapp" && entry.recipient.personId === person.id,
            ),
        ).toHaveLength(3);
        // Each request replaces the one before it: only the last link still works.
        const [first, , latest] = consentTokens();
        expect((await visitor.request.get(`/api/v1/consent/${first}`)).ok()).toBe(false);

        const answer = await visitor.newPage();
        await answer.goto(`/consent/${latest}`);
        await expect(answer.getByRole("heading", { name: "Your consent", exact: true })).toBeVisible();
        await answer.getByRole("button", { name: "Consent", exact: true }).click();
        await expect(answer.getByText("Your consent was recorded", { exact: true })).toBeVisible();
        expect((await (await api.get(`${base}/persons/${person.id}`)).json()).consent).toMatchObject({
            state: "given",
            channel: "whatsapp",
        });
        await expect
            .poll(() => evolution.messages.some(({ text }) => text.includes("/consent-management/")), { timeout: 30_000 })
            .toBe(true);
        const manageToken = evolution.messages.flatMap(({ text }) => text.match(/\/consent-management\/([\w.-]+)/)?.[1] ?? [])[0];
        const adultChoice = await visitor.request.put(`/api/v1/consent-management/${manageToken}/whatsapp-destinations`, {
            data: { minor: true, guardian: false, guardianConfirmed: true },
        });
        expect(adultChoice.status()).toBe(409);
        expect((await adultChoice.json()).error.code).toBe("WHATSAPP_DESTINATIONS_MINOR_ONLY");

        const settingsPath = `${base}/whatsapp-settings`;
        const connected = await api.get(settingsPath);
        expect(
            (await api.patch(settingsPath, { headers: { "If-Match": connected.headers().etag }, data: { provider: "off" } })).status(),
        ).toBe(200);
        const unreachable = await (await api.post(`${base}/persons`, { data: { name: "Otieno Phone", phone: "+254712345602" } })).json();
        expect(unreachable.consent.state).toBe("notRequested");
        const refused = await api.post(`${base}/persons/${unreachable.id}/consent-request`);
        expect(refused.status()).toBe(400);
        expect((await refused.json()).error.code).toBe("CONSENT_RECIPIENT_REQUIRED");
    } finally {
        await forgetEvolution(request, evolution.url);
        await evolution.close();
        await administrator.context.close();
        await visitor.close();
    }
});

test("A Guardian asked on WhatsApp chooses the minor's destinations through the UI and API", async ({ browser, baseURL, request }) => {
    const apiKey = `test-${randomUUID()}`;
    const evolution = await fakeEvolution(apiKey);
    const administrator = await newUserContext(browser, baseURL!);
    const guardian = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const church = await createChurchRunBy(request, administrator);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;
        expect(
            (await api.patch(base, { data: { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } } })).ok(),
        ).toBe(true);
        expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).ok()).toBe(true);
        await connectThroughApi(request, api, church.id, evolution, apiKey);

        const registered = await api.post(`${base}/persons`, {
            data: { name: "Kamau Minor", phone: "+254712345611", guardian: { name: "Kamau Parent", phone: "+254712345612" } },
        });
        expect(registered.status()).toBe(201);
        const tokenIn = (page: string) =>
            evolution.messages.flatMap(({ text }) => [...text.matchAll(new RegExp(`/${page}/([\\w.-]+)`, "g"))].map(([, token]) => token!));
        await expect.poll(() => tokenIn("consent").length, { timeout: 30_000 }).toBe(1);

        const page = await guardian.newPage();
        await page.goto(`/consent/${tokenIn("consent")[0]}`);
        await expect(page.getByText(/Kamau Minor/)).toBeVisible();
        await page.getByRole("checkbox", { name: "I confirm I am their Guardian" }).check();
        await page.getByRole("button", { name: "Consent", exact: true }).click();
        await expect(page.getByText("Your consent was recorded", { exact: true })).toBeVisible();
        await expect.poll(() => tokenIn("consent-management").length, { timeout: 30_000 }).toBe(1);
        const manageToken = tokenIn("consent-management")[0]!;
        const path = `/api/v1/consent-management/${manageToken}`;
        expect((await (await guardian.request.get(path)).json()).whatsAppDestinations).toEqual({ minor: false, guardian: false });

        await page.goto(`/consent-management/${manageToken}`);
        const section = page.getByRole("region", { name: "WhatsApp messages" });
        await section.getByRole("checkbox", { name: "My number" }).check();
        const save = section.getByRole("button", { name: "Save choice" });
        const confirmation = section.getByRole("checkbox", { name: "I confirm I am their Guardian" });
        await save.click();
        await expect(confirmation).toBeFocused();
        await expect(confirmation).toHaveAccessibleDescription("Confirm you are this minor’s Guardian.");
        await confirmation.check();
        await expectAccessible(page, { colorSchemes: ["light", "dark"] });
        await save.click();
        await expect(page.getByText("Choice saved.", { exact: true })).toBeVisible();
        expect((await (await guardian.request.get(path)).json()).whatsAppDestinations).toEqual({ minor: false, guardian: true });

        const destinations = `${path}/whatsapp-destinations`;
        const unconfirmed = await guardian.request.put(destinations, { data: { minor: true, guardian: true } });
        expect(unconfirmed.status()).toBe(400);
        expect((await unconfirmed.json()).error.code).toBe("GUARDIAN_CONFIRMATION_REQUIRED");
        expect(
            (
                await guardian.request.put(`/api/v1/consent-management/forged/whatsapp-destinations`, {
                    data: { minor: true, guardian: true, guardianConfirmed: true },
                })
            ).status(),
        ).toBe(404);
        const both = await guardian.request.put(destinations, { data: { minor: true, guardian: true, guardianConfirmed: true } });
        expect(both.status()).toBe(200);
        expect(await both.json()).toEqual({ minor: true, guardian: true });
    } finally {
        await forgetEvolution(request, evolution.url);
        await evolution.close();
        await administrator.context.close();
        await guardian.close();
    }
});

test("A lost EvolutionAPI connection notifies the Church administrators once and shows on the Church Home until it recovers", async ({
    browser,
    baseURL,
    request,
    playwright,
}) => {
    const apiKey = `test-${randomUUID()}`;
    const evolution = await fakeEvolution(apiKey);
    const administrator = await newUserContext(browser, baseURL!);
    const member = await newUserContext(browser, baseURL!);
    const signedOut = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const church = await createChurchRunBy(request, administrator);
        const api = administrator.context.request;
        await linkToChurch(api, church, member);
        const base = `/api/v1/churches/${church.id}`;
        await connectThroughApi(request, api, church.id, evolution, apiKey);
        const endpoint = "/api/v1/webhooks/evolution";
        const disconnectedNotices = async (client: APIRequestContext = api) =>
            (await (await client.get("/api/v1/me/notifications")).json()).data.filter(
                ({ kind, church: { id } }: { kind: string; church: { id: string } }) => kind === "whatsappDisconnected" && id === church.id,
            );

        evolution.disconnect();
        expect((await signedOut.post(endpoint, evolution.connection("close"))).status()).toBe(204);
        expect((await signedOut.post(endpoint, evolution.connection("close"))).status()).toBe(204);
        await expect.poll(async () => (await disconnectedNotices()).length, { timeout: 30_000 }).toBe(1);
        await waitForEmail(administrator.user.email, { subject: new RegExp(`^${church.name}: WhatsApp disconnected$`) });
        expect(await (await api.get(`${base}/whatsapp-settings`)).json()).toMatchObject({
            status: "awaitingConnection",
            connectionProblem: "disconnected",
        });
        const home = await (await api.get(`${base}/home`)).json();
        expect(home.churchAttention.whatsAppDisconnectedSince).not.toBeNull();

        // Only those who can reconnect it are told: a member gets no notice and no Home attention
        expect(await disconnectedNotices(member.context.request)).toEqual([]);
        const memberHome = await (await member.context.request.get(`${base}/home`)).json();
        expect(memberHome.churchAttention?.whatsAppDisconnectedSince ?? null).toBeNull();
        const memberPage = await member.context.newPage();
        await memberPage.goto(`/${church.slug}`);
        await expect(memberPage.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(memberPage.getByText(/^WhatsApp disconnected since/)).toHaveCount(0);

        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}`);
        await expect(page.getByText(/^WhatsApp disconnected since/)).toBeVisible();
        await expectAccessible(page, { colorSchemes: ["light", "dark"] });
        await page.getByRole("link", { name: "Reconnect WhatsApp", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`/${church.slug}/settings`));

        evolution.pair();
        expect((await signedOut.post(endpoint, evolution.connection("open"))).status()).toBe(204);
        await expect
            .poll(async () => (await (await api.get(`${base}/home`)).json()).churchAttention?.whatsAppDisconnectedSince ?? null)
            .toBeNull();
        expect(await (await api.get(`${base}/whatsapp-settings`)).json()).toMatchObject({ status: "connected", connectionProblem: null });
        await page.goto(`/${church.slug}`);
        await expect(page.getByText(/^WhatsApp disconnected since/)).toHaveCount(0);

        // A new loss is a new incident: one more notice.
        evolution.disconnect();
        expect((await signedOut.post(endpoint, evolution.connection("close"))).status()).toBe(204);
        await expect.poll(async () => (await disconnectedNotices()).length, { timeout: 30_000 }).toBe(2);
    } finally {
        await forgetEvolution(request, evolution.url);
        await evolution.close();
        await administrator.context.close();
        await member.context.close();
        await signedOut.dispose();
    }
});

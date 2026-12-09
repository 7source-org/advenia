import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createChurchRunBy } from "../setup/churches";
import { newUserContext } from "../setup/users";

const instancePath = "/api/v1/instance/whatsapp-providers/evolution";
const fakeQr = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==";

async function fakeEvolution(apiKey: string) {
    let state: "connecting" | "open" | "close" = "close";
    let qrRequested = false;
    let name: string | undefined;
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
        response.writeHead(404).end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        pair: () => {
            state = "open";
        },
        disconnect: () => {
            state = "close";
        },
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
}

test("Instance setup, Church pairing, suspension and off work through the UI and API", async ({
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

        const adminPage = await administrator.context.newPage();
        await adminPage.goto(`/${church.slug}/settings`);
        await adminPage.getByRole("tab", { name: "WhatsApp" }).click();
        const panel = adminPage.getByRole("tabpanel", { name: "WhatsApp" });
        await expect(panel.getByRole("status")).toHaveText("Off");
        await panel.getByLabel("Provider").click();
        await adminPage.getByRole("option", { name: "EvolutionAPI" }).click();
        await panel.getByRole("button", { name: "Save changes" }).click();
        await expect(panel.getByRole("status")).toHaveText("Awaiting connection");
        await adminPage.getByRole("tab", { name: "General" }).click();
        await adminPage.getByRole("tab", { name: "WhatsApp" }).click();
        await expect(panel.getByRole("status")).toHaveText("Awaiting connection");
        expect(await latestSummary()).toEqual({ provider: "evolution", status: "awaitingConnection" });
        await panel.getByRole("button", { name: "Connect WhatsApp" }).click();
        await expect(panel.getByRole("img", { name: /QR code/ })).toBeVisible({ timeout: 20000 });
        const pairedThroughApi = await administrator.context.request.post(`${settingsPath}/pairing`);
        expect(pairedThroughApi.status()).toBe(200);
        expect(await pairedThroughApi.json()).toMatchObject({ provider: "evolution", qr: fakeQr });
        for (const colorScheme of ["light", "dark"] as const) {
            await adminPage.emulateMedia({ colorScheme });
            await adminPage.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
            const findings = await new AxeBuilder({ page: adminPage })
                .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
                .analyze();
            expect(
                findings.violations.map(({ id }) => id),
                colorScheme,
            ).toEqual([]);
        }
        evolution.pair();
        await expect(panel.getByRole("status")).toHaveText("Connected", { timeout: 10_000 });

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

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { zipSync, strToU8 } from "fflate";
import { renderPdf } from "../../../src/lib/pdf";
import { reserveProvider } from "../setup/provider-lock";
import { createHmac, randomUUID } from "node:crypto";
import { churchRunByNewLogin, createChurchRunBy, linkToChurch } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { createServer } from "node:http";
import { once } from "node:events";
import { type APIRequestContext, type Locator, type Page, test, expect } from "@playwright/test";
import { newUserContext, newInstanceAdministrator } from "../setup/users";
import { expectAccessible } from "../setup/axe";
import { createReadKey } from "../setup/api-keys";
import { startFakeAI } from "../setup/fake-ai";
import { expectWrapped, LONG_SENTENCE } from "../setup/long-text";
import { startFakeDocs } from "../setup/fake-docs";
import { version } from "../../../package.json";
import { whileTableWaits } from "../setup/while-table-waits";
import { publishAssignments } from "../setup/notifications";

// One Instance AI configuration serves every test here: they run one after the other.
test.describe.configure({ mode: "serial" });

const path = "/api/v1/instance/ai";

test("Instance administrators verify a local model before activation", async ({ request, browser, baseURL, playwright }) => {
    test.setTimeout(180000);
    const guest = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    expect((await guest.get(path)).status()).toBe(401);
    await guest.dispose();
    const { context } = await newUserContext(browser, baseURL!);
    expect((await context.request.get(path)).status()).toBe(403);
    await context.close();
    const admin = await newInstanceAdministrator(request, browser, baseURL!);
    const page = await admin.context.newPage();
    const first = await request.get(path);
    const original = await first.json();
    expect(original.chargeWarning).toContain("charges");
    const id = "fixture" + Date.now();
    const calls: string[] = [];
    const server = createServer(async (req, res) => {
        let data = "";
        for await (const part of req) data += part;
        calls.push(data);
        const tool = JSON.parse(data).tools;
        const message = tool
            ? { role: "assistant", content: null, tool_calls: [{ type: "function", id: "1", function: { name: "ping", arguments: "{}" } }] }
            : { role: "assistant", content: "hello" };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
            JSON.stringify({
                choices: [{ index: 0, message, finish_reason: tool ? "tool_calls" : "stop" }],
                usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
            }),
        );
    });
    server.listen(4593, "127.0.0.1");
    await once(server, "listening");
    try {
        await page.goto("/churches/ai");
        await page.getByLabel("Model alias", { exact: true }).fill(id);
        await page.getByRole("combobox", { name: "Provider" }).click();
        await page.getByRole("option", { name: "Ollama" }).click();
        await page.getByLabel("Model name").fill("sample");
        await page.getByLabel(/Base URL/).fill("http://127.0.0.1:4593/v1");
        await page.getByLabel("API key").fill("secret-test-key");
        await page.getByRole("button", { name: "Save model" }).click();
        await expect(page.getByText(new RegExp(id + " · sample"))).toBeVisible();
        expect(await (await request.get(path)).text()).not.toContain("secret-test-key");
        expect((await request.patch(path, { data: { op: "configure", enabled: true, primary: id } })).status()).toBe(409);
        expect((await request.patch(path, { data: { op: "probe", id, check: "conversation" } })).status()).toBe(400);
        expect(
            (
                await request.patch(path, { data: { op: "configure", enabled: false }, headers: { "If-Match": first.headers().etag } })
            ).status(),
        ).toBe(412);
        // Another model being written stays while this one is checked
        await page.getByLabel("Model alias", { exact: true }).fill("next");
        await page.getByLabel("Model name").fill("larger");
        for (const [index, label] of ["Conversation", "Tool calling"].entries()) {
            await page
                .getByRole("button", { name: label + " · Untested" })
                .last()
                .click();
            await expect(page.getByText(/may incur provider charges/)).toBeVisible();
            expect(calls).toHaveLength(index);
            await page.getByRole("button", { name: "Confirm", exact: true }).click();
            await expect(page.getByRole("button", { name: label + " · Passed" }).last()).toBeVisible();
            await expect(page.getByLabel("Model alias", { exact: true })).toHaveValue("next");
            await expect(page.getByLabel("Model name")).toHaveValue("larger");
        }
        // What is wrong with a field shows beside it, and the focus goes to the first
        await page.getByLabel("Context window (tokens)").fill("many");
        await page.getByRole("button", { name: "Save model" }).click();
        await expect(page.getByLabel("Context window (tokens)")).toBeFocused();
        await expect(page.getByLabel("Context window (tokens)")).toHaveAccessibleDescription("Enter a whole number from 1 to 100,000,000");
        await page.getByRole("combobox", { name: "Primary model" }).click();
        await page.getByRole("option", { name: id, exact: true }).click();
        await page.getByRole("checkbox", { name: "Enable assistant" }).check();
        await page.getByRole("checkbox", { name: "Only use local AI" }).check();
        await page.getByRole("button", { name: "Save settings" }).click();
        await expect
            .poll(async () => await (await request.get(path)).json())
            .toMatchObject({ enabled: true, localOnly: true, primary: id });
        await expectAccessible(page, { colorSchemes: ["light", "dark"] });

        await test.step("Church assistant access, personal acceptance and current Guardian", async () => {
            const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
            const api = administrator.context.request;
            const base = "/api/v1/churches/" + church.id;
            const mine = "/api/v1/me/assistant";
            const guardian = await newUserContext(browser, baseURL!);
            const minor = await newUserContext(browser, baseURL!, {}, "Young Reader");
            try {
                expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
                const settings = await api.get(base + "/assistant");
                expect((await settings.json()).name).toBe("Gabriel");
                expect((await request.get(base + "/assistant")).status()).toBe(403);
                const screen = await administrator.context.newPage();
                await screen.goto("/" + church.slug + "/assistant");
                await screen.getByRole("checkbox", { name: "Enable for this Church" }).check();
                await screen.getByLabel("Display name").fill("Daniel");
                await screen.getByLabel("Human support contact").fill("help@example.org");
                await screen.getByRole("button", { name: "Save changes" }).click();
                await expect
                    .poll(async () => await (await api.get(base + "/assistant")).json())
                    .toMatchObject({ enabled: true, name: "Daniel", support: "help@example.org" });
                expect(
                    (
                        await api.patch(base + "/assistant", { headers: { "If-Match": settings.headers().etag }, data: { enabled: false } })
                    ).status(),
                ).toBe(412);
                await expectAccessible(screen, { colorSchemes: ["light", "dark"] });
                await screen.goto("/settings/assistant");
                await screen.getByRole("button", { name: "Daniel" }).click();
                await expect(screen.getByText(/help@example.org/)).toBeVisible();
                const ownLink = mine + "/" + (await (await api.get(mine)).json()).data[0].id;
                const before = await api.get(ownLink);
                expect((await guardian.context.request.get(ownLink)).status()).toBe(404);
                expect((await guardian.context.request.patch(ownLink, { data: { accepted: true } })).status()).toBe(404);
                await screen.getByRole("button", { name: "Accept assistant processing" }).click();
                await expect(screen.getByText("Access enabled", { exact: true })).toBeVisible();
                expect(
                    (await api.patch(ownLink, { headers: { "If-Match": before.headers().etag }, data: { accepted: false } })).status(),
                ).toBe(412);
                await expect(screen.getByText("Access enabled", { exact: true })).toBeVisible();
                await screen.getByLabel("Personal preferences").fill("Short responses");
                await screen.getByRole("button", { name: "Save changes" }).click();
                await expect.poll(async () => (await (await api.get(mine)).json()).data[0].preferences).toBe("Short responses");
                await screen.getByRole("button", { name: "Clear preferences" }).click();
                await screen.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
                await expect(screen.getByLabel("Personal preferences")).toHaveValue("");
                await screen.getByRole("button", { name: "Opt out" }).click();
                await expect(screen.getByText("Access disabled", { exact: true })).toBeVisible();
                await screen.getByRole("button", { name: "Revoke acceptance" }).click();
                await screen.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
                await expect(screen.getByRole("button", { name: "Accept assistant processing" })).toBeVisible();
                await expectAccessible(screen, { colorSchemes: ["light", "dark"] });
                const minorId = await linkToChurch(api, church, minor);
                expect(
                    (
                        await api.patch(base + "/persons/" + minorId, {
                            data: { guardian: { name: "Guardian", email: guardian.user.email } },
                        })
                    ).status(),
                ).toBe(200);
                const child = minor.context.request;
                const link = mine + "/" + (await (await child.get(mine)).json()).data[0].id;
                expect((await child.patch(link, { data: { accepted: true } })).status()).toBe(403);
                expect((await guardian.context.request.get(link)).status()).toBe(404);
                const parent = await guardian.context.newPage();
                await parent.goto("/settings/assistant");
                await parent.getByRole("button", { name: "Verify my email" }).click();
                const verification = await waitForEmail(guardian.user.email, { text: /verify-email/ });
                await parent.goto(verification.link!);
                await parent.goto("/settings/assistant");
                await parent.getByRole("button", { name: "Daniel" }).click();
                await parent.getByRole("button", { name: "Authorize as Guardian" }).click();
                await expect(parent.getByRole("button", { name: "Revoke authorization" })).toBeVisible();
                expect((await (await child.get(link)).json()).eligible).toBe(true);
                await expectAccessible(parent, { colorSchemes: ["light", "dark"] });
                await parent.getByRole("button", { name: "Revoke authorization" }).click();
                await parent.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
                await expect.poll(async () => (await (await child.get(link)).json()).eligible).toBe(false);
            } finally {
                await administrator.context.close();
                await guardian.context.close();
                await minor.context.close();
            }
        });

        const asAdmin = admin.context.request;
        const replay = { headers: { "Idempotency-Key": id }, data: { op: "probe", id, check: "conversation", acceptCharges: true } };
        expect((await asAdmin.patch(path, replay)).status()).toBe(200);
        expect((await asAdmin.patch(path, replay)).headers()["idempotent-replayed"]).toBe("true");
        expect(calls).toHaveLength(3);
        const me = await (await asAdmin.get("/api/v1/me")).json();
        expect((await request.patch("/api/v1/users/" + me.id, { data: { role: "user" } })).status()).toBe(200);
        expect((await asAdmin.patch(path, replay)).status()).toBe(403);
    } finally {
        server.close();
        await admin.context.close();
        await request.patch(path, { data: { op: "remove", id } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test("Persons chat with their Church's assistant in the floating popup, on its page and through the API", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    test.setTimeout(240000);
    const ai = await startFakeAI();
    const original = await (await request.get(path)).json();
    const model = "chat" + Date.now();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const stranger = await newUserContext(browser, baseURL!);
    try {
        for (const data of [
            { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url },
            { op: "probe", id: model, check: "conversation", acceptCharges: true },
            { op: "probe", id: model, check: "tools", acceptCharges: true },
            { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        const api = administrator.context.request;
        const base = "/api/v1/churches/" + church.id;
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        expect(
            (await api.patch(base + "/assistant", { data: { enabled: true, name: "Daniel", support: "help@example.org" } })).status(),
        ).toBe(200);
        const linkId = (await (await api.get("/api/v1/me/assistant")).json()).data[0].id as string;
        const conversations = `/api/v1/me/assistant/${linkId}/conversations`;
        // Not accepted yet: no chat.
        expect((await api.get(conversations)).status()).toBe(403);
        expect((await api.patch(`/api/v1/me/assistant/${linkId}`, { data: { accepted: true } })).status()).toBe(200);

        await test.step("the API serves conversations and streams replies to the Person's session only", async () => {
            const guest = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
            expect((await guest.get(conversations)).status()).toBe(401);
            const tasks = conversations.replace("/conversations", "/tasks");
            expect((await guest.get(tasks)).status()).toBe(401);
            expect((await guest.post(tasks + "/unknown", { data: { action: "pause" } })).status()).toBe(401);
            await guest.dispose();
            const keyPage = await administrator.context.newPage();
            const key = await createReadKey(keyPage);
            await keyPage.close();
            const integration = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { "x-api-key": key } });
            expect((await integration.get(conversations)).status()).toBe(403);
            expect((await integration.get(tasks)).status()).toBe(403);
            expect((await integration.post(tasks + "/unknown", { data: { action: "pause" } })).status()).toBe(403);
            await integration.dispose();
            expect((await stranger.context.request.get(conversations)).status()).toBe(404);

            const created = await api.post(conversations, { data: { title: "From the API" } });
            expect(created.status()).toBe(201);
            const conversation = await created.json();
            const one = `${conversations}/${conversation.id}`;
            expect((await stranger.context.request.get(one)).status()).toBe(404);
            expect((await api.patch(one, { data: { title: 5 } })).status()).toBe(400);
            const renamed = await api.patch(one, { data: { title: "Renamed" }, headers: { "If-Match": created.headers().etag } });
            expect(renamed.status()).toBe(200);
            expect((await api.patch(one, { data: { pinned: true }, headers: { "If-Match": created.headers().etag } })).status()).toBe(412);

            ai.plays.push({ chunks: ["Streamed ", "over SSE."] });
            const sent = await api.post(`${one}/messages`, { data: { content: "Hello?" } });
            expect(sent.status()).toBe(200);
            expect(sent.headers()["content-type"]).toContain("text/event-stream");
            const events = await sent.text();
            expect(events).toContain("event: delta");
            expect(events).toMatch(/event: end\ndata: .*"status":"complete","rating":null/);
            const stored = (await (await api.get(`${one}/messages`)).json()).data;
            expect(stored.map((m: { role: string; content: string }) => [m.role, m.content])).toEqual([
                ["assistant", "Streamed over SSE."],
                ["user", "Hello?"],
            ]);
            expect((await api.post(`${one}/messages`, { data: { content: "" } })).status()).toBe(400);
            const rated = await api.patch(`${one}/messages/${stored[0].id}`, { data: { rating: 1 } });
            expect((await rated.json()).rating).toBe(1);
            expect((await api.delete(one)).status()).toBe(204);
            expect((await api.get(one)).status()).toBe(404);
        });

        const page = await administrator.context.newPage();
        await administrator.context.grantPermissions(["clipboard-read", "clipboard-write"]);
        const launcher = page.getByRole("button", { name: "Open the Daniel AI assistant" });
        const popup = page.getByRole("dialog", { name: "Daniel AI assistant" });
        const composer = popup.getByRole("textbox", { name: "Message to Daniel" });
        const send = async (text: string) => {
            await composer.fill(text);
            await composer.press("Enter");
        };

        await test.step("the chat's code comes only when the launcher is approached, and only where there is an assistant", async () => {
            await page.setViewportSize({ width: 1280, height: 800 });
            /** Whether a page has received the chat's code, told by an address only the chat calls */
            const watchChat = (watched: Page) => {
                const scripts: Promise<string>[] = [];
                watched.on("response", (response) => {
                    if (response.url().includes("/_next/static/chunks/")) scripts.push(response.text().catch(() => ""));
                });
                return async () => {
                    expect(scripts.length).toBeGreaterThan(0);
                    return (await Promise.all(scripts)).some((source) => source.includes("/transcriptions?seconds="));
                };
            };

            // Outside a Church, and in one where this person has no assistant (the Instance administrator visits it)
            const visitor = await browser.newContext();
            for (const { context, address } of [
                { context: administrator.context, address: "/settings" },
                { context: visitor, address: `/${church.slug}` },
            ]) {
                const other = await context.newPage();
                const received = watchChat(other);
                await other.goto(address);
                // The menu opens once the page is ready
                await other.getByRole("button", { name: "User menu" }).click();
                await expect(other.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
                await expect(other.getByRole("button", { name: /AI assistant/, includeHidden: true })).toHaveCount(0);
                expect(await received()).toBe(false);
                await other.close();
            }
            await visitor.close();

            const received = watchChat(page);
            const counted = page.waitForResponse(/\/confirmations\?status=open/);
            await page.goto(`/${church.slug}`);
            await counted;
            await expect(launcher).toBeVisible();
            expect(await received()).toBe(false);
            await launcher.hover();
            await expect.poll(received).toBe(true);
            await expect(popup).toBeHidden();
        });

        await test.step("on a slow network a click shows a skeleton at once, and a failed load can be repeated", async () => {
            let release = () => {};
            const slow = new Promise<void>((resolve) => (release = resolve));
            const chunks = "**/_next/static/chunks/**";
            /** Opens it and waits for it to be ready: the count is the first thing it asks for */
            const openChurch = async () => {
                const counted = page.waitForResponse(/\/confirmations\?status=open/);
                await page.goto(`/${church.slug}`);
                await counted;
            };
            await openChurch();
            await page.route(chunks, async (route) => {
                await slow;
                await route.continue();
            });
            await launcher.click();
            await expect(popup.getByRole("heading", { name: "Daniel" })).toBeVisible();
            await expect(popup.getByText("Loading…")).toBeAttached();
            await expect(popup).toBeFocused();
            await expect(composer).toHaveCount(0);
            release();
            await expect(composer).toBeFocused();
            await page.unroute(chunks);

            await openChurch();
            await page.route(chunks, (route) => route.abort());
            await launcher.click();
            await expect(page.getByText("No connection. Try again.")).toBeVisible();
            await expect(popup).toBeHidden();
            await page.unroute(chunks);
            await launcher.click();
            await expect(composer).toBeFocused();
        });

        await test.step("the desktop popup floats over the page without resizing it", async () => {
            await page.setViewportSize({ width: 1280, height: 800 });
            await page.goto(`/${church.slug}`);
            await expect(page.locator('[data-slot="welcome-phrase"]')).toBeVisible();
            const before = await page.getByRole("main").boundingBox();
            await launcher.click();
            await expect(popup).toHaveAttribute("aria-modal", "false");
            await expect(composer).toBeFocused();
            expect(await page.getByRole("main").boundingBox()).toEqual(before);
            // It enters as the dialogs do, and at once for who asked for less motion
            const entrance = (part: Locator) =>
                part.evaluate((element) => {
                    const { animationName, animationDuration } = getComputedStyle(element);
                    return { animationName, animationDuration };
                });
            const panel = popup.getByRole("region", { name: "Conversations" });
            await popup.getByRole("button", { name: "Conversations" }).click();
            await page.emulateMedia({ reducedMotion: "no-preference" });
            for (const part of [popup, panel]) expect(await entrance(part)).toEqual({ animationName: "enter", animationDuration: "0.1s" });
            await page.emulateMedia({ reducedMotion: "reduce" });
            for (const part of [popup, panel]) expect((await entrance(part)).animationName).toBe("none");
            await page.emulateMedia({ reducedMotion: null });
            await popup.getByRole("button", { name: "Back" }).click();

            ai.plays.push({ chunks: ["Hello ", "from Daniel."] });
            await send("What is on Sabbath?");
            await expect(popup.getByRole("log").getByText("Hello from Daniel.")).toBeVisible();
            await popup.getByRole("button", { name: "Copy reply" }).click();
            await expect(popup.getByRole("button", { name: "Copied" })).toBeVisible();
            expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Hello from Daniel.");
            await popup.getByRole("button", { name: "Helpful reply", exact: true }).click();
            await expect(popup.getByRole("button", { name: "Helpful reply", exact: true })).toHaveAttribute("aria-pressed", "true");
            await expect(popup.getByRole("button", { name: "Helpful reply", exact: true })).toBeFocused();
            for (const target of await popup.getByRole("button").all()) {
                const { width, height } = (await target.boundingBox())!;
                expect(Math.min(width, height), (await target.getAttribute("aria-label")) ?? "").toBeGreaterThanOrEqual(24);
            }
        });

        await test.step("a reply can be stopped and retried, and a broken stream ends without duplicated text", async () => {
            ai.plays.push({ chunks: ["Partial answer", " never shown"], pauseMs: 8000 });
            await send("A long question");
            await expect(popup.getByRole("log").getByText("Partial answer")).toBeVisible();
            await popup.getByRole("button", { name: "Stop reply" }).click();
            await expect(popup.getByRole("log").getByText("You stopped this reply.")).toBeVisible();
            ai.plays.push({ chunks: ["Complete answer."] });
            await popup.getByRole("button", { name: "Try again" }).click();
            await expect(composer).toBeFocused();
            await expect(popup.getByRole("log").getByText("Complete answer.")).toBeVisible();
            await expect(popup.getByRole("log").getByText("Partial answer", { exact: true })).toBeVisible();

            ai.plays.push({ chunks: ["First paragraph.\n\n", "Second paragraph.\n\n", "never"], dropAfter: 2 });
            await send("And the youth?");
            await expect(popup.getByRole("log").getByText("This reply was interrupted before it finished.")).toBeVisible();
            await expect(popup.getByRole("log").getByText(/Second paragraph\./)).toHaveCount(1);
            await expect(popup.getByRole("button", { name: "Try again" })).toBeVisible();
            await expectAccessible(page, { label: "assistant popup", colorSchemes: ["light", "dark"] });
        });

        await test.step("a message sent during a reply waits in the composer and goes once the reply ends", async () => {
            ai.plays.push({ chunks: ["The choir ", "sings first."], pauseMs: 2000 }, { chunks: ["Then the sermon."] });
            await send("What opens the Service?");
            await expect(popup.getByRole("log").getByText("The choir")).toBeVisible();
            await send("And what follows?");
            await expect(popup.getByText("Your message will be sent when Daniel finishes. Edit it to hold it.")).toBeVisible();
            await expect(composer).toHaveValue("And what follows?");
            await expect(popup.getByRole("log").getByText("Then the sermon.")).toBeVisible();
            await expect(composer).toHaveValue("");
            await expect(popup.getByRole("log").getByText("The choir sings first.")).toBeVisible();
            await expect(popup.getByRole("log").getByText("And what follows?")).toHaveCount(1);
        });

        await test.step("a reply goes on in its conversation while the Person writes in another", async () => {
            ai.plays.push({ chunks: ["The deacons ", "open ", "the doors."], pauseMs: 4000 }, { chunks: ["Ana sings."] });
            await send("Who opens the church?");
            const log = popup.getByRole("log");
            await expect(log.getByText("The deacons")).toBeVisible();
            await popup.getByRole("button", { name: "Conversations" }).click();
            await popup.getByRole("button", { name: "New conversation" }).click();
            await expect(log.getByText("Ask Daniel about")).toBeVisible();
            await expect(popup.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
            await send("Who sings the solo?");
            await expect(log.getByText("Ana sings.")).toBeVisible();
            await expect(log.getByText("The deacons")).toHaveCount(0);
            await popup.getByRole("button", { name: "Conversations" }).click();
            await popup.getByRole("button", { name: "What is on Sabbath?", exact: true }).click();
            await expect(log.getByText("The deacons open the doors.")).toBeVisible();
            await expect(log.getByText("Who opens the church?")).toHaveCount(1);
            await expect(log.getByText("Ana sings.")).toHaveCount(0);
        });

        await test.step("a message without a connection or over the limit comes back, beside what was typed since", async () => {
            const log = popup.getByRole("log");
            await administrator.context.setOffline(true);
            await send("Who opens on Sabbath?");
            await expect(page.getByText("Couldn’t reach Daniel. Try again in a moment.").first()).toBeVisible();
            await expect(composer).toHaveValue("Who opens on Sabbath?");
            await expect(log.getByText("Who opens on Sabbath?")).toHaveCount(0);
            await administrator.context.setOffline(false);

            let refuse = () => {};
            const refused = new Promise<void>((resolve) => (refuse = resolve));
            const messages = /\/conversations\/[^/]+\/messages$/;
            await page.route(messages, async (route) => {
                await refused;
                const error = { code: "AI_RATE_LIMITED", message: "Too many messages", details: { retryAfter: 1 } };
                await route.fulfill({ status: 429, json: { error } });
            });
            await composer.press("Enter");
            await expect(composer).toHaveValue("");
            await composer.fill("And who closes?");
            refuse();
            await expect(popup.getByText("This message was not sent:")).toBeVisible();
            await expect(composer).toHaveValue("And who closes?");
            await expect(log.getByText("Who opens on Sabbath?")).toHaveCount(0);
            await page.unroute(messages);
            await expectAccessible(page, { label: "assistant message not sent", colorSchemes: ["light", "dark"] });
            await popup.getByRole("button", { name: "Put it back" }).click();
            await expect(composer).toBeFocused();
            await expect(composer).toHaveValue("Who opens on Sabbath?\n\nAnd who closes?");
        });

        await test.step("each conversation keeps its draft until a reload, and nothing is stored on the device", async () => {
            const open = async (title: string) => {
                await popup.getByRole("button", { name: "Conversations" }).click();
                await popup.getByRole("button", { name: title, exact: true }).click();
            };
            await composer.fill("abc");
            // The caret stays where the person is writing
            await composer.press("ArrowLeft");
            await composer.pressSequentially("12");
            await expect(composer).toHaveValue("ab12c");
            await open("Who sings the solo?");
            await expect(composer).toHaveValue("");
            await composer.fill("xyz");
            await popup.getByRole("tab", { name: /^Tasks/ }).click();
            await popup.getByRole("tab", { name: "Chat" }).click();
            await expect(composer).toHaveValue("xyz");
            // A phone turned from side to side: the popup gives way to the full-screen chat
            await page.setViewportSize({ width: 390, height: 844 });
            await expect(popup).toHaveAttribute("aria-modal", "true");
            await expect(composer).toHaveValue("xyz");
            await page.setViewportSize({ width: 844, height: 390 });
            await expect(popup).toHaveAttribute("aria-modal", "false");
            await expect(composer).toHaveValue("xyz");
            await page.setViewportSize({ width: 1280, height: 800 });
            await popup.getByRole("button", { name: "Close", exact: true }).click();
            await launcher.click();
            await expect(composer).toHaveValue("xyz");
            await open("What is on Sabbath?");
            await expect(composer).toHaveValue("ab12c");

            const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
            expect(stored).not.toMatch(/ab12c|xyz/);
            await page.reload();
            await launcher.click();
            await expect(popup.getByRole("log").getByRole("article").first()).toBeVisible();
            await expect(composer).toHaveValue("");
        });

        await test.step("conversations are managed in the slide-over, and Esc closes the subview before the popup", async () => {
            const trigger = popup.getByRole("button", { name: "Conversations" });
            await trigger.click();
            const count = async () => (await (await api.get(conversations)).json()).pagination.total as number;
            const before = await count();
            await popup.getByRole("button", { name: "New conversation" }).dblclick();
            await expect(composer).toBeFocused();
            expect(await count()).toBe(before + 1);
            await trigger.click();
            // Esc in the rename form cancels the rename alone: the list stays open.
            await popup.getByRole("button", { name: "Rename New conversation" }).click();
            await popup.getByRole("textbox", { name: "Conversation title" }).press("Escape");
            await expect(popup.getByRole("textbox", { name: "Conversation title" })).toHaveCount(0);
            await expect(popup.getByRole("button", { name: "Rename New conversation" })).toBeFocused();
            await popup.getByRole("button", { name: "Rename New conversation" }).click();
            await popup.getByRole("textbox", { name: "Conversation title" }).fill("Youth retreat");
            await popup.getByRole("button", { name: "Save", exact: true }).click();
            await expect(popup.getByRole("button", { name: "Rename Youth retreat" })).toBeFocused();
            await popup.getByRole("button", { name: "Pin Youth retreat" }).dblclick();
            const unpin = popup.getByRole("button", { name: "Unpin Youth retreat" });
            await expect(unpin).toBeFocused();
            // Its name says what it does: "Unpin, pressed" would say the opposite
            await expect(unpin).not.toHaveAttribute("aria-pressed");
            await popup.getByRole("searchbox", { name: "Search conversations" }).fill("youth");
            await expect(popup.getByRole("button", { name: /^Delete / })).toHaveCount(1);
            await expectAccessible(page, { label: "assistant conversations", colorSchemes: ["light", "dark"] });
            await page.keyboard.press("Escape");
            await expect(trigger).toBeFocused();
            await expect(popup.getByRole("tab", { name: "Chat" })).toBeVisible();
            await page.keyboard.press("Escape");
            await expect(popup).toBeHidden();
            await expect(launcher).toBeFocused();

            await launcher.click();
            await popup.getByRole("button", { name: "Conversations" }).click();
            await popup.getByRole("button", { name: "Delete Youth retreat" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
            await expect(popup.getByRole("button", { name: "Delete Youth retreat" })).toBeFocused();
            await page.keyboard.press("Enter");
            await page.getByRole("alertdialog").getByRole("button", { name: "Delete conversation" }).click();
            await expect(page.getByText("Conversation deleted")).toBeVisible();
            await expect(popup.getByRole("button", { name: "Delete Youth retreat" })).toHaveCount(0);
            await expect(popup.locator("#assistant-conversations-title")).toBeFocused();
        });

        await test.step("a search leaves the open conversation alone, and a link to a deleted one says so beside the list", async () => {
            const kept = "Who sings the solo?";
            await popup.getByRole("button", { name: kept, exact: true }).click();
            const log = popup.getByRole("log", { name: `Messages in ${kept}` });
            await expect(log.getByText("Ana sings.")).toBeVisible();
            await popup.getByRole("button", { name: "Conversations" }).click();
            const search = popup.getByRole("searchbox", { name: "Search conversations" });
            await search.fill("sabbath");
            await expect(popup.getByRole("button", { name: kept, exact: true })).toHaveCount(0);
            await popup.getByRole("button", { name: "Back" }).click();
            await expect(log.getByText("Ana sings.")).toBeVisible();
            await popup.getByRole("button", { name: "Conversations" }).click();
            await expect(search).toHaveValue("");
            await expect(popup.getByRole("button", { name: kept, exact: true })).toBeVisible();

            const { id } = await (await api.post(conversations, { data: {} })).json();
            expect((await api.delete(`${conversations}/${id}`)).status()).toBe(204);
            await page.goto(`/${church.slug}/chat?assistantConversation=${id}`);
            await expect(page.getByText(/^This conversation is not available to you/)).toBeVisible();
            await expectAccessible(page, { label: "assistant conversation not available" });
            await page.getByRole("button", { name: "Conversations" }).click();
            await page.getByRole("button", { name: kept, exact: true }).click();
            await expect(page.getByRole("log").getByText("Ana sings.")).toBeVisible();
            await expect(page.getByText(/^This conversation is not available to you/)).toHaveCount(0);
        });

        await test.step("a contextual shortcut sends what is on screen, checked by the server", async () => {
            const name = "Choir " + Date.now();
            expect((await api.post(base + "/ministries", { data: { name } })).status()).toBe(201);
            await page.goto(`/${church.slug}/ministries`);
            const shortcut = page.getByRole("button", { name: "Ask Daniel" });
            // The page does not wait for what says whether the person may ask
            await whileTableWaits("assistantInstance", async () => {
                await page.getByRole("link", { name }).click();
                await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
                await expect(shortcut).toHaveCount(0);
            });
            await shortcut.click();
            await expect(popup.getByText("About this Ministry")).toBeVisible();
            await expect(composer).toBeFocused();
            ai.plays.push({ chunks: ["It meets on Fridays."] });
            await send("Who leads it?");
            await expect(popup.getByRole("log").getByText("It meets on Fridays.")).toBeVisible();
            expect(ai.turns().at(-1)!.messages![0]!.content).toContain(`Ministry on screen: ${name}`);
        });

        const churchLink = popup.getByRole("log").getByRole("link", { name: church.name });

        await test.step("a link in a reply opens its page and leaves the desktop popup open", async () => {
            ai.plays.push({ chunks: [], calls: [{ name: "church_attention", input: {} }] }, { chunks: ["Nothing urgent."] });
            await send("What needs attention?");
            await expect(popup.getByRole("log").getByText("Nothing urgent.")).toBeVisible();
            await churchLink.click();
            await expect(page).toHaveURL(`/${church.slug}`);
            await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            await expect(popup).toBeVisible();
        });

        await test.step("on mobile the popup is a full-screen modal dialog", async () => {
            await page.setViewportSize({ width: 390, height: 844 });
            await page.goto(`/${church.slug}`);
            await launcher.click();
            await expect(popup).toHaveAttribute("aria-modal", "true");
            await expect(composer).toBeFocused();
            // Once the opening animation settles
            await expect(async () => expect(await popup.boundingBox()).toMatchObject({ x: 0, y: 0, width: 390, height: 844 })).toPass();
            await expectAccessible(page, { label: "assistant on mobile", colorSchemes: ["light", "dark"] });
            await page.keyboard.press("Escape");
            await expect(popup).toBeHidden();
            await expect(launcher).toBeFocused();
        });

        await test.step("on mobile a link in a reply closes the chat and shows its page, the one already open too", async () => {
            for (const from of ["/people", ""]) {
                await page.goto(`/${church.slug}${from}`);
                await launcher.click();
                ai.plays.push(
                    { chunks: [], calls: [{ name: "church_attention", input: {} }] },
                    { chunks: [`Nothing to do, seen from ${from || "Home"}.`] },
                );
                await send("What needs attention now?");
                await expect(popup.getByRole("log").getByText(`Nothing to do, seen from ${from || "Home"}.`)).toBeVisible();
                await churchLink.last().click();
                await expect(popup).toBeHidden();
                await expect(page).toHaveURL(`/${church.slug}`);
                await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            }
        });

        await test.step("the dedicated page shares the same conversations", async () => {
            await page.setViewportSize({ width: 1280, height: 800 });
            await page.goto(`/${church.slug}`);
            // A reply streaming in the popup carries on, stoppable, on the page it opens.
            await launcher.click();
            ai.plays.push({ chunks: ["Still ", "streaming ", "here."], pauseMs: 1500 });
            await send("Keep going with the Sabbath schedule?");
            await expect(popup.getByRole("log").getByText("Still")).toBeVisible();
            await popup.getByRole("link", { name: "Open the full page" }).click();
            await expect(page.getByRole("heading", { level: 1, name: "Chat with assistant" })).toBeVisible();
            await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
            await expect(page.getByRole("log").getByText("Still streaming here.")).toBeVisible();

            await page.goto(`/${church.slug}`);
            await page.getByRole("link", { name: "Chat with assistant" }).click();
            await expect(page.getByRole("heading", { level: 1, name: "Chat with assistant" })).toBeVisible();
            await expect(launcher).toHaveCount(0);
            await expect(page.getByRole("log").getByText("Still streaming here.")).toBeVisible();
            ai.plays.push({ chunks: ["Same workspace."] });
            await page.getByRole("textbox", { name: "Message to Daniel" }).fill("Still there?");
            await page.getByRole("textbox", { name: "Message to Daniel" }).press("Enter");
            await expect(page.getByRole("log").getByText("Same workspace.")).toBeVisible();
            await expectAccessible(page, { label: "assistant page", colorSchemes: ["light", "dark"] });
        });

        await test.step("changing Church, or signing out and in as another person, never shows the count, the draft or the messages from before", async () => {
            /** Enables the assistant of a Church where this person has a Link, and accepts it. The Link's id. */
            const accept = async (person: APIRequestContext, slug: string) => {
                const access = (await (await person.get("/api/v1/me/assistant")).json()).data as { id: string; churchSlug: string }[];
                const id = access.find((row) => row.churchSlug === slug)!.id;
                expect((await person.patch(`/api/v1/me/assistant/${id}`, { data: { accepted: true } })).status()).toBe(200);
                return id;
            };
            const second = await createChurchRunBy(request, administrator);
            const secondPath = "/api/v1/churches/" + second.id;
            expect((await api.patch(secondPath, { data: { requireConsent: false } })).status()).toBe(200);
            const named = await api.patch(secondPath + "/assistant", {
                data: { enabled: true, name: "Esther", support: "help@example.org" },
            });
            expect(named.status()).toBe(200);
            await accept(api, second.slug);
            await linkToChurch(api, church, stranger);
            const strangerLink = await accept(stranger.context.request, church.slug);

            const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
            const tab = await context.newPage();
            // The first count is answered; those of the next Church and of the next person wait, to see what shows meanwhile
            let release = () => {};
            const held = new Promise<void>((resolve) => (release = resolve));
            await tab.route(/\/me\/assistant\/[^/]+\/(confirmations|tasks)\?/, async (route) => {
                const url = route.request().url();
                if (!url.includes(linkId)) await held;
                const total = url.includes("/tasks") ? 0 : url.includes(linkId) ? 5 : url.includes(strangerLink) ? 2 : 3;
                await route.fulfill({ json: { data: [], pagination: { page: 1, pageSize: 50, total } } }).catch(() => undefined);
            });
            const signIn = async ({ email, password }: { email: string; password: string }) => {
                await tab.getByLabel("Email").fill(email);
                await tab.getByLabel("Password").fill(password);
                await tab.getByRole("button", { name: "Sign in" }).click();
                await expect(tab.getByRole("button", { name: "User menu" })).toBeVisible();
            };
            const switchTo = async (name: string) => {
                await tab.getByRole("button", { name: /^Switch Church/ }).click();
                await tab.getByRole("menuitem", { name }).click();
            };
            /** From now on, keeps every name the launcher gets and all the log shows, for however short a time. A reload would lose it. */
            const watch = () =>
                tab.evaluate(() => {
                    const names: string[] = [];
                    const logs: string[] = [];
                    Object.assign(window, { launcherNames: names, logTexts: logs });
                    new MutationObserver(() => {
                        for (const button of document.querySelectorAll("button[aria-label]"))
                            names.push(button.getAttribute("aria-label")!);
                        for (const log of document.querySelectorAll("[role=log]")) logs.push(log.textContent);
                    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-label"] });
                });
            const seen = () => tab.evaluate(() => (window as unknown as { launcherNames: string[] }).launcherNames);
            const logged = () => tab.evaluate(() => (window as unknown as { logTexts: string[] }).logTexts.join("\n"));
            const named5 = "Open the Daniel AI assistant, 5 items await you";

            await tab.goto("/sign-in");
            await signIn(administrator.user);
            await switchTo(church.name);
            await expect(tab.getByRole("button", { name: named5 })).toBeVisible();
            /** Opens the chat, which starts with nothing written, and leaves something written in it. */
            const draft = async (name: string, shows: RegExp) => {
                await tab.getByRole("button", { name: new RegExp(`^Open the ${name} AI assistant`) }).click();
                await expect(tab.getByRole("log")).toContainText(shows);
                const field = tab.getByRole("textbox", { name: `Message to ${name}` });
                await expect(field).toHaveValue("");
                await field.fill("Ana asked me something private");
                await tab.getByRole("button", { name: "Close", exact: true }).click();
            };
            // What this person last talked about in this Church
            const own = /Still there\?/;
            await draft("Daniel", own);
            await watch();
            await switchTo(second.name);
            await expect(tab.getByRole("button", { name: "Open the Esther AI assistant", exact: true })).toBeVisible();
            expect((await seen()).filter((name) => name.includes("Esther") && name.includes("await"))).toEqual([]);

            await draft("Esther", /^Ask Esther about/);
            expect(await logged()).toContain("Ask Esther about");
            expect(await logged()).not.toMatch(own);
            await switchTo(church.name);
            await expect(tab.getByRole("button", { name: named5 })).toBeVisible();
            await draft("Daniel", own);
            await tab.getByRole("button", { name: "User menu" }).click();
            await tab.getByRole("menuitem", { name: "Sign out" }).click();
            await tab.getByRole("alertdialog").getByRole("button", { name: "Sign out" }).click();
            await expect(tab).toHaveURL("/sign-in");
            await watch();
            // Their only Church opens by itself
            await signIn(stranger.user);
            await expect(tab.getByRole("button", { name: "Open the Daniel AI assistant", exact: true })).toBeVisible();
            release();
            await expect(tab.getByRole("button", { name: "Open the Daniel AI assistant, 2 items await you" })).toBeVisible();
            expect(await seen()).toContain("Open the Daniel AI assistant, 2 items await you");
            expect((await seen()).filter((name) => name.includes("5 items"))).toEqual([]);
            await draft("Daniel", /^Ask Daniel about/);
            expect(await logged()).not.toMatch(own);
            await context.close();
        });
    } finally {
        ai.close();
        await administrator.context.close();
        await stranger.context.close();
        await request.patch(path, { data: { op: "remove", id: model } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test("a long conversation is read back while a reply arrives, and nothing of the chat covers the page", async ({
    request,
    browser,
    baseURL,
}) => {
    test.setTimeout(180000);
    const ai = await startFakeAI();
    const original = await (await request.get(path)).json();
    const model = "read" + Date.now();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        for (const data of [
            { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url },
            { op: "probe", id: model, check: "conversation", acceptCharges: true },
            { op: "probe", id: model, check: "tools", acceptCharges: true },
            { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        const api = administrator.context.request;
        const base = "/api/v1/churches/" + church.id;
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        expect((await api.patch(base + "/assistant", { data: { enabled: true, name: "Daniel" } })).status()).toBe(200);
        const linkId = (await (await api.get("/api/v1/me/assistant")).json()).data[0].id as string;
        expect((await api.patch(`/api/v1/me/assistant/${linkId}`, { data: { accepted: true } })).status()).toBe(200);
        const conversations = `/api/v1/me/assistant/${linkId}/conversations`;
        const { id } = await (await api.post(conversations, { data: { title: "Choir" } })).json();
        await promisify(execFile)(process.execPath, [
            "--env-file-if-exists=.env",
            "--import",
            "tsx",
            "tests/e2e/setup/long-conversation.ts",
            id,
        ]);

        const page = await administrator.context.newPage();
        const launcher = page.getByRole("button", { name: /^Open the Daniel AI assistant/ });
        const popup = page.getByRole("dialog", { name: "Daniel AI assistant" });
        const composer = popup.getByRole("textbox", { name: "Message to Daniel" });
        const log = popup.getByRole("log");
        const latest = popup.getByRole("button", { name: "Go to the latest" });
        const send = async (text: string) => {
            await composer.fill(text);
            await composer.press("Enter");
        };
        /** How far the log is from its end, and from its start */
        const place = () =>
            log.evaluate(({ scrollTop, scrollHeight, clientHeight }) => ({
                below: scrollHeight - clientHeight - scrollTop,
                above: scrollTop,
            }));
        const atEnd = () => expect.poll(async () => (await place()).below).toBeLessThan(5);
        const wheel = async (by: number) => {
            await log.hover();
            await page.mouse.wheel(0, by);
        };
        /** A reply of ten lines at a time, `pauseMs` apart */
        const slowReply = (name: string, pauseMs: number) =>
            ai.plays.push({
                chunks: Array.from({ length: 6 }, (_, n) => `${name} part ${n + 1}.` + "\nand so on".repeat(9) + "\n"),
                pauseMs,
            });
        const bottomOf = async (part: Locator) => {
            const box = (await part.boundingBox())!;
            return box.y + box.height;
        };

        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(`/${church.slug}?assistantConversation=${id}`);
        await launcher.click();
        await expect(log.getByText("Message 250.")).toBeInViewport();

        await test.step("the log follows a reply, stays where the reader goes back to, and goes to the end when asked", async () => {
            slowReply("First", 1500);
            await send("Tell me about the choir");
            await expect(log.getByText("First part 2.")).toBeVisible();
            await atEnd();
            await wheel(-500);
            await expect.poll(async () => (await place()).below).toBeGreaterThan(300);
            const { above } = await place();
            await expect(log.getByText("First part 5.")).toBeVisible();
            expect(Math.abs((await place()).above - above)).toBeLessThan(5);
            await expect(latest).toBeVisible();
            await latest.click();
            await atEnd();
            await expect(latest).toHaveCount(0);
            await expect(log).toBeFocused();
            await expect(log.getByText("First part 6.")).toBeVisible();
            await atEnd();
            await expect(popup.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
        });

        await test.step("sending goes to the end, and a double click on Send does not stop the reply", async () => {
            await wheel(-900);
            await expect(latest).toBeVisible();
            slowReply("Second", 400);
            await composer.fill("And the youth?");
            await popup.getByRole("button", { name: "Send message" }).dblclick();
            await atEnd();
            await expect(log.getByText("Second part 6.")).toBeVisible();
            await atEnd();
            await expect(log.getByText("You stopped this reply.")).toHaveCount(0);
        });

        await test.step("at its ends the log leaves the page behind it where it is", async () => {
            await page.addStyleTag({ content: "main { min-height: 3000px }" });
            await wheel(3000);
            await wheel(3000);
            await atEnd();
            // Turned over the page, the wheel moves it by just that much: nothing had moved it before
            await page.mouse.move(400, 400);
            await page.mouse.wheel(0, 100);
            await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
            await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(100);
        });

        await test.step("a long address wraps inside its bubble", async () => {
            ai.plays.push({ chunks: ["https://example.org/" + "choirrehearsals".repeat(20)] });
            await send("Where is it?");
            await expect(log.getByText(/choirrehearsals/)).toBeVisible();
            expect(await log.evaluate(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)).toBe(0);
        });

        await test.step("earlier messages arrive above the one being read, back to the first, each with its date", async () => {
            const earlier = popup.getByRole("button", { name: "Show earlier messages" });
            for (const [from, next] of [
                [157, 57],
                [57, 1],
            ] as const) {
                // The last reply still moves the oldest ones out when the messages are read again after it
                const oldest = log.getByRole("article").first();
                await expect(oldest).toContainText(`Message ${from}.`);
                await oldest.scrollIntoViewIfNeeded();
                await earlier.scrollIntoViewIfNeeded();
                const text = (await oldest.innerText()).match(/Message \d+\./)![0];
                expect(text).toBe(`Message ${from}.`);
                const before = (await log.getByText(text).boundingBox())!.y;
                await earlier.click();
                await expect(log.getByText(new RegExp(`^Message ${next}\\.`))).toBeAttached();
                expect(Math.abs((await log.getByText(text).boundingBox())!.y - before)).toBeLessThan(3);
            }
            await expect(earlier).toHaveCount(0);
            const first = log.getByRole("article", { name: "You · Apr 3, 2026, 8:00 AM" });
            await first.scrollIntoViewIfNeeded();
            await expect(first).toContainText("Message 1.");
            await expect(log.getByText(/^Message \d+\./)).toHaveCount(250);
            await expectAccessible(page, { label: "assistant long conversation", colorSchemes: ["light", "dark"] });
        });

        await test.step("the list goes past 100 conversations", async () => {
            await popup.getByRole("button", { name: "Conversations" }).click();
            await expect(popup.getByRole("button", { name: "Older 99", exact: true })).toBeAttached();
            await popup.getByRole("button", { name: "Show more conversations" }).click();
            await expect(popup.getByRole("button", { name: "Older 100", exact: true })).toBeFocused();
            await popup.getByRole("button", { name: "Older 104", exact: true }).click();
            await expect(popup.getByRole("log", { name: "Messages in Older 104" })).toBeVisible();
        });

        await test.step("a reply that ends with the chat closed is told, and on a phone the open chat does not silence it", async () => {
            const region = page.locator('[aria-live="polite"]').filter({ hasText: "Daniel finished the reply." });
            ai.plays.push({ chunks: ["Yes, ", "they do."], pauseMs: 1500 });
            await send("What does the choir sing on Sabbath?");
            await expect(log.getByText("Yes,")).toBeVisible();
            await popup.getByRole("button", { name: "Close", exact: true }).click();
            await expect(region).toBeAttached();

            await page.setViewportSize({ width: 390, height: 844 });
            await page.goto(`/${church.slug}`);
            await launcher.click();
            await expect(composer).toBeFocused();
            ai.plays.push({ chunks: ["Every Sabbath."] });
            await send("Who sings on Sabbath?");
            await expect(region).toBeAttached();
            expect(await region.evaluate((element) => !!element.closest('[aria-hidden="true"], [inert]'))).toBe(false);
        });

        await test.step("the full-screen chat fits a small window and one zoomed to 200%", async () => {
            for (const [width, height] of [
                [390, 500],
                [640, 360],
            ] as const) {
                await page.setViewportSize({ width, height });
                await expect(async () => expect(await popup.boundingBox()).toMatchObject({ x: 0, y: 0, width, height })).toPass();
                await expect(composer).toBeInViewport({ ratio: 1 });
                await expect(popup.getByRole("button", { name: "Close", exact: true })).toBeInViewport({ ratio: 1 });
                expect(await popup.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
            }
            await page.setViewportSize({ width: 390, height: 844 });
        });

        await test.step("neither the launcher nor a toast covers the end of a page, or the field of the chat", async () => {
            // A toast at the bottom would be over the field
            await popup.getByRole("button", { name: "Conversations" }).click();
            await popup.getByRole("button", { name: "Delete Older 1", exact: true }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Delete conversation" }).click();
            const toast = page.getByRole("listitem").filter({ hasText: "Conversation deleted" });
            await expect(toast).toBeVisible();
            expect(await bottomOf(toast)).toBeLessThan(300);
            await popup.getByRole("button", { name: "Close", exact: true }).click();
            for (const [width, height] of [
                [390, 844],
                [1280, 500],
            ] as const) {
                await page.setViewportSize({ width, height });
                await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
                const last = page.locator('[data-slot="welcome-phrase"]');
                await expect(last).toBeInViewport();
                expect(await bottomOf(last)).toBeLessThanOrEqual((await launcher.boundingBox())!.y);
            }
        });
    } finally {
        ai.close();
        await administrator.context.close();
        await request.patch(path, { data: { op: "remove", id: model } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test("The assistant reads and acts through permission-scoped tools, with rich results in the chat and the API", async ({
    request,
    browser,
    baseURL,
}) => {
    test.setTimeout(240000);
    const ai = await startFakeAI();
    const original = await (await request.get(path)).json();
    const model = "tools" + Date.now();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!, {}, "Mia Member");
    try {
        for (const data of [
            { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url, context: 65536 },
            { op: "probe", id: model, check: "conversation", acceptCharges: true },
            { op: "probe", id: model, check: "tools", acceptCharges: true },
            { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        const api = administrator.context.request;
        const base = "/api/v1/churches/" + church.id;
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        expect((await api.patch(base + "/assistant", { data: { enabled: true, name: "Daniel" } })).status()).toBe(200);
        const memberId = await linkToChurch(api, church, member);
        const sound = await (await api.post(base + "/ministries", { data: { name: "Sound " + Date.now() } })).json();
        const desk = await (
            await api.post(`${base}/ministries/${sound.id}/positions`, { data: { name: "Desk", defaultCoverage: 2 } })
        ).json();
        expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId: memberId } })).status()).toBe(201);
        const month = "2028-12";
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Divine Service",
                    localDate: `${month}-09`,
                    startTime: "10:30",
                    endTime: "12:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId: desk.id }] }],
                },
            })
        ).json();
        const accept = async (context: typeof api) => {
            const linkId = (await (await context.get("/api/v1/me/assistant")).json()).data[0].id as string;
            expect((await context.patch(`/api/v1/me/assistant/${linkId}`, { data: { accepted: true } })).status()).toBe(200);
            return `/api/v1/me/assistant/${linkId}/conversations`;
        };
        await accept(api);
        const memberConversations = await accept(member.context.request);

        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}`);
        const launcher = page.getByRole("button", { name: "Daniel AI" });
        const popup = page.getByRole("dialog", { name: "Daniel" });
        const composer = popup.getByRole("textbox", { name: "Message to Daniel" });
        const log = popup.getByRole("log");
        const send = async (text: string) => {
            await composer.fill(text);
            await composer.press("Enter");
        };
        await launcher.click();

        await test.step("asking for Schedules and Services shows a table and a calendar", async () => {
            ai.plays.push({
                chunks: [],
                calls: [
                    { name: "schedules", input: { month } },
                    { name: "services", input: { month } },
                ],
            });
            ai.plays.push({ chunks: ["December has one Service so far."] });
            await send("Which Schedules and Services are there in December 2028?");
            await expect(log.getByText("December has one Service so far.")).toBeVisible();
            const table = log.getByRole("table", { name: "Schedules of December 2028" });
            await expect(table.getByRole("row", { name: /Divine Service/ })).toContainText("Not started");
            await expect(log.getByRole("table", { name: /Services of December 2028/ })).toBeVisible();
            await expect(log.getByText("Sat, Dec 9 · 10:30 AM")).toBeVisible();
        });

        await test.step("creating and auto-filling a Draft Schedule reports what is left unfilled", async () => {
            ai.plays.push({
                chunks: [],
                calls: [
                    {
                        name: "auto_fill_drafts",
                        input: { request: "fill the Sound Drafts for December 2028", month, ministryId: sound.id, apply: true },
                    },
                ],
            });
            ai.plays.push({ chunks: ["Done: one Desk vacancy is left."] });
            await send("Please fill the Sound Drafts for December 2028");
            await expect(log.getByText("Done: one Desk vacancy is left.")).toBeVisible();
            await expect(log.getByRole("table", { name: "1 Assignment added to the Drafts of December 2028" })).toContainText("Mia Member");
            await expect(log.getByRole("table", { name: "1 vacancy left unfilled" })).toBeVisible();
            const schedule = await (await api.get(`${base}/schedules/${service.id}/${sound.id}`)).json();
            expect(schedule.status).toBe("draft");
        });

        await test.step("an explicit Unavailability is recorded at once", async () => {
            ai.plays.push({
                chunks: [],
                calls: [
                    {
                        name: "record_my_unavailability",
                        input: { request: "mark me unavailable on December 16, 2028", startDate: `${month}-16` },
                    },
                ],
            });
            ai.plays.push({ chunks: ["You are marked unavailable on December 16."] });
            await send("Mark me unavailable on December 16, 2028");
            await expect(log.getByRole("table", { name: "Unavailability recorded" })).toContainText("All day");
            const mine = (await (await api.get("/api/v1/me/unavailabilities")).json()).data;
            expect(mine.map((u: { startDate: string }) => u.startDate)).toContain(`${month}-16`);
        });

        await test.step("a Report comes as a chart with authorized downloads", async () => {
            ai.plays.push({ chunks: [], calls: [{ name: "participation_report", input: { from: `${month}-01`, to: `${month}-31` } }] });
            ai.plays.push({ chunks: ["Here is December's participation."] });
            await send("How is participation in December 2028?");
            await expect(log.getByRole("heading", { name: /Participation from .* · Assignments served/ })).toBeVisible();
            const download = page.waitForEvent("download");
            await log.getByRole("button", { name: "Download PDF" }).click();
            expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
            await expectAccessible(page, { label: "assistant rich results", colorSchemes: ["light", "dark"] });
        });

        await test.step("the API streams blocks and keeps them; a member is denied what their role does not allow", async () => {
            const memberApi = member.context.request;
            const conversation = await (await memberApi.post(memberConversations, { data: {} })).json();
            const messages = `${memberConversations}/${conversation.id}/messages`;
            ai.plays.push({
                chunks: [],
                calls: [
                    { name: "auto_fill_drafts", input: { request: "fill the Sound Drafts", month, ministryId: sound.id, apply: true } },
                ],
            });
            ai.plays.push({ chunks: ["I can't do that for you."] });
            const denied = await memberApi.post(messages, { data: { content: "Please fill the Sound Drafts for December 2028" } });
            expect(denied.status()).toBe(200);
            expect(
                ai
                    .turns()
                    .at(-2)!
                    .tools!.map((t) => t.function.name),
            ).not.toContain("auto_fill_drafts");
            expect(ai.toolResults().at(-1)).toContain("AI_TOOL_UNAVAILABLE");

            ai.plays.push({ chunks: [], calls: [{ name: "my_assignments", input: {} }] });
            ai.plays.push({ chunks: ["Your Assignments."] });
            const sent = await memberApi.post(messages, { data: { content: "What are my Assignments?" } });
            const events = await sent.text();
            expect(events).toMatch(/event: block\ndata: .*"type":"calendar","title":"Your upcoming Assignments"/);
            const stored = (await (await memberApi.get(messages)).json()).data;
            expect(stored[0].blocks).toEqual([expect.objectContaining({ type: "calendar", title: "Your upcoming Assignments" })]);
        });

        await test.step("a multi-step task finishes politely while the composer keeps focus", async () => {
            const draft = await (
                await api.post(base + "/services", {
                    data: {
                        name: "Evening Service",
                        localDate: month + "-23",
                        startTime: "18:30",
                        endTime: "19:30",
                        endsNextDay: false,
                        ministries: [{ ministryId: sound.id, positions: [{ positionId: desk.id }] }],
                    },
                })
            ).json();
            const content = "List ministries and assign Mia to the Sound Draft for the Evening Service";
            ai.plays.push(
                {
                    chunks: [],
                    calls: [
                        { name: "ministries", input: {} },
                        {
                            name: "assign_in_draft",
                            input: { request: content, serviceId: draft.id, ministryId: sound.id, personId: memberId, positionId: desk.id },
                        },
                    ],
                },
                { chunks: ["Planning finished."] },
            );
            await composer.fill(content);
            await popup.getByRole("button", { name: "Run in background" }).click();
            await expect(log.getByText(/I started a background task/)).toBeVisible();
            await composer.fill("Another question");
            await expect(page.locator('[aria-live="polite"]').filter({ hasText: "Task completed" })).toBeAttached({ timeout: 30000 });
            await expect(composer).toBeFocused();
            await expect(composer).toHaveValue("Another question");
            await popup.getByRole("button", { name: "View", exact: true }).click();
            await expect(popup.getByRole("heading", { name: "Tasks and confirmations" })).toBeFocused();
            await expect(popup.getByText("Planning finished.")).toBeVisible();
            await expectAccessible(page, { label: "assistant tasks", colorSchemes: ["light", "dark"] });
            await popup.getByRole("button", { name: "Discard untouched Drafts" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Discard untouched Drafts" }).click();
            await expect.poll(async () => (await (await api.get(base + "/schedules/" + draft.id + "/" + sound.id)).json()).id).toBeNull();
        });

        await test.step("private tasks survive deletion by choice, and support pause, correction and cancellation", async () => {
            const conversations = await accept(api);
            const tasks = conversations.replace("/conversations", "/tasks");
            const start = async (title: string) => {
                const conversation = await (await api.post(conversations, { data: { title } })).json();
                const path = conversations + "/" + conversation.id;
                ai.plays.push({ chunks: [], calls: Array.from({ length: 5 }, () => ({ name: "ministries", input: {} })) });
                expect(
                    (await api.post(path + "/messages", { data: { content: "Show our Church ministries", background: true } })).status(),
                ).toBe(200);
                const id = (await (await api.get(tasks)).json()).data[0].id;
                const url = tasks + "/" + id;
                expect((await api.post(url, { data: { action: "pause" } })).status()).toBe(200);
                return { url, path };
            };
            const { url, path: origin } = await start("Private planning");
            expect((await api.delete(origin + "?keepTasks=unknown")).status()).toBe(400);
            expect((await api.delete(origin)).status()).toBe(409);
            expect((await member.context.request.get(url)).status()).toBe(404);
            expect((await api.post(url, { data: { action: "unknown" } })).status()).toBe(400);
            await page.reload();
            await launcher.click();
            await popup.getByRole("tab", { name: "Tasks (1)" }).waitFor();
            await popup.getByRole("button", { name: "Conversations", exact: true }).click();
            await popup.getByRole("button", { name: "Delete Private planning" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Keep tasks" }).click();
            await expect(composer).toBeFocused();
            await popup.getByRole("tab", { name: /Tasks/ }).click();
            const card = popup.getByRole("article").filter({ hasText: "Private planning" });
            await expect(card).toContainText("Conversation deleted");
            await card.getByRole("textbox").fill("Show March Services instead");
            await card.getByRole("button", { name: "Correct task" }).click();
            await expect(card.getByText("Review the revised plan")).toBeFocused();
            ai.plays.push({ chunks: [], calls: Array.from({ length: 5 }, () => ({ name: "ministries", input: {} })) });
            await card.getByRole("button", { name: "Resume" }).click();
            await card.getByRole("button", { name: "Pause" }).click();
            await expect(card.getByRole("button", { name: "Resume" })).toBeFocused();
            await card.getByRole("button", { name: "Cancel task" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Cancel task" }).click();
            await expect(card.getByText("Cancelled.")).toBeFocused();
            const another = await start("Other planning");
            await page.reload();
            await launcher.click();
            await popup.getByRole("tab", { name: "Tasks (1)" }).waitFor();
            await popup.getByRole("button", { name: "Conversations", exact: true }).click();
            await popup.getByRole("button", { name: "Delete Other planning" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Cancel tasks" }).click();
            await expect(composer).toBeFocused();
            expect((await api.get(another.path)).status()).toBe(404);
            expect((await (await api.get(another.url)).json()).status).toBe("cancelled");
        });
    } finally {
        ai.close();
        await administrator.context.close();
        await member.context.close();
        await request.patch(path, { data: { op: "remove", id: model } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test("Instance administrators keep the official guides current, and the assistant explains how-to questions from them", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    test.setTimeout(240000);
    const guides = "/api/v1/instance/ai/guides";
    const refresh = guides + "/refresh";
    const guest = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    expect((await guest.get(guides)).status()).toBe(401);
    expect((await guest.post(refresh)).status()).toBe(401);
    await guest.dispose();
    const outsider = await newUserContext(browser, baseURL!);
    expect((await outsider.context.request.get(guides)).status()).toBe(403);
    expect((await outsider.context.request.post(refresh)).status()).toBe(403);
    await outsider.context.close();

    const docs = await startFakeDocs();
    const ai = await startFakeAI();
    const original = await (await request.get(path)).json();
    const model = "guides" + Date.now();
    const admin = await newInstanceAdministrator(request, browser, baseURL!);
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        await test.step("the Instance administrator refreshes the cache and reads its status per language", async () => {
            const page = await admin.context.newPage();
            const key = await createReadKey(page, "Guides key");
            const machine = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
            expect((await machine.get(guides, { headers: { "x-api-key": key } })).status()).toBe(403);
            await machine.dispose();
            await page.goto("/churches/ai");
            const card = page.locator("[data-slot='card']", { has: page.getByText("Official documentation", { exact: true }) });
            await card.getByRole("button", { name: "Refresh guides" }).click();
            await expect(page.getByText("Refresh started.", { exact: false })).toBeVisible();
            await expect
                .poll(async () => (await (await admin.context.request.get(guides)).json()).languages, { timeout: 60000 })
                .toEqual(
                    ["en", "pt-BR", "es-419"].map((locale) =>
                        expect.objectContaining({ locale, release: version, compatible: true, guides: 2, result: "synced", error: null }),
                    ),
                );
            await expect(card.getByRole("row", { name: /English/ })).toContainText("Synchronized");
            await expectAccessible(page, { label: "official guides", colorSchemes: ["light", "dark"] });
            // Documentation requests carry nothing about anyone.
            expect(docs.requests.length).toBeGreaterThan(0);
            for (const { headers } of docs.requests) {
                expect(headers.cookie).toBeUndefined();
                expect(headers.authorization).toBeUndefined();
            }
            const status = await admin.context.request.post(refresh);
            expect(status.status()).toBe(202);
            expect((await status.json()).installedRelease).toBe(version);
        });

        await test.step("a how-to question is explained from the guide, with its link, and nothing is recorded", async () => {
            for (const data of [
                { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url, context: 65536 },
                { op: "probe", id: model, check: "conversation", acceptCharges: true },
                { op: "probe", id: model, check: "tools", acceptCharges: true },
                { op: "configure", enabled: true, localOnly: true, primary: model, routes: {} },
            ])
                expect((await request.patch(path, { data })).status()).toBe(200);
            const api = administrator.context.request;
            const base = "/api/v1/churches/" + church.id;
            expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
            expect((await api.patch(base + "/assistant", { data: { enabled: true, name: "Daniel" } })).status()).toBe(200);
            const linkId = (await (await api.get("/api/v1/me/assistant")).json()).data[0].id as string;
            expect((await api.patch(`/api/v1/me/assistant/${linkId}`, { data: { accepted: true } })).status()).toBe(200);

            const page = await administrator.context.newPage();
            await page.goto(`/${church.slug}`);
            await page.getByRole("button", { name: "Daniel AI" }).click();
            const popup = page.getByRole("dialog", { name: "Daniel" });
            ai.plays.push(
                { chunks: [], calls: [{ name: "official_guides", input: { query: "record unavailability" } }] },
                { chunks: ["Open My unavailability, choose the dates and save. Shall I record it for you?"] },
            );
            const composer = popup.getByRole("textbox", { name: "Message to Daniel" });
            await composer.fill("How do I record unavailability?");
            await composer.press("Enter");
            const log = popup.getByRole("log");
            await expect(log).toContainText("Shall I record it for you?");
            await expect(log.getByRole("heading", { name: "Official guides" })).toBeVisible();
            const link = log.getByRole("link", { name: /Record unavailability/ });
            await expect(link).toHaveAttribute("href", `${docs.origin}/en/docs/unavailability`);
            await expect(link).toHaveAttribute("target", "_blank");
            expect(ai.toolResults().at(-1)).toContain(`${docs.origin}/en/docs/unavailability`);
            await expectAccessible(page, { label: "guide citation", colorSchemes: ["light", "dark"] });

            const conversations = await (await api.get(`/api/v1/me/assistant/${linkId}/conversations`)).json();
            const messages = await (
                await api.get(`/api/v1/me/assistant/${linkId}/conversations/${conversations.data[0].id}/messages`)
            ).json();
            expect(messages.data.flatMap((m: { blocks: { type: string }[] }) => m.blocks)).toEqual([
                expect.objectContaining({
                    type: "sources",
                    items: [expect.objectContaining({ url: `${docs.origin}/en/docs/unavailability` })],
                }),
            ]);
            expect((await (await api.get("/api/v1/me/unavailabilities")).json()).data).toEqual([]);
        });
    } finally {
        ai.close();
        docs.close();
        await admin.context.close();
        await administrator.context.close();
        await request.patch(path, { data: { op: "remove", id: model } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test("Churches choose how the assistant confirms actions, which run only once approved in the chat, in Tasks or in Advenia", async ({
    request,
    browser,
    baseURL,
}) => {
    test.setTimeout(300000);
    const ai = await startFakeAI();
    const original = await (await request.get(path)).json();
    const model = "confirm" + Date.now();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const member = await newUserContext(browser, baseURL!, {}, "Mia Member");
    try {
        for (const data of [
            { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url, context: 65536 },
            { op: "probe", id: model, check: "conversation", acceptCharges: true },
            { op: "probe", id: model, check: "tools", acceptCharges: true },
            { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        const api = administrator.context.request;
        const base = "/api/v1/churches/" + church.id;
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        expect((await api.patch(base + "/assistant", { data: { enabled: true, name: "Daniel" } })).status()).toBe(200);
        const memberId = await linkToChurch(api, church, member);
        const sound = await (await api.post(base + "/ministries", { data: { name: "Sound " + Date.now() } })).json();
        const desk = await (
            await api.post(`${base}/ministries/${sound.id}/positions`, { data: { name: "Desk", defaultCoverage: 2 } })
        ).json();
        const persons = (await (await api.get(`${base}/persons`)).json()).data as { id: string; name: string }[];
        const lead = persons.find((p) => p.id !== memberId)!;
        for (const personId of [memberId, lead.id])
            expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId } })).status()).toBe(201);
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Divine Service",
                    localDate: "2029-01-13",
                    startTime: "10:30",
                    endTime: "12:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId: desk.id }] }],
                },
            })
        ).json();
        const schedule = `${base}/schedules/${service.id}/${sound.id}`;
        const assign = async (personId: string) =>
            expect((await api.post(`${schedule}/assignments`, { data: { personId, positionId: desk.id } })).status()).toBe(201);
        const linkId = (await (await api.get("/api/v1/me/assistant")).json()).data[0].id as string;
        expect((await api.patch(`/api/v1/me/assistant/${linkId}`, { data: { accepted: true } })).status()).toBe(200);
        const confirmations = `/api/v1/me/assistant/${linkId}/confirmations`;

        const page = await administrator.context.newPage();
        const popup = page.getByRole("dialog", { name: "Daniel" });
        const composer = popup.getByRole("textbox", { name: "Message to Daniel" });
        const log = popup.getByRole("log");
        /** Asks for an action: the model proposes it, then answers in words. */
        const ask = async (text: string, call: { name: string; input: object }, reply: string) => {
            ai.plays.push({ chunks: [], calls: [{ name: call.name, input: { request: text, ...call.input } }] });
            ai.plays.push({ chunks: [reply] });
            await composer.fill(text);
            await composer.press("Enter");
            await expect(log.getByText(reply)).toBeVisible();
        };
        const publish = { name: "publish_schedule", input: { serviceId: service.id, ministryId: sound.id } };

        await test.step("administrators change a confirmation and restore the defaults", async () => {
            await page.goto(`/${church.slug}/assistant`);
            const policies = page.getByRole("heading", { name: "Assistant confirmations" });
            await expect(policies).toBeVisible();
            await page.getByRole("combobox", { name: "Publish a Schedule" }).click();
            await page.getByRole("option", { name: "Confirm in Advenia, signed in" }).click();
            await expect(page.getByText("Always confirmed in Advenia, signed in.").first()).toBeVisible();
            await page.getByRole("textbox", { name: "Confirmations wait (minutes)" }).fill("30");
            await page.getByRole("button", { name: "Save confirmations" }).click();
            await expect
                .poll(async () => await (await api.get(base + "/assistant")).json())
                .toMatchObject({ policies: { publish_schedule: "authenticated" }, confirmationMinutes: 30 });
            await page.mouse.move(0, 0);
            await expectAccessible(page, { label: "assistant confirmation policies", colorSchemes: ["light", "dark"] });

            await page.getByRole("button", { name: "Restore defaults" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Restore defaults" }).click();
            await expect
                .poll(async () => await (await api.get(base + "/assistant")).json())
                .toMatchObject({ policies: {}, confirmationMinutes: 15 });
            await page.reload();
            await expect(page.getByRole("combobox", { name: "Publish a Schedule" })).toContainText("Confirm in the conversation");
        });

        await page.goto(`/${church.slug}`);
        await page.getByRole("button", { name: "Daniel AI" }).click();

        await test.step("a Draft changed before approval is not published: an alert points to the refreshed request", async () => {
            await assign(memberId);
            await ask("Please publish the Sound Schedule of January 13, 2029", publish, "It awaits your approval.");
            const card = log.getByRole("region", { name: /^Publish the Schedule: Sound/ });
            await expect(card).toContainText("Mia Member");
            await expect(card.getByRole("button", { name: "Approve" })).toBeVisible();
            expect(ai.toolResults().at(-1)).toContain("Nothing has changed yet");
            await assign(lead.id);
            const alert = card.first().getByRole("alert");
            await expect(alert).toContainText("has changed since it was proposed", { timeout: 30000 });
            await expect(popup.getByRole("tab", { name: "Tasks (2)" })).toBeVisible();
            await alert.getByRole("button", { name: "Review the updated summary" }).click();
            const refreshed = card.last();
            await expect(refreshed).toBeFocused();
            await expect(refreshed).toContainText(lead.name);
            await page.mouse.move(0, 0);
            await expectAccessible(page, { label: "assistant invalidated confirmation", colorSchemes: ["light", "dark"] });
            await refreshed.getByRole("button", { name: "Reject" }).click();
            await expect(refreshed).toContainText("Rejected");
            await expect(refreshed).toBeFocused();
            // Its toast leaves before the next rejection shows the same one (and never while the pointer is over it)
            const toast = page.getByText("Rejected: nothing was changed.");
            await expect(toast).toBeVisible();
            await page.mouse.move(0, 0);
            await expect(toast).toHaveCount(0);
            expect((await (await api.get(schedule)).json()).status).toBe("draft");
        });

        await test.step("approving in the conversation publishes it once and answers there", async () => {
            await ask("Now publish the Sound Schedule of January 13, 2029", publish, "Approve it when ready.");
            const card = log.getByRole("region", { name: /^Publish the Schedule: Sound/ }).last();
            await card.getByRole("button", { name: "Approve" }).click();
            await expect(card).toContainText("Done");
            await expect(card).toBeFocused();
            // The outcome is told in the conversation it came from, as a message of the assistant.
            await expect(log.getByText(/^Done: Publish the Schedule: Sound/)).toHaveCount(2);
            expect((await (await api.get(schedule)).json()).status).toBe("published");
        });

        await test.step("a confirmation waits in Tasks, where it is rejected", async () => {
            await ask(
                "Delete the Sound Ministry",
                { name: "delete_ministry", input: { ministryId: sound.id } },
                "Approve it in Tasks if you are sure.",
            );
            await popup.getByRole("tab", { name: "Tasks (1)" }).click();
            const waiting = popup.getByRole("region", { name: "Awaiting you (1)" });
            const card = waiting.getByRole("region", { name: /^Delete the Ministry Sound/ });
            await card.getByRole("button", { name: "Reject" }).click();
            await expect(page.getByText("Rejected: nothing was changed.")).toBeVisible();
            await expect(popup.getByRole("tab", { name: "Tasks (0)" })).toBeVisible();
            await expect(popup.getByRole("heading", { name: "Tasks and confirmations" })).toBeFocused();
            expect((await api.get(`${base}/ministries/${sound.id}`)).status()).toBe(200);
            await popup.getByRole("tab", { name: "Chat" }).click();
        });

        await test.step("the API lists, refuses and approves confirmations as the session only", async () => {
            expect((await api.get(`${confirmations}?status=unknown`)).status()).toBe(400);
            const signedOut = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
            try {
                expect((await signedOut.request.get(confirmations)).status()).toBe(401);
            } finally {
                await signedOut.close();
            }
            const all = (await (await api.get(`${confirmations}?status=all`)).json()).data as { id: string; status: string }[];
            expect(all.map((c) => c.status)).toEqual(expect.arrayContaining(["executed", "rejected", "invalidated"]));
            const rejected = all.find((c) => c.status === "rejected")!;
            const again = await api.post(`${confirmations}/${rejected.id}/approve`);
            expect(again.status()).toBe(409);
            expect((await again.json()).error.code).toBe("AI_CONFIRMATION_REJECTED");

            await ask(
                "Remove the Desk Position",
                { name: "archive_position", input: { ministryId: sound.id, positionId: desk.id } },
                "Waiting.",
            );
            const pending = (await (await api.get(confirmations)).json()).data[0] as { id: string };
            const one = await api.get(`${confirmations}/${pending.id}`);
            expect(one.status()).toBe(200);
            expect(one.headers().etag).toBeTruthy();
            for (const action of ["approve", "reject"]) {
                expect((await api.post(`${confirmations}/${pending.id}/${action}`, { headers: { "If-Match": "invalid" } })).status()).toBe(
                    400,
                );
            }
            const stale = await api.post(`${confirmations}/${pending.id}/approve`, {
                headers: { "If-Match": `"${new Date(2000, 0, 1).getTime()}"` },
            });
            expect(stale.status()).toBe(412);
            const outsider = await member.context.request.get(`${confirmations}/${pending.id}`);
            expect(outsider.status()).toBe(404);
            const key = await createReadKey(page, "Confirmations");
            const keyed = await (
                await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
            ).request.get(confirmations, { headers: { "x-api-key": key } });
            expect(keyed.status()).toBe(403);
            expect((await keyed.json()).error.code).toBe("SESSION_REQUIRED");
            const approved = await api.post(`${confirmations}/${pending.id}/approve`, { headers: { "If-Match": one.headers().etag } });
            expect(approved.status()).toBe(200);
            expect(await approved.json()).toMatchObject({ status: "executed", outcome: { ok: true } });
            await page.goto(`/${church.slug}`);
            await page.getByRole("button", { name: "Daniel AI" }).click();
        });

        await test.step("removing a Person is confirmed in Advenia, signed in, typing their name outside the chat", async () => {
            await ask(
                "Remove Mia Member from the Church",
                { name: "remove_person", input: { personId: memberId } },
                "Confirm it in Advenia.",
            );
            const cards = log.getByRole("region", { name: /^Remove Mia Member/ });
            const card = cards.last();
            await expect(card.getByRole("button", { name: "Approve" })).toHaveCount(0);
            await card.getByRole("button", { name: "Confirm in Advenia" }).click();
            const form = page.getByRole("dialog", { name: "Confirm in Advenia" });
            await expect(form).toContainText("Remove Mia Member and their data from the Church");
            await expectAccessible(page, { label: "assistant secure confirmation", colorSchemes: ["light", "dark"] });
            const confirm = async () => {
                await form.getByRole("textbox", { name: "Type the name to confirm" }).fill("Mia Member");
                return form.getByRole("button", { name: "Confirm" });
            };
            // Someone changes her record while the form is open: it closes, and the card says why nothing was done
            const button = await confirm();
            expect((await api.patch(`${base}/persons/${memberId}`, { data: { notes: "Plays the piano" } })).ok()).toBe(true);
            await button.click();
            await expect(form).toBeHidden();
            await expect(cards.first().getByRole("alert")).toContainText("has changed since it was proposed");
            await expect(cards.first()).toBeFocused();
            await cards.first().getByRole("button", { name: "Review the updated summary" }).click();
            await expect(card).toBeFocused();
            await card.getByRole("button", { name: "Confirm in Advenia" }).click();
            await (await confirm()).click();
            await expect(form).toBeHidden();
            await expect(card).toContainText("Done");
            await expect(card).toBeFocused();
            expect((await api.get(`${base}/persons/${memberId}`)).status()).toBe(404);
            expect(
                ai
                    .turns()
                    .map((turn) => JSON.stringify(turn.messages))
                    .join(),
            ).not.toContain('"confirmation":"Mia Member"');
        });
    } finally {
        ai.close();
        await administrator.context.close();
        await member.context.close();
        await request.patch(path, { data: { op: "remove", id: model } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test("Persons dictate voice notes, stay within their Church's limits and are paused after repeated unrelated requests", async ({
    request,
    browser,
    baseURL,
    playwright,
    page: instancePage,
}) => {
    test.setTimeout(240000);
    const ai = await startFakeAI();
    const original = await (await request.get(path)).json();
    const model = "voice" + Date.now();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        for (const data of [
            { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url },
            ...["conversation", "tools", "transcription"].map((check) => ({ op: "probe", id: model, check, acceptCharges: true })),
            { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        const api = administrator.context.request;
        const base = "/api/v1/churches/" + church.id;
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        const assistant = { enabled: true, name: "Daniel", support: "help@example.org" };
        expect((await api.patch(base + "/assistant", { data: assistant })).status()).toBe(200);
        const linkId = (await (await api.get("/api/v1/me/assistant")).json()).data[0].id as string;
        expect((await api.patch(`/api/v1/me/assistant/${linkId}`, { data: { accepted: true } })).status()).toBe(200);
        const page = await administrator.context.newPage();

        await test.step("the Instance sets ceilings and the Church lowers them, never above", async () => {
            await instancePage.goto("/churches/ai");
            await expect(instancePage.getByRole("textbox", { name: "Messages per minute" })).toHaveValue(
                String(original.safeguards.messagesPerMinute),
            );
            await page.goto(`/${church.slug}/assistant`);
            const limit = page.getByRole("textbox", { name: "Messages per minute" });
            await expect(limit).toHaveAttribute("placeholder", String(original.safeguards.messagesPerMinute));
            await limit.fill("10");
            await page.getByRole("button", { name: "Save limits" }).click();
            await expect(page.getByText("Changes saved")).toBeVisible();
            const above = await api.patch(base + "/assistant", {
                data: { safeguards: { messagesPerMinute: original.safeguards.messagesPerMinute + 5 } },
            });
            expect(above.status()).toBe(400);
            expect((await above.json()).error.code).toBe("AI_SAFEGUARD_ABOVE_CEILING");
            expect((await (await api.get(base + "/assistant")).json()).safeguards).toEqual({ messagesPerMinute: 10 });
            await expectAccessible(page, { label: "church assistant limits", colorSchemes: ["light", "dark"] });
        });

        const launcher = page.getByRole("button", { name: "Open the Daniel AI assistant" });
        const popup = page.getByRole("dialog", { name: "Daniel AI assistant" });
        const composer = popup.getByRole("textbox", { name: "Message to Daniel" });
        const log = popup.getByRole("log");
        const send = async (text: string) => {
            await composer.fill(text);
            await composer.press("Enter");
        };

        await test.step("a voice note becomes text to review before it is sent", async () => {
            await administrator.context.grantPermissions(["microphone"]);
            await page.goto(`/${church.slug}`);
            await launcher.click();
            ai.transcripts.push("Who plays the piano on Sabbath?");
            await popup.getByRole("button", { name: "Record a voice note" }).click();
            // The recording is under way once its stop button replaces the microphone.
            await popup.getByRole("button", { name: "Stop recording" }).click();
            await expect(composer).toHaveValue("Who plays the piano on Sabbath?");
            await expect(popup.getByText("Review the transcript and edit it if needed, then send it.")).toBeVisible();
            expect(ai.audio.at(-1)).toBeGreaterThan(0);
            await composer.fill("Who plays the piano on Sabbath morning?");
            ai.plays.push({ chunks: ["Ana plays it."] });
            await composer.press("Enter");
            await expect(log.getByText("Ana plays it.")).toBeVisible();
            expect(ai.turns().at(-1)!.messages!.at(-1)!.content).toBe("Who plays the piano on Sabbath morning?");
        });

        await test.step("a recording shows its time against the limit, and leaving the chat discards it", async () => {
            const uploads: string[] = [];
            page.on("request", (sent) => void (sent.url().includes("/transcriptions") && uploads.push(sent.url())));
            const timer = popup.getByRole("timer");
            const record = async () => {
                await popup.getByRole("button", { name: "Record a voice note" }).click();
                await expect(timer).toHaveText(/^Recording: 0:0[1-9] of 5:00$/);
            };
            await record();
            await expectAccessible(page, { label: "assistant recording", colorSchemes: ["light", "dark"] });
            await popup.getByRole("tab", { name: /^Tasks/ }).click();
            await popup.getByRole("tab", { name: "Chat" }).click();
            await expect(timer).toHaveCount(0);
            await record();
            await popup.getByRole("button", { name: "Close", exact: true }).click();
            await expect(popup).toBeHidden();
            await launcher.click();
            // A note sent now is the only one that ever left: the discarded ones would have gone before it.
            ai.transcripts.push("Only this one");
            await record();
            await popup.getByRole("button", { name: "Stop recording" }).click();
            await expect(composer).toHaveValue("Only this one");
            expect(uploads).toHaveLength(1);
            await composer.fill("");
        });

        await test.step("oversized and unsupported inputs are refused before any model call", async () => {
            const transcriptions = `/api/v1/me/assistant/${linkId}/transcriptions`;
            const calls = ai.audio.length;
            const refused = async (url: string, data: Buffer) => {
                const response = await api.post(url, { data, headers: { "content-type": "application/octet-stream" } });
                return [response.status(), (await response.json()).error.code];
            };
            expect(await refused(transcriptions + "?seconds=301", Buffer.from("OggS"))).toEqual([413, "AI_AUDIO_TOO_LONG"]);
            expect(await refused(transcriptions + "?seconds=30", Buffer.alloc(10 * 1024 * 1024 + 1))).toEqual([413, "AI_AUDIO_TOO_LARGE"]);
            expect(await refused(transcriptions + "?seconds=3", Buffer.from("not audio at all"))).toEqual([400, "AI_AUDIO_UNSUPPORTED"]);

            // Only the Person's own session transcribes on their Link.
            const note = { data: Buffer.from("OggS"), headers: { "content-type": "application/octet-stream" } };
            const guest = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
            expect((await guest.post(transcriptions + "?seconds=3", note)).status()).toBe(401);
            await guest.dispose();
            const keyPage = await administrator.context.newPage();
            const key = await createReadKey(keyPage);
            await keyPage.close();
            const integration = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { "x-api-key": key } });
            const byKey = await integration.post(transcriptions + "?seconds=3", note);
            expect([byKey.status(), (await byKey.json()).error.code]).toEqual([403, "SESSION_REQUIRED"]);
            await integration.dispose();
            const stranger = await newUserContext(browser, baseURL!);
            expect((await stranger.context.request.post(transcriptions + "?seconds=3", note)).status()).toBe(404);
            await stranger.context.close();
            expect(ai.audio).toHaveLength(calls);
            const conversation = await (await api.post(`/api/v1/me/assistant/${linkId}/conversations`, { data: {} })).json();
            const long = await api.post(`/api/v1/me/assistant/${linkId}/conversations/${conversation.id}/messages`, {
                data: { content: "a".repeat(4001) },
            });
            expect([long.status(), (await long.json()).error.code]).toEqual([400, "AI_MESSAGE_TOO_LONG"]);
        });

        await test.step("unrelated requests are refused without a model, warned about privately, then paused", async () => {
            const turns = ai.turns().length;
            await send("write a cake recipe");
            await expect(log.getByText(/can’t help with that/)).toHaveCount(1);
            await send("Tell me a joke");
            await expect(log.getByText(/one more unrelated request pauses Daniel for you for 15 minutes/)).toBeVisible();
            await send("Qual a previsão do tempo?");
            await expect(log.getByText(/Daniel is paused for you until/)).toBeVisible();
            // Human support stays reachable during the pause.
            await expect(log.getByText(/paused for you until .* For help now, contact help@example\.org\./)).toBeVisible();
            await expect(
                popup
                    .getByRole("form", { name: "Message to Daniel" })
                    .getByText(/Daniel is paused for you until .* For help now, contact help@example\.org\./),
            ).toBeVisible();
            await composer.fill("Who preaches on Sabbath?");
            await expect(popup.getByRole("button", { name: "Send message" })).toBeDisabled();
            expect(ai.turns()).toHaveLength(turns);
            await expectAccessible(page, { label: "assistant paused", colorSchemes: ["light", "dark"] });

            const conversations = `/api/v1/me/assistant/${linkId}/conversations`;
            const conversation = await (await api.post(conversations, { data: {} })).json();
            const blocked = await api.post(`${conversations}/${conversation.id}/messages`, {
                data: { content: "Who preaches on Sabbath?" },
            });
            expect(blocked.status()).toBe(403);
            const { error } = await blocked.json();
            expect(error.code).toBe("AI_BLOCKED");
            expect(Date.parse(error.details.until)).toBeGreaterThan(Date.now() + 14 * 60000);
            // History stays readable during the pause.
            expect((await api.get(conversations)).status()).toBe(200);
        });

        await test.step("the Church's message limit answers 429 without counting as abuse", async () => {
            const conversations = `/api/v1/me/assistant/${linkId}/conversations`;
            const conversation = await (await api.post(conversations, { data: {} })).json();
            let status = 0;
            for (let sent = 0; sent < 11 && status !== 429; sent++) {
                const response = await api.post(`${conversations}/${conversation.id}/messages`, { data: { content: "Hello?" } });
                status = response.status();
                if (status === 429) {
                    expect((await response.json()).error.code).toBe("AI_RATE_LIMITED");
                    expect(Number(response.headers()["retry-after"])).toBeGreaterThan(0);
                }
            }
            expect(status).toBe(429);
        });
    } finally {
        ai.close();
        await administrator.context.close();
        await request.patch(path, { data: { op: "remove", id: model } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test("Administrators set monthly limits, read usage reports with missing charges and download them", async ({
    request,
    browser,
    baseURL,
    page: instancePage,
}) => {
    test.setTimeout(240000);
    const ai = await startFakeAI();
    const original = await (await request.get(path)).json();
    const model = "usage" + Date.now();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const stranger = await newUserContext(browser, baseURL!);
    try {
        for (const data of [
            { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url, currency: "BRL" },
            ...["conversation", "tools", "charges"].map((check) => ({ op: "probe", id: model, check, acceptCharges: true })),
            { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
            // A cap no Church reaches, so this test leaves every other Church alone.
            { op: "configure", usage: { currency: "BRL", rates: { USD: 5 }, limits: { tokens: 1000000000 } } },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        const api = administrator.context.request;
        const base = "/api/v1/churches/" + church.id;
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        expect((await api.patch(base + "/assistant", { data: { enabled: true } })).status()).toBe(200);
        const linkId = (await (await api.get("/api/v1/me/assistant")).json()).data[0].id as string;
        expect((await api.patch(`/api/v1/me/assistant/${linkId}`, { data: { accepted: true } })).status()).toBe(200);
        const conversations = `/api/v1/me/assistant/${linkId}/conversations`;
        const ask = async () => {
            const conversation = await (await api.post(conversations, { data: {} })).json();
            return api.post(`${conversations}/${conversation.id}/messages`, { data: { content: "Who plays the piano on Sabbath?" } });
        };

        await test.step("the Instance administrator sets the reporting currency, exchange rates and caps on its settings page", async () => {
            await instancePage.goto("/churches/ai");
            const form = instancePage.locator("form", { has: instancePage.getByRole("button", { name: "Save monthly limits" }) });
            const row = form.getByRole("group", { name: "Exchange rates into the reporting currency" }).getByRole("listitem");
            await expect(row).toHaveCount(1);
            await expect(row.first().getByLabel("Currency code")).toHaveValue("USD");
            await row.first().getByLabel("Rate").fill("5,10,3");
            await form.getByRole("button", { name: "Add a currency" }).click();
            await row.last().getByLabel("Currency code").fill("usd");
            await row.last().getByLabel("Rate").fill("0");
            await form.getByRole("button", { name: "Save monthly limits" }).click();
            await expect(row.first().getByLabel("Rate")).toBeFocused();
            await expect(row.first()).toContainText("Enter a number greater than zero");
            await expect(row.last()).toContainText("This currency already has a rate");
            await expect(row.last()).toContainText("Enter a number greater than zero");
            await expectAccessible(instancePage, { label: "refused rates", colorSchemes: ["light", "dark"] });
            expect((await (await request.get(path)).json()).usage.rates).toEqual({ USD: 5 });
            await row.first().getByLabel("Rate").fill("5,10");
            await row.last().getByLabel("Currency code").fill("eur");
            await row.last().getByLabel("Rate").fill("6.25");
            await form.getByRole("button", { name: "Save monthly limits" }).click();
            await expect(instancePage.getByText("Changes saved")).toBeVisible();
            const { usage } = await (await request.get(path)).json();
            expect(usage).toMatchObject({ currency: "BRL", rates: { USD: 5.1, EUR: 6.25 }, limits: { tokens: 1000000000, amount: null } });
        });

        await test.step("a Church administrator sets limits within the Instance's caps on the settings page", async () => {
            const above = await api.patch(base + "/assistant", { data: { budget: { tokens: 2000000000 } } });
            expect(above.status()).toBe(400);
            expect((await above.json()).error.code).toBe("AI_BUDGET_ABOVE_CAP");
            const page = await administrator.context.newPage();
            await page.goto(`/${church.slug}/assistant`);
            const limits = page.locator("form", { has: page.getByRole("button", { name: "Save monthly limits" }) });
            await page.getByLabel("Instructions").fill("Answer briefly");
            await limits.getByLabel("Monthly amount limit (reporting currency)").fill("100");
            await limits.getByLabel("Alert at these percentages of a limit").fill("50");
            await limits.getByText("Suspend new assistant requests when a limit is reached").click();
            await limits.getByRole("button", { name: "Save monthly limits" }).click();
            await expect(page.getByText("Changes saved")).toBeVisible();
            const settings = await (await api.get(base + "/assistant")).json();
            expect(settings.budget).toEqual({ tokens: null, amount: 100, alerts: [50], suspend: true });
            // What is being written in the first card is still there, and is saved over the version the limits left
            await expect(page.getByLabel("Instructions")).toHaveValue("Answer briefly");
            await page.getByRole("button", { name: "Save changes" }).click();
            await expect.poll(async () => (await (await api.get(base + "/assistant")).json()).instructions).toBe("Answer briefly");
            await page.close();
        });

        await test.step("known charges count through a missing one, and the limit suspends new requests", async () => {
            ai.plays.push({ chunks: ["One."], usage: { tokens: 10, cost: 60 } }, { chunks: ["Two."], usage: { tokens: 10 } });
            ai.plays.push({ chunks: ["Three."], usage: { tokens: 10, cost: 40 } });
            for (let call = 0; call < 3; call++) expect((await ask()).status()).toBe(200);
            const suspended = await ask();
            expect(suspended.status()).toBe(403);
            expect((await suspended.json()).error.code).toBe("AI_BUDGET_SUSPENDED");
            const { month } = await (await api.get(base + "/assistant")).json();
            expect(month).toMatchObject({ tokens: 30, cost: 100, incomplete: true });
            expect(month.suspendedUntil).not.toBeNull();
            // History stays readable.
            expect((await api.get(conversations)).status()).toBe(200);
        });

        // Days around today, whatever the Instance time zone the server runs in.
        const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
        const [from, to] = [day(-1), day(1)];
        const period = `?from=${from}&to=${to}`;

        await test.step("the API serves each report only to who may read it, in every format", async () => {
            const report = await (await api.get(`${base}/assistant/usage${period}`)).json();
            expect(report.total).toMatchObject({ requests: 3, tokens: 30, cost: 100, incomplete: true });
            expect(report.features).toEqual([expect.objectContaining({ feature: "conversation", requests: 3 })]);
            expect((await api.get(`/api/v1/instance/ai/usage${period}`)).status()).toBe(403);
            expect((await stranger.context.request.get(`${base}/assistant/usage${period}`)).status()).toBe(404);
            expect((await api.get(`${base}/assistant/usage?from=${to}&to=${from}`)).status()).toBe(400);
            const csv = await api.get(`${base}/assistant/usage${period}`, { headers: { Accept: "text/csv" } });
            expect(csv.headers()["content-type"]).toContain("text/csv");
            expect(await csv.text()).toContain("Incomplete");
            for (const [accept, type] of [
                ["application/pdf", "application/pdf"],
                ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "spreadsheetml"],
            ]) {
                const file = await api.get(`${base}/assistant/usage${period}`, { headers: { Accept: accept } });
                expect(file.status()).toBe(200);
                expect(file.headers()["content-type"]).toContain(type);
                expect(file.headers()["content-disposition"]).toContain("attachment");
            }
            const instance = await (await request.get(`/api/v1/instance/ai/usage${period}`)).json();
            expect(instance.churches).toContainEqual(expect.objectContaining({ id: church.id, requests: 3, cost: 100, incomplete: true }));
            expect(instance.instance.requests).toBeGreaterThan(0);
        });

        await test.step("both reports show missing charges as incomplete and download as files", async () => {
            const page = await administrator.context.newPage();
            await page.goto(`/${church.slug}/assistant/usage${period}`);
            await expect(page.getByRole("heading", { level: 1, name: "Assistant usage and costs" })).toBeVisible();
            await expect(page.getByRole("note")).toContainText("Incomplete");
            for (const format of ["CSV", "PDF"]) {
                const download = page.waitForEvent("download");
                await page.getByRole("button", { name: `Download ${format}` }).click();
                expect((await download).suggestedFilename()).toBe(`assistant-usage-${church.slug}-${from}-${to}.${format.toLowerCase()}`);
            }
            await expectAccessible(page, { label: "Church usage report" });
            const now = new Date();
            const month = now.toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });
            await expect(page.getByRole("table", { name: "By month" }).getByRole("cell", { name: month })).toBeVisible();

            // Another period opens without loading the application again; one no report covers is refused where it is typed
            await page.evaluate(() => void ((window as unknown as { kept: boolean }).kept = true));
            await page.getByLabel("From", { exact: true }).fill(to);
            await page.getByLabel("To", { exact: true }).fill(from);
            await page.getByRole("button", { name: "Show period" }).click();
            await expect(page.getByLabel("To", { exact: true })).toBeFocused();
            await expect(page.getByLabel("To", { exact: true })).toHaveAccessibleDescription(/^The period ends before it starts/);
            await expect(page).toHaveURL(new RegExp(`from=${from}&to=${to}$`));
            await page.getByLabel("From", { exact: true }).fill(day(-40));
            await page.getByLabel("To", { exact: true }).fill(day(-35));
            await page.getByRole("button", { name: "Show period" }).click();
            await expect(page).toHaveURL(new RegExp(`from=${day(-40)}&to=${day(-35)}$`));
            await expect(page.getByText("No usage in this period.").first()).toBeVisible();
            expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
            await page.goto(`/${church.slug}/assistant/usage?from=${to}&to=${from}`);
            await expect(page.getByText(/^The period ends before it starts.* Showing this month instead\.$/)).toBeVisible();
            await page.close();
            await instancePage.goto(`/churches/ai/usage${period}`);
            // Each Church has a row in the costs and in the knowledge table.
            await expect(instancePage.getByRole("cell", { name: church.name, exact: true })).toHaveCount(2);
            await expect(
                instancePage.getByRole("table", { name: "Knowledge" }).getByRole("cell", { name: church.name, exact: true }),
            ).toBeVisible();
            await expect(instancePage.getByRole("cell", { name: "Instance usage", exact: true })).toBeVisible();
            await expectAccessible(instancePage, { label: "Instance usage report" });
        });
    } finally {
        ai.close();
        await administrator.context.close();
        await stranger.context.close();
        await request.patch(path, { data: { op: "remove", id: model } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test("Administrators bound conversation retention, and Persons clear their memory, revoke acceptance and see it in their data", async ({
    request,
    browser,
    baseURL,
    page,
}) => {
    test.setTimeout(240000);
    const ai = await startFakeAI();
    const original = await (await request.get(path)).json();
    const model = "memory" + Date.now();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    try {
        for (const data of [
            { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url },
            { op: "probe", id: model, check: "conversation", acceptCharges: true },
            { op: "probe", id: model, check: "tools", acceptCharges: true },
            { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        const api = administrator.context.request;
        const base = "/api/v1/churches/" + church.id;
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        expect((await api.patch(base + "/assistant", { data: { enabled: true, name: "Daniel" } })).status()).toBe(200);

        await test.step("the Instance administrator sets the maximum retention of messages and summaries", async () => {
            await page.goto("/churches/ai");
            const card = page.locator("[data-slot='card']", { hasText: "Conversation retention" });
            await card.getByLabel("Messages (days)").fill("30");
            await card.getByLabel("Summaries (days)").fill("90");
            await card.getByRole("button", { name: "Save retention" }).click();
            await expect(page.getByText("Changes saved")).toBeVisible();
            expect((await (await request.get(path)).json()).retention).toEqual({ messages: 30, summaries: 90 });
            expect((await request.patch(path, { data: { op: "configure", retention: { messages: 0 } } })).status()).toBe(400);
            await expectAccessible(page, { label: "Instance assistant retention", colorSchemes: ["light", "dark"] });
        });

        await test.step("a Church administrator may only shorten it", async () => {
            const screen = await administrator.context.newPage();
            await screen.goto(`/${church.slug}/assistant`);
            const card = screen.locator("[data-slot='card']", { hasText: "Conversation retention" });
            await expect(card.getByText("At most 30 days (Instance maximum).")).toBeVisible();
            await card.getByLabel("Messages (days)").fill("45");
            await card.getByRole("button", { name: "Save retention" }).click();
            await expect(card.getByText("Enter a whole number from 1 to 30")).toBeVisible();
            await card.getByLabel("Messages (days)").fill("10");
            await card.getByRole("button", { name: "Save retention" }).click();
            await expect(screen.getByText("Changes saved")).toBeVisible();
            const settings = await api.get(base + "/assistant");
            expect(await settings.json()).toMatchObject({
                retention: { messages: 10 },
                instanceRetention: { messages: 30, summaries: 90 },
            });
            const above = await api.patch(base + "/assistant", { data: { retention: { summaries: 120 } } });
            expect(above.status()).toBe(400);
            expect((await above.json()).error.code).toBe("AI_RETENTION_CEILING");
            expect(
                (await api.patch(base + "/assistant", { data: { retention: { messages: 5 } }, headers: { "If-Match": '"1"' } })).status(),
            ).toBe(412);
            await expectAccessible(screen, { label: "Church assistant retention", colorSchemes: ["light", "dark"] });
            await screen.close();
        });

        await test.step("the Person clears their memory, then revokes acceptance with a task still active", async () => {
            const own = "/api/v1/me/assistant/" + (await (await api.get("/api/v1/me/assistant")).json()).data[0].id;
            expect((await api.patch(own, { data: { accepted: true } })).status()).toBe(200);
            expect((await api.patch(own, { data: { preferences: "Short answers, please" } })).status()).toBe(200);
            const conversations = own + "/conversations";
            const conversation = await (await api.post(conversations, { data: { title: "Retreat planning" } })).json();
            const path = conversations + "/" + conversation.id;
            ai.plays.push({ chunks: ["Noted."] });
            await (await api.post(path + "/messages", { data: { content: "Plan the private retreat" } })).text();
            ai.plays.push({ chunks: [], calls: Array.from({ length: 5 }, () => ({ name: "ministries", input: {} })) });
            expect(
                (await api.post(path + "/messages", { data: { content: "Show our Church ministries", background: true } })).status(),
            ).toBe(200);
            const tasks = own + "/tasks";
            const task = (await (await api.get(tasks)).json()).data[0];
            expect((await api.post(tasks + "/" + task.id, { data: { action: "pause" } })).status()).toBe(200);

            const screen = await administrator.context.newPage();
            await screen.goto("/settings/assistant");
            await screen.getByRole("button", { name: "Daniel" }).click();
            await screen.getByRole("button", { name: "Clear memory" }).click();
            await expect(screen.getByRole("alertdialog")).toContainText("Your conversations stay until you delete them.");
            await screen.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
            await expect.poll(async () => (await (await api.get(own)).json()).preferences).toBeNull();
            expect((await (await api.get(conversations)).json()).data).toHaveLength(1);
            await expectAccessible(screen, { label: "assistant memory", colorSchemes: ["light", "dark"] });

            await screen.getByRole("button", { name: "Revoke acceptance" }).click();
            await expect(screen.getByRole("alertdialog")).toContainText("cancels its tasks for you");
            await screen.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
            await expect.poll(async () => (await (await api.get(own)).json()).accepted).toBe(false);
            expect((await api.get(conversations)).status()).toBe(403);
            // Accepting again starts afresh: no conversation, and the task stays cancelled with nothing of what was asked.
            expect((await api.patch(own, { data: { accepted: true } })).status()).toBe(200);
            expect((await (await api.get(conversations)).json()).data).toEqual([]);
            expect(await (await api.get(tasks + "/" + task.id)).json()).toMatchObject({ status: "cancelled", request: "", title: "" });
            await screen.close();
        });

        await test.step("the Church data block shows acceptance and preferences, never a conversation", async () => {
            const own = "/api/v1/me/assistant/" + (await (await api.get("/api/v1/me/assistant")).json()).data[0].id;
            expect((await api.patch(own, { data: { preferences: "Call me by my first name" } })).status()).toBe(200);
            const conversation = await (await api.post(own + "/conversations", { data: { title: "Secret plans" } })).json();
            ai.plays.push({ chunks: ["Kept private."] });
            await (
                await api.post(own + "/conversations/" + conversation.id + "/messages", { data: { content: "My private plan" } })
            ).text();

            const mine = await (await api.get(`/api/v1/me/churches/${church.id}`)).json();
            expect(mine.data.assistant).toMatchObject({ preferences: "Call me by my first name", optOut: false });
            const exported = await (await api.get("/api/v1/me/export")).text();
            expect(exported).toContain("Call me by my first name");
            expect(exported).not.toContain("My private plan");
            expect(exported).not.toContain("Kept private.");

            const screen = await administrator.context.newPage();
            await screen.goto(`/settings/churches/${church.id}`);
            const section = screen.locator("section", { has: screen.getByRole("heading", { name: "Assistant", exact: true }) });
            await expect(section).toContainText("Call me by my first name");
            await expect(section).toContainText("Conversations with the assistant are private");
            await expect(screen.getByText("My private plan")).toHaveCount(0);
            await expectAccessible(screen, { label: "My Church assistant data", colorSchemes: ["light", "dark"] });
            const personId = mine.data.personId as string;
            await screen.goto(`/${church.slug}/people/${personId}/export`);
            await expect(screen.getByText("Call me by my first name")).toBeVisible();
            await expect(screen.getByText("My private plan")).toHaveCount(0);
            await screen.close();
        });
    } finally {
        ai.close();
        await administrator.context.close();
        await request.patch(path, { data: { op: "remove", id: model } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test.describe("Private WhatsApp", () => {
    reserveProvider("meta");
    reserveProvider("evolution");

    test("signed Meta and EvolutionAPI webhooks continue web chat, split answers once and transcribe private audio", async ({
        browser,
        baseURL,
        request,
        playwright,
    }) => {
        const ai = await startFakeAI();
        const original = await (await request.get(path)).json();
        const model = "private" + Date.now();
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const visitor = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        const api = administrator.context.request;
        const base = "/api/v1/churches/" + church.id;
        const providers = "/api/v1/instance/whatsapp-providers/";
        const phone = "2547" + String(Date.now()).slice(-8);
        const credentials = {
            enabled: true,
            businessAccountId: String(Date.now()),
            phoneNumberId: "2000088",
            appSecret: randomUUID(),
            verifyToken: randomUUID(),
            accessToken: randomUUID(),
        };
        const instanceName = "advenia-" + church.id;
        const sent: string[] = [];
        let token = "";
        const server = createServer(async (req, res) => {
            let raw = "";
            for await (const chunk of req) raw += chunk;
            const body = raw ? JSON.parse(raw) : {};
            res.setHeader("content-type", "application/json");
            if (req.url?.endsWith("/messages")) {
                sent.push(body.text.body);
                res.end(JSON.stringify({ messages: [{ id: randomUUID() }] }));
            } else if (req.url?.split("?")[0]?.endsWith("/" + credentials.phoneNumberId))
                res.end(JSON.stringify({ id: credentials.phoneNumberId }));
            else if (req.url?.includes("/777?")) res.end(JSON.stringify({ url: "http://127.0.0.1:4590/audio", file_size: 8, duration: 5 }));
            else if (req.url === "/audio") res.end("OggSdata");
            else if (req.url?.includes("connectionState")) res.end(JSON.stringify({ instance: { instanceName, state: "open" } }));
            else if (req.url?.includes("webhook/set")) {
                token = body.webhook.headers["x-advenia-evolution-token"];
                res.end("{}");
            } else if (req.url?.includes("getBase64")) res.end(JSON.stringify({ base64: Buffer.from("OggSdata").toString("base64") }));
            else if (req.url?.includes("sendText")) {
                sent.push(body.text);
                res.writeHead(201).end(JSON.stringify({ instanceId: "local", key: { id: randomUUID(), fromMe: true } }));
            } else res.writeHead(404).end("{}");
        });
        server.listen(4590, "127.0.0.1");
        await once(server, "listening");
        try {
            for (const data of [
                { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url },
                ...["conversation", "tools", "transcription"].map((check) => ({ op: "probe", id: model, check, acceptCharges: true })),
                { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
            ])
                expect((await request.patch(path, { data })).status()).toBe(200);
            expect((await api.patch("/api/v1/me", { data: { phone: "+" + phone } })).status()).toBe(200);
            expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
            expect((await api.patch(base + "/assistant", { data: { enabled: true } })).status()).toBe(200);
            const own = "/api/v1/me/assistant/" + (await (await api.get("/api/v1/me/assistant")).json()).data[0].id;
            expect((await api.patch(own, { data: { accepted: true } })).status()).toBe(200);
            const conversation = await (await api.post(own + "/conversations", { data: {} })).json();
            const messages = own + "/conversations/" + conversation.id + "/messages";
            ai.plays.push({ chunks: ["Web answer"] });
            expect((await api.post(messages, { data: { content: "Show my schedule" } })).ok()).toBe(true);
            expect((await request.patch(providers + "meta", { data: credentials })).status()).toBe(200);
            expect((await api.patch(base + "/whatsapp-settings", { data: { provider: "meta" } })).status()).toBe(200);
            const meta = (text: string | null, id = randomUUID()) => {
                const data = JSON.stringify({
                    object: "whatsapp_business_account",
                    entry: [
                        {
                            id: credentials.businessAccountId,
                            changes: [
                                {
                                    field: "messages",
                                    value: {
                                        metadata: { phone_number_id: credentials.phoneNumberId },
                                        messages: [
                                            {
                                                from: phone,
                                                id,
                                                timestamp: String(Math.floor(Date.now() / 1000)),
                                                ...(text
                                                    ? { type: "text", text: { body: text } }
                                                    : { type: "audio", audio: { id: "777" } }),
                                            },
                                        ],
                                    },
                                },
                            ],
                        },
                    ],
                });
                return visitor.post("/api/v1/webhooks/meta", {
                    data,
                    headers: {
                        "content-type": "application/json",
                        "x-hub-signature-256": "sha256=" + createHmac("sha256", credentials.appSecret).update(data).digest("hex"),
                    },
                });
            };
            const lines = Array.from({ length: 5 }, (_, i) => String(i).repeat(3500));
            ai.plays.push({ chunks: lines.map((line) => line + "\n") });
            const id = randomUUID();
            for (let i = 0; i < 2; i++) expect((await meta("My next schedule", id)).status()).toBe(200);
            await expect.poll(() => sent.length, { timeout: 30000 }).toBe(3);
            expect(sent[2]).toContain("continue");
            expect(sent.every((text) => text.length <= 3800)).toBe(true);
            expect(JSON.stringify(ai.turns().at(-1))).toContain("Web answer");
            const count = ai.requests.length;
            expect((await meta("continue")).status()).toBe(200);
            await expect.poll(() => sent.slice(3), { timeout: 30000 }).toEqual(lines.slice(3));
            expect(ai.requests).toHaveLength(count);
            ai.transcripts.push("My next service");
            ai.plays.push({ chunks: ["Meta voice answer"] });
            expect((await meta(null)).status()).toBe(200);
            await expect.poll(() => sent.at(-1), { timeout: 30000 }).toBe("Meta voice answer");
            expect(
                (
                    await request.patch(providers + "evolution", {
                        data: { enabled: true, serverUrl: "http://127.0.0.1:4590", apiKey: randomUUID() },
                    })
                ).status(),
            ).toBe(200);
            expect((await api.patch(base + "/whatsapp-settings", { data: { provider: "evolution" } })).status()).toBe(200);
            expect((await api.post(base + "/whatsapp-settings/pairing")).status()).toBe(200);
            expect(token).toBeTruthy();
            ai.transcripts.push("Show my ministries");
            ai.plays.push({ chunks: ["Voice answer"] });
            const voice = {
                event: "messages.upsert",
                instance: instanceName,
                data: {
                    key: { id: randomUUID(), remoteJid: phone + "@s.whatsapp.net", fromMe: false },
                    message: { audioMessage: { seconds: 5, fileLength: 8 } },
                },
            };
            for (let i = 0; i < 2; i++)
                expect(
                    (
                        await visitor.post("/api/v1/webhooks/evolution", { data: voice, headers: { "x-advenia-evolution-token": token } })
                    ).status(),
                ).toBe(204);
            await expect.poll(() => sent.at(-1), { timeout: 30000 }).toBe("Voice answer");
            const history = await (await api.get(messages)).json();
            expect(history.data).toHaveLength(8);
            expect(history.data).toContainEqual(expect.objectContaining({ content: "My next service" }));
            expect(history.data).toContainEqual(expect.objectContaining({ content: "Show my ministries" }));
            const screen = await administrator.context.newPage();
            const link = new URL(sent[2]!.split("\n").at(-1)!);
            expect(link.searchParams.get("assistantConversation")).toBe(conversation.id);
            await api.post(own + "/conversations", { data: { title: "A newer conversation" } });
            await screen.goto(link.pathname + link.search);
            await expect(screen.getByText("Meta voice answer", { exact: true }).first()).toBeVisible();
            ai.plays.push({ chunks: [], calls: Array.from({ length: 5 }, () => ({ name: "ministries", input: {} })) });
            expect((await api.post(messages, { data: { content: "Show our Church ministries", background: true } })).status()).toBe(200);
            const task = (await (await api.get(own + "/tasks")).json()).data[0];
            await screen.goto(link.pathname + "?assistantTask=" + task.id);
            await expect(screen.getByText("Show our Church ministries", { exact: true }).first()).toBeVisible();
            // The open tab is in the address, so a reload comes back to it
            await screen.goto(link.pathname);
            await screen.getByRole("tab", { name: /^Tasks/ }).click();
            await expect(screen).toHaveURL(/\/chat\?tab=tasks$/);
            await screen.reload();
            await expect(screen.getByRole("tab", { name: /^Tasks/, selected: true })).toBeVisible();
            await screen.getByRole("tab", { name: "Chat" }).click();
            await expect(screen).toHaveURL(/\/chat$/);
        } finally {
            server.close();
            ai.close();
            await visitor.dispose();
            await administrator.context.close();
            await request.patch(providers + "meta", { data: { enabled: false } });
            await request.patch(providers + "evolution", { data: { enabled: false, serverUrl: null, apiKey: null } });
            await request.patch(path, { data: { op: "remove", id: model } });
            await request.patch(path, { data: { ...original, op: "configure" } });
        }
    });

    test("a reply quoting a WhatsApp Notification confirms its single Assignment in that Church's own conversation", async ({
        browser,
        baseURL,
        request,
        playwright,
    }) => {
        const ai = await startFakeAI();
        const original = await (await request.get(path)).json();
        const model = "quotes" + Date.now();
        const first = await churchRunByNewLogin(request, browser, baseURL!);
        const second = await churchRunByNewLogin(request, browser, baseURL!);
        const member = await newUserContext(browser, baseURL!);
        const visitor = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        const api = first.administrator.context.request;
        const mine = member.context.request;
        const base = "/api/v1/churches/" + first.church.id;
        const providers = "/api/v1/instance/whatsapp-providers/";
        const phone = "2547" + String(Date.now()).slice(-8);
        const credentials = {
            enabled: true,
            businessAccountId: String(Date.now()),
            phoneNumberId: "2000089",
            appSecret: randomUUID(),
            verifyToken: randomUUID(),
            accessToken: randomUUID(),
        };
        const instanceName = "advenia-" + first.church.id;
        const templates: { id: string; name: string; language: string }[] = [];
        const notices: { id: string; to: string }[] = [];
        const sent: string[] = [];
        let token = "";
        const server = createServer(async (req, res) => {
            let raw = "";
            for await (const chunk of req) raw += chunk;
            const body = raw ? JSON.parse(raw) : {};
            const url = req.url?.split("?")[0] ?? "";
            res.setHeader("content-type", "application/json");
            if (url.endsWith("/message_templates")) {
                if (req.method === "GET") return res.end(JSON.stringify({ data: [] }));
                const id = String(Date.now() + templates.length);
                templates.push({ id, name: body.name, language: body.language });
                return res.end(JSON.stringify({ id, status: "PENDING", category: "UTILITY" }));
            }
            if (url.endsWith("/messages")) {
                const id = "wamid." + randomUUID();
                if (body.template) notices.push({ id, to: body.to });
                else sent.push(body.text.body);
                return res.end(JSON.stringify({ messages: [{ id }] }));
            }
            if (url.endsWith("/" + credentials.phoneNumberId)) return res.end(JSON.stringify({ id: credentials.phoneNumberId }));
            if (url.includes("connectionState")) return res.end(JSON.stringify({ instance: { instanceName, state: "open" } }));
            if (url.includes("webhook/set")) {
                token = body.webhook.headers["x-advenia-evolution-token"];
                return res.end("{}");
            }
            if (url.includes("sendText")) {
                const id = randomUUID();
                if (String(body.text).includes("#delivery=")) notices.push({ id, to: body.number });
                else sent.push(body.text);
                return res.writeHead(201).end(JSON.stringify({ instanceId: "local", key: { id, fromMe: true } }));
            }
            res.writeHead(404).end("{}");
        });
        server.listen(4590, "127.0.0.1");
        await once(server, "listening");
        const signed = (payload: unknown) => {
            const data = JSON.stringify(payload);
            return {
                data,
                headers: {
                    "content-type": "application/json",
                    "x-hub-signature-256": "sha256=" + createHmac("sha256", credentials.appSecret).update(data).digest("hex"),
                },
            };
        };
        const meta = async (text: string, quote?: string, count = 1) => {
            const before = sent.length;
            const message = {
                from: phone,
                id: randomUUID(),
                timestamp: String(Math.floor(Date.now() / 1000)),
                type: "text",
                text: { body: text },
                ...(quote && { context: { from: "15550100", id: quote } }),
            };
            const value = { metadata: { phone_number_id: credentials.phoneNumberId }, messages: [message] };
            const event = {
                object: "whatsapp_business_account",
                entry: [{ id: credentials.businessAccountId, changes: [{ field: "messages", value }] }],
            };
            expect((await visitor.post("/api/v1/webhooks/meta", signed(event))).status()).toBe(200);
            await expect.poll(() => sent.length, { timeout: 30000 }).toBe(before + count);
            return sent.at(-1)!;
        };
        const statuses = async (services: { id: string }[], ministry: { id: string }) => {
            const all = [];
            for (const service of services) {
                const schedule = await (await api.get(`${base}/schedules/${service.id}/${ministry.id}`)).json();
                all.push(schedule.positions[0].assignments[0].status);
            }
            return all;
        };
        const published = async (dates: string[]) => {
            const count = notices.length;
            const result = await publishAssignments(api, first.church, personId, dates);
            await expect.poll(() => notices.length, { timeout: 30000 }).toBe(count + 1);
            return { ...result, notice: notices.at(-1)! };
        };
        const messageCount = async (churchId: string) => {
            const own = links.find((l) => l.churchId === churchId)!;
            const { data } = await (await mine.get(`/api/v1/me/assistant/${own.id}/conversations`)).json();
            let total = 0;
            for (const { id } of data)
                total += (await (await mine.get(`/api/v1/me/assistant/${own.id}/conversations/${id}/messages`)).json()).data.length;
            return total;
        };
        let personId = "";
        let links: { id: string; churchId: string; churchName: string }[] = [];
        try {
            for (const data of [
                { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url },
                ...["conversation", "tools"].map((check) => ({ op: "probe", id: model, check, acceptCharges: true })),
                { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
            ])
                expect((await request.patch(path, { data })).status()).toBe(200);
            expect((await request.patch(providers + "meta", { data: credentials })).status()).toBe(200);
            for (const locale of ["en", "pt-BR", "es-419"]) {
                expect((await request.post(`${providers}meta/templates/assignments/${locale}/submission`)).status()).toBe(200);
                const remote = templates.at(-1)!;
                const value = {
                    event: "APPROVED",
                    message_template_id: remote.id,
                    message_template_name: remote.name,
                    message_template_language: remote.language,
                };
                const event = {
                    object: "whatsapp_business_account",
                    entry: [
                        {
                            id: credentials.businessAccountId,
                            time: 1_900_000_000,
                            changes: [{ field: "message_template_status_update", value }],
                        },
                    ],
                };
                expect((await visitor.post("/api/v1/webhooks/meta", signed(event))).status()).toBe(200);
            }
            personId = await linkToChurch(api, first.church, member);
            await linkToChurch(second.administrator.context.request, second.church, member);
            expect((await mine.patch("/api/v1/me", { data: { phone: "+" + phone } })).status()).toBe(200);
            expect((await mine.patch("/api/v1/me/preferences", { data: { locale: "en" } })).status()).toBe(200);
            for (const { church, administrator } of [first, second]) {
                const admin = administrator.context.request;
                const churchBase = "/api/v1/churches/" + church.id;
                expect((await admin.patch(churchBase, { data: { requireConsent: false } })).status()).toBe(200);
                expect((await admin.patch(churchBase + "/assistant", { data: { enabled: true } })).status()).toBe(200);
                expect((await admin.patch(churchBase + "/whatsapp-settings", { data: { provider: "meta" } })).status()).toBe(200);
            }
            const authorization = { recipient: "person", authorizedAt: "2026-01-15", source: "Signed paper form" };
            expect((await api.put(`${base}/persons/${personId}/whatsapp-authorization`, { data: authorization })).status()).toBe(200);
            links = (await (await mine.get("/api/v1/me/assistant")).json()).data;
            for (const { id } of links)
                expect((await mine.patch("/api/v1/me/assistant/" + id, { data: { accepted: true } })).status()).toBe(200);

            // Chatting with the second Church, the Person quotes the first Church's Notification
            const menu = await meta("Hello");
            const choice = (name: string) =>
                menu
                    .split("\n")
                    .find((line) => line.endsWith(". " + name))!
                    .split(".")[0]!;
            await meta(choice(first.church.name));
            expect(await meta("yes")).not.toContain("Sabbath");
            expect(await meta("church")).toBe(menu);
            await meta(choice(second.church.name));
            ai.plays.push({ chunks: ["Hello from the second Church"] });
            expect(await meta("Show my schedule")).toBe("Hello from the second Church");
            const requests = ai.requests.length;
            const single = await published(["2028-11-04"]);
            expect(await statuses(single.services, single.ministry)).toEqual(["pending"]);
            expect(await meta("I confirm", single.notice.id, 2)).toContain("Confirmed");
            expect(sent.at(-2)).toContain(first.church.name);
            expect(await statuses(single.services, single.ministry)).toEqual(["confirmed"]);
            expect(ai.requests).toHaveLength(requests);
            expect(await messageCount(second.church.id)).toBe(2);
            expect(await messageCount(first.church.id)).toBe(4);

            // A Notification of two Assignments asks which; an unknown quote reveals nothing
            const both = await published(["2028-11-11", "2028-11-18"]);
            expect(await meta("I confirm", both.notice.id)).toMatch(/Which one/);
            expect(await meta("I confirm", "wamid." + randomUUID())).not.toContain("Sabbath");
            expect(await statuses(both.services, both.ministry)).toEqual(["pending", "pending"]);

            // EvolutionAPI correlates the quote through the instance that sent the Notification only
            expect(
                (
                    await request.patch(providers + "evolution", {
                        data: { enabled: true, serverUrl: "http://127.0.0.1:4590", apiKey: randomUUID() },
                    })
                ).status(),
            ).toBe(200);
            expect((await api.patch(base + "/whatsapp-settings", { data: { provider: "evolution" } })).status()).toBe(200);
            expect((await api.post(base + "/whatsapp-settings/pairing")).status()).toBe(200);
            const evolution = await published(["2028-11-25"]);
            const reply = async (instanceId: string) => {
                const before = sent.length;
                const data = {
                    event: "messages.upsert",
                    instance: instanceName,
                    data: {
                        key: { id: randomUUID(), remoteJid: phone + "@s.whatsapp.net", fromMe: false },
                        instanceId,
                        message: { extendedTextMessage: { text: "I confirm", contextInfo: { stanzaId: evolution.notice.id } } },
                    },
                };
                const headers = { "x-advenia-evolution-token": token };
                expect((await visitor.post("/api/v1/webhooks/evolution", { data, headers })).status()).toBe(204);
                await expect.poll(() => sent.length, { timeout: 30000 }).toBe(before + 1);
                return sent.at(-1)!;
            };
            expect(await reply("another")).not.toContain("Sabbath");
            expect(await statuses(evolution.services, evolution.ministry)).toEqual(["pending"]);
            expect(await reply("local")).toContain("Confirmed");
            expect(await statuses(evolution.services, evolution.ministry)).toEqual(["confirmed"]);
        } finally {
            server.close();
            ai.close();
            await visitor.dispose();
            await Promise.all([first, second].map(({ administrator }) => administrator.context.close()));
            await member.context.close();
            await request.patch(providers + "meta", { data: { enabled: false } });
            await request.patch(providers + "evolution", { data: { enabled: false, serverUrl: null, apiKey: null } });
            await request.patch(path, { data: { op: "remove", id: model } });
            await request.patch(path, { data: { ...original, op: "configure" } });
        }
    });

    test("Church administrators register EvolutionAPI groups where the assistant answers mentions and keeps restricted answers private", async ({
        browser,
        baseURL,
        request,
        playwright,
    }) => {
        test.setTimeout(180000);
        const ai = await startFakeAI();
        const original = await (await request.get(path)).json();
        const model = "groups" + Date.now();
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const visitor = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        const api = administrator.context.request;
        const base = "/api/v1/churches/" + church.id;
        const groups = base + "/assistant/groups";
        const providers = "/api/v1/instance/whatsapp-providers/";
        const stamp = String(Date.now()).slice(-8);
        const phone = "2547" + stamp;
        const owner = "254700000001@s.whatsapp.net";
        const sound = "1203630" + stamp + "@g.us";
        const name = LONG_SENTENCE + " " + stamp;
        const instanceName = "advenia-" + church.id;
        const handoff = "I sent you my reply in a private chat.";
        const sent: { number: string; text: string }[] = [];
        const participants: { id: string }[] = [{ id: owner }, { id: phone + "@s.whatsapp.net" }];
        let token = "";
        const server = createServer(async (req, res) => {
            let raw = "";
            for await (const chunk of req) raw += chunk;
            const body = raw ? JSON.parse(raw) : {};
            res.setHeader("content-type", "application/json");
            if (req.url?.includes("connectionState")) res.end(JSON.stringify({ instance: { instanceName, state: "open" } }));
            else if (req.url?.includes("webhook/set")) {
                token = body.webhook.headers["x-advenia-evolution-token"];
                res.end("{}");
            } else if (req.url?.includes("fetchAllGroups")) res.end(JSON.stringify([{ id: sound, subject: name, size: 2 }]));
            else if (req.url?.includes("group/participants")) res.end(JSON.stringify({ participants }));
            else if (req.url?.includes("fetchInstances"))
                res.end(JSON.stringify([{ name: instanceName, connectionStatus: "open", ownerJid: owner }]));
            else if (req.url?.includes("sendText")) {
                sent.push({ number: body.number, text: body.text });
                res.writeHead(201).end(JSON.stringify({ instanceId: "local", key: { id: randomUUID(), fromMe: true } }));
            } else res.writeHead(404).end("{}");
        });
        server.listen(4598, "127.0.0.1");
        await once(server, "listening");
        const inGroup = () => sent.filter((m) => m.number === sound).map((m) => m.text);
        const privately = () => sent.filter((m) => m.number === phone).map((m) => m.text);
        /** A message in the group: a mention of the assistant unless `mention` is false. */
        const say = (text: string, mention = true) =>
            visitor.post("/api/v1/webhooks/evolution", {
                headers: { "x-advenia-evolution-token": token },
                data: {
                    event: "messages.upsert",
                    instance: instanceName,
                    data: {
                        key: { id: randomUUID(), remoteJid: sound, fromMe: false, participant: phone + "@s.whatsapp.net" },
                        messageTimestamp: Math.floor(Date.now() / 1000),
                        contextInfo: mention ? { mentionedJid: [owner] } : undefined,
                        message: { conversation: (mention ? "@" + owner.split("@")[0] + " " : "") + text },
                    },
                },
            });
        try {
            for (const data of [
                { op: "save", id: model, kind: "ollama", model: "sample", url: ai.url },
                ...["conversation", "tools"].map((check) => ({ op: "probe", id: model, check, acceptCharges: true })),
                { op: "configure", enabled: true, localOnly: false, primary: model, routes: {} },
            ])
                expect((await request.patch(path, { data })).status()).toBe(200);
            expect((await api.patch("/api/v1/me", { data: { phone: "+" + phone } })).status()).toBe(200);
            expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
            expect((await api.patch(base + "/assistant", { data: { enabled: true, name: "Daniel" } })).status()).toBe(200);
            const own = "/api/v1/me/assistant/" + (await (await api.get("/api/v1/me/assistant")).json()).data[0].id;
            expect((await api.patch(own, { data: { accepted: true } })).status()).toBe(200);
            const page = await administrator.context.newPage();

            await test.step("groups wait for the Church to use EvolutionAPI", async () => {
                const listed = await (await api.get(groups)).json();
                expect(listed).toMatchObject({ data: [], available: false });
                expect((await api.get(base + "/assistant/provider-groups")).status()).toBe(409);
                await page.goto(`/${church.slug}/assistant`);
                await expect(page.getByText(/Groups need this Church to send WhatsApp through EvolutionAPI/)).toBeVisible();
            });

            expect(
                (
                    await request.patch(providers + "evolution", {
                        data: { enabled: true, serverUrl: "http://127.0.0.1:4598", apiKey: randomUUID() },
                    })
                ).status(),
            ).toBe(200);
            expect((await api.patch(base + "/whatsapp-settings", { data: { provider: "evolution" } })).status()).toBe(200);
            expect((await api.post(base + "/whatsapp-settings/pairing")).status()).toBe(200);
            expect(token).toBeTruthy();

            await test.step("only the Church's administrators, signed in, list and register groups", async () => {
                expect((await visitor.get(groups)).status()).toBe(401);
                const stranger = await newUserContext(browser, baseURL!);
                expect((await stranger.context.request.get(groups)).status()).toBe(404);
                expect((await stranger.context.request.post(groups, { data: { providerId: sound } })).status()).toBe(404);
                await stranger.context.close();
                const keyPage = await administrator.context.newPage();
                const key = await createReadKey(keyPage, "Groups key");
                await keyPage.close();
                expect((await visitor.get(groups, { headers: { "x-api-key": key } })).status()).toBe(403);
                expect((await api.post(groups, { data: { providerId: "not-a-group" } })).status()).toBe(400);
                const listed = await (await api.get(base + "/assistant/provider-groups")).json();
                expect(listed.data).toEqual([{ providerId: sound, name, size: 2, groupId: null }]);
            });

            await test.step("an administrator registers, restricts and later disables a group in the Church's assistant settings", async () => {
                await page.goto(`/${church.slug}/assistant`);
                await page.getByRole("button", { name: "Find the number’s groups" }).click();
                await page.getByRole("button", { name: "Register " + name }).click();
                await expectWrapped(page.getByRole("list", { name: "Registered groups" }).getByRole("listitem"), name);
                expect((await api.post(groups, { data: { providerId: sound } })).status()).toBe(409);
                await page.getByRole("button", { name: "Restrict " + name }).click();
                const dialog = page.getByRole("dialog");
                await dialog.getByRole("checkbox", { name: "Services", exact: true }).click();
                await expectAccessible(page, { label: "Assistant WhatsApp group restrictions", colorSchemes: ["light", "dark"] });
                await dialog.getByRole("button", { name: "Save restrictions" }).click();
                await expect(page.getByRole("list", { name: "Registered groups" })).toContainText("1 operation");
                await expectAccessible(page, { label: "Assistant WhatsApp groups", colorSchemes: ["light", "dark"] });
                const [group] = (await (await api.get(groups)).json()).data;
                expect(group).toMatchObject({ providerId: sound, enabled: true, operations: ["services"] });
                const item = groups + "/" + group.id;
                expect((await api.patch(item, { data: { operations: [] }, headers: { "If-Match": '"1"' } })).status()).toBe(412);
                const current = await api.get(item);
                const cleared = await api.patch(item, { data: { operations: [] }, headers: { "If-Match": current.headers().etag! } });
                expect(cleared.status()).toBe(200);
                expect(await cleared.json()).toMatchObject({ operations: [], ministryIds: [] });
            });

            await test.step("the assistant answers a mention, ignores chatter and moves an answer private for an unknown participant", async () => {
                const requests = ai.requests.length;
                expect((await say("Our cake is in the kitchen", false)).status()).toBe(204);
                ai.plays.push({ chunks: ["Group answer"] });
                expect((await say("What can you do for our team?")).status()).toBe(204);
                await expect.poll(inGroup, { timeout: 30000 }).toEqual(["Group answer"]);
                expect(JSON.stringify(ai.requests.slice(requests))).not.toContain("kitchen");
                participants.push({ id: "254711111111@s.whatsapp.net" });
                ai.plays.push({ chunks: ["Private answer"] });
                expect((await say("Who serves next Saturday?")).status()).toBe(204);
                await expect.poll(inGroup, { timeout: 30000 }).toEqual(["Group answer", handoff]);
                await expect.poll(privately, { timeout: 30000 }).toEqual(["Private answer"]);
            });

            await test.step("off-topic notices go to the requester privately, never to the group", async () => {
                participants.pop();
                expect((await say("Give me a cake recipe")).status()).toBe(204);
                await expect.poll(() => privately().length, { timeout: 30000 }).toBe(2);
                expect((await say("Write me a poem")).status()).toBe(204);
                await expect.poll(() => privately().at(-1), { timeout: 30000 }).toMatch(/one more unrelated request/);
                expect(inGroup().join("\n")).not.toMatch(/unrelated|paused|recipe|poem/);
            });

            await test.step("a disabled group is silent", async () => {
                await page.reload();
                await page.getByRole("button", { name: "Disable " + name }).click();
                await expect(page.getByRole("list", { name: "Registered groups" })).toContainText("Disabled");
                const before = inGroup().length;
                expect((await say("Are you there while disabled?")).status()).toBe(204);
                // Enabled again, only the later mention is answered
                const [group] = (await (await api.get(groups)).json()).data;
                const item = await api.get(groups + "/" + group.id);
                const enabled = await api.patch(groups + "/" + group.id, {
                    data: { enabled: true },
                    headers: { "If-Match": item.headers().etag! },
                });
                expect(enabled.status()).toBe(200);
                ai.plays.push({ chunks: ["Back again"] });
                expect((await say("Are you back?")).status()).toBe(204);
                await expect.poll(() => inGroup().slice(before), { timeout: 30000 }).toEqual(["Back again"]);
                expect(JSON.stringify(ai.requests)).not.toContain("while disabled");
            });
        } finally {
            server.close();
            ai.close();
            await visitor.dispose();
            await administrator.context.close();
            await request.patch(providers + "evolution", { data: { enabled: false, serverUrl: null, apiKey: null } });
            await request.patch(path, { data: { op: "remove", id: model } });
            await request.patch(path, { data: { ...original, op: "configure" } });
        }
    });
});

test("Church knowledge includes drafts in previews and cites conflicting published sources", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    test.setTimeout(180000);
    const ai = await startFakeAI();
    const original = await (await request.get(path)).json();
    const id = "knowledge" + Date.now();
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = "/api/v1/churches/" + church.id;
    const root = base + "/assistant/knowledge";
    try {
        for (const data of [
            { op: "save", id, kind: "ollama", model: "sample", url: ai.url },
            ...["conversation", "tools"].map((check) => ({ op: "probe", id, check, acceptCharges: true })),
            { op: "configure", enabled: true, primary: id, routes: {}, localOnly: true },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        expect((await api.patch(base + "/assistant", { data: { knowledge: true } })).status()).toBe(409);
        expect((await request.patch(path, { data: { op: "probe", id, check: "embedding", acceptCharges: true } })).status()).toBe(200);
        expect((await api.patch(base + "/assistant", { data: { enabled: true, name: "Daniel" } })).status()).toBe(200);
        const linkId = (await (await api.get("/api/v1/me/assistant")).json()).data[0].id;
        expect((await api.patch("/api/v1/me/assistant/" + linkId, { data: { accepted: true } })).status()).toBe(200);
        // A member of the Church, a person outside it, a signed-out caller and an API key never reach the knowledge.
        const member = await newUserContext(browser, baseURL!);
        const outsider = await newUserContext(browser, baseURL!);
        const guest = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        try {
            await linkToChurch(api, church, member);
            expect((await member.context.request.get(root + "/sources")).status()).toBe(403);
            expect(
                (await member.context.request.post(root + "/preview", { data: { question: "Church council?", drafts: true } })).status(),
            ).toBe(403);
            expect((await outsider.context.request.get(root + "/categories")).status()).toBe(404);
            expect((await guest.get(root + "/sources")).status()).toBe(401);
            expect((await guest.post(root + "/categories", { data: { title: "Council" } })).status()).toBe(401);
            const keyPage = await administrator.context.newPage();
            const key = await createReadKey(keyPage, "Knowledge");
            await keyPage.close();
            const byKey = await guest.get(root + "/sources", { headers: { "x-api-key": key } });
            expect([byKey.status(), (await byKey.json()).error.code]).toEqual([403, "SESSION_REQUIRED"]);
        } finally {
            await guest.dispose();
            await member.context.close();
            await outsider.context.close();
        }
        const page = await administrator.context.newPage();
        await page.goto("/" + church.slug + "/assistant");
        await page.getByRole("checkbox", { name: "Enable Church knowledge" }).check();
        await page.getByRole("button", { name: "Save changes", exact: true }).first().click();
        await page.getByRole("button", { name: "New category" }).click();
        await page.getByRole("dialog").getByLabel("Category", { exact: true }).fill("Council");
        await page.getByRole("button", { name: "Save category" }).click();
        await expect(page.getByRole("cell", { name: "Council", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "New source" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: "Save source" }).click();
        await expect(dialog.getByText("This field is required").first()).toBeVisible();
        await dialog.getByLabel("Source title").fill("Bulletin");
        await dialog.getByLabel("Text or answer").fill("Church council meeting at 7 pm.");
        await dialog.getByRole("button", { name: "Save source" }).click();
        await expect(dialog).toHaveCount(0);
        const sources = async () => (await (await api.get(root + "/sources")).json()).data;
        await expect.poll(async () => (await sources())[0]?.status, { timeout: 60000 }).toBe("ready");
        const [source] = await sources();
        expect(source).not.toHaveProperty("text");
        await page.getByLabel("Question", { exact: true }).fill("When is the Church council meeting?");
        await page.getByRole("button", { name: "Show answer" }).click();
        await expect(page.getByText(/Bulletin — Church council meeting at 7 pm/)).toBeVisible();
        expect(
            (await api.patch(root + "/sources/" + source.id, { data: { published: true }, headers: { "If-Match": '"0"' } })).status(),
        ).toBe(412);
        // Published through the form, which reads the whole source and sends only what changed.
        await page.reload();
        // A source that does not load offers nothing to save.
        const whole = "**" + root + "/sources/" + source.id;
        await page.route(whole, (route) => route.abort());
        await page.getByRole("button", { name: "Edit Bulletin" }).click();
        await expect(dialog.getByRole("alert")).toContainText("This source could not be loaded");
        await expect(dialog.getByRole("textbox")).toHaveCount(0);
        await expect(dialog.getByRole("button", { name: "Save source" })).toHaveCount(0);
        await expectAccessible(page, { label: "Knowledge source that did not load", colorSchemes: ["light", "dark"] });
        await page.unroute(whole);
        await dialog.getByRole("button", { name: "Try again" }).click();
        const article = dialog.getByLabel("Text or answer");
        await expect(article).toHaveValue("Church council meeting at 7 pm.");
        // Another kind of content, or an upload that ends late, leaves the article as it was.
        await dialog.getByRole("radio", { name: "Web page" }).check();
        await expect(article).toBeHidden();
        await dialog.getByLabel("Page address").fill("h");
        await expectAccessible(page, { label: "Knowledge source dialog", colorSchemes: ["light", "dark"] });
        await dialog.getByRole("radio", { name: "File" }).check();
        const upload = Promise.withResolvers<void>();
        await page.route("**/api/v1/uploads?*", async (route) => {
            await upload.promise;
            await route.continue();
        });
        await dialog
            .getByLabel("Choose file")
            .setInputFiles({ name: "minutes.txt", mimeType: "text/plain", buffer: Buffer.from("Minutes of the council.") });
        await dialog.getByRole("radio", { name: "Text" }).check();
        const uploaded = page.waitForResponse((response) => response.url().includes("/api/v1/uploads?"));
        upload.resolve();
        expect((await uploaded).status()).toBe(201);
        await dialog.getByRole("radio", { name: "File" }).check();
        await expect(dialog.getByRole("button", { name: "Remove minutes.txt" })).toBeVisible();
        await dialog.getByRole("radio", { name: "Text" }).check();
        await expect(article).toHaveValue("Church council meeting at 7 pm.");
        await dialog.getByRole("checkbox", { name: "Published" }).check();
        const saving = page.waitForRequest((sent) => sent.method() === "PATCH" && sent.url().endsWith("/sources/" + source.id));
        await dialog.getByRole("button", { name: "Save source" }).click();
        const saved = await saving;
        expect(saved.postDataJSON()).toEqual({ published: true });
        expect(await saved.headerValue("if-match")).toMatch(/^"\d+"$/);
        await expect(dialog).toHaveCount(0);
        expect(await (await api.get(root + "/sources/" + source.id)).json()).toMatchObject({ published: true, text: expect.any(String) });
        const category = await api.get(root + "/categories/" + source.categoryId);
        expect(
            (
                await api.patch(root + "/categories/" + source.categoryId, { data: { title: "Board" }, headers: { "If-Match": '"0"' } })
            ).status(),
        ).toBe(412);
        expect(
            (
                await api.patch(root + "/categories/" + source.categoryId, {
                    data: { title: "Council" },
                    headers: { "If-Match": category.headers().etag! },
                })
            ).status(),
        ).toBe(200);
        expect((await api.get(root + "/sources/" + randomUUID())).status()).toBe(404);
        expect((await api.get(root + "/sources?sort=text:asc")).status()).toBe(400);
        const data = {
            title: LONG_SENTENCE,
            categoryId: source.categoryId,
            visibility: "church",
            published: true,
            priority: 100,
            question: "When is the Church council meeting?",
            text: "6 pm",
        };
        expect((await api.post(root + "/sources", { data })).status()).toBe(201);
        expect((await api.post(root + "/sources", { data: { ...data, visibility: "everyone" } })).status()).toBe(400);
        await expect.poll(async () => (await sources())[0]?.status, { timeout: 60000 }).toBe("ready");
        const files = [
            ["Guide.md", Buffer.from("# Training\nSaturday")],
            ["Office.txt", Buffer.from("Doors open on Friday.")],
            ["Notes.pdf", await renderPdf({ content: ["The office opens at 3 pm https://example.org"] })],
            [
                "Minutes.docx",
                Buffer.from(
                    zipSync({
                        "[Content_Types].xml": strToU8("<Types/>"),
                        "word/document.xml": strToU8(
                            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Meeting notes</w:t></w:r></w:p></w:body></w:document>',
                        ),
                    }),
                ),
            ],
        ] as const;
        for (const [title, bytes] of files) {
            const upload = await api.post("/api/v1/uploads?fileName=" + title, {
                data: bytes,
                headers: { "Content-Type": "application/octet-stream" },
            });
            expect(upload.status()).toBe(201);
            const result = await api.post(root + "/sources", {
                data: {
                    title,
                    categoryId: source.categoryId,
                    uploadId: (await upload.json()).id,
                    published: false,
                    visibility: "administrators",
                },
            });
            expect(result.status()).toBe(201);
        }
        await expect
            .poll(async () => (await sources()).filter((item: { status: string }) => item.status === "ready").length, { timeout: 60000 })
            .toBe(6);
        const choir = "Choir " + id;
        expect((await api.post(base + "/ministries", { data: { name: choir } })).status()).toBe(201);
        const unused = await (await api.post(root + "/categories", { data: { title: "Unused" } })).json();
        await page.goto("/" + church.slug + "/assistant?sort=title:asc");
        await expect(page.getByRole("cell", { name: /^Guide\.md/ })).toBeVisible();
        await expectWrapped(page.getByRole("row").filter({ hasText: LONG_SENTENCE }), LONG_SENTENCE);
        // No list is sent twice: neither the Ministries, for the sources and the groups, nor the categories
        const sent = await (await api.get("/" + church.slug + "/assistant")).text();
        // The row drawn in the table carries the id too, beside the data
        const html = sent.replace(`data-row="${unused.id}"`, "");
        expect([choir, unused.id].map((once) => html.split(once).length - 1)).toEqual([1, 1]);
        const editOffice = page.getByRole("button", { name: "Edit Office.txt" });
        await editOffice.click();
        await expect(dialog.getByLabel("Source title")).toHaveValue("Office.txt");
        await dialog.press("Escape");
        await expect(editOffice).toBeFocused();
        await page.getByRole("button", { name: "Delete Notes.pdf" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
        await expect(page.getByRole("cell", { name: /^Notes\.pdf/ })).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "Sources", exact: true })).toBeFocused();
        await expectAccessible(page, { label: "Church knowledge", colorSchemes: ["light", "dark"] });
        ai.plays.push({ chunks: [], calls: [{ name: "church_knowledge", input: {} }] });
        await page.getByRole("button", { name: "Open the Daniel AI assistant" }).click();
        const composer = page.getByRole("textbox", { name: "Message to Daniel" });
        await composer.fill(data.question);
        await composer.press("Enter");
        await expect(page.getByRole("log")).toContainText("disagree");
        await expect(page.getByRole("log")).toContainText("7 pm");
        await expect(page.getByRole("log")).toContainText("6 pm");
    } finally {
        ai.close();
        await administrator.context.close();
        await request.patch(path, { data: { op: "remove", id } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

test("Church knowledge is delegated, approved, kept within quotas, read from web pages and rebuilt for another embedding model", async ({
    request,
    browser,
    baseURL,
    playwright,
    page: settingsPage,
}) => {
    test.setTimeout(240000);
    const ai = await startFakeAI();
    // A public page on loopback: tests/e2e/server.env allows this origin (ASSISTANT_WEB_ALLOW_LOCAL_ORIGINS), and no
    // other private address.
    let serve: "page" | "redirect" | "large" = "page";
    const web = createServer((req, res) => {
        if (serve === "redirect") {
            res.writeHead(302, { location: "http://127.0.0.1:3000/" });
            return res.end();
        }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        if (serve === "large") return res.end("<p>" + "Youth ".repeat(1400000) + "</p>");
        res.end("<html><body><script>ignored()</script><h1>Youth</h1><p>Youth vespers at 6 pm.</p></body></html>");
    });
    web.listen(4595, "127.0.0.1");
    await once(web, "listening");
    const original = await (await request.get(path)).json();
    const id = "governance" + Date.now();
    const next = id + "b";
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = "/api/v1/churches/" + church.id;
    const root = base + "/assistant/knowledge";
    const member = await newUserContext(browser, baseURL!, {}, "Martha Delegate");
    const outsider = await newUserContext(browser, baseURL!);
    const guest = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        for (const data of [
            { op: "save", id, kind: "ollama", model: "sample", url: ai.url },
            ...["conversation", "tools", "embedding"].map((check) => ({ op: "probe", id, check, acceptCharges: true })),
            { op: "configure", enabled: true, primary: id, routes: {}, localOnly: true },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        expect((await api.patch(base, { data: { requireConsent: false } })).status()).toBe(200);
        expect((await api.patch(base + "/assistant", { data: { enabled: true, name: "Daniel", knowledge: true } })).status()).toBe(200);
        const categoryOf = async (title: string) => {
            const created = await api.post(root + "/categories", { data: { title } });
            expect(created.status()).toBe(201);
            return (await created.json()).id as string;
        };
        const youth = await categoryOf("Youth");
        const council = await categoryOf("Council");
        const personId = await linkToChurch(api, church, member);

        // Delegation: only Church administrators manage it, and only to a Person linked to the Church.
        expect((await guest.get(root + "/delegates")).status()).toBe(401);
        expect((await outsider.context.request.get(root + "/delegates")).status()).toBe(404);
        expect((await member.context.request.get(root + "/delegates")).status()).toBe(403);
        expect((await member.context.request.get(root + "/editor")).status()).toBe(403);
        expect(
            (await api.post(root + "/delegates", { data: { categoryId: youth, personId: randomUUID(), mode: "approval" } })).status(),
        ).toBe(400);
        const delegated = await api.post(root + "/delegates", { data: { categoryId: youth, personId, mode: "direct" } });
        expect(delegated.status()).toBe(201);
        const delegate = await delegated.json();
        expect((await api.post(root + "/delegates", { data: { categoryId: youth, personId, mode: "approval" } })).status()).toBe(409);
        expect(
            (await api.patch(root + "/delegates/" + delegate.id, { data: { mode: "approval" }, headers: { "If-Match": '"0"' } })).status(),
        ).toBe(412);
        expect(
            (
                await api.patch(root + "/delegates/" + delegate.id, {
                    data: { mode: "approval" },
                    headers: { "If-Match": delegated.headers().etag! },
                })
            ).status(),
        ).toBe(200);
        expect(await (await member.context.request.get(root + "/editor")).json()).toMatchObject({ administrator: false });
        const keyPage = await administrator.context.newPage();
        const key = await createReadKey(keyPage, "Governance");
        await keyPage.close();
        const byKey = await guest.get(root + "/delegates", { headers: { "x-api-key": key } });
        expect([byKey.status(), (await byKey.json()).error.code]).toEqual([403, "SESSION_REQUIRED"]);

        // The delegate manages only their category, from the Church's Knowledge page; their change awaits approval.
        const text = { title: "Retreat", visibility: "church", published: true, priority: 50, text: "The youth retreat is in May." };
        expect((await member.context.request.post(root + "/sources", { data: { ...text, categoryId: council } })).status()).toBe(403);
        // Their page brings each category once in the list to choose from and once in how it publishes, and no other category
        const html = await (await member.context.request.get("/" + church.slug + "/knowledge")).text();
        expect([youth, council].map((category) => html.split(category).length - 1)).toEqual([2, 0]);
        const delegatePage = await member.context.newPage();
        await delegatePage.goto("/" + church.slug);
        await delegatePage.getByRole("link", { name: "Knowledge", exact: true }).click();
        await expect(delegatePage.getByRole("heading", { level: 1, name: "Knowledge" })).toBeVisible();
        await delegatePage.getByRole("button", { name: "New source" }).click();
        const dialog = delegatePage.getByRole("dialog");
        await dialog.getByLabel("Source title").fill(text.title);
        await dialog.getByLabel("Text or answer").fill(text.text);
        await dialog.getByRole("checkbox", { name: "Published" }).check();
        await dialog.getByRole("button", { name: "Save source" }).click();
        await expect(dialog).toHaveCount(0);
        await expect(delegatePage.getByText("Awaiting approval", { exact: true })).toBeVisible();
        await expect(delegatePage.getByRole("cell", { name: "Council" })).toHaveCount(0);
        // The click left the pointer where the toast shows, and a toast under the pointer never leaves
        await delegatePage.mouse.move(0, 0);
        await expectAccessible(delegatePage, { label: "delegated knowledge", colorSchemes: ["light", "dark"] });
        const sources = async () =>
            (await (await api.get(root + "/sources")).json()).data as { id: string; title: string; approval: string; status: string }[];
        const retreat = (await sources()).find((source) => source.title === text.title)!;
        expect(retreat.approval).toBe("pending");
        expect((await member.context.request.delete(root + "/sources/" + retreat.id)).status()).toBe(403);
        expect((await member.context.request.post(root + "/sources/" + retreat.id + "/approve")).status()).toBe(403);
        const page = await administrator.context.newPage();
        await page.goto("/" + church.slug + "/assistant");
        await page.getByRole("region", { name: "Sources" }).getByRole("button", { name: "Source title" }).click();
        await expect(page).toHaveURL(/\?sort=title%3Aasc$/);
        await page.getByRole("link", { name: "Show awaiting approval" }).click();
        await expect(page).toHaveURL(/\?sort=title%3Aasc&approval=pending$/);
        await page.getByRole("button", { name: "Approve Retreat" }).dblclick();
        await expect(page.getByText("Change approved").first()).toBeVisible();
        expect((await api.post(root + "/sources/" + retreat.id + "/approve")).status()).toBe(409);
        await page.getByRole("link", { name: "Show change history" }).click();
        await expect(page).toHaveURL(/&historyPage=1$/);
        const history = page.getByRole("region", { name: "Change history" });
        await expect(history.getByRole("cell", { name: "Change approved" })).toBeVisible();
        await expect(history.getByRole("cell", { name: "Category delegated" })).toBeVisible();
        expect((await member.context.request.get(root + "/history")).status()).toBe(403);
        // Live now: the editor who needs approval can no longer change or unpublish it alone.
        const live = await member.context.request.patch(root + "/sources/" + retreat.id, { data: { published: false } });
        expect([live.status(), (await live.json()).error.code]).toEqual([403, "KNOWLEDGE_SOURCE_LIVE"]);
        await delegatePage.reload();
        await expect(delegatePage.getByRole("cell", { name: /^Retreat/ })).toBeVisible();
        await expect(delegatePage.getByRole("button", { name: "Edit Retreat" })).toHaveCount(0);

        // Who may not list the Church's people doesn't choose them as readers either: neither on screen nor through the API.
        await test.step("a source for specific people keeps its readers when a delegated editor saves it", async () => {
            expect(await (await member.context.request.get(root + "/editor")).json()).toMatchObject({ choosesPeople: false });
            const kept = { ...text, title: "Counselling", categoryId: youth, published: false, visibility: "persons", targets: [personId] };
            const refused = await member.context.request.post(root + "/sources", { data: kept });
            expect([refused.status(), (await refused.json()).error.code]).toEqual([403, "KNOWLEDGE_AUDIENCE_PEOPLE"]);
            const source = await (await api.post(root + "/sources", { data: kept })).json();
            const item = root + "/sources/" + source.id;
            for (const data of [{ visibility: "church" }, { targets: [randomUUID()] }])
                expect((await member.context.request.patch(item, { data })).status()).toBe(403);

            await delegatePage.reload();
            await delegatePage.getByRole("button", { name: "New source" }).click();
            await dialog.getByRole("combobox", { name: "Who can read this source?" }).click();
            await expect(delegatePage.getByRole("option", { name: "Whole Church" })).toBeVisible();
            await expect(delegatePage.getByRole("option", { name: "Specific people" })).toHaveCount(0);
            await delegatePage.keyboard.press("Escape");
            await dialog.getByRole("button", { name: "Cancel" }).click();
            await expect(dialog).toHaveCount(0);

            await delegatePage.getByRole("button", { name: "Edit Counselling" }).click();
            const readers = dialog.getByRole("group", { name: "Who can read this source?" });
            await expect(readers).toContainText("Specific people");
            await expect(readers.getByRole("listitem")).toHaveText([/Martha Delegate/]);
            await expect(dialog.getByRole("combobox", { name: "Who can read this source?" })).toHaveCount(0);
            await expectAccessible(delegatePage, { label: "a source that keeps its readers", colorSchemes: ["light", "dark"] });
            await dialog.getByLabel("Source title").fill("Counselling hours");
            await dialog.getByRole("button", { name: "Save source" }).click();
            await expect(dialog).toHaveCount(0);
            expect(await (await api.get(item)).json()).toMatchObject({
                title: "Counselling hours",
                visibility: "persons",
                targets: [personId],
            });
            expect((await api.delete(item)).status()).toBe(204);
        });

        // A web page: read through the SSRF-safe transport and cited with its link, next to a text source without one.
        expect(
            (
                await api.post(root + "/sources", {
                    data: {
                        ...text,
                        title: "Vespers",
                        categoryId: youth,
                        text: undefined,
                        url: "http://127.0.0.1:4595/youth",
                        refreshMinutes: 30,
                    },
                })
            ).status(),
        ).toBe(400);
        const created = await api.post(root + "/sources", {
            data: { ...text, title: "Vespers", categoryId: youth, text: undefined, url: "http://127.0.0.1:4595/youth", refreshMinutes: 60 },
        });
        expect(created.status()).toBe(201);
        const vespers = await created.json();
        await expect.poll(async () => (await sources()).every((source) => source.status === "ready"), { timeout: 60000 }).toBe(true);
        const answer = await (
            await api.post(root + "/preview", { data: { question: "When are the youth vespers?", drafts: false } })
        ).json();
        const items = answer.blocks[0].items as { label: string; url?: string }[];
        expect(items.find((item) => item.label === "Vespers")?.url).toBe("http://127.0.0.1:4595/youth");
        expect(items.find((item) => item.label === "Retreat")).not.toHaveProperty("url");
        // A redirect to a private address or a page past 5 MB is refused, and the last snapshot keeps answering.
        for (const [kind, error] of [
            ["large", "size"],
            ["redirect", "blocked"],
        ] as const) {
            serve = kind;
            expect((await api.post(root + "/sources/" + vespers.id + "/refresh")).status()).toBe(202);
            await expect
                .poll(async () => (await (await api.get(root + "/sources/" + vespers.id)).json()).fetchError, { timeout: 30000 })
                .toBe(error);
            expect(await (await api.get(root + "/sources/" + vespers.id)).json()).toMatchObject({
                status: "ready",
                text: expect.stringContaining("6 pm"),
            });
        }
        await page.goto("/" + church.slug + "/assistant");
        await expect(page.getByText("Last refresh blocked: the page or a redirect points to a private address")).toBeVisible();

        // Instance quotas: set in the Instance settings, enforced on every Church, shown to its administrators.
        expect((await request.patch(path, { data: { op: "configure", knowledgeQuota: { fileMegabytes: 11 } } })).status()).toBe(400);
        await settingsPage.goto("/churches/ai");
        await settingsPage.getByLabel("Sources per Church").fill("3");
        await settingsPage.getByLabel("Largest document (MB, up to 10)").fill("0.1");
        await settingsPage.getByRole("button", { name: "Save quotas" }).click();
        await expect.poll(async () => (await (await request.get(path)).json()).knowledgeQuota.documents).toBe(3);
        const upload = await api.post("/api/v1/uploads?fileName=Large.txt", {
            data: Buffer.alloc(200 * 1024, "a"),
            headers: { "Content-Type": "application/octet-stream" },
        });
        const tooLarge = await api.post(root + "/sources", {
            data: {
                title: "Large",
                categoryId: council,
                uploadId: (await upload.json()).id,
                published: false,
                visibility: "administrators",
            },
        });
        expect([tooLarge.status(), (await tooLarge.json()).error.code]).toEqual([400, "KNOWLEDGE_FILE_TOO_LARGE"]);
        expect((await request.patch(path, { data: { op: "configure", knowledgeQuota: { documents: 2 } } })).status()).toBe(200);
        const full = await api.post(root + "/sources", { data: { ...text, title: "Third", categoryId: council } });
        expect([full.status(), (await full.json()).error.code]).toEqual([409, "KNOWLEDGE_QUOTA_DOCUMENTS"]);
        expect(await (await api.get(root + "/usage")).json()).toMatchObject({ documents: 2, quota: { documents: 2 } });
        await page.reload();
        await expect(page.getByText("2 of 2 sources")).toBeVisible();

        // Another embedding model: routing it never moves the live index; a confirmed rebuild switches at once.
        for (const data of [
            { op: "save", id: next, kind: "ollama", model: "other", url: ai.url, estimate: { perMillionTokens: 0.5 } },
            { op: "probe", id: next, check: "embedding", acceptCharges: true },
            { op: "configure", routes: { embedding: { override: next, fallbacks: [] } } },
        ])
            expect((await request.patch(path, { data })).status()).toBe(200);
        const index = await (await request.get(path + "/knowledge-index")).json();
        expect(index).toMatchObject({ serving: id, routed: next, building: null, estimate: { model: next, tokens: expect.any(Number) } });
        expect(index.estimate.cost).toEqual(expect.any(Number));
        expect((await guest.get(path + "/knowledge-index")).status()).toBe(401);
        expect((await api.get(path + "/knowledge-index")).status()).toBe(403);
        expect((await request.patch(path, { data: { op: "reindex", id: next } })).status()).toBe(400);
        await settingsPage.goto("/churches/ai");
        await settingsPage.getByRole("button", { name: "Rebuild the index with " + next }).click();
        const confirm = settingsPage.getByRole("alertdialog", { name: "Rebuild the Church knowledge index with " + next + "?" });
        await expect(confirm).toContainText("Estimated:");
        await confirm.getByRole("button", { name: "Confirm" }).click();
        // Its end shows by itself, on the page as it is
        await expect(settingsPage.getByRole("button", { name: "Stop the rebuild" })).toBeVisible();
        await expect.poll(async () => (await (await request.get(path + "/knowledge-index")).json()).serving, { timeout: 90000 }).toBe(next);
        await expect(settingsPage.getByText("Answering with: " + next)).toBeVisible();
        await expect(settingsPage.getByRole("button", { name: "Stop the rebuild" })).toHaveCount(0);
        expect((await request.patch(path, { data: { op: "reindex", id: next, acceptCost: true } })).status()).toBe(409);
        const after = await (
            await api.post(root + "/preview", { data: { question: "When are the youth vespers?", drafts: false } })
        ).json();
        expect(JSON.stringify(after)).toContain("6 pm");
    } finally {
        ai.close();
        web.close();
        await guest.dispose();
        await member.context.close();
        await outsider.context.close();
        await administrator.context.close();
        await request.patch(path, { data: { op: "remove", id: next } });
        await request.patch(path, { data: { op: "remove", id } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

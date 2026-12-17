import { createServer } from "node:http";
import { once } from "node:events";
import { test, expect } from "@playwright/test";
import { newUserContext, newInstanceAdministrator } from "../setup/users";
import { expectAccessible } from "../setup/axe";

const path = "/api/v1/instance/ai";

test("Instance administrators verify a local model before activation", async ({ request, browser, baseURL, playwright }) => {
    test.setTimeout(90000);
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
        for (const [index, label] of ["Conversation", "Tool calling"].entries()) {
            await page
                .getByRole("button", { name: label + " · Untested" })
                .last()
                .click();
            await expect(page.getByText(/may incur provider charges/)).toBeVisible();
            expect(calls).toHaveLength(index);
            await page.getByRole("button", { name: "Confirm", exact: true }).click();
            await expect(page.getByRole("button", { name: label + " · Passed" }).last()).toBeVisible();
        }
        await page.getByLabel("Primary model alias").fill(id);
        await page.getByLabel("Enable assistant").check();
        await page.getByLabel("Only use local AI").check();
        await page.getByRole("button", { name: "Save settings" }).click();
        await expect
            .poll(async () => await (await request.get(path)).json())
            .toMatchObject({ enabled: true, localOnly: true, primary: id });
        await expectAccessible(page, { colorSchemes: ["light", "dark"] });
    } finally {
        server.close();
        await admin.context.close();
        await request.patch(path, { data: { op: "remove", id } });
        await request.patch(path, { data: { ...original, op: "configure" } });
    }
});

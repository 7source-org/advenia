import { expect, test } from "@playwright/test";
import { verifyWebhook } from "../../../src/lib/webhooks/signature";
import { newUserContext } from "../setup/users";
import { startWebhookReceiver as startReceiver } from "../setup/webhook-receiver";

// Receivers started by the running test. Even when a test fails, its endpoints are deleted afterwards: otherwise every
// later run would keep queueing deliveries to a closed port.
let receivers: Awaited<ReturnType<typeof startReceiver>>[] = [];
const startWebhookReceiver = async (...args: Parameters<typeof startReceiver>) => {
    const receiver = await startReceiver(...args);
    receivers.push(receiver);
    return receiver;
};

test.afterEach(async ({ request }) => {
    const urls = new Set(receivers.map((receiver) => receiver.url));
    const { data } = await (await request.get("/api/v1/webhooks?pageSize=100")).json();
    for (const endpoint of data.filter((e: { url: string }) => urls.has(e.url))) {
        await request.delete(`/api/v1/webhooks/${endpoint.id}`);
    }
    await Promise.all(receivers.map((receiver) => receiver.close()));
    receivers = [];
});

test("an endpoint created in the UI receives signed events", async ({ page, browser, baseURL }) => {
    const receiver = await startWebhookReceiver();

    await page.goto("/webhooks");
    await page.getByRole("button", { name: "New endpoint" }).click();
    await page.getByLabel("URL").fill(receiver.url);
    await page.getByLabel("Description (optional)").fill("E2E receiver");
    await page.getByRole("button", { name: "Create endpoint" }).click();
    await expect(page.getByText("Choose at least one event")).toBeVisible();
    await page.getByRole("checkbox", { name: /user\.created/ }).click();
    await page.getByRole("button", { name: "Create endpoint" }).click();
    const secret = await page.getByLabel("Signing secret").inputValue();
    expect(secret).toMatch(/^whsec_/);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("link", { name: receiver.url })).toBeVisible();

    // Something happens in the app → the other system is notified, with a verifiable signature
    const { context, user } = await newUserContext(browser, baseURL!);
    const webhook = await receiver.waitFor((w) => w.payload.type === "user.created" && w.payload.data.email === user.email);
    expect(webhook.payload.data).toMatchObject({ name: user.name, role: "user", active: true });
    expect(
        verifyWebhook({
            secret,
            id: webhook.headers["webhook-id"],
            timestamp: Number(webhook.headers["webhook-timestamp"]),
            body: webhook.body,
            signatureHeader: webhook.headers["webhook-signature"],
        }),
    ).toBe(true);
    await context.close();

    // Test event from the menu, then the delivery history
    await page.getByRole("button", { name: `Actions for ${receiver.url}` }).click();
    await page.getByRole("menuitem", { name: "Send test event" }).click();
    await expect(page.getByText("Test event queued")).toBeVisible();
    await receiver.waitFor((w) => w.payload.type === "webhook.test");
    await page.getByRole("link", { name: receiver.url }).click();
    await expect(page.getByRole("heading", { name: receiver.url })).toBeVisible();
    await expect(page.getByRole("row", { name: /webhook\.test/ })).toContainText("Delivered");
    // Other tests create users in parallel: newer user.created deliveries may still be pending
    await expect(
        page
            .getByRole("row", { name: /user\.created/ })
            .filter({ hasText: "Delivered" })
            .first(),
    ).toContainText("200");

    // Delete through the UI (afterEach also cleans up when a test fails earlier)
    await page.getByRole("link", { name: "Webhooks" }).first().click();
    await page.getByRole("button", { name: `Actions for ${receiver.url}` }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Endpoint deleted")).toBeVisible();
});

test.describe("webhooks API", () => {
    test("failed deliveries are recorded and can be redelivered; paused endpoints get nothing", async ({ request, browser, baseURL }) => {
        // The receiver fails the first time, then recovers
        const receiver = await startWebhookReceiver({ respond: (index) => (index === 0 ? 500 : 204) });
        const created = await request.post("/api/v1/webhooks", { data: { url: receiver.url, events: ["user.updated"] } });
        expect(created.status()).toBe(201);
        const endpoint = await created.json();
        expect(endpoint.secret).toMatch(/^whsec_/);
        expect((await (await request.get(`/api/v1/webhooks/${endpoint.id}`)).json()).secret).toBeUndefined();

        await request.post(`/api/v1/webhooks/${endpoint.id}/test`);
        await receiver.waitFor((w) => w.payload.type === "webhook.test");
        const deliveries = async () => (await (await request.get(`/api/v1/webhooks/${endpoint.id}/deliveries`)).json()).data;
        await expect.poll(async () => (await deliveries())[0]?.responseStatus).toBe(500);
        const [failed] = await deliveries();
        expect(failed).toMatchObject({ eventType: "webhook.test", attempts: 1, lastError: expect.stringContaining("HTTP 500") });

        // Redeliver now instead of waiting for the automatic retry
        expect((await request.post(`/api/v1/webhooks/${endpoint.id}/deliveries/${failed.id}/redeliver`)).status()).toBe(202);
        await expect.poll(async () => (await deliveries())[0]?.status).toBe("succeeded");
        expect(receiver.received.filter((w) => w.headers["webhook-id"] === failed.eventId)).toHaveLength(2);

        // user.updated reaches it while active...
        const { context } = await newUserContext(browser, baseURL!);
        const { id: userId } = await (await context.request.get("/api/v1/me")).json();
        await context.close();
        await request.patch(`/api/v1/users/${userId}`, { data: { role: "admin" } });
        const updated = await receiver.waitFor((w) => w.payload.type === "user.updated" && w.payload.data.id === userId);
        expect(updated.payload.data).toMatchObject({ role: "admin" });

        // ...and not once it is paused
        await request.patch(`/api/v1/webhooks/${endpoint.id}`, { data: { active: false } });
        await request.patch(`/api/v1/users/${userId}`, { data: { role: "user" } });
        await new Promise((resolve) => setTimeout(resolve, 3000));
        expect(receiver.received.filter((w) => w.payload.data.id === userId)).toHaveLength(1);

        expect((await request.delete(`/api/v1/webhooks/${endpoint.id}`)).status()).toBe(204);
        expect((await request.get(`/api/v1/webhooks/${endpoint.id}`)).status()).toBe(404);
    });

    test("only admins manage webhooks, and invalid input is rejected", async ({ request, browser, baseURL }) => {
        const invalid = await request.post("/api/v1/webhooks", { data: { url: "ftp://example.com", events: [] } });
        expect(invalid.status()).toBe(400);
        expect((await invalid.json()).error.code).toBe("VALIDATION_ERROR");

        const { context } = await newUserContext(browser, baseURL!);
        const forbidden = await context.request.get("/api/v1/webhooks");
        expect(forbidden.status()).toBe(403);
        expect((await context.newPage().then((page) => page.goto("/webhooks")))?.status()).toBe(404);
        await context.close();
    });
});

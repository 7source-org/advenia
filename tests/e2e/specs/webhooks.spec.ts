import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { verifyWebhook } from "../../../src/lib/webhooks/signature";
import { createChurchRunBy, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";
import { startWebhookReceiver as startReceiver } from "../setup/webhook-receiver";

// Webhooks belong to a Church: its Church administrators register endpoints that receive its events, and only its.
// The shared admin is the Instance administrator: it creates each test's Churches (naming a new login their Church
// administrator) and deletes them afterwards, which deletes their endpoints — even when a test fails, so no later run
// keeps queueing deliveries to a closed port.

type Church = { id: string; slug: string; name: string };

let receivers: Awaited<ReturnType<typeof startReceiver>>[] = [];
let churches: string[] = [];

const startWebhookReceiver = async (...args: Parameters<typeof startReceiver>) => {
    const receiver = await startReceiver(...args);
    receivers.push(receiver);
    return receiver;
};

/** A new Church run by a new login: the login's browser context, and the Church. */
async function administeredChurch(request: APIRequestContext, browser: Browser, baseURL: string) {
    const administrator = await newUserContext(browser, baseURL);
    const church: Church = await createChurchRunBy(request, administrator);
    churches.push(church.id);
    return { ...administrator, church };
}

test.afterEach(async ({ request }) => {
    for (const id of churches) {
        const church = await request.get(`/api/v1/churches/${id}`);
        if (church.ok()) await request.delete(`/api/v1/churches/${id}`, { data: { name: (await church.json()).name } });
    }
    await Promise.all(receivers.map((receiver) => receiver.close()));
    receivers = [];
    churches = [];
});

test("a Church administrator registers an endpoint in the UI that receives the Church's signed events", async ({
    request,
    browser,
    baseURL,
}) => {
    const receiver = await startWebhookReceiver();
    const { context, church } = await administeredChurch(request, browser, baseURL!);
    const page = await context.newPage();

    await page.goto(`/${church.slug}`);
    await page.getByRole("link", { name: "Church webhooks" }).click();
    await expect(page).toHaveURL(`/${church.slug}/webhooks`);
    await page.getByRole("button", { name: "New endpoint" }).click();
    await page.getByLabel("URL").fill(receiver.url);
    await page.getByLabel("Description (optional)").fill("E2E receiver");
    await page.getByRole("button", { name: "Create endpoint" }).click();
    await expect(page.getByText("Choose at least one event")).toBeVisible();
    await page.getByRole("checkbox", { name: /church\.updated/ }).click();
    await page.getByRole("button", { name: "Create endpoint" }).click();
    const secret = await page.getByLabel("Signing secret").inputValue();
    expect(secret).toMatch(/^whsec_/);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("link", { name: receiver.url })).toBeVisible();

    // Something happens in the Church → the other system is notified, with the Church's id and a verifiable signature
    const renamed = `${church.name} renamed`;
    expect((await context.request.patch(`/api/v1/churches/${church.id}`, { data: { name: renamed } })).status()).toBe(200);
    const webhook = await receiver.waitFor((w) => w.payload.type === "church.updated");
    expect(webhook.payload).toMatchObject({ churchId: church.id, data: { id: church.id, name: renamed } });
    expect(
        verifyWebhook({
            secret,
            id: webhook.headers["webhook-id"],
            timestamp: Number(webhook.headers["webhook-timestamp"]),
            body: webhook.body,
            signatureHeader: webhook.headers["webhook-signature"],
        }),
    ).toBe(true);

    // Test event from the menu, then the delivery history
    await page.getByRole("button", { name: `Actions for ${receiver.url}` }).click();
    await page.getByRole("menuitem", { name: "Send test event" }).click();
    await expect(page.getByText("Test event queued")).toBeVisible();
    await receiver.waitFor((w) => w.payload.type === "webhook.test");
    await page.getByRole("link", { name: receiver.url }).click();
    await expect(page.getByRole("heading", { name: receiver.url })).toBeVisible();
    await expect(page.getByRole("row", { name: /webhook\.test/ })).toContainText("Delivered");
    await expect(page.getByRole("row", { name: /church\.updated/ })).toContainText("200");

    // Pause, then delete through the UI
    await page.getByRole("link", { name: "Webhooks", exact: true }).click();
    await page.getByRole("button", { name: `Actions for ${receiver.url}` }).click();
    await page.getByRole("menuitem", { name: "Pause" }).click();
    await expect(page.getByRole("row", { name: receiver.url })).toContainText("Paused");
    const actions = page.getByRole("button", { name: `Actions for ${receiver.url}` });
    await actions.click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("alertdialog").press("Escape");
    await expect(actions).toBeFocused();
    await actions.click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Endpoint deleted")).toBeVisible();
    // The row went away with its button
    await expect(page.getByRole("heading", { level: 1, name: "Webhooks" })).toBeFocused();
    await context.close();
});

test("a linked login without the role finds no screen; the Instance administrator reads it without managing", async ({
    page,
    request,
    browser,
    baseURL,
}) => {
    const receiver = await startWebhookReceiver();
    const { context, church } = await administeredChurch(request, browser, baseURL!);
    const base = `/api/v1/churches/${church.id}/webhooks`;
    const endpoint = await (await context.request.post(base, { data: { url: receiver.url, events: ["church.updated"] } })).json();
    await context.request.post(`${base}/${endpoint.id}/test`);
    await receiver.waitFor((w) => w.payload.type === "webhook.test");
    const member = await newUserContext(browser, baseURL!);
    await linkToChurch(context.request, church, member);

    expect((await (await member.context.newPage()).goto(`/${church.slug}/webhooks`))?.status()).toBe(404);

    // The shared admin is the Instance administrator, not running this Church: it reads, and is offered nothing else
    await page.goto(`/${church.slug}/webhooks`);
    await expect(page.getByRole("link", { name: receiver.url })).toBeVisible();
    await expect(page.getByRole("button", { name: "New endpoint" })).toHaveCount(0);
    await page.getByRole("button", { name: `Actions for ${receiver.url}` }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Deliveries"]);
    await page.getByRole("menuitem", { name: "Deliveries" }).click();
    await expect(page.getByRole("row", { name: /webhook\.test/ })).toContainText("Delivered");
    await expect(page.getByRole("button", { name: "Redeliver" })).toHaveCount(0);
    expect((await request.get(base)).status()).toBe(200);
    expect((await request.patch(`${base}/${endpoint.id}`, { data: { active: false } })).status()).toBe(403);

    await member.context.close();
    await context.close();
});

test("the delivery history keeps a payload's personal data out of the browser", async ({ request, browser, baseURL }) => {
    const receiver = await startWebhookReceiver();
    const { context, church } = await administeredChurch(request, browser, baseURL!);
    const api = `/api/v1/churches/${church.id}`;
    const phone = "+254712345699";
    const endpoint = await (
        await context.request.post(`${api}/webhooks`, { data: { url: receiver.url, events: ["person.created"] } })
    ).json();
    expect((await context.request.post(`${api}/persons`, { data: { name: "Quintela Ana", phone } })).status()).toBe(201);
    await receiver.waitFor((w) => w.payload.data.phone === phone);

    const history = `/${church.slug}/webhooks/${endpoint.id}`;
    const page = await context.newPage();
    await page.goto(history);
    const row = page.getByRole("row", { name: /person\.created/ });
    await expect(async () => {
        await page.reload();
        await expect(row).toContainText("Delivered", { timeout: 1000 });
    }).toPass();
    const html = await (await context.request.get(history)).text();
    expect(html).toContain("person.created");
    expect(html).not.toContain(phone);

    // The answer of an action on the page brings the table again
    const answered = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith(history));
    await row.getByRole("button", { name: "Redeliver" }).click();
    const answer = await (await answered).text();
    expect(answer).toContain("person.created");
    expect(answer).not.toContain(phone);

    // Other systems still read the whole event
    const { data } = await (await context.request.get(`${api}/webhooks/${endpoint.id}/deliveries`)).json();
    expect(data).toEqual([expect.objectContaining({ payload: expect.objectContaining({ data: expect.objectContaining({ phone }) }) })]);
    await context.close();
});

test.describe("webhooks API", () => {
    test("failed deliveries are recorded and can be redelivered; paused endpoints get nothing", async ({ request, browser, baseURL }) => {
        // The receiver fails the first time, then recovers
        const receiver = await startWebhookReceiver({ respond: (index) => (index === 0 ? 500 : 204) });
        const { context, church } = await administeredChurch(request, browser, baseURL!);
        const api = context.request;
        const base = `/api/v1/churches/${church.id}/webhooks`;

        const created = await api.post(base, { data: { url: receiver.url, events: ["church.updated"] } });
        expect(created.status()).toBe(201);
        const endpoint = await created.json();
        expect(endpoint.secret).toMatch(/^whsec_/);
        const fetched = await api.get(`${base}/${endpoint.id}`);
        expect((await fetched.json()).secret).toBeUndefined();

        await api.post(`${base}/${endpoint.id}/test`);
        await receiver.waitFor((w) => w.payload.type === "webhook.test");
        const deliveries = async () => (await (await api.get(`${base}/${endpoint.id}/deliveries`)).json()).data;
        await expect.poll(async () => (await deliveries())[0]?.responseStatus).toBe(500);
        const [failed] = await deliveries();
        expect(failed).toMatchObject({ eventType: "webhook.test", attempts: 1, lastError: expect.stringContaining("HTTP 500") });

        // Redeliver now instead of waiting for the automatic retry
        expect((await api.post(`${base}/${endpoint.id}/deliveries/${failed.id}/redeliver`)).status()).toBe(202);
        await expect.poll(async () => (await deliveries())[0]?.status).toBe("succeeded");
        expect(receiver.received.filter((w) => w.headers["webhook-id"] === failed.eventId)).toHaveLength(2);

        // church.updated reaches it while active...
        await api.patch(`/api/v1/churches/${church.id}`, { data: { timeZone: "Africa/Kampala" } });
        await receiver.waitFor((w) => w.payload.type === "church.updated" && w.payload.data.timeZone === "Africa/Kampala");

        // ...and not once it is paused (a stale If-Match changes nothing)
        const stale = await api.patch(`${base}/${endpoint.id}`, { data: { active: false }, headers: { "If-Match": '"1"' } });
        expect(stale.status()).toBe(412);
        const paused = await api.patch(`${base}/${endpoint.id}`, {
            data: { active: false },
            headers: { "If-Match": fetched.headers().etag! },
        });
        expect(paused.status()).toBe(200);
        await api.patch(`/api/v1/churches/${church.id}`, { data: { timeZone: "Africa/Nairobi" } });
        await new Promise((resolve) => setTimeout(resolve, 3000));
        expect(receiver.received.filter((w) => w.payload.type === "church.updated")).toHaveLength(1);

        expect((await api.delete(`${base}/${endpoint.id}`)).status()).toBe(204);
        expect((await api.get(`${base}/${endpoint.id}`)).status()).toBe(404);
        await context.close();
    });

    test("each Church's endpoints receive only its events, and are out of every other Church's reach", async ({
        request,
        browser,
        baseURL,
    }) => {
        const centralReceiver = await startWebhookReceiver();
        const otherReceiver = await startWebhookReceiver();
        const central = await administeredChurch(request, browser, baseURL!);
        const other = await administeredChurch(request, browser, baseURL!);
        const events = ["person.created", "church.administrator_added", "person.deactivated"];
        const centralBase = `/api/v1/churches/${central.church.id}/webhooks`;
        const endpoint = await (await central.context.request.post(centralBase, { data: { url: centralReceiver.url, events } })).json();
        await other.context.request.post(`/api/v1/churches/${other.church.id}/webhooks`, { data: { url: otherReceiver.url, events } });

        const member = await newUserContext(browser, baseURL!);
        // Registered, then merged into the login on acceptance: person.created twice
        const personId = await linkToChurch(central.context.request, central.church, member);
        const person = `/api/v1/churches/${central.church.id}/persons/${personId}`;
        await central.context.request.patch(person, { data: { churchAdministrator: true } });
        await central.context.request.patch(person, { data: { active: false } });

        // Each event is its own delivery job: they arrive in any order
        await expect.poll(() => centralReceiver.received.length).toBe(4);
        expect(centralReceiver.received.map((w) => [w.payload.type, w.payload.churchId, w.payload.data.email])).toEqual(
            expect.arrayContaining([
                ["person.created", central.church.id, member.user.email],
                ["person.created", central.church.id, member.user.email],
                ["church.administrator_added", central.church.id, member.user.email],
                ["person.deactivated", central.church.id, member.user.email],
            ]),
        );
        expect(otherReceiver.received).toEqual([]);

        // Another Church's administrator: the Church doesn't exist for them; a linked login without the role: forbidden
        const foreign = await other.context.request.get(`${centralBase}/${endpoint.id}`);
        expect(foreign.status()).toBe(404);
        expect((await foreign.json()).error.code).toBe("CHURCH_NOT_FOUND");
        const plain = await newUserContext(browser, baseURL!);
        await linkToChurch(central.context.request, central.church, plain);
        expect((await plain.context.request.get(centralBase)).status()).toBe(403);
        expect((await plain.context.request.post(centralBase, { data: { url: centralReceiver.url, events } })).status()).toBe(403);

        // Invalid input
        const invalid = await central.context.request.post(centralBase, { data: { url: "ftp://example.com", events: [] } });
        expect(invalid.status()).toBe(400);
        expect((await invalid.json()).error.code).toBe("VALIDATION_ERROR");

        for (const context of [central.context, other.context, member.context, plain.context]) await context.close();
    });

    test("a deactivated Church announces it, then delivers nothing until reactivated", async ({ request, browser, baseURL }) => {
        const receiver = await startWebhookReceiver();
        const { context, church } = await administeredChurch(request, browser, baseURL!);
        const events = ["church.deactivated", "church.reactivated", "church.administrator_added", "person.created"];
        await context.request.post(`/api/v1/churches/${church.id}/webhooks`, { data: { url: receiver.url, events } });

        // The shared admin is the Instance administrator: deactivates, rescues it by naming someone, reactivates
        expect((await request.patch(`/api/v1/churches/${church.id}`, { data: { active: false } })).status()).toBe(200);
        const { personId } = await (await request.get("/api/v1/me")).json();
        const named = await request.patch(`/api/v1/churches/${church.id}/persons/${personId}`, { data: { churchAdministrator: true } });
        expect(named.status()).toBe(200);
        expect((await request.patch(`/api/v1/churches/${church.id}`, { data: { active: true } })).status()).toBe(200);

        await receiver.waitFor((w) => w.payload.type === "church.reactivated");
        await new Promise((resolve) => setTimeout(resolve, 2000));
        // In whichever order they arrive: deliveries run side by side, and each tells its own `timestamp`
        expect(receiver.received.map((w) => w.payload.type).toSorted()).toEqual(["church.deactivated", "church.reactivated"]);
        await context.close();
    });

    test("an unauthenticated caller is refused", async ({ playwright, baseURL }) => {
        const anonymous = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
        expect((await anonymous.get("/api/v1/churches/any/webhooks")).status()).toBe(401);
        await anonymous.dispose();
    });
});

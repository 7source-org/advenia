import { type APIRequestContext, expect, test } from "@playwright/test";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { signWebhook } from "../../../src/lib/webhooks/signature";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";
import { newUserContext } from "../setup/users";

type Assignment = { id: string; notNotified: boolean; canResend: boolean; person: { personId: string } | null };

/** Every Assignment of a Schedule read through the API. */
async function assignmentsOf(api: APIRequestContext, path: string): Promise<Assignment[]> {
    const schedule = await (await api.get(path)).json();
    return schedule.positions.flatMap(({ assignments }: { assignments: Assignment[] }) => assignments);
}

/**
 * A Church without Require consent, a Ministry and a published Schedule with one Person registered without an e-mail:
 * once its Notification went out, it reached no channel.
 */
async function unreachedPerson(api: APIRequestContext, church: { id: string }) {
    const base = `/api/v1/churches/${church.id}`;
    expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
    const ministry = await (await api.post(`${base}/ministries`, { data: { name: `Sound ${unique()}` } })).json();
    const positionId = `implicit:${ministry.id}`;
    const person = await (await api.post(`${base}/persons`, { data: { name: "Amara Okafor", phone: "+254712345678" } })).json();
    const service = await (
        await api.post(`${base}/services`, {
            data: {
                name: `Sabbath ${unique()}`,
                localDate: "2028-11-04",
                startTime: "09:00",
                endTime: "10:30",
                endsNextDay: false,
                ministries: [{ ministryId: ministry.id, positions: [{ positionId }] }],
            },
        })
    ).json();
    const path = `${base}/schedules/${service.id}/${ministry.id}`;
    expect((await api.post(`${path}/assignments`, { data: { personId: person.id, positionId } })).status()).toBe(201);
    expect((await api.post(`${path}/publish`)).ok()).toBe(true);
    // The Notification goes out after the quiet window: then the Assignment shows it reached no one
    await expect.poll(async () => (await assignmentsOf(api, path))[0]?.notNotified, { timeout: 30_000, intervals: [1000] }).toBe(true);
    return { base, ministry, person, service, path };
}

test("an administrator resends a not-notified Assignment after fixing the e-mail, then finds it in the Delivery log", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    try {
        const { base, ministry, person, service } = await unreachedPerson(api, church);
        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/schedules/${service.id}/${ministry.id}`);
        await expect(page.getByText("Not notified", { exact: true })).toBeVisible();

        // Fixing the e-mail sends nothing by itself
        const email = `amara-${unique()}@example.com`;
        expect((await api.patch(`${base}/persons/${person.id}`, { data: { email } })).ok()).toBe(true);
        await page.reload();
        await expect(page.getByText("Not notified", { exact: true })).toBeVisible();

        await page.getByRole("button", { name: "Resend to Amara Okafor" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Resend" }).click();
        await expect(page.getByText("Notification resent")).toBeVisible();
        await expect(page.getByText("Not notified", { exact: true })).toHaveCount(0);
        const message = await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`) });
        expect(message.Text).toContain("Hi Amara Okafor");
        expect(message.Text).toContain(ministry.name);

        // The Delivery log shows the e-mail, filterable by status and Ministry, and resends it again
        await page.getByRole("link", { name: "Delivery log" }).click();
        // The first visit compiles the page on `next dev`
        await expect(page.getByRole("heading", { name: "Delivery log" })).toBeVisible({ timeout: 60_000 });
        const row = page.getByRole("row").filter({ hasText: email });
        await expect(row).toContainText("Amara Okafor");
        await expect(row).toContainText("Assignments");
        await expect(row).toContainText("E-mail");
        await expect(row).toContainText(ministry.name);
        await expect(row).toContainText(/Sent|Sending/);

        await page.getByRole("combobox", { name: "Status" }).click();
        await page.getByRole("option", { name: "Failed" }).click();
        await expect(page).toHaveURL(/status=failed/);
        await expect(page.getByText("Nothing was sent in this period.")).toBeVisible();
        await page.getByRole("combobox", { name: "Status" }).click();
        await page.getByRole("option", { name: "Every status" }).click();
        await expect(page).not.toHaveURL(/status=/);
        await page.getByLabel("From", { exact: true }).fill("2099-01-01");
        await expect(page).toHaveURL(/from=2099-01-01/);
        await expect(page.getByText("Nothing was sent in this period.")).toBeVisible();
        await page.getByLabel("From", { exact: true }).fill("");
        await expect(page).not.toHaveURL(/from=/);
        await expect(page.getByRole("row").filter({ hasText: email })).toHaveCount(1);
        await page.getByRole("combobox", { name: "Ministry" }).click();
        await page.getByRole("option", { name: ministry.name }).click();
        await expect(page).toHaveURL(new RegExp(`ministryId=${ministry.id}`));
        await expect(page.getByRole("row").filter({ hasText: email })).toHaveCount(1);

        // Exercise the signed provider callback at the HTTP boundary. Mailpit delivered the fixture above.
        const log = await (await api.get(`${base}/delivery-log`)).json();
        const delivery = log.data.find(({ recipient }: { recipient: { address: string | null } }) => recipient.address === email);
        const secret = parseEnv(readFileSync("tests/e2e/server.env", "utf8")).RESEND_WEBHOOK_SECRET!;
        const reference = `notification_${delivery.id}`;
        const token = createHmac("sha256", process.env.BETTER_AUTH_SECRET!).update(`advenia-resend:${reference}`).digest("hex");
        const body = JSON.stringify({
            type: "email.delivered",
            created_at: new Date().toISOString(),
            data: { email_id: randomUUID(), tags: { advenia_send: `${reference}_${token}` } },
        });
        const id = randomUUID();
        const timestamp = Math.floor(Date.now() / 1000);
        const webhook = "/api/v1/webhooks/resend";
        expect((await request.post(webhook, { data: body })).status()).toBe(401);
        const response = await request.post(webhook, {
            data: body,
            headers: {
                "content-type": "application/json",
                "svix-id": id,
                "svix-timestamp": String(timestamp),
                "svix-signature": signWebhook({ secret, id, timestamp, body }),
            },
        });
        expect(response.status()).toBe(200);
        const confirmed = await (await api.get(`${base}/delivery-log`)).json();
        expect(confirmed.data.find(({ id }: { id: string }) => id === delivery.id)).toMatchObject({
            emailDeliveryStatus: "delivered",
        });
        await page.reload();
        await expect(row).toContainText("Delivered to mail server");

        await page.getByRole("row").filter({ hasText: email }).getByRole("button", { name: "Resend" }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Resend" }).click();
        await expect(page.getByText("Resent with 1 Assignment")).toBeVisible();
        await expect(page.getByRole("row").filter({ hasText: email })).toHaveCount(2);
    } finally {
        await administrator.context.close();
    }
});

test("API: the Delivery log and resend follow each role, with API keys and errors", async ({ request, browser, baseURL, playwright }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const leader = await newUserContext(browser, baseURL!, {}, "Kofi Leader");
    const outsider = await newUserContext(browser, baseURL!);
    const unsigned = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
        const { base, ministry, person, path } = await unreachedPerson(api, church);
        const [assignment] = await assignmentsOf(api, path);
        expect(assignment).toMatchObject({ notNotified: true, canResend: true });

        // Leaders of the Ministry see the marker and may resend; another Ministry's entries stay hidden
        const leaderId = await linkToChurch(api, church, leader);
        expect((await api.post(`${base}/ministries/${ministry.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const email = `amara-${unique()}@example.com`;
        expect((await api.patch(`${base}/persons/${person.id}`, { data: { email } })).ok()).toBe(true);
        const resent = await leader.context.request.post(`${path}/assignments/${assignment!.id}/resend`);
        expect(resent.status()).toBe(200);
        expect(resent.headers().etag).toBeTruthy();
        await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`) });

        const entries = await (await api.get(`${base}/delivery-log?status=sent`)).json();
        const entry = entries.data.find(({ recipient }: { recipient: { address: string | null } }) => recipient.address === email);
        expect(entry).toMatchObject({ kind: "assignments", channel: "email", status: "sent", canResend: true });
        expect(entry.ministries).toEqual([{ id: ministry.id, name: ministry.name }]);

        const leaderLog = await (await leader.context.request.get(`${base}/delivery-log`)).json();
        const seen = leaderLog.data.find(({ id }: { id: string }) => id === entry.id);
        // A leader reads the entry without the address; the Invitation sent to the leader is no Notification
        expect(seen).toMatchObject({ recipient: { name: "Amara Okafor", address: null } });
        expect((await leader.context.request.post(`${base}/delivery-log/${entry.id}/resend`)).status()).toBe(200);
        expect(await (await api.post(`${base}/delivery-log/${entry.id}/resend`)).json()).toEqual({ resent: 1 });

        // Errors: validation, not found, outsiders, signed out
        expect((await api.get(`${base}/delivery-log?status=lost`)).status()).toBe(400);
        expect((await api.post(`${base}/delivery-log/not-a-uuid/resend`)).status()).toBe(400);
        expect((await api.post(`${base}/delivery-log/00000000-0000-7000-8000-000000000000/resend`)).status()).toBe(404);
        expect((await outsider.context.request.get(`${base}/delivery-log`)).status()).toBe(404);
        expect((await unsigned.get(`${base}/delivery-log`)).status()).toBe(401);
        expect((await unsigned.post(`${path}/assignments/${assignment!.id}/resend`)).status()).toBe(401);

        // An API key keeps its owner's permissions and scopes: read reads the log, never resends
        const keys = await administrator.context.newPage();
        await keys.goto("/api-keys");
        await keys.getByRole("button", { name: "New API key" }).click();
        await keys.getByLabel("Name").fill(`Delivery log ${unique()}`);
        await keys.getByLabel("Access").click();
        await keys.getByRole("option", { name: "Read only" }).click();
        await keys.getByRole("button", { name: "Create key" }).click();
        const readKey = await keys.getByLabel("Key", { exact: true }).inputValue();
        const headers = { "x-api-key": readKey };
        expect((await unsigned.get(`${base}/delivery-log`, { headers })).status()).toBe(200);
        expect((await unsigned.post(`${base}/delivery-log/${entry.id}/resend`, { headers })).status()).toBe(403);
    } finally {
        await unsigned.dispose();
        await outsider.context.close();
        await leader.context.close();
        await administrator.context.close();
    }
});

test("exports a Person's Notifications with their deliveries, and Removal leaves only a removed person in the log", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    try {
        const { base, ministry, person, path } = await unreachedPerson(api, church);
        const email = `amara-${unique()}@example.com`;
        expect((await api.patch(`${base}/persons/${person.id}`, { data: { email } })).ok()).toBe(true);
        const [assignment] = await assignmentsOf(api, path);
        expect((await api.post(`${path}/assignments/${assignment!.id}/resend`)).ok()).toBe(true);
        await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`) });

        // The Church's export about the Person: both Notifications, the second one's e-mail
        const exported = await (await api.get(`${base}/persons/${person.id}/export`)).json();
        expect(exported.notifications).toHaveLength(2);
        const deliveries = exported.notifications.flatMap(({ deliveries }: { deliveries: unknown[] }) => deliveries);
        expect(deliveries).toEqual([expect.objectContaining({ channel: "email", recipient: "person", address: email })]);

        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}/people/${person.id}/export`);
        const section = page.getByRole("region", { name: "Notifications", exact: true });
        await expect(section).toContainText(ministry.name);
        await expect(section).toContainText(email);
        await expect(section).toContainText("Not delivered by any channel");

        // Removal: the log keeps the entries as a removed person, without the address
        const removed = await api.delete(`${base}/persons/${person.id}`, { data: { confirmation: "Amara Okafor" } });
        expect(removed.status()).toBe(204);
        const log = await (await api.get(`${base}/delivery-log`)).json();
        expect(log.data).toEqual([expect.objectContaining({ recipient: { personId: null, name: null, kind: "person", address: null } })]);
        await page.goto(`/${church.slug}/delivery-log`);
        await expect(page.getByRole("row").filter({ hasText: "Removed person" })).toHaveCount(1);
        await expect(page.getByText(email)).toHaveCount(0);
    } finally {
        await administrator.context.close();
    }
});

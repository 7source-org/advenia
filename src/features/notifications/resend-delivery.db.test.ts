import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { updatePerson } from "@/features/persons/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { sendEmail } from "@/lib/email";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { signWebhook } from "@/lib/webhooks/signature";
import { personWithoutLogin, queuedJobs } from "@test/db/factories";
import { at, churchWithTwoMinistries, serviceFor } from "@test/db/notifications";
import { reconcileResendWebhook } from "./resend-delivery";
import { MAX_DELIVERY_ATTEMPTS, deliveryLogQuery } from "./schemas";
import { deliverNotification, listDeliveryLog, runDueNotifications } from "./service";

const original = {
    EMAIL_TRANSPORT: env.EMAIL_TRANSPORT,
    RESEND_API_KEY: env.RESEND_API_KEY,
    RESEND_WEBHOOK_SECRET: env.RESEND_WEBHOOK_SECRET,
};

afterEach(() => {
    Object.assign(env, original);
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it("shows an early signed delivery once and ignores an older failure and a forged event", async () => {
    const secret = `whsec_${randomBytes(24).toString("base64")}`;
    Object.assign(env, { EMAIL_TRANSPORT: "resend", RESEND_API_KEY: "re_fake", RESEND_WEBHOOK_SECRET: secret });
    const { church, context, music } = await churchWithTwoMinistries();
    const { person } = await personWithoutLogin(church, { email: "resend-recipient@example.com" });
    const service = await serviceFor(context, [music.id], "2028-11-04");
    const key = { serviceId: service.id, ministryId: music.id };
    await addAssignment(context, key, { personId: person.id, positionId: implicitPositionId(music.id) });
    await publishSchedule(context, key);
    at("2028-10-15T12:11:00Z");
    await runDueNotifications();
    const [job] = await queuedJobs("notification.deliver");
    expect(job).toBeDefined();
    const providerId = randomUUID();

    const callback = (id: string, type: string, date: string, value: string, valid = true, emailId = providerId) => {
        const body = JSON.stringify({ type, created_at: date, data: { email_id: emailId, tags: { advenia_send: value } } });
        const timestamp = Math.floor(Date.now() / 1000);
        return reconcileResendWebhook(Buffer.from(body), {
            id,
            timestamp: String(timestamp),
            signature: valid ? signWebhook({ secret, id, timestamp, body }) : "v1,invalid",
        });
    };
    const requests: RequestInit[] = [];
    vi.stubGlobal("fetch", async (_url: URL, request: RequestInit) => {
        requests.push(request);
        if (requests.length === 1) throw new Error("Connection lost after acceptance");
        const { tags } = JSON.parse(request.body as string) as { tags: { name: string; value: string }[] };
        const value = tags[0]!.value;
        await callback("delivered-event", "email.delivered", "2028-10-15T12:11:00Z", value);
        await callback("delivered-event", "email.failed", "2028-10-15T12:11:01Z", value);
        await callback("older-failure", "email.bounced", "2028-10-15T12:10:59Z", value);
        await callback("wrong-message", "email.failed", "2028-10-15T12:11:02Z", value, true, randomUUID());
        await expect(callback("forged", "email.failed", "2028-10-15T12:11:02Z", value, false)).rejects.toMatchObject({ status: 401 });
        throw new Error("Connection lost after the delivery callback");
    });

    await expect(deliverNotification(job!)).rejects.toThrow("will be retried");
    await updatePerson(context, person.id, { name: "Updated recipient" });
    expect(await deliverNotification(job!)).toBe("sent");
    expect(requests[0]!.body).toBe(requests[1]!.body);
    const entry = (await listDeliveryLog(context, deliveryLogQuery.parse({}))).data.find(({ id }) => id === job!.deliveryId);
    expect(entry).toMatchObject({
        status: "sent",
        emailDeliveryStatus: "delivered",
        emailDeliveryStatusAt: new Date("2028-10-15T12:11:00Z"),
    });
});

it("retries an interrupted account e-mail with the same key and signs a separate resend", async () => {
    Object.assign(env, { EMAIL_TRANSPORT: "resend", RESEND_API_KEY: "re_fake" });
    const requests: RequestInit[] = [];
    vi.stubGlobal("fetch", async (_url: URL, request: RequestInit) => {
        requests.push(request);
        if (requests.length === 1) throw new Error("Connection lost after acceptance");
        return Response.json({ id: randomUUID() });
    });
    const job = {
        template: "reset-password",
        to: "login@example.com",
        locale: "en",
        props: { name: "Login Holder", url: "https://example.com/reset" },
    } as const;
    const jobId = randomUUID();
    await expect(sendEmail(job, jobId)).rejects.toThrow("Could not reach Resend");
    await sendEmail({ ...job, props: { ...job.props, name: "Changed name" } }, jobId);
    await sendEmail(job, randomUUID());
    const keys = requests.map(({ headers }) => new Headers(headers).get("idempotency-key"));
    expect(keys).toHaveLength(3);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[1]).not.toBe(keys[2]);
    expect(requests[0]!.body).toBe(requests[1]!.body);
    expect(requests[0]!.body).toContain(job.props.url);
});

it("records the failure when the outcome of an accepted e-mail cannot be stored", async () => {
    Object.assign(env, {
        EMAIL_TRANSPORT: "resend",
        RESEND_API_KEY: "re_fake",
    });
    const { church, context, music } = await churchWithTwoMinistries();
    const { person } = await personWithoutLogin(church, { email: "resend-recipient@example.com" });
    const service = await serviceFor(context, [music.id], "2028-11-04");
    const key = { serviceId: service.id, ministryId: music.id };
    await addAssignment(context, key, { personId: person.id, positionId: implicitPositionId(music.id) });
    await publishSchedule(context, key);
    at("2028-10-15T12:11:00Z");
    await runDueNotifications();
    const [job] = await queuedJobs("notification.deliver");
    vi.stubGlobal("fetch", async () => Response.json({ id: randomUUID() }));
    // A database failure at the real persistence boundary, without mocking the service or its collaborators.
    await db.$executeRawUnsafe(
        `CREATE FUNCTION fail_sent_delivery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'sent' THEN RAISE EXCEPTION 'Test storage failure'; END IF; RETURN NEW; END $$`,
    );
    await db.$executeRawUnsafe(
        'CREATE TRIGGER fail_sent_delivery BEFORE UPDATE ON "notificationDelivery" FOR EACH ROW EXECUTE FUNCTION fail_sent_delivery()',
    );
    try {
        for (let attempt = 1; attempt < MAX_DELIVERY_ATTEMPTS; attempt++)
            await expect(deliverNotification(job!)).rejects.toThrow("will be retried");
        expect(await deliverNotification(job!)).toBe("failed");
    } finally {
        await db.$executeRawUnsafe('DROP TRIGGER fail_sent_delivery ON "notificationDelivery"');
        await db.$executeRawUnsafe("DROP FUNCTION fail_sent_delivery()");
    }
    const entry = (await listDeliveryLog(context, deliveryLogQuery.parse({}))).data.find(({ id }) => id === job!.deliveryId);
    expect(entry).toMatchObject({ status: "failed", emailDeliveryStatus: "accepted" });
});

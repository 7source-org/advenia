import { deactivateLink, instanceAdministrator, personWithoutLogin, queuedJobs } from "@test/db/factories";
import { at, captureEmails, churchWithTwoMinistries, loginIn, serviceFor } from "@test/db/notifications";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { nameMinistryLeader, updateMinistry } from "@/features/ministries/service";
import { updatePerson } from "@/features/persons/service";
import { removePerson } from "@/features/privacy/service";
import { getResponseLink } from "@/features/response-links/service";
import { addAssignment, getSchedule, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { updateService } from "@/features/services/service";
import {
    confirmWhatsAppOptOut,
    getChurchWhatsAppSettings,
    updateChurchWhatsAppSettings,
    updateEvolutionSettings,
} from "@/features/whatsapp/service";
import { whatsAppOptOutToken } from "@/features/whatsapp/opt-out-token";
import { db } from "@/lib/db";
import { requestOutbound } from "@/lib/webhooks/http";
import { reconcileEvolutionDelivery } from "./evolution-delivery";
import { deliveryLogQuery } from "./schemas";
import { deliverNotification, expireNotifications, listDeliveryLog, resendDeliveryLogEntry, runDueNotifications } from "./service";

vi.mock("@/lib/webhooks/http", { spy: true });
captureEmails();

const phone = "+5511987654321";
const instanceId = "sender-instance";
const provider = vi.mocked(requestOutbound);

beforeEach(() => {
    provider.mockReset();
});

async function connectedChurch() {
    const state = await churchWithTwoMinistries();
    const { actor } = await instanceAdministrator();
    const instance = `advenia-${state.church.id}`;
    const messages: { id: string; number: string; text: string }[] = [];
    let token = "";
    let send = (id: string) => Promise.resolve(acceptedByProvider(id));
    provider.mockImplementation(async (url, options) => {
        if (url.pathname.startsWith("/instance/connectionState/")) {
            return { status: 200, body: JSON.stringify({ instance: { instanceName: instance, state: "open" } }) };
        }
        if (url.pathname === `/webhook/set/${instance}`) {
            const { webhook } = JSON.parse(options.body!);
            token = webhook.headers["x-advenia-evolution-token"];
            return { status: 201, body: "{}" };
        }
        if (url.pathname === `/message/sendText/${instance}`) {
            const { number, text } = JSON.parse(options.body!);
            const id = `outbound-${messages.length + 1}`;
            messages.push({ id, number, text });
            return send(id);
        }
        throw Error("Unexpected EvolutionAPI request");
    });
    await updateEvolutionSettings(actor, { enabled: true, serverUrl: "https://whatsapp.example.com", apiKey: "test-key" });
    await updateChurchWhatsAppSettings(state.context, { provider: "evolution" });
    await getChurchWhatsAppSettings(state.context);
    return {
        ...state,
        messages,
        sendWith(handler: typeof send) {
            send = handler;
        },
        receipt: (keyId: string, status: string, authorization = token) =>
            reconcileEvolutionDelivery(authorization, {
                instance,
                event: "messages.update",
                data: { keyId, status, instanceId, fromMe: true },
            }),
        outbound: (id: string, text: string) =>
            reconcileEvolutionDelivery(token, {
                instance,
                event: "send.message",
                data: { key: { id, fromMe: true }, instanceId, message: { conversation: text } },
            }),
        log: async () => (await listDeliveryLog(state.context, deliveryLogQuery.parse({}))).data,
    };
}

async function published(state: Awaited<ReturnType<typeof connectedChurch>>, people: string[], ministries = [state.music.id]) {
    const service = await serviceFor(state.context, ministries, "2028-11-04");
    for (const ministryId of ministries) {
        const key = { serviceId: service.id, ministryId };
        for (const personId of people) {
            await addAssignment(state.context, key, { personId, positionId: implicitPositionId(ministryId) });
        }
        await publishSchedule(state.context, key);
    }
    at("2028-10-15T12:11:00Z");
    await runDueNotifications();
    return service;
}

function acceptedByProvider(id: string) {
    return { status: 201, body: JSON.stringify({ key: { id, fromMe: true }, instanceId, status: "PENDING" }) };
}

async function notNotified(
    context: Awaited<ReturnType<typeof connectedChurch>>["context"],
    key: { serviceId: string; ministryId: string },
) {
    const schedule = await getSchedule(context, key);
    return schedule.positions.flatMap(({ assignments }) => assignments)[0]?.notNotified;
}

describe("WhatsApp Notifications", () => {
    it("sends a grouped Portuguese publication with notes and both Response links, alongside e-mail", async () => {
        const state = await connectedChurch();
        const { church, context, music, welcome, messages, log, receipt } = state;
        await updateMinistry(context, music.id, { note: "Chegue 15 minutos antes." });
        const { person } = await personWithoutLogin(church, { phone, email: "maria@example.org" });
        await published(state, [person.id], [music.id, welcome.id]);
        expect(await log()).toEqual(expect.arrayContaining([expect.objectContaining({ channel: "whatsapp", status: "pending" })]));
        await Promise.all((await queuedJobs("notification.deliver")).map(deliverNotification));
        expect(messages).toHaveLength(1);
        const { id, number, text } = messages[0]!;
        expect(number).toBe(phone.slice(1));
        expect(text).toContain("Music");
        expect(text).toContain("Welcome");
        expect(text).toContain("Chegue 15 minutos antes.");
        expect(text).toContain("09:00");
        expect(text).toContain("/whatsapp-opt-out/");
        const links = [...text.matchAll(/\/respond\/([\w.-]+)/g)].map(([, token]) => token!);
        expect(links).toHaveLength(2);
        for (const token of links) expect(await getResponseLink(null, token)).toMatchObject({ assignment: { status: "pending" } });
        expect(await log()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ channel: "whatsapp", status: "accepted", sentAt: null }),
                expect.objectContaining({ channel: "email", status: "sent" }),
            ]),
        );
        await expect(receipt(id, "DELIVERY_ACK", "forged")).rejects.toMatchObject({ status: 401 });
        await receipt("another-message", "DELIVERY_ACK");
        expect((await log()).find(({ channel }) => channel === "whatsapp")?.status).toBe("accepted");
        await Promise.all([receipt(id, "DELIVERY_ACK"), receipt(id, "DELIVERY_ACK")]);
        expect((await log()).find(({ channel }) => channel === "whatsapp")?.status).toBe("sent");
        await receipt(id, "ERROR");
        await receipt(id, "DELIVERY_ACK");
        expect(await log()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ channel: "whatsapp", status: "failed", error: "providerFailure" }),
                expect.objectContaining({ channel: "email", status: "sent" }),
            ]),
        );
    });

    it("does not use provider acceptance as the baseline for a changed Assignment", async () => {
        const state = await connectedChurch();
        const { church, context, log } = state;
        const { person } = await personWithoutLogin(church, { phone });
        const service = await published(state, [person.id]);
        const [job] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(job!)).toBe("accepted");

        at("2028-10-15T12:20:00Z");
        await updateService(context, service.id, { startTime: "11:00", endTime: "12:30" });
        at("2028-10-15T12:31:00Z");
        await runDueNotifications();
        const entry = (await log())[0]!;
        expect(entry.assignments).toEqual([expect.objectContaining({ change: "added", startsAt: "2028-11-04T14:00:00.000Z" })]);
    });

    it("honors opt-out after queueing for one Person without changing another Person sharing the number", async () => {
        const state = await connectedChurch();
        const { church, messages, log } = state;
        const first = await personWithoutLogin(church, { name: "Maria", phone });
        const second = await personWithoutLogin(church, { name: "Paulo", phone });
        await published(state, [first.person.id, second.person.id]);
        await confirmWhatsAppOptOut(null, whatsAppOptOutToken(first.person.id));
        await Promise.all((await queuedJobs("notification.deliver")).map(deliverNotification));
        expect(messages).toHaveLength(1);
        expect(messages[0]?.text).toContain("Paulo");
        expect(await log()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    status: "failed",
                    recipient: expect.objectContaining({ personId: first.person.id, address: null }),
                }),
                expect.objectContaining({
                    status: "accepted",
                    recipient: expect.objectContaining({ personId: second.person.id, address: phone }),
                }),
            ]),
        );
    });

    type Queued = Awaited<ReturnType<typeof connectedChurch>> & Awaited<ReturnType<typeof personWithoutLogin>>;
    it.each<[string, (state: Queued) => Promise<unknown>]>([
        ["the Link is deactivated", ({ link }) => deactivateLink(link)],
        // Set directly: the Consent flow itself is the privacy service's, tested there
        ["Consent is revoked", ({ link }) => db.link.update({ where: { id: link.id }, data: { consentState: "revoked" } })],
        [
            "the phone is replaced by an e-mail",
            ({ context, person }) => updatePerson(context, person.id, { phone: null, email: "maria@example.com" }),
        ],
        ["the Church turns WhatsApp off", ({ context }) => updateChurchWhatsAppSettings(context, { provider: "off" })],
    ])("does not send a queued delivery when %s before its first attempt", async (_, change) => {
        const state = await connectedChurch();
        const recipient = await personWithoutLogin(state.church, { name: "Maria", phone });
        await published(state, [recipient.person.id]);
        await change({ ...state, ...recipient });
        const [job] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(job!)).toBe("failed");
        expect(state.messages).toEqual([]);
        expect((await state.log())[0]).toMatchObject({ channel: "whatsapp", status: "failed", error: "ineligible" });
    });

    it("sends a queued delivery to the phone the Person has at the first attempt", async () => {
        const state = await connectedChurch();
        const { person } = await personWithoutLogin(state.church, { name: "Maria", phone });
        await published(state, [person.id]);
        await updatePerson(state.context, person.id, { phone: "+5511987654322" });
        const [job] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(job!)).toBe("accepted");
        expect(state.messages).toEqual([expect.objectContaining({ number: "5511987654322" })]);
    });

    it("does not send once the Notification expired, and says so", async () => {
        const state = await connectedChurch();
        const { person } = await personWithoutLogin(state.church, { phone });
        await published(state, [person.id]);
        // The 09:00–10:30 Service (UTC-3) ends at 13:30Z
        at("2028-11-04T13:30:00Z");
        const [job] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(job!)).toBe("failed");
        expect(state.messages).toEqual([]);
        expect((await state.log())[0]).toMatchObject({ status: "failed", error: "expired" });
    });

    it("shows a Ministry leader WhatsApp entries of their Ministry without the number or other Ministries", async () => {
        const state = await connectedChurch();
        const { church, context, music, welcome } = state;
        const lia = await loginIn(church, "Lia Leader", "lia@example.com");
        await nameMinistryLeader(context, music.id, { personId: lia.person.id });
        const { person } = await personWithoutLogin(church, { name: "Maria", phone });
        await published(state, [person.id], [music.id, welcome.id]);
        const [job] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(job!)).toBe("accepted");
        expect((await state.log())[0]).toMatchObject({ channel: "whatsapp", recipient: { address: phone } });

        const leader = await resolveChurchContext(lia.actor, { id: church.id });
        const { data } = await listDeliveryLog(leader, deliveryLogQuery.parse({}));
        expect(data).toEqual([
            expect.objectContaining({
                channel: "whatsapp",
                status: "accepted",
                recipient: expect.objectContaining({ name: "Maria", address: null }),
                ministries: [{ id: music.id, name: "Music" }],
            }),
        ]);
        expect(data[0]!.assignments.map(({ ministry }) => ministry)).toEqual(["Music"]);
    });

    it("cancels pending deliveries on Removal and keeps already started callbacks anonymous", async () => {
        const state = await connectedChurch();
        const { church, context, messages, log, receipt } = state;
        const waiting = await personWithoutLogin(church, { name: "Waiting Person", phone });
        const submitted = await personWithoutLogin(church, { name: "Submitted Person", phone });
        await published(state, [waiting.person.id, submitted.person.id]);
        const entries = await log();
        const waitingId = entries.find((entry) => entry.recipient.personId === waiting.person.id)!.id;
        const submittedId = entries.find((entry) => entry.recipient.personId === submitted.person.id)!.id;
        await removePerson(context, waiting.person.id, { confirmation: "Waiting Person" });
        expect(await deliverNotification({ deliveryId: waitingId })).toBe("skipped");
        expect(await deliverNotification({ deliveryId: submittedId })).toBe("accepted");
        await Promise.all([
            removePerson(context, submitted.person.id, { confirmation: "Submitted Person" }),
            receipt(messages[0]!.id, "DELIVERY_ACK"),
        ]);
        await receipt(messages[0]!.id, "ERROR");
        expect(messages).toHaveLength(1);
        expect(await log()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    id: waitingId,
                    status: "failed",
                    error: "ineligible",
                    recipient: { personId: null, address: null, name: null, kind: "person" },
                }),
                expect.objectContaining({
                    id: submittedId,
                    status: "failed",
                    error: "providerFailure",
                    recipient: { personId: null, address: null, name: null, kind: "person" },
                }),
            ]),
        );
    });
});

describe("Reconciling EvolutionAPI delivery attempts", () => {
    it("keeps an uncertain 09:00 submission pending until its 12:00 expiry and accepts a late matched confirmation", async () => {
        const state = await connectedChurch();
        const { church, music, context, messages, outbound, receipt, log } = state;
        const { person } = await personWithoutLogin(church, { phone });
        const service = await serviceFor(context, [music.id], "2028-11-04");
        await updateService(context, service.id, { startTime: "08:00", endTime: "09:00" });
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: person.id, positionId: implicitPositionId(music.id) });
        await publishSchedule(context, key);
        at("2028-11-04T09:00:00Z");
        await runDueNotifications();
        state.sendWith(async () => {
            throw Error("connection lost after submitting sendText");
        });
        const [job] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(job!)).toBe("unknown");
        expect(await deliverNotification(job!)).toBe("skipped");
        expect(await log()).toEqual([expect.objectContaining({ status: "unknown", sentAt: null })]);
        at("2028-11-04T11:59:59Z");
        expect(await notNotified(context, key)).toBe(false);
        at("2028-11-04T12:00:00Z");
        expect(await notNotified(context, key)).toBe(true);
        expect((await log())[0]?.status).toBe("unknown");

        const { id, text } = messages[0]!;
        await receipt(id, "DELIVERY_ACK");
        expect((await log())[0]?.status).toBe("unknown");
        await outbound(id, text);
        expect(await notNotified(context, key)).toBe(false);
        expect((await log())[0]?.status).toBe("sent");
        expect(messages).toHaveLength(1);
        expect(await queuedJobs("notification.deliver")).toHaveLength(1);
    });

    it("ends the confirmation wait after 24 hours when the Assignment is still upcoming", async () => {
        const state = await connectedChurch();
        const { person } = await personWithoutLogin(state.church, { phone });
        const service = await published(state, [person.id]);
        const key = { serviceId: service.id, ministryId: state.music.id };
        state.sendWith(async () => {
            throw Error("lost send response");
        });
        const [job] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(job!)).toBe("unknown");
        expect((await state.log())[0]).toMatchObject({ status: "unknown", error: null });
        at("2028-10-16T12:10:59Z");
        expect(await notNotified(state.context, key)).toBe(false);
        at("2028-10-16T12:11:00Z");
        expect(await notNotified(state.context, key)).toBe(true);
        expect((await state.log())[0]).toMatchObject({ status: "unknown", error: "confirmationMissing" });
        at("2028-10-16T12:15:00Z");
        const { id, text } = state.messages[0]!;
        await state.receipt(id, "DELIVERY_ACK");
        await state.outbound(id, text);
        expect(await notNotified(state.context, key)).toBe(false);
        expect(state.messages).toHaveLength(1);
    });

    it("retries a definitive transient refusal once per attempt after rechecking current eligibility", async () => {
        const state = await connectedChurch();
        const { church, log, messages, receipt } = state;
        const eligible = await personWithoutLogin(church, { name: "Still eligible", phone });
        const optedOut = await personWithoutLogin(church, { name: "Opts out", phone });
        await published(state, [eligible.person.id, optedOut.person.id]);
        state.sendWith(async () => ({ status: 429, body: "{}" }));
        const original = await queuedJobs("notification.deliver");
        await Promise.all(original.flatMap((job) => [deliverNotification(job), deliverNotification(job)]));
        expect(messages).toHaveLength(2);
        expect((await log()).map(({ status }) => status)).toEqual(["pending", "pending"]);

        await confirmWhatsAppOptOut(null, whatsAppOptOutToken(optedOut.person.id));
        state.sendWith(async (id) => acceptedByProvider(id));
        // A replay of the original jobs does not run the retries.
        await Promise.all(original.map(deliverNotification));
        expect(messages).toHaveLength(2);
        const retries = (await queuedJobs("notification.deliver")).filter((job) => job.whatsAppRetryOf);
        expect(retries).toHaveLength(2);
        at("2028-10-15T12:12:00Z");
        await Promise.all(retries.flatMap((job) => [deliverNotification(job), deliverNotification(job)]));
        expect(messages).toHaveLength(3);
        expect(messages[2]!.text).toContain("Still eligible");
        await Promise.all([receipt(messages[2]!.id, "DELIVERY_ACK"), receipt(messages[2]!.id, "DELIVERY_ACK")]);
        expect(await log()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ status: "sent", recipient: expect.objectContaining({ personId: eligible.person.id }) }),
                expect.objectContaining({ status: "failed", recipient: expect.objectContaining({ personId: optedOut.person.id }) }),
            ]),
        );
        expect(await queuedJobs("notification.deliver")).toHaveLength(4);
    });

    it("does not move a scheduled retry to a replacement EvolutionAPI server", async () => {
        const state = await connectedChurch();
        const { person } = await personWithoutLogin(state.church, { phone });
        await published(state, [person.id]);
        state.sendWith(async () => ({ status: 429, body: "{}" }));
        const [original] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(original!)).toBe("pending");
        const { actor } = await instanceAdministrator();
        await updateEvolutionSettings(actor, { serverUrl: "https://new-evolution.example.org", apiKey: "replacement-key" });
        await getChurchWhatsAppSettings(state.context);
        const retry = (await queuedJobs("notification.deliver")).find((job) => job.whatsAppRetryOf)!;
        at("2028-10-15T12:12:00Z");
        expect(await deliverNotification(retry)).toBe("failed");
        expect((await state.log())[0]).toMatchObject({ status: "failed", error: "providerChanged" });
        expect(state.messages).toHaveLength(1);
    });

    it("resends current details to the current number and prevents an older callback from replacing newer communicated details", async () => {
        const state = await connectedChurch();
        const { church, context, log, messages, outbound, receipt } = state;
        const { person } = await personWithoutLogin(church, { phone });
        const service = await published(state, [person.id]);
        state.sendWith(async () => {
            throw Error("lost send response");
        });
        const [original] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(original!)).toBe("unknown");
        const originalEntry = (await log())[0]!;

        at("2028-10-15T12:20:00Z");
        await updateService(context, service.id, { startTime: "11:00", endTime: "12:30" });
        await updatePerson(context, person.id, { phone: "+5511987654322" });
        expect(await queuedJobs("notification.deliver")).toEqual([original]);
        state.sendWith(async (id) => acceptedByProvider(id));
        expect(await resendDeliveryLogEntry(context, originalEntry.id)).toEqual({ resent: 1 });
        const resentEntry = (await log()).find(({ id }) => id !== originalEntry.id)!;
        expect(await deliverNotification({ deliveryId: resentEntry.id })).toBe("accepted");
        const [older, newer] = messages;
        expect(newer).toMatchObject({ number: "5511987654322", text: expect.stringContaining("11:00") });
        await receipt(newer!.id, "DELIVERY_ACK");
        await outbound(older!.id, older!.text);
        await receipt(older!.id, "DELIVERY_ACK");

        at("2028-10-15T13:00:00Z");
        await updateService(context, service.id, { startTime: "15:00", endTime: "16:30" });
        at("2028-10-15T13:11:00Z");
        await runDueNotifications();
        const next = (await log())[0]!;
        expect(next.assignments).toEqual([
            expect.objectContaining({
                change: "changed",
                startsAt: "2028-11-04T18:00:00.000Z",
                previous: expect.objectContaining({ startsAt: "2028-11-04T14:00:00.000Z" }),
            }),
        ]);
        expect((await log()).find(({ id }) => id === originalEntry.id)?.status).toBe("sent");
    });
});

describe("Waiting deliveries and buffered receipts", () => {
    it("stops counting a delivery never attempted 24 hours after it was queued", async () => {
        const state = await connectedChurch();
        const { person } = await personWithoutLogin(state.church, { phone });
        const service = await published(state, [person.id]);
        const key = { serviceId: service.id, ministryId: state.music.id };
        at("2028-10-16T12:10:59Z");
        expect(await notNotified(state.context, key)).toBe(false);
        at("2028-10-16T12:11:00Z");
        expect(await notNotified(state.context, key)).toBe(true);
        expect((await state.log())[0]).toMatchObject({ status: "pending" });
    });

    it("keeps a receipt that arrives before its message is bound for a day only", async () => {
        const state = await connectedChurch();
        const { person } = await personWithoutLogin(state.church, { phone });
        await published(state, [person.id]);
        state.sendWith(async () => {
            throw Error("lost send response");
        });
        const [job] = await queuedJobs("notification.deliver");
        expect(await deliverNotification(job!)).toBe("unknown");
        const { id, text } = state.messages[0]!;
        await state.receipt(id, "DELIVERY_ACK");
        // A status about a message the Church sent itself is buffered the same way, never matched
        await state.receipt("sent-by-the-church", "DELIVERY_ACK");
        expect(await db.evolutionDeliveryReceipt.count()).toBe(2);
        at("2028-10-16T12:11:01Z");
        await expireNotifications();
        expect(await db.evolutionDeliveryReceipt.count()).toBe(0);
        await state.outbound(id, text);
        expect((await state.log())[0]).toMatchObject({ status: "accepted" });
    });
});

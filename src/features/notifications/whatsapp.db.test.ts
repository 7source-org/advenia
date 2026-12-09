import { instanceAdministrator, personWithoutLogin, queuedJobs } from "@test/db/factories";
import { at, captureEmails, churchWithTwoMinistries, serviceFor } from "@test/db/notifications";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateMinistry } from "@/features/ministries/service";
import { removePerson } from "@/features/privacy/service";
import { getResponseLink } from "@/features/response-links/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { updateService } from "@/features/services/service";
import {
    confirmWhatsAppOptOut,
    getChurchWhatsAppSettings,
    updateChurchWhatsAppSettings,
    updateEvolutionSettings,
} from "@/features/whatsapp/service";
import { whatsAppOptOutToken } from "@/features/whatsapp/opt-out-token";
import { requestOutbound } from "@/lib/webhooks/http";
import { reconcileEvolutionDelivery } from "./evolution-delivery";
import { deliveryLogQuery } from "./schemas";
import { deliverNotification, listDeliveryLog, runDueNotifications } from "./service";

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
    let send = (id: string) =>
        Promise.resolve({
            status: 201,
            body: JSON.stringify({ key: { id, fromMe: true }, instanceId, status: "PENDING" }),
        });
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

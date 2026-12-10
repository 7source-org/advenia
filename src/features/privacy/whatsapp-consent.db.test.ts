import { queuedJobs } from "@test/db/factories";
import { at, captureEmails, serviceFor } from "@test/db/notifications";
import { queuedEmails } from "@test/db/emails";
import { type ConnectedChurch, acceptedByProvider, connectedChurch } from "@test/db/whatsapp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deliverNotification, runDueNotifications } from "@/features/notifications/service";
import { getPerson, registerPerson, updatePerson } from "@/features/persons/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { updateChurchWhatsAppSettings, updateEvolutionSettings } from "@/features/whatsapp/service";
import { confirmWhatsAppOptOut } from "@/features/whatsapp/opt-out";
import { whatsAppOptOutToken } from "@/features/whatsapp/opt-out-token";
import { requestOutbound } from "@/lib/webhooks/http";
import { listChurchAuditLogs } from "@/features/audit/service";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { updateChurch } from "@/features/churches/service";
import {
    getConsentPage,
    giveConsent,
    refuseConsent,
    requestAllConsent,
    publishNotice,
    requestConsent,
    revokeConsent,
    runConsentRequests,
} from "./service";

vi.mock("@/lib/webhooks/http", { spy: true });
captureEmails();

const phone = "+5511987654321";

beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
});

const delivered = new Set<string>();
beforeEach(() => delivered.clear());
/** Runs every delivery job not run yet, as the worker would. */
async function deliverAll() {
    const jobs = (await queuedJobs("notification.deliver")).filter(({ deliveryId }) => !delivered.has(deliveryId));
    jobs.forEach(({ deliveryId }) => delivered.add(deliveryId));
    const outcomes = [];
    for (const job of jobs) outcomes.push(await deliverNotification(job));
    return outcomes;
}
const consentTokenIn = (text: string) => text.match(/\/consent\/([\w.-]+)/)?.[1];
const manageTokenIn = (text: string) => text.match(/\/consent-management\/([\w.-]+)/)?.[1];

/** A phone-only adult asked for Consent on WhatsApp, then scheduled in a published Music Schedule. */
async function scheduledAwaitingConsent(state: ConnectedChurch) {
    const person = await registerPerson(state.context, { name: "Phone Only", phone });
    const service = await serviceFor(state.context, [state.music.id], "2028-11-04");
    const key = { serviceId: service.id, ministryId: state.music.id };
    await addAssignment(state.context, key, { personId: person.id, positionId: implicitPositionId(state.music.id) });
    await publishSchedule(state.context, key);
    at("2028-10-15T12:11:00Z");
    await runDueNotifications();
    await deliverAll();
    const request = state.messages.find(({ text }) => consentTokenIn(text));
    const page = await getConsentPage(null, consentTokenIn(request!.text)!);
    return { person, token: consentTokenIn(request!.text)!, answer: { language: page.notice.language, version: page.notice.version } };
}
const assignmentMessages = (state: ConnectedChurch) => state.messages.filter(({ text }) => text.includes("Music"));

describe("Consent requests through EvolutionAPI", () => {
    it("asks a phone-only adult on WhatsApp, and their answer there is the proof", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const person = await registerPerson(state.context, { name: "Phone Only", phone });
        expect(person.consent?.state).toBe("pending");
        expect(await state.log()).toEqual([
            expect.objectContaining({
                kind: "consentRequest",
                channel: "whatsapp",
                status: "pending",
                recipient: expect.objectContaining({ kind: "person" }),
            }),
        ]);
        await deliverAll();
        expect(state.messages).toHaveLength(1);
        const { number, text } = state.messages[0]!;
        expect(number).toBe(phone.slice(1));
        const token = consentTokenIn(text)!;
        const page = await getConsentPage(null, token);
        expect(page).toMatchObject({ person: { name: "Phone Only" }, state: "pending" });
        await giveConsent(null, token, { language: page.notice.language, version: page.notice.version });
        expect((await getPerson(state.context, person.id)).consent).toMatchObject({ state: "given", channel: "whatsapp" });
    });

    it("holds the Assignment details until Consent, then releases them on WhatsApp", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { token, answer } = await scheduledAwaitingConsent(state);
        expect(state.messages).toHaveLength(1);
        expect(assignmentMessages(state)).toEqual([]);
        await giveConsent(null, token, answer);
        await deliverAll();
        expect(state.messages.some(({ text }) => manageTokenIn(text))).toBe(true);
        await runDueNotifications();
        await deliverAll();
        expect(assignmentMessages(state)).toHaveLength(1);
    });

    it("never sends held details to someone who refuses", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { token, answer } = await scheduledAwaitingConsent(state);
        await refuseConsent(null, token, answer);
        await runDueNotifications();
        await deliverAll();
        expect(assignmentMessages(state)).toEqual([]);
    });

    it("skips released details still queued when Consent is revoked first", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { token, answer } = await scheduledAwaitingConsent(state);
        const { manageToken } = await giveConsent(null, token, answer);
        await runDueNotifications();
        await revokeConsent(null, manageToken!);
        await deliverAll();
        expect(assignmentMessages(state)).toEqual([]);
        expect(await state.log()).toEqual(
            expect.arrayContaining([expect.objectContaining({ kind: "assignments", channel: "whatsapp", status: "failed" })]),
        );
    });

    it("sends only the current request when it was resent before the first attempt", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const person = await registerPerson(state.context, { name: "Phone Only", phone });
        await requestConsent(state.context, person.id);
        await deliverAll();
        expect(state.messages).toHaveLength(1);
        expect(await getConsentPage(null, consentTokenIn(state.messages[0]!.text)!)).toMatchObject({ state: "pending" });
        expect((await state.log()).map(({ status, error }) => [status, error]).sort()).toEqual([
            ["accepted", null],
            ["failed", "superseded"],
        ]);
    });

    it("never retries a refused request once a newer one replaced it", async () => {
        const state = await connectedChurch({ requireConsent: true });
        state.sendWith(async () => ({ status: 429, body: "{}" }));
        const person = await registerPerson(state.context, { name: "Phone Only", phone });
        await deliverAll();
        expect((await state.log()).map(({ status, error }) => [status, error])).toEqual([["pending", "retryScheduled"]]);
        state.sendWith(async (id) => acceptedByProvider(id));
        await requestConsent(state.context, person.id);
        await deliverAll();
        expect(state.messages).toHaveLength(2);
        expect(await getConsentPage(null, consentTokenIn(state.messages[1]!.text)!)).toMatchObject({ state: "pending" });
        expect((await state.log()).map(({ status, error }) => [status, error]).sort()).toEqual([
            ["accepted", null],
            ["failed", "superseded"],
        ]);
    });

    it("asks the new number when the phone changes before the attempt, never the former one", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const person = await registerPerson(state.context, { name: "Phone Only", phone });
        const replacement = "+5511912345678";
        await updatePerson(state.context, person.id, { phone: replacement });
        await deliverAll();
        expect(state.messages.map(({ number }) => number)).toEqual([replacement.slice(1)]);
        expect(await getConsentPage(null, consentTokenIn(state.messages[0]!.text)!)).toMatchObject({ state: "pending" });
    });

    it.each<[string, (state: ConnectedChurch, personId: string) => Promise<unknown>, string]>([
        ["the Person turns WhatsApp off", (_, personId) => confirmWhatsAppOptOut(null, whatsAppOptOutToken(personId)), "ineligible"],
        ["the Church turns WhatsApp off", ({ context }) => updateChurchWhatsAppSettings(context, { provider: "off" }), "ineligible"],
        [
            "the Instance makes EvolutionAPI unavailable",
            ({ instanceAdministrator }) => updateEvolutionSettings(instanceAdministrator, { enabled: false }),
            "providerUnavailable",
        ],
    ])("keeps the e-mail but skips WhatsApp when %s before the attempt", async (_, change, reason) => {
        const state = await connectedChurch({ requireConsent: true });
        const person = await registerPerson(state.context, { name: "Both", phone, email: "both@example.org" });
        await change(state, person.id);
        await deliverAll();
        expect(state.messages).toEqual([]);
        expect((await queuedEmails()).filter(({ template }) => template === "consent-request")).toHaveLength(1);
        expect(await state.log()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ channel: "email", status: "sent" }),
                expect.objectContaining({ channel: "whatsapp", status: "failed", error: reason }),
            ]),
        );
    });

    it("needs an e-mail for a phone-only adult while the Church has WhatsApp off", async () => {
        const state = await connectedChurch({ requireConsent: true });
        await updateChurchWhatsAppSettings(state.context, { provider: "off" });
        const person = await registerPerson(state.context, { name: "Phone Only", phone });
        expect(person.consent?.state).toBe("notRequested");
        await expect(requestConsent(state.context, person.id)).rejects.toMatchObject({ code: "CONSENT_RECIPIENT_REQUIRED" });
        expect(await state.log()).toEqual([]);
    });

    it("includes phone-only adults in the bulk request, audited as WhatsApp", async () => {
        const state = await connectedChurch();
        const person = await registerPerson(state.context, { name: "Phone Only", phone });
        await publishNotice(state.context, {});
        // The administrator, by e-mail, and the phone-only adult
        expect(await requestAllConsent(state.context)).toEqual({ count: 2 });
        for (const job of await queuedJobs("privacy.consent-requests")) await runConsentRequests(job);
        expect((await getPerson(state.context, person.id)).consent?.state).toBe("pending");
        await deliverAll();
        expect(state.messages.map(({ text }) => consentTokenIn(text))).toEqual([expect.any(String)]);
        const audit = await listChurchAuditLogs(state.context, listAuditLogsQuery.parse({ action: "consent.request" }));
        expect(audit.data.find(({ entityId }) => entityId === person.id)).toMatchObject({
            metadata: { channel: "whatsapp", whatsapp: true, bulk: true },
        });
    });

    it("asks a phone-only adult scheduled in a publication, holding its details", async () => {
        const state = await connectedChurch();
        const person = await registerPerson(state.context, { name: "Phone Only", phone });
        await updateChurch(state.context.actor, state.church.id, { requireConsent: true });
        await publishNotice(state.context, {});
        const service = await serviceFor(state.context, [state.music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: state.music.id };
        await addAssignment(state.context, key, { personId: person.id, positionId: implicitPositionId(state.music.id) });
        await publishSchedule(state.context, key);
        at("2028-10-15T12:11:00Z");
        await runDueNotifications();
        await deliverAll();
        expect((await getPerson(state.context, person.id)).consent?.state).toBe("pending");
        expect(state.messages.map(({ text }) => !!consentTokenIn(text))).toEqual([true]);
        expect(assignmentMessages(state)).toEqual([]);
    });
});

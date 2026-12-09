import { queuedJobs } from "@test/db/factories";
import { at, captureEmails, serviceFor } from "@test/db/notifications";
import { type ConnectedChurch, connectedChurch } from "@test/db/whatsapp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deliverNotification, runDueNotifications } from "@/features/notifications/service";
import { registerPerson, updatePerson } from "@/features/persons/service";
import { addAssignment, getSchedule, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { confirmWhatsAppOptOut } from "@/features/whatsapp/opt-out";
import { requestOutbound } from "@/lib/webhooks/http";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { chooseWhatsAppDestinations, getConsentManagement, getConsentPage, giveConsent } from "./service";

vi.mock("@/lib/webhooks/http", { spy: true });
captureEmails();

const minorPhone = "+5511987654321";
const guardianPhone = "+5511912345678";

beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
});

const delivered = new Set<string>();
beforeEach(() => delivered.clear());
/** Runs every delivery job not run yet, as the worker would. */
async function deliverAll() {
    for (const job of (await queuedJobs("notification.deliver")).filter(({ deliveryId }) => !delivered.has(deliveryId))) {
        delivered.add(job.deliveryId);
        await deliverNotification(job);
    }
}
const consentTokenIn = (text: string) => text.match(/\/consent\/([\w.-]+)/)?.[1];
const manageTokenIn = (text: string) => text.match(/\/consent-management\/([\w.-]+)/)?.[1];
const optOutTokenIn = (text: string) => text.match(/\/whatsapp-opt-out\/([\w.-]+)/)?.[1];
const to = (phone: string) => phone.slice(1);
const assignmentMessages = (state: ConnectedChurch) => state.messages.filter(({ text }) => text.includes("Music"));

/** A minor whose Guardian answered the Consent request that reached them on WhatsApp: the Guardian's manage token. */
async function minorWithConsent(state: ConnectedChurch, contacts: { phone?: string | null } = {}) {
    const phone = contacts.phone === undefined ? minorPhone : contacts.phone;
    const person = await registerPerson(state.context, {
        name: "Young Singer",
        ...(phone && { phone }),
        guardian: { name: "Parent", phone: guardianPhone, email: null },
    });
    await deliverAll();
    const request = state.messages.findLast(({ text }) => consentTokenIn(text));
    const token = consentTokenIn(request!.text)!;
    const page = await getConsentPage(null, token);
    const { manageToken } = await giveConsent(null, token, {
        language: page.notice.language,
        version: page.notice.version,
        guardianConfirmed: true,
    });
    await deliverAll();
    return { person, manageToken: manageToken!, request: request! };
}

/** Publishes a Music Assignment for the Person and runs the Notifications that are due. */
async function publishFor(state: ConnectedChurch, personId: string, date = "2028-11-04") {
    const service = await serviceFor(state.context, [state.music.id], date);
    const key = { serviceId: service.id, ministryId: state.music.id };
    await addAssignment(state.context, key, { personId, positionId: implicitPositionId(state.music.id) });
    await publishSchedule(state.context, key);
    at("2028-10-15T12:11:00Z");
    await runDueNotifications();
    return key;
}

async function notNotified(state: ConnectedChurch, key: { serviceId: string; ministryId: string }) {
    const schedule = await getSchedule(state.context, key);
    return schedule.positions.flatMap(({ assignments }) => assignments)[0]?.notNotified;
}

const choose = (token: string, choice: { minor: boolean; guardian: boolean }) =>
    chooseWhatsAppDestinations(null, token, { ...choice, guardianConfirmed: true });

describe("A minor's WhatsApp destinations", () => {
    it("asks the Guardian for Consent on their number, and confirms there with the link to choose destinations", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { request, manageToken } = await minorWithConsent(state);
        expect(request.number).toBe(to(guardianPhone));
        expect(state.messages.some(({ number }) => number === to(minorPhone))).toBe(false);
        const confirmation = state.messages.find(({ text }) => manageTokenIn(text));
        expect(confirmation?.number).toBe(to(guardianPhone));
        expect(await state.log()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "consentRequest",
                    channel: "whatsapp",
                    recipient: expect.objectContaining({ kind: "guardian" }),
                }),
            ]),
        );
        expect((await getConsentManagement(null, manageToken)).whatsAppDestinations).toEqual({ minor: false, guardian: false });
    });

    it("sends nothing on WhatsApp for the minor until the Guardian chooses", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { person } = await minorWithConsent(state);
        await publishFor(state, person.id);
        await deliverAll();
        expect(assignmentMessages(state)).toEqual([]);
    });

    it("counts a confirmed send to the Guardian when theirs is the sole destination", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { person, manageToken } = await minorWithConsent(state);
        expect(await choose(manageToken, { minor: false, guardian: true })).toEqual({ minor: false, guardian: true });
        const audit = await listChurchAuditLogs(state.context, listAuditLogsQuery.parse({ action: "person.whatsapp-destinations" }));
        expect(audit.data.map(({ entityId, metadata }) => ({ entityId, metadata }))).toEqual([
            { entityId: person.id, metadata: { via: "consentManagement", minor: false, guardian: true } },
        ]);
        const key = await publishFor(state, person.id);
        await deliverAll();
        const [message] = assignmentMessages(state);
        expect(assignmentMessages(state)).toHaveLength(1);
        expect(message!.number).toBe(to(guardianPhone));
        await state.receipt(message!.id, "DELIVERY_ACK");
        expect(await notNotified(state, key)).toBe(false);
    });

    it("sends both numbers, counting the minor's copy and not the Guardian's alongside it", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { person, manageToken } = await minorWithConsent(state);
        await choose(manageToken, { minor: true, guardian: true });
        const key = await publishFor(state, person.id);
        await deliverAll();
        expect(
            assignmentMessages(state)
                .map(({ number }) => number)
                .sort(),
        ).toEqual([to(guardianPhone), to(minorPhone)].sort());
        const guardianCopy = assignmentMessages(state).find(({ number }) => number === to(guardianPhone))!;
        const minorCopy = assignmentMessages(state).find(({ number }) => number === to(minorPhone))!;
        await state.receipt(guardianCopy.id, "DELIVERY_ACK");
        await state.receipt(minorCopy.id, "ERROR");
        expect(await notNotified(state, key)).toBe(true);
    });

    it("sends one copy when both chosen numbers are the same", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { person, manageToken } = await minorWithConsent(state, { phone: guardianPhone });
        await choose(manageToken, { minor: true, guardian: true });
        const key = await publishFor(state, person.id);
        await deliverAll();
        expect(assignmentMessages(state)).toHaveLength(1);
        await state.receipt(assignmentMessages(state)[0]!.id, "DELIVERY_ACK");
        expect(await notNotified(state, key)).toBe(false);
    });

    it("keeps separate Notifications for two minors sharing the Guardian's number", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const first = await minorWithConsent(state);
        const second = await minorWithConsent(state, { phone: null });
        await choose(first.manageToken, { minor: false, guardian: true });
        await choose(second.manageToken, { minor: false, guardian: true });
        await publishFor(state, first.person.id);
        await publishFor(state, second.person.id, "2028-11-11");
        at("2028-10-15T12:30:00Z");
        await runDueNotifications();
        await deliverAll();
        expect(assignmentMessages(state).map(({ number }) => number)).toEqual([to(guardianPhone), to(guardianPhone)]);
    });

    it("applies the current choice to a queued send", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { person, manageToken } = await minorWithConsent(state);
        await choose(manageToken, { minor: true, guardian: false });
        await publishFor(state, person.id);
        await choose(manageToken, { minor: false, guardian: true });
        await deliverAll();
        expect(assignmentMessages(state)).toEqual([]);
        expect(await state.log()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ kind: "assignments", channel: "whatsapp", status: "failed", error: "ineligible" }),
            ]),
        );
    });

    it("sends a queued Guardian copy to the Guardian's current number", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { person, manageToken } = await minorWithConsent(state);
        await choose(manageToken, { minor: false, guardian: true });
        await publishFor(state, person.id);
        const newNumber = "+5511955554444";
        await updatePerson(state.context, person.id, { guardian: { name: "Parent", phone: newNumber, email: null } });
        await deliverAll();
        expect(assignmentMessages(state).map(({ number }) => number)).toEqual([to(newNumber)]);
    });

    it("forgets the choice when the Guardian changes", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { person, manageToken } = await minorWithConsent(state);
        await choose(manageToken, { minor: true, guardian: true });
        await publishFor(state, person.id);
        await updatePerson(state.context, person.id, { guardian: { name: "Other Parent", phone: guardianPhone, email: null } });
        await deliverAll();
        expect(assignmentMessages(state)).toEqual([]);
        const token = consentTokenIn(state.messages.findLast(({ text }) => consentTokenIn(text))!.text)!;
        const page = await getConsentPage(null, token);
        const { manageToken: newToken } = await giveConsent(null, token, {
            language: page.notice.language,
            version: page.notice.version,
            guardianConfirmed: true,
        });
        expect((await getConsentManagement(null, newToken!)).whatsAppDestinations).toEqual({ minor: false, guardian: false });
    });

    it("lets the Guardian stop their copies from the message", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { person, manageToken } = await minorWithConsent(state);
        await choose(manageToken, { minor: false, guardian: true });
        await publishFor(state, person.id);
        await deliverAll();
        const optOut = optOutTokenIn(assignmentMessages(state)[0]!.text)!;
        expect(await confirmWhatsAppOptOut(null, optOut)).toMatchObject({ person: { name: "Young Singer" }, optedOut: true });
        expect((await getConsentManagement(null, manageToken)).whatsAppDestinations).toEqual({ minor: false, guardian: false });
        await choose(manageToken, { minor: false, guardian: true });
        await updatePerson(state.context, person.id, { guardian: { name: "Other Parent", phone: guardianPhone, email: null } });
        await expect(confirmWhatsAppOptOut(null, optOut)).rejects.toMatchObject({ status: 404 });
    });

    it("requires the Guardian's confirmation, a minor and a number for each destination chosen", async () => {
        const state = await connectedChurch({ requireConsent: true });
        const { manageToken } = await minorWithConsent(state, { phone: null });
        await expect(
            chooseWhatsAppDestinations(null, manageToken, { minor: false, guardian: true, guardianConfirmed: false }),
        ).rejects.toMatchObject({ status: 400, code: "GUARDIAN_CONFIRMATION_REQUIRED" });
        await expect(choose(manageToken, { minor: true, guardian: false })).rejects.toMatchObject({
            status: 400,
            code: "WHATSAPP_DESTINATION_UNAVAILABLE",
        });
        await expect(choose("forged", { minor: false, guardian: true })).rejects.toMatchObject({ status: 404 });
        await expect(
            chooseWhatsAppDestinations({ ...state.context.actor, via: "apiKey" }, manageToken, {
                minor: false,
                guardian: true,
                guardianConfirmed: true,
            }),
        ).rejects.toMatchObject({ status: 403 });

        const adult = await registerPerson(state.context, { name: "Adult", phone: "+5511933332222" });
        await deliverAll();
        const token = consentTokenIn(state.messages.findLast(({ number }) => number === "5511933332222")!.text)!;
        const page = await getConsentPage(null, token);
        const { manageToken: adultToken } = await giveConsent(null, token, {
            language: page.notice.language,
            version: page.notice.version,
        });
        expect(adult.minor).toBe(false);
        expect((await getConsentManagement(null, adultToken!)).whatsAppDestinations).toBeNull();
        await expect(choose(adultToken!, { minor: true, guardian: false })).rejects.toMatchObject({
            status: 409,
            code: "WHATSAPP_DESTINATIONS_MINOR_ONLY",
        });
    });
});

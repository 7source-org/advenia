import { personWithoutLogin, queuedJobs } from "@test/db/factories";
import { at, captureEmails, loginIn, serviceFor } from "@test/db/notifications";
import { type MetaChurch, metaChurch, metaCredentials, signedMetaEvent } from "@test/db/whatsapp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry } from "@/features/ministries/service";
import { registerPerson, updateMyProfile, updatePerson } from "@/features/persons/service";
import { getConsentPage, publishNotice, requestConsent } from "@/features/privacy/service";
import { confirmResponseLink, getResponseLink } from "@/features/response-links/service";
import { addAssignment, getSchedule, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { acceptSwap, createSwap, refuseSwap } from "@/features/swaps/service";
import { confirmWhatsAppOptOut, reconcileMetaWebhook, updateChurchWhatsAppSettings } from "@/features/whatsapp/service";
import { whatsAppOptOutToken } from "@/features/whatsapp/opt-out-token";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { requestOutbound } from "@/lib/webhooks/http";
import { runDueReminders } from "./reminders";
import { deliverNotification, getWhatsAppAction, runDueNotifications } from "./service";

vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), requestOutbound: vi.fn() }));
captureEmails();

const phone = "+5511987654321";
const origin = env.NEXT_PUBLIC_APP_URL;
beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
    env.NEXT_PUBLIC_APP_URL = "https://advenia.example.org";
});
afterEach(() => {
    env.NEXT_PUBLIC_APP_URL = origin;
});

async function publish(state: MetaChurch, people: string[], ministries = [state.music.id]) {
    const service = await serviceFor(state.context, ministries, "2028-11-04");
    for (const ministryId of ministries) {
        const key = { serviceId: service.id, ministryId };
        for (const personId of people) await addAssignment(state.context, key, { personId, positionId: implicitPositionId(ministryId) });
        await publishSchedule(state.context, key);
    }
    at("2028-10-15T12:11:00Z");
    await runDueNotifications();
    return service;
}

const deliverAll = async () => Promise.all((await queuedJobs("notification.deliver")).map(deliverNotification));
const whatsApp = async (state: MetaChurch) => (await state.log()).filter(({ channel }) => channel === "whatsapp");

async function notNotified(state: MetaChurch, serviceId: string) {
    const schedule = await getSchedule(state.context, { serviceId, ministryId: state.music.id });
    return schedule.positions.flatMap(({ assignments }) => assignments)[0]?.notNotified;
}

/** An authorized phone-only adult. */
async function authorizedPerson(state: MetaChurch, overrides: Parameters<typeof personWithoutLogin>[1] = {}) {
    const found = await personWithoutLogin(state.church, { phone, language: "en", ...overrides });
    await state.authorize(found.person.id);
    return found;
}

describe("Meta Notifications", () => {
    it("sends one approved summary for a grouped publication whose button opens details and explicit actions", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { person } = await authorizedPerson(state);
        const service = await publish(state, [person.id], [state.music.id, state.welcome.id]);
        await deliverAll();

        expect(state.sends).toHaveLength(1);
        const [sent] = state.sends;
        expect(sent).toMatchObject({ to: phone.slice(1), language: "en", params: { church: "Central Church", count: "2" } });
        expect(sent!.name).toMatch(/^advenia_assignments_[0-9a-f]{10}$/);
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "accepted", error: null })]);

        // Opening the button reads the grouped details and changes nothing
        const details = await getWhatsAppAction(null, sent!.buttonSuffix!);
        expect(details).toMatchObject({
            type: "details",
            guardian: false,
            church: { name: "Central Church" },
            person: { name: person.name },
        });
        if (details.type !== "details") throw Error("details expected");
        expect(details.assignments.map(({ ministry }) => ministry).sort()).toEqual(["Music", "Welcome"]);
        for (const { responseToken } of details.assignments)
            expect(await getResponseLink(null, responseToken!)).toMatchObject({ assignment: { status: "pending" } });
        expect(await confirmResponseLink(null, details.assignments[0]!.responseToken!, {})).toMatchObject({
            assignment: { status: "confirmed" },
        });

        // Acceptance and departure from Meta's servers count for nothing; delivery confirms it
        await state.status(sent!, "sent");
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "accepted" })]);
        await Promise.all([state.status(sent!, "delivered"), state.status(sent!, "delivered")]);
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "sent" })]);
        expect(await notNotified(state, service.id)).toBe(false);
        await state.status(sent!, "failed");
        await state.status(sent!, "read");
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "failed", error: "providerFailure" })]);
    });

    it("refuses invalid, altered and API key access to the details", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { person } = await authorizedPerson(state);
        await publish(state, [person.id]);
        await deliverAll();
        const suffix = state.sends[0]!.buttonSuffix!;
        await expect(getWhatsAppAction(null, `${suffix}x`)).rejects.toMatchObject({ status: 404, code: "WHATSAPP_ACTION_NOT_FOUND" });
        await expect(getWhatsAppAction(null, "unknown~value")).rejects.toMatchObject({ status: 404 });
        await expect(
            getWhatsAppAction({ userId: "user", role: "admin", via: "apiKey", scopes: ["read"] } as never, suffix),
        ).rejects.toMatchObject({ status: 403 });
        // The token is not a Response link, nor the other way around
        await expect(getResponseLink(null, suffix)).rejects.toMatchObject({ status: 404 });
    });

    it("skips Meta without an approved Utility variant in the resolved language, and approval replays nothing", async () => {
        const state = await metaChurch();
        await state.approve("assignments", "en");
        const { person } = await authorizedPerson(state, { email: "joao@example.org", language: "pt-BR" });
        const service = await publish(state, [person.id]);
        await deliverAll();
        expect(state.sends).toHaveLength(0);
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "failed", error: "templateUnavailable" })]);
        expect((await state.log()).find(({ channel }) => channel === "email")).toMatchObject({ status: "sent" });
        expect(await notNotified(state, service.id)).toBe(false);

        await state.approve("assignments", "pt-BR");
        await deliverAll();
        at("2028-10-15T13:00:00Z");
        await runDueNotifications();
        await deliverAll();
        expect(state.sends).toHaveLength(0);
    });

    it.each([
        ["paused", "PAUSED", "message_template_status_update", "templatePaused"],
        ["classified Marketing", "MARKETING", "template_category_update", "templateMarketing"],
    ])("records a %s template and continues other channels", async (_, event, field, reason) => {
        const state = await metaChurch();
        await state.approve("assignments");
        await state.templateStatus("assignments", "en", event, field);
        const { person } = await authorizedPerson(state, { email: "ana@example.org" });
        await publish(state, [person.id]);
        await deliverAll();
        expect(state.sends).toHaveLength(0);
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "failed", error: reason })]);
        expect((await state.log()).find(({ channel }) => channel === "email")).toMatchObject({ status: "sent" });
    });

    it("skips new sends needing a link after a domain change while earlier links keep working", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const first = await authorizedPerson(state, { name: "First" });
        await publish(state, [first.person.id]);
        await deliverAll();
        const earlier = state.sends[0]!.buttonSuffix!;

        env.NEXT_PUBLIC_APP_URL = "https://new.example.org";
        const second = await authorizedPerson(state, { name: "Second", phone: "+5511912345678" });
        const service = await serviceFor(state.context, [state.music.id], "2028-11-11");
        const key = { serviceId: service.id, ministryId: state.music.id };
        await addAssignment(state.context, key, { personId: second.person.id, positionId: implicitPositionId(state.music.id) });
        await publishSchedule(state.context, key);
        at("2028-10-15T12:30:00Z");
        await runDueNotifications();
        await deliverAll();
        expect(state.sends).toHaveLength(1);
        expect((await whatsApp(state)).find(({ recipient }) => recipient.personId === second.person.id)).toMatchObject({
            status: "failed",
            error: "templateOriginChanged",
        });
        expect(await getWhatsAppAction(null, earlier)).toMatchObject({ type: "details", person: { name: "First" } });
    });

    it("rechecks authorization, number and opt-out before the job sends", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const changed = await authorizedPerson(state, { name: "Changed" });
        const optedOut = await authorizedPerson(state, { name: "Opted out", phone: "+5511912345678" });
        const kept = await authorizedPerson(state, { name: "Kept", phone: "+5511923456789" });
        await publish(state, [changed.person.id, optedOut.person.id, kept.person.id]);
        await updatePerson(state.context, changed.person.id, { phone: "+5511934567890" });
        await confirmWhatsAppOptOut(null, whatsAppOptOutToken(optedOut.person.id));
        await deliverAll();
        expect(state.sends.map(({ to }) => to)).toEqual(["5511923456789"]);
        const failed = (await whatsApp(state)).filter(({ status }) => status === "failed");
        expect(failed.map(({ recipient }) => recipient.personId).sort()).toEqual([changed.person.id, optedOut.person.id].sort());
        expect(failed.every(({ error }) => error === "ineligible")).toBe(true);
    });

    it("reconciles a status that arrives while the send response is lost, and ignores other senders' statuses", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { person } = await authorizedPerson(state);
        const service = await publish(state, [person.id]);
        state.sendWith(async () => {
            throw Error("connection reset");
        });
        await deliverAll();
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "unknown" })]);
        const sent = state.sends[0]!;
        await state.status(sent, "delivered", { phoneNumberId: "2999999" });
        await state.status({ ...sent, callbackData: "forged.reference" }, "delivered");
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "unknown" })]);
        const forged = signedMetaEvent({ object: "whatsapp_business_account", entry: [] }, "another-secret");
        await expect(reconcileMetaWebhook(forged.body, forged.signature)).rejects.toMatchObject({ status: 401 });

        await state.status(sent, "delivered");
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "sent" })]);
        expect(await notNotified(state, service.id)).toBe(false);
        // Once bound, a status without the reference still finds the attempt; a duplicate changes nothing
        await state.status(sent, "failed", { echo: false });
        await state.status(sent, "delivered", { echo: false });
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "failed" })]);
        expect(await queuedJobs("notification.deliver")).toHaveLength(1);
    });

    it("retries a transient refusal through Meta only, and never after the Church moved the attempt's provider away", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { person } = await authorizedPerson(state);
        await publish(state, [person.id]);
        state.sendWith(async () => ({ status: 429, body: JSON.stringify({ error: { code: 130429 } }) }));
        await deliverAll();
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "pending", error: "retryScheduled" })]);
        const retry = (await queuedJobs("notification.deliver")).find((job) => job.whatsAppRetryOf)!;

        state.sendWith(async (id) => ({ status: 200, body: JSON.stringify({ messages: [{ id }] }) }));
        await updateChurchWhatsAppSettings(state.context, { provider: "off" });
        expect(await deliverNotification(retry)).toBe("failed");
        expect(state.sends).toHaveLength(1);
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "failed", error: "ineligible" })]);
    });

    it("retries a transient refusal through the same sender while the recipient still qualifies", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { person } = await authorizedPerson(state);
        await publish(state, [person.id]);
        state.sendWith(async () => ({ status: 400, body: JSON.stringify({ error: { code: 131056 } }) }));
        await deliverAll();
        const retry = (await queuedJobs("notification.deliver")).find((job) => job.whatsAppRetryOf)!;
        state.sendWith(async (id) => ({ status: 200, body: JSON.stringify({ messages: [{ id }] }) }));
        expect(await deliverNotification(retry)).toBe("accepted");
        expect(await deliverNotification(retry)).toBe("skipped");
        expect(state.sends).toHaveLength(2);
        // The first attempt's late status cannot change the delivery the second attempt now stands for
        await state.status(state.sends[0]!, "delivered");
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "accepted" })]);
    });

    it("records a definite non-transient refusal without retrying", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { person } = await authorizedPerson(state);
        await publish(state, [person.id]);
        state.sendWith(async () => ({ status: 400, body: JSON.stringify({ error: { code: 131026 } }) }));
        await deliverAll();
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "failed", error: "rejected" })]);
        expect((await queuedJobs("notification.deliver")).filter((job) => job.whatsAppRetryOf)).toEqual([]);
    });

    it("dispatches a queued delivery through the provider the Church has at the first attempt", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { person } = await authorizedPerson(state);
        await updateChurchWhatsAppSettings(state.context, { provider: "off" });
        await updateChurchWhatsAppSettings(state.context, { provider: "meta" });
        await publish(state, [person.id]);
        // Queued while Meta was selected; the Church turned WhatsApp off before the first attempt
        await updateChurchWhatsAppSettings(state.context, { provider: "off" });
        await deliverAll();
        expect(state.sends).toHaveLength(0);
        expect(await whatsApp(state)).toEqual([expect.objectContaining({ status: "failed", error: "ineligible" })]);
    });

    it("sends a Consent request whose button opens the Consent page, never Assignment details", async () => {
        const state = await metaChurch();
        await state.approve("consent_request");
        await publishNotice(state.context, {});
        const { person } = await authorizedPerson(state);
        await requestConsent(state.context, person.id);
        await deliverAll();
        expect(state.sends).toHaveLength(1);
        const suffix = state.sends[0]!.buttonSuffix!;
        expect(suffix).toMatch(/^consent~/);
        const action = await getWhatsAppAction(null, suffix);
        if (action.type !== "consent") throw Error("consent expected");
        expect(await getConsentPage(null, action.consentToken)).toMatchObject({ person: { name: person.name } });
        expect(await db.metaDeliveryAttempt.count()).toBe(1);
    });

    it("sends a minor's Notification to the Guardian's authorized number, whose details answer for the minor", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const guardianPhone = "+5511944332211";
        const person = await registerPerson(state.context, {
            name: "Young Singer",
            phone,
            language: "en",
            guardian: { name: "Parent", phone: guardianPhone, email: "parent@example.com" },
        });
        await state.authorize(person.id, "guardian");
        await db.link.updateMany({ where: { personId: person.id }, data: { whatsAppToMinor: true, whatsAppToGuardian: true } });
        await publish(state, [person.id]);
        await deliverAll();
        // The minor's own number has no authorization: only the Guardian's copy goes
        expect(state.sends.map(({ to }) => to)).toEqual([guardianPhone.slice(1)]);
        const details = await getWhatsAppAction(null, state.sends[0]!.buttonSuffix!);
        expect(details).toMatchObject({ type: "details", guardian: true, person: { name: "Young Singer" } });
        if (details.type !== "details") throw Error("details expected");
        expect(details.optOutToken).not.toBe(whatsAppOptOutToken(person.id));
    });

    it("holds Assignment details while the Church requires a Consent the Person has not given", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { person } = await authorizedPerson(state);
        await publishNotice(state.context, {});
        await updateChurch(state.context.actor, state.church.id, { requireConsent: true });
        await publish(state, [person.id]);
        await deliverAll();
        expect(state.sends).toHaveLength(0);
    });

    it("keeps the scope of a message to the sender it went through", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { person } = await authorizedPerson(state);
        await publish(state, [person.id]);
        await deliverAll();
        const attempt = await db.metaDeliveryAttempt.findFirstOrThrow({ select: { scope: true, messageKey: true } });
        // Neither the recipient nor the message id is kept in clear
        expect(JSON.stringify(attempt)).not.toContain(phone.slice(1));
        expect(JSON.stringify(attempt)).not.toContain(state.sends[0]!.id);
        expect(metaCredentials.phoneNumberId).toBe("2000002");
    });
});

describe("The Welcome phrase of a WhatsApp button's page", () => {
    /** What the page of the last message sent says it may show. */
    async function lastPage(state: MetaChurch) {
        const details = await getWhatsAppAction(null, state.sends.at(-1)!.buttonSuffix!);
        if (details.type !== "details") throw Error("details expected");
        return details;
    }

    /** A Person told about an Assignment in each of three Ministries, the first `confirmed` of them confirmed. */
    async function servesInThree(state: MetaChurch, confirmed: number) {
        await state.approve("assignments");
        await state.approve("reminder");
        const { person } = await authorizedPerson(state, { email: "ana@example.org" });
        const choir = await createMinistry(state.context, { name: "Choir", icon: "users", description: null });
        await publish(state, [person.id], [choir.id, state.music.id, state.welcome.id]);
        await deliverAll();
        const tokens = (await lastPage(state)).assignments.map(({ responseToken }) => responseToken!);
        expect(tokens).toHaveLength(3);
        for (const token of tokens.slice(0, confirmed)) await confirmResponseLink(null, token, {});
        return { tokens };
    }

    async function remindedAt(state: MetaChurch, iso: string) {
        const before = state.sends.length;
        at(iso);
        expect(await runDueReminders()).toBe(1);
        await deliverAll();
        expect(state.sends).toHaveLength(before + 1);
        return lastPage(state);
    }

    it("is one of Schedules for a reminder in which every Assignment was confirmed", async () => {
        const state = await metaChurch();
        await servesInThree(state, 3);
        expect((await lastPage(state)).welcomeSubject).toBeNull();

        expect(await remindedAt(state, "2028-10-28T12:00:00Z")).toMatchObject({ kind: "reminder", welcomeSubject: "schedules" });
        // The message itself is the approved template as it was: no verse goes through Meta
        expect(state.sends.at(-1)!.params).toEqual({ church: "Central Church", date: "Saturday, November 4" });
    });

    it("is none for a reminder with one still pending, even if it was confirmed later", async () => {
        const state = await metaChurch();
        const { tokens } = await servesInThree(state, 2);

        expect(await remindedAt(state, "2028-10-28T12:00:00Z")).toMatchObject({ kind: "reminder", welcomeSubject: null });
        await confirmResponseLink(null, tokens[2]!, {});
        expect((await lastPage(state)).welcomeSubject).toBeNull();
    });

    it.each(["swap", "handover"] as const)("is one of Swaps for an accepted %s, and none for a proposed or refused one", async (kind) => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { church, context, music } = state;
        const alice = await loginIn(church, "Alice", "alice@example.com");
        const bob = await loginIn(church, "Bob", "bob@example.com");
        for (const [{ person, actor }, number] of [
            [alice, phone],
            [bob, "+5511944332211"],
        ] as const) {
            await addMinistryPerson(context, music.id, { personId: person.id });
            await updateMyProfile(actor, { phone: number });
            await state.authorize(person.id);
        }
        const published = async (personId: string, date: string) => {
            const key = { serviceId: (await serviceFor(context, [music.id], date)).id, ministryId: music.id };
            await addAssignment(context, key, { personId, positionId: implicitPositionId(music.id) });
            const schedule = await publishSchedule(context, key);
            return { id: schedule.positions[0]!.assignments[0]!.id, publishedAt: schedule.publishedAt!.toISOString() };
        };
        const hers = await published(alice.person.id, "2028-11-04");
        const his = await published(bob.person.id, "2028-11-11");
        const propose = async () =>
            createSwap(await resolveChurchContext(alice.actor, { id: church.id }), {
                kind,
                requesterAssignmentId: hers.id,
                requesterSchedulePublishedAt: hers.publishedAt,
                ...(kind === "swap"
                    ? { targetAssignmentId: his.id, targetSchedulePublishedAt: his.publishedAt }
                    : { recipientPersonId: bob.person.id }),
            } as Parameters<typeof createSwap>[1]);
        const bobs = await resolveChurchContext(bob.actor, { id: church.id });

        const refused = await propose();
        await deliverAll();
        expect(await lastPage(state)).toMatchObject({ kind: "swapRequested", welcomeSubject: null });
        await refuseSwap(bobs, refused.id);
        await deliverAll();
        expect(await lastPage(state)).toMatchObject({ kind: "swapRefused", welcomeSubject: null });

        const accepted = await propose();
        await acceptSwap(bobs, accepted.id);
        await deliverAll();
        const pages = [];
        for (const { buttonSuffix } of state.sends) pages.push(await getWhatsAppAction(null, buttonSuffix!));
        expect(pages).toContainEqual(expect.objectContaining({ kind: "swapAccepted", welcomeSubject: "swaps" }));
    });
});

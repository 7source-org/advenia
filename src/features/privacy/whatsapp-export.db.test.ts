import { administeredChurch, linkLogin, queuedJobs, regularLogin } from "@test/db/factories";
import { at, captureEmails, serviceFor } from "@test/db/notifications";
import { confirmRetentionWarnings } from "@test/db/privacy";
import { connectedChurch, metaChurch } from "@test/db/whatsapp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteAccount } from "@/features/account/service";
import { deleteChurch } from "@/features/churches/service";
import { updatePreferences } from "@/features/preferences/service";
import { deliverNotification, expireNotifications, runDueNotifications } from "@/features/notifications/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { requestOutbound } from "@/lib/webhooks/http";
import { exportOwnChurchData, exportPersonData, leaveChurch, removePerson, runRetention } from "./service";

vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), requestOutbound: vi.fn() }));
captureEmails();
const origin = env.NEXT_PUBLIC_APP_URL;
beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
    env.NEXT_PUBLIC_APP_URL = "https://advenia.example.org";
});
afterEach(() => {
    env.NEXT_PUBLIC_APP_URL = origin;
});

const phone = "+5511987654321";
const email = "rafael@example.org";
type State = Awaited<ReturnType<typeof metaChurch>> | Awaited<ReturnType<typeof connectedChurch>>;

/** A signed-in Person with a WhatsApp number in the Church, English-speaking. */
async function whatsAppLogin(state: State) {
    const { login, actor } = await regularLogin({ name: "Rafael", email });
    await linkLogin(login, state.church);
    await updatePreferences(actor, { locale: "en" });
    await db.person.update({ where: { id: login.personId }, data: { phone } });
    return { personId: login.personId, actor };
}

/** Publishes a one-Ministry Schedule for the Person and lets Notifications dispatch: their deliveries are queued. */
async function publishFor(state: State, personId: string, date: string, now: string) {
    const service = await serviceFor(state.context, [state.music.id], date);
    const key = { serviceId: service.id, ministryId: state.music.id };
    await addAssignment(state.context, key, { personId, positionId: implicitPositionId(state.music.id) });
    await publishSchedule(state.context, key);
    at(now);
    await runDueNotifications();
}

const deliverAll = async () => Promise.all((await queuedJobs("notification.deliver")).map(deliverNotification));

const whatsAppDeliveries = (churchId: string) =>
    db.notificationDelivery.findMany({
        where: { channel: "whatsapp", notification: { churchId } },
        select: { id: true, status: true, error: true, address: true, notification: { select: { personId: true } } },
        orderBy: { createdAt: "asc" },
    });

describe("WhatsApp data in Privacy exports", () => {
    it("shows the Link's authorizations and each attempt on every Church-scoped export, and nothing from another Church", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const { personId, actor } = await whatsAppLogin(state);
        await state.authorize(personId);
        await publishFor(state, personId, "2028-11-04", "2028-10-15T12:11:00Z");
        await deliverAll();
        expect(state.sends).toHaveLength(1);

        // The same Person in another Church, which never sent them WhatsApp
        const other = await administeredChurch({ name: "Other Church" });
        await db.link.create({ data: { personId, churchId: other.church.id } });

        const block = await exportPersonData(state.context, personId);
        expect(block.whatsAppAuthorizations).toEqual([
            {
                recipient: "person",
                phone,
                grantedBy: "administrator",
                authorizedAt: new Date("2028-10-01T00:00:00Z"),
                source: "Signed form",
            },
        ]);
        const whatsApp = block.notifications.flatMap(({ deliveries }) => deliveries).filter(({ channel }) => channel === "whatsapp");
        expect(whatsApp).toEqual([
            expect.objectContaining({
                status: "accepted",
                address: phone,
                attempts: [{ provider: "meta", number: 1, status: "accepted", createdAt: expect.any(Date), updatedAt: expect.any(Date) }],
            }),
        ]);
        const email = block.notifications.flatMap(({ deliveries }) => deliveries).find(({ channel }) => channel === "email");
        expect(email?.attempts).toEqual([]);

        const own = await exportOwnChurchData(actor);
        const ownBlock = own.find(({ church }) => church.id === state.church.id)!;
        expect(ownBlock.whatsAppAuthorizations).toEqual(block.whatsAppAuthorizations);
        expect(ownBlock.notifications).toEqual(block.notifications);
        const elsewhere = own.find(({ church }) => church.id === other.church.id)!;
        expect(elsewhere.whatsAppAuthorizations).toEqual([]);
        expect(elsewhere.notifications).toEqual([]);
        expect((await exportPersonData(other.context, personId)).whatsAppAuthorizations).toEqual([]);
    });

    it("lists EvolutionAPI attempts, retries included, without any authorization", async () => {
        const state = await connectedChurch();
        const { personId } = await whatsAppLogin(state);
        let calls = 0;
        state.sendWith((id) => {
            calls += 1;
            return Promise.resolve(
                calls === 1 ? { status: 429, body: "{}" } : { status: 201, body: JSON.stringify({ key: { id }, status: "PENDING" }) },
            );
        });
        await publishFor(state, personId, "2028-11-04", "2028-10-15T12:11:00Z");
        await deliverAll();
        at("2028-10-15T12:30:00Z");
        await deliverAll();

        const block = await exportPersonData(state.context, personId);
        expect(block.whatsAppAuthorizations).toEqual([]);
        const [delivery] = block.notifications.flatMap(({ deliveries }) => deliveries).filter(({ channel }) => channel === "whatsapp");
        expect(delivery!.attempts.map(({ provider, number, status }) => ({ provider, number, status }))).toEqual([
            { provider: "evolution", number: 1, status: "rejected" },
            { provider: "evolution", number: 2, status: "unknown" },
        ]);
    });
});

type Path = "administrator" | "leave" | "account" | "retention" | "church";

/** Each of the five Removal paths, for the Person `personId` signed in as `actor`. */
async function remove(path: Path, state: State, personId: string, actor: Awaited<ReturnType<typeof whatsAppLogin>>["actor"]) {
    if (path === "administrator") return removePerson(state.context, personId, { confirmation: "Rafael" });
    if (path === "leave") return leaveChurch(actor, state.church.id, { confirmation: "Central Church" });
    if (path === "account") return deleteAccount(actor, { confirmEmail: email });
    if (path === "church") return deleteChurch(state.instanceAdministrator, state.church.id, { name: "Central Church" });
    // Inactive for longer than the retention period: warned now, removed thirty days later
    await db.church.update({ where: { id: state.church.id }, data: { retentionMonths: 1 } });
    await db.link.updateMany({
        where: { personId, churchId: state.church.id },
        data: { active: false, deactivatedAt: new Date("2026-01-01T00:00:00Z"), deactivationCause: "administrator" },
    });
    await runRetention();
    await confirmRetentionWarnings();
    at("2028-11-15T14:00:00Z");
    await runRetention();
}

const paths: Path[] = ["administrator", "leave", "account", "retention", "church"];

describe.each(["meta", "evolution"] as const)("WhatsApp in Removal (%s)", (provider) => {
    it.each(paths)("the %s path cancels pending sends, erases the authorization and keeps late statuses anonymous", async (path) => {
        const state = provider === "meta" ? await metaChurch() : await connectedChurch();
        if ("approve" in state) await state.approve("assignments");
        const { personId, actor } = await whatsAppLogin(state);
        if ("authorize" in state) await state.authorize(personId);
        await publishFor(state, personId, "2028-11-04", "2028-10-15T12:11:00Z");
        await deliverAll();
        const sent = "sends" in state ? state.sends : state.messages;
        expect(sent).toHaveLength(1);
        // A second Schedule's delivery is still waiting for its job
        await publishFor(state, personId, "2028-11-11", "2028-10-15T13:11:00Z");
        const [accepted, waiting] = await whatsAppDeliveries(state.church.id);
        expect([accepted?.status, waiting?.status]).toEqual(["accepted", "pending"]);

        const delivered = () =>
            "status" in state ? state.status(state.sends[0]!, "delivered") : state.receipt(state.messages[0]!.id, "DELIVERY_ACK");
        // The provider's status races the Removal, and arrives again after it
        await Promise.all([remove(path, state, personId, actor), delivered()]);

        expect(await db.whatsAppAuthorization.count()).toBe(0);
        await deliverAll();
        expect(sent).toHaveLength(1);
        await delivered();
        expect(await whatsAppDeliveries(state.church.id)).toEqual([
            { id: accepted!.id, status: "sent", error: null, address: null, notification: { personId: null } },
            { id: waiting!.id, status: "failed", error: "ineligible", address: null, notification: { personId: null } },
        ]);
        // The audited WhatsApp changes kept no personal value of the removed Person
        const metadata = JSON.stringify(await db.auditLog.findMany({ select: { metadata: true } }));
        for (const value of [phone, phone.slice(1), email, "Rafael"]) expect(metadata).not.toContain(value);
    });

    it("expires attempts with the Delivery log after 90 days, and a later status changes nothing", async () => {
        const state = provider === "meta" ? await metaChurch() : await connectedChurch();
        if ("approve" in state) await state.approve("assignments");
        const { personId } = await whatsAppLogin(state);
        if ("authorize" in state) await state.authorize(personId);
        await publishFor(state, personId, "2028-11-04", "2028-10-15T12:11:00Z");
        await deliverAll();
        expect(await whatsAppDeliveries(state.church.id)).toHaveLength(1);

        expect(await expireNotifications(new Date("2029-01-13T12:12:00Z"))).toBeGreaterThan(0);
        expect(await whatsAppDeliveries(state.church.id)).toEqual([]);
        expect((await db.metaDeliveryAttempt.count()) + (await db.evolutionDeliveryAttempt.count())).toBe(0);
        if ("status" in state) await state.status(state.sends[0]!, "delivered");
        else await state.receipt(state.messages[0]!.id, "DELIVERY_ACK");
        expect(await whatsAppDeliveries(state.church.id)).toEqual([]);
        // The Link's authorization is not Delivery log data: it stays until the Link is removed
        expect(await db.whatsAppAuthorization.count()).toBe(provider === "meta" ? 1 : 0);
    });
});

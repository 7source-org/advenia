import { administeredChurch, instanceAdministrator, linkLogin, personWithoutLogin, queuedJobs, regularLogin } from "@test/db/factories";
import { at, captureEmails, serviceFor } from "@test/db/notifications";
import { connectedChurch, metaChurch, metaCredentials } from "@test/db/whatsapp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listChurchesQuery } from "@/features/churches/schemas";
import { listChurches, resolveChurchContext } from "@/features/churches/service";
import { getChurchHome } from "@/features/home/service";
import { registerEvolutionWebhook } from "@/features/notifications/evolution-delivery";
import { deliverNotification, listMyNotifications, runDueNotifications } from "@/features/notifications/service";
import { myNotificationsQuery } from "@/features/notifications/schemas";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { recordWhatsAppAuthorization } from "@/features/privacy/service";
import { queuedEmails } from "@test/db/emails";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { requestOutbound } from "@/lib/webhooks/http";
import {
    getChurchWhatsAppSettings,
    getMetaSettings,
    updateChurchWhatsAppSettings,
    updateEvolutionSettings,
    updateMetaSettings,
} from "./service";

vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), requestOutbound: vi.fn() }));
const { sent } = captureEmails();

const origin = env.NEXT_PUBLIC_APP_URL;
beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
    env.NEXT_PUBLIC_APP_URL = "https://advenia.example.org";
});
afterEach(() => {
    env.NEXT_PUBLIC_APP_URL = origin;
});

const credentials = { serverUrl: "https://whatsapp.example.com", apiKey: "test-key" };
const deliverAll = async () => Promise.all((await queuedJobs("notification.deliver")).map(deliverNotification));

/** A connected EvolutionAPI Church with a second administrator who has a login, and a Ministry leader who is not one. */
async function evolutionChurch() {
    const state = await connectedChurch();
    const second = await regularLogin({ name: "Second Admin", email: `second-${state.church.id}@example.org` });
    await linkLogin(second.login, state.church, { churchAdministrator: true });
    const member = await regularLogin({ name: "Member", email: `member-${state.church.id}@example.org` });
    await linkLogin(member.login, state.church);
    await registerEvolutionWebhook(credentials, state.church.id);
    return { ...state, second, member };
}

const notices = async (actor: Parameters<typeof listMyNotifications>[0]) =>
    (await listMyNotifications(actor, myNotificationsQuery.parse({}))).data.filter(({ kind }) => kind === "whatsappDisconnected");
const attention = async (context: Parameters<typeof getChurchHome>[0]) => (await getChurchHome(context)).churchAttention;

describe("EvolutionAPI connection incidents", () => {
    it("tells each Church administrator once when a connected number disconnects, and clears it on recovery", async () => {
        const state = await evolutionChurch();
        expect((await attention(state.context))?.whatsAppDisconnectedSince).toBeNull();

        // A confirmed close, observed repeatedly and concurrently by settings and webhook
        state.connectionWith("close");
        await Promise.all([getChurchWhatsAppSettings(state.context), state.connection("close"), state.connection("close")]);
        await state.connection("refused");
        expect(await getChurchWhatsAppSettings(state.context, { observe: false })).toMatchObject({
            provider: "evolution",
            status: "awaitingConnection",
            connectionProblem: "disconnected",
        });
        expect((await attention(state.context))?.whatsAppDisconnectedSince).toEqual(expect.any(Date));
        expect(await notices(state.context.actor)).toHaveLength(1);
        expect(await notices(state.second.actor)).toHaveLength(1);
        expect(await notices(state.member.actor)).toHaveLength(0);
        await deliverAll();
        // In each administrator's language, else the Church's (Brazilian Portuguese here)
        const emails = sent.filter(({ subject }) => subject === "Central Church: WhatsApp desconectado");
        expect(emails).toHaveLength(2);
        expect(emails.map(({ to }) => to)).toContain(`second-${state.church.id}@example.org`);

        // Members never see Church attention
        const memberContext = await resolveChurchContext(state.member.actor, { id: state.church.id });
        expect(await attention(memberContext)).toBeNull();

        // Recovery clears the attention; a later incident is a new one
        state.connectionWith("open");
        await state.connection("open");
        expect((await attention(state.context))?.whatsAppDisconnectedSince).toBeNull();
        expect((await getChurchWhatsAppSettings(state.context, { observe: false })).connectionProblem).toBeNull();
        await state.connection("close");
        expect(await notices(state.second.actor)).toHaveLength(2);
    });

    it("does not raise an incident while awaiting the first connection", async () => {
        const { church, context } = await administeredChurch({ name: "New Church" });
        const { actor } = await instanceAdministrator();
        vi.mocked(requestOutbound).mockImplementation(async (url) => {
            if (url.pathname.startsWith("/instance/connectionState/"))
                return { status: 200, body: JSON.stringify({ instance: { instanceName: `advenia-${church.id}`, state: "close" } }) };
            if (url.pathname.startsWith("/webhook/set/")) return { status: 201, body: "{}" };
            throw Error("Unexpected EvolutionAPI request");
        });
        await updateEvolutionSettings(actor, { enabled: true, ...credentials });
        await updateChurchWhatsAppSettings(context, { provider: "evolution" });
        expect(await getChurchWhatsAppSettings(context)).toMatchObject({ status: "awaitingConnection" });
        expect((await attention(context))?.whatsAppDisconnectedSince).toBeNull();
        expect(await notices(context.actor)).toHaveLength(0);
    });

    it("ignores connection events of a former server or with a forged header, and ends the incident when the Church leaves", async () => {
        const state = await evolutionChurch();
        await expect(state.connection("close", "forged.token")).rejects.toMatchObject({ status: 401 });
        const former = state.webhookToken();
        await state.connection("close");
        expect(await notices(state.context.actor)).toHaveLength(1);

        await updateChurchWhatsAppSettings(state.context, { provider: "off" });
        expect((await attention(state.context))?.whatsAppDisconnectedSince).toBeNull();
        await updateChurchWhatsAppSettings(state.context, { provider: "evolution" });
        state.connectionWith("open");
        await getChurchWhatsAppSettings(state.context);
        // Another server: the former one's events speak for nothing
        await updateEvolutionSettings(state.instanceAdministrator, { serverUrl: "https://other.example.com", apiKey: "other-key" });
        await state.connection("close", former);
        expect(await notices(state.context.actor)).toHaveLength(1);
        const audits = await db.auditLog.findMany({
            where: { churchId: state.church.id, action: { startsWith: "church.whatsapp-incident" } },
        });
        expect(audits.map(({ action }) => action).sort()).toEqual(["church.whatsapp-incident-closed", "church.whatsapp-incident-opened"]);
    });
});

describe("Meta credential incidents", () => {
    it("shows Unavailable to every Church on the shared sender and tells the Instance administrators once", async () => {
        const state = await metaChurch();
        await state.approve("assignments");
        const other = await administeredChurch({ name: "Other Church" });
        await updateChurchWhatsAppSettings(other.context, { provider: "meta" });
        const people = await Promise.all(
            ["+5511987654321", "+5511912345678"].map(async (phone) => {
                const { person } = await personWithoutLogin(state.church, { phone, language: "en" });
                await recordWhatsAppAuthorization(state.context, person.id, {
                    recipient: "person",
                    authorizedAt: "2028-10-01",
                    source: "Form",
                });
                return person;
            }),
        );
        const service = await serviceFor(state.context, [state.music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: state.music.id };
        for (const person of people)
            await addAssignment(state.context, key, { personId: person.id, positionId: implicitPositionId(state.music.id) });
        await publishSchedule(state.context, key);
        at("2028-10-15T12:11:00Z");
        await runDueNotifications();
        state.sendWith(async () => ({ status: 401, body: JSON.stringify({ error: { code: 190 } }) }));
        // One after the other: the refusal opens the incident, and the next copy is not even submitted
        for (const job of await queuedJobs("notification.deliver")) await deliverNotification(job);

        expect((await whatsAppLog(state)).map(({ status, error }) => [status, error]).toSorted()).toEqual([
            ["failed", "providerUnavailable"],
            ["failed", "rejected"],
        ]);
        for (const context of [state.context, other.context])
            expect(await getChurchWhatsAppSettings(context, { observe: false })).toMatchObject({ provider: "meta", status: "unavailable" });
        const { data } = await listChurches(state.instanceAdministrator, listChurchesQuery.parse({ search: "Other" }));
        expect(data.find(({ id }) => id === other.church.id)?.whatsApp).toEqual({ provider: "meta", status: "unavailable" });
        expect((await getMetaSettings(state.instanceAdministrator)).incidentAt).toEqual(expect.any(Date));
        const incidentEmails = async () => (await queuedEmails()).filter(({ template }) => template === "whatsapp-provider-incident");
        expect(await incidentEmails()).toHaveLength(1);
        // Church administrators are not told: they cannot fix the shared sender
        expect(await notices(state.context.actor)).toHaveLength(0);

        // Saving working credentials verifies them and recovers; a later refusal is a new incident
        state.sendWith(async (id) => ({ status: 200, body: JSON.stringify({ messages: [{ id }] }) }));
        await updateMetaSettings(state.instanceAdministrator, {});
        expect((await getMetaSettings(state.instanceAdministrator)).incidentAt).toBeNull();
        expect(await getChurchWhatsAppSettings(other.context, { observe: false })).toMatchObject({ status: "connected" });
        expect(metaCredentials.accessToken).toBe("sample-access-token");
    });
});

async function whatsAppLog(state: Awaited<ReturnType<typeof metaChurch>>) {
    return (await state.log()).filter(({ channel }) => channel === "whatsapp");
}

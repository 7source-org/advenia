import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { administeredChurch, linkLogin, personWithoutLogin, queuedJobs } from "@test/db/factories";
import { assistantInstance, chatter, replies } from "@test/db/assistant";
import { at, captureEmails, loginIn, notifyAssigned } from "@test/db/notifications";
import { connectedChurch, evolutionInstanceId, metaChurch, metaCredentials, signedMetaEvent } from "@test/db/whatsapp";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { requestOutbound } from "@/lib/webhooks/http";
import { stream } from "@/lib/integrations/ai/client";
import { reconcileMetaWebhook } from "@/features/whatsapp/service";
import { reconcileEvolutionDelivery } from "@/features/notifications/evolution-delivery";
import { deliverNotification } from "@/features/notifications/service";
import { recordWhatsAppAuthorization } from "@/features/privacy/service";
import { resolveChurchContext } from "@/features/churches/service";
import { updateAssistantAccess, updateChurchAssistant } from "./access";
import { processPrivateMessage } from "./whatsapp";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));
vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), requestOutbound: vi.fn() }));
captureEmails();

// Replies to a WhatsApp Notification: only a quote that matches the original delivery, to this sender, on this
// connection, lets the assistant read the Notification, and an explicit confirmation answers one pending Assignment.

const phone = "+5511987654321";
const origin = env.NEXT_PUBLIC_APP_URL;
beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
    env.NEXT_PUBLIC_APP_URL = "https://advenia.example.org";
});
afterEach(() => {
    env.NEXT_PUBLIC_APP_URL = origin;
    vi.useRealTimers();
});

const deliverAll = async () => {
    for (const job of await queuedJobs("notification.deliver")) await deliverNotification(job).catch(() => "retry");
};
const work = async () => {
    for (const job of await queuedJobs("assistant.private")) await processPrivateMessage(job);
};
const statusOf = async (id: string) => (await db.assignment.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
const ownAssignments = (linkId: string) =>
    db.assignment.findMany({ where: { linkId }, select: { id: true, status: true }, orderBy: { createdAt: "asc" } });

/** A Meta Church where Ana (with a Login, the assistant accepted) received her Notifications on WhatsApp. */
async function metaSetup() {
    const state = await metaChurch();
    await assistantInstance();
    const base = vi.mocked(requestOutbound).getMockImplementation()!;
    const texts: string[] = [];
    vi.mocked(requestOutbound).mockImplementation(async (url, options) => {
        const body = options.body ? JSON.parse(options.body) : undefined;
        if (body?.type !== "text") return base(url, options);
        texts.push(body.text.body);
        return { status: 200, body: JSON.stringify({ messages: [{ id: "reply-" + texts.length }] }) };
    });
    await state.approve("assignments");
    await updateChurchAssistant(state.context, { enabled: true, name: "Daniel", support: "office@example.org" });
    const ana = await member(state, "Ana", "ana@example.com", phone);
    const receive = async (text: string, quote?: string, from = phone) => {
        const { body, signature } = signedMetaEvent({
            object: "whatsapp_business_account",
            entry: [
                {
                    id: metaCredentials.businessAccountId,
                    changes: [
                        {
                            field: "messages",
                            value: {
                                metadata: { phone_number_id: metaCredentials.phoneNumberId },
                                messages: [
                                    {
                                        id: crypto.randomUUID(),
                                        from: from.slice(1),
                                        timestamp: String(Math.floor(Date.now() / 1000)),
                                        type: "text",
                                        text: { body: text },
                                        ...(quote && { context: { from: "15550100", id: quote } }),
                                    },
                                ],
                            },
                        },
                    ],
                },
            ],
        });
        await reconcileMetaWebhook(body, signature);
        await work();
    };
    return { ...state, ana, texts, receive };
}

async function member(state: Awaited<ReturnType<typeof metaChurch>>, name: string, email: string, number: string) {
    const { person, actor } = await loginIn(state.church, name, email);
    await db.person.update({ where: { id: person.id }, data: { phone: number } });
    await state.authorize(person.id);
    const { linkId } = await chatter({ id: actor.userId }, state.church);
    return { person, actor, linkId };
}

it("confirms the single pending Assignment of a quoted Meta Notification, without a model", async () => {
    const state = await metaSetup();
    await notifyAssigned(state, [state.ana.person.id]);
    await deliverAll();
    const [notice] = state.sends;
    const [assignment] = await ownAssignments(state.ana.linkId);
    await state.receive("I confirm", notice!.id);
    expect(await statusOf(assignment!.id)).toBe("confirmed");
    expect(state.texts.at(-1)).toContain("Confirmed");
    expect(state.texts.at(-1)).toContain("Music");
    expect(stream).not.toHaveBeenCalled();
    // The exchange is kept in the Church's conversation, where the Person can read it in Advenia
    const messages = await db.assistantMessage.findMany({
        where: { conversation: { linkId: state.ana.linkId } },
        select: { role: true, content: true },
        orderBy: { createdAt: "asc" },
    });
    expect(messages).toEqual([
        { role: "user", content: "I confirm" },
        { role: "assistant", content: state.texts.at(-1) },
    ]);
    // Quoted again, it reports the Assignment as it stands now
    await state.receive("I confirm", notice!.id);
    expect(state.texts.at(-1)).toContain("already confirmed");
});

it("asks which Assignment a quoted Notification of several means, confirming none", async () => {
    const state = await metaSetup();
    await notifyAssigned(state, [state.ana.person.id], [state.music.id, state.welcome.id]);
    await deliverAll();
    await state.receive("confirmo", state.sends[0]!.id);
    expect((await ownAssignments(state.ana.linkId)).map((a) => a.status)).toEqual(["pending", "pending"]);
    expect(state.texts.at(-1)).toContain("Music");
    expect(state.texts.at(-1)).toContain("Welcome");
    expect(state.texts.at(-1)).toMatch(/which/i);
});

it("asks for clarification on a bare yes after a Notification, never guessing", async () => {
    const state = await metaSetup();
    await notifyAssigned(state, [state.ana.person.id]);
    await deliverAll();
    await state.receive("yes");
    expect((await ownAssignments(state.ana.linkId)).map((a) => a.status)).toEqual(["pending"]);
    expect(state.texts.at(-1)).not.toContain("Music");
    expect(stream).not.toHaveBeenCalled();
});

it("reveals nothing and changes nothing for another recipient's message, revoked acceptance or a deactivated Link", async () => {
    const state = await metaSetup();
    const bob = await member(state, "Bob", "bob@example.com", "+5511912345678");
    await notifyAssigned(state, [state.ana.person.id, bob.person.id]);
    await deliverAll();
    const toBob = state.sends.find((s) => s.to === "5511912345678")!;
    const toAna = state.sends.find((s) => s.to === phone.slice(1))!;
    await state.receive("I confirm", toBob.id);
    await state.receive("I confirm", "wamid.forged");
    await updateAssistantAccess(state.ana.actor, state.ana.linkId, { accepted: false });
    await state.receive("I confirm", toAna.id);
    await updateAssistantAccess(state.ana.actor, state.ana.linkId, { accepted: true });
    await db.link.update({
        where: { id: state.ana.linkId },
        data: { active: false, deactivatedAt: new Date(), deactivationCause: "administrator" },
    });
    await state.receive("I confirm", toAna.id);
    expect([...(await ownAssignments(state.ana.linkId)), ...(await ownAssignments(bob.linkId))].map((a) => a.status)).toEqual([
        "pending",
        "pending",
    ]);
    expect(state.texts).toHaveLength(4);
    for (const text of state.texts) expect(text).not.toMatch(/Music|Worship|Confirmed/);
    expect(stream).not.toHaveBeenCalled();
});

/** Ana also chats with Hill Church, selected now, where the assistant has answered once. */
async function chattingInHill(state: Awaited<ReturnType<typeof metaSetup>>) {
    const hill = await administeredChurch({ name: "Hill Church" });
    await linkLogin({ id: state.ana.actor.userId }, hill.church);
    await db.church.update({ where: { id: hill.church.id }, data: { whatsappProvider: "meta" } });
    await updateChurchAssistant(hill.context, { enabled: true, name: "Daniel", support: "office@example.org" });
    const { linkId } = await chatter({ id: state.ana.actor.userId }, hill.church);
    const calls = replies(["Hello Hill"], ["Hill answer"]);
    await state.receive("Hello");
    const choice = state.texts
        .at(-1)!
        .split("\n")
        .find((line) => line.endsWith(". Hill Church"))!;
    await state.receive(choice.split(".")[0]!);
    await state.receive("My schedule");
    expect(state.texts.at(-1)).toBe("Hello Hill");
    return { linkId, calls };
}
const messageCount = (linkId: string) => db.assistantMessage.count({ where: { conversation: { linkId } } });

it("opens the quoted Notification's Church in its own conversation, leaving the other Church's untouched", async () => {
    const state = await metaSetup();
    const hill = await chattingInHill(state);
    await notifyAssigned(state, [state.ana.person.id]);
    await deliverAll();
    await state.receive("I confirm", state.sends.at(-1)!.id);
    expect((await ownAssignments(state.ana.linkId)).map((a) => a.status)).toEqual(["confirmed"]);
    // The Person is told the conversation moved to the quoted Notification's Church
    expect(state.texts.at(-2)).toContain("Central Church");
    expect(hill.calls).toHaveLength(1);
    expect(await messageCount(hill.linkId)).toBe(2);
    expect(await messageCount(state.ana.linkId)).toBe(2);
    const thread = await db.assistantThread.findFirstOrThrow({ where: { personId: state.ana.person.id }, select: { linkId: true } });
    expect(thread.linkId).toBe(state.ana.linkId);
});

it("answers a quote of a Church without current access as an unquoted turn in the selected Church", async () => {
    const state = await metaSetup();
    const hill = await chattingInHill(state);
    await notifyAssigned(state, [state.ana.person.id]);
    await deliverAll();
    await db.link.update({
        where: { id: state.ana.linkId },
        data: { active: false, deactivatedAt: new Date(), deactivationCause: "administrator" },
    });
    await state.receive("I confirm", state.sends.at(-1)!.id);
    expect(state.texts.at(-1)).toBe("Hill answer");
    expect(hill.calls).toHaveLength(2);
    expect(await messageCount(state.ana.linkId)).toBe(0);
    expect((await ownAssignments(state.ana.linkId)).map((a) => a.status)).toEqual(["pending"]);
});

it("reports a republished Schedule, a started Service or a Church asking for more proof without confirming", async () => {
    const state = await metaSetup();
    await notifyAssigned(state, [state.ana.person.id]);
    await deliverAll();
    const quote = state.sends[0]!.id;
    const [assignment] = await ownAssignments(state.ana.linkId);
    await updateChurchAssistant(state.context, { policies: { respond_to_assignment: "authenticated" } });
    await state.receive("I confirm", quote);
    expect(state.texts.at(-1)).toContain("Response link");
    await updateChurchAssistant(state.context, { policies: {} });
    await db.schedule.updateMany({ where: { assignments: { some: { id: assignment!.id } } }, data: { publishedAt: new Date() } });
    await state.receive("I confirm", quote);
    expect(state.texts.at(-1)).toMatch(/changed/i);
    await db.schedule.updateMany({ where: { assignments: { some: { id: assignment!.id } } }, data: { publishedAt: new Date(0) } });
    at("2028-11-04T12:30:00Z");
    await state.receive("I confirm", quote);
    expect(state.texts.at(-1)).toMatch(/started/i);
    expect(await statusOf(assignment!.id)).toBe("pending");
    expect(stream).not.toHaveBeenCalled();
});

it("guides a Person without a Login to the Response link", async () => {
    const state = await metaSetup();
    const { person } = await personWithoutLogin(state.church, { phone: "+5511955554444", language: "en" });
    await state.authorize(person.id);
    await notifyAssigned(state, [person.id]);
    await deliverAll();
    await state.receive("I confirm", state.sends[0]!.id, "+5511955554444");
    expect(state.texts.at(-1)).toContain("Response link");
    expect((await db.assignment.findFirstOrThrow({ where: { link: { personId: person.id } }, select: { status: true } })).status).toBe(
        "pending",
    );
    expect(stream).not.toHaveBeenCalled();
});

/** An EvolutionAPI Church where Ana (with a Login, the assistant accepted) receives Notifications and replies. */
async function evolutionSetup() {
    const state = await connectedChurch();
    await assistantInstance();
    vi.mocked(stream).mockClear();
    await updateChurchAssistant(state.context, { enabled: true, name: "Daniel", support: "office@example.org" });
    const { person, actor } = await loginIn(state.church, "Ana", "ana@example.com");
    await db.person.update({ where: { id: person.id }, data: { phone } });
    await recordWhatsAppAuthorization(state.context, person.id, { recipient: "person", authorizedAt: "2028-10-01", source: "Form" });
    const { linkId } = await chatter({ id: actor.userId }, state.church);
    const receive = async (text: string, stanzaId?: string, instanceId = evolutionInstanceId) => {
        await reconcileEvolutionDelivery(state.webhookToken(), {
            event: "messages.upsert",
            instance: "advenia-" + state.church.id,
            data: {
                key: { id: crypto.randomUUID(), remoteJid: phone.slice(1) + "@s.whatsapp.net", fromMe: false },
                instanceId,
                messageTimestamp: Math.floor(Date.now() / 1000),
                message: { extendedTextMessage: { text, contextInfo: stanzaId ? { stanzaId } : undefined } },
            },
        });
        await work();
    };
    return { ...state, person, actor, linkId, receive, last: () => state.messages.at(-1)!.text };
}

it("confirms a quoted EvolutionAPI Notification only through the instance that sent it", async () => {
    const state = await evolutionSetup();
    await notifyAssigned(state, [state.person.id]);
    await deliverAll();
    const [notice] = state.messages;
    await state.receive("I confirm", notice!.id, "another-instance");
    expect((await ownAssignments(state.linkId)).map((a) => a.status)).toEqual(["pending"]);
    expect(state.last()).not.toContain("Music");
    await state.receive("I confirm", notice!.id);
    expect((await ownAssignments(state.linkId)).map((a) => a.status)).toEqual(["confirmed"]);
    expect(state.last()).toContain("Confirmed");
    // Its Church context is still the Church's own
    expect((await resolveChurchContext(state.actor, { id: state.church.id })).link?.id).toBe(state.linkId);
});

it("on EvolutionAPI, asks which of several, clarifies a bare yes and reveals nothing once acceptance is revoked", async () => {
    const state = await evolutionSetup();
    await notifyAssigned(state, [state.person.id], [state.music.id, state.welcome.id]);
    await deliverAll();
    const [notice] = state.messages;
    await state.receive("yes");
    expect(state.last()).not.toMatch(/Music|Welcome/);
    await state.receive("confirmo", notice!.id);
    expect(state.last()).toMatch(/which/i);
    expect(state.last()).toContain("Welcome");
    await updateAssistantAccess(state.actor, state.linkId, { accepted: false });
    await state.receive("I confirm", notice!.id);
    expect(state.last()).not.toMatch(/Music|Welcome|which/i);
    expect((await ownAssignments(state.linkId)).map((a) => a.status)).toEqual(["pending", "pending"]);
    expect(stream).not.toHaveBeenCalled();
});

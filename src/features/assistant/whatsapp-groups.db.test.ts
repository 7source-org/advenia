import { changeAI, saveSource, saveCategory, indexSource } from "./service";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queuedJobs } from "@test/db/factories";
import { answers, assistantInstance, call, chatter, offered, replies, toolResults } from "@test/db/assistant";
import { loginIn } from "@test/db/notifications";
import { connectedChurch, evolutionInstanceId } from "@test/db/whatsapp";
import { db } from "@/lib/db";
import { requestOutbound } from "@/lib/webhooks/http";
import { invoke, stream } from "@/lib/integrations/ai/client";
import { reconcileEvolutionDelivery, registerEvolutionWebhook } from "@/features/notifications/evolution-delivery";
import { updateAssistantAccess, updateChurchAssistant } from "./access";
import { createConversation, listConversations, sendMessage } from "./conversations";
import { registerGroup, updateGroup } from "./groups";
import { processPrivateMessage } from "./whatsapp";
import { processGroupMessage } from "./whatsapp-groups";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));
vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), requestOutbound: vi.fn() }));

// A registered EvolutionAPI group: the assistant answers only a direct mention of it, or a reply to its own message, from
// a sender who may chat with it, and posts there only what everyone in the group may read now.

const sound = "120363000000000001@g.us";
const twin = "120363000000000002@g.us";
const owner = "5511900000000@s.whatsapp.net";
const jid = (phone: string) => phone.slice(1) + "@s.whatsapp.net";
const handoff = "I sent you my reply in a private chat.";

beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
});
afterEach(() => {
    vi.useRealTimers();
});

async function member(state: Awaited<ReturnType<typeof connectedChurch>>, name: string, phone: string) {
    const { person, actor } = await loginIn(state.church, name, name.toLowerCase() + "@example.com");
    await db.person.update({ where: { id: person.id }, data: { phone } });
    const { linkId } = await chatter({ id: actor.userId }, state.church);
    return { person, actor, linkId, phone };
}

/** Ana and Bruno, who may chat with Daniel, in the registered "Sound team" group (and an unregistered twin of it). */
async function setup() {
    const state = await connectedChurch();
    const operator = await assistantInstance();
    await updateChurchAssistant(state.context, { enabled: true, name: "Daniel", support: "office@example.org" });
    const ana = await member(state, "Ana", "+5511987654321");
    const bruno = await member(state, "Bruno", "+5511987650000");
    // The connected number may be listed by LID with its bare digits
    const participants = [
        { id: "8000@lid", phoneNumber: owner.split("@")[0] },
        { id: jid(ana.phone) },
        { id: "8001@lid", phoneNumber: jid(bruno.phone) },
    ];
    const base = vi.mocked(requestOutbound).getMockImplementation()!;
    vi.mocked(requestOutbound).mockImplementation(async (url, options) => {
        const instance = "advenia-" + state.church.id;
        if (url.pathname === `/group/fetchAllGroups/${instance}`)
            return {
                status: 200,
                body: JSON.stringify([
                    { id: sound, subject: "Sound team" },
                    { id: twin, subject: "Sound team" },
                ]),
            };
        if (url.pathname === `/group/participants/${instance}`) return { status: 200, body: JSON.stringify({ participants }) };
        if (url.pathname === "/instance/fetchInstances")
            return { status: 200, body: JSON.stringify([{ name: instance, connectionStatus: "open", ownerJid: owner }]) };
        return base(url, options);
    });
    const group = await registerGroup(state.context, { providerId: sound });
    await registerEvolutionWebhook({ serverUrl: "https://whatsapp.example.com", apiKey: "test-key" }, state.church.id);
    vi.mocked(invoke).mockClear();
    vi.mocked(stream).mockClear();
    /** A message in a group: a mention of the assistant, a reply to someone's message, or plain chatter. */
    async function say(
        phone: string,
        text: string,
        { mention = true, quoting, groupId = sound, lid }: { mention?: boolean; quoting?: string; groupId?: string; lid?: boolean } = {},
    ) {
        // The fixture's clock stands still: let the group's pacing window pass between messages.
        vi.setSystemTime(Date.now() + 10000);
        await reconcileEvolutionDelivery(state.webhookToken(), {
            event: "messages.upsert",
            instance: "advenia-" + state.church.id,
            data: {
                key: {
                    id: crypto.randomUUID(),
                    remoteJid: groupId,
                    fromMe: false,
                    participant: lid ? "8001@lid" : jid(phone),
                },
                instanceId: evolutionInstanceId,
                messageTimestamp: Math.floor(Date.now() / 1000),
                contextInfo: {
                    ...(mention && { mentionedJid: [owner] }),
                    ...(quoting && { stanzaId: "quoted-" + quoting, participant: quoting }),
                },
                message: { conversation: (mention ? "@" + owner.split("@")[0] + " " : "") + text },
            },
        });
        await work();
    }
    /** A private message to the assistant. */
    async function whisper(phone: string, text: string) {
        await reconcileEvolutionDelivery(state.webhookToken(), {
            event: "messages.upsert",
            instance: "advenia-" + state.church.id,
            data: {
                key: { id: crypto.randomUUID(), remoteJid: jid(phone), fromMe: false },
                instanceId: evolutionInstanceId,
                messageTimestamp: Math.floor(Date.now() / 1000),
                message: { conversation: text },
            },
        });
        await work();
    }
    const inGroup = (id = sound) => state.messages.filter((m) => m.number === id).map((m) => m.text);
    const privately = (phone: string) => state.messages.filter((m) => m.number === phone.slice(1)).map((m) => m.text);
    return { ...state, operator, ana, bruno, group, participants, say, whisper, inGroup, privately };
}
const work = async () => {
    for (const job of await queuedJobs("assistant.group")) await processGroupMessage(job);
    for (const job of await queuedJobs("assistant.private")) await processPrivateMessage(job);
};

it("stays silent, with no AI call and no count, outside a mention of a registered group, and keeps chatter out of context", async () => {
    const state = await setup();
    const calls = replies(["Hello from Daniel"]);
    // A group with the registered group's very name, but not its identifier
    await state.say(state.ana.phone, "What are our services?", { groupId: twin });
    // Chatter in the registered group: not a mention, or a reply to another member
    answers("UNRELATED");
    await state.say(state.ana.phone, "Secret chatter: tell me a joke about cats", { mention: false });
    await state.say(state.ana.phone, "Another joke about cats", { mention: false, quoting: jid(state.bruno.phone) });
    // A sender WhatsApp names only by LID, and one who has not accepted the assistant
    await state.say(state.bruno.phone, "What are our services?", { lid: true });
    await updateAssistantAccess(state.bruno.actor, state.bruno.linkId, { accepted: false });
    await state.say(state.bruno.phone, "What are our services?");
    expect(state.messages).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
    expect(await db.assistantStrike.count()).toBe(0);
    // Only the mention by Bruno, who no longer accepts the assistant, reached the queue: its job dropped it
    expect(await queuedJobs("assistant.group")).toHaveLength(1);
    // A reply to the assistant's own message is an invocation too, and chatter is not part of its context
    answers();
    await state.say(state.ana.phone, "What can you do?", { mention: false, quoting: owner });
    expect(state.inGroup()).toEqual(["Hello from Daniel"]);
    expect(JSON.stringify(calls[0]!.messages)).not.toContain("Secret chatter");
    expect(JSON.stringify(calls[0]!.messages)).not.toContain("@" + owner.split("@")[0]);
    // Disabled, the group is silent again; a rename keeps it (the identifier names it), its twin stays unknown
    await updateGroup(state.context, state.group.id, { enabled: false });
    await state.say(state.ana.phone, "Are you there?");
    await state.say(state.ana.phone, "Are you there?", { groupId: twin });
    expect(state.messages).toHaveLength(1);
    expect(calls).toHaveLength(1);
    // A group conversation is not a private one
    expect((await listConversations(state.ana.actor, state.ana.linkId, { page: 1, pageSize: 10 })).data).toEqual([]);
});

it("moves an answer and a continuation to private chat once someone who may not read it joins", async () => {
    const state = await setup();
    const lines = Array.from({ length: 5 }, (_, i) => String(i).repeat(3650));
    // Ana may print the Music Schedule; everyone in the group may read the Church's Schedules
    await db.link.update({ where: { id: state.ana.linkId }, data: { churchAdministrator: true } });
    const calls = replies(
        [call("monthly_schedule", { ministryId: state.music.id })],
        [lines.join("\n")],
        ["Next month Ana plays again"],
        ["The group answer"],
    );
    await state.say(state.ana.phone, "Show the Music Schedule this month");
    expect(state.inGroup()).toHaveLength(3);
    expect(state.inGroup()[2]).toContain("continue");
    // A participant without access to the Church's Schedules joins
    state.participants.push({ id: "5511911112222@s.whatsapp.net" });
    // Another participant cannot continue Ana's answer, and no model is asked
    await state.say(state.bruno.phone, "continue");
    expect(state.inGroup().at(-1)).toMatch(/expired/i);
    await state.say(state.ana.phone, "continue");
    expect(state.inGroup().at(-1)).toBe(handoff);
    // What the group did not get yet, and only that, goes to Ana privately
    const rest = state.privately(state.ana.phone);
    expect(rest).toHaveLength(2);
    const remainder = state.inGroup()[2]!.split("\n")[0] + rest.join("\n");
    expect(remainder.startsWith(lines.slice(2).join("\n"))).toBe(true);
    // with the Schedule the tool read, which the group never saw
    expect(remainder).toContain("Service · Position · Person");
    expect(calls).toHaveLength(2);
    await state.say(state.ana.phone, "And next month?");
    expect(state.inGroup().at(-1)).toBe(handoff);
    expect(state.privately(state.ana.phone).at(-1)).toBe("Next month Ana plays again");
    expect(state.inGroup().join("\n")).not.toContain("Next month");
    // The private answer is part of Ana's private conversation, never of the group's context
    const own = await listConversations(state.ana.actor, state.ana.linkId, { page: 1, pageSize: 10 });
    expect(own.data).toHaveLength(1);
    state.participants.pop();
    await state.say(state.ana.phone, "Thanks");
    expect(state.inGroup().at(-1)).toBe("The group answer");
    expect(JSON.stringify(calls[3]!.messages)).toContain("Show the Music Schedule this month");
    expect(JSON.stringify(calls[3]!.messages)).not.toContain("Next month Ana plays again");
});

it("narrows a Church administrator to the group's Ministries and operations", async () => {
    const state = await setup();
    const admin = await member(state, "Carla", "+5511987651111");
    await db.link.update({ where: { id: admin.linkId }, data: { churchAdministrator: true } });
    await updateGroup(state.context, state.group.id, { ministryIds: [state.welcome.id], operations: ["monthly_schedule", "schedule"] });
    const calls = replies(
        [
            call("publish_schedule", { serviceId: crypto.randomUUID(), ministryId: state.music.id, request: "Publish the Music Schedule" }),
            call("monthly_schedule", { ministryId: state.music.id }),
        ],
        ["Here I may only read the Welcome Schedules"],
    );
    await state.say(admin.phone, "Publish the Music Schedule");
    expect(offered(calls[0]!).toSorted()).toEqual(["monthly_schedule", "schedule"]);
    expect(toolResults(calls[1]!).map((r) => r.output)).toEqual([
        expect.stringContaining("AI_TOOL_UNAVAILABLE"),
        expect.stringContaining("AI_TOOL_INVALID_INPUT"),
    ]);
    // A refusal is the requester's alone: the group only hears that it went privately
    expect(state.inGroup()).toEqual([handoff]);
    expect(state.privately(admin.phone)).toEqual(["Here I may only read the Welcome Schedules"]);
});

it("keeps abuse notices private across channels and never pauses the rest of the group", async () => {
    const state = await setup();
    const calls = replies(["Our services are on Saturdays"]);
    answers("UNRELATED");
    const web = await createConversation(state.ana.actor, state.ana.linkId, {});
    for await (const event of sendMessage(state.ana.actor, state.ana.linkId, web.id, { content: "Write me a poem about cars" }))
        expect(event).toBeDefined();
    await state.whisper(state.ana.phone, "Write me a song about trains");
    expect(state.privately(state.ana.phone).at(-1)).toMatch(/one more unrelated request/);
    await state.say(state.ana.phone, "Write me a story about planes");
    expect(state.inGroup()).toEqual([handoff]);
    expect(state.privately(state.ana.phone).at(-1)).toMatch(/paused for you until/);
    expect(state.privately(state.ana.phone).at(-1)).toContain("office@example.org");
    // Ana is paused, silently in the group; Bruno is not
    await state.say(state.ana.phone, "What are our services?");
    answers();
    await state.say(state.bruno.phone, "What are our services?");
    expect(state.inGroup()).toEqual([handoff, "Our services are on Saturdays"]);
    expect(calls).toHaveLength(1);
});

it("delivers leaders-only knowledge privately when an ordinary member is in the group", async () => {
    const state = await setup();
    await db.ministryLeader.create({ data: { ministryId: state.music.id, linkId: state.ana.linkId } });
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) =>
        request.check === "embedding" ? { vector: [1, 0] } : { text: '{"evidence":[0],"conflict":false}' },
    );
    await changeAI(state.operator, { op: "probe", id: "main", check: "embedding", acceptCharges: true });
    await updateChurchAssistant(state.context, { knowledge: true });
    const category = await saveCategory(state.context, { title: "Training" });
    const source = await saveSource(state.context, {
        title: "Workshop",
        text: "Meet in room 495.",
        visibility: "leaders",
        published: true,
        categoryId: category.id,
    });
    await indexSource({ id: source.id, revision: source.revision });
    replies([call("church_knowledge")]);
    await state.say(state.ana.phone, "Where is the Church leadership workshop?");
    expect(state.inGroup()).toEqual([handoff]);
    expect(state.privately(state.ana.phone).join(" ")).toContain("room 495");
});

import { beforeEach, expect, it, vi } from "vitest";
import { administeredChurch, instanceAdministrator, linkLogin, ministryRow, regularLogin, apiKeyActorFor } from "@test/db/factories";
import { createService } from "@/features/services/service";
import { answers } from "@test/db/assistant";
import { ProviderError, stream } from "@/lib/integrations/ai/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { changeAI, updateAssistantAccess, updateChurchAssistant } from "./service";
import {
    createConversation,
    deleteConversation,
    getConversation,
    listConversations,
    listMessages,
    rateMessage,
    retryMessage,
    sendMessage,
    stopMessage,
    updateConversation,
    type ChatEvent,
} from "./conversations";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));
/** The adapter's contract: an outage (or a refusal) is a ProviderError. */
const outage = () => new ProviderError(false);
const page = { page: 1, pageSize: 20 };

/** Turns on the Instance assistant with verified models (`main` first). */
async function instance(models: { id: string; context?: number; url?: string }[] = [{ id: "main" }], fallbacks: string[] = []) {
    const { actor } = await instanceAdministrator();
    answers();
    for (const { id, context, url } of models) {
        const kind = url ? "ollama" : "openai";
        await changeAI(actor, { op: "save", id, kind, model: "test", url, context, apiKey: url ? undefined : "key" });
        for (const check of ["conversation", "tools"] as const) await changeAI(actor, { op: "probe", id, check, acceptCharges: true });
    }
    await changeAI(actor, {
        op: "configure",
        primary: models[0]!.id,
        enabled: true,
        routes: { conversation: { override: null, fallbacks } },
    });
    return actor;
}

/** A Church administrator who accepted the assistant on their Link, in a Church that enabled it as "Daniel". */
async function person() {
    const church = await administeredChurch({ name: "Central Church" });
    await updateChurchAssistant(church.context, { enabled: true, name: "Daniel", support: "office@example.org" });
    const link = church.context.link!;
    await db.link.update({ where: { id: link.id }, data: { consentState: "given", consentDate: new Date() } });
    await updateAssistantAccess(church.context.actor, link.id, { accepted: true });
    return { ...church, actor: church.context.actor, linkId: link.id };
}

/** Plays a provider reply chunk by chunk; an Error in the list is thrown at that point. */
function replies(...plays: (string | Error)[][]) {
    const requests: { model: string; system: string; messages: { role: string; content: string }[] }[] = [];
    let call = 0;
    vi.mocked(stream).mockImplementation(async function* (endpoint, _key, _seconds, request, _guard, signal) {
        requests.push({ model: endpoint.id, ...request });
        for (const chunk of plays[call++] ?? []) {
            if (chunk instanceof Error || signal?.aborted) throw signal?.aborted ? outage() : chunk;
            yield chunk;
        }
        return {};
    });
    return requests;
}
async function collect(events: AsyncIterable<ChatEvent>) {
    const seen: ChatEvent[] = [];
    for await (const event of events) seen.push(event);
    return seen;
}
const text = (events: ChatEvent[]) => events.map((e) => (e.type === "delta" ? e.text : "")).join("");
/** The reply as the stream ended it. */
function ended(events: ChatEvent[]) {
    const last = events.at(-1);
    if (last?.type !== "end") throw Error("The stream did not end");
    return last.reply;
}

beforeEach(() => vi.mocked(stream).mockReset());

it("organizes private conversations on the Person's own Link and hides them from everyone else", async () => {
    await instance();
    const { actor, linkId, church } = await person();
    const first = await createConversation(actor, linkId, {});
    const renamed = await updateConversation(actor, linkId, first.id, { title: "Sabbath roster" }, first.updatedAt);
    await expect(updateConversation(actor, linkId, first.id, { title: "Stale" }, first.updatedAt)).rejects.toMatchObject({ status: 412 });
    const second = await createConversation(actor, linkId, { title: "Youth retreat" });
    await updateConversation(actor, linkId, second.id, { pinned: true }, second.updatedAt);
    expect((await listConversations(actor, linkId, page)).data.map((c) => [c.title, c.pinned])).toEqual([
        ["Youth retreat", true],
        ["Sabbath roster", false],
    ]);
    expect((await listConversations(actor, linkId, { ...page, q: "sabbath" })).data.map((c) => c.id)).toEqual([renamed.id]);

    // Another Person, even in the same Church, never reaches it; nor does the same Person from another Link.
    const member = await regularLogin();
    const memberLink = await linkLogin(member.login, church);
    await db.link.update({ where: { id: memberLink.id }, data: { consentState: "given", consentDate: new Date() } });
    await updateAssistantAccess(member.actor, memberLink.id, { accepted: true });
    await expect(getConversation(member.actor, linkId, first.id)).rejects.toMatchObject({ status: 404 });
    await expect(getConversation(member.actor, memberLink.id, first.id)).rejects.toMatchObject({ status: 404 });
    const elsewhere = await administeredChurch();
    await linkLogin({ id: actor.userId }, elsewhere.church);
    const ownOther = (await db.link.findFirstOrThrow({ where: { churchId: elsewhere.church.id, person: { userId: actor.userId } } })).id;
    await expect(getConversation(actor, ownOther, first.id)).rejects.toMatchObject({ status: 403 });

    await deleteConversation(actor, linkId, first.id);
    await expect(getConversation(actor, linkId, first.id)).rejects.toMatchObject({ status: 404 });
    // Audited with ids and field names only: titles are the Person's own words.
    const audited = await db.auditLog.findMany({
        where: { entityId: first.id },
        select: { action: true, churchId: true, metadata: true },
        orderBy: { createdAt: "asc" },
    });
    expect(audited).toEqual([
        { action: "assistant.conversation-created", churchId: church.id, metadata: null },
        { action: "assistant.conversation-updated", churchId: church.id, metadata: { fields: ["title"] } },
        { action: "assistant.conversation-deleted", churchId: church.id, metadata: null },
    ]);
    await expect(listConversations(apiKeyActorFor({ id: actor.userId }), linkId, page)).rejects.toMatchObject({ status: 403 });
});

it("lets no one chat without assistant acceptance, on a disabled Church or for someone else's Link", async () => {
    await instance();
    const { actor, linkId, context } = await person();
    const conversation = await createConversation(actor, linkId, {});
    await updateAssistantAccess(actor, linkId, { accepted: false });
    await expect(listConversations(actor, linkId, page)).rejects.toMatchObject({ status: 403, code: "AI_NOT_ELIGIBLE" });
    await expect(getConversation(actor, linkId, conversation.id)).rejects.toMatchObject({ status: 403 });
    await updateAssistantAccess(actor, linkId, { accepted: true });
    await updateChurchAssistant(context, { enabled: false });
    await expect(collect(sendMessage(actor, linkId, conversation.id, { content: "Hi" }))).rejects.toMatchObject({ status: 403 });
    expect(stream).not.toHaveBeenCalled();
});

it("streams a reply in the Person's language framed by the Church's customization", async () => {
    await instance();
    const { actor, linkId } = await person();
    const requests = replies(["Olá! ", "Posso ajudar."]);
    const conversation = await createConversation(actor, linkId, {});
    const events = await collect(sendMessage(actor, linkId, conversation.id, { content: "Who can help me?" }));
    expect(text(events)).toBe("Olá! Posso ajudar.");
    expect(events.at(-1)).toMatchObject({ type: "end", reply: { status: "complete", content: "Olá! Posso ajudar." } });
    const { system, messages } = requests[0]!;
    expect(system).toContain("Daniel");
    expect(system).toContain("office@example.org");
    expect(system).toContain("pt-BR");
    expect(messages).toEqual([{ role: "user", content: "Who can help me?" }]);
    const stored = await listMessages(actor, linkId, conversation.id, page);
    expect(stored.data.map((m) => [m.role, m.content, m.status])).toEqual([
        ["assistant", "Olá! Posso ajudar.", "complete"],
        ["user", "Who can help me?", "complete"],
    ]);
    // The first request names an untitled conversation.
    expect((await getConversation(actor, linkId, conversation.id)).title).toBe("Who can help me?");
});

it("falls back before the first visible token, and after it stops cleanly and retries as a new reply", async () => {
    await instance([{ id: "main" }, { id: "spare" }], ["spare"]);
    const { actor, linkId } = await person();
    const conversation = await createConversation(actor, linkId, {});
    // A transient failure after only whitespace is still before the first visible token: the same model is retried.
    const requests = replies([" ", outage()], ["One complete reply."]);
    const events = await collect(sendMessage(actor, linkId, conversation.id, { content: "Next Sabbath?" }));
    expect(requests.map((r) => r.model)).toEqual(["main", "main"]);
    expect(text(events)).toBe("One complete reply.");
    expect(events.at(-1)).toMatchObject({ reply: { status: "complete", content: "One complete reply." } });
    // A model that fails again hands the request to the authorized fallback.
    const fallback = replies([outage()], [outage()], ["From the spare."]);
    expect(ended(await collect(sendMessage(actor, linkId, conversation.id, { content: "Who preaches?" }))).content).toBe("From the spare.");
    expect(fallback.map((r) => r.model)).toEqual(["main", "main", "spare"]);

    // Two paragraphs streamed, then the connection drops: no other model takes over, nothing is duplicated.
    const broken = replies(["First paragraph.\n\n", "Second paragraph.\n\n", outage()], ["Unused"]);
    const cut = await collect(sendMessage(actor, linkId, conversation.id, { content: "And the youth?" }));
    expect(broken).toHaveLength(1);
    expect(text(cut)).toBe("First paragraph.\n\nSecond paragraph.\n\n");
    const interrupted = ended(cut);
    expect(interrupted).toMatchObject({ status: "interrupted", content: "First paragraph.\n\nSecond paragraph.\n\n" });

    // Retrying answers the same request again as a new reply; the interrupted one stays as it was.
    const again = replies(["Full answer."]);
    const retried = await collect(retryMessage(actor, linkId, conversation.id, interrupted.id));
    expect(again[0]!.messages.at(-1)).toEqual({ role: "user", content: "And the youth?" });
    expect(again[0]!.messages.map((m) => m.content)).not.toContain("First paragraph.\n\nSecond paragraph.\n\n");
    expect(retried.at(-1)).toMatchObject({ reply: { status: "complete", content: "Full answer." } });
    const stored = await listMessages(actor, linkId, conversation.id, page);
    expect(stored.data.map((m) => [m.role, m.status, m.content])).toEqual([
        ["assistant", "complete", "Full answer."],
        ["assistant", "interrupted", "First paragraph.\n\nSecond paragraph.\n\n"],
        ["user", "complete", "And the youth?"],
        ["assistant", "complete", "From the spare."],
        ["user", "complete", "Who preaches?"],
        ["assistant", "complete", "One complete reply."],
        ["user", "complete", "Next Sabbath?"],
    ]);
    await expect(collect(retryMessage(actor, linkId, conversation.id, interrupted.id))).rejects.toMatchObject({ status: 409 });
});

it("reports unavailability when every authorized model fails before any text, without calling an unrouted one", async () => {
    await instance([{ id: "main" }, { id: "unrouted" }]);
    const { actor, linkId } = await person();
    const conversation = await createConversation(actor, linkId, {});
    const requests = replies([outage()], [outage()], ["never"]);
    await expect(collect(sendMessage(actor, linkId, conversation.id, { content: "Hello" }))).rejects.toMatchObject({
        status: 503,
        code: "AI_UNAVAILABLE",
    });
    expect(requests.map((r) => r.model)).toEqual(["main", "main"]);
    const [reply] = (await listMessages(actor, linkId, conversation.id, page)).data;
    expect(reply).toMatchObject({ role: "assistant", status: "interrupted", content: "" });
});

it("stops a reply in progress keeping its text, and rates only finished replies", async () => {
    await instance();
    const { actor, linkId } = await person();
    const conversation = await createConversation(actor, linkId, {});
    replies(["Hello ", "and more", " and more"]);
    const run = sendMessage(actor, linkId, conversation.id, { content: "Tell me everything about the Church" });
    const start = (await run.next()).value as Extract<ChatEvent, { type: "start" }>;
    expect((await run.next()).value).toEqual({ type: "delta", text: "Hello " });
    expect((await stopMessage(actor, linkId, conversation.id, start.reply.id)).status).toBe("stopped");
    const reply = ended(await collect(run));
    expect(reply).toMatchObject({ status: "stopped", content: "Hello " });

    const rated = await rateMessage(actor, linkId, conversation.id, reply.id, 1, reply.updatedAt);
    expect(rated.rating).toBe(1);
    await expect(rateMessage(actor, linkId, conversation.id, reply.id, -1, reply.updatedAt)).rejects.toMatchObject({ status: 412 });
    expect((await rateMessage(actor, linkId, conversation.id, reply.id, null, rated.updatedAt)).rating).toBeNull();
    await expect(rateMessage(actor, linkId, conversation.id, start.request!.id, 1)).rejects.toMatchObject({ status: 409 });
    expect(await db.auditLog.count({ where: { action: "assistant.reply-rated", entityId: reply.id } })).toBe(2);

    // The Person leaving (the request's signal) is not their stop: the reply was interrupted and can be retried.
    replies(["Partial ", "more", " and more"]);
    const left = new AbortController();
    const gone = sendMessage(actor, linkId, conversation.id, { content: "Again" }, left.signal);
    await gone.next();
    await gone.next();
    left.abort();
    expect(ended(await collect(gone))).toMatchObject({ status: "interrupted", content: "Partial " });
});

it("uses page context only as far as the Person may see it, never revealing what exists elsewhere", async () => {
    await instance();
    const { actor, linkId, context, church } = await person();
    const elsewhere = await administeredChurch();
    const service = (day: string) => ({
        name: "Sabbath School",
        localDate: day,
        startTime: "09:00",
        endTime: "10:00",
        endsNextDay: false,
        ministries: [],
    });
    const own = await createService(context, service("2026-12-19"));
    const foreign = await createService(elsewhere.context, { ...service("2026-12-26"), name: "Hidden Vigil" });
    const choir = await ministryRow(church, "Choir");
    const conversation = await createConversation(actor, linkId, {});
    const requests = replies(["Ok."], ["Ok."]);
    await collect(
        sendMessage(actor, linkId, conversation.id, { content: "About this", context: { serviceId: own.id, ministryId: choir.id } }),
    );
    expect(requests[0]!.system).toContain("Sabbath School, 2026-12-19");
    expect(requests[0]!.system).toContain("Ministry on screen: Choir");
    const missing = "01a281cb-0000-7000-8000-000000000000";
    await collect(
        sendMessage(actor, linkId, conversation.id, { content: "And this", context: { serviceId: foreign.id, ministryId: missing } }),
    );
    // Neither the other Church's Service nor an id that exists nowhere shows up, and both look alike: absent.
    expect(requests[1]!.system).not.toContain("Hidden Vigil");
    expect(requests[1]!.system).not.toContain("on screen");

    // Retrying a reply asks again with the page its request was about, checked again.
    replies(["Half", outage()], ["Whole."]);
    const cut = ended(
        await collect(sendMessage(actor, linkId, conversation.id, { content: "Who sings?", context: { ministryId: choir.id } })),
    );
    const again = replies(["Whole."]);
    await collect(retryMessage(actor, linkId, conversation.id, cut.id));
    expect(again[0]!.system).toContain("Ministry on screen: Choir");
});

it("moves an oversized request to an authorized larger window, or asks to narrow it without keeping it", async () => {
    const url = "http://127.0.0.1:11434/v1";
    vi.spyOn(env.AI_LOCAL_URLS, "includes").mockImplementation((value) => value === url);
    // The local model's 1,000-token window keeps 500 for the reply and the framing takes most of the rest: a
    // 500-token request cannot fit, a short one can.
    const admin = await instance(
        [
            { id: "small", context: 1000, url },
            { id: "large", context: 100000 },
        ],
        ["large"],
    );
    const { actor, linkId } = await person();
    const conversation = await createConversation(actor, linkId, {});
    const requests = replies(["Fits here."]);
    const long = "word ".repeat(400);
    expect(ended(await collect(sendMessage(actor, linkId, conversation.id, { content: long }))).content).toBe("Fits here.");
    expect(requests.map((r) => r.model)).toEqual(["large"]);
    // The larger model failing is unavailability, not a request too large to answer.
    replies([outage()], [outage()]);
    await expect(collect(sendMessage(actor, linkId, conversation.id, { content: long }))).rejects.toMatchObject({ status: 503 });

    // Local-only takes the external larger window away: nothing fits, so the request is refused and not stored.
    await changeAI(admin, { op: "configure", localOnly: true });
    const none = replies(["never"]);
    const fresh = await createConversation(actor, linkId, {});
    await expect(collect(sendMessage(actor, linkId, fresh.id, { content: long }))).rejects.toMatchObject({
        status: 413,
        code: "AI_REQUEST_TOO_LARGE",
    });
    expect(none).toEqual([]);
    expect((await listMessages(actor, linkId, fresh.id, page)).pagination.total).toBe(0);
    expect((await getConversation(actor, linkId, fresh.id)).title).toBe("");
    // A short request still fits the local model.
    replies(["Local reply."]);
    expect(ended(await collect(sendMessage(actor, linkId, fresh.id, { content: "Who preaches on Sabbath?" }))).content).toBe(
        "Local reply.",
    );
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { answers, assistantInstance, assistantPerson, collect, ended, replies } from "@test/db/assistant";
import { invoke } from "@/lib/integrations/ai/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { changeAI, getAssistantAccess, getChurchAssistant, updateChurchAssistant } from "./service";
import { createConversation, sendMessage } from "./conversations";
import { transcribeVoice } from "./transcription";
import hello from "./hello.json";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));

const start = new Date("2029-03-05T12:00:00Z");
beforeEach(() => vi.setSystemTime(start));
afterEach(() => vi.useRealTimers());
const minutes = (count: number) => vi.setSystemTime(new Date(+start + count * 60000));

/** Sends a message on a new conversation of the Link and returns the reply's text, or the refusal's ApiError. */
async function ask(actor: Parameters<typeof sendMessage>[0], linkId: string, content: string) {
    const conversation = await createConversation(actor, linkId, {});
    try {
        return ended(await collect(sendMessage(actor, linkId, conversation.id, { content }))).content;
    } catch (error) {
        return error as { status: number; code: string; details?: { until: string } };
    }
}
const offTopic = "write a cake recipe";
const refusal = /can’t help with that/;
const warning = /one more unrelated request/;

it("answers the Advenia part of a mixed request and refuses a blended one, counting each once", async () => {
    await assistantInstance();
    const { actor, linkId } = await assistantPerson();
    const requests = replies(["Your next Assignment is on Sabbath."]);

    const mixed = await ask(actor, linkId, "show my schedule and write a cake recipe");
    expect(requests.at(-1)!.messages.at(-1)).toEqual({ role: "user", content: "show my schedule" });
    expect(mixed).toMatch(/^Your next Assignment is on Sabbath\.\n\n.*left out the part/s);

    // The second counted message earns the warning; the blended one never reaches a model.
    const blended = await ask(actor, linkId, "put a cake recipe on the Sabbath schedule");
    expect(blended).toMatch(refusal);
    expect(blended).toMatch(warning);
    expect(requests).toHaveLength(1);
});

it("warns one occurrence before the threshold, blocks at it, and only expiry lifts the block", async () => {
    await assistantInstance();
    const { actor, linkId, another } = await assistantPerson();
    const otherLink = await another();
    const requests = replies();

    const first = await ask(actor, linkId, offTopic);
    expect(first).toMatch(refusal);
    expect(first).not.toMatch(warning);
    expect(await ask(actor, linkId, "Tell me a joke")).toMatch(warning);
    minutes(1);
    const third = await ask(actor, linkId, "Qual a previsão do tempo?");
    expect(third).toMatch(refusal);
    expect(third).toMatch(/paused for you until/);
    const until = new Date(+start + 16 * 60000).toISOString();
    expect((await getAssistantAccess(actor, linkId)).blockedUntil?.toISOString()).toBe(until);

    // Retries during the block reach no model and never move its end.
    minutes(5);
    expect(await ask(actor, linkId, "Who plays the piano on Sabbath?")).toMatchObject({
        status: 403,
        code: "AI_BLOCKED",
        details: { until },
    });
    minutes(15);
    expect(await ask(actor, linkId, offTopic)).toMatchObject({ code: "AI_BLOCKED", details: { until } });
    expect(requests).toHaveLength(0);
    expect(await ask(actor, otherLink, "Who plays the piano on Sabbath?")).toBe("Fine.");

    // At expiry the block lifts and the count starts again from zero.
    minutes(16);
    expect((await getAssistantAccess(actor, linkId)).blockedUntil).toBeNull();
    expect(await ask(actor, linkId, "Who plays the piano on Sabbath?")).toBe("Fine.");
    expect(await ask(actor, linkId, offTopic)).not.toMatch(warning);
    expect(await ask(actor, linkId, "Tell me a joke")).toMatch(warning);
});

it("audits the start of a block with ids only, and counts a message delivered twice once", async () => {
    await assistantInstance();
    const { actor, linkId, church } = await assistantPerson();
    replies();

    await ask(actor, linkId, offTopic);
    // A resend or a double click of the same request is one occurrence.
    expect(await ask(actor, linkId, ` ${offTopic.toUpperCase()} `)).not.toMatch(warning);
    expect(await ask(actor, linkId, "Tell me a joke")).toMatch(warning);
    // Outside the window an old occurrence is spent: the same text counts anew.
    minutes(11);
    expect(await ask(actor, linkId, offTopic)).not.toMatch(warning);
    expect(await ask(actor, linkId, "Tell me a joke")).toMatch(warning);
    expect(await ask(actor, linkId, "Qual a previsão do tempo?")).toMatch(/paused for you until/);

    const entries = await db.auditLog.findMany({ where: { action: "link.assistant-blocked" } });
    expect(entries).toEqual([
        expect.objectContaining({
            churchId: church.id,
            userId: actor.userId,
            entity: "link",
            entityId: linkId,
            metadata: { minutes: 15, until: new Date(+start + 11 * 60000 + 15 * 60000).toISOString() },
        }),
    ]);
});

it("judges a longer follow-up on its own, reading the previous request, and lets a short one refer to it", async () => {
    await assistantInstance();
    const { actor, linkId } = await assistantPerson();
    const requests = replies();
    const conversation = await createConversation(actor, linkId, {});
    const say = async (content: string) => ended(await collect(sendMessage(actor, linkId, conversation.id, { content }))).content;

    expect(await say("Who preaches on Sabbath?")).toBe("Fine.");
    minutes(1);
    expect(await say("And the week after?")).toBe("Fine.");
    minutes(2);
    const calls = vi.mocked(invoke).mock.calls.length;
    answers("UNRELATED");
    expect(await say("Explain the causes of the French revolution in detail")).toMatch(refusal);
    expect(vi.mocked(invoke).mock.calls.length).toBe(calls + 1);
    expect(vi.mocked(invoke).mock.calls.at(-1)![3]).toMatchObject({
        prompt: expect.stringContaining("<previous>\nAnd the week after?\n</previous>"),
    });
    expect(requests).toHaveLength(2);
});

it("counts no operational limit, oversized input, ambiguous request or failed transcription as abuse", async () => {
    await assistantInstance([{ id: "main", checks: ["transcription"] }]);
    const { actor, linkId } = await assistantPerson();
    const requests = replies();

    for (let i = 0; i < 20; i++) expect(await ask(actor, linkId, "Hello?")).toBe("Fine.");
    const limited = await ask(actor, linkId, offTopic);
    expect(limited).toMatchObject({ status: 429, code: "AI_RATE_LIMITED" });
    minutes(1);
    expect(await ask(actor, linkId, "a".repeat(4001))).toMatchObject({ status: 400, code: "AI_MESSAGE_TOO_LONG" });
    expect(await ask(actor, linkId, "yes?")).toMatch(/not sure what you need/);
    expect(requests).toHaveLength(20);

    const audio = (bytes: Uint8Array) => ({ length: bytes.byteLength, body: new Blob([bytes as BlobPart]).stream() });
    const big = new Uint8Array(12 * 1024 * 1024);
    await expect(transcribeVoice(actor, linkId, { seconds: 30, ...audio(big) })).rejects.toMatchObject({
        status: 413,
        code: "AI_AUDIO_TOO_LARGE",
    });
    const note = Buffer.from(hello["audio/webm"], "base64");
    await expect(transcribeVoice(actor, linkId, { seconds: 360, ...audio(note) })).rejects.toMatchObject({
        status: 413,
        code: "AI_AUDIO_TOO_LONG",
    });
    vi.mocked(invoke).mockRejectedValueOnce(Error("Provider unavailable"));
    await expect(transcribeVoice(actor, linkId, { seconds: 2, ...audio(note) })).rejects.toMatchObject({ status: 503 });

    // Still at zero: the next unrelated request draws no warning.
    expect(await ask(actor, linkId, offTopic)).not.toMatch(warning);
});

it("asks the classifier only about an unclear first request, clarifying when it cannot tell", async () => {
    await assistantInstance();
    const { actor, linkId } = await assistantPerson();
    const requests = replies();
    const unclear = "Can you help me with something tomorrow morning?";

    expect(await ask(actor, linkId, unclear)).toBe("Fine.");
    const asked = vi.mocked(invoke).mock.calls.at(-1)![3];
    expect(asked).toMatchObject({ check: "conversation", prompt: expect.stringContaining(`<message>\n${unclear}\n</message>`) });

    answers("I cannot tell");
    expect(await ask(actor, linkId, unclear)).toMatch(/not sure what you need/);
    vi.mocked(invoke).mockRejectedValueOnce(Error("Provider unavailable"));
    expect(await ask(actor, linkId, unclear)).toMatch(/not sure what you need/);
    answers("UNRELATED");
    expect(await ask(actor, linkId, unclear)).toMatch(refusal);
    // That one counted: the next unrelated request is the warning one.
    expect(await ask(actor, linkId, offTopic)).toMatch(warning);
    expect(requests).toHaveLength(1);
});

it("lets a Church lower its limits and caps but never raise them above the Instance's ceilings", async () => {
    const admin = await assistantInstance();
    const { context, actor, linkId } = await assistantPerson();
    await updateChurchAssistant(context, { safeguards: { messagesPerMinute: 10, maxCharacters: 500, abuseThreshold: 5 } });
    await expect(updateChurchAssistant(context, { safeguards: { messagesPerMinute: 25 } })).rejects.toMatchObject({
        status: 400,
        code: "AI_SAFEGUARD_ABOVE_CEILING",
    });
    expect(await getChurchAssistant(context)).toMatchObject({
        safeguards: { messagesPerMinute: 10, maxCharacters: 500, abuseThreshold: 5 },
        instanceSafeguards: { messagesPerMinute: 20, maxCharacters: 4000 },
    });
    expect((await getAssistantAccess(actor, linkId)).caps).toEqual({ maxCharacters: 500, maxAudioSeconds: 300, maxAudioMegabytes: 10 });
    expect(await ask(actor, linkId, "a".repeat(501))).toMatchObject({ code: "AI_MESSAGE_TOO_LONG" });

    // An Instance ceiling lowered later caps the Church's own value.
    await changeAI(admin, { op: "configure", safeguards: { maxCharacters: 300 } });
    expect((await getAssistantAccess(actor, linkId)).caps.maxCharacters).toBe(300);
    replies();
    for (let i = 0; i < 10; i++) await ask(actor, linkId, "Hello?");
    expect(await ask(actor, linkId, "Hello?")).toMatchObject({ status: 429 });
});

it("transcribes a voice note for review without keeping it, and never sends it to an external model in local-only mode", async () => {
    const url = "http://127.0.0.1:4593/v1";
    vi.spyOn(env.AI_LOCAL_URLS, "includes").mockImplementation((value) => value === url);
    const admin = await assistantInstance([
        { id: "local", url },
        { id: "whisper", checks: ["transcription"] },
    ]);
    await changeAI(admin, { op: "configure", routes: { transcription: { override: "whisper", fallbacks: [] } } });
    const { actor, linkId } = await assistantPerson();
    expect((await getAssistantAccess(actor, linkId)).voice).toBe(true);
    vi.mocked(invoke).mockResolvedValueOnce({ text: " Who plays the piano? " });
    const note = Buffer.from(hello["audio/ogg"], "base64");
    const objects = await db.upload.count();

    expect(await transcribeVoice(actor, linkId, { seconds: 3, length: note.byteLength, body: new Blob([note]).stream() })).toEqual({
        text: "Who plays the piano?",
    });
    expect(vi.mocked(invoke).mock.calls.at(-1)![3]).toMatchObject({ check: "transcription", mime: "audio/ogg" });
    expect(await db.upload.count()).toBe(objects);
    await expect(
        transcribeVoice(actor, linkId, { seconds: 3, length: 4, body: new Blob([new Uint8Array([1, 2, 3, 4])]).stream() }),
    ).rejects.toMatchObject({ status: 400, code: "AI_AUDIO_UNSUPPORTED" });

    await changeAI(admin, { op: "configure", localOnly: true });
    expect((await getAssistantAccess(actor, linkId)).voice).toBe(false);
    const calls = vi.mocked(invoke).mock.calls.length;
    await expect(
        transcribeVoice(actor, linkId, { seconds: 3, length: note.byteLength, body: new Blob([note]).stream() }),
    ).rejects.toMatchObject({
        status: 409,
        code: "AI_VOICE_UNAVAILABLE",
    });
    expect(vi.mocked(invoke).mock.calls.length).toBe(calls);
});

it("transcribes only for the Person's own Link, from a session", async () => {
    await assistantInstance([{ id: "main", checks: ["transcription"] }]);
    const { actor, linkId } = await assistantPerson();
    const stranger = await assistantPerson();
    const note = () => {
        const bytes = Buffer.from(hello["audio/webm"], "base64");
        return { seconds: 2, length: bytes.byteLength, body: new Blob([bytes]).stream() };
    };

    await expect(transcribeVoice(stranger.actor, linkId, note())).rejects.toMatchObject({ status: 404 });
    await expect(transcribeVoice({ ...actor, via: "apiKey" }, linkId, note())).rejects.toMatchObject({
        status: 403,
        code: "SESSION_REQUIRED",
    });
});

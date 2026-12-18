import { vi } from "vitest";
import { actorFor, administeredChurch, createChurchRow, instanceAdministrator, linkLogin } from "./factories";
import { changeAI, updateAssistantAccess, updateChurchAssistant, type ChatEvent } from "@/features/assistant/service";
import { resolveChurchContext } from "@/features/churches/service";
import { db } from "@/lib/db";
import { invoke, ProviderError, stream, type ChatRequest, type ToolCall } from "@/lib/integrations/ai/client";

// The assistant's test setting. The test file mocks the provider adapter:
// vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));

/** What a model answers outside a streamed reply: probes pass, and the classifier reads a request as about the Church. */
export function answers(classification = "ADVENIA") {
    vi.mocked(invoke).mockImplementation(async (_endpoint, _key, _seconds, request) =>
        request.check !== "transcription" && request.prompt.includes("<message>")
            ? { text: classification }
            : { text: "hello", tool: true },
    );
}

/** Turns on the Instance assistant with verified models (`main` first), then the conversation's fallbacks. */
export async function assistantInstance(
    models: { id: string; url?: string; context?: number; checks?: ("transcription" | "embedding")[] }[] = [{ id: "main" }],
    fallbacks: string[] = [],
) {
    const { actor } = await instanceAdministrator();
    answers();
    for (const { id, url, context, checks = [] } of models) {
        const kind = url ? "ollama" : "openai";
        await changeAI(actor, { op: "save", id, kind, model: "test", url, context, apiKey: url ? undefined : "key" });
        for (const check of ["conversation", "tools", ...checks] as const)
            await changeAI(actor, { op: "probe", id, check, acceptCharges: true });
    }
    await changeAI(actor, {
        op: "configure",
        primary: models[0]!.id,
        enabled: true,
        routes: { conversation: { override: null, fallbacks } },
    });
    return actor;
}

/** Enables the assistant ("Daniel", with a support contact) in a Church and accepts it on the login's Link, in English. */
async function chatting(context: Awaited<ReturnType<typeof administeredChurch>>["context"]) {
    await updateChurchAssistant(context, { enabled: true, name: "Daniel", support: "office@example.org" });
    const link = context.link!;
    await db.link.update({ where: { id: link.id }, data: { consentState: "given", consentDate: new Date() } });
    await db.user.update({ where: { id: context.actor.userId }, data: { locale: "en", timeZone: "UTC" } });
    await updateAssistantAccess(context.actor, link.id, { accepted: true });
    return link.id;
}

/** Another login chatting with the assistant on its Link in the Church (enabled there already), in English. */
export async function chatter(login: { id: string }, church: { id: string }) {
    const link = await db.link.findFirstOrThrow({ where: { churchId: church.id, person: { userId: login.id } }, select: { id: true } });
    await db.link.update({ where: { id: link.id }, data: { consentState: "given", consentDate: new Date() } });
    await db.user.update({ where: { id: login.id }, data: { locale: "en", timeZone: "UTC" } });
    const actor = actorFor(login);
    await updateAssistantAccess(actor, link.id, { accepted: true });
    return { actor, linkId: link.id };
}

/** A Church administrator chatting on their Link; `another()` gives them a Link in a second Church, chatting too. */
export async function assistantPerson() {
    const church = await administeredChurch({ name: "Central Church" });
    const linkId = await chatting(church.context);
    const actor = church.context.actor;
    async function another() {
        const second = await createChurchRow({ name: "Hill Church" });
        await linkLogin({ id: actor.userId }, second, { churchAdministrator: true });
        return chatting(await resolveChurchContext(actor, { id: second.id }));
    }
    return { ...church, actor, linkId, another };
}

/** The adapter's contract: an outage (or a refusal) is a ProviderError. */
export const outage = () => new ProviderError(false);

/** A tool call a played reply asks for (its id is generated in order: `call-1`, `call-2`…). */
export type PlayedCall = { call: string; input: unknown };
export const call = (name: string, input: unknown = {}): PlayedCall => ({ call: name, input });

/**
 * Plays a provider reply chunk by chunk (an Error in the list is thrown at that point, an abort as an outage; a
 * `call(...)` is a tool call the reply ends asking for), and keeps what each streamed request asked. A call past the
 * plays answers "Fine.".
 */
export function replies(...plays: (string | Error | PlayedCall)[][]) {
    const requests: (ChatRequest & { model: string })[] = [];
    let play = 0;
    let calls = 0;
    vi.mocked(stream).mockImplementation(async function* (endpoint, _key, _seconds, request, _guard, signal) {
        requests.push({ model: endpoint.id, ...structuredClone(request) });
        const asked: ToolCall[] = [];
        for (const chunk of plays[play++] ?? ["Fine."]) {
            if (chunk instanceof Error || signal?.aborted) throw signal?.aborted ? outage() : chunk;
            if (typeof chunk === "string") yield chunk;
            else asked.push({ id: `call-${++calls}`, name: chunk.call, input: chunk.input });
        }
        return asked.length ? { calls: asked } : {};
    });
    return requests;
}

/** The results a request sent back for the tool calls before it, by tool name, in order. */
export const toolResults = (request: ChatRequest) =>
    request.messages.flatMap((m) => (m.role === "tool" ? m.results.map((r) => ({ name: r.name, output: r.output })) : []));
/** The tool names a request offered. */
export const offered = (request: ChatRequest) => (request.tools ?? []).map((t) => t.name);

export async function collect(events: AsyncIterable<ChatEvent>) {
    const seen: ChatEvent[] = [];
    for await (const event of events) seen.push(event);
    return seen;
}

/** The reply as the stream ended it. */
export function ended(events: ChatEvent[]) {
    const last = events.at(-1);
    if (last?.type !== "end") throw Error("The stream did not end");
    return last.reply;
}

const scopeOf = (leaderships: string[] = []) => ({ instance: [], administrator: false, leaderships });

/**
 * What the assistant keeps on a Link, written directly for lifecycle tests: a conversation with an exchange (at `at`),
 * its summary, a running task, a pending confirmation (proposed on `channel`) and the Church's usage of the turn.
 */
export async function assistantRows(
    link: { id: string; churchId: string },
    requesterId: string,
    { at = new Date(), channel = "web", leaderships = [] as string[] } = {},
) {
    const conversation = await db.assistantConversation.create({
        data: { linkId: link.id, title: "Sabbath roster" },
        select: { id: true },
    });
    await db.assistantMessage.createMany({
        data: [
            { conversationId: conversation.id, role: "user", content: "Who plays on Sabbath?", createdAt: at },
            { conversationId: conversation.id, role: "assistant", content: "Ana plays the piano.", createdAt: new Date(+at + 1) },
        ],
    });
    await db.assistantSummary.create({
        data: {
            linkId: link.id,
            conversationId: conversation.id,
            content: "They planned the Sabbath roster.",
            coveredUntil: new Date(+at + 1),
            scope: scopeOf(leaderships),
            updatedAt: at,
        },
    });
    const task = await db.assistantTask.create({
        data: {
            linkId: link.id,
            conversationId: conversation.id,
            title: "Sabbath roster",
            requesterId,
            request: "Draft the March roster",
            allowance: 50,
            plan: { calls: [], results: [], exchange: [] },
            steps: { scope: scopeOf(leaderships), entries: [] },
        },
        select: { id: true },
    });
    const confirmation = await db.assistantConfirmation.create({
        data: {
            linkId: link.id,
            conversationId: conversation.id,
            operation: "record_my_unavailability",
            input: {},
            mode: "conversation",
            channel,
            summary: { title: "Record an Unavailability", lines: [] },
            fingerprint: "fingerprint",
            expiresAt: new Date(Date.now() + 15 * 60_000),
        },
        select: { id: true, expiresAt: true, createdAt: true },
    });
    await db.assistantUsage.create({
        data: {
            churchId: link.churchId,
            channel: "web",
            feature: "conversation",
            provider: "openai",
            model: "test",
            tokens: 100,
            reportingCurrency: "USD",
        },
    });
    return { conversationId: conversation.id, taskId: task.id, confirmation };
}

/** Every row the assistant keeps on a Link (its Church's usage aside). */
export async function assistantRowCounts(linkId: string) {
    const where = { linkId };
    const [conversations, messages, summaries, tasks, confirmations] = await Promise.all([
        db.assistantConversation.count({ where }),
        db.assistantMessage.count({ where: { conversation: where } }),
        db.assistantSummary.count({ where }),
        db.assistantTask.count({ where }),
        db.assistantConfirmation.count({ where }),
    ]);
    return { conversations, messages, summaries, tasks, confirmations };
}

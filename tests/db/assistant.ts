import { vi } from "vitest";
import { administeredChurch, createChurchRow, instanceAdministrator, linkLogin } from "./factories";
import { changeAI, updateAssistantAccess, updateChurchAssistant, type ChatEvent } from "@/features/assistant/service";
import { resolveChurchContext } from "@/features/churches/service";
import { db } from "@/lib/db";
import { invoke, ProviderError, stream } from "@/lib/integrations/ai/client";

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

/**
 * Plays a provider reply chunk by chunk (an Error in the list is thrown at that point, an abort as an outage), and
 * keeps what each streamed request asked. A call past the plays answers "Fine.".
 */
export function replies(...plays: (string | Error)[][]) {
    const requests: { model: string; system: string; messages: { role: string; content: string }[] }[] = [];
    let call = 0;
    vi.mocked(stream).mockImplementation(async function* (endpoint, _key, _seconds, request, _guard, signal) {
        requests.push({ model: endpoint.id, ...request });
        for (const chunk of plays[call++] ?? ["Fine."]) {
            if (chunk instanceof Error || signal?.aborted) throw signal?.aborted ? outage() : chunk;
            yield chunk;
        }
        return {};
    });
    return requests;
}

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

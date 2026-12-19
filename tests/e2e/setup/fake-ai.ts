import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

/** A streamed reply: its pieces, an optional pause after each, and where the connection drops (if it does). */
export type Play = {
    chunks: string[];
    pauseMs?: number;
    dropAfter?: number;
    /** What the last event reports: its tokens and, when given, its charge (`cost`) */
    usage?: { tokens: number; cost?: number };
    /** Tools the reply asks to run (after its pieces), with their input */
    calls?: { name: string; input: unknown }[];
};
type ChatBody = {
    stream?: boolean;
    tools?: { function: { name: string } }[];
    messages?: { role: string; content: string | null; tool_call_id?: string }[];
};

const piece = (delta: object, finish: string | null = null) =>
    `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

/**
 * An OpenAI-compatible model on loopback (`AI_LOCAL_URLS` in tests/e2e/server.env trusts it): it passes the
 * conversation, tool and transcription checks, reads every request the screening classifier asks about as about the
 * Church, transcribes the queued transcripts in order ("hello" when none is queued) and streams the queued plays in
 * order (a default reply when none is queued).
 */
export async function startFakeAI(port = 4593) {
    const requests: ChatBody[] = [];
    const plays: Play[] = [];
    const transcripts: string[] = [];
    /** The size in bytes of each audio file sent for transcription */
    const audio: number[] = [];
    const server = createServer(async (req, res) => {
        const parts: Buffer[] = [];
        for await (const part of req) parts.push(Buffer.from(part));
        if (req.url?.endsWith("/embeddings")) {
            // One vector per input: a batch of passages gets as many as it sent.
            const input = (JSON.parse(Buffer.concat(parts).toString() || "{}") as { input?: string | string[] }).input;
            const count = Array.isArray(input) ? input.length : 1;
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
                JSON.stringify({
                    data: Array.from({ length: count }, (_, index) => ({ index, object: "embedding", embedding: [1, 0] })),
                    model: "sample",
                    object: "list",
                    usage: { prompt_tokens: 2, total_tokens: 2 },
                }),
            );
            return;
        }
        if (req.url?.endsWith("/audio/transcriptions")) {
            audio.push(Buffer.concat(parts).byteLength);
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ text: transcripts.shift() ?? "hello" }));
            return;
        }
        const body = JSON.parse(Buffer.concat(parts).toString("utf8")) as ChatBody;
        requests.push(body);
        if (!body.stream) {
            const message = body.tools
                ? {
                      role: "assistant",
                      content: null,
                      tool_calls: [{ type: "function", id: "1", function: { name: "ping", arguments: "{}" } }],
                  }
                : {
                      role: "assistant",
                      content: JSON.stringify(body.messages).includes("<passages>")
                          ? JSON.stringify({ evidence: [0, 1], conflict: JSON.stringify(body.messages).includes("6 pm") })
                          : JSON.stringify(body.messages).includes("<message>")
                            ? "ADVENIA"
                            : "hello",
                  };
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
                JSON.stringify({
                    choices: [{ index: 0, message, finish_reason: body.tools ? "tool_calls" : "stop" }],
                    // Checks are free: the charges check passes, reporting zero.
                    usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3, cost: 0 },
                }),
            );
            return;
        }
        const play = plays.shift() ?? { chunks: ["Hello from the assistant."] };
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (const [index, text] of play.chunks.entries()) {
            if (play.dropAfter === index) {
                // Let the pieces already sent arrive first: an immediate reset would discard them unread.
                await delay(300);
                return res.destroy();
            }
            if (res.destroyed) return;
            res.write(piece(index === 0 ? { role: "assistant", content: text } : { content: text }));
            if (play.pauseMs) await delay(play.pauseMs);
        }
        if (res.destroyed) return;
        if (play.calls?.length) {
            const tool_calls = play.calls.map(({ name, input }, index) => ({
                index,
                id: `call-${Date.now()}-${index}`,
                type: "function",
                function: { name, arguments: JSON.stringify(input) },
            }));
            res.end(piece({ role: "assistant", tool_calls }) + piece({}, "tool_calls") + "data: [DONE]\n\n");
            return;
        }
        const usage = play.usage && {
            usage: { prompt_tokens: play.usage.tokens - 1, completion_tokens: 1, total_tokens: play.usage.tokens, cost: play.usage.cost },
        };
        // As OpenAI does: usage in a last event without choices, after the finish.
        const last = usage
            ? `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 0, model: "m", choices: [], ...usage })}\n\n`
            : "";
        res.end(piece({}, "stop") + last + "data: [DONE]\n\n");
    });
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    /** The streamed requests (conversation turns), oldest first */
    const turns = () => requests.filter((r) => r.stream);
    /** What the streamed requests sent back as tool results, oldest first */
    const toolResults = () => turns().flatMap((r) => (r.messages ?? []).filter((m) => m.role === "tool").map((m) => m.content ?? ""));
    return { url: `http://127.0.0.1:${port}/v1`, requests, turns, toolResults, plays, transcripts, audio, close: () => server.close() };
}

// @vitest-environment node
import { expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import { openOutbound, type OpenResponse } from "@/lib/webhooks/http";
import { invoke, stream, ProviderError } from "./client";
vi.mock("@/lib/logger", () => ({ getLogger: async () => ({ info: vi.fn() }) }));
vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), openOutbound: vi.fn() }));
const provider = vi.mocked(openOutbound);
/** A provider response whose body arrives in the given pieces (an Error in the list breaks the connection there). */
function reply({ status, body = "", retryAfter }: { status: number; body?: string | (string | Error)[]; retryAfter?: string }) {
    const pieces = typeof body === "string" ? [body] : body;
    const source = Readable.from(
        (async function* () {
            for (const piece of pieces) {
                if (piece instanceof Error) throw piece;
                yield Buffer.from(piece);
            }
        })(),
    );
    return { status, retryAfter, contentType: "text/event-stream", body: source as unknown as OpenResponse["body"] };
}
const call = () =>
    invoke({ id: "test", kind: "openai", model: "example" }, "test", 3, { check: "conversation", prompt: "hello" }, async () => {});
it("retries transient responses only and distinguishes zero cost from missing", async () => {
    provider
        .mockResolvedValueOnce(reply({ status: 429, body: "", retryAfter: "0" }))
        .mockResolvedValueOnce(reply({ status: 503, body: "" }))
        .mockResolvedValueOnce(
            reply({
                status: 200,
                body: JSON.stringify({
                    choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }],
                    usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3, cost: 0 },
                }),
            }),
        );
    expect(await call()).toMatchObject({ text: "hello", tokens: 3, charge: 0 });
    expect(provider).toHaveBeenCalledTimes(3);
});
it.each([400, 401, 302, 200])("never retries permanent failures or malformed success (%s)", async (status) => {
    provider.mockReset().mockResolvedValue(reply({ status, body: "{}" }));
    expect(await call().catch(() => null)).toEqual(status === 302 ? null : {});
    expect(provider).toHaveBeenCalledTimes(1);
});

it("preserves multipart audio and the MIME type on the protected transport", async () => {
    provider.mockReset().mockResolvedValue(reply({ status: 200, body: JSON.stringify({ text: "Hello" }) }));
    const response = await invoke(
        { id: "speech", kind: "openai", model: "whisper-1" },
        "test",
        5,
        { check: "transcription", mime: "audio/wav", audio: Buffer.from("RIFF0000WAVEfmt ") },
        async () => {},
    );
    expect(response.text).toBe("Hello");
    const [, options] = provider.mock.calls[0];
    expect(options.headers["content-type"]).toContain("multipart/form-data");
    expect(options.binary?.toString()).toContain("audio.wav");
});
it("requests dimension reduction and accepts a validated vector", async () => {
    provider.mockReset().mockResolvedValue(
        reply({
            status: 200,
            body: JSON.stringify({ data: [{ index: 0, embedding: [1, 2, 3] }], usage: { prompt_tokens: 1, total_tokens: 1 } }),
        }),
    );
    const response = await invoke(
        { id: "vector", kind: "openai", model: "text-embedding-3-large", dimensions: 3 },
        "test",
        5,
        { check: "embedding", prompt: "hello" },
        async () => {},
    );
    expect(response.vector).toEqual([1, 2, 3]);
    expect(JSON.parse(provider.mock.calls[0][1].binary!.toString()).dimensions).toBe(3);
});
it("embeds a batch in one request and keeps each vector in its input's order", async () => {
    provider.mockReset().mockResolvedValue(
        reply({
            status: 200,
            body: JSON.stringify({
                data: [
                    { index: 1, embedding: [0, 1, 0] },
                    { index: 0, embedding: [1, 0, 0] },
                ],
                usage: { prompt_tokens: 4, total_tokens: 4 },
            }),
        }),
    );
    const response = await invoke(
        { id: "vector", kind: "openai", model: "text-embedding-3-large", dimensions: 3 },
        "test",
        5,
        { check: "embedding", prompt: "first", batch: ["first", "second"] },
        async () => {},
    );
    expect(response).toMatchObject({
        vectors: [
            [1, 0, 0],
            [0, 1, 0],
        ],
        tokens: 4,
    });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(JSON.parse(provider.mock.calls[0][1].binary!.toString())).toMatchObject({ input: ["first", "second"], dimensions: 3 });
});
it.each([
    ["an answer without vectors", [{ index: 0 }, { index: 1 }]],
    [
        "numbers that skip an input",
        [
            { index: 0, embedding: [1, 0, 0] },
            { index: 2, embedding: [0, 1, 0] },
        ],
    ],
])("never returns vectors for a batch with %s", async (_case, data) => {
    provider
        .mockReset()
        .mockResolvedValue(reply({ status: 200, body: JSON.stringify({ data, usage: { prompt_tokens: 1, total_tokens: 1 } }) }));
    const response = await invoke(
        { id: "vector", kind: "openai", model: "text-embedding-3-large", dimensions: 3 },
        "test",
        5,
        { check: "embedding", prompt: "first", batch: ["first", "second"] },
        async () => {},
    ).catch(() => ({}));
    expect(response).not.toHaveProperty("vectors");
});
it("keeps retry-after beyond the deadline from causing another call", async () => {
    provider.mockReset().mockResolvedValue(reply({ status: 429, body: "", retryAfter: "600" }));
    await expect(call()).rejects.toThrow();
    expect(provider).toHaveBeenCalledTimes(1);
});

const chunk = (delta: object, extra: object = {}) =>
    "data: " +
    JSON.stringify({
        id: "1",
        object: "chat.completion.chunk",
        created: 0,
        model: "m",
        choices: [{ index: 0, delta, finish_reason: null }],
        ...extra,
    }) +
    "\n\n";
const finish =
    "data: " +
    JSON.stringify({
        id: "1",
        object: "chat.completion.chunk",
        created: 0,
        model: "m",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
    }) +
    "\n\ndata: [DONE]\n\n";
const chat = { system: "Be brief.", messages: [{ role: "user" as const, content: "Hi" }], maxOutputTokens: 100 };
async function play(signal?: AbortSignal) {
    const deltas: string[] = [];
    const run = stream({ id: "chat", kind: "openai", model: "example" }, "test", 3, chat, async () => {}, signal);
    for (;;) {
        const next = await run.next();
        if (next.done) return { deltas, result: next.value };
        deltas.push(next.value);
    }
}
it("streams text deltas in order, retrying only before the response starts", async () => {
    provider
        .mockReset()
        .mockResolvedValueOnce(reply({ status: 503 }))
        .mockResolvedValueOnce(
            reply({ status: 200, body: [chunk({ role: "assistant", content: "Hel" }), chunk({ content: "lo" }), finish] }),
        );
    expect(await play()).toEqual({ deltas: ["Hel", "lo"], result: { tokens: 6, inputTokens: 4, outputTokens: 2, cachedTokens: 0 } });
    expect(provider).toHaveBeenCalledTimes(2);
    const [, options] = provider.mock.calls[1]!;
    expect(JSON.parse(options.binary!.toString())).toMatchObject({
        stream: true,
        messages: [{ role: "system" }, { role: "user", content: "Hi" }],
    });
});
it("reads the charge a provider reports in the last event of a stream", async () => {
    const charged = finish.replace('"total_tokens":6}', '"total_tokens":6,"cost":0.0025}');
    provider.mockReset().mockResolvedValueOnce(reply({ status: 200, body: [chunk({ role: "assistant", content: "Hi" }), charged] }));
    expect((await play()).result).toMatchObject({ tokens: 6, charge: 0.0025 });
    provider.mockReset().mockResolvedValueOnce(reply({ status: 200, body: [chunk({ role: "assistant", content: "Hi" }), finish] }));
    expect((await play()).result).not.toHaveProperty("charge");
});
it("never replays a stream that breaks after it started and tells refusals from outages", async () => {
    provider
        .mockReset()
        .mockResolvedValue(reply({ status: 200, body: [chunk({ role: "assistant", content: "Part" }), Error("socket hang up")] }));
    const deltas: string[] = [];
    const error = await (async () => {
        for await (const delta of stream({ id: "chat", kind: "openai", model: "example" }, "test", 3, chat, async () => {}))
            deltas.push(delta);
    })().catch((e: unknown) => e);
    expect(deltas).toEqual(["Part"]);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ incompatible: false });
    expect(provider).toHaveBeenCalledTimes(1);
    provider.mockReset().mockResolvedValue(reply({ status: 400, body: "{}" }));
    await expect(play()).rejects.toMatchObject({ incompatible: true });
    expect(provider).toHaveBeenCalledTimes(1);
});
it("offers tools, sends earlier calls and their results back, and returns the calls a reply asks for", async () => {
    const call = chunk({
        role: "assistant",
        tool_calls: [{ index: 0, id: "c2", type: "function", function: { name: "services", arguments: '{"month":"2027-03"}' } }],
    });
    const done = `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] })}\n\ndata: [DONE]\n\n`;
    provider.mockReset().mockResolvedValueOnce(reply({ status: 200, body: [call, done] }));
    const parameters = { type: "object", properties: { month: { type: "string" } }, additionalProperties: false };
    const run = stream(
        { id: "chat", kind: "openai", model: "example" },
        "test",
        3,
        {
            system: "Rules",
            maxOutputTokens: 100,
            tools: [{ name: "services", description: "The Church's Services", parameters }],
            messages: [
                { role: "user", content: "Services?" },
                { role: "assistant", content: "", calls: [{ id: "c1", name: "services", input: {} }] },
                { role: "tool", results: [{ id: "c1", name: "services", output: "No month" }] },
            ],
        },
        async () => {},
    );
    let next = await run.next();
    while (!next.done) next = await run.next();
    expect(next.value.calls).toEqual([{ id: "c2", name: "services", input: { month: "2027-03" } }]);
    const body = JSON.parse(provider.mock.calls[0]![1].binary!.toString());
    expect(body.tools).toEqual([
        expect.objectContaining({ type: "function", function: expect.objectContaining({ name: "services", parameters }) }),
    ]);
    expect(body.messages.slice(2)).toEqual([
        expect.objectContaining({ role: "assistant", tool_calls: [expect.objectContaining({ id: "c1" })] }),
        { role: "tool", tool_call_id: "c1", content: "No month" },
    ]);
});

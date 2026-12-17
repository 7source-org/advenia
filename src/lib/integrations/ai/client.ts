import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { embed, generateText, streamText, tool, transcribe } from "ai";
import { z } from "zod";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { Readable } from "node:stream";
import { BlockedAddressError, openOutbound, type OpenResponse } from "@/lib/webhooks/http";

type Endpoint = {
    id: string;
    kind: "openai" | "google" | "anthropic" | "compatible" | "ollama";
    url?: string;
    model: string;
    output?: number;
    reportedOutput?: number;
    dimensions?: number;
};
export type ChatTurn = { role: "user" | "assistant"; content: string };
/** A conversation turn: framing, the turns that fit the model's window and room for the reply. */
export type ChatRequest = { system: string; messages: ChatTurn[]; maxOutputTokens: number };
/** A provider failure; `incompatible` when the provider refused the request itself rather than being unavailable. */
export class ProviderError extends Error {
    constructor(readonly incompatible: boolean) {
        super("Provider unavailable");
    }
}
export type AIRequest =
    | { check: "transcription"; mime: string; audio: Uint8Array }
    | { check: "conversation" | "tools" | "embedding" | "tokens" | "charges"; prompt: string };
export type AIResult = {
    text?: string;
    tool?: boolean;
    vector?: number[];
    tokens?: number;
    charge?: number;
    context?: number;
    output?: number;
};
const limit = z.int().positive().max(100000000).catch(0);
const metadata = z.object({
    context_window: limit,
    max_output_tokens: limit,
    usage: z.object({ cost: z.number().nonnegative().optional() }).optional(),
});
function retryDelay(header: string | undefined, index: number) {
    const backoff = 200 * 2 ** index;
    if (!header) return backoff;
    const ms = Number.isFinite(Number(header)) ? Number(header) * 1000 : Date.parse(header) - Date.now();
    return Number.isFinite(ms) ? Math.max(backoff, ms) : backoff;
}

const responseLimit = 2000000;
const transient = ["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EPIPE"];
async function read(body: OpenResponse["body"]) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of body as AsyncIterable<Buffer | string>) {
        const bytes = Buffer.from(chunk);
        size += bytes.byteLength;
        if (size > responseLimit) throw Error("Response too large");
        chunks.push(bytes);
    }
    return Buffer.concat(chunks).toString("utf8");
}
function bounded(body: OpenResponse["body"]) {
    let size = 0;
    return (Readable.toWeb(body) as ReadableStream<Uint8Array>).pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
                size += chunk.byteLength;
                if (size > responseLimit) controller.error(Error("Response too large"));
                else controller.enqueue(chunk);
            },
        }),
    );
}

// A single deadline and idempotency key cover all attempts, including backoff. No SDK retries or redirects. Retries
// happen only before a response starts: a streamed body is never replayed.
async function transport(
    endpoint: Endpoint,
    seconds: number,
    operation: string,
    guard: () => Promise<void>,
    { streaming = false, signal }: { streaming?: boolean; signal?: AbortSignal } = {},
) {
    const log = await getLogger();
    const started = Date.now();
    const deadline = started + seconds * 1000;
    const state: { incompatible: boolean; result: AIResult } = { incompatible: false, result: {} };
    const fetch: typeof globalThis.fetch = async (input, init) => {
        const req = new Request(input, init);
        const url = new URL(req.url);
        if (endpoint.url && !url.href.startsWith(endpoint.url + "/")) throw Error("Unexpected endpoint");
        const headers = { ...Object.fromEntries(req.headers), "idempotency-key": randomUUID() };
        const body = Buffer.from(await req.arrayBuffer());
        for (let attempt = 0; attempt < 3; attempt++) {
            await guard();
            const timeoutMs = deadline - Date.now();
            if (timeoutMs <= 0) break;
            let response;
            try {
                response = await openOutbound(url, {
                    method: "POST",
                    binary: body,
                    headers,
                    timeoutMs,
                    signal,
                    allowPrivate: !!endpoint.url && env.AI_LOCAL_URLS.includes(endpoint.url),
                });
            } catch (error) {
                if (
                    signal?.aborted ||
                    error instanceof BlockedAddressError ||
                    !(error instanceof Error && "code" in error && transient.includes(String(error.code)))
                )
                    throw error;
            }
            log.info({ provider: endpoint.kind, method: "POST", operation, status: response?.status, duration: Date.now() - started });
            if (response && response.status !== 429 && response.status < 500) {
                if (response.status !== 200) {
                    response.body.resume();
                    state.incompatible = [400, 401, 403, 404, 415, 422].includes(response.status);
                    throw Error("Provider rejected request");
                }
                if (streaming)
                    return new Response(bounded(response.body), {
                        headers: { "content-type": response.contentType ?? "text/event-stream" },
                    });
                state.incompatible = true;
                const text = await read(response.body);
                const info = metadata.safeParse(JSON.parse(text));
                if (info.success) {
                    state.result.context = info.data.context_window || undefined;
                    state.result.output = info.data.max_output_tokens || undefined;
                    state.result.charge = info.data.usage?.cost;
                }
                return new Response(text, { headers: { "content-type": "application/json" } });
            }
            response?.body.resume();
            const wait = retryDelay(response?.retryAfter, attempt);
            if (attempt === 2 || Date.now() + wait >= deadline) break;
            await delay(wait);
        }
        throw Error("Provider unavailable");
    };
    return { fetch, state };
}

function providers(endpoint: Endpoint, key: string | undefined, fetch: typeof globalThis.fetch) {
    if (!key && !endpoint.url) throw Error("Missing credentials");
    const options = { apiKey: key ?? "local", fetch };
    const openai = createOpenAI({ ...options, baseURL: endpoint.url });
    const google = createGoogleGenerativeAI(options);
    const chat = () =>
        endpoint.kind === "google"
            ? google.chat(endpoint.model)
            : endpoint.kind === "anthropic"
              ? createAnthropic(options)(endpoint.model)
              : openai.chat(endpoint.model);
    return { openai, google, chat };
}
const common = { maxRetries: 0, onWarning: () => undefined };

export async function invoke(
    endpoint: Endpoint,
    key: string | undefined,
    seconds: number,
    request: AIRequest,
    guard: () => Promise<void>,
): Promise<AIResult> {
    const { fetch, state } = await transport(endpoint, seconds, request.check, guard);
    const { openai, google, chat } = providers(endpoint, key, fetch);
    const { result } = state;
    const name = endpoint.model;
    try {
        if (request.check === "embedding") {
            if (endpoint.kind === "anthropic") throw Error("Unsupported embedding");
            const model = endpoint.kind === "google" ? google.embedding(name) : openai.embedding(name);
            const answer = await embed({ ...common, model, value: request.prompt, dimensions: endpoint.dimensions });
            return { ...result, vector: answer.embedding };
        }
        if (request.check === "transcription") {
            if (endpoint.kind === "anthropic" || endpoint.kind === "google") throw Error("Unsupported transcription");
            const answer = await transcribe({ ...common, model: openai.transcription(name), audio: request.audio });
            return { ...result, text: answer.text };
        }
        const answer = await generateText({
            ...common,
            model: chat(),
            prompt: request.prompt,
            maxOutputTokens: endpoint.output ?? endpoint.reportedOutput,
            ...(request.check === "tools"
                ? {
                      tools: { ping: tool({ description: "Synthetic check", inputSchema: z.strictObject({}) }) },
                      toolChoice: "required" as const,
                  }
                : {}),
        });
        return {
            ...result,
            text: answer.text,
            tool: answer.toolCalls.some((call) => call.toolName === "ping" && !call.invalid),
            tokens: answer.usage.totalTokens,
        };
    } catch {
        // Discard SDK errors: they can include the request body, URL and headers.
        if (state.incompatible) return {};
        throw Error("Provider unavailable");
    }
}

/** Streams a conversation reply as text deltas. Throws ProviderError (never the SDK's error) when it fails. */
export async function* stream(
    endpoint: Endpoint,
    key: string | undefined,
    seconds: number,
    request: ChatRequest,
    guard: () => Promise<void>,
    signal?: AbortSignal,
): AsyncGenerator<string, AIResult> {
    const { fetch, state } = await transport(endpoint, seconds, "conversation", guard, { streaming: true, signal });
    const result: AIResult = {};
    try {
        const answer = streamText({
            ...common,
            model: providers(endpoint, key, fetch).chat(),
            system: request.system,
            messages: request.messages,
            maxOutputTokens: request.maxOutputTokens,
            abortSignal: signal,
            // The default logs the error, which can include the request.
            onError: () => undefined,
        });
        for await (const part of answer.stream) {
            if (part.type === "text-delta") yield part.text;
            else if (part.type === "error" || part.type === "abort") throw Error("Stream failed");
            else if (part.type === "finish") result.tokens = part.totalUsage.totalTokens;
        }
    } catch {
        throw new ProviderError(state.incompatible);
    }
    return result;
}

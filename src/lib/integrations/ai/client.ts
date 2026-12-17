import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { embed, generateText, tool, transcribe } from "ai";
import { z } from "zod";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { BlockedAddressError, requestOutbound } from "@/lib/webhooks/http";

type Endpoint = {
    id: string;
    kind: "openai" | "google" | "anthropic" | "compatible" | "ollama";
    url?: string;
    model: string;
    output?: number;
    reportedOutput?: number;
    dimensions?: number;
};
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

// A single deadline and idempotency key cover all attempts, including backoff. No SDK retries or redirects.
export async function invoke(
    endpoint: Endpoint,
    key: string | undefined,
    seconds: number,
    request: AIRequest,
    guard: () => Promise<void>,
): Promise<AIResult> {
    const log = await getLogger();
    const started = Date.now();
    const deadline = started + seconds * 1000;
    const result: AIResult = {};
    let incompatible = false;
    if (!key && !endpoint.url) throw Error("Missing credentials");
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
                response = await requestOutbound(url, {
                    method: "POST",
                    binary: body,
                    headers,
                    timeoutMs,
                    allowPrivate: !!endpoint.url && env.AI_LOCAL_URLS.includes(endpoint.url),
                    responseLimit: 2000000,
                });
            } catch (error) {
                if (
                    error instanceof BlockedAddressError ||
                    !(
                        error instanceof Error &&
                        "code" in error &&
                        ["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EPIPE"].includes(String(error.code))
                    )
                )
                    throw error;
            }
            log.info({
                provider: endpoint.kind,
                method: "POST",
                operation: request.check,
                status: response?.status,
                duration: Date.now() - started,
            });
            if (response && response.status !== 429 && response.status < 500) {
                if (response.status !== 200) {
                    incompatible = [400, 401, 403, 404, 415, 422].includes(response.status);
                    throw Error("Provider rejected request");
                }
                incompatible = true;
                const info = metadata.safeParse(JSON.parse(response.body));
                if (info.success) {
                    result.context = info.data.context_window || undefined;
                    result.output = info.data.max_output_tokens || undefined;
                    result.charge = info.data.usage?.cost;
                }
                return new Response(response.body, { headers: { "content-type": "application/json" } });
            }
            const wait = retryDelay(response?.retryAfter, attempt);
            if (attempt === 2 || Date.now() + wait >= deadline) break;
            await delay(wait);
        }
        throw Error("Provider unavailable");
    };
    const options = { apiKey: key ?? "local", fetch };
    const openai = createOpenAI({ ...options, baseURL: endpoint.url });
    const google = createGoogleGenerativeAI(options);
    const name = endpoint.model;
    const common = { maxRetries: 0, onWarning: () => undefined };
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
        const model =
            endpoint.kind === "google"
                ? google.chat(name)
                : endpoint.kind === "anthropic"
                  ? createAnthropic(options)(name)
                  : openai.chat(name);
        const answer = await generateText({
            ...common,
            model,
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
        if (incompatible) return {};
        throw Error("Provider unavailable");
    }
}

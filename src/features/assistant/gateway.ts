import { ApiError } from "@/lib/api/errors";
import { invoke, type AIRequest, type AIResult } from "@/lib/integrations/ai/client";
import { credential, local, readAI, persistAI } from "./config";
import type { Check, Config, Model, Purpose } from "./schemas";
import hello from "./hello.json";

function chain(config: Config, purpose: Purpose) {
    const route = config.routes[purpose];
    return [route?.override ?? config.primary, ...(route?.fallbacks ?? [])]
        .map((id) => config.models.find((m) => m.id === id))
        .filter((m): m is Model => m !== undefined && (!config.localOnly || local(m)));
}
function verified(model: Model, check: Check) {
    return model.passed[check] && (check !== "tools" || model.passed.conversation);
}
export function availability(config: Config) {
    return {
        text: chain(config, "conversation").some((m) => verified(m, "tools")),
        voice: chain(config, "transcription").some((m) => verified(m, "transcription")),
        knowledge: chain(config, "embedding").some((m) => verified(m, "embedding")),
    };
}
const pools = { custom: { active: 0, waiting: [] as (() => void)[] }, hosted: { active: 0, waiting: [] as (() => void)[] } };
const unavailable = () => new ApiError(503, "AI_UNAVAILABLE", "AI capability unavailable");

async function call(config: Config, version: Date, model: Model, request: AIRequest) {
    const group = model.url ? "custom" : "hosted";
    const pool = pools[group];
    const limits = config[group];
    if (pool.active >= limits.concurrency) {
        if (pool.waiting.length >= 32) throw unavailable();
        await new Promise<void>((resolve) => pool.waiting.push(resolve));
    }
    pool.active++;
    try {
        const guard = async () => {
            const current = await readAI();
            if (+current.updatedAt !== +version || (current.config.localOnly && !local(model))) throw unavailable();
        };
        await guard();
        return await invoke(model, credential(model), limits.seconds, request, guard);
    } finally {
        pool.active--;
        pool.waiting.shift()?.();
    }
}

function record(model: Model, check: Check, result: AIResult) {
    if (result.context) model.reportedContext = result.context;
    if (result.output) model.reportedOutput = result.output;
    switch (check) {
        case "tools":
            return !!result.tool;
        case "tokens":
            return result.tokens !== undefined;
        case "charges":
            return result.charge !== undefined;
        case "embedding": {
            const size = result.vector?.length ?? 0;
            model.vectorSize = size;
            return size > 0 && size <= 4000;
        }
        default:
            return !!result.text?.trim();
    }
}

export async function probeModel(config: Config, version: Date, model: Model, check: Check) {
    if (config.localOnly && !local(model)) throw unavailable();
    if (check === "transcription") {
        model.formats = [];
        for (const [mime, base64] of Object.entries(hello)) {
            const result = await call(config, version, model, { check, audio: Buffer.from(base64, "base64") }).catch(() => null);
            if (result?.text?.toLowerCase().includes("hello")) model.formats.push(mime);
        }
        model.passed.transcription = model.formats.length > 0;
    } else {
        const result = await call(config, version, model, { check, prompt: check === "tools" ? "Call ping once." : "Say hello." }).catch(
            () => null,
        );
        model.passed[check] = !!result && record(model, check, result);
    }
}

// Internal entry point for authorized assistant operations. Only explicitly routed, verified models may run.
export async function runAI(purpose: Purpose, request: AIRequest) {
    const { config, updatedAt } = await readAI();
    if (!config.enabled) throw unavailable();
    for (const model of chain(config, purpose)) {
        if (!verified(model, request.check)) continue;
        const result = await call(config, updatedAt, model, request).catch(() => null);
        if (!result) continue;
        if (record(model, request.check, result)) return result;
        model.passed[request.check] = false;
        if (!availability(config).text) config.enabled = false;
        await persistAI(config, updatedAt, "capability-failed");
        return runAI(purpose, request);
    }
    throw unavailable();
}

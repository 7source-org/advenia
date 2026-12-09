import { setTimeout as delay } from "node:timers/promises";
import { ApiError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { BlockedAddressError, requestOutbound } from "@/lib/webhooks/http";
import { connectionStateSchema, connectResponseSchema, createResponseSchema, evolutionInstanceListSchema } from "./schemas";

type Credentials = { serverUrl: string; apiKey: string };

const unavailable = () => new ApiError(502, "EVOLUTION_REQUEST_FAILED", "EvolutionAPI did not return a usable response");

async function request(credentials: Credentials, operation: "state" | "list" | "create" | "connect", path: string, data?: object) {
    const start = Date.now();
    const log = await getLogger();
    const method = data ? "POST" : "GET";
    const readOnly = operation === "state" || operation === "list";
    async function attempt() {
        const response = await requestOutbound(new URL(`${credentials.serverUrl}/instance/${path}`), {
            method,
            body: data ? JSON.stringify(data) : undefined,
            headers: { apikey: credentials.apiKey, accept: "application/json" },
            allowPrivate: env.EVOLUTION_ALLOW_LOCAL_URLS,
            // Creating with qrcode enabled waits five seconds in EvolutionAPI 2.3.8 before replying.
            timeoutMs: data ? 12000 : readOnly ? 3000 : 6000,
            responseLimit: operation === "list" ? 2_000_000 : 200_000,
        });
        log.info({ provider: "evolution", operation, method, status: response.status, duration: Date.now() - start });
        return response;
    }
    try {
        let response;
        try {
            response = await attempt();
        } catch (error) {
            if (!readOnly || error instanceof BlockedAddressError) throw error;
        }
        if (readOnly && (!response || response.status >= 500 || response.status === 429)) {
            await delay(250);
            return await attempt();
        }
        if (!response) throw unavailable();
        return response;
    } catch {
        log.info({ provider: "evolution", operation, method, duration: Date.now() - start });
        throw unavailable();
    }
}

function json(body: string): unknown {
    try {
        return JSON.parse(body);
    } catch {
        throw unavailable();
    }
}

export async function evolutionConnectionState(credentials: Credentials, name: string) {
    const response = await request(credentials, "state", `connectionState/${encodeURIComponent(name)}`);
    if (response.status === 404) return null;
    if (response.status !== 200) throw unavailable();
    const result = connectionStateSchema.safeParse(json(response.body));
    if (!result.success || result.data.instance.instanceName !== name) throw unavailable();
    return result.data.instance.state ?? null;
}

export async function createEvolutionInstance(credentials: Credentials, name: string) {
    const response = await request(credentials, "create", "create", {
        instanceName: name,
        integration: "WHATSAPP-BAILEYS",
        qrcode: true,
    });
    // Concurrent attempts or an earlier timed-out create can leave the same instance registered.
    if (response.status === 400 || response.status === 403 || response.status === 409) {
        if (await evolutionConnectionState(credentials, name)) return null;
        throw unavailable();
    }
    if (response.status !== 201) throw unavailable();
    const result = createResponseSchema.safeParse(json(response.body));
    if (!result.success || result.data.instance.instanceName !== name) throw unavailable();
    return result.data.qrcode?.base64 ?? null;
}

export async function connectEvolutionInstance(credentials: Credentials, name: string) {
    const response = await request(credentials, "connect", `connect/${encodeURIComponent(name)}`);
    if (response.status !== 200) throw unavailable();
    const result = connectResponseSchema.safeParse(json(response.body));
    if (!result.success) throw unavailable();
    if ("instance" in result.data && result.data.instance.instanceName !== name) throw unavailable();
    return "instance" in result.data ? null : (result.data.base64 ?? null);
}

export async function listEvolutionConnectedInstances(credentials: Credentials) {
    const response = await request(credentials, "list", "fetchInstances");
    if (response.status !== 200) throw unavailable();
    const result = evolutionInstanceListSchema.safeParse(json(response.body));
    if (!result.success) throw unavailable();
    return new Set(result.data.filter(({ connectionStatus }) => connectionStatus === "open").map(({ name }) => name));
}

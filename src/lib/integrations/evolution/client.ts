import { setTimeout as delay } from "node:timers/promises";
import { ApiError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { BlockedAddressError, requestOutbound } from "@/lib/webhooks/http";
import {
    connectionStateSchema,
    evolutionAudioSchema,
    connectResponseSchema,
    createResponseSchema,
    evolutionInstanceListSchema,
    evolutionGroupListSchema,
    evolutionParticipantsSchema,
    evolutionSendResponseSchema,
} from "./schemas";

type Credentials = { serverUrl: string; apiKey: string };

const unavailable = () => new ApiError(502, "EVOLUTION_REQUEST_FAILED", "EvolutionAPI did not return a usable response");

async function request(
    credentials: Credentials,
    operation: "state" | "list" | "groups" | "participants" | "create" | "connect" | "webhook" | "send" | "audio",
    path: string,
    data?: object,
) {
    const start = Date.now();
    const log = await getLogger();
    const method = data ? "POST" : "GET";
    const readOnly = operation === "state" || operation === "list" || operation === "groups" || operation === "participants";
    async function attempt() {
        const response = await requestOutbound(new URL(`${credentials.serverUrl}/${path}`), {
            method,
            body: data ? JSON.stringify(data) : undefined,
            headers: { apikey: credentials.apiKey, accept: "application/json" },
            allowPrivate: env.EVOLUTION_ALLOW_LOCAL_URLS,
            // Creating with qrcode enabled waits five seconds in EvolutionAPI 2.3.8 before replying.
            timeoutMs: data ? 12000 : readOnly ? 3000 : 6000,
            responseLimit: operation === "audio" ? 14_100_000 : operation === "send" || operation === "webhook" ? 200_000 : 2_000_000,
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
    const response = await request(credentials, "state", `instance/connectionState/${encodeURIComponent(name)}`);
    if (response.status === 404) return null;
    if (response.status !== 200) throw unavailable();
    const result = connectionStateSchema.safeParse(json(response.body));
    if (!result.success || result.data.instance.instanceName !== name) throw unavailable();
    return result.data.instance.state ?? null;
}

export async function createEvolutionInstance(credentials: Credentials, name: string) {
    const response = await request(credentials, "create", "instance/create", {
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
    const response = await request(credentials, "connect", `instance/connect/${encodeURIComponent(name)}`);
    if (response.status !== 200) throw unavailable();
    const result = connectResponseSchema.safeParse(json(response.body));
    if (!result.success) throw unavailable();
    if ("instance" in result.data && result.data.instance.instanceName !== name) throw unavailable();
    return "instance" in result.data ? null : (result.data.base64 ?? null);
}

export async function listEvolutionConnectedInstances(credentials: Credentials) {
    const response = await request(credentials, "list", "instance/fetchInstances");
    if (response.status !== 200) throw unavailable();
    const result = evolutionInstanceListSchema.safeParse(json(response.body));
    if (!result.success) throw unavailable();
    return new Set(result.data.filter(({ connectionStatus }) => connectionStatus === "open").map(({ name }) => name));
}

/** The connected number's own JID, or null before pairing. */
export async function evolutionOwner(credentials: Credentials, name: string) {
    const response = await request(credentials, "list", `instance/fetchInstances?instanceName=${encodeURIComponent(name)}`);
    if (response.status !== 200) throw unavailable();
    const result = evolutionInstanceListSchema.safeParse(json(response.body));
    if (!result.success) throw unavailable();
    return result.data.find((instance) => instance.name === name)?.ownerJid ?? null;
}

/** The groups the connected number takes part in: their identifiers, names and sizes. */
export async function listEvolutionGroups(credentials: Credentials, name: string) {
    const response = await request(credentials, "groups", `group/fetchAllGroups/${encodeURIComponent(name)}?getParticipants=false`);
    if (response.status !== 200) throw unavailable();
    const result = evolutionGroupListSchema.safeParse(json(response.body));
    if (!result.success) throw unavailable();
    return result.data.map(({ id, subject, size }) => ({ id, name: subject ?? "", size: size ?? null }));
}

/** A group's current participants, each by JID (a phone JID or a LID) and the phone JID EvolutionAPI resolved, if any. */
export async function evolutionGroupParticipants(credentials: Credentials, name: string, group: string) {
    const response = await request(
        credentials,
        "participants",
        `group/participants/${encodeURIComponent(name)}?groupJid=${encodeURIComponent(group)}`,
    );
    if (response.status !== 200) throw unavailable();
    const result = evolutionParticipantsSchema.safeParse(json(response.body));
    if (!result.success) throw unavailable();
    return result.data.participants.map(({ id, phoneNumber }) => ({ id, phoneNumber: phoneNumber ?? null }));
}

export async function configureEvolutionDeliveryWebhook(credentials: Credentials, name: string, url: string, token: string) {
    const response = await request(credentials, "webhook", `webhook/set/${encodeURIComponent(name)}`, {
        webhook: {
            enabled: true,
            url,
            headers: { "x-advenia-evolution-token": token },
            byEvents: false,
            base64: false,
            events: ["SEND_MESSAGE", "MESSAGES_UPSERT", "MESSAGES_UPDATE", "CONNECTION_UPDATE"],
        },
    });
    if (response.status !== 201 && response.status !== 200) throw unavailable();
}

export type EvolutionSendResult =
    { status: "accepted"; messageId: string; instanceId: string } | { status: "unknown" } | { status: "rejected"; transient: boolean };

/**
 * Sends to a phone number (E.164) or a group (its JID). A lost or unusable response after submitting the message is
 * ambiguous. Never replay it here.
 */
export async function sendEvolutionText(credentials: Credentials, name: string, to: string, text: string): Promise<EvolutionSendResult> {
    try {
        const response = await request(credentials, "send", `message/sendText/${encodeURIComponent(name)}`, {
            number: to.endsWith("@g.us") ? to : to.slice(1),
            text,
            linkPreview: false,
        });
        // Evolution's send controller wraps downstream errors as 400, even after handing the message to Baileys.
        // Authentication and missing-instance errors are handled before reaching the send controller.
        if (response.status === 401 || response.status === 404) return { status: "rejected", transient: false };
        if (response.status === 429) return { status: "rejected", transient: true };
        if (response.status !== 201) return { status: "unknown" };
        const result = evolutionSendResponseSchema.safeParse(json(response.body));
        return result.success
            ? { status: "accepted", messageId: result.data.key.id, instanceId: result.data.instanceId }
            : { status: "unknown" };
    } catch {
        return { status: "unknown" };
    }
}

export async function evolutionAudio(credentials: Credentials, name: string, id: string) {
    const response = await request(credentials, "audio", "chat/getBase64FromMediaMessage/" + encodeURIComponent(name), {
        message: { key: { id } },
        convertToMp4: false,
    });
    if (response.status !== 200 && response.status !== 201) throw unavailable();
    const data = evolutionAudioSchema.safeParse(json(response.body)).data;
    if (!data) throw unavailable();
    return Buffer.from(data.base64, "base64");
}

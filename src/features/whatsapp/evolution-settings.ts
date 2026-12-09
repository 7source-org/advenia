import { ApiError } from "@/lib/api/errors";
import { listEvolutionConnectedInstances } from "@/lib/integrations/evolution/client";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { WhatsAppSummary } from "./schemas";

export const EVOLUTION_SETTINGS_ID = "evolution";
export const initialEvolutionSettings = {
    enabled: false,
    serverUrl: null,
    apiKey: null,
    updatedAt: new Date(0),
};

export async function readEvolutionSettings(client: Prisma.TransactionClient = db) {
    return (
        (await client.evolutionSettings.findUnique({
            where: { id: EVOLUTION_SETTINGS_ID },
            select: { enabled: true, serverUrl: true, apiKey: true, updatedAt: true },
        })) ?? initialEvolutionSettings
    );
}

export const evolutionName = (churchId: string) => `advenia-${churchId}`;

/** One live lookup for the Church list. null means the provider is suspended or unreachable. */
export async function connectedEvolutionInstances(): Promise<Set<string> | null> {
    const { enabled, serverUrl, apiKey } = await readEvolutionSettings();
    if (!enabled || !serverUrl || !apiKey) return null;
    try {
        return await listEvolutionConnectedInstances({ serverUrl, apiKey });
    } catch (error) {
        if (error instanceof ApiError && error.code === "EVOLUTION_REQUEST_FAILED") return null;
        throw error;
    }
}

export function whatsAppSummary(
    row: { whatsappProvider: WhatsAppSummary["provider"]; evolutionConnected: boolean },
    available: boolean,
): WhatsAppSummary {
    if (row.whatsappProvider === "off") return { provider: "off", status: "off" };
    if (!available) return { provider: row.whatsappProvider, status: "unavailable" };
    // The shared Meta sender needs no pairing: available means the Church can send through it
    if (row.whatsappProvider === "meta") return { provider: "meta", status: "connected" };
    return { provider: row.whatsappProvider, status: row.evolutionConnected ? "connected" : "awaitingConnection" };
}

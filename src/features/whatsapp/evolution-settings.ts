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

export async function evolutionAvailable() {
    const config = await db.evolutionSettings.findUnique({
        where: { id: EVOLUTION_SETTINGS_ID },
        select: { enabled: true },
    });
    return config?.enabled ?? false;
}

export function whatsAppSummary(
    row: { whatsappProvider: WhatsAppSummary["provider"]; evolutionConnected: boolean },
    available: boolean,
): WhatsAppSummary {
    if (row.whatsappProvider === "off") return { provider: "off", status: "off" };
    if (!available) return { provider: row.whatsappProvider, status: "unavailable" };
    return { provider: row.whatsappProvider, status: row.evolutionConnected ? "connected" : "awaitingConnection" };
}

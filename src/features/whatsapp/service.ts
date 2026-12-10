import type { Prisma } from "@prisma/client";
import { resolveChurchContext, type ChurchContext } from "@/features/churches/service";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { db, notDeleted } from "@/lib/db";
import { connectEvolutionInstance, createEvolutionInstance, evolutionConnectionState } from "@/lib/integrations/evolution/client";
import { consumeRateLimit } from "@/lib/rate-limit";
import { emitEvent } from "@/lib/webhooks";
import {
    EVOLUTION_SETTINGS_ID,
    evolutionName,
    initialEvolutionSettings,
    readEvolutionSettings,
    whatsAppSummary,
} from "./evolution-settings";
import { registerEvolutionWebhook } from "@/features/notifications/evolution-delivery";
import { closeEvolutionIncident, openEvolutionIncident } from "./incidents";
import { requireSession } from "./meta";
export { metaTemplateAvailability } from "./meta-availability";
import { metaAvailable, readMetaSettings } from "./meta-settings";
import type { UpdateChurchWhatsAppSettings, UpdateEvolutionSettings, WhatsAppSummary } from "./schemas";

function publicEvolutionSettings({ apiKey, ...settings }: Awaited<ReturnType<typeof readEvolutionSettings>>) {
    return { ...settings, hasApiKey: !!apiKey };
}

export async function getEvolutionSettings(actor: Actor) {
    authorize(actor, "instance:manage-whatsapp");
    requireSession(actor);
    return publicEvolutionSettings(await readEvolutionSettings());
}

export async function updateEvolutionSettings(actor: Actor, input: UpdateEvolutionSettings, expected?: Date) {
    authorize(actor, "instance:manage-whatsapp");
    requireSession(actor);
    return db.$transaction(async (tx) => {
        // The singleton may be unset on an existing installation. Create it atomically with the first write.
        await tx.evolutionSettings.createMany({ data: { id: EVOLUTION_SETTINGS_ID, ...initialEvolutionSettings }, skipDuplicates: true });
        const current = await readEvolutionSettings(tx);
        if (expected && expected.getTime() !== current.updatedAt.getTime()) throw ApiError.preconditionFailed();
        const serverUrl = input.serverUrl === undefined ? current.serverUrl : (input.serverUrl?.replace(/\/+$/, "") ?? null);
        const addressChanged = serverUrl !== current.serverUrl;
        const apiKey = input.apiKey === undefined ? (addressChanged ? null : current.apiKey) : input.apiKey;
        const enabled = input.enabled ?? current.enabled;
        if (enabled && (!serverUrl || !apiKey)) {
            throw ApiError.badRequest("Provide an EvolutionAPI server URL and API key before enabling it", "EVOLUTION_SETTINGS_INCOMPLETE");
        }

        const row = await tx.evolutionSettings.updateManyAndReturn({
            where: { id: EVOLUTION_SETTINGS_ID, updatedAt: current.updatedAt },
            data: { enabled, serverUrl, apiKey, updatedAt: nextUpdatedAt(current.updatedAt) },
            select: { enabled: true, serverUrl: true, apiKey: true, updatedAt: true },
        });
        if (!row[0]) throw ApiError.preconditionFailed();
        if (addressChanged) {
            await tx.church.updateMany({
                where: {
                    ...notDeleted,
                    whatsappProvider: "evolution",
                    OR: [{ evolutionConnected: true }, { whatsappIncidentAt: { not: null } }],
                },
                // Another server is a new pairing, not an incident of the former one
                data: { evolutionConnected: false, whatsappIncidentAt: null },
            });
        }
        await audit(
            {
                action: "instance.whatsapp-settings-updated",
                userId: actor.userId,
                entity: "instance",
                metadata: { enabled, addressChanged, apiKeyChanged: apiKey !== current.apiKey },
            },
            tx,
        );
        return publicEvolutionSettings(row[0]);
    });
}

const churchWhatsAppSelect = { whatsappProvider: true, evolutionConnected: true, whatsappIncidentAt: true, updatedAt: true };
const churchNotFound = () => ApiError.notFound("Church not found", "CHURCH_NOT_FOUND");

function authorizeChurchWhatsApp(context: ChurchContext) {
    authorize(context, "church:administer");
    requireSession(context.actor);
}

/** Which Instance providers a Church can select now. */
type Availability = Record<Exclude<WhatsAppSummary["provider"], "off">, boolean>;

function churchSettings(row: { updatedAt: Date } & Parameters<typeof whatsAppSummary>[0], available: Availability) {
    const choices: WhatsAppSummary["provider"][] = ["off", ...(["evolution", "meta"] as const).filter((provider) => available[provider])];
    return {
        ...whatsAppSummary(row, row.whatsappProvider !== "off" && available[row.whatsappProvider]),
        choices,
        updatedAt: row.updatedAt,
    };
}

async function readAvailability(client: Prisma.TransactionClient = db): Promise<Availability> {
    const [evolution, meta] = await Promise.all([readEvolutionSettings(client), readMetaSettings(client)]);
    return { evolution: evolution.enabled, meta: metaAvailable(meta) };
}

async function readSelectedProvider(context: ChurchContext) {
    authorizeChurchWhatsApp(context);
    const { id } = context.church;
    const [row, config, available] = await Promise.all([
        db.church.findFirst({ where: { id, ...notDeleted, active: true }, select: churchWhatsAppSelect }),
        readEvolutionSettings(),
        readAvailability(),
    ]);
    if (!row) throw churchNotFound();
    return { row, config, available };
}

async function recordEvolutionState(
    id: string,
    row: { updatedAt: Date; evolutionConnected: boolean },
    configVersion: Date,
    connected: boolean,
) {
    if (row.evolutionConnected === connected) return row.updatedAt;
    return db.$transaction(async (tx) => {
        // Serialize the observation with Instance settings changes, then compare the Church settings version.
        const config = await tx.$queryRaw<{ updatedAt: Date }[]>`
            SELECT "updatedAt" FROM "evolutionSettings" WHERE id = ${EVOLUTION_SETTINGS_ID} FOR SHARE
        `;
        if (config[0]?.updatedAt.getTime() !== configVersion.getTime()) throw ApiError.preconditionFailed();
        const where = { id, ...notDeleted, active: true, whatsappProvider: "evolution" as const, updatedAt: row.updatedAt };
        const { count } = await tx.church.updateMany({
            where: { ...where, ...notDeleted, evolutionConnected: row.evolutionConnected },
            data: { evolutionConnected: connected, updatedAt: row.updatedAt },
        });
        if (count) {
            await audit(
                {
                    action: "church.whatsapp-connection-observed",
                    entity: "church",
                    entityId: id,
                    churchId: id,
                    metadata: { connected },
                },
                tx,
            );
            // A number that worked and is now confirmed disconnected needs its administrators; awaiting a first pairing does not
            if (connected) await closeEvolutionIncident(tx, id);
            else if (row.evolutionConnected) await openEvolutionIncident(tx, id, new Date());
        } else {
            const recorded = await tx.church.findFirst({
                where: { ...where, ...notDeleted, evolutionConnected: connected },
                select: { id: true },
            });
            if (!recorded) throw ApiError.preconditionFailed();
        }
        return row.updatedAt;
    });
}

async function requireCurrentPairingSettings(id: string, churchVersion: Date, providerVersion: Date) {
    const [church, provider] = await Promise.all([
        db.church.findFirst({
            where: { id, ...notDeleted, active: true, whatsappProvider: "evolution", updatedAt: churchVersion },
            select: { id: true },
        }),
        db.evolutionSettings.findUnique({
            where: { id: EVOLUTION_SETTINGS_ID },
            select: { updatedAt: true },
        }),
    ]);
    if (!church || provider?.updatedAt.getTime() !== providerVersion.getTime()) throw ApiError.preconditionFailed();
}

const pairingBudget = (id: string) => consumeRateLimit(`evolution-status:${id}`, { points: 40, duration: 60 });
const noPairing = { qr: null, connectionProblem: null };
/** The confirmed disconnection of a number that worked, while its incident is open. */
const problemOf = (row: { whatsappProvider: string; whatsappIncidentAt: Date | null }) =>
    row.whatsappProvider === "evolution" && row.whatsappIncidentAt ? ("disconnected" as const) : null;

export async function getChurchWhatsAppSettings(context: ChurchContext, { observe = true } = {}) {
    const { row, config, available } = await readSelectedProvider(context);
    const { id } = context.church;
    const { serverUrl, apiKey, enabled } = config;
    const settings = churchSettings(row, available);
    if (!observe || row.whatsappProvider !== "evolution" || !enabled || !serverUrl || !apiKey) {
        return { ...settings, ...noPairing, connectionProblem: problemOf(row) };
    }
    await pairingBudget(id);
    const credentials = { serverUrl, apiKey };
    const name = evolutionName(id);
    try {
        const state = await evolutionConnectionState(credentials, name);
        const qr = state === "connecting" ? await connectEvolutionInstance(credentials, name) : null;
        const evolutionConnected = state === "open";
        const updatedAt = await recordEvolutionState(id, row, config.updatedAt, evolutionConnected);
        if (qr) await requireCurrentPairingSettings(id, updatedAt, config.updatedAt);
        return {
            ...churchSettings({ ...row, evolutionConnected, updatedAt }, available),
            qr,
            connectionProblem:
                state === "close" || state === "refused" || (!evolutionConnected && row.whatsappIncidentAt)
                    ? ("disconnected" as const)
                    : null,
        };
    } catch (error) {
        if (!(error instanceof ApiError && error.code === "EVOLUTION_REQUEST_FAILED")) throw error;
        return { ...settings, ...noPairing, connectionProblem: problemOf(row), status: "unavailable" as const };
    }
}

export async function startEvolutionPairing(context: ChurchContext, expected?: Date) {
    const { row, config, available } = await readSelectedProvider(context);
    const { id } = context.church;
    if (expected && expected.getTime() !== row.updatedAt.getTime()) throw ApiError.preconditionFailed();
    const { serverUrl, apiKey, enabled } = config;
    if (row.whatsappProvider !== "evolution" || !enabled || !serverUrl || !apiKey) {
        throw ApiError.conflict("EvolutionAPI must be selected and available to pair", "WHATSAPP_PROVIDER_UNAVAILABLE");
    }
    await pairingBudget(id);
    const credentials = { serverUrl, apiKey };
    const name = evolutionName(id);
    const previous = await evolutionConnectionState(credentials, name);
    const qr = previous === null ? await createEvolutionInstance(credentials, name) : null;
    const pairingQr = previous === "open" ? null : (qr ?? (await connectEvolutionInstance(credentials, name)));
    const state = previous === "open" ? previous : await evolutionConnectionState(credentials, name);
    const evolutionConnected = state === "open";
    const updatedAt = await recordEvolutionState(id, row, config.updatedAt, evolutionConnected);
    await requireCurrentPairingSettings(id, updatedAt, config.updatedAt);
    // Connection events then reach the Church before its first send; a send registers it again if this fails
    await registerEvolutionWebhook(credentials, id).catch(() => undefined);
    await audit({
        action: "church.whatsapp-pairing-started",
        userId: context.actor.userId,
        entity: "church",
        entityId: id,
        churchId: id,
    });
    return {
        ...churchSettings({ ...row, evolutionConnected, updatedAt }, available),
        ...noPairing,
        qr: evolutionConnected ? null : pairingQr,
    };
}

export async function updateChurchWhatsAppSettings(context: ChurchContext, input: UpdateChurchWhatsAppSettings, expected?: Date) {
    authorizeChurchWhatsApp(context);
    const { id } = context.church;

    const { settings, changedChurch } = await db.$transaction(async (tx) => {
        const available = await readAvailability(tx);
        const current = await tx.church.findFirst({ where: { id, ...notDeleted, active: true }, select: churchWhatsAppSelect });
        if (!current) throw churchNotFound();
        if (expected && expected.getTime() !== current.updatedAt.getTime()) throw ApiError.preconditionFailed();
        if (input.provider !== "off" && input.provider !== current.whatsappProvider && !available[input.provider]) {
            throw ApiError.conflict("The selected WhatsApp provider is not available", "WHATSAPP_PROVIDER_UNAVAILABLE");
        }
        if (input.provider === current.whatsappProvider)
            return { settings: { ...churchSettings(current, available), ...noPairing }, changedChurch: null };

        const rows = await tx.church.updateManyAndReturn({
            where: { id, ...notDeleted, active: true, updatedAt: current.updatedAt },
            // Leaving the provider ends its incident: nothing is left to reconnect
            data: {
                whatsappProvider: input.provider,
                evolutionConnected: false,
                whatsappIncidentAt: null,
                updatedAt: nextUpdatedAt(current.updatedAt),
            },
            select: churchWhatsAppSelect,
        });
        if (!rows[0]) throw ApiError.preconditionFailed();
        await audit(
            {
                action: "church.whatsapp-settings-updated",
                userId: context.actor.userId,
                entity: "church",
                entityId: id,
                churchId: id,
                metadata: { provider: input.provider },
            },
            tx,
        );
        if (current.whatsappIncidentAt)
            await audit(
                {
                    action: "church.whatsapp-incident-closed",
                    entity: "church",
                    entityId: id,
                    churchId: id,
                    metadata: { provider: "evolution" },
                },
                tx,
            );
        const { church: changedChurch } = await resolveChurchContext(context.actor, { id }, tx);
        return { settings: { ...churchSettings(rows[0], available), ...noPairing }, changedChurch };
    });
    if (changedChurch) await emitEvent({ churchId: id, type: "church.updated", data: changedChurch });
    return settings;
}

export { confirmWhatsAppOptOut, getWhatsAppOptOut } from "./opt-out";
export {
    getMetaSettings,
    listMetaTemplates,
    reconcileMetaWebhook,
    submitMetaTemplate,
    updateMetaSettings,
    verifyMetaWebhook,
} from "./meta";

// WhatsApp connection incidents: a connection that worked and now needs someone to act. Each opens once, tells the
// people who can fix it once, and closes on verified recovery; a later incident is a new one.
import type { Prisma } from "@prisma/client";
import { recordWhatsAppDisconnectedNotices } from "@/features/notifications/operator-notices";
import { audit } from "@/lib/audit";
import { db, notDeleted } from "@/lib/db";
import { recipientLocale } from "@/lib/email";
import { env } from "@/lib/env";
import { enqueueMany, transactionJobOptions } from "@/lib/jobs";
import { EVOLUTION_SETTINGS_ID } from "./evolution-settings";
import { META_SETTINGS_ID } from "./meta-settings";

type Tx = Prisma.TransactionClient;

/**
 * Opens the EvolutionAPI incident of a Church whose number was connected and is now confirmed disconnected, and tells
 * its administrators, unless one is already open. Call it in the transaction that recorded the disconnection. The
 * Church's version is left as it was: an observation is not an edit of its settings.
 */
export async function openEvolutionIncident(tx: Tx, churchId: string, now: Date) {
    const opened = await tx.$executeRaw`
        UPDATE "church" SET "whatsappIncidentAt" = ${now}
        WHERE id = ${churchId} AND "deletedAt" IS NULL AND active AND "whatsappProvider" = 'evolution'
          AND "whatsappIncidentAt" IS NULL`;
    if (!opened) return;
    await audit(
        { action: "church.whatsapp-incident-opened", entity: "church", entityId: churchId, churchId, metadata: { provider: "evolution" } },
        tx,
    );
    await recordWhatsAppDisconnectedNotices(tx, churchId);
}

/** Closes the Church's open incident, if any: the connection works again, or the Church left the provider. */
export async function closeEvolutionIncident(tx: Tx, churchId: string) {
    const closed = await tx.$executeRaw`
        UPDATE "church" SET "whatsappIncidentAt" = NULL WHERE id = ${churchId} AND "whatsappIncidentAt" IS NOT NULL`;
    if (closed)
        await audit(
            {
                action: "church.whatsapp-incident-closed",
                entity: "church",
                entityId: churchId,
                churchId,
                metadata: { provider: "evolution" },
            },
            tx,
        );
}

/**
 * Opens the shared Meta incident when Meta refuses the Instance's credentials or account, and e-mails the Instance
 * administrators, unless one is already open. Churches using Meta show Unavailable until working credentials are saved.
 */
export async function openMetaIncident(now = new Date()) {
    await db.$transaction(async (tx) => {
        const opened = await tx.$executeRaw`
            UPDATE "metaSettings" SET "incidentAt" = ${now} WHERE id = ${META_SETTINGS_ID} AND enabled AND "incidentAt" IS NULL`;
        if (!opened) return;
        await audit({ action: "instance.whatsapp-incident-opened", entity: "instance", metadata: { provider: "meta" } }, tx);
        const administrators = await tx.user.findMany({
            where: { role: "admin", OR: [{ banned: false }, { banned: null }] },
            select: { email: true, locale: true },
        });
        // Every Instance administrator is told, at a lower priority than the queue's other e-mails
        await enqueueMany(
            "email.send",
            administrators.map(({ email, locale }) => ({
                template: "whatsapp-provider-incident" as const,
                to: email,
                locale: recipientLocale({ locale }),
                props: { url: `${env.NEXT_PUBLIC_APP_URL}/churches/whatsapp-settings` },
            })),
            transactionJobOptions(tx),
            { priority: -1 },
        );
    });
}

/**
 * Applies an authenticated EvolutionAPI connection event of a Church still using that server: `open` records the
 * connection and closes an incident; `close` or `refused` of a number that was connected opens one.
 */
export async function observeEvolutionConnection(churchId: string, connected: boolean, now = new Date()) {
    await db.$transaction(async (tx) => {
        // Serialized with Instance settings changes, as the settings observation is
        await tx.$executeRaw`SELECT 1 FROM "evolutionSettings" WHERE id = ${EVOLUTION_SETTINGS_ID} FOR SHARE`;
        const row = await tx.church.findFirst({
            where: { id: churchId, ...notDeleted, active: true, whatsappProvider: "evolution" },
            select: { evolutionConnected: true },
        });
        if (!row) return;
        const changed = await tx.$executeRaw`
            UPDATE "church" SET "evolutionConnected" = ${connected}
            WHERE id = ${churchId} AND "evolutionConnected" = ${!connected}`;
        if (changed)
            await audit(
                { action: "church.whatsapp-connection-observed", entity: "church", entityId: churchId, churchId, metadata: { connected } },
                tx,
            );
        if (connected) await closeEvolutionIncident(tx, churchId);
        else if (changed) await openEvolutionIncident(tx, churchId, now);
    });
}

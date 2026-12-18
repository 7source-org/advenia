import { evolutionConnection } from "@/features/assistant/whatsapp-routing";
import { queuePrivateMessage } from "@/features/assistant/whatsapp-inbound";
import { queueGroupMessage } from "@/features/assistant/whatsapp-group-inbound";
import type { Prisma } from "@prisma/client";
import { effectiveIdentity } from "@/features/persons/service";
import { EVOLUTION_SETTINGS_ID, evolutionName, readEvolutionSettings } from "@/features/whatsapp/evolution-settings";
import { observeEvolutionConnection } from "@/features/whatsapp/incidents";
import { type GuardianOfLink, guardianWhatsAppOptOutToken, whatsAppOptOutToken } from "@/features/whatsapp/opt-out-token";
import { ApiError } from "@/lib/api/errors";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { configureEvolutionDeliveryWebhook, sendEvolutionText } from "@/lib/integrations/evolution/client";
import type { EvolutionDeliveryWebhook } from "@/lib/integrations/evolution/schemas";
import { signedIds } from "@/lib/security/signed-id";
import { lockNotificationRecipient } from "./assignment-state";
import { isReminderKind, notificationKindSchema } from "./schemas";
import {
    CONFIRMATION_WINDOW_MS,
    type ProviderStatus,
    confirmationDeadline,
    failPending,
    recordProviderStatus,
    replaces,
    digest,
    lockProviderMessage,
    matchesPendingJob,
    settleRejectedAttempt,
} from "./whatsapp-attempt";
import { whatsAppRecipients } from "./whatsapp-recipient";

type Tx = Prisma.TransactionClient;

const webhookTokens = signedIds("advenia:evolution-webhook:v1");
const attemptTokens = signedIds("advenia:evolution-attempt:v1");
/** Identifies one EvolutionAPI server for one Church: a callback or retry never crosses to another server. */
const providerScope = (serverUrl: string, churchId: string) => digest(serverUrl, churchId);
/** Correlates a provider message without keeping the recipient, the JID or the text. */
const messageKeyOf = (scope: string, instanceId: string, messageId: string) => digest(scope, instanceId, messageId);

const attemptSelect = {
    id: true,
    scope: true,
    messageKey: true,
    number: true,
    delivery: {
        select: {
            id: true,
            notificationId: true,
            recipient: true,
            confirmationUntil: true,
            notification: { select: { personId: true, churchId: true } },
        },
    },
} satisfies Prisma.EvolutionDeliveryAttemptSelect;
type Attempt = Prisma.EvolutionDeliveryAttemptGetPayload<{
    select: typeof attemptSelect;
}>;

const deliverySelect = {
    id: true,
    status: true,
    attempts: true,
    recipient: true,
    evolutionAttempts: { select: { id: true, scope: true, status: true }, orderBy: { number: "desc" }, take: 1 },
    notification: {
        select: { personId: true, churchId: true, kind: true, content: true },
    },
} satisfies Prisma.NotificationDeliverySelect;
type Delivery = Prisma.NotificationDeliveryGetPayload<{
    select: typeof deliverySelect;
}>;

const latestAttempt = (delivery: Delivery) => delivery.evolutionAttempts[0];

type Destination = {
    phone: string;
    /** The Link's current Guardian, whose opt-out a Guardian copy carries */
    guardian: GuardianOfLink;
    serverUrl: string;
    apiKey: string;
    confirmationUntil: Date;
};

/** Where the delivery goes now, or why it cannot: the recipient, the Church provider or the message itself expired. */
async function destination(tx: Tx, delivery: Delivery, now: Date): Promise<Destination | "ineligible" | "providerUnavailable" | "expired"> {
    const { personId, churchId, kind } = delivery.notification;
    const confirmationUntil = confirmationDeadline(delivery.notification, now);
    if (confirmationUntil <= now) return "expired";
    if (!personId) return "ineligible";
    const identity = await effectiveIdentity(personId, tx);
    const parsedKind = notificationKindSchema.parse(kind);
    if (!identity || (isReminderKind(parsedKind) && !identity.receiveReminders)) return "ineligible";
    const consentMessage = parsedKind === "consentRequest" ? "open" : parsedKind === "consentConfirmation" ? "confirmation" : undefined;
    const phone = (await whatsAppRecipients(tx, churchId, [identity], { consentMessage }))
        .get(personId)
        ?.find(({ recipient }) => recipient === delivery.recipient)?.phone;
    if (!phone) return "ineligible";
    const config = await readEvolutionSettings(tx);
    const church = await tx.church.findFirst({
        where: { id: churchId, ...notDeleted, active: true, whatsappProvider: "evolution" },
        select: { evolutionConnected: true },
    });
    if (!church) return "ineligible";
    // The Church still uses EvolutionAPI, but its number is disconnected or the server is off
    if (!church.evolutionConnected || !config.enabled || !config.serverUrl || !config.apiKey) return "providerUnavailable";
    const guardian = await tx.link.findUniqueOrThrow({
        where: { personId_churchId: { personId, churchId } },
        select: { guardianName: true, guardianPhone: true },
    });
    return { phone, guardian, serverUrl: config.serverUrl, apiKey: config.apiKey, confirmationUntil };
}

/**
 * Points the Church's EvolutionAPI instance at this Instance's webhook, with a header proving the Church and server:
 * message updates reconcile deliveries, connection updates open and close incidents.
 */
export async function registerEvolutionWebhook(credentials: { serverUrl: string; apiKey: string }, churchId: string) {
    const token = webhookTokens.tokenOf(`${churchId}:${providerScope(credentials.serverUrl, churchId)}`);
    await configureEvolutionDeliveryWebhook(
        credentials,
        evolutionName(churchId),
        `${env.NEXT_PUBLIC_APP_URL}/api/v1/webhooks/evolution`,
        token,
    );
}

/** Claims before sending, so a crashed worker or duplicate job cannot replay an uncertain submission. */
export async function deliverEvolutionNotification(
    deliveryId: string,
    retryOf: string | undefined,
    render: (to: string) => Promise<{ text: string; optOutLabel: string }>,
) {
    const delivery = await db.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
    if (!matchesPendingJob(delivery, latestAttempt, retryOf) || !delivery.notification.personId) return "skipped";
    const { churchId, personId } = delivery.notification;
    const target = await destination(db, delivery, new Date());
    if (typeof target === "string") return failPending(deliveryId, target, delivery.attempts);
    const { text, optOutLabel } = await render(target.phone);
    const name = evolutionName(churchId);
    const scope = providerScope(target.serverUrl, churchId);
    if (retryOf && delivery.evolutionAttempts[0]?.scope !== scope) return failPending(deliveryId, "providerChanged", delivery.attempts);
    try {
        await registerEvolutionWebhook(target, churchId);
    } catch {
        return failPending(deliveryId, "webhookUnavailable", delivery.attempts);
    }
    const claimed = await db.$transaction(async (tx) => {
        // Lock in the same order as settings and Removal; a preference edit or phone change then wins before or after the claim.
        await tx.$executeRaw`SELECT 1 FROM "evolutionSettings" WHERE id = ${EVOLUTION_SETTINGS_ID} FOR SHARE`;
        await tx.$executeRaw`SELECT 1 FROM "church" WHERE id = ${churchId} FOR SHARE`;
        await lockNotificationRecipient(tx, churchId, personId);
        const now = new Date();
        const latest = await tx.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
        if (
            !matchesPendingJob(latest, latestAttempt, retryOf) ||
            latest.attempts !== delivery.attempts ||
            latest.notification.personId !== personId
        )
            return null;
        await tx.$executeRaw`SELECT 1 FROM "person" WHERE id = ${personId} FOR SHARE`;
        const current = await destination(tx, latest, now);
        if (typeof current === "string" || current.serverUrl !== target.serverUrl || current.apiKey !== target.apiKey) {
            const error = typeof current === "string" ? current : "ineligible";
            await tx.notificationDelivery.update({ where: { id: deliveryId }, data: { status: "failed", error } });
            return null;
        }
        await tx.notificationDelivery.update({
            where: { id: deliveryId },
            data: {
                status: "unknown",
                confirmationUntil: current.confirmationUntil,
                address: current.phone,
                attempts: { increment: 1 },
                // The log reads confirmationMissing only once confirmationUntil passes
                error: null,
            },
        });
        const { id } = await tx.evolutionDeliveryAttempt.create({
            data: { deliveryId, scope, number: latest.attempts + 1, status: "unknown" },
            select: { id: true },
        });
        return { ...current, attemptId: id };
    });
    if (!claimed) return "skipped";
    const { attemptId } = claimed;
    // EvolutionAPI's SEND_MESSAGE event echoes the text. Its opaque fragment is ignored by the opt-out page and
    // lets us bind the provider message ID even when the HTTP response is lost.
    // A Guardian's copy stops only the Guardian's number, never the minor's own preference
    const optOutToken =
        delivery.recipient === "guardian"
            ? guardianWhatsAppOptOutToken(churchId, personId, claimed.guardian)
            : whatsAppOptOutToken(personId);
    const optOut = `${env.NEXT_PUBLIC_APP_URL}/whatsapp-opt-out/${optOutToken}#delivery=${attemptTokens.tokenOf(attemptId)}`;
    const result = await sendEvolutionText(claimed, name, claimed.phone, `${text}\n\n${optOutLabel} ${optOut}`);
    if (result.status === "accepted") {
        await bindEvolutionMessage(scope, attemptId, messageKeyOf(scope, result.instanceId, result.messageId));
        return "accepted";
    }
    if (result.status === "rejected") return rejectAttempt(attemptId, result.transient);
    return "unknown";
}

/** Records definite non-acceptance and schedules any retry in the same transaction. */
async function rejectAttempt(attemptId: string, transient: boolean) {
    return db.$transaction(async (tx) => {
        const attempt = await tx.evolutionDeliveryAttempt.findUnique({ where: { id: attemptId }, select: attemptSelect });
        if (!attempt) return "skipped" as const;
        const { churchId, personId } = attempt.delivery.notification;
        if (personId) await lockNotificationRecipient(tx, churchId, personId);
        const { count } = await tx.evolutionDeliveryAttempt.updateMany({
            where: { id: attemptId, status: "unknown", messageKey: null },
            data: { status: "rejected" },
        });
        if (!count) return "skipped" as const;
        return settleRejectedAttempt(tx, { id: attemptId, number: attempt.number, delivery: attempt.delivery }, transient);
    });
}

/** The provider status a callback signal reports, if any. SERVER_ACK is also EvolutionAPI's fallback for unmapped updates. */
const signalStatus: Record<string, "sent" | "failed"> = {
    ERROR: "failed",
    DELIVERY_ACK: "sent",
    READ: "sent",
    PLAYED: "sent",
};

/** Transitions only the original attempt. */
async function updateAttempt(tx: Tx, attempt: Attempt, status: ProviderStatus, now: Date) {
    const { churchId, personId } = attempt.delivery.notification;
    if (personId) await lockNotificationRecipient(tx, churchId, personId);
    const { count } = await tx.evolutionDeliveryAttempt.updateMany({
        where: { id: attempt.id, status: { in: replaces[status] } },
        data: { status },
    });
    if (count) await recordProviderStatus(tx, attempt, status, now);
}

const lockMessage = (tx: Tx, key: string) => lockProviderMessage(tx, "evolution", key);

async function bindEvolutionMessage(scope: string, attemptId: string, messageKey: string, now = new Date()) {
    await db.$transaction(async (tx) => {
        await lockMessage(tx, messageKey);
        const existing = await tx.evolutionDeliveryAttempt.findUnique({ where: { messageKey }, select: { id: true } });
        if (existing && existing.id !== attemptId) return;
        const attempt = await tx.evolutionDeliveryAttempt.findUnique({ where: { id: attemptId }, select: attemptSelect });
        if (!attempt || attempt.scope !== scope || (attempt.messageKey && attempt.messageKey !== messageKey)) return;
        const { churchId, personId } = attempt.delivery.notification;
        if (personId) await lockNotificationRecipient(tx, churchId, personId);
        const { count } = await tx.evolutionDeliveryAttempt.updateMany({
            where: { id: attemptId, OR: [{ messageKey: null }, { messageKey }] },
            data: { messageKey },
        });
        if (!count) return;
        const receipt = await tx.evolutionDeliveryReceipt.findUnique({ where: { messageKey }, select: { status: true } });
        const status = receipt?.status === "failed" ? "failed" : receipt?.status === "sent" ? "sent" : "accepted";
        await updateAttempt(tx, attempt, status, now);
        if (receipt) await tx.evolutionDeliveryReceipt.delete({ where: { messageKey } });
    });
}

/** Authenticates the registered per-Church header without persisting provider payloads, JIDs or message text. */
export async function reconcileEvolutionDelivery(token: string, event: EvolutionDeliveryWebhook, now = new Date()): Promise<void> {
    const [churchId, scope] = webhookTokens.idOf(token)?.split(":") ?? [];
    if (!churchId || !scope || event.instance !== evolutionName(churchId)) throw ApiError.unauthorized();
    if (event.event === "messages.upsert") {
        const { key, message, messageTimestamp } = event.data;
        if (key.fromMe || !message) return;
        const group = key.remoteJid.endsWith("@g.us");
        const jid = key.remoteJid.endsWith("@lid") ? (key.remoteJidAlt ?? key.senderPn) : key.remoteJid;
        const phone = jid?.match(/^(\d{7,15})@s\.whatsapp\.net$/)?.[1];
        if (!phone && !group) return;
        const { enabled, serverUrl } = await readEvolutionSettings();
        if (!enabled || !serverUrl || providerScope(serverUrl, churchId) !== scope) return;
        const at = messageTimestamp ? Math.min(+now, messageTimestamp * 1000) : +now;
        // The text message carries its context (mentions, the quoted message), which EvolutionAPI v2 repeats beside it
        const inner = message.extendedTextMessage?.contextInfo;
        const outer = event.data.contextInfo;
        if (group) {
            await queueGroupMessage(key.id, {
                connection: evolutionConnection(churchId, scope),
                churchId,
                group: key.remoteJid,
                sender: key.participant,
                senderAlt: key.participantAlt,
                mentioned: inner?.mentionedJid ?? outer?.mentionedJid ?? [],
                quoted: inner?.participant ?? outer?.participant,
                at,
                text: message.conversation ?? message.extendedTextMessage?.text,
            });
            return;
        }
        if (!phone) return;
        const audio = message.audioMessage;
        // A quote names a message sent through this server and instance only: any other gives another key.
        const stanzaId = inner?.stanzaId ?? outer?.stanzaId;
        const { instanceId } = event.data;
        await queuePrivateMessage(key.id, {
            connection: evolutionConnection(churchId, scope),
            churchId,
            quote: stanzaId && instanceId ? messageKeyOf(scope, instanceId, stanzaId) : undefined,
            phone,
            at,
            text: message.conversation ?? message.extendedTextMessage?.text,
            voice: audio ? { id: key.id, size: audio.fileLength, seconds: audio.seconds } : undefined,
        });
        return;
    }
    if (event.event === "connection.update") {
        // Only the server the Church uses now speaks for its connection
        const { serverUrl } = await readEvolutionSettings();
        if (!serverUrl || providerScope(serverUrl, churchId) !== scope) return;
        if (event.data.state === "open") await observeEvolutionConnection(churchId, true, now);
        else if (event.data.state === "close" || event.data.state === "refused") await observeEvolutionConnection(churchId, false, now);
        return;
    }
    if (event.event === "send.message") {
        const text = event.data.message.conversation ?? event.data.message.extendedTextMessage?.text ?? "";
        const marker = text.match(/#delivery=([\w.-]+)\s*$/)?.[1];
        const attemptId = marker && attemptTokens.idOf(marker);
        if (attemptId) await bindEvolutionMessage(scope, attemptId, messageKeyOf(scope, event.data.instanceId, event.data.key.id), now);
        return;
    }
    if (!event.data.fromMe) return;
    // A delivery ACK counts without a read receipt
    const status = signalStatus[event.data.status];
    if (!status) return;
    const messageKey = messageKeyOf(scope, event.data.instanceId, event.data.keyId);
    await db.$transaction(async (tx) => {
        await lockMessage(tx, messageKey);
        const attempt = await tx.evolutionDeliveryAttempt.findUnique({ where: { messageKey }, select: attemptSelect });
        if (attempt) {
            await updateAttempt(tx, attempt, status, now);
        } else {
            // Buffered only while an unbound attempt can still be matched (until the Delivery log expires), and only for
            // a day (expireEvolutionReceipts): the message-sent event that binds an attempt follows its send closely
            const waiting = await tx.evolutionDeliveryAttempt.findFirst({
                where: { scope, messageKey: null, status: { in: ["unknown", "rejected"] } },
                select: { id: true },
            });
            if (!waiting) return;
            await tx.evolutionDeliveryReceipt.upsert({
                where: { messageKey },
                create: { messageKey, status, createdAt: now },
                update: status === "failed" ? { status } : {},
            });
        }
    });
}

/** Maintenance: erases receipts no attempt claimed within a day of their arrival. Returns how many. */
export async function expireEvolutionReceipts(now = new Date()): Promise<number> {
    const { count } = await db.evolutionDeliveryReceipt.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - CONFIRMATION_WINDOW_MS) } },
    });
    return count;
}

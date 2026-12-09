import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { effectiveIdentity } from "@/features/persons/service";
import { EVOLUTION_SETTINGS_ID, evolutionName, readEvolutionSettings } from "@/features/whatsapp/evolution-settings";
import { whatsAppOptOutToken } from "@/features/whatsapp/opt-out-token";
import { ApiError } from "@/lib/api/errors";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { configureEvolutionDeliveryWebhook, sendEvolutionText } from "@/lib/integrations/evolution/client";
import type { EvolutionDeliveryWebhook } from "@/lib/integrations/evolution/schemas";
import { signedIds } from "@/lib/security/signed-id";
import { applyAssignmentNotification, lockNotificationRecipient } from "./assignment-state";
import { isReminderKind, notificationContentSchema, notificationKindSchema } from "./schemas";
import { whatsAppRecipients } from "./whatsapp-recipient";

type Tx = Prisma.TransactionClient;

const webhookTokens = signedIds("advenia:evolution-webhook:v1");
const attemptTokens = signedIds("advenia:evolution-attempt:v1");
const digest = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const providerScope = (serverUrl: string, churchId: string) => digest(serverUrl, churchId);
const confirmationWindow = 24 * 60 * 60_000;

const attemptSelect = {
    id: true,
    scope: true,
    messageKey: true,
    status: true,
    delivery: {
        select: {
            id: true,
            notificationId: true,
            notification: { select: { personId: true, churchId: true } },
            evolutionAttempts: { select: { id: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
        },
    },
} satisfies Prisma.EvolutionDeliveryAttemptSelect;
type Attempt = Prisma.EvolutionDeliveryAttemptGetPayload<{ select: typeof attemptSelect }>;

const deliverySelect = {
    id: true,
    status: true,
    attempts: true,
    notification: {
        select: { personId: true, churchId: true, kind: true, content: true },
    },
} satisfies Prisma.NotificationDeliverySelect;
type Delivery = Prisma.NotificationDeliveryGetPayload<{ select: typeof deliverySelect }>;

async function destination(tx: Tx, delivery: Delivery, now: Date) {
    const { personId, churchId, kind } = delivery.notification;
    if (!personId) return null;
    const identity = await effectiveIdentity(personId, tx);
    if (!identity || (isReminderKind(notificationKindSchema.parse(kind)) && !identity.receiveReminders)) return null;
    const number = (await whatsAppRecipients(tx, churchId, [identity])).get(personId);
    if (!number) return null;
    const config = await readEvolutionSettings(tx);
    const church = await tx.church.findFirst({
        where: { id: churchId, ...notDeleted, active: true, whatsappProvider: "evolution", evolutionConnected: true },
        select: { id: true },
    });
    if (!church || !config.enabled || !config.serverUrl || !config.apiKey) return null;
    const confirmationUntil = confirmationDeadline(delivery.notification, now);
    if (confirmationUntil <= now) return null;
    return { number, serverUrl: config.serverUrl, apiKey: config.apiKey, confirmationUntil };
}

/** A reminder is useful until its Service begins. Other dated messages wait at most until the last stated Service ends. */
function confirmationDeadline(notification: Delivery["notification"], now: Date) {
    const reminder = isReminderKind(notificationKindSchema.parse(notification.kind));
    const { assignments } = notificationContentSchema.parse(notification.content);
    const deadlines = assignments.flatMap(({ change, startsAt, endsAt }) => {
        if (change === "cancelled" || change === "removed") return [];
        const deadline = reminder ? startsAt : endsAt;
        return deadline ? [Date.parse(deadline)] : [];
    });
    const expiresAt = deadlines.length ? Math.max(...deadlines) : Infinity;
    return new Date(Math.min(now.getTime() + confirmationWindow, expiresAt));
}

async function failPending(deliveryId: string, reason: string, attempts: number) {
    const { count } = await db.notificationDelivery.updateMany({
        where: { id: deliveryId, status: "pending", attempts },
        data: { status: "failed", error: reason },
    });
    return count ? ("failed" as const) : ("skipped" as const);
}

/** Claims before sending, so a crashed worker or duplicate job cannot replay an uncertain submission. */
export async function deliverEvolutionNotification(
    deliveryId: string,
    render: (to: string) => Promise<{ text: string; optOutLabel: string }>,
) {
    const delivery = await db.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
    if (!delivery || delivery.status !== "pending" || !delivery.notification.personId) return "skipped";
    const { churchId, personId } = delivery.notification;
    const target = await destination(db, delivery, new Date());
    if (!target) return failPending(deliveryId, "ineligible", delivery.attempts);
    const { text, optOutLabel } = await render(target.number);
    const name = evolutionName(churchId);
    const scope = providerScope(target.serverUrl, churchId);
    const token = webhookTokens.tokenOf(`${churchId}:${scope}`);
    try {
        await configureEvolutionDeliveryWebhook(target, name, `${env.NEXT_PUBLIC_APP_URL}/api/v1/webhooks/evolution`, token);
    } catch {
        return failPending(deliveryId, "webhookUnavailable", delivery.attempts);
    }
    const attemptId = randomUUID();
    const claimed = await db.$transaction(async (tx) => {
        // Lock in the same order as settings and Removal; a preference edit or phone change then wins before or after the claim.
        await tx.$executeRaw`SELECT 1 FROM "evolutionSettings" WHERE id = ${EVOLUTION_SETTINGS_ID} FOR SHARE`;
        await tx.$executeRaw`SELECT 1 FROM "church" WHERE id = ${churchId} FOR SHARE`;
        await lockNotificationRecipient(tx, churchId, personId);
        const now = new Date();
        const latest = await tx.notificationDelivery.findUnique({ where: { id: deliveryId }, select: deliverySelect });
        if (latest?.status !== "pending" || latest.attempts !== delivery.attempts || latest.notification.personId !== personId) return null;
        await tx.$executeRaw`SELECT 1 FROM "person" WHERE id = ${personId} FOR SHARE`;
        const current = await destination(tx, latest, now);
        if (!current || current.serverUrl !== target.serverUrl || current.apiKey !== target.apiKey) {
            await tx.notificationDelivery.update({ where: { id: deliveryId }, data: { status: "failed", error: "ineligible" } });
            return null;
        }
        await tx.notificationDelivery.update({
            where: { id: deliveryId },
            data: {
                status: "unknown",
                confirmationUntil: current.confirmationUntil,
                address: current.number,
                attempts: { increment: 1 },
                error: "confirmationMissing",
            },
        });
        await tx.evolutionDeliveryAttempt.create({ data: { id: attemptId, deliveryId, scope, status: "unknown" } });
        return current;
    });
    if (!claimed) return "skipped";
    // EvolutionAPI's SEND_MESSAGE event echoes the text. Its opaque fragment is ignored by the opt-out page and
    // lets us bind the provider message ID even when the HTTP response is lost.
    const optOut = `${env.NEXT_PUBLIC_APP_URL}/whatsapp-opt-out/${whatsAppOptOutToken(personId)}#delivery=${attemptTokens.tokenOf(attemptId)}`;
    const result = await sendEvolutionText(claimed, name, claimed.number, `${text}\n\n${optOutLabel} ${optOut}`);
    if (result.status === "accepted") {
        await bindEvolutionMessage(scope, attemptId, digest(scope, result.instanceId, result.messageId));
        return "accepted";
    }
    if (result.status === "rejected") {
        await db.$transaction(async (tx) => {
            const attempt = await tx.evolutionDeliveryAttempt.findUnique({ where: { id: attemptId }, select: attemptSelect });
            if (attempt) await updateAttempt(tx, attempt, "failed", new Date(), "rejected");
        });
        return "failed";
    }
    return "unknown";
}

type ProviderStatus = "accepted" | "sent" | "failed";

/** Transitions only the original attempt. A duplicate or earlier success cannot overwrite a reported failure. */
async function updateAttempt(tx: Tx, attempt: Attempt, status: ProviderStatus, now: Date, reason?: string) {
    const { churchId, personId } = attempt.delivery.notification;
    if (personId) await lockNotificationRecipient(tx, churchId, personId);
    const allowed = status === "accepted" ? ["unknown"] : status === "sent" ? ["unknown", "accepted"] : ["unknown", "accepted", "sent"];
    const { count } = await tx.evolutionDeliveryAttempt.updateMany({
        where: { id: attempt.id, status: { in: allowed } },
        data: { status },
    });
    if (!count || attempt.delivery.evolutionAttempts[0]?.id !== attempt.id) return;
    await tx.notificationDelivery.update({
        where: { id: attempt.delivery.id },
        data: { status, ...(status === "sent" && { sentAt: now }), error: reason ?? null },
    });
    if (status === "sent" && personId) await applyAssignmentNotification(tx, attempt.delivery.notificationId, personId, now);
}

const lockMessage = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`evolution-message:${key}`}))`;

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
        const receipt = await tx.evolutionDeliveryReceipt.findUnique({ where: { id: messageKey }, select: { status: true } });
        const status = receipt?.status === "failed" ? "failed" : receipt?.status === "sent" ? "sent" : "accepted";
        await updateAttempt(tx, attempt, status, now, status === "failed" ? "providerFailure" : undefined);
        if (receipt) await tx.evolutionDeliveryReceipt.delete({ where: { id: messageKey } });
    });
}

/** Authenticates the registered per-Church header without persisting provider payloads, JIDs or message text. */
export async function reconcileEvolutionDelivery(token: string | null, event: EvolutionDeliveryWebhook, now = new Date()): Promise<void> {
    const [churchId, scope] = (token ? webhookTokens.idOf(token) : null)?.split(":") ?? [];
    if (!churchId || !scope || event.instance !== evolutionName(churchId)) throw ApiError.unauthorized();
    if (event.event === "send.message") {
        const text = event.data.message.conversation ?? event.data.message.extendedTextMessage?.text ?? "";
        const marker = text.match(/#delivery=([\w.-]+)\s*$/)?.[1];
        const attemptId = marker && attemptTokens.idOf(marker);
        if (attemptId) await bindEvolutionMessage(scope, attemptId, digest(scope, event.data.instanceId, event.data.key.id), now);
        return;
    }
    if (!event.data.fromMe) return;
    // SERVER_ACK is also EvolutionAPI's fallback for unmapped updates. A delivery ACK does not require reading.
    const signal = event.data.status;
    const status = signal === "ERROR" ? "failed" : ["DELIVERY_ACK", "READ", "PLAYED"].includes(signal) ? "sent" : null;
    if (!status) return;
    const messageKey = digest(scope, event.data.instanceId, event.data.keyId);
    await db.$transaction(async (tx) => {
        await lockMessage(tx, messageKey);
        const attempt = await tx.evolutionDeliveryAttempt.findUnique({ where: { messageKey }, select: attemptSelect });
        if (attempt) {
            await updateAttempt(tx, attempt, status, now, status === "failed" ? "providerFailure" : undefined);
        } else {
            const waiting = await tx.evolutionDeliveryAttempt.findFirst({
                where: { scope, messageKey: null, status: "unknown", createdAt: { gte: new Date(now.getTime() - confirmationWindow) } },
                select: { id: true },
            });
            if (!waiting) return;
            await tx.evolutionDeliveryReceipt.upsert({
                where: { id: messageKey },
                create: { id: messageKey, status, createdAt: now },
                update: status === "failed" ? { status } : {},
            });
        }
    });
}

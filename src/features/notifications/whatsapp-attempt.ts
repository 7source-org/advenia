// What both WhatsApp providers share about an attempt: how long it waits for confirmation, the transitions a provider
// status may make, and when a confirmed copy decides what the Person was told.
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { applyAssignmentNotification } from "./assignment-state";
import { MAX_DELIVERY_ATTEMPTS, isReminderKind, notificationContentSchema, notificationKindSchema } from "./schemas";
import { countingWhatsAppCopy } from "./whatsapp-recipient";

type Tx = Prisma.TransactionClient;

/** How long an attempt waits for the provider to confirm it, at most. */
export const CONFIRMATION_WINDOW_MS = 24 * 60 * 60_000;
export const retryDelaySeconds = (attempt: number) => 30 * 2 ** (attempt - 1);

/** A stable hash of a provider scope or message key: the provider's identifiers are never stored as they are. */
export const digest = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/** Serializes the handling of one provider message (its send result and every status about it). */
export const lockProviderMessage = (tx: Tx, provider: "evolution" | "meta", key: string) =>
    tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${provider}-message:${key}`}))`;

/**
 * Whether a delivery job still has work: the first attempt of a pending delivery, or the retry of its latest attempt,
 * which the provider rejected.
 */
export function matchesPendingJob<D extends { status: string; attempts: number }>(
    delivery: D | null,
    latestAttempt: (delivery: D) => { id: string; status: string } | undefined,
    retryOf: string | undefined,
): delivery is D {
    if (!delivery || delivery.status !== "pending") return false;
    if (!retryOf) return delivery.attempts === 0;
    const attempt = latestAttempt(delivery);
    return attempt?.id === retryOf && attempt.status === "rejected";
}

/**
 * After an attempt was marked rejected: schedules a retry through the same provider when the rejection was transient,
 * attempts remain and the retry lands before confirmation ends; otherwise fails the delivery. Call it in that transaction.
 */
export async function settleRejectedAttempt(
    tx: Tx,
    attempt: { id: string; number: number; delivery: { id: string; notificationId: string; confirmationUntil: Date | null } },
    transient: boolean,
) {
    const { id, notificationId, confirmationUntil } = attempt.delivery;
    const recipient = await tx.notification.findUnique({ where: { id: notificationId }, select: { personId: true } });
    const startAfter = retryDelaySeconds(attempt.number);
    const retry =
        transient &&
        !!recipient?.personId &&
        attempt.number < MAX_DELIVERY_ATTEMPTS &&
        !!confirmationUntil &&
        Date.now() + startAfter * 1000 < confirmationUntil.getTime();
    const changed = await tx.notificationDelivery.updateMany({
        where: { id, attempts: attempt.number, status: "unknown" },
        data: { status: retry ? "pending" : "failed", error: retry ? "retryScheduled" : "rejected" },
    });
    if (retry && changed.count) {
        await enqueue(
            "notification.deliver",
            { deliveryId: id, whatsAppRetryOf: attempt.id },
            { ...transactionJobOptions(tx), startAfter },
        );
        return "pending" as const;
    }
    return changed.count ? ("failed" as const) : ("skipped" as const);
}

/**
 * Notification expiry: a reminder is useful until its Service begins, other dated messages until the last stated
 * Service ends. Confirmation waits 24 hours after the attempt at most, or until that expiry if earlier.
 */
export function confirmationDeadline(notification: { kind: string; content: Prisma.JsonValue }, now: Date) {
    const reminder = isReminderKind(notificationKindSchema.parse(notification.kind));
    const { assignments } = notificationContentSchema.parse(notification.content);
    const deadlines = assignments.flatMap(({ change, startsAt, endsAt }) => {
        if (change === "cancelled" || change === "removed") return [];
        const deadline = reminder ? startsAt : endsAt;
        return deadline ? [Date.parse(deadline)] : [];
    });
    const expiresAt = deadlines.length ? Math.max(...deadlines) : Infinity;
    return new Date(Math.min(now.getTime() + CONFIRMATION_WINDOW_MS, expiresAt));
}

export async function failPending(deliveryId: string, reason: string, attempts: number) {
    const { count } = await db.notificationDelivery.updateMany({
        where: { id: deliveryId, status: "pending", attempts },
        data: { status: "failed", error: reason },
    });
    return count ? ("failed" as const) : ("skipped" as const);
}

export type ProviderStatus = "accepted" | "sent" | "failed";

/**
 * The attempt states each provider status may replace. A confirmed failure is recorded even after a sent confirmation;
 * a duplicate or earlier success cannot overwrite it.
 */
export const replaces: Record<ProviderStatus, string[]> = {
    accepted: ["unknown", "rejected"],
    sent: ["unknown", "accepted", "rejected"],
    failed: ["unknown", "accepted", "sent", "rejected"],
};

/** Whether this confirmed copy decides what the Person was told (`countingWhatsAppCopy`). */
export async function countsForAssignments(tx: Tx, deliveryId: string) {
    return (await tx.notificationDelivery.count({ where: { id: deliveryId, ...countingWhatsAppCopy } })) > 0;
}

/**
 * Mirrors a provider status of the delivery's latest attempt (an earlier attempt's late status changes only that
 * attempt); a confirmed counting copy then records what the Person was told.
 */
export async function recordProviderStatus(
    tx: Tx,
    attempt: { number: number; delivery: { id: string; notificationId: string; notification: { personId: string | null } } },
    status: ProviderStatus,
    now: Date,
) {
    const { id, notificationId, notification } = attempt.delivery;
    const changed = await tx.notificationDelivery.updateMany({
        where: { id, attempts: attempt.number },
        data: { status, ...(status === "sent" && { sentAt: now }), error: status === "failed" ? "providerFailure" : null },
    });
    if (changed.count && status === "sent" && notification.personId && (await countsForAssignments(tx, id)))
        await applyAssignmentNotification(tx, notificationId, notification.personId, now);
}

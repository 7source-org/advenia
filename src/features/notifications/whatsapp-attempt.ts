// What both WhatsApp providers share about an attempt: how long it waits for confirmation, the transitions a provider
// status may make, and when a confirmed copy decides what the Person was told.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { applyAssignmentNotification } from "./assignment-state";
import { isReminderKind, notificationContentSchema, notificationKindSchema } from "./schemas";
import { countingWhatsAppCopy } from "./whatsapp-recipient";

type Tx = Prisma.TransactionClient;

/** How long an attempt waits for the provider to confirm it, at most. */
export const CONFIRMATION_WINDOW_MS = 24 * 60 * 60_000;
export const retryDelaySeconds = (attempt: number) => 30 * 2 ** (attempt - 1);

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

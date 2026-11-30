import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueue, enqueueMany } from "@/lib/jobs";
import { getLogger } from "@/lib/logger";
import { type WEBHOOK_TEST_EVENT, type WebhookEventType } from "./events";
import { postWebhook } from "./http";
import { signWebhook } from "./signature";

// Outbound webhooks: `emitEvent` records one delivery per subscribed endpoint and queues it; the `webhook.deliver`
// job signs and POSTs it, retrying with exponential backoff until WEBHOOK_MAX_ATTEMPTS.

/** 1 try + 7 retries (backoff from 30s: last retry ~1h after the event) — keep in sync with the job queue policy */
export const WEBHOOK_MAX_ATTEMPTS = 8;
const TIMEOUT_MS = 10_000;

/**
 * `churchId`: the Church the event belongs to — only its endpoints receive it. `data` is the public contract of the
 * entity (the same object the API returns) — dates become ISO strings.
 */
export type WebhookEvent = {
    churchId: string;
    type: WebhookEventType | typeof WEBHOOK_TEST_EVENT;
    data: object;
    /** The Person the event names, recorded on its deliveries so removing the Person's data finds them */
    personId?: string;
};

/** A deactivated Church delivers only the event announcing it (then nothing until it is reactivated). */
const deliveredWhileInactive = (type: string) => type === ("church.deactivated" satisfies WebhookEventType);

/**
 * Notifies the Church's endpoints subscribed to the event. Call it **after** the change is committed (never inside a
 * transaction that may roll back). Never throws: a webhook problem must not fail the user's operation.
 */
export async function emitEvent(event: WebhookEvent, options: { endpointId?: string } = {}) {
    await emitEvents([event], options);
}

/** Batch fan-out: one endpoint read, one delivery insert and one queue insert for the committed events. */
export async function emitEvents(events: readonly WebhookEvent[], { endpointId }: { endpointId?: string } = {}) {
    if (!events.length) return;
    try {
        const pairs = [...new Map(events.map((event) => [`${event.churchId}:${event.type}`, event])).values()];
        const endpoints = await db.webhookEndpoint.findMany({
            where: {
                ...notDeleted,
                church: notDeleted,
                OR: pairs.map((event) => ({
                    churchId: event.churchId,
                    ...(endpointId ? { id: endpointId } : { active: true, events: { has: event.type } }),
                })),
            },
            select: { id: true, churchId: true, events: true, church: { select: { active: true } } },
        });
        const rows = events.flatMap((event) => {
            const targets = endpoints.filter(
                (endpoint) =>
                    endpoint.churchId === event.churchId &&
                    (endpointId || endpoint.events.includes(event.type)) &&
                    (endpoint.church.active || deliveredWhileInactive(event.type)),
            );
            const eventId = `evt_${randomUUID()}`;
            const payload = JSON.parse(
                JSON.stringify({ type: event.type, timestamp: new Date().toISOString(), churchId: event.churchId, data: event.data }),
            ) as Prisma.InputJsonObject;
            return targets.map((endpoint) => ({
                endpointId: endpoint.id,
                eventId,
                eventType: event.type,
                payload,
                personId: event.personId,
            }));
        });
        if (!rows.length) return;
        const deliveries = await db.webhookDelivery.createManyAndReturn({ data: rows, select: { id: true } });
        await enqueueMany(
            "webhook.deliver",
            deliveries.map(({ id }) => ({ deliveryId: id })),
        );
    } catch (error) {
        (await getLogger()).error(
            { err: error, eventTypes: [...new Set(events.map((event) => event.type))] },
            "failed to emit webhook events",
        );
    }
}

/** Queues a delivery again (e.g. "Redeliver" after the receiver fixed its bug). */
export async function redeliver(deliveryId: string) {
    await db.webhookDelivery.update({ where: { id: deliveryId }, data: { status: "pending", attempts: 0, lastError: null } });
    await enqueue("webhook.deliver", { deliveryId });
}

/** Job handler: one attempt. Throws to let the queue retry, until the last attempt marks it as failed. */
export async function deliverWebhook({ deliveryId }: { deliveryId: string }) {
    const delivery = await db.webhookDelivery.findUnique({
        where: { id: deliveryId },
        include: { endpoint: { include: { church: { select: { active: true, deletedAt: true } } } } },
    });
    // Delivery history already pruned, or already delivered by a previous run of this job
    if (!delivery || delivery.status === "succeeded") return;
    // A deleted endpoint or Church (ADR 0004) sends nothing more, not even what was queued before
    if (delivery.endpoint.deletedAt || delivery.endpoint.church.deletedAt)
        return markNotSent(deliveryId, "the endpoint or its Church was deleted");
    // A deactivated Church delivers nothing, not even what was queued before (it can be redelivered once reactivated)
    if (!delivery.endpoint.church.active && !deliveredWhileInactive(delivery.eventType)) {
        return markNotSent(deliveryId, "the Church is deactivated");
    }

    const attempt = delivery.attempts + 1;
    const body = JSON.stringify(delivery.payload);
    const timestamp = Math.floor(Date.now() / 1000);
    let outcome: { responseStatus?: number; error?: string };

    try {
        const response = await postWebhook(new URL(delivery.endpoint.url), body, {
            timeoutMs: TIMEOUT_MS,
            allowPrivate: env.WEBHOOKS_ALLOW_LOCAL_URLS,
            headers: {
                "user-agent": `${env.NEXT_PUBLIC_APP_NAME}-Webhooks/1`,
                "webhook-id": delivery.eventId,
                "webhook-timestamp": String(timestamp),
                "webhook-signature": signWebhook({ secret: delivery.endpoint.secret, id: delivery.eventId, timestamp, body }),
            },
        });
        const ok = response.status >= 200 && response.status < 300;
        outcome = { responseStatus: response.status, error: ok ? undefined : `HTTP ${response.status}: ${response.body}` };
    } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
    }

    const succeeded = !outcome.error;
    const final = succeeded || attempt >= WEBHOOK_MAX_ATTEMPTS;
    await db.webhookDelivery.update({
        where: { id: deliveryId },
        data: {
            attempts: attempt,
            responseStatus: outcome.responseStatus ?? null,
            lastError: outcome.error?.slice(0, 1000) ?? null,
            status: succeeded ? "succeeded" : final ? "failed" : "pending",
            deliveredAt: succeeded ? new Date() : null,
        },
    });

    if (!final) throw new Error(`Webhook delivery ${deliveryId} failed (attempt ${attempt}): ${outcome.error}`);
}

/** A queued delivery that will not go out: failed without an attempt, kept in the history with why. */
async function markNotSent(deliveryId: string, reason: string) {
    await db.webhookDelivery.update({
        where: { id: deliveryId },
        data: { status: "failed", lastError: `Not sent: ${reason}`, deliveredAt: null },
    });
}

/** Maintenance: delivery history older than WEBHOOK_DELIVERY_RETENTION_DAYS. */
export async function deleteOldWebhookDeliveries() {
    const before = new Date(Date.now() - env.WEBHOOK_DELIVERY_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const { count } = await db.webhookDelivery.deleteMany({ where: { createdAt: { lt: before } } });
    return count;
}

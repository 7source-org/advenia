import { isIP } from "node:net";
import type { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";
import { emitEvent, redeliver } from "@/lib/webhooks";
import { WEBHOOK_TEST_EVENT, type WebhookEventType } from "@/lib/webhooks/events";
import { isPublicAddress } from "@/lib/webhooks/http";
import { generateWebhookSecret } from "@/lib/webhooks/signature";
import type {
    ListWebhookDeliveriesQuery,
    ListWebhookEndpointsQuery,
    UpdateWebhookEndpointInput,
    WebhookDelivery,
    WebhookEndpoint,
    WebhookEndpointInput,
} from "./schemas";

// Webhook endpoints: URLs (of other systems) that receive signed events. Delivery itself lives in src/lib/webhooks.

const endpointSelect = {
    id: true,
    url: true,
    description: true,
    events: true,
    active: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.WebhookEndpointSelect;

const toEndpoint = (row: Prisma.WebhookEndpointGetPayload<{ select: typeof endpointSelect }>): WebhookEndpoint => ({
    ...row,
    events: row.events as WebhookEventType[],
});

/** HTTPS and a public host. Deliveries check the resolved address again (DNS can change). */
function assertAllowedUrl(url: string) {
    if (env.WEBHOOKS_ALLOW_LOCAL_URLS) return;
    const { protocol, hostname } = new URL(url);
    const host = hostname.replace(/^\[|\]$/g, "");
    const local = host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal");
    if (protocol !== "https:" || local || (isIP(host) && !isPublicAddress(host))) {
        throw ApiError.badRequest("Webhook URLs must use HTTPS and a public address", "WEBHOOK_URL_NOT_ALLOWED");
    }
}

async function findEndpoint(id: string) {
    const row = await db.webhookEndpoint.findUnique({ where: { id }, select: endpointSelect });
    if (!row) throw ApiError.notFound("Webhook endpoint not found", "WEBHOOK_NOT_FOUND");
    return toEndpoint(row);
}

export async function listWebhookEndpoints(actor: Actor, query: ListWebhookEndpointsQuery): Promise<Paginated<WebhookEndpoint>> {
    authorize(actor, "webhooks:manage");
    const [rows, total] = await Promise.all([
        db.webhookEndpoint.findMany({ select: endpointSelect, orderBy: toPrismaOrderBy(query.sort), ...toPrismaPage(query) }),
        db.webhookEndpoint.count(),
    ]);
    return { data: rows.map(toEndpoint), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export async function getWebhookEndpoint(actor: Actor, id: string) {
    authorize(actor, "webhooks:manage");
    return findEndpoint(id);
}

/** Returns the signing secret — the only time it is shown. */
export async function createWebhookEndpoint(actor: Actor, input: WebhookEndpointInput) {
    authorize(actor, "webhooks:manage");
    assertAllowedUrl(input.url);
    const secret = generateWebhookSecret();
    const row = await db.webhookEndpoint.create({
        data: { ...input, secret, createdById: actor.userId },
        select: endpointSelect,
    });
    await audit({
        action: "webhook.create",
        userId: actor.userId,
        entity: "webhookEndpoint",
        entityId: row.id,
        metadata: { url: row.url },
    });
    return { ...toEndpoint(row), secret };
}

export async function updateWebhookEndpoint(actor: Actor, id: string, input: UpdateWebhookEndpointInput) {
    authorize(actor, "webhooks:manage");
    if (input.url) assertAllowedUrl(input.url);
    await findEndpoint(id);
    const row = await db.webhookEndpoint.update({ where: { id }, data: input, select: endpointSelect });
    await audit({
        action: "webhook.update",
        userId: actor.userId,
        entity: "webhookEndpoint",
        entityId: id,
        metadata: input as Prisma.InputJsonObject,
    });
    return toEndpoint(row);
}

export async function deleteWebhookEndpoint(actor: Actor, id: string) {
    authorize(actor, "webhooks:manage");
    const { count } = await db.webhookEndpoint.deleteMany({ where: { id } });
    if (!count) throw ApiError.notFound("Webhook endpoint not found", "WEBHOOK_NOT_FOUND");
    await audit({ action: "webhook.delete", userId: actor.userId, entity: "webhookEndpoint", entityId: id });
}

/** Sends a `webhook.test` event to this endpoint only (even when paused) — check the result in its deliveries. */
export async function sendTestWebhook(actor: Actor, id: string) {
    authorize(actor, "webhooks:manage");
    // Test events hit a URL chosen by the user: don't let them be used to flood it
    await consumeRateLimit(`webhook-test:${actor.userId}`, { points: 10, duration: 60 });
    const endpoint = await findEndpoint(id);
    await emitEvent({ type: WEBHOOK_TEST_EVENT, data: { endpointId: endpoint.id, message: "Test event" } }, { endpointId: id });
}

export async function listWebhookDeliveries(
    actor: Actor,
    endpointId: string,
    query: ListWebhookDeliveriesQuery,
): Promise<Paginated<WebhookDelivery>> {
    authorize(actor, "webhooks:manage");
    await findEndpoint(endpointId);
    const where: Prisma.WebhookDeliveryWhereInput = { endpointId, ...(query.status && { status: query.status }) };
    const [rows, total] = await Promise.all([
        db.webhookDelivery.findMany({
            where,
            select: {
                id: true,
                eventId: true,
                eventType: true,
                payload: true,
                status: true,
                attempts: true,
                responseStatus: true,
                lastError: true,
                deliveredAt: true,
                createdAt: true,
            },
            orderBy: { createdAt: "desc" },
            ...toPrismaPage(query),
        }),
        db.webhookDelivery.count({ where }),
    ]);
    return {
        data: rows.map((row) => ({ ...row, status: row.status as WebhookDelivery["status"] })),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

export async function redeliverWebhook(actor: Actor, endpointId: string, deliveryId: string) {
    authorize(actor, "webhooks:manage");
    const delivery = await db.webhookDelivery.findFirst({ where: { id: deliveryId, endpointId }, select: { id: true } });
    if (!delivery) throw ApiError.notFound("Delivery not found", "WEBHOOK_DELIVERY_NOT_FOUND");
    await redeliver(deliveryId);
    await audit({ action: "webhook.redeliver", userId: actor.userId, entity: "webhookDelivery", entityId: deliveryId });
}

import { isIP } from "node:net";
import type { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import type { ChurchContext } from "@/features/churches/service";
import { audit } from "@/lib/audit";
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

// Webhook endpoints of a Church: URLs (of other systems) that receive its signed events, and only its. Kept by its
// Church administrators (an Instance administrator reads them). Delivery itself lives in src/lib/webhooks.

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

/** Deleting an endpoint is logical (ADR 0004): a deleted one is gone from its Church, its deliveries kept. */
const notDeleted = { deletedAt: null } satisfies Prisma.WebhookEndpointWhereInput;

/** An endpoint of this Church — another Church's, or a deleted one, is "not found", like an unknown one. */
async function findEndpoint({ church }: ChurchContext, id: string) {
    const row = await db.webhookEndpoint.findFirst({ where: { id, churchId: church.id, ...notDeleted }, select: endpointSelect });
    if (!row) throw ApiError.notFound("Webhook endpoint not found", "WEBHOOK_NOT_FOUND");
    return toEndpoint(row);
}

export async function listWebhookEndpoints(context: ChurchContext, query: ListWebhookEndpointsQuery): Promise<Paginated<WebhookEndpoint>> {
    authorize(context, "church:webhooks");
    const where = { churchId: context.church.id, ...notDeleted };
    const [rows, total] = await Promise.all([
        db.webhookEndpoint.findMany({ where, select: endpointSelect, orderBy: toPrismaOrderBy(query.sort), ...toPrismaPage(query) }),
        db.webhookEndpoint.count({ where }),
    ]);
    return { data: rows.map(toEndpoint), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export async function getWebhookEndpoint(context: ChurchContext, id: string) {
    authorize(context, "church:webhooks");
    return findEndpoint(context, id);
}

/** Returns the signing secret — the only time it is shown. */
export async function createWebhookEndpoint(context: ChurchContext, input: WebhookEndpointInput) {
    authorize(context, "church:administer");
    const { actor, church } = context;
    assertAllowedUrl(input.url);
    const secret = generateWebhookSecret();
    const row = await db.$transaction(async (tx) => {
        const created = await tx.webhookEndpoint.create({
            data: { ...input, secret, churchId: church.id, createdById: actor.userId },
            select: endpointSelect,
        });
        await audit(
            {
                action: "webhook.create",
                userId: actor.userId,
                entity: "webhookEndpoint",
                entityId: created.id,
                churchId: church.id,
                metadata: { url: created.url },
            },
            tx,
        );
        return created;
    });
    return { ...toEndpoint(row), secret };
}

/**
 * Changes an endpoint (URL, description, events, pause/resume). `expectedUpdatedAt` (from If-Match) makes it fail with
 * 412 when another administrator changed it meanwhile.
 */
export async function updateWebhookEndpoint(
    context: ChurchContext,
    id: string,
    input: UpdateWebhookEndpointInput,
    expectedUpdatedAt?: Date,
) {
    authorize(context, "church:administer");
    const { actor, church } = context;
    if (input.url) assertAllowedUrl(input.url);
    await findEndpoint(context, id);
    await db.$transaction(async (tx) => {
        const { count } = await tx.webhookEndpoint.updateMany({
            where: { id, churchId: church.id, ...notDeleted, ...(expectedUpdatedAt && { updatedAt: expectedUpdatedAt }) },
            data: input,
        });
        if (!count) throw ApiError.preconditionFailed();
        await audit(
            {
                action: "webhook.update",
                userId: actor.userId,
                entity: "webhookEndpoint",
                entityId: id,
                churchId: church.id,
                metadata: input as Prisma.InputJsonObject,
            },
            tx,
        );
    });
    return findEndpoint(context, id);
}

export async function deleteWebhookEndpoint(context: ChurchContext, id: string) {
    authorize(context, "church:administer");
    const { actor, church } = context;
    await db.$transaction(async (tx) => {
        const { count } = await tx.webhookEndpoint.updateMany({
            where: { id, churchId: church.id, ...notDeleted },
            data: { deletedAt: new Date() },
        });
        if (!count) throw ApiError.notFound("Webhook endpoint not found", "WEBHOOK_NOT_FOUND");
        await audit({ action: "webhook.delete", userId: actor.userId, entity: "webhookEndpoint", entityId: id, churchId: church.id }, tx);
    });
}

/** Sends a `webhook.test` event to this endpoint only (even when paused) — check the result in its deliveries. */
export async function sendTestWebhook(context: ChurchContext, id: string) {
    authorize(context, "church:administer");
    // Test events hit a URL chosen by the user: don't let them be used to flood it
    await consumeRateLimit(`webhook-test:${context.actor.userId}`, { points: 10, duration: 60 });
    const endpoint = await findEndpoint(context, id);
    await emitEvent(
        { churchId: context.church.id, type: WEBHOOK_TEST_EVENT, data: { endpointId: endpoint.id, message: "Test event" } },
        { endpointId: id },
    );
}

export async function listWebhookDeliveries(
    context: ChurchContext,
    endpointId: string,
    query: ListWebhookDeliveriesQuery,
): Promise<Paginated<WebhookDelivery>> {
    authorize(context, "church:webhooks");
    await findEndpoint(context, endpointId);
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

export async function redeliverWebhook(context: ChurchContext, endpointId: string, deliveryId: string) {
    authorize(context, "church:administer");
    const { actor, church } = context;
    const delivery = await db.webhookDelivery.findFirst({
        where: { id: deliveryId, endpointId, endpoint: { churchId: church.id, ...notDeleted } },
        select: { id: true },
    });
    if (!delivery) throw ApiError.notFound("Delivery not found", "WEBHOOK_DELIVERY_NOT_FOUND");
    await redeliver(deliveryId);
    await audit({
        action: "webhook.redeliver",
        userId: actor.userId,
        entity: "webhookDelivery",
        entityId: deliveryId,
        churchId: church.id,
    });
}

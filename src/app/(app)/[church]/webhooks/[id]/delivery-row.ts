import type { WebhookDelivery } from "@/features/webhooks/schemas";

/** A row of the delivery history: only what its table shows. */
export type DeliveryRow = Pick<WebhookDelivery, "id" | "eventType" | "status" | "attempts" | "responseStatus" | "lastError" | "createdAt">;

/** Names every field it sends: the payload holds a Person's data, such as the phone, and only the API answers with it. */
export const toDeliveryRow = (delivery: WebhookDelivery): DeliveryRow => ({
    id: delivery.id,
    eventType: delivery.eventType,
    status: delivery.status,
    attempts: delivery.attempts,
    responseStatus: delivery.responseStatus,
    lastError: delivery.lastError,
    createdAt: delivery.createdAt,
});

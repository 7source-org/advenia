import type { useTranslations } from "next-intl";
import { z } from "zod";
import { paginationQuery, sortQuery } from "@/lib/api/pagination";
import { WEBHOOK_EVENT_TYPES } from "@/lib/webhooks/events";

// Contract of the webhooks feature (admins register URLs that receive events) — service, API, UI and OpenAPI.

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

export const DELIVERY_STATUSES = ["pending", "succeeded", "failed"] as const;

export const webhookEndpointSchema = z.object({
    id: z.string(),
    url: z.string(),
    description: z.string().nullable(),
    events: z.array(z.enum(WEBHOOK_EVENT_TYPES)),
    /** false = paused: no new deliveries */
    active: z.boolean(),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export type WebhookEndpoint = z.infer<typeof webhookEndpointSchema>;

export const createdWebhookEndpointSchema = webhookEndpointSchema.extend({
    /** Signing secret — returned only at creation. Verify deliveries with any Standard Webhooks library */
    secret: z.string(),
});

export const webhookDeliverySchema = z.object({
    id: z.string(),
    /** Header `webhook-id` — the same for every endpoint that received the event (use it to deduplicate) */
    eventId: z.string(),
    eventType: z.string(),
    payload: z.unknown(),
    status: z.enum(DELIVERY_STATUSES),
    attempts: z.number().int(),
    /** HTTP status of the last attempt (null = no answer: timeout, DNS, connection refused...) */
    responseStatus: z.number().int().nullable(),
    lastError: z.string().nullable(),
    deliveredAt: z.date().nullable(),
    createdAt: z.date(),
});

export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;

export const listWebhookEndpointsQuery = paginationQuery.extend({ sort: sortQuery(["url", "createdAt"], "createdAt:desc") });

export type ListWebhookEndpointsQuery = z.infer<typeof listWebhookEndpointsQuery>;

export const listWebhookDeliveriesQuery = paginationQuery.extend({ status: z.enum(DELIVERY_STATUSES).optional() });

export type ListWebhookDeliveriesQuery = z.infer<typeof listWebhookDeliveriesQuery>;

export const webhookEndpointInputSchema = (t: ValidationT) =>
    z.object({
        url: z
            .url({ protocol: /^https?$/, error: t("urlInvalid") })
            .trim()
            .max(2000, t("maxLength", { max: 2000 })),
        description: z
            .string()
            .trim()
            .max(200, t("maxLength", { max: 200 }))
            .nullish()
            .transform((value) => value || null),
        events: z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1, t("eventsRequired")),
    });

export type WebhookEndpointInput = z.infer<ReturnType<typeof webhookEndpointInputSchema>>;
/** Before parsing (what a form holds / a client sends) */
export type WebhookEndpointFormValues = z.input<ReturnType<typeof webhookEndpointInputSchema>>;

export const updateWebhookEndpointSchema = (t: ValidationT) => webhookEndpointInputSchema(t).extend({ active: z.boolean() }).partial();

export type UpdateWebhookEndpointInput = z.infer<ReturnType<typeof updateWebhookEndpointSchema>>;

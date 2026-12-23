import { expect, test } from "vitest";
import type { WebhookDelivery } from "@/features/webhooks/schemas";
import { toDeliveryRow } from "./delivery-row";

const delivery: WebhookDelivery = {
    id: "delivery-1",
    eventId: "event-1",
    eventType: "person.created",
    payload: { type: "person.created", data: { name: "Ana Quintela", phone: "+254712345678" } },
    status: "failed",
    attempts: 3,
    responseStatus: 500,
    lastError: "HTTP 500: try later",
    deliveredAt: null,
    createdAt: new Date("2026-01-02T03:04:05Z"),
};

test("a row of the delivery history leaves the event's payload out", () => {
    expect(toDeliveryRow(delivery)).toStrictEqual({
        id: "delivery-1",
        eventType: "person.created",
        status: "failed",
        attempts: 3,
        responseStatus: 500,
        lastError: "HTTP 500: try later",
        createdAt: new Date("2026-01-02T03:04:05Z"),
    });
});

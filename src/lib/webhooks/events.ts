// Catalog of the events other systems can subscribe to (safe to import in client components).
// Add one line per event and emit it from the service with `emitEvent` (./index.ts) after the change is committed.
// Payloads use the same public contract as the API (e.g. `User` from src/features/users/schemas.ts).

export const WEBHOOK_EVENTS = {
    "user.created": "A user signed up or was invited",
    "user.updated": "A user's role or status changed",
    "user.deleted": "A user deleted their account",
} as const;

export type WebhookEventType = keyof typeof WEBHOOK_EVENTS;

export const WEBHOOK_EVENT_TYPES = Object.keys(WEBHOOK_EVENTS) as [WebhookEventType, ...WebhookEventType[]];

/** Sent only by "Send test event", to check an endpoint — never part of subscriptions */
export const WEBHOOK_TEST_EVENT = "webhook.test";

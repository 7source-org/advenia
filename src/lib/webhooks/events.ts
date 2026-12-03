// Catalog of the events other systems can subscribe to (safe to import in client components).
// Add one line per event and emit it from the service with `emitEvent` (./index.ts) after the change is committed.
// Every event belongs to one Church and reaches only that Church's endpoints. Payloads use the same public contract
// as the API (e.g. `Church` from src/features/churches/schemas.ts and `Person` from src/features/persons/schemas.ts).

export const WEBHOOK_EVENTS = {
    "church.updated": "The Church's settings or slug changed (data: Church)",
    "church.deactivated": "The Church was deactivated: the last event it delivers until reactivated (data: Church)",
    "church.reactivated": "The Church was reactivated (data: Church)",
    "church.administrator_added": "A Person with a login became a Church administrator (data: Person)",
    "church.administrator_removed": "A Person stopped being a Church administrator (data: Person)",
    "person.created":
        "A Person was registered in the Church, an existing login accepted an Invitation (data also holds mergedFromPersonId, the replaced Person id, not found from then on), or an Instance administrator tied themselves to it by naming themselves its administrator (data: Person, as its administrators see it, without notes)",
    "person.updated":
        "A Person's identity or what the Church keeps about them changed, including a person with a login changing their own name, phone, birth date or e-mail, told to each of their Churches (data: Person, as its administrators see it, without notes)",
    "person.deactivated":
        "A Person was deactivated in the Church, losing the Church administrator role and every Ministry leadership (data: Person)",
    "person.reactivated": "A Person was reactivated in the Church, with no role nor leadership (data: Person)",
    "person.removed":
        "The Person was removed from the Church, with everything the Church kept about them: erase what you hold about them (data: { personId, churchId } only; the Person is not found in the Church from then on)",
    "position.created": "An explicit Position was created in a Ministry (data: Position)",
    "position.updated": "A Position's name or default coverage changed (data: Position)",
    "position.archived": "A Position was archived in a Ministry (data: Position)",
    "service-series.created": "A weekly Service series was created in the Church (data: ServiceSeries)",
    "service-series.updated": "A weekly Service series' effective-dated pattern changed (data: ServiceSeries)",
    "service-series.paused": "A weekly Service series was paused from a chosen date (data: ServiceSeries)",
    "service-series.resumed": "A paused weekly Service series was scheduled to resume from a chosen date (data: ServiceSeries)",
    "service.created": "A dated Service was created in the Church (data: Service)",
    "service.updated": "A dated Service's name, date or hours changed (data: Service)",
    "service.cancelled": "A dated Service was cancelled (data: Service)",
    "service.reopened": "A cancelled Service was reopened (data: Service)",
    "service.deleted": "A dated Service was deleted (data: Service, as it was)",
    "service.time_resolved": "A pending Service endpoint was resolved (data: Service)",
    "schedule.published":
        "A Schedule was published or republished (data: { scheduleId, serviceId, ministryId, publishedAt, confirmationDeadline, republished })",
    "schedule.rescheduled":
        "A published Schedule needs fresh responses after announced Service hours changed (data: { scheduleId, serviceId, ministryId, from, to, publishedAt, confirmationDeadline })",
    "schedule.removed": "A published Schedule was removed (data: { scheduleId, serviceId, ministryId })",
    "assignment.added":
        "An Assignment was added to a published Schedule (data: { scheduleId, serviceId, ministryId, assignmentId, positionId })",
    "assignment.moved":
        "An Assignment moved to another Position on a published Schedule (data: { scheduleId, serviceId, ministryId, assignmentId, fromPositionId, positionId })",
    "assignment.removed":
        "An Assignment was removed from a published Schedule (data: { scheduleId, serviceId, ministryId, assignmentId, positionId })",
    "ministry.created": "A Ministry was created in the Church (data: Ministry)",
    "ministry.updated": "A Ministry's name, description, icon or colour changed (data: Ministry)",
    "ministry.deleted": "A Ministry was deleted: it is gone for everyone (data: Ministry, as it was)",
    "ministry.leader_added": "A Person was named leader of a Ministry (data: { ministryId, leader: MinistryLeader })",
    "ministry.leader_removed":
        "A Person stopped leading a Ministry: removed, stepped down or its Link deactivated (data: { ministryId, leader: MinistryLeader })",
    "ministry.person_added": "A Person was added to who serves in a Ministry (data: { ministryId, person: { personId, name, photo } })",
    "ministry.person_removed":
        "A Person stopped serving in a Ministry: removed or left it (data: { ministryId, person: { personId, name, photo } })",
} as const;

export type WebhookEventType = keyof typeof WEBHOOK_EVENTS;

export const WEBHOOK_EVENT_TYPES = Object.keys(WEBHOOK_EVENTS) as [WebhookEventType, ...WebhookEventType[]];

/** Sent only by "Send test event", to check an endpoint — never part of subscriptions */
export const WEBHOOK_TEST_EVENT = "webhook.test";

# Notifications are written in the same transaction as the change

The service that changes something a Person must hear about (publishing or editing a Schedule, cancelling a Service,
a decline, a consent request) records who is affected and why as a pending Notification in the same database
transaction as the change; a background job later groups, renders and delivers it. Notifications are never derived
from the audit log.

## Considered Options

- Derive Notifications from the audit log, which already records who a Schedule change affects: the audit log keeps
  no personal values and is a record of what happened, not a delivery contract, and making it one would tie its shape
  to message content and grouping rules.
- Send from the service right after commit: a crash between commit and send loses the message, and grouping a
  Person's changes over a short wait has nowhere to live.

## Consequences

- A change and its Notification commit or roll back together; delivery retries never re-run business rules.
- Grouping per Person and action, the 10-minute wait for edits to a published Schedule, and holding Assignment
  Notifications until Consent all work on the pending records before anything is sent.

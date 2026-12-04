# Deleting domain data is logical; only privacy removals erase

Every deletion of domain data or Church configuration (a Church, a Ministry, a webhook endpoint, and later Services,
Schedules, Assignments) marks the row as deleted instead of erasing it: it disappears for everyone, frees its name or
slug, and stays in the database for history and audit. There is no restore in the UI; the reversible path is
deactivating, where an entity has it. The one exception is removal on privacy grounds: removing a Person or a Link
(by the person, by a Church administrator or by the retention period) and deleting a login erase and anonymise, as
[ADR 0003](0003-privacy-mechanisms-not-law.md) and the people model require, because keeping that data would defeat
the right to erasure. Records the auth library and the platform manage themselves (sessions, verifications, rate
limits, idempotency keys, revoked API keys, unclaimed uploads, the audit log and webhook delivery history past their
retention periods, an invited login discarded before it was used) keep their own behaviour, and so does a Person's
Invitation to a login: an offer, not domain data, erased once accepted or cancelled, its history in the audit log.

## Considered Options

- Physical deletion: simpler queries and less data kept, but a mistaken delete loses a
  Church's history, and the audit log points at rows that no longer exist.
- A restorable trash: more UI and rules for little gain over deactivating.

## Consequences

- Every read of a soft-deletable entity filters out deleted rows, and uniqueness (Ministry name, Church slug) holds
  only among rows not deleted.
- The original week of an occurrence is an identity within its Service series. Deleting an occurrence keeps
  that identity occupied so month generation cannot recreate it.
- An Unavailability is a second privacy exception. It is erased, never marked deleted, when someone deletes it and
  when its end date passes, because its reason may be sensitive and a past one serves no scheduling purpose.

# A Church export exists only to move a Church to another Instance, never as a backup

A Church export holds every person a Church knows, notes and minors' data included. Inside Advenia that data sits
behind the privacy mechanisms of [ADR 0003](0003-privacy-mechanisms-not-law.md) (consent, retention, removal, audit,
who may read notes); a file that leaves Advenia leaves all of them. So the export exists only to move a Church to
another Instance: Advenia's own format, encrypted with a password Advenia never stores, opened only by a Church import,
and requested only by a Church administrator who has read what is and is not exported. Backing up an Instance, or moving
a whole Instance to another server, is the operator's job with the database and storage tools, outside the app.

## Considered Options

- A backup a Church administrator can download and open (a ZIP of JSON and CSV, or a ZIP encrypted with AES-256 that
  common tools open): useful without Advenia, but every copy is personal data no retention, removal or consent reaches.
- Online migration between two running Instances: no file at all, but it needs trust between Instances (pairing,
  server-to-server authentication, resuming); left for a later effort that may reuse the export format.

## Consequences

- No feature reads a Church export except the Church import, and its format may change between versions as long as the
  import handles older ones.
- Advenia offers no in-app backup or restore of a Church or an Instance; the operator's documentation covers database
  and storage backups and moving an Instance to a new server.

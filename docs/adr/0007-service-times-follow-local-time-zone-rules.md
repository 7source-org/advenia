# Service times follow local time zone rules

Churches plan and announce Services in local time. A Service keeps its local date, start and end in an IANA zone,
with resolved instants for reminders and conflict checks. If a zone's rules change, the announced hours govern future
Services, including those with published Schedules, wherever those hours still identify a unique instant.

## Consequences

- A series recurs at local hours. Resolving the start and end separately accounts for offset changes during a Service.
- When a local time is skipped or repeated, a Church administrator resolves that Service's time explicitly.
- The Instance operator deploys a runtime image with updated time zone data. On startup with a new version of that
  data, Advenia reviews future Services, updates affected instants and flags hours that require confirmation.

## Considered options

- Freeze the UTC instants at publication. This keeps reminders on the original timeline, but a government rule
  change can make the announced local hours disagree with the time used for reminders and conflict checks.

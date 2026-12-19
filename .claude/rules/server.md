---
paths:
    - "src/lib/**"
    - "src/features/**"
    - "src/app/api/**"
    - "src/proxy.ts"
    - "prisma/seed.ts"
---

# Server conventions

- Environment variables: only through `env` from `@/lib/env` (lint forbids `process.env`). New variable → schema in
  `src/lib/env.ts` + `.env.example` (+ `docker-compose.yml` if infra needs it). Variables read only by tooling,
  never by the app (`TEST_DATABASE_URL`, read by `vitest.config.mts`), go only into `.env.example`.
- Logs: `const log = await getLogger()` (JSON + `requestId`). Never `console.*` (lint). Don't log expected client
  errors (4xx) as errors; never log secrets (the logger redacts `password`, `token`, auth headers) nor personal data
  (names, e-mails, phones, birth dates, notes: ids instead), as removing a person doesn't reach the logs.
- Audit: `audit({ action: "entity.action", userId, entity, entityId, metadata, churchId })` inside services, for
  create/update/delete, sign-in and permission changes. `churchId` for every act inside a Church (its audit log shows
  it, and it is kept when the Church is deleted, ADR 0004); omit it for instance-level acts. Metadata is read by Church administrators:
  never secrets or session ids, and never personal values (names, e-mails, phones, birth dates, notes): field names,
  ids, enums, counts and dates only, since entries outlive a removed person (`audit-anonymity.db.test.ts`).
- Files: the bucket is **private** — never signed URLs or public access. `uploadFile` (small, in memory) /
  `uploadStream` (request bodies, and files the app writes as a stream, such as a Church export) / `getFile` / `deleteFile` from `@/lib/storage`. Store the object `key` in the
  database; serve files through an API route that checks access, with `fileResponse` (`@/lib/api/download`: always an
  attachment). Only images a page shows (a picture, a Person's photo), their type detected from the content when stored
  and their URL carrying a version, go out inline, with `imageResponse`. Detect file types from content, never from the
  name or the declared type; never accept SVG from users.
- Rate limit: `apiHandler` already limits per key/user/IP; use `consumeRateLimit` for other expensive operations.
- Security headers live in `next.config.ts`; the CSP is built at runtime in `src/lib/security/csp.ts` (set by
  `src/proxy.ts`): allow third-party origins there explicitly when needed.
- Jobs: declare in `src/lib/jobs/definitions.ts` (payload type, retry policy, lazy handler, optional cron, optional
  `onStart` payload queued each time a worker starts, such as a check after an upgrade) and queue with
  `enqueue(name, data)`. Handlers must be idempotent. Periodic cleanups go into
  `src/lib/jobs/maintenance.ts`.
- E-mail: `queueEmail({ template, to, locale, props })` — templates in `src/lib/email/templates.tsx` +
  `src/emails/`, texts in the `Emails` namespace, in the recipient's language (`recipientLocale(user)`).
- Outgoing HTTP to user-provided URLs uses the SSRF-protected transport in `src/lib/webhooks/http.ts`. Use
  `postWebhook` for webhooks, `requestOutbound` for provider APIs that need other methods or response limits, and
  `fetchBounded` for public pages (official guides, Church web sources): at most 3 redirects, each hop checked again.
- Tracing: OpenTelemetry turns on with `OTEL_EXPORTER_OTLP_ENDPOINT`; logs already carry the trace id.
- File fields in features: `<FileUpload>` sends the file to `POST /api/v1/uploads` (streamed, up to
  `STORAGE_MAX_FILE_SIZE_MB`, or with `purpose=churchImport`, which only the Instance administrator may send, from a
  session, up to `CHURCH_IMPORT_MAX_FILE_SIZE_MB`); the feature's service attaches it with
  `claimUpload(actor, uploadId, tx)` and saves the returned key. Never send files through Server Actions (body limit, whole file in memory). Routes that stream
  request bodies must be excluded from the `src/proxy.ts` matcher (it cuts bodies at 10 MB). A request may take an hour
  to arrive (`src/lib/request-timeout.ts`), not Node's 5 minutes.
- New long-lived resources (connections, clients, workers): close them on shutdown with `onShutdown(name, fn)`
  (`src/lib/shutdown.ts`), registered in `src/instrumentation.ts`.

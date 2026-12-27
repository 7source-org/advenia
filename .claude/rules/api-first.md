---
paths:
    - "src/features/**"
    - "src/app/api/**"
    - "src/app/**/actions.ts"
    - "src/lib/api/**"
    - "src/lib/openapi/**"
---

# API-first

Every feature has **one service and two adapters**:

```text
src/features/<feature>/service.ts   ← business rules: authorization, rules, db, audit
        ▲                    ▲
Server Action (UI)     API route /api/v1/<feature> (other systems)
```

- **Contract** (`src/features/<feature>/schemas.ts`): zod schemas of inputs/outputs. Query schemas (no user-facing
  messages) are plain; form/body schemas are factories receiving the `Validation` translator.
- **Service** (`service.ts`): receives an `Actor` (`{ userId, role, via: "session" | "apiKey" | "whatsapp", scopes }`) and validated input, returns
  plain data. All authorization and business rules live here. No `next/*` or React imports (lint enforces it) — it
  must be callable from actions, routes, jobs and scripts. A public service (read before anyone signs in, such as
  `instance`) takes no `Actor`: it returns only what any caller may see, and its route still calls `publicCaller`. One exception:
  `welcome-phrases` takes `Actor | null`, only to read the caller's language and time zone. Errors: `ApiError` with an English message and a specific
  `code` (`ApiError.notFound("Document not found", "DOCUMENT_NOT_FOUND")`) + translation in `Errors.codes` of every
  locale (architecture test enforces it). Audit relevant mutations with `audit()`.
- **API route** (`src/app/api/v1/<feature>/route.ts`): `export const GET = apiHandler({ route }, ...)` (session or
  `x-api-key`, rate limit, standard errors, metrics) → parse input (English messages:
  `getTranslations({ locale: "en", namespace: "Validation" })`) → service → `NextResponse.json`. Lists take
  `paginationQuery` (+ `sort: sortQuery([...allowed fields], "name:asc")`, applied with `toPrismaOrderBy`) and return
  `Paginated<T>` (`{ data, pagination: { page, pageSize, total } }`).
- **OpenAPI**: `openapi.ts` next to the route, `security: authenticated`, output schemas named with
  `.meta({ id: "Name" })` (not `.openapi()` — zod 4 methods live on instances), imported in `src/lib/openapi/paths.ts`.
  `ApiRegistry.registerPath` automatically adds a deterministic `operationId`, `429` with `Retry-After`, and (for
  authenticated mutating routes unless `idempotency: false`) the optional `Idempotency-Key` header and `422`.
  Every handler and these contract invariants are enforced by `tests/architecture/architecture.test.ts`.
- Only verified private assistant webhooks can construct the internal `whatsapp` Actor. Recheck the sender phone, connection
  and eligible Link on each turn. This channel cannot satisfy session-only checks.
- **Server Action** (`src/app/(app)/<feature>/actions.ts`): `"use server"`; `runAction` → `requireActor()` →
  `schema(await getTranslations("Validation")).parse()` → service → `revalidatePath()`.
  Without a session, `requireActor()` redirects a page to sign in, while `runAction` answers `UNAUTHORIZED`: the person
  keeps what they typed. For the same reason `src/proxy.ts` does not redirect a Server Action.
- **Pages** call the service directly with `await requireActor()` — never the database (lint enforces it).
- Versioning: from version 1.0.0 (`package.json`) on, breaking changes to a contract go to `/api/v2/...`; `/api/v1`
  keeps working. Before 1.0.0 the app is still being built and contracts may change; the spec of the change says what
  it replaces.
- Better Auth's admin endpoints are closed over HTTP (`src/lib/auth/index.ts`, every path of the plugin): accounts are
  administered through the users service. A change that can take an Instance administrator away calls
  `lockAdministrators(tx)` first, then `assertOtherAdministrator` (`src/lib/auth/administrators.ts`).
- API key management is UI-only (a leaked key must not mint keys). Keys never fall back to the session cookie.
- **Authorization**: the service's first line is `authorize(actor, "<feature>:<action>")` (`src/lib/auth/authorize.ts`)
  unless the data is the actor's own. Cross-feature reads that feed another service's authorized entry point (such as
  privacy exports' `…ForPrivacy` and `…AcrossChurches`) belong as helpers in the owning feature's service — delegating
  queries to the owner instead of duplicating them in `privacy/service.ts` — and skip `authorize()` because their caller
  authorizes. When importing that service would close an import cycle (it imports the caller's feature in turn), the
  helpers live in a light module of the owning feature that imports none of it, such as `assistant/lifecycle.ts`. New permissions: one line in
  `src/lib/auth/permissions.ts` (roles, never role names in code). API key scopes (read = GET, write = the rest) are
  checked by `apiHandler`; only the people searches pass `scope: "read"`. Routes a signed-in person alone may call pass `apiHandler({ route, sessionOnly: true })`, so
  any API key gets `403 SESSION_REQUIRED` whatever its scopes or body; the service still refuses it too.
- **Updates**: `GET /{id}` returns `ETag: etagOf(updatedAt)`; `PATCH` passes `expectedVersion(request)` to the
  service (enforced on `PATCH` routes by `tests/architecture/architecture.test.ts`), which updates with `where: { id, updatedAt: expected }` and throws `ApiError.preconditionFailed()` when
  nothing matched (see `updateUser`). `Idempotency-Key` (its answer is stored whole: a route that streams a file or
  receives one sets `idempotency: false`) and CORS are handled by `apiHandler`/`proxy.ts` — nothing to do.
- **Events**: after a change is committed, `emitEvent({ churchId, type: "<entity>.<action>", data: <public contract> })`
  (`src/lib/webhooks`); add the type to `src/lib/webhooks/events.ts` and its description to `Webhooks.eventTypes`.
- **Async work** (e-mail, calls to other systems, heavy processing): queue a job (`enqueue`, `src/lib/jobs`) instead
  of doing it in the request.
- **Rate limits**: `runAction` limits every action per user (60/min; `runAction(fn, { rateLimit })` for a stricter
  one) and `apiHandler` every request. Operations expensive however they are called (sending e-mails, calling other
  systems, heavy exports) also call `consumeRateLimit` in the service, so UI and API share the budget. A limit that is a
  product rule people see (such as the assistant's messages per minute per Link, set by administrators) calls
  `consumeQuota` instead: it applies even with `RATE_LIMIT_ENABLED=false`, which only turns off infrastructure limits.

## Endpoint design

- Resource-oriented, plural nouns, kebab-case: `/api/v1/purchase-orders/{id}`. Non-CRUD operations are actions on the
  resource: `POST /api/v1/purchase-orders/{id}/approve`.
- `apiHandler({ route })` takes the route **pattern** (`/api/v1/orders/[id]`), never the concrete URL.
- Status codes: `GET` 200, `POST` create 201 (returns the resource), `PATCH` partial update 200 (only sent fields
  change; `null` clears), `DELETE` 204; validation 400, auth 401, forbidden 403, not found 404, conflict 409, stale
  `If-Match` 412, rate limit 429. Errors always in the standard shape (`toErrorResponse`) with a specific `code`.
- Lists: `paginationQuery` (+ filters) → `Paginated<T>`, never unbounded. Exception: a Report, bounded by its period, a
  Report's Ministry filter choices (the Ministries of one Church) and a person's Assignment history answer in full,
  unpaginated; so do the seven-day upcoming Reminder snapshot, the Unified and Monthly Schedules (bounded by one Service
  or one Ministry's month), and the small bounded lists `GET /api/v1/me/sessions`, `GET /api/v1/churches/{id}/ministry-catalog`
  and `GET /api/v1/churches/{id}/assistant/provider-groups`. Dates in ISO 8601 UTC, camelCase field names,
  never secrets or internal fields (`select` explicitly in the service).
- **People are never searched in an address**: `POST <list>/search` takes the `GET` list's query fields in the body
  (`optionalJson`), with `apiHandler({ route, scope: "read", idempotency: false })`; the `GET` route reads its query with
  `peopleListParams`, which refuses `search` (400 `SEARCH_IN_ADDRESS`), and `registerPeopleList` (`src/lib/openapi`)
  documents both. The architecture test lists these routes. Searches for anything else stay in `GET`.
- **No breaking changes in `/api/v1` from 1.0.0 on** (removing or renaming fields, changing types or semantics): add a
  field or an endpoint, or create `/api/v2/...` for that resource. Before 1.0.0, see Versioning above.
- Tests (`tests/e2e/specs/`): success, 400, 403/404 for another user's data, 412 on a stale `If-Match` for updates, and
  an API key when relevant. `api-denials.spec.ts` already covers 401 for every authenticated operation and
  `403 SESSION_REQUIRED` for every `sessionOnly` one, and the e2e run fails on any status missing from `openapi.ts`.
- **Inbound webhooks**: `/api/v1/webhooks/<provider>` with `apiHandler({ route, auth: false })`; verify the provider's
  signature (secret in `env`), make processing idempotent (store the event id), respond fast and do the heavy work in
  the service or a job.
- **Reference implementation**: `src/features/users/` + `src/app/api/v1/users/` (routes, `openapi.ts`, ETag) +
  `src/app/(app)/users/` (page, actions, table, form).

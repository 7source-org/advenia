# Coding standards

Judgement calls the reviewer checks in every diff. Mechanical rules are not repeated here: ESLint,
`tests/architecture/architecture.test.ts` and `npm run check` already enforce them (no database or `next/*` in services,
every UI service call and v1 handler covered by `/api/v1` and OpenAPI, every `PATCH` route checked for `If-Match`
(`expectedVersion`), every permission used and checked via
`authorize()`/`can()`, every error code translated, Prisma FK indexes, ADR 0004 `notDeleted` / `"deletedAt" IS NULL`
filters in Prisma queries, raw SQL and migrations, no direct or helper queries in loops, no `<Button render={<Link />}>`
or controlled native `<select>`, no hardcoded text or fixed colors, no `process.env` or `console`, Server Actions named
`…Action`, no defaulted parameter before a required one, accessibility scans only through `expectAccessible`). The conventions behind each item are in `.claude/rules/`.

## A feature is complete when

- It has a contract (`schemas.ts`), a service, the `/api/v1` routes with `openapi.ts`, the Server Actions, the page and
  its client components, translations in every locale, a menu entry when it is a new area, and the screen in
  `tests/e2e/specs/accessibility.spec.ts`.
- Every UI capability is also available through `/api/v1`, documented with a summary, every response code and its
  security.
- Its tests cover the service's rules through the service's interface, and the UI **and** the API end to end, including
  failure paths and the denial of another user's (or another church's) data.
- Controlled-clock and feature-flag tests genuinely exercise the branch their title names (never vacuous assertions
  outside catch-up windows or fixtures with the relevant flag turned off).
- E2E tests never assert exact global counts (e.g. unread notification counts) when background jobs
  (`notifications.dispatch`) can concurrently create rows: wait for the specific `kind`/entity and use `{ exact: true }`
  when names can overlap.

## API-first

- Business rules, authorization and UI capability flags (`can*`) live in the service, never in pages, actions or routes.
- No breaking change to an existing `/api/v1` contract from version 1.0.0 on (before it, the spec says what changes).
- Records two people can edit return `ETag` (from `updatedAt`) and pass the row version from the UI (`If-Match` on
  `PATCH` is enforced by the architecture test).
- Changes other systems care about emit a webhook event after the commit; slow side effects run in a job.

## Security

- Data owned by others is protected by `authorize()` with a permission from `permissions.ts` (never a role name), and
  pages call `notFound()` without it; a test proves the denial.
- Credential and destructive account actions refuse API keys when they should (`actor.via === "session"`).
- Requests to user-provided URLs use the SSRF-protected transport in `src/lib/webhooks/http.ts`. Uploads are checked
  by content, and user-supplied SVG uploads are rejected.
- No secrets in code, logs or responses; new config in `env.ts` and `.env.example`.
- Every input is validated with zod on the server, external data included.

## Data

- Queries `select` only the fields they return; lists are paginated; no queries inside loops (N+1; `advenia/no-query-in-loop` lints Prisma calls, and the reviewer judges the reason on each disable).
- Migrations are safe for a running app (expand → migrate → contract) and their generated SQL was read.
- Triggers and cross-feature hooks guard every incompatible lifecycle state (`deletedAt`, `cancelledAt`, pending
  review) and carry service tests for those negative transitions.
- Mutations are audited.

## Interface

- Translations are present **and good** in every locale (not English copies), in the design system's voice.
- Screens follow the Advenia design system's visual language (tokens, typography, logos, voice), described
  in [Visual identity](docs/product/README.md#visual-identity).
- Dates go through the formatter; labels are accessible (`FieldLabel`, `aria-label` on icon buttons); links are styled
  as links (`buttonVariants`).
- Destructive actions are confirmed; errors show as toasts; loading and pending states exist.

## Docs

- A change to the architecture updates `AGENTS.md`, `.claude/rules/`, lint and `tests/architecture/architecture.test.ts`
  with it.
- Domain terms in UI, API, docs and changelogs match `GLOSSARY.md` (hard violation); internal test-variable names
  are judgement calls.

## Commit policy

Check change boundaries, attribution and the [commit conventions](CONTRIBUTING.md#commit-conventions).
Verify that a contributor can follow every instruction from a standalone clone.

Review the [linear history policy](CONTRIBUTING.md#linear-history). Require one coherent change per commit
and check that the branch contains no merge commits.

---
paths:
    - "tests/**"
    - "src/**/*.test.{ts,tsx}"
---

# Testing

- Unit (Vitest) next to the code: `file.test.ts(x)`, explicit imports from `vitest`. Components with translations:
  `renderWithIntl` from `@test/helpers/render`. Mock `next/navigation` and `@/lib/auth/client` as in
  `sign-in-form.test.tsx`. Keep `@faker-js/faker` for seeds (`prisma/seed.ts`) and bulk volume tests with a fixed seed;
  use `fast-check` property tests (`*.property.test.ts` or a `properties` block) for pure algorithmic, temporal,
  parsing and sanitization modules instead of random data in example-based tests.
- Service tests (Vitest, `npm run test:db`; some files: `npx vitest run --project db <paths>`): `service.db.test.ts`
  next to the service (or a themed `<topic>.db.test.ts` beside it), calling its exported functions against a real
  Postgres test database (`TEST_DATABASE_URL`, default: `DATABASE_URL`'s database + `_test`, plus worker clones
  `<name>_w2..wN` provisioned by `tests/db/global-setup.ts` so files run in parallel; override worker count with
  `DB_TEST_WORKERS`). A `performance.db.test.ts` measures time or memory: it runs alone, after the others (project
  `db-performance`), measures with `measured` (`tests/helpers/measured.ts`) and may build its volume in bulk
  (`tests/db/large-church.ts`). Every test starts from empty tables; build only the rows the rule needs with the
  factories of `tests/db/factories.ts` (logins, actors) and add new ones there. Their Churches default to `pt-BR`,
  so e-mails, notices and Meta template variants come out in Portuguese unless the test sets the language. Assert on returned values, `ApiError`
  `status`/`code` and state read back through the service; `queuedEmails()` (`tests/db/emails.ts`) shows every e-mail
  a service queued, plain ones and Notification deliveries alike, and `queuedJobs(name)` the jobs. Never mock the
  database or Prisma.
- Architecture rules: `tests/architecture/architecture.test.ts` — if it fails, fix the code (or change the rule with
  it).
- Test-first (`tdd` skill): the seam for business rules is the feature's service function, tested through its exported
  interface with expected values taken from the spec. E2E tests (UI and API) come after the behaviour works, as
  acceptance tests, never as the first red test, with one exception: the first failing test of a bug in
  the interface is a component test when that shows it, and a Playwright test when only a real browser does (layout,
  navigation, focus between dialogs).
- E2E (Playwright) in `tests/e2e/specs/`, English browser, UTC:
    - tests start signed in as the seeded **admin** (`ADMIN` in `tests/e2e/setup/accounts.ts`; run
      `npm run db:seed` first); `E2E_USER` is a shared regular user; signed-out tests use
      `test.use({ storageState: { cookies: [], origins: [] } })`;
    - never change shared accounts (sign out, preferences, role...): create a user with `newUserContext`
      (`tests/e2e/setup/users.ts`) — it is a regular user, use it to test permissions (404 page, 403 API);
    - e-mails: `waitForEmail(to, { subject })` (`tests/e2e/setup/mailpit.ts`) returns the message and its first link;
    - webhooks: `startWebhookReceiver()` (`tests/e2e/setup/webhook-receiver.ts`) — delete the endpoints you create;
    - new screens go into the list of `accessibility.spec.ts` (axe, WCAG 2.2 AA); every scan goes through
      `expectAccessible(page, { label, colorSchemes })` (`tests/e2e/setup/axe.ts`), which waits for toasts, `aria-busy`
      and animations to settle and lists the failing elements;
    - every feature has UI **and** API tests; `playwright.request.newContext()` inherits the session — pass
      `storageState: { cookies: [], origins: [] }` to call the API as another system;
    - unique data (`Date.now()`), exact matchers when names overlap (`{ exact: true }`), and never assert exact global
      counts (such as unread notification totals) when background jobs (`notifications.dispatch`) can deliver rows
      concurrently — poll for the target `kind`/entity instead.
    - **Locators**, in this order: (1) role, label or text (`getByRole`, `getByLabel`, `getByText`), which also check what
      assistive technology gets; (2) the same, scoped to a region, row, list item or card (`filter`, `has`); (3) when
      neither reaches it, look for the semantics the screen is missing (a named `section`, a label) and add them;
      (4) `data-testid` (`getByTestId`) only for what has no useful semantics, such as a purely visual container. An
      existing `data-slot` or state attribute, `html` and `canvas` are fine through `locator()`. Never CSS classes,
      `:nth-*` or XPath (lint);
    - two-factor codes: `totp(secret)` (`tests/e2e/setup/totp.ts`) plays the authenticator app.
- Before finishing: `npm run check:fix` (formats, fixes Markdown, then runs lint, typecheck and unit/architecture tests;
  CI runs `npm run check` with coverage); when services changed, also `npm run test:db`; for features, also the e2e
  specs (the last two need `docker compose up -d`).
- Sizes: `npm run check:sizes`, after a production build (`test:e2e:prod` leaves one in `.next`), compares each route's
  first JavaScript with `scripts/route-sizes.json`; CI runs it on the image's build. Growth above 5 KB gzip is first a
  reason to make the route lighter; when it is worth it, or for a new or removed route, record it in the same commit:
  `npm run check:sizes -- --record "<reason>"`. The messages have a limit of their own, `messages.limit`, for the page
  that receives the most (`src/i18n/areas.ts`), raised by hand with its reason. Run it when client code, a route or messages changed.
- Run e2e specs with `npm run test:e2e:prod -- [--no-build] [<specs>]`, as the CI does with its production image: it
  builds, starts `next start` on port 3000 with the test settings of `tests/e2e/server.env` (rate limits off, local
  webhooks, CORS, API docs), logs to `.next/e2e-server.log`, runs the specs and stops the server. Pass `--no-build` to
  reuse `.next` when only `tests/e2e/` changed or when repeating specs. `npm run test:e2e` runs the same specs against
  the dev server (logging to `.next/e2e-dev-server.log`; stop your own `npm run dev` first, or it is reused without
  the test settings), whose first-access compiles can time specs out: use it to chase a dev-only
  problem. `E2E_BASE_URL=<url>` tests a running server instead. A failure that shows only on one server is a real bug.
- Services: with a remote Docker daemon (`DOCKER_HOST=tcp://<host>:2375`) the compose ports open on that host, and
  `npm run setup` writes those URLs into `.env`. When a `localhost:<port>` does not answer, reach the service at
  `<host>:<port>` (Mailpit for e2e: `E2E_MAILPIT_URL=http://<host>:8025`).
- A Playwright failure: read its `error-context.md` in `tests/e2e/test-results/<test>/` first (the error and the
  page's accessibility snapshot, as text); open the `test-failed-*.png` screenshot only when layout matters, since one
  image costs more context than the whole snapshot.
- Every `/api/v1` status the suite meets must be in the route's OpenAPI responses: the test server logs any other
  (`API_CHECK_DOCUMENTED_STATUS`) and the run fails in its teardown, listing them. `api-denials.spec.ts` sends every
  authenticated operation a signed-out request (401) and every session-only one an API key (403 `SESSION_REQUIRED`),
  generated from the OpenAPI document and the route files.
- A Playwright failure outside the change under test: repeat the test (`--repeat-each`). If it fails again, it is a
  real bug; if it passes, it is flaky, so find the cause and fix it, or open an issue.
- The Playwright MCP server (`.mcp.json`) drives a browser step by step; it never runs the suite. Run specs only through
  the `package.json` scripts above (they bring `server.env`, the seeded sessions and the CI's settings). Use the MCP to
  investigate a failure (replay the flow and look at the real page), to check a screen visually before its e2e exists,
  and to explore the UI for selectors before writing a spec.

- Exercise valid and invalid commit messages through the Husky commit-msg hook after changing commit rules.

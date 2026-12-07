---
paths:
    - "tests/**"
    - "src/**/*.test.{ts,tsx}"
---

# Testing

- Unit (Vitest) next to the code: `file.test.ts(x)`, explicit imports from `vitest`. Components with translations:
  `renderWithIntl` from `@test/helpers/render`. Mock `next/navigation` and `@/lib/auth/client` as in
  `sign-in-form.test.tsx`.
- Service tests (Vitest, `npm run test:db`; some files: `npx vitest run --project db <paths>`): `service.db.test.ts`
  next to the service (or a themed `<topic>.db.test.ts` beside it), calling its exported functions against a real
  Postgres test database (`TEST_DATABASE_URL`, default: `DATABASE_URL`'s database + `_test`, plus worker clones
  `<name>_w2..wN` provisioned by `tests/db/global-setup.ts` so files run in parallel; override worker count with
  `DB_TEST_WORKERS`). Every test starts from empty tables; build only the rows the rule needs with the
  factories of `tests/db/factories.ts` (logins, actors) and add new ones there. Assert on returned values, `ApiError`
  `status`/`code` and state read back through the service; `queuedEmails()` (`tests/db/emails.ts`) shows every e-mail
  a service queued, plain ones and Notification deliveries alike, and `queuedJobs(name)` the jobs. Never mock the
  database or Prisma.
- Architecture rules: `tests/architecture/architecture.test.ts` — if it fails, fix the code (or change the rule with
  it).
- Test-first (`tdd` skill): the seam for business rules is the feature's service function, tested through its exported
  interface with expected values taken from the spec. E2E tests (UI and API) come after the behaviour works, as
  acceptance tests, never as the first red test.
- E2E (Playwright) in `tests/e2e/specs/`, English browser, UTC:
    - tests start signed in as the seeded **admin** (`ADMIN` in `tests/e2e/setup/accounts.ts`; run
      `npm run db:seed` first); `E2E_USER` is a shared regular user; signed-out tests use
      `test.use({ storageState: { cookies: [], origins: [] } })`;
    - never change shared accounts (sign out, preferences, role...): create a user with `newUserContext`
      (`tests/e2e/setup/users.ts`) — it is a regular user, use it to test permissions (404 page, 403 API);
    - e-mails: `waitForEmail(to, { subject })` (`tests/e2e/setup/mailpit.ts`) returns the message and its first link;
    - webhooks: `startWebhookReceiver()` (`tests/e2e/setup/webhook-receiver.ts`) — delete the endpoints you create;
    - new screens go into the list of `accessibility.spec.ts` (axe, WCAG 2.2 AA);
    - every feature has UI **and** API tests; `playwright.request.newContext()` inherits the session — pass
      `storageState: { cookies: [], origins: [] }` to call the API as another system;
    - unique data (`Date.now()`), exact matchers when names overlap (`{ exact: true }`), and never assert exact global
      counts (such as unread notification totals) when background jobs (`notifications.dispatch`) can deliver rows
      concurrently — poll for the target `kind`/entity instead.
    - two-factor codes: `totp(secret)` (`tests/e2e/setup/totp.ts`) plays the authenticator app.
- Before finishing: `npm run check:fix` (formats, fixes Markdown, then runs lint, typecheck and unit/architecture tests;
  CI runs `npm run check` with coverage); when services changed, also `npm run test:db`; for features, also
  `npm run test:e2e` (the last two need `docker compose up -d`). Playwright starts the dev server with the test settings
  of `tests/e2e/server.env` (rate limits off, local webhooks, CORS, API docs), logs its output to
  `.next/e2e-dev-server.log`, and uses the `list` reporter automatically in non-interactive shells: stop your own
  `npm run dev` first, or it is reused without them. `E2E_BASE_URL=<url>` tests a running server instead (the CI runs
  the production image with the same `server.env`). `npm run test:e2e:prod [-- --no-build] [-- <specs>]` builds, starts
  `next start` on port 3000 with `server.env` (logging to `.next/e2e-server.log`), runs the suite and stops the server:
  no page compiles on first access, so it is the faster way to run the whole suite (pass `--no-build` to reuse `.next`
  when only `tests/e2e/` changed or when repeating specs). A failure that shows only on one server is a real bug, never
  a reason to skip the run on the other.
- A Playwright failure outside the change under test: repeat the test (`--repeat-each`). If it fails again, it is a
  real bug.
- The Playwright MCP server (`.mcp.json`) drives a browser step by step; it never runs the suite. Run specs only through
  the `package.json` scripts above (they bring `server.env`, the seeded sessions and the CI's settings). Use the MCP to
  investigate a failure (replay the flow and look at the real page), to check a screen visually before its e2e exists,
  and to explore the UI for selectors before writing a spec.

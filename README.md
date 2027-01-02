# Advenia

Open source, self-hosted system by 7Source for the local administration of Seventh-day Adventist churches, starting
with ministry schedules. What it is and what it covers: [`docs/product/README.md`](docs/product/README.md).

Built on an **API-first monolithic** architecture in Node.js: UI, business rules and API in a single Next.js app — and
every feature is also available through a versioned, documented API so other systems can integrate. Ready to run in
containers (Kubernetes) and built to be developed with Claude Code. Its look comes from the Advenia design system.

## What's included

| Area            | How                                                                                                                                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App             | Next.js 16 (App Router, `output: standalone`), React 19, TypeScript                                                                                                                                                              |
| Database        | PostgreSQL + Prisma 7 (migrations, seed with sample data)                                                                                                                                                                        |
| Accounts        | Better Auth — sign-in/sign-up (or invite-only), social sign-in (Google, Microsoft, GitHub), two-factor authentication, active sessions, password reset, optional e-mail verification, invitations, deactivation, profile picture |
| Permissions     | Roles (user/admin) mapped to permissions, checked in services; API keys with read or write scope                                                                                                                                 |
| i18n            | next-intl — English (default), Portuguese (Brazil) and Spanish (Latin America); language and time zone per user, with browser detection and system defaults; e-mails in the recipient's language                                 |
| UI              | shadcn (Base UI) + Tailwind 4, themeable design tokens, light/dark mode, sidebar layout, forms (react-hook-form + zod), data table, toasts, confirm dialog — WCAG 2.2 AA checked by axe                                          |
| API             | Versioned `/api/v1` for every feature (shared service layer with the UI), API keys, OpenAPI from zod + Scalar, `Idempotency-Key`, ETag/`If-Match`, CORS                                                                          |
| Webhooks        | Outbound events signed with Standard Webhooks, retries with backoff, delivery history and redelivery, SSRF protection                                                                                                            |
| Jobs and e-mail | pg-boss queue in the same Postgres (retries, cron), SMTP or Resend HTTP with React Email templates, Mailpit locally                                                                                                              |
| Files           | S3-compatible private storage (SeaweedFS locally, MinIO or AWS S3): uploads and downloads streamed through the app, size limit, orphan cleanup                                                                                   |
| Observability   | JSON logs with `requestId` (pino), OpenTelemetry traces, audit log with a viewer and retention, Prometheus metrics, health checks                                                                                                |
| Privacy         | Users download their data and delete their account (LGPD/GDPR)                                                                                                                                                                   |
| Security        | Validated environment variables, runtime CSP and security headers, rate limiting of API, actions and sign-in (Postgres), API docs disabled in production                                                                         |
| Quality         | ESLint, Prettier, Vitest, Playwright (UI, API, e-mail, webhooks, accessibility), Husky + lint-staged, architecture tests, GitHub Actions CI                                                                                      |
| AI agents       | `AGENTS.md` (read by Claude Code via `CLAUDE.md`, Codex and others), path-scoped rules, spec-driven skills (`/grill-with-docs`, `/to-spec`, `/implement`...), formatting hooks, MCP servers                                      |

## Requirements

- Node.js 24 (`nvm use` reads `.nvmrc`)
- Docker with Docker Compose

## Getting started

```bash
npm install
npm run setup    # .env with a generated secret, docker compose (Postgres, S3, Mailpit), migrations, seed
npm run dev      # http://localhost:3000 — sign in with SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD
```

E-mails sent in development land in Mailpit (`http://localhost:8025`). If a port is already in use, change
`POSTGRES_PORT` / `STORAGE_S3_PORT` / `MAILPIT_*_PORT` and the matching `DATABASE_URL` / `STORAGE_S3_ENDPOINT` /
`SMTP_PORT` in `.env`. Without Docker: `npm run setup -- --no-docker` and point `.env` to your own services.

## Scripts

| Command                           | Does                                                              |
| --------------------------------- | ----------------------------------------------------------------- |
| `npm run setup`                   | First-time setup (idempotent)                                     |
| `npm run dev`                     | Development server                                                |
| `npm run check`                   | Lint (code + Markdown) + typecheck + Prettier + unit tests        |
| `npm test` / `npm run test:watch` | Unit tests (Vitest) with coverage / watch mode                    |
| `npm run test:e2e`                | E2E tests (Playwright, Chrome) — needs `docker compose` running   |
| `npm run db:migrate -- --name x`  | Creates/applies a migration after changing `prisma/schema.prisma` |
| `npm run db:deploy`               | Applies pending migrations (production)                           |
| `npm run db:seed` / `db:reset`    | Initial data / recreates the database from scratch                |
| `npm run db:studio`               | Database browser                                                  |
| `npm run build` / `npm start`     | Production build and server                                       |
| `npm run check:sizes`             | Each route's first JavaScript against its recorded size (below)   |

First E2E run: `npx playwright install --with-deps chrome`. The E2E tests sign in as the seeded admin, read e-mails
from Mailpit and start their own dev server (stop yours first).

`npm run check:sizes` reads the last `npm run build` and fails when a route's first JavaScript is more than 5 KB (gzip)
above its size in `scripts/route-sizes.json`, when a route is new or gone, or when the messages a page receives pass
their own limit. When the weight is worth it, `npm run check:sizes -- --record "<reason>"` updates the routes: commit
the file with the change. The limit of the messages (`messages.limit`) is changed by hand, with its reason.

## Making it yours

| What                                                     | Where                                                                                                |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Colors, radius (light and dark)                          | `src/app/theme.css` — values from the Advenia design system (`docs/product/README.md`)               |
| Typeface                                                 | `src/app/fonts.ts`                                                                                   |
| Logo                                                     | `src/components/logo.tsx`                                                                            |
| Authenticated layout (sidebar, header)                   | `src/components/layout/app-shell.tsx` — or start from a [shadcn block](https://ui.shadcn.com/blocks) |
| Menu                                                     | `src/config/navigation.ts`                                                                           |
| App name                                                 | `NEXT_PUBLIC_APP_NAME`                                                                               |
| Default language and time zone (users can change theirs) | `APP_DEFAULT_LOCALE`, `APP_DEFAULT_TIMEZONE`                                                         |

## Internationalization

Texts live in `messages/<locale>.json` — `en.json` is the source of truth.

Language and time zone are **per user**, with system defaults. Each user picks theirs in **Settings** (or the language
switcher, or `PATCH /api/v1/me/preferences`); while they haven't, the app follows:

- **language**: the switcher choice made before signing in → the browser's `Accept-Language` → `APP_DEFAULT_LOCALE`;
- **time zone**: the zone detected in the browser → `APP_DEFAULT_TIMEZONE`.

Changing a default reaches every user who never chose. URLs have no locale prefix; the API always returns UTC dates.

To add a language: copy `messages/en.json` to `messages/<locale>.json`, translate it, add the locale to
`src/i18n/config.ts`, and write the [Welcome phrases](src/features/welcome-phrases/README.md) in it, with a Bible
translation. `npm test` fails if any locale file misses a key or a placeholder.

## API

Every feature exposes the same operations the UI uses under `/api/v1` — the screen and the API call the same service
(`src/features/<feature>/service.ts`), so they never diverge.

- **Authentication**: a browser session, or an API key in the `x-api-key` header for other systems. Users create and
  revoke keys on the **API keys** page (the full key is shown only once).
- **Docs**: OpenAPI at `/api/docs`, API reference (Scalar) at `/api-docs` (set `API_DOCS_ENABLED=true` to expose them in staging).
- **Conventions**: JSON, lists paginated with `?page=&pageSize=` returning `{ data, pagination }`, errors as
  `{ error: { code, message, details?, requestId } }`, rate limited per key/user/IP, breaking changes go to `/api/v2`.
- **Finding people**: `POST <list>/search` takes the list's query fields in the body, such as
  `POST /api/v1/churches/{id}/persons/search`, so that names stay out of addresses and logs. The `GET` lists of people
  refuse `search`.
- **Keys** are read-only (GET and those searches) or read/write, and never have more permissions than their owner.
- **Safe retries**: send `Idempotency-Key: <uuid>` on POST/PATCH/DELETE — a retry gets the first response back (the
  searches ignore it: they change nothing).
- **No lost updates**: `GET` returns an `ETag`; send it back in `If-Match` and the update fails with 412 if someone
  changed the record meanwhile.
- **Browser apps** on other origins: list them in `API_CORS_ORIGINS`.
- **Webhooks**: a Church's administrators register URLs (the Church's Webhooks page or
  `/api/v1/churches/{id}/webhooks`) that receive that Church's events only, such as `church.updated` or
  `person.created`, signed with [Standard Webhooks](https://www.standardwebhooks.com) — verify them with any
  Standard Webhooks library and the endpoint secret. Failed deliveries are retried for about an hour.
  `person.removed` means "erase what you hold about this person": removing someone from a Church (by its
  administrators, by leaving, by retention or with their login) deletes the deliveries that named them and sends it.
  The Church, as the controller of its people's data, answers for the systems it connects: Advenia tells them to
  erase, but can't guarantee they do.

```bash
curl -H "x-api-key: sk_..." http://localhost:3000/api/v1/me
curl -X POST -H "x-api-key: sk_..." -H "Content-Type: application/json" \
  -d '{"search":"ana","page":1,"pageSize":20}' http://localhost:3000/api/v1/users/search
curl -X POST -H "x-api-key: sk_..." -H "Idempotency-Key: $(uuidgen)" -H "Content-Type: application/json" \
  -d '{"name":"Ana","email":"ana@example.com","role":"user"}' http://localhost:3000/api/v1/users
```

## Infrastructure endpoints

| Route                    | Use                                                                         |
| ------------------------ | --------------------------------------------------------------------------- |
| `/api/health`            | Liveness probe (process is up)                                              |
| `/api/health/ready`      | Readiness probe (database and storage responding)                           |
| `/api/metrics`           | Prometheus scrape (with `METRICS_TOKEN`, requires `Authorization: Bearer`)  |
| `/api-docs`, `/api/docs` | API reference (Scalar) and OpenAPI spec (disabled in production by default) |

## Deployment

Each release is on Docker Hub as [`7source/advenia`](https://hub.docker.com/r/7source/advenia), for `linux/amd64` and
`linux/arm64`. It needs PostgreSQL 18 and S3-compatible storage. Replace `<version>` with a release, such as `0.1.0`:

```bash
docker run --rm --env-file .env 7source/advenia:<version>-migrate                       # database migrations
docker run -d --name advenia --env-file .env -p 3000:3000 7source/advenia:<version>     # application
```

- Every variable is read when the container starts, `NEXT_PUBLIC_*` included: the same image serves any domain and name.
  [`.env.example`](.env.example) describes them all. `--env-file` takes values literally: write them without quotes.
- Run the `-migrate` image, of the same version, as a Job or initContainer before rolling out a new version.
- To build the images yourself: `docker build -t advenia .` and `docker build --target migrate -t advenia:migrate .`.
- On startup with new IANA time zone data, the application recalculates the instants of future Services in their
  stored zones. The calendar flags newly skipped or repeated hours for a Church administrator to confirm.
  On the first rollout, a repeated hour in a Service created before rule versions were tracked needs confirmation
  when the stored data cannot prove that an offset was chosen.
- `docker compose --profile app up -d --build` runs the production image locally, alongside the infrastructure.
- The image shuts down gracefully on SIGTERM (readiness 503, requests and running jobs finish); give pods a grace
  period above `SHUTDOWN_DRAIN_SECONDS + SHUTDOWN_JOBS_TIMEOUT_SECONDS` (default 25 s).
- Keep the bucket private (no public access policy): the app is the only one that reads and writes it. Put a body
  size limit above `STORAGE_MAX_FILE_SIZE_MB` in your ingress/load balancer (e.g. nginx `client_max_body_size`), and above
  `CHURCH_IMPORT_MAX_FILE_SIZE_MB` while you import a Church from another Instance. The app gives a request an hour to
  arrive: let the proxy wait as long for a large file on a slow connection (e.g. nginx `client_body_timeout` and
  `proxy_request_buffering off`, or your load balancer's request timeout).
- The job worker (e-mails, webhooks, cleanup) runs inside the app. To serve requests only on some replicas, set
  `JOBS_WORKER_ENABLED=false` there and run the same image with `true` as a worker deployment.
- Set up [e-mail](#e-mail) and set `OTEL_EXPORTER_OTLP_ENDPOINT` for traces. Keep `WEBHOOKS_ALLOW_LOCAL_URLS=false`.
- **Personal data**: the application logs carry no personal data (names, e-mails, phones, birth dates, notes): keep it
  that way in whatever you add to them, and in the proxies and log pipelines around the app. Removing someone in
  Advenia erases them from the database and the bucket, not from your backups: make backups expire under a policy
  of your own (and say so in your Churches' privacy notices), since erasure in Advenia doesn't reach them.

## E-mail

SMTP is the default transport. Set `SMTP_*` and `EMAIL_FROM` for the Instance's mail server. Local development uses
Mailpit. Apply the database migrations and update the web application and all workers before enabling Resend over HTTPS:

1. [Verify a sending domain](https://resend.com/docs/dashboard/domains/introduction) and create a sending API key.
   Set `EMAIL_TRANSPORT=resend`, `RESEND_API_KEY`, and `EMAIL_FROM` to a sender on that domain.
2. In Resend, register the Instance's public HTTPS URL ending in `/api/v1/webhooks/resend`. Subscribe to
   `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.failed`, and
   `email.suppressed`. Put that endpoint's signing secret in `RESEND_WEBHOOK_SECRET` and apply the configuration
   to the web application and its background worker.
3. Send a Notification and check the Church's Delivery log. Acceptance by Resend means it will try to deliver.
   Confirmed delivery means the recipient's mail server accepted the message. Account e-mail outcomes are available
   through the application's operational logs using the Resend message ID.

The Delivery log API exposes the additional `emailDeliveryStatus` and `emailDeliveryStatusAt` fields. Retried sends
reuse the prepared message and its idempotency key for up to 24 hours. When Removal erases a prepared message,
the worker cannot retry that message. A deliberate resend is a new delivery. Drain pending
e-mail jobs before switching transports or rotating the Resend API key.

## Continuous integration

GitHub Actions (`.github/workflows/ci.yml`) runs on every pull request and push to `main`: lint, types and unit tests;
then E2E tests against the **production Docker image** with the real services (`npm run setup` + Playwright),
followed by a graceful shutdown check. Failed E2E runs upload the Playwright report, traces and logs as artifacts.

Pushing a tag such as `v0.1.0`, equal to the version in `package.json`, runs `.github/workflows/docker.yml`: it builds the
images for each platform, starts them against a real database and storage (`scripts/image-smoke.sh`) and publishes them to
Docker Hub. It needs the `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` secrets. Run by hand, it does everything but publish.

The same tag publishes [`docs/docker-hub.md`](docs/docker-hub.md) as the image's page on Docker Hub
(`.github/workflows/docker-hub-page.yml`). To correct the page between releases, run that workflow by hand on `main`.

## Developing with Claude Code

The project is built so an AI assistant keeps following the same reasoning on every change:

- **`AGENTS.md`** — shared principles, stack pitfalls, commands and workflow (always loaded, kept short).
- **`CLAUDE.md`** — imports the shared instructions for Claude Code.
- **`.claude/rules/`** — detailed conventions per area (API, server, UI, i18n, database, testing), loaded only when
  the matching files are touched.
- **Enforcement** — lint rules and `tests/architecture/architecture.test.ts` fail when a change breaks the architecture
  (database access outside services, undocumented API endpoints, hardcoded UI text, fixed colors, untranslated error
  codes...), so conventions don't depend on anyone reading docs.
- **Skills** — every skill of [mattpocock/skills](https://github.com/mattpocock/skills), installed by `npx skills`
  (`/grill-with-docs`, `/to-spec`, `/to-tickets`, `/implement`, `code-review`...); see `.agents/skills/README.md`.
  The reviewer checks `CODING_STANDARDS.md`.
- **Hooks** — Prettier/ESLint after each file Claude edits (`.claude/settings.json`).
- **MCP** (`.mcp.json`) — `next-devtools`, `playwright` and `shadcn`.

## npm

npm 11 (the one that comes with Node.js 24) or newer. No dependency needs its install script: npm 12 blocks them
by default and lists them in a warning, npm 11 runs them. If a new dependency only works with its script, review it
and approve it with `npm install-scripts approve <package>` (npm 12 records it in `allowScripts`). `.npmrc` sets `allow-remote=all` (npm 12 blocks dependencies downloaded from
URLs, and misclassifies a Tailwind package as one).

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Release notes: [CHANGELOG.md](CHANGELOG.md). Security problems: [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE), copyright 2026 7Source: anyone may use, modify and distribute the code, commercially
included, keeping the license and the [NOTICE](NOTICE).

The Bible verses in `src/features/welcome-phrases/verses/` are quotations from Almeida Revista e Atualizada, the King
James Version and Reina-Valera 1960. They belong to their holders and are not covered by the Apache License 2.0
([notice](src/features/welcome-phrases/verses/NOTICE.md)).

The license does not grant rights to the Advenia name, logos or brand assets (section 6). A fork or a commercial
offering must use its own name and identity and must not present itself as the official Advenia.

### Optional assistant providers

After deploying migrations, open **AI assistant** as an Instance administrator. Save a model alias and the provider's
model identifier. For Ollama or an OpenAI-compatible service enter the full API base URL, including `/v1`. For
private inference set `AI_LOCAL_URLS` on every server to a comma-separated list of trusted base URLs without trailing
slashes, for example `http://ollama:11434/v1`. Only include servers restricted to local processing. Restart the app
after changes. Enable local-only mode before testing if data must stay local. Hosted providers require an API key.
Keep `BETTER_AUTH_SECRET` stable or re-enter all provider keys after rotation.

Run the conversation and tool checks (provider charges may apply), enter the primary alias and enable the assistant.
Check transcription and embeddings separately. Overrides and fallback lists use saved aliases. Only verified
capabilities can be used. See [ADR 0011](docs/adr/0011-assistant-ai-gateway.md) for deployment limits.

### Private WhatsApp assistant

Enable the assistant and select a WhatsApp provider in the Church. Keep the job worker running. For Meta, subscribe
the app to messages at `/api/v1/webhooks/meta` and submit the **Assistant result** Utility template in each language
you use. Outside the 24-hour window the assistant can send that notice only after approval and authorization for the
Person's own number. The result remains in Advenia and is available on the next private turn.

For an existing EvolutionAPI connection, start pairing again to register `MESSAGES_UPSERT` alongside delivery events.
Keep webhook media in base64 disabled. The worker requests audio only after checking the sender, access, duration and
size. If the provider omits the duration or size from both the event and media metadata, ask the Person to use text.

A Person with a Login registers a unique phone number in their profile and accepts the assistant in each Church
(a minor needs Guardian authorization). Send `church` to switch Churches on Meta, `help` for task and approval
commands, or `continue` within 15 minutes for the rest of a long reply. The assistant resumes the most recently
updated conversation on that Link. Actions requiring a session still need sign-in.

A Person can reply to a WhatsApp Notification by quoting it. The assistant reads the quoted Notification only after
matching the original delivery for that connection and the Person's own number, and only while their Link and acceptance
are current. That Church's conversation then answers the reply. "I confirm" confirms the Notification's single pending
Assignment when the Church runs that operation automatically. Otherwise, the assistant asks which Assignment the Person
means or directs them to the Response link. For EvolutionAPI, quotes are matched only on events that carry the
`instanceId` of the instance that sent the Notification.

### Church knowledge and pgvector

New development and CI databases use `pgvector/pgvector:pg18`. Self-hosted PostgreSQL 18 needs pgvector with
`halfvec` support (0.7 or newer) in schema `public` to enable Church knowledge. Back up the database before
upgrading. When moving from Alpine to Debian, use a fresh volume and a logical dump and restore to avoid locale
and collation incompatibilities. Keep the old volume until the restored database is verified.

Install the extension package on the database server before `npm run db:deploy`. If the migration role cannot
create extensions, have the database administrator run `CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;`
in the application database. If deployment already skipped the optional columns, run the following as the database
owner after installing or updating the extension.

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261219030000_assistant_vectors/migration.sql
psql "$DATABASE_URL" -c "SELECT '[1,0]'::halfvec <=> '[0,1]'::halfvec"
```

The distance should be 1. Use the same image for test databases and allow their owner to create the extension.
Verify an embedding model with at most 4,000 dimensions in Instance AI settings. Only allowed models are usable
in local-only mode. Church administrators can then enable Church knowledge in their assistant settings. Keep
a job worker running for indexing. Without the extension, the rest of the application and official guide
full-text search remain available. See [ADR 0012](docs/adr/0012-assistant-vectors.md).

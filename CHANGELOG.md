# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-11-09

First stable release of the project.

### Added

- **App**: Next.js 16 (App Router, standalone output), React 19 and TypeScript 6, with an API-first architecture —
  one service per feature in `src/features/`, called by the UI (Server Actions, pages) and by the versioned API.
- **Database**: PostgreSQL with Prisma 7 (driver adapter, migrations, idempotent seed with sample data).
- **Accounts**: Better Auth with sign-in/sign-up or invite-only mode, social sign-in (Google, Microsoft, GitHub),
  two-factor authentication, active sessions, password reset, optional e-mail verification, invitations, account
  deactivation and profile pictures.
- **Permissions**: user/admin roles mapped to permissions and checked in the services; API keys with read or write
  scope.
- **API**: `/api/v1` for every feature, OpenAPI generated from the zod contracts with a Scalar reference at
  `/api-docs`, `Idempotency-Key`, ETag/`If-Match` optimistic concurrency and CORS. API docs are off in production by
  default.
- **Webhooks**: outbound events signed with Standard Webhooks, retries with backoff, delivery history, redelivery and
  SSRF protection.
- **Jobs and e-mail**: pg-boss queue in the same Postgres (retries, cron) and provider-agnostic SMTP e-mail with
  React Email templates in the recipient's language.
- **Files**: private S3-compatible storage with uploads and downloads streamed through the app, size limits and
  orphan cleanup.
- **i18n**: English, Portuguese (Brazil) and Spanish (Latin America) with next-intl; language and time zone per user,
  with browser detection and system defaults.
- **UI**: shadcn on Base UI with Tailwind 4, themeable design tokens, light and dark mode, sidebar layout, forms,
  data table with server pagination and sorting, toasts and confirm dialogs — no built-in visual identity.
- **Observability**: JSON logs with request ids (pino), OpenTelemetry traces (Node SDK, traces only), Prometheus
  metrics, health checks, and an audit log with a viewer and retention.
- **Privacy**: users download their data and delete their account (LGPD/GDPR).
- **Security**: validated environment variables, runtime CSP and security headers, and rate limiting of the API,
  Server Actions and sign-in.
- **Operations**: multi-stage Docker image (standalone, non-root), a `migrate` target for `prisma migrate deploy`,
  graceful shutdown, and Docker Compose for local Postgres, SeaweedFS (S3) and Mailpit.
- **Quality**: ESLint architecture rules, architecture tests, Vitest unit tests, Playwright E2E tests for UI, API,
  e-mail, webhooks and accessibility (WCAG 2.2 AA with axe), Husky + lint-staged, and GitHub Actions CI that runs the
  E2E suite against the production image.
- **AI agents**: `AGENTS.md` (read by Claude Code through `CLAUDE.md`, Codex and others), path-scoped rules, skills
  (`/crud`, `/feature`, `/api-endpoint`, `/schema-change`, `/integration`, `/add-locale`, `/theme`, `/review`),
  formatting hooks and MCP servers.
- Requirements: Node.js 24 and npm 11 or newer.

[Unreleased]: https://github.com/7source-org/advenia/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/7source-org/advenia/releases/tag/v1.0.0

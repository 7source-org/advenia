# Contributing

Thanks for helping! Advenia is used by local churches that run their own instance, so changes should keep it simple,
consistent and well explained.

## Before you start

- **Bugs**: open an issue with the steps to reproduce (the bug template asks for what we need).
- **New features or architecture changes**: open an issue first to discuss.
- **Security problems**: never in a public issue — see [SECURITY.md](SECURITY.md).

## Setting up

```bash
nvm use            # Node.js version from .nvmrc
npm install
npm run setup      # .env, docker compose, migrations and seed
npm run dev
```

## Conventions

The short version is in [`AGENTS.md`](AGENTS.md); the details per area are in [`.claude/rules/`](.claude/rules/).
The most important ones:

- **API-first**: business rules live in `src/features/<feature>/service.ts`, used by both the UI (Server Actions,
  pages) and `/api/v1`. Every endpoint is documented in OpenAPI.
- **English repository** (code, comments, docs, commits). Users see translated text — every string goes to
  `messages/*.json` in **all** locales.
- **No visual identity**: semantic theme tokens only (`bg-primary`, not `bg-blue-600`).
- Most of this is enforced by ESLint and `tests/architecture/architecture.test.ts`. If a rule blocks you, fix the code —
  or propose changing the rule in an issue.

## Pull requests

1. Branch from `main`; keep the PR focused on one change.
2. Add or update tests: unit (Vitest, next to the code), service tests (`service.db.test.ts`, against Postgres) for
   business rules, and E2E (Playwright, `tests/e2e/specs/`) for UI and API.
3. Run `npm run check`, `npm run test:db` and `npm run test:e2e` (the last two need `docker compose up -d`). The CI runs the same checks on your PR
   (`.github/workflows/ci.yml`); when E2E fails there, download the `playwright` artifact of the run.
4. Write the commit messages and PR description in English and explain **why**, not only what.
5. Update docs when behavior changes: README, `docs/`, `.claude/rules/` or `CODING_STANDARDS.md`.
6. Add a line under `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for changes that churches running Advenia
   notice.

By contributing you agree that your contributions are licensed under the [Apache License 2.0](LICENSE) and that you follow
the [Code of Conduct](CODE_OF_CONDUCT.md).

## Commit conventions

Use English Conventional Commits and the same format for pull request titles.
Start the summary with a lowercase imperative verb, keep the header within 72 characters and omit a final period.
Use an optional lowercase scope, for example `fix(i18n): correct language selection`.

- Choose feat, fix, docs, test, refactor, perf, build, ci, style, chore or revert. Reserve style for formatting.
- Describe the actual first change at initialization. Mark breaking changes with ! and explain migration in the body.
- Keep one coherent change and its tests together. Preserve credits. Cite public issues only.
- Use feat/, fix/, refactor/ or docs/ branches.
- Use Semantic Versioning, v-prefixed tags and Keep a Changelog for releases.

Husky checks commit messages locally. CI validates commit messages and pull request titles.
A standalone clone has everything you need to contribute.

## Linear history

Start each focused branch from the latest `main`. Fetch and rebase your own branch onto
`origin/main` (or local `main` when working offline). Coordinate before rebasing shared work.
Fold temporary fixes into their changes with interactive rebase. Keep independent commits and coauthor credits.

Run checks after rebasing. Use **Rebase and merge** for approved pull requests once all required checks pass.
For local integration, fast-forward `main` with `git merge --ff-only <branch>`. Never force-push `main`.
Delete the topic branch after integration. Merge commits and squash merges are prohibited.

Configure each clone to accept only fast-forward pulls and merges. If a pull rejects divergence, inspect
the changes and explicitly rebase your topic branch. Commit or stash work before resolving conflicts.

```sh
git config --local pull.rebase true
git config --local pull.ff only
git config --local merge.ff only
git config --local rebase.autoStash true
git config --local fetch.prune true
```

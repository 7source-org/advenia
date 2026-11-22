# Skills

Every skill here is vendored from [mattpocock/skills](https://github.com/mattpocock/skills) at commit
`abeeaf95660ba9e8b7c753eb38f441ca707a8823` (2026-11-19, plugin version 1.3.2), copied by hand instead of
installed with `npx skills`, so `npx skills update` must not be used: it would overwrite the local changes below.

Vendored skills are excluded from markdownlint and Prettier, so they stay byte-comparable with upstream.

## Local changes

| Skill         | Change                                                                                                                                                                                                                     | Why                                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `implement`   | Rewritten: notes the starting commit, points at `.claude/rules/` and the `users` feature for layer conventions, service seam first and E2E after, runs this repo's gates, commits before `code-review`, closes the ticket. | Upstream reviews before committing (the diff it reviews is empty), never closes the ticket, and does not know this repo's conventions or gates. |
| `code-review` | Standards sources always include `CODING_STANDARDS.md`, `AGENTS.md` and `.claude/rules/`; both sub-agent briefs forbid invoking `code-review` again or spawning agents.                                                    | Make the Standards axis read this repo's rules; guard against the known sub-agent recursion bug (upstream issues #530 and #573).                |

## Not vendored

`ask-matt` (its router names skills not installed here), `grill-me` (`grill-with-docs` covers it), `triage` (no
external issues), `implement-spec` (worktrees have no `.env`, and parallel implementers would share the Docker
Postgres and the E2E port), `teach`, `wizard`, `pr`, and the `misc/` and `in-progress/` buckets.

## Updating

Diff the new upstream commit against the one above, apply what still fits, re-apply the local changes, and update this
file. `setup-matt-pocock-skills` edits `CLAUDE.md` when it exists; here the `## Agent skills` block lives in
`AGENTS.md`, so point it there when re-running it.

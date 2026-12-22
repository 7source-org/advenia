# Skills

We install [Matt Pocock’s skills](https://github.com/mattpocock/skills) and four
[Vercel frontend skills](https://github.com/vercel-labs/agent-skills) with the [skills CLI](https://github.com/vercel-labs/skills).
Codex and Antigravity read `.agents/skills/` directly. Claude Code reads relative symlinks in `.claude/skills/`
to the same files. The root `skills-lock.json` records each source commit and hash.

Keep installed skills byte-identical to upstream. Put project adaptations in [AGENTS.md](../../AGENTS.md) and the
[agent workflow](../../docs/agents/workflow.md), which take precedence over upstream instructions.

Installed skills are excluded from markdownlint and Prettier, so they stay byte-identical to upstream.

## Commands

```bash
# Update every skill to upstream's latest (project scope), then review the diff and commit it with skills-lock.json
npx skills@latest update --project --yes

# Restore exactly what skills-lock.json records (e.g. after deleting a skill folder by accident)
npx skills@latest experimental_install

# Install from scratch for all three agents
npx skills@latest add mattpocock/skills --skill '*' --agent claude-code --agent codex --agent antigravity --yes
npx skills@latest add vercel-labs/agent-skills \
  --skill vercel-react-best-practices \
  --skill web-design-guidelines \
  --skill vercel-composition-patterns \
  --skill vercel-react-view-transitions \
  --agent claude-code --agent codex --agent antigravity --yes
```

For another agent, include `--agent <id>` in both installation commands.
On Windows, clone with symlinks enabled (`git config --global core.symlinks true`, Developer Mode on) or the links in
`.claude/skills/` check out as plain text files.

## After an update

Read the diff of the skills you rely on (`implement`, `code-review`, `to-spec`, `to-tickets`, `tdd`, `grill-with-docs`,
`wayfinder` and the four frontend skills). Resolve conflicts in the project instructions or workflow.
`setup-matt-pocock-skills` edits `CLAUDE.md` when it exists; here the `## Agent skills` block lives in `AGENTS.md`, so
point it there when re-running it.

# shenas-core

A Claude Code skill that turns a company's codebase into a **structured, verified knowledge base**: Markdown
pages for the team (`internal/`) and for users (`public/`), text diagrams and charts, a generated `index.md` that
maps everything for people and AI agents, a "what's new" page, a changelog, and git history. Then it keeps the KB
in sync as the code changes, and proves the result follows the standard.

Shenas (شناس) is the pattern behind the LUMA docs, made repeatable for any company.

## Install

```bash
git clone git@github.com:mathofdynamic/shenas-core.git ~/.claude/skills/shenas-core
# or, to keep the repo elsewhere:
ln -s /path/to/shenas-core ~/.claude/skills/shenas-core
```

Claude Code picks it up as the `shenas-core` skill. Requirements: Node 20+ and git. Nothing to install.

## Use

Ask Claude: "build a Shenas knowledge base for <repo>" or "sync the Acme knowledge base". The skill reads
`SKILL.md` and the references. By hand:

```bash
S=~/.claude/skills/shenas-core/scripts/shenas.mjs
node $S init acme-knowledge --name Acme --source ~/src/acme-source-readonly --lang fa
node $S index
node $S check            # the standard
node $S check --full     # + source, fact-check, git: the definition of done
node $S sync status      # after the code moved
node $S help
```

## What's inside

| Path | |
| :--- | :--- |
| `SKILL.md` | Entry point for the agent: what a KB is, non-negotiable rules, where to start. |
| `references/STANDARD.md` | The standard: layout, frontmatter, page contents, history; every rule id the checker enforces. |
| `references/WORKFLOW.md` | Build a KB, sync a KB, parallel agent brief, definition of done. |
| `references/FACT_CHECK.md` | Verifying pages against the code: sampling, verdicts, sealing, verifier brief. |
| `references/DIAGRAMS.md` | `flow`, `sequence`, `bars`, `chart`, `stats` block syntax. |
| `templates/` | Page templates (fa/en), changelog entry, `shenas.json` example. |
| `scripts/shenas.mjs` | CLI: `init`, `index`, `check`, `sync`, `factcheck`. |
| `scripts/lib/` | KB model, generators, checker, fact-check, diagram parsers (shared with the LUMA docs site). |
| `tests/run.mjs` | End-to-end tests: a valid KB passes, 20+ broken variants each fail with their rule. |

## Tests

```bash
node tests/run.mjs
```

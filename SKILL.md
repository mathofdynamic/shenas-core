---
name: shenas-core
description: Turn a company's codebase into a structured, verified knowledge base (Markdown pages for the team and for users, diagrams, a generated index.md map, what's-new, changelog and git history) and keep it in sync as the code changes. Use when the user wants to document a product or company from its code, build or update a "knowledge base", "شناس", "Shenas", internal docs plus a public guide, an AI-readable index of a codebase's features, or to verify such a knowledge base against the standard. Includes the standard, a checker that proves a KB conforms (`shenas check --full`), sync planning from git diffs, and a fact-check protocol against the source.
---

# Shenas: a company's knowledge, from its code

A Shenas knowledge base (KB) is a git repository of Markdown pages that explains one product: `internal/` for the
team (features, rules, costs, architecture), `public/` for users. Every fact comes from the source code at a known
commit, every page lists the code files it describes, and a generated `index.md` maps everything so an AI can read
one file and know where each topic lives.

The rules are in `references/STANDARD.md`. The tool `scripts/shenas.mjs` (plain Node 20+, no install) enforces them.
**A KB is done only when `shenas check --full` passes**; say so with its output, never without it.

## Files

| File | Read it when |
| :--- | :--- |
| `references/STANDARD.md` | Always, before writing any page. Layout, frontmatter, page contents, every rule id. |
| `references/WORKFLOW.md` | Building a KB (section 1) or syncing one (section 2); parallel agent brief. |
| `references/FACT_CHECK.md` | Verifying pages against the code; verifier agent brief. |
| `references/DIAGRAMS.md` | Writing `flow`, `sequence`, `bars`, `chart`, `stats` blocks. |
| `templates/` | Starting points for pages, a changelog entry and `shenas.json`. |
| `scripts/shenas.mjs` | `init`, `index`, `check`, `live`, `sync`, `factcheck`, `export`. Run `node scripts/shenas.mjs help`. |

## Commands

```bash
S=<this skill dir>/scripts/shenas.mjs
node $S init <kb> --name <Product> --source <read-only clone> [--lang fa|en] [--no-public]
node $S index                      # regenerate index.md files, whats-new.md, .shenas/manifest.json
node $S check [--full] [--json]    # exit 0 = conforms. --full = also source, fact-check and git rules
node $S live scan                  # every admin setting and switch in the source; what live.json misses
node $S live                       # values set outside the code that the company must confirm
node $S sync status|pull|coverage|mark
node $S factcheck new|split|merge|status|close
node $S export [--out kb.zip]       # clean zip to upload to a Shenas platform
```

## Non-negotiable rules

1. **The source repository is read-only.** Clone, fetch and read only. Disable push on the clone before anything
   else (`git remote set-url --push origin no-push-readonly`). Never commit, push, open PRs or issues, comment, run
   installs, builds, dev servers or formatters in it. The tool refuses a clone that can push.
2. **Code is the truth.** Every claim is checkable at `synced_commit`. Runtime values (database, admin panel, env)
   are never invented, and a code
   default is never presented as the current value: record them in `live.json` and ask the company for the ones
   `shenas live` lists. Code beats the repo's own docs; note contradictions.
3. **Public pages show no internals** and never link into `internal/`.
4. **No secrets or personal data** anywhere in the KB.
5. **Generated files are never edited by hand** (`index.md`, `whats-new.md`, `.shenas/manifest.json`); run
   `shenas index` after every change.
6. **Every sync gets a changelog entry and a git commit.**
7. **Prove, don't claim.** Report the `check --full` summary, fact-check counts, and anything not covered.

## How to start

- **New KB:** follow `references/WORKFLOW.md` §1. Ask the user up front, in one batch, only what the code can't
  answer: which apps are "the product", which audiences, the KB language, who reads the public guide, and where the
  KB repo should live.
- **Existing KB:** run `node $S check --full` first to see where it stands, then `node $S sync status`.
- **Verify a KB someone else made:** `node $S check --full --kb <dir>`; if it lacks fact-check runs, run
  `factcheck new --all` and verify a sample before trusting it.

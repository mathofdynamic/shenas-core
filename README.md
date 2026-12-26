# shenas-core

**Turn your codebase into documentation you can trust.** `shenas-core` is a skill for AI coding agents, made for
Claude Code. Your agent reads your code and writes two sets of pages: one for your team, one for your users. A checker
then proves that the result follows the standard and that every page was compared with the code.

Shenas (شناس) means "one who knows". Documentation can be written in Persian or English.

## What you get

- **Team docs and a user guide** as plain Markdown, in a git repository you own.
- **A map, `index.md`,** that lets a person or an AI read one file and know where everything is.
- **Pages that say where they come from.** Each lists its source files and the commit it was checked against.
- **Syncing.** When the code moves, it lists exactly which pages may be out of date.
- **Real values, not code defaults.** Prices and limits your staff change in an admin panel are not in the code. The
  skill finds those settings and asks you, instead of presenting an old default as today's value.
- **Diagrams and charts** written as text.

## Is it safe to run on our code?

- Everything runs on your machine, through your own agent. The scripts have no dependencies and send nothing anywhere.
  Your AI agent sees the code it reads, as with any other task you give it.
- Your source is only read. The tool refuses to work with a clone that is able to push.
- The checker fails if a key or password ends up in a page, and if a user page shows internal paths or endpoints.

## Install

You need git and Node 20 or newer.

```bash
git clone https://github.com/mathofdynamic/shenas-core.git ~/.claude/skills/shenas-core
```

To update: `git -C ~/.claude/skills/shenas-core pull`. Using another agent? Ask it to read `SKILL.md` and follow it.

## Use

Ask your agent:

> Build a Shenas knowledge base for this product.

Later, after the code has changed:

> Sync our Shenas knowledge base.

By hand:

```bash
S=~/.claude/skills/shenas-core/scripts/shenas.mjs
# work from a clone that cannot push
git clone <your repo> acme-source && git -C acme-source remote set-url --push origin no-push-readonly
node $S init acme-knowledge --name Acme --source acme-source --lang en
cd acme-knowledge
node $S check --full     # the definition of done
node $S live scan        # settings your staff can change without a deploy
node $S live             # values only your company can confirm
node $S sync status      # what changed in the code, and which pages it affects
node $S export           # a clean zip for the Shenas platform
node $S help
```

The Markdown works on its own. The Shenas platform is a separate, hosted product that adds approval, a public site,
answers with sources, an API and MCP; `export` makes the zip it accepts.

## What's inside

| Path | |
| :--- | :--- |
| `SKILL.md` | Where the agent starts: what a knowledge base is and the rules that never bend. |
| `references/STANDARD.md` | The standard, and every rule the checker enforces. |
| `references/WORKFLOW.md` | How to build one and how to keep it in sync. |
| `references/FACT_CHECK.md` | How pages are verified against the code. |
| `references/DIAGRAMS.md` | How to write diagrams and charts. |
| `templates/` | Starting points for pages, a changelog entry and settings. |
| `scripts/` | The command-line tool. Plain Node, no packages. |
| `tests/run.mjs` | End-to-end tests: `node tests/run.mjs` |

## What it cannot do

The checker proves structure, freshness and that claims were checked; it cannot understand a sentence. The fact-check
samples statements from each page, so a mistake can remain. The settings scan knows common frameworks and naming
patterns; settings kept in an unusual place still need a person.

## Licence

[Apache 2.0](LICENSE). It does not grant rights to the Shenas name.

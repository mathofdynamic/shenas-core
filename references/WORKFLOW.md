# Workflow: build a knowledge base, then keep it in sync

`S` below means `node <skill-dir>/scripts/shenas.mjs`. Run it inside the KB folder (or pass `--kb <dir>`).

## 0. Safety first: the source is read-only

The company's code is only ever **cloned, fetched and read**. Never commit, push, open PRs/issues, comment, run
installs, builds, dev servers or formatters in it. Make that physical before anything else:

```bash
git clone --filter=blob:none <url> <company>-source-readonly      # blobless: small, fetches files on demand
git -C <company>-source-readonly remote set-url --push origin no-push-readonly
git -C <company>-source-readonly checkout --detach <commit>        # the commit you document
```

Every `shenas` command that touches the source refuses a clone that can push (R05). If the account has write
access to production, this rule is the only protection.

## 1. Build (first time)

1. **Init.** `S init <company>-knowledge --name "<Product>" --source <clone> [--lang fa|en] [--no-public]`.
   It records the clone's HEAD as the commit being documented and creates `shenas.json`, `.shenas/state.json`,
   audience folders, `changelog.md`, generated files and a git repository.
2. **Scope.** Read the repo (README, AGENTS/CLAUDE files, top-level folders, routes, data models). Set
   `shenas.json` `description` and `scope.include/exclude`: product code in, tests, generated code, vendored UI
   kits, lockfiles, migrations out. Ask the user what is in and out of the product when it isn't obvious
   (several apps in one monorepo: which ones are "the product"?).
3. **Plan the sections.** Group features the way users and the team think about them (billing, chat, studio…),
   5–12 sections, each a folder with `_meta.json` (`title`, `order`, one-sentence `description`). For each section
   list its pages: one page per user-facing feature (300–1500 words), plus an `overview.md`. `S sync coverage`
   shows in-scope directories no page claims yet; use it to find what the plan missed.
4. **Write internal pages** following STANDARD.md §3. Big codebases: one agent per section in parallel (brief below),
   each owning its section folder in `internal/` and `public/`. Every page: real `sources`, `synced_commit` = the
   documented commit, `updated` = today, required headings, diagrams where they help (DIAGRAMS.md).
   **Settings outside the code:** run `S live scan` first. It lists the settings tables and switches in the source; each
   one goes into `live.json` as values or into `not_settings` with a reason (L07). Then read the admin routes and the
   `DEFAULT_*` constants used as a fallback for anything the scan cannot see. Add the ones a reader may ask about to `live.json`
   (STANDARD.md §3). Look for the current value in the product's own public API or pages first
   (its public changelog gives `last_announced`, not `live`); `S live` prints the
   rest. **Ask the company for those in one batch, before writing the pages that use them.** No answer: `null`.
5. **Write public pages** from the internal ones: user language, no internals (C09), steps, tips, costs as users
   see them. Skip if the company has no public audience.
6. **Glossary.** `internal/overview/glossary.md` (`type: glossary`): product terms, code names, links.
7. **Changelog.** First entry: `<!-- shenas:sync date=<today> from=none to=<sha> -->`, bullets saying what the KB
   covers.
8. **Index and check.** `S index && S check`. Fix every error; then `S sync coverage` again and close real gaps.
9. **Fact-check everything.** `S factcheck new --all --per-page 2`, verifiers, fix, close (FACT_CHECK.md).
10. **Prove it.** `S index && S check --full` must PASS. Commit: `git add -A && git commit -m "Knowledge base at <sha>"`.

## 2. Sync (every time the code moves)

1. `S sync status --out .shenas/last-plan.md`: commits since the last sync, **affected pages** (their `sources`
   changed), **unclaimed changes** (in-scope files no page claims: usually new features).
2. `S sync pull` (fast-forward the clone), then check out the target commit if you work detached.
3. For each affected page: read the commits and the diff (`git -C <clone> diff <old> <new> -- <paths>`), then the
   current code. Update facts, diagrams, `sources`, `synced_commit` (new short SHA), `updated` (today). Update the
   public counterpart when users see the change. Commits describe product changes better than line counts; big
   refactors make many pages "affected" with no behaviour change: then only `synced_commit` moves.
4. Unclaimed changes: new pages for new features, or add the files to an existing page's `sources`. Plumbing can
   be ignored.
5. Removed features: delete or rewrite the page and fix links (C05 finds them).
6. Changelog entry at the top: date, `shenas:sync` line (`from` = previous `to`), what changed **in the product**,
   which pages were updated or added.
   **Settings move without a commit,** so a code diff never shows them. Run `S live scan` (new
   settings) and `S live`, re-read the public sources of
   known values, and ask the company about the rest and about anything L04 calls old.
7. `S sync mark <sha>`, `S index`, `S check` (R04 lists any affected page you forgot).
8. Fact-check the changed pages: `S factcheck new` (samples only pages whose text is not yet covered), verify,
   fix, close. Then `S index && S check --full` must PASS.
9. Commit the KB. The commit message names the code range.

## 3. Parallel agent brief (copy, fill the brackets)

```
You are writing part of a Shenas knowledge base for [PRODUCT]. Read [SKILL DIR]/references/STANDARD.md and
DIAGRAMS.md first; they are the contract. 

Source (read-only; never modify it, never run installs or builds): [CLONE PATH] at commit [SHA].
Knowledge base: [KB PATH]. Your sections: [internal/<a>, internal/<b>] and their public counterparts
[public/<a>]. Only write inside those folders. Pages to write: [LIST or "plan them: one per user-facing feature"].
Relevant commits / files: [LIST].

For every page: frontmatter per STANDARD.md §3 (sources = every file your facts come from, synced_commit = [SHA],
updated = [TODAY]); internal pages end with "## [REFERENCE FILES HEADING]"; quote UI labels exactly; a value
stored in a database or admin panel goes in your report with its default and where it is set, and the page says "not
confirmed" unless live.json has the current value (STANDARD.md §3 "Values set outside the code"); a diagram where a process, lifecycle or exchange is explained.
Language: [LANGUAGE]; style: [STYLE NOTES].

When done run: node [SKILL DIR]/scripts/shenas.mjs index --kb [KB PATH] && node [SKILL DIR]/scripts/shenas.mjs check --kb [KB PATH]
and fix every error in your folders. Report: pages written, open questions, contradictions found in the code.
```

Model choice: the cheapest model that writes well for writing, the cheapest capable one for verification.

## 4. Definition of done

- `S check --full` prints PASS (paste the summary lines into your report).
- The KB is committed; the changelog's latest entry names the synced commit.
- Every value `S live` still lists is named in the report, with the question for the company.
- Report honestly what was not documented (out-of-scope areas, `unverifiable` claims, open questions).

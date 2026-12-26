# Fact-check: proving the pages say what the code does

`shenas check` proves the **shape** of a knowledge base. It cannot tell whether a sentence is true. The fact-check
proves that, by sampling concrete statements from the pages and checking each one against the source code at the
synced commit. `shenas check --full` fails until every page's **current text** is covered by a closed fact-check
run, so editing a page after it was checked makes it uncovered again.

## The cycle

```bash
shenas factcheck new [--per-page 2] [--all] [--only internal/billing]   # sample claims → .shenas/factcheck/<date>-<sha>.json
shenas factcheck split --parts 6 --out /tmp/fc                          # one file per verifier agent
# … verifier agents fill verdicts in their part files (brief below) …
shenas factcheck merge .shenas/factcheck/<run>.json /tmp/fc/part-*.json
# fix every "wrong" claim's page, then set it to "fixed" with a note (merge again or edit the run)
shenas factcheck close .shenas/factcheck/<run>.json                    # validates and seals
shenas index && shenas check --full
```

- `new` samples from pages that no closed run covers (by default). After a sync that is exactly the pages that
  changed. `--all` samples every page; use it for the first build and periodically for audits.
- Sampling is deterministic for a commit, so a run can be re-created and compared.
- `--per-page 1` is the minimum; use 2–3 for a first build or for pages with many numbers (prices, limits).
- `close` refuses a run with a pending or `wrong` claim, a `fixed`/`unverifiable` claim without a note, an `ok` or
  `fixed` claim without evidence, evidence that is not a file in the source at the run's commit, or more than 10%
  `unverifiable`. On success it records the hash of every covered page and seals the file; editing a sealed run is
  detected by `check --full`.

## Verdicts

| Verdict | Meaning | Required |
| :--- | :--- | :--- |
| `ok` | The code at the commit says exactly this. | `evidence` |
| `fixed` | The page was wrong; it has been corrected. | `evidence`, `note` (what changed) |
| `wrong` | The page is wrong and not yet corrected. Blocks `close`. | `note` (the correct fact) |
| `unverifiable` | The fact lives outside the code (runtime config, database, admin panel, external service) or the claim is not a factual statement. | `note` (why) |

`evidence` is one or more repo-relative files (or folders/globs), optionally with lines (`:12`, `:12-30,44`) and a short comment in parentheses, separated by `; `. Each must match something in the source at the run's commit:
`apps/server/src/services/pricing.ts:120-134,140; packages/config/src/plans.ts`.

A claim whose page describes a runtime-configured value **by mechanism** («مقدار در زمان اجرا تنظیم می‌شود») is `ok`
when the mechanism is right. A page that invents a runtime value is `wrong`.

**A code default shown as today's value is `wrong`, even though the code contains that exact number.** Check whether the
constant is only a fallback for a stored setting. A current value confirmed in `live.json` is `ok` with evidence
`live:<id>`. The same goes for a fact that exists only inside a prompt or message text staff can edit (a word count, a
tone, a rule the AI follows): the code holds the shipped text, not necessarily today's.

## Verifier agent brief (copy, fill the brackets)

Use the cheapest capable model for this (it is reading, not writing). Give each agent one part file.

```
You are verifying claims in a company knowledge base against its source code. Read-only work.

Source code (read-only, never modify, never run installs/builds): [SOURCE PATH], checked out at commit [SHA].
Knowledge base: [KB PATH]. Your claims: [PART FILE] (JSON: {commit, claims: [{id, page, line, text, ...}]}).

For every claim:
1. Open the page ([KB PATH]/<page>) around <line> to understand the claim in context.
2. Find the fact in the source: search with grep/ripgrep for UI labels, constants, routes, model names, numbers.
   If the number is a default for something staff can change (a config table, an admin route), it is not the current
   value: the page must say so, or show the value from live.json.
3. Decide a verdict:
   - "ok": the code says exactly this. evidence = "path/in/repo:line" (several separated by "; ").
   - "wrong": the code says something else. note = the correct fact and where it is; evidence = the path.
   - "unverifiable": the value is runtime-configured (DB/admin/env) or the line is not a factual statement. note = why.
   A claim with several facts is "ok" only if all of them are right; otherwise "wrong" and say which part.
   Numbers, labels in «» and names in `code` must match exactly (Persian digits equal Latin ones).
4. Do not edit the knowledge base or the source. Only write the part file.

Write the results into the same part file: set verdict, evidence and note on each claim, keep the ids.
Finish with a one-line summary: counts per verdict, and the ids of "wrong" claims with the correct fact.
```

## After the verifiers

1. `shenas factcheck merge <run> <parts…>`.
2. For each `wrong` claim: read the verifier's note, check it yourself in the code (verifiers can be wrong too),
   correct the page (and its public counterpart if the fact is user-visible), bump `updated`, then set the claim to
   `fixed` with a note. If the verifier was wrong, set `ok` with your evidence and a note.
3. A page with a wrong claim often has more: re-read the whole page against the code before closing.
4. `shenas factcheck close <run>`, `shenas index`, `shenas check --full`.
5. Report the counts in the changelog entry of that sync (e.g. "fact-check: 173 claims, 4 corrected").

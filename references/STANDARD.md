# The Shenas standard (spec version 1)

A Shenas knowledge base (KB) is a git repository of Markdown pages that describes one company's product, **derived
from its source code**. Two audiences: `internal/` for the team, `public/` for users. One generated map,
`index.md`, lets a person or an AI read a single file and know where everything is.

This file is the contract. `shenas check` enforces every rule marked with an id; `shenas check --full` adds the
source, fact-check and git rules and is the definition of "done". A KB that fails `--full` is not finished.

## 1. Layout

```
<company>-knowledge/            a git repository
  index.md                      GENERATED map of everything; start here
  whats-new.md                  GENERATED from the latest changelog entry
  changelog.md                  written: one entry per sync, newest first
  shenas.json                   settings (§2)
  live.json                     values the company sets outside the code (§3, optional)
  internal/                     team documentation (optional: audiences.internal)
    _meta.json                  {"title", "order", "description"}
    index.md                    GENERATED section map with every page's headings
    overview.md                 optional intro page of this level
    <section>/
      _meta.json
      index.md                  GENERATED
      overview.md               optional
      <page>.md
      <subsection>/…            at most one more level
  public/                       user guide (optional: audiences.public), same shape
  assets/                       images and other files that pages link to
  .shenas/
    state.json                  {"last_synced_commit", "last_synced_at"}; changed by `shenas sync mark`
    manifest.json               GENERATED machine-readable list of pages, sections, assets
    factcheck/*.json            fact-check runs (FACT_CHECK.md)
```

| Rule | |
| :--- | :--- |
| S01 | `shenas.json` exists and has `shenas: 1`, `name`, `language`, `direction` (`rtl`/`ltr`), `audiences`, `scope.include`, `source`. |
| S02 | `.shenas/state.json` has a commit SHA and a `YYYY-MM-DD` date. |
| S03 | Only the entries above at the root (plus `README.md`, `.gitignore`, `.gitattributes`); `index.md`, `whats-new.md`, `changelog.md`, `shenas.json` exist. |
| S04 | `internal/` exists if and only if the audience is enabled; same for `public/`. |
| S05 | Folder and page names are lowercase kebab-case (`top-up-and-payment.md`); asset names lowercase `[a-z0-9-_.]`. |
| S06 | Every folder under an audience (and the audience folder) has `_meta.json` with `title`, integer `order` and one-sentence `description`. |
| S07 | Audience folders contain only `.md` pages, `_meta.json` and generated `index.md`. Other files go to `assets/`. |
| S08 | At most `audience/section/subsection/`. |
| S09 | No empty sections. |

## 2. `shenas.json`

```json
{
  "shenas": 1,
  "name": "Acme",
  "description": "One or two sentences: what this KB covers.",
  "language": "fa",
  "direction": "rtl",
  "audiences": { "internal": true, "public": true },
  "source": { "repo": "acme/app", "branch": "main", "path": "/path/to/read-only/clone" },
  "scope": { "include": ["apps/web/**", "packages/**"], "exclude": ["**/*.test.ts", "**/node_modules/**"] },
  "rules": {
    "required_headings": { "internal": ["فایل‌های مرجع"], "public": [] },
    "public_allow": [],
    "min_body_chars": 200,
    "max_description_chars": 300,
    "index_max_chars": 150000
  }
}
```

- `source.path` is machine-specific; override with `--source <path>` or `SHENAS_SOURCE`.
- `scope` says which source files count as product. It drives `sync status` ("unclaimed changes") and
  `sync coverage` (documentation gaps). A page may cite files outside scope.
- `rules.public_allow`: regexes for code spans a public page may show (e.g. a public URL path like `^/tools$`).

## 3. Pages

Every page starts with frontmatter (a small YAML subset: `key: value` and `key:` + `  - item` lists):

```yaml
---
title: خرید بسته و پرداخت
description: One sentence, under 300 characters; it is the page's line in index.md.
type: feature            # feature (default) | overview | glossary | reference
order: 20                # sort order inside the section, gaps of 10
sources:                 # every source file the page's facts come from (globs: **, *, ?, {a,b})
  - apps/server/src/services/payment/**
  - apps/dash/components/billing/package-checkout-dialog.tsx
synced_commit: c390f9d   # the source commit this page was verified against
updated: 2026-12-10      # last real change, YYYY-MM-DD
---
```

| Rule | |
| :--- | :--- |
| F01 | Frontmatter exists and parses (no duplicate keys, no stray lines). |
| F02 | `title` and `description` present; description ≤ `max_description_chars`. |
| F03 | `type` is one of the four; `overview.md` is `type: overview`. |
| F04 | Non-overview pages have non-empty `sources`, `synced_commit` and integer `order`. Overviews may omit them. |
| F05 | `updated` present, `YYYY-MM-DD`, not in the future. |
| F06 | (warn) Two pages in one section share a title. |
| F07 | `synced_commit` is a hex SHA. |

`sources` is what makes the KB maintainable: when any matching file changes, the page is flagged by `sync status`
and, until reviewed, by `check` (R04). Be specific (not `apps/server/**`) but complete (routes, services, data
models, UI components, message/label files the page quotes).

### Content rules

| Rule | |
| :--- | :--- |
| C01 | At least `min_body_chars` characters of prose (code blocks don't count). |
| C02 | No `# ` heading in the body; the title comes from frontmatter. Sections start at `##`. |
| C03 | `feature` pages contain every `rules.required_headings[audience]` as a `##` heading. |
| C04 | (warn) Heading levels don't skip (`##` → `####`). |
| C05 | Relative links only, and they resolve (to a page, a folder `index.md`, or an asset). |
| C06 | Public pages never link into `internal/`. |
| C07 | Images have alt text and live in `assets/`. |
| C08 | Diagram blocks (`flow`, `sequence`, `bars`, `chart`, `stats`) parse (DIAGRAMS.md). |
| C09 | Public pages show no internals in code spans: API endpoints (`POST /x`), env var names, source file paths, source repo paths. |
| C10 | No secrets anywhere (API keys, tokens, JWTs, private keys, credential assignments, URLs with passwords). IPv4 addresses warn. |

### What every page contains

**Internal** (`type: feature`), `##` sections in this order, those that apply:

1. (first paragraph, no heading) what it is and why it exists, 2–4 sentences.
2. Routes and access: screens/URLs, who can use it, feature flags.
3. Capabilities: what the user can do, quoting real UI labels in «» (or "" in English KBs).
4. Flow: numbered steps including what happens on the server, with a `flow` or `sequence` diagram.
5. Rules and limits: validation, quotas, sizes, rate limits, error cases.
6. Cost / billing, if the product charges for it; runtime-configured values follow `live.json` (below).
7. Behind the scenes: endpoints, services, data models, queues, external providers, webhooks.
8. Configuration: env vars and config keys **by name only**.
9. Notes and known issues: gotchas, TODOs, contradictions between code and the repo's own docs.
10. Reference files (required, C03): the key source files as `code` paths.

**Public** (`type: feature`): what it does, how to use it step by step, tips, costs as users see them, common
problems. No code, endpoints or internal names (C09). Written from the internal page, never from guesses.

**overview**: what the section covers and a guided list of its pages. **glossary**: terms with a one-line
definition, the code name, and a link to the page that explains each. **reference**: tables of fixed facts
(price lists, limits, route maps).

### Truth rules (checked by the fact-check, not by regex)

- Every factual claim is verifiable in the source at `synced_commit`. Code wins over the repo's own docs; note the
  contradiction in "Notes".
- Values set at runtime (database, admin panel, env) are never invented, and a code default is never given as the
  current value. They are listed in `live.json` (next section).
- UI labels are quoted exactly as the product shows them, in the KB's language.
- Never include secret values, private hosts/IPs, personal data of users or employees.

### Values set outside the code: `live.json`

Prices, trial credit, quotas, on/off switches and texts are often stored in a database that staff edit. The code only
holds the default used until somebody saves a setting. A page that reports the default is faithful to the code and
still wrong about the product. So every such value a reader may ask about gets an entry:

```json
{
  "values": [
    {
      "id": "unit-price",
      "title": "Price of one credit",
      "set_in": "Admin → Settings (AppConfig.unitPrice)",
      "default": "340",
      "live": "510",
      "origin": "https://app.example.com/api/plans",
      "checked": "2026-12-26",
      "public": true,
      "pages": ["internal/billing/prices.md"]
    }
  ]
}
```

- `live` is the current value as text, or `null` when nobody has confirmed it. Accepted origins: the product's own
  public API or page, a read-only export of the setting, or a named role at the company. The code, its comments and
  its docs are not accepted: they only know the default.
- `last_announced` (optional): `{"value": "6 charges, 350 in total", "date": "2026-12-05", "origin": "public changelog"}`. What
  the company last said in public, when today's value is not confirmed. It proves only what was true on that date, so
  `live` stays `null` and the page gives it with its date.
- `not_settings` (next to `values`): `[{"store": "UserSettings", "why": "each user's own preferences"}]`. For places the scan
  finds that hold no product value. `*` stands for a family, here and in `set_in`: `*_OAUTH_CLIENT_ID`. "No page mentions it" is a reason only after searching the pages for its topic.
- `pages`: every page that speaks about the value. `public: true` means customers may be told it.
- **Known:** the page leads with the current value. The default may follow, named as a default.
- **Not confirmed:** the page opens the topic by saying so, then explains the mechanism. Defaults go under their own
  heading, in one line or table, and never in a diagram, a page description or a summary.

| Rule | |
| :--- | :--- |
| L01 | `live.json` is valid: unique ids, `title`, `set_in`, `pages` that exist; a known value has `origin` and `checked`; a value on a public page is `public: true`. |
| L02 | Every number of a known value appears on each of its pages. |
| L03 | (warn) A value nobody confirmed. Its pages must say "not confirmed" / «تأیید نشده» (error if they don't). |
| L04 | (warn) Confirmed more than `rules.live_max_age_days` (default 30) days ago. |
| L05 | No `stats`, `chart` or `bars` block on these pages draws code defaults. |
| L06 | (warn) A page quotes a code default but no value in `live.json` covers it. |
| L07 | Every settings table and on/off switch found in the source is named in a value's `set_in` or in `not_settings` (warning in a standard check, error with `--full`; needs the source). |
| L08 | (warn) A sentence gives the default of a listed setting, but the value does not list that page. |
| L09 | (warn) A page still shows the default figure of a value whose current value is different. |
| L10 | (warn) An amount or choice kept in the environment (`*_LIMIT`, `*_PERCENT`, `*_MODEL`, …) is neither listed nor dismissed; or pages name a key (`*_API_KEY`, `*_CLIENT_ID`, …) without which a feature is off, and nothing records whether it is on. |

`shenas live scan` finds the places by their shape in the source (Prisma, SQL, Drizzle, Django/SQLAlchemy, Laravel, Rails,
TypeORM, Mongoose, environment variables). It cannot see a setting kept under an unusual name, in a CMS, or in
another company's service, so a person still reads the admin panel's routes for those.

## 4. Generated files

`index.md` (root and one per folder), `whats-new.md` and `.shenas/manifest.json` are written by `shenas index` from
the pages, `_meta.json` files, `changelog.md` and state. Nobody edits them.

| Rule | |
| :--- | :--- |
| G01 | Every generated file exists and is byte-identical to what `shenas index` would write now. A hand edit or a forgotten `shenas index` fails. A stray `index.md` in a non-section folder fails. |
| G02 | The root `index.md` stays under `rules.index_max_chars` (default 150 000 characters, about 40k tokens). |

The root `index.md` contains, in order: a note for AI readers, the KB description, an "at a glance" table (source,
synced commit, page counts, sections, language), the latest changelog entry's highlights, a table explaining the
layout and frontmatter, then every audience → section → page as one line (`[title](path): description`), then the
assets and which pages use them. Each folder's `index.md` lists its pages with description, `updated`, commit and
the page's `##` outline. `manifest.json` has the same data for tools (pages with headings, sources and content hash).

## 5. History and versions

- The KB is a git repository (K01, `--full`). Commit after every sync: the git log is the edit history.
- `changelog.md` is written by people: frontmatter `title`/`description`, then entries newest first. Each entry:

```markdown
## ۱۹ آذر ۱۴۰۵ (۱۰ دسامبر ۲۰۲۶): sync with 33 commits
<!-- shenas:sync date=2026-12-10 from=ef92833 to=c390f9d -->

- **Code range:** `ef92833` → `c390f9d`
- **<Area>:** what changed in the product, in product language (not commit messages), with links to pages.
- **Pages:** how many were reviewed, rewritten, added.
```

| Rule | |
| :--- | :--- |
| H01 | `changelog.md` exists, is not generated, has at least one entry. |
| H02 | Every entry has the `shenas:sync` line right under its heading (`date`, `from` SHA or `none`, `to` SHA) and at least one bullet. |
| H03 | Entries are newest first. |
| H04 | The latest entry's `to` equals `.shenas/state.json` `last_synced_commit`. |
| H05 | (warn) The latest entry's date equals `last_synced_at`. |

## 6. Source rules (need the read-only clone)

| Rule | |
| :--- | :--- |
| R00 | The source clone is available (warning in a standard check, error with `--full`). |
| R01 | `last_synced_commit` exists in the clone. |
| R02 | Every page's `synced_commit` exists and is an ancestor of (or equal to) `last_synced_commit`. |
| R03 | Every `sources` glob matches at least one file at `last_synced_commit`. |
| R04 | No stale pages: if any file matching a page's `sources` changed between the page's `synced_commit` and `last_synced_commit`, the page must be reviewed and its `synced_commit` moved forward. |
| R05 | The clone cannot push (`origin` push URL disabled). |

## 7. Verification rules (`--full`)

| Rule | |
| :--- | :--- |
| V01 | Every page's current text is covered by a closed fact-check run (FACT_CHECK.md). In a standard check, a warning. |
| V02 | Closed runs are intact (sealed content unchanged) and valid JSON. |
| K01 | The KB folder is a git repository. |

## 8. Diagrams

Processes, lifecycles, system exchanges and comparisons of fixed numbers get a diagram, written as a fenced text
block so it stays readable to people and AIs without a renderer. Syntax and when to use which: DIAGRAMS.md.
Diagrams follow the truth rules too; a diagram that contradicts its page is a bug.

#!/usr/bin/env node
// shenas: build, sync and verify a structured company knowledge base from a codebase.
// Plain Node (v20+), no dependencies. Run `node shenas.mjs help`.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  findKbRoot, loadKb, writeJson, readJson, sourceInfo, git, assertReadOnly, resolveCommit, treeFiles,
  inScope, matchesAny, short, today, AUDIENCES,
} from './lib/kb.mjs';
import { generateAll } from './lib/gen.mjs';
import { runChecks } from './lib/check.mjs';
import { findStores, isDismissed, questions, valuesOf } from './lib/live.mjs';
import { exportBundle } from './lib/export.mjs';
import { newRun, review, closeRun, runs, coverage, mergeResults } from './lib/factcheck.mjs';

const HELP = `shenas: company knowledge base from a codebase

  shenas init <dir> --name <Name> --source <clone> [--repo owner/name] [--branch main]
                    [--lang fa|en] [--dir rtl|ltr] [--no-public|--no-internal] [--include <glob>]...
  shenas index   [--kb <dir>]                 regenerate index.md files, whats-new.md, .shenas/manifest.json
  shenas check   [--kb <dir>] [--full] [--strict] [--json] [--source <clone>]
                 exit 0 = passes the standard. --full also requires source checks, fact-check
                 coverage of every page and a git repository: use it before calling a KB done.
  shenas live    [--kb <dir>]                 values set outside the code that the company must confirm
  shenas live scan                            settings tables and switches in the source, and which live.json misses
  shenas export  [--out <file.zip>] [--no-source] [--force]
                 a clean zip for a Shenas platform: no git history, no local paths, no source paths in public pages
  shenas sync status [--no-fetch] [--to <ref>] [--out <file>]   what changed in the code, which pages it affects
  shenas sync pull                            fast-forward the read-only source clone
  shenas sync coverage [--limit N]            in-scope source files no page claims
  shenas sync mark [<sha>]                    record the synced commit (default: source HEAD)
  shenas factcheck new [--per-page N] [--all] [--only <path>]...  sample claims to verify
  shenas factcheck status [<run>]             verdict counts and problems
  shenas factcheck split [<run>] [--parts N] [--out <dir>]  one file per verifier agent
  shenas factcheck merge <run> <results.json>...  put verifier verdicts back into the run
  shenas factcheck close <run>                validate and seal a finished run

The KB is found from --kb, or by walking up from the current folder to shenas.json.
The source clone is only fetched and read; every command refuses a clone that can push.`;

const argv = process.argv.slice(2);
const flags = new Map();
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    if (flags.has(k)) flags.set(k, [].concat(flags.get(k), v)); else flags.set(k, v);
  } else pos.push(a);
}
const flag = (k, d) => (flags.has(k) ? flags.get(k) : d);
const list = (k) => [].concat(flags.get(k) ?? []).filter((v) => v !== true);

function kbOrDie() {
  const root = flag('kb') ? path.resolve(flag('kb')) : findKbRoot(process.cwd());
  if (!root || !fs.existsSync(path.join(root, 'shenas.json'))) die('No knowledge base here (no shenas.json). Use --kb <dir> or `shenas init`.');
  return loadKb(root);
}
function die(msg, code = 2) { console.error(msg); process.exit(code); }

// ---------------------------------------------------------------- init
function init() {
  const dir = pos[1] && path.resolve(pos[1]);
  if (!dir) die('usage: shenas init <dir> --name <Name> --source <clone>');
  if (fs.existsSync(dir) && fs.readdirSync(dir).filter((f) => f !== '.git').length) die(`${dir} is not empty`);
  const name = flag('name'); if (typeof name !== 'string') die('--name is required');
  const sourcePath = flag('source'); if (typeof sourcePath !== 'string') die('--source <path to a local clone> is required');
  const src = { available: true, path: path.resolve(sourcePath) };
  assertReadOnly(src);
  // the branch the clone is on, so repositories that use "master" or another name can sync too
  let on = 'main'; try { on = git(src, ['symbolic-ref', '--short', 'HEAD']).trim() || on; } catch { /* detached: keep main */ }
  const branch = typeof flag('branch') === 'string' ? flag('branch') : on;
  const head = resolveCommit(src, 'HEAD');
  if (!head) die(`cannot read HEAD of ${src.path}`);
  let repo = flag('repo');
  if (typeof repo !== 'string') {
    try { repo = git(src, ['remote', 'get-url', 'origin']).trim().replace(/^.*github\.com[:/]|\.git$/g, ''); } catch { repo = null; }
  }
  const lang = typeof flag('lang') === 'string' ? flag('lang') : 'fa';
  const fa = lang === 'fa';
  const audiences = { internal: !flag('no-internal'), public: !flag('no-public') };
  const include = list('include');
  const cfg = {
    shenas: 1, name, description: '', language: lang,
    direction: typeof flag('dir') === 'string' ? flag('dir') : (['fa', 'ar', 'he', 'ur'].includes(lang) ? 'rtl' : 'ltr'),
    audiences,
    source: { repo, branch, path: src.path },
    scope: {
      include: include.length ? include : ['**'],
      exclude: ['**/node_modules/**', '**/dist/**', '**/build/**', '**/*.lock', '**/*.test.*', '**/*.spec.*', '**/__tests__/**', '**/*.snap', '**/*.min.*'],
    },
    rules: {
      required_headings: fa ? { internal: ['فایل‌های مرجع'], public: [] } : { internal: ['Reference files'], public: [] },
      public_allow: [], min_body_chars: 200, max_description_chars: 300, index_max_chars: 150000,
    },
  };
  fs.mkdirSync(dir, { recursive: true });
  writeJson(path.join(dir, 'shenas.json'), cfg);
  writeJson(path.join(dir, '.shenas', 'state.json'), { last_synced_commit: head, last_synced_at: today() });
  const meta = {
    internal: fa ? { title: 'مستندات داخلی', order: 1, description: 'دانش داخلی تیم: قابلیت‌ها، قوانین، هزینه‌ها و معماری، مستقیم از کد.' }
      : { title: 'Internal documentation', order: 1, description: 'Team knowledge: features, rules, costs and architecture, taken from the code.' },
    public: fa ? { title: 'راهنمای عمومی', order: 2, description: 'راهنمای کاربران، بدون جزئیات داخلی.' }
      : { title: 'Public guide', order: 2, description: 'Help for users, without internals.' },
  };
  for (const a of AUDIENCES) if (audiences[a]) writeJson(path.join(dir, a, '_meta.json'), meta[a]);
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', '.gitkeep'), '');
  fs.writeFileSync(path.join(dir, 'changelog.md'), `---\ntitle: ${fa ? 'تاریخچهٔ همگام‌سازی' : 'Sync history'}\ndescription: ${fa ? 'هر همگام‌سازی با کد یک بخش در بالای این فایل اضافه می‌کند.' : 'Every sync with the code adds an entry at the top.'}\n---\n`);
  fs.writeFileSync(path.join(dir, '.gitignore'), '.DS_Store\n*.tmp\n');
  const kb = loadKb(dir);
  for (const [rel, content] of generateAll(kb)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), content); }
  if (!fs.existsSync(path.join(dir, '.git'))) execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  console.log(`Created ${dir}\n  documenting ${repo || src.path} at ${short(head)}\n  next: edit shenas.json (description, scope), then follow references/WORKFLOW.md "Build"`);
}

// ---------------------------------------------------------------- index
function index() {
  const kb = kbOrDie();
  let changed = 0;
  const expected = generateAll(kb);
  for (const [rel, content] of expected) {
    const f = path.join(kb.root, rel);
    if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === content) continue;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
    changed++;
  }
  for (const rel of kb.files) {
    if (path.basename(rel) === 'index.md' && !expected.has(rel) && fs.readFileSync(path.join(kb.root, rel), 'utf8').startsWith('<!-- shenas:generated')) {
      fs.rmSync(path.join(kb.root, rel)); changed++;
    }
  }
  console.log(`index: ${expected.size} generated files, ${changed} written. Root index.md: ${expected.get('index.md').length} characters.`);
}

// ---------------------------------------------------------------- check
function check() {
  const kb = kbOrDie();
  const res = runChecks(kb, { full: !!flag('full'), strict: !!flag('strict'), source: typeof flag('source') === 'string' ? flag('source') : undefined });
  const errors = res.issues.filter((i) => i.level === 'error');
  const warns = res.issues.filter((i) => i.level === 'warn');
  if (flag('json')) {
    console.log(JSON.stringify({ ok: !errors.length, mode: flag('full') ? 'full' : 'standard', ...res }, null, 2));
  } else {
    const by = new Map();
    for (const i of res.issues) { if (!by.has(i.file)) by.set(i.file, []); by.get(i.file).push(i); }
    for (const [file, list_] of [...by].sort()) {
      console.log(file);
      for (const i of list_) console.log(`  ${i.level === 'error' ? 'ERROR' : 'warn '} ${i.rule}${i.line ? ` line ${i.line}` : ''}: ${i.msg}`);
    }
    const s = res.stats;
    console.log(`\n${flag('full') ? 'FULL' : 'STANDARD'} check: ${s.pages} pages (${s.internal} internal, ${s.public} public), ${s.sections} sections, ${s.assets} assets, ${s.changelog_entries} changelog entries`);
    console.log(`source checks: ${s.source_checked ? 'run' : 'NOT run'} · fact-checked pages: ${s.factchecked_pages}/${s.pages} · root index: ${s.index_chars} chars`);
    console.log(`${errors.length} errors, ${warns.length} warnings → ${errors.length ? 'FAIL' : 'PASS'}`);
  }
  process.exit(errors.length ? 1 : 0);
}

// ---------------------------------------------------------------- live
function live() {
  const kb = kbOrDie();
  if (kb.live?.error) die(`live.json: ${kb.live.error}`, 1);
  if (pos[1] === 'scan') {
    const src = sourceInfo(kb, typeof flag('source') === 'string' ? flag('source') : undefined);
    if (!src.available) die(src.reason);
    assertReadOnly(src);
    const commit = resolveCommit(src, kb.state?.last_synced_commit);
    if (!commit) die('last_synced_commit is not in the source clone');
    const found = findStores(kb, src, commit).map((s) => ({ ...s, state: isDismissed(kb, s.name) ? 'dismissed' : valuesOf(kb, s.name).length ? 'listed' : 'MISSING' }));
    console.log(`${found.length} places the company can change without a deploy, ${found.filter((s) => s.state === 'MISSING').length} missing from live.json`);
    for (const s of found.sort((a, b) => Number(b.state === 'MISSING') - Number(a.state === 'MISSING'))) console.log(`\n- ${s.name} (${s.kind}): ${s.state}\n  defined or read in: ${s.file}${s.users.length ? `\n  used in: ${s.users.slice(0, 6).join(', ')}${s.users.length > 6 ? `, and ${s.users.length - 6} more` : ''}` : ''}`);
    return;
  }
  const { unknown, old } = questions(kb, today());
  console.log(`live.json: ${kb.live?.values.length ?? 0} values, ${unknown.length} not confirmed, ${old.length} confirmed too long ago`);
  for (const v of [...unknown, ...old]) console.log(`\n- ${v.title} (${v.id})\n  set in: ${v.set_in}\n  ${v.live ? `last confirmed: ${v.live} on ${v.checked}, by ${v.origin}` : `code default: ${v.default ?? 'none'}`}\n  pages: ${[].concat(v.pages || []).join(', ')}`);
}

// ---------------------------------------------------------------- export
function exportCmd() {
  const kb = kbOrDie();
  const res = runChecks(kb, { full: false, source: typeof flag('source') === 'string' ? flag('source') : undefined });
  const errors = res.issues.filter((i) => i.level === 'error');
  if (errors.length && !flag('force')) {
    for (const i of errors.slice(0, 20)) console.error(`  ${i.rule} ${i.file}: ${i.msg}`);
    die(`export stopped: ${errors.length} errors in "shenas check". Fix them, or use --force to export anyway.`, 1);
  }
  const src = flag('no-source') ? { available: false } : sourceInfo(kb, typeof flag('source') === 'string' ? flag('source') : undefined);
  const out = path.resolve(typeof flag('out') === 'string' ? flag('out') : `${path.basename(kb.root)}-${short(kb.state?.last_synced_commit) || today()}.zip`);
  if (out.startsWith(kb.root + path.sep)) die('write the zip outside the knowledge base (--out)');
  const r = exportBundle(kb, src, out);
  console.log(`wrote ${out}\n  ${r.files} files, ${Math.round(r.bytes / 1024)} KB, commit ${short(kb.state?.last_synced_commit)}`);
  console.log(r.behind === null ? '  freshness: not checked (no source clone)' : `  freshness: ${r.behind} new commits, ${r.affected} pages behind the code`);
}

// ---------------------------------------------------------------- sync
function sync() {
  const kb = kbOrDie();
  const src = sourceInfo(kb, typeof flag('source') === 'string' ? flag('source') : undefined);
  if (!src.available) die(src.reason);
  assertReadOnly(src);
  const sub = pos[1] || 'status';
  const scope = kb.config.scope;
  const withSources = kb.pages.filter((p) => Array.isArray(p.data.sources) && p.data.sources.length);

  if (sub === 'pull') {
    if (git(src, ['status', '--porcelain', '--untracked-files=no']).trim()) die('source clone has local modifications; refusing to touch it');
    git(src, ['fetch', '--quiet', 'origin', src.branch]);
    const bare = git(src, ['rev-parse', '--is-bare-repository']).trim() === 'true';
    let checkedOut = true;
    try { git(src, ['symbolic-ref', '-q', 'HEAD']); } catch { checkedOut = false; }
    if (bare || !fs.existsSync(path.join(src.path, '.git')) || !checkedOut) {
      git(src, ['update-ref', `refs/heads/${src.branch}`, `origin/${src.branch}`]);
    } else {
      git(src, ['checkout', '--quiet', src.branch]);
      git(src, ['merge', '--ff-only', '--quiet', `origin/${src.branch}`]);
    }
    console.log('source at', git(src, ['log', '-1', '--format=%h %cs %s', `origin/${src.branch}`]).trim());
    return;
  }
  if (sub === 'mark') {
    const ref = pos[2] || `origin/${src.branch}`;
    const full = resolveCommit(src, ref) || resolveCommit(src, 'HEAD');
    if (!full) die(`cannot resolve ${ref}`);
    writeJson(path.join(kb.root, '.shenas', 'state.json'), { ...kb.state, last_synced_commit: full, last_synced_at: today() });
    console.log(`marked ${short(full)} as synced (${today()}). Next: shenas index && shenas check`);
    return;
  }
  if (sub === 'coverage') {
    const at = kb.state.last_synced_commit;
    const files = treeFiles(src, at).filter((f) => inScope(f, scope));
    const globs = withSources.flatMap((p) => p.data.sources);
    const uncovered = files.filter((f) => !matchesAny(f, globs));
    const pct = files.length ? (((files.length - uncovered.length) / files.length) * 100).toFixed(1) : '0';
    console.log(`in-scope files: ${files.length}; claimed by a page: ${files.length - uncovered.length} (${pct}%); unclaimed: ${uncovered.length}\n`);
    const limit = Number(flag('limit', 40));
    for (const [dir, fs_] of groupByDir(uncovered).slice(0, limit)) console.log(`${String(fs_.length).padStart(5)}  ${dir}/`);
    return;
  }
  if (sub !== 'status') die(`unknown: sync ${sub}`);

  if (!flag('no-fetch')) git(src, ['fetch', '--quiet', 'origin', src.branch]);
  const toRef = typeof flag('to') === 'string' ? flag('to') : `origin/${src.branch}`;
  const from = kb.state.last_synced_commit;
  const to = resolveCommit(src, toRef);
  if (!to) die(`cannot resolve ${toRef}`);
  const o = [];
  o.push('# Sync plan', '', `- Source: \`${src.repo || src.path}\` (${src.branch})`, `- Last synced: \`${short(from)}\` on ${kb.state.last_synced_at}`, `- Target: \`${short(to)}\` (${toRef})`);
  if (resolveCommit(src, from) === to) { o.push('', 'Already up to date.'); return out(o); }
  const log = git(src, ['log', '--no-merges', '--format=%h%x09%cs%x09%s', `${from}..${to}`]).trim();
  const commits = log ? log.split('\n') : [];
  o.push(`- Commits: ${commits.length}`, '', '## Commits', '');
  for (const c of commits) { const [h, d, s] = c.split('\t'); o.push(`- \`${h}\` ${d} ${s}`); }
  const diff = git(src, ['diff', '--name-status', '-M', from, to]).trim();
  const changes = (diff ? diff.split('\n') : []).map((l) => { const [st, a, b] = l.split('\t'); return { status: st[0], file: b || a, oldFile: b ? a : null }; });
  const scoped = changes.filter((c) => inScope(c.file, scope) || (c.oldFile && inScope(c.oldFile, scope)));
  const churn = new Map();
  for (const line of git(src, ['diff', '--numstat', '-w', '--no-renames', from, to]).trim().split('\n').filter(Boolean)) {
    const [a, d, f] = line.split('\t'); churn.set(f, (a === '-' ? 0 : +a) + (d === '-' ? 0 : +d));
  }
  const affected = new Map(); const claimed = new Set();
  // Pages are affected by any change to their sources, in scope or not; scope only limits "unclaimed".
  for (const c of changes) for (const p of withSources) {
    if (!(matchesAny(c.file, p.data.sources) || (c.oldFile && matchesAny(c.oldFile, p.data.sources)))) continue;
    claimed.add(c.file);
    if (!affected.has(p.rel)) affected.set(p.rel, []);
    affected.get(p.rel).push(c);
  }
  const lab = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'type' };
  const pc = (cs) => cs.reduce((n, c) => n + (churn.get(c.file) ?? 0), 0);
  const sorted = [...affected].sort((a, b) => pc(b[1]) - pc(a[1]));
  o.push('', `## Affected pages (${affected.size})`, '', 'Sorted by lines changed in their sources (whitespace ignored). Read the commits and diffs; rewrite only where behaviour changed.', '', '| Page | Files | Lines |', '| --- | ---: | ---: |');
  for (const [rel, cs] of sorted) o.push(`| \`${rel}\` | ${cs.length} | ${pc(cs)} |`);
  for (const [rel, cs] of sorted) { o.push('', `### ${rel}`); for (const c of cs) o.push(`- ${lab[c.status] || c.status} (${churn.get(c.file) ?? 0}): \`${c.oldFile ? c.oldFile + ' → ' : ''}${c.file}\``); }
  const unclaimed = scoped.filter((c) => !claimed.has(c.file));
  o.push('', `## Unclaimed in-scope changes (${unclaimed.length})`, '', 'No page lists these in `sources`: a new feature page, an addition to an existing page\'s `sources`, or plumbing to ignore.', '');
  for (const [dir, files] of groupByDir(unclaimed.map((c) => c.file))) {
    o.push(`- \`${dir}/\` (${files.length})`);
    for (const f of files.slice(0, 15)) o.push(`  - \`${f}\``);
    if (files.length > 15) o.push(`  - … ${files.length - 15} more`);
  }
  o.push('', '## Next', '', 'Follow references/WORKFLOW.md "Sync": pull, update pages, changelog entry, mark, index, fact-check the changed pages, check --full.');
  out(o);
}
function groupByDir(files) {
  const m = new Map();
  for (const f of files) { const p = f.split('/'); const d = p.slice(0, Math.min(p.length - 1, 4)).join('/') || '.'; if (!m.has(d)) m.set(d, []); m.get(d).push(f); }
  return [...m].sort((a, b) => b[1].length - a[1].length);
}
function out(lines) {
  const text = lines.join('\n') + '\n';
  const f = flag('out');
  if (typeof f === 'string') { fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true }); fs.writeFileSync(path.resolve(f), text); console.log(`wrote ${f}`); } else process.stdout.write(text);
}

// ---------------------------------------------------------------- factcheck
function factcheck() {
  const kb = kbOrDie();
  const sub = pos[1] || 'status';
  const src = typeof flag('source') === 'string' ? flag('source') : undefined;
  if (sub === 'new') {
    const { rel, data } = newRun(kb, { perPage: Number(flag('per-page', 2)), scope: flag('all') ? 'all' : 'uncovered', only: list('only').length ? list('only') : null });
    console.log(`${rel}: ${data.claims.length} claims from ${data.page_count} pages at ${short(data.commit)}.\nGive the claims to verifier agents (references/FACT_CHECK.md), then: shenas factcheck close ${rel}`);
    return;
  }
  const pick = () => {
    if (pos[2]) return pos[2].replace(/^\.\//, '');
    const open = runs(kb).filter((r) => r.data && !r.data.closed);
    if (!open.length) die('no open fact-check run');
    return open[open.length - 1].rel;
  };
  if (sub === 'status') {
    const cov = coverage(kb);
    for (const r of runs(kb)) {
      if (r.error) { console.log(`${r.rel}: INVALID ${r.error}`); continue; }
      const { problems, counts } = review(kb, r.data, { sourceOverride: src });
      console.log(`${r.rel}: ${r.data.closed ? 'closed' : 'open'} · ${r.data.claims.length} claims · ${Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')}`);
      if (!r.data.closed) for (const p of problems.slice(0, 20)) console.log(`   - ${p}`);
    }
    console.log(`\npages covered by a closed run at their current text: ${kb.pages.length - cov.uncovered.length}/${kb.pages.length}`);
    for (const p of cov.problems) console.log(`PROBLEM ${p}`);
    return;
  }
  if (sub === 'merge') {
    const rel = pick();
    const files = pos.slice(3);
    if (!files.length) die('usage: shenas factcheck merge <run> <results.json>...');
    for (const f of files) {
      const results = JSON.parse(fs.readFileSync(f, 'utf8'));
      const { merged, unknown } = mergeResults(kb, rel, Array.isArray(results) ? results : results.claims || []);
      console.log(`${f}: merged ${merged}${unknown.length ? `, unknown ids: ${unknown.join(', ')}` : ''}`);
    }
    return;
  }
  if (sub === 'split') {
    const rel = pick();
    const n = Number(flag('parts', 4));
    const outDir = path.resolve(typeof flag('out') === 'string' ? flag('out') : path.join(kb.root, '.shenas', 'factcheck', 'parts'));
    const data = JSON.parse(fs.readFileSync(path.join(kb.root, rel), 'utf8'));
    const todo = data.claims.filter((c) => !c.verdict);
    // keep each page's claims together so one verifier reads a page once
    const pages = [...new Set(todo.map((c) => c.page))];
    const per = Math.ceil(pages.length / n);
    fs.mkdirSync(outDir, { recursive: true });
    for (let i = 0; i < n; i++) {
      const mine = new Set(pages.slice(i * per, (i + 1) * per));
      const claims = todo.filter((c) => mine.has(c.page)).map(({ id, page, line, text }) => ({ id, page, line, text, verdict: null, evidence: null, note: '' }));
      if (!claims.length) continue;
      const f = path.join(outDir, `part-${i + 1}.json`);
      fs.writeFileSync(f, JSON.stringify({ commit: data.commit, claims }, null, 2) + '\n');
      console.log(`${f}: ${claims.length} claims from ${mine.size} pages`);
    }
    return;
  }
  if (sub === 'close') {
    const rel = pick();
    const res = closeRun(kb, rel, { source: src });
    if (!res.ok) { console.log(`cannot close ${rel}:`); for (const p of res.problems) console.log(`  - ${p}`); process.exit(1); }
    console.log(`closed ${rel}: ${Object.entries(res.counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    return;
  }
  die(`unknown: factcheck ${sub}`);
}

const cmd = pos[0] || 'help';
const table = { init, index, check, live, export: exportCmd, sync, factcheck };
if (cmd === 'help' || flag('help')) console.log(HELP);
else if (table[cmd]) {
  try { table[cmd](); } catch (e) { die(`shenas ${cmd}: ${e.message}`); }
} else die(`unknown command "${cmd}"\n\n${HELP}`);

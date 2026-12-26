// Fact-check runs: sample checkable claims from pages, let agents record a verdict with evidence from the source,
// then close the run, which seals it and records the hash of every page it covered.
// `check --full` requires every page's current text to be covered by a closed, intact run.
import fs from 'node:fs';
import path from 'node:path';
import { givesDefault, isKnown } from './live.mjs';
import { proseLines, sha, short, today, readJson, writeJson, sourceInfo, resolveCommit, treeFiles, globToRegExp } from './kb.mjs';

export const VERDICTS = ['ok', 'fixed', 'wrong', 'unverifiable'];
const DIR = '.shenas/factcheck';

export function runs(kb) {
  const dir = path.join(kb.root, DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const rel = `${DIR}/${f}`;
    try { return { rel, data: readJson(path.join(kb.root, rel)) }; } catch (e) { return { rel, error: e.message }; }
  });
}

const seal = (data) => sha(JSON.stringify({ commit: data.commit, claims: data.claims, page_hashes: data.page_hashes }));

/** Lines worth checking: concrete statements with numbers, quoted UI labels, code names or emphasis. */
export function candidates(page) {
  const lines = proseLines(page.body);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const { text, line } = lines[i];
    const t = text.trim();
    if (!t || /^#/.test(t) || /^\|?\s*:?-{3,}/.test(t) || /^>\s*\[!/.test(t)) continue;
    if (t.startsWith('|') && lines[i + 1] && /^\|?\s*:?-{3,}/.test(lines[i + 1].text.trim())) continue; // table header
    const clean = t.replace(/^[-*>]\s+|^\d+[.)]\s+/, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    if (clean.length < 25) continue;
    const concrete = /[0-9۰-۹]|«|`|\*\*/.test(clean);
    out.push({ line: page.bodyLine + line - 1, text: clean.slice(0, 400), concrete });
  }
  const concrete = out.filter((c) => c.concrete);
  return concrete.length ? concrete : out.filter((c) => c.text.length >= 40);
}

/** Pages whose current text no closed run covers. */
export function coverage(kb) {
  const covered = new Map();
  const problems = [];
  for (const r of runs(kb)) {
    if (r.error) { problems.push(`${r.rel}: invalid JSON (${r.error})`); continue; }
    if (!r.data.closed) continue;
    if (r.data.seal !== seal(r.data)) { problems.push(`${r.rel}: edited after it was closed (seal mismatch)`); continue; }
    for (const [rel, h] of Object.entries(r.data.page_hashes || {})) {
      if (!covered.has(rel)) covered.set(rel, new Set());
      covered.get(rel).add(h);
    }
  }
  const uncovered = kb.pages.filter((p) => !covered.get(p.rel)?.has(p.hash));
  return { uncovered, problems };
}

export function newRun(kb, { perPage = 2, scope = 'uncovered', only = null } = {}) {
  const commit = kb.state?.last_synced_commit;
  if (!commit) throw new Error('no last_synced_commit in .shenas/state.json');
  let pages = scope === 'all' ? kb.pages : coverage(kb).uncovered;
  if (only) pages = pages.filter((p) => only.some((o) => p.rel === o || p.rel.startsWith(o.replace(/\/?$/, '/'))));
  const claims = [];
  for (const p of pages) {
    // sentences that give a default are the ones most often true in the code and wrong about the product: always look at some
    const all = candidates(p).map((c) => ({ ...c, k: sha(`${commit}|${p.rel}|${c.text}`) })).sort((a, b) => a.k.localeCompare(b.k));
    const first = all.slice(0, perPage);
    const pick = [...first, ...all.slice(perPage).filter((c) => givesDefault(c.text)).slice(0, 2)]
      .sort((a, b) => a.line - b.line);
    if (!pick.length) { claims.push({ id: `${claims.length + 1}`, page: p.rel, line: null, text: '(no checkable statement found: verify the page as a whole)', verdict: null, evidence: null, note: '' }); continue; }
    for (const c of pick) claims.push({ id: `${claims.length + 1}`, page: p.rel, line: c.line, text: c.text, verdict: null, evidence: null, note: '' });
  }
  const base = `${today()}-${short(commit)}`;
  let rel = `${DIR}/${base}.json`;
  for (let n = 2; fs.existsSync(path.join(kb.root, rel)); n++) rel = `${DIR}/${base}-${n}.json`;
  const data = {
    shenas_factcheck: 1, commit, created: today(), closed: false,
    instructions: 'For each claim: open the page at the line, find the fact in the source at `commit`, set verdict to ok | fixed | wrong | unverifiable, and evidence to "path/in/repo[:line]" (several separated by "; "). If the page was wrong, correct the page and use "fixed" with a note. Then run `shenas factcheck close <file>`.',
    page_count: pages.length, claims, page_hashes: {}, seal: null,
  };
  writeJson(path.join(kb.root, rel), data);
  return { rel, data };
}

/** Validates a run. Returns { problems, counts }. With `forClose`, every claim must be decided. */
export function review(kb, data, { forClose = false, sourceOverride } = {}) {
  const problems = [];
  const counts = Object.fromEntries([...VERDICTS, 'pending'].map((v) => [v, 0]));
  const src = sourceInfo(kb, sourceOverride);
  let files = null;
  if (src.available) {
    const c = resolveCommit(src, data.commit);
    if (c) files = new Set(treeFiles(src, c));
    else problems.push(`commit ${data.commit} not found in the source clone`);
  } else if (forClose) problems.push(`cannot verify evidence paths: ${src.reason}`);
  const pageSet = new Set(kb.pages.map((p) => p.rel));

  for (const c of data.claims || []) {
    const v = c.verdict;
    if (v == null || v === '') { counts.pending++; if (forClose) problems.push(`claim ${c.id} (${c.page}) has no verdict`); continue; }
    if (!VERDICTS.includes(v)) { problems.push(`claim ${c.id}: unknown verdict "${v}"`); continue; }
    counts[v]++;
    if (v === 'wrong') problems.push(`claim ${c.id} (${c.page}) is wrong: fix the page, then mark it "fixed" with a note`);
    if ((v === 'fixed' || v === 'unverifiable') && !String(c.note || '').trim()) problems.push(`claim ${c.id}: "${v}" needs a note saying what was changed or why it cannot be verified`);
    if (v === 'ok' || v === 'fixed') {
      const ev = String(c.evidence || '').split(';').map((s) => s.trim()).filter(Boolean);
      if (!ev.length) problems.push(`claim ${c.id}: "${v}" needs evidence (path in the source repo)`);
      if (files) for (const e of ev) {
        // "live:<id>": a value the company confirmed in live.json, which the code cannot show
        const fact = e.match(/^live:([a-z0-9-]+)/);
        if (fact) {
          if (!(kb.live?.values || []).some((x) => x.id === fact[1] && isKnown(x))) problems.push(`claim ${c.id}: "${fact[0]}" is not a confirmed value in live.json`);
          continue;
        }
        // "path[:lines] [(comment)]": a file, a folder or a glob that matches something at the commit
        const p = e.split(/\s/)[0].replace(/:[\d,-]+$/, '').replace(/\/$/, '');
        const rx = /[*?{]/.test(p) ? globToRegExp(p) : null;
        const found = files.has(p) || [...files].some((f) => f.startsWith(p + '/') || (rx && rx.test(f)));
        if (!found) problems.push(`claim ${c.id}: evidence "${e}" matches no file in the source at ${short(data.commit)}`);
      }
    }
    if (!pageSet.has(c.page)) problems.push(`claim ${c.id}: page ${c.page} no longer exists`);
  }
  const decided = (data.claims || []).length - counts.pending;
  const maxUnverifiable = Math.max(1, Math.floor(decided * 0.1));
  if (counts.unverifiable > maxUnverifiable) problems.push(`${counts.unverifiable} claims are unverifiable; at most ${maxUnverifiable} (10%) are allowed`);
  if (kb.state?.last_synced_commit && !String(kb.state.last_synced_commit).startsWith(String(data.commit).slice(0, 7))) {
    problems.push(`run is for ${short(data.commit)} but the knowledge base is synced to ${short(kb.state.last_synced_commit)}`);
  }
  return { problems, counts };
}

export function closeRun(kb, rel, opts = {}) {
  const file = path.join(kb.root, rel);
  const data = readJson(file);
  if (data.closed) throw new Error(`${rel} is already closed`);
  const { problems, counts } = review(kb, data, { forClose: true, sourceOverride: opts.source });
  if (problems.length) return { ok: false, problems, counts };
  const byRel = new Map(kb.pages.map((p) => [p.rel, p]));
  data.page_hashes = {};
  for (const c of data.claims) data.page_hashes[c.page] = byRel.get(c.page).hash;
  data.closed = true;
  data.closed_at = today();
  data.seal = seal(data);
  writeJson(file, data);
  return { ok: true, problems: [], counts };
}

/** Merges verifier results ([{id, verdict, evidence, note}]) into an open run. Returns counts. */
export function mergeResults(kb, rel, results) {
  const file = path.join(kb.root, rel);
  const data = readJson(file);
  if (data.closed) throw new Error(`${rel} is closed`);
  const byId = new Map(data.claims.map((c) => [String(c.id), c]));
  let merged = 0; const unknown = [];
  for (const r of results) {
    const c = byId.get(String(r.id));
    if (!c) { unknown.push(r.id); continue; }
    if (r.verdict !== undefined) c.verdict = r.verdict;
    if (r.evidence !== undefined) c.evidence = r.evidence;
    if (r.note !== undefined) c.note = r.note;
    merged++;
  }
  writeJson(file, data);
  return { merged, unknown };
}

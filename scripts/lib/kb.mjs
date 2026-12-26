// Shenas knowledge base model: config, state, pages, sections, assets, source repo access.
// Plain Node (v20+), no dependencies.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadLive } from './live.mjs';

export const SPEC_VERSION = 1;
export const AUDIENCES = ['internal', 'public'];
export const PAGE_TYPES = ['feature', 'overview', 'glossary', 'reference'];
export const GENERATED = ['index.md', 'whats-new.md', '.shenas/manifest.json'];
export const ROOT_ALLOWED = new Set([
  'index.md', 'whats-new.md', 'changelog.md', 'shenas.json', 'live.json', 'README.md',
  'internal', 'public', 'assets', '.shenas', '.git', '.gitignore', '.gitattributes',
]);
export const GEN_MARK = '<!-- shenas:generated';

export const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
export const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); };
export const toPosix = (p) => p.split(path.sep).join('/');
export const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
export const short = (s) => (s ? String(s).slice(0, 7) : s);
export const today = () => new Date().toISOString().slice(0, 10);

/** Minimal YAML subset: `key: value`, and `key:` followed by `  - item` lists. Returns line of each key. */
export function parseFrontmatter(text) {
  const src = text.replace(/^﻿/, '');
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: src, hasFrontmatter: false, bodyLine: 1, problems: [] };
  const data = {};
  const problems = [];
  let listKey = null;
  m[1].split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim() || raw.trim().startsWith('#')) return;
    const item = raw.match(/^\s+-\s+(.*)$/);
    if (item && listKey) { data[listKey].push(unquote(item[1].trim())); return; }
    const kv = raw.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) { problems.push(`frontmatter line ${i + 2} is not "key: value": ${raw.trim()}`); return; }
    const [, key, value] = kv;
    if (key in data) problems.push(`duplicate frontmatter key "${key}"`);
    if (value === '') { data[key] = []; listKey = key; } else { data[key] = coerce(unquote(value.trim())); listKey = null; }
  });
  const bodyLine = m[0].split('\n').length; // 1-based line where body starts
  return { data, body: src.slice(m[0].length), hasFrontmatter: true, bodyLine, problems };
}
const unquote = (v) => (/^(['"]).*\1$/.test(v) ? v.slice(1, -1) : v);
const coerce = (v) => (/^-?\d+$/.test(v) ? Number(v) : v);

/** Glob → RegExp. Supports `**`, `*`, `?`, `{a,b}`. Matches repo-relative POSIX paths. */
const globCache = new Map();
export function globToRegExp(glob) {
  if (globCache.has(glob)) return globCache.get(glob);
  let re = '';
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { depth++; re += '(?:'; }
    else if (c === '}' && depth > 0) { depth--; re += ')'; }
    else if (c === ',' && depth > 0) re += '|';
    else re += c.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
  }
  const rx = new RegExp('^' + re + '$');
  globCache.set(glob, rx);
  return rx;
}
export const matchesAny = (file, globs) => globs.some((g) => globToRegExp(g).test(file));

/** Headings (## and ###) of a body, outside code fences, with line numbers relative to the body. */
export function headings(body) {
  const out = [];
  let fence = null;
  body.split('\n').forEach((line, i) => {
    const f = line.match(/^(```|~~~)/);
    if (f) { fence = fence === f[1] ? null : fence || f[1]; return; }
    if (fence) return;
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h) out.push({ level: h[1].length, text: h[2], line: i + 1 });
  });
  return out;
}

/** Lines of a body that are outside fenced code blocks. Returns [{text, line}] (1-based, body-relative). */
export function proseLines(body) {
  const out = [];
  let fence = null;
  body.split('\n').forEach((text, i) => {
    const f = text.match(/^\s*(```|~~~)/);
    if (f) { fence = fence === f[1] ? null : fence || f[1]; return; }
    if (!fence) out.push({ text, line: i + 1 });
  });
  return out;
}

// ---------------------------------------------------------------- loading

export function findKbRoot(start) {
  let dir = path.resolve(start || process.cwd());
  for (;;) {
    if (fs.existsSync(path.join(dir, 'shenas.json'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** Loads everything the tools need. Never throws on content problems: those are reported by `check`. */
export function loadKb(root) {
  const kb = { root, config: null, configError: null, state: null, stateError: null, pages: [], dirs: [], assets: [], files: [] };
  try { kb.config = readJson(path.join(root, 'shenas.json')); } catch (e) { kb.configError = e.message; }
  try { kb.state = readJson(path.join(root, '.shenas', 'state.json')); } catch (e) { kb.stateError = e.message; }
  kb.live = loadLive(root);
  const cfg = kb.config || {};
  kb.lang = cfg.language || 'fa';

  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === '.git') continue;
      const full = path.join(dir, e.name);
      const rel = toPosix(path.relative(root, full));
      if (e.isDirectory()) { kb.dirs.push(rel); walk(full); } else kb.files.push(rel);
    }
  };
  walk(root);

  for (const rel of kb.files) {
    const [top] = rel.split('/');
    if (top === 'assets') { if (path.posix.basename(rel) !== '.gitkeep') kb.assets.push(rel); continue; }
    if (!AUDIENCES.includes(top) || !rel.endsWith('.md') || path.posix.basename(rel) === 'index.md') continue;
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    const fm = parseFrontmatter(text);
    const dir = path.posix.dirname(rel);
    const base = path.posix.basename(rel, '.md');
    const type = fm.data.type || (base === 'overview' ? 'overview' : 'feature');
    kb.pages.push({
      rel, audience: top, dir, base, type, text, hash: sha(text),
      data: fm.data, body: fm.body, bodyLine: fm.bodyLine, hasFrontmatter: fm.hasFrontmatter, fmProblems: fm.problems,
      headings: headings(fm.body),
    });
  }
  kb.sections = loadSections(kb);
  kb.pages.sort(pageSort(kb));
  return kb;
}

function loadSections(kb) {
  const out = new Map();
  for (const rel of kb.dirs) {
    const [top] = rel.split('/');
    if (!AUDIENCES.includes(top)) continue;
    const metaFile = path.join(kb.root, rel, '_meta.json');
    let meta = null; let error = null;
    if (fs.existsSync(metaFile)) { try { meta = readJson(metaFile); } catch (e) { error = e.message; } }
    out.set(rel, { rel, audience: top, depth: rel.split('/').length - 1, meta, error });
  }
  return out;
}

export function sectionOrder(kb, rel) {
  const s = kb.sections.get(rel);
  return [typeof s?.meta?.order === 'number' ? s.meta.order : 9999, rel];
}

function pageSort(kb) {
  return (a, b) => {
    if (a.audience !== b.audience) return AUDIENCES.indexOf(a.audience) - AUDIENCES.indexOf(b.audience);
    if (a.dir !== b.dir) {
      // parents before children, then section order
      const pa = a.dir.split('/'); const pb = b.dir.split('/');
      for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
        if (pa[i] === pb[i]) continue;
        const da = pa.slice(0, i + 1).join('/'); const db = pb.slice(0, i + 1).join('/');
        const [oa] = sectionOrder(kb, da); const [ob] = sectionOrder(kb, db);
        return oa - ob || da.localeCompare(db);
      }
      return pa.length - pb.length;
    }
    if ((a.type === 'overview') !== (b.type === 'overview')) return a.type === 'overview' ? -1 : 1;
    const oa = typeof a.data.order === 'number' ? a.data.order : 9999;
    const ob = typeof b.data.order === 'number' ? b.data.order : 9999;
    return oa - ob || a.rel.localeCompare(b.rel);
  };
}

// ---------------------------------------------------------------- changelog

/** Entries: `## heading` followed by `<!-- shenas:sync date=YYYY-MM-DD from=<sha|none> to=<sha> -->`. */
export function parseChangelog(text) {
  const { body, bodyLine } = parseFrontmatter(text);
  const entries = [];
  const lines = body.split('\n');
  let cur = null;
  lines.forEach((line, i) => {
    const h = line.match(/^##\s+(.+)$/);
    if (h) { cur = { heading: h[1].trim(), line: bodyLine + i, meta: null, lines: [] }; entries.push(cur); return; }
    if (!cur) return;
    const mm = line.match(/^<!--\s*shenas:sync\s+(.*?)\s*-->\s*$/);
    if (mm && !cur.meta && !cur.lines.some((l) => l.trim())) {
      cur.meta = Object.fromEntries([...mm[1].matchAll(/(\w+)=(\S+)/g)].map((x) => [x[1], x[2]]));
      return;
    }
    cur.lines.push(line);
  });
  for (const e of entries) {
    while (e.lines.length && !e.lines[e.lines.length - 1].trim()) e.lines.pop();
    while (e.lines.length && !e.lines[0].trim()) e.lines.shift();
  }
  return entries;
}

// ---------------------------------------------------------------- source repo

export function sourceInfo(kb, override) {
  const cfg = kb.config?.source || {};
  const p = override || process.env.SHENAS_SOURCE || cfg.path;
  if (!p) return { available: false, reason: 'no source path (shenas.json source.path, SHENAS_SOURCE or --source)' };
  if (!fs.existsSync(p)) return { available: false, path: p, reason: `source path not found: ${p}` };
  try { execFileSync('git', ['-C', p, 'rev-parse', '--git-dir'], { stdio: 'ignore' }); } catch {
    return { available: false, path: p, reason: `not a git repository: ${p}` };
  }
  return { available: true, path: p, branch: cfg.branch || 'main', repo: cfg.repo || null };
}

export function git(src, args, opts = {}) {
  return execFileSync('git', ['-C', src.path, ...args], {
    encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts,
  });
}

/** The source clone must not be able to push. This is the only protection for production repos. */
export function assertReadOnly(src) {
  let push = '';
  try { push = git(src, ['remote', 'get-url', '--push', 'origin']).trim(); } catch { return; } // no origin: local-only repo
  if (/github\.com|gitlab|bitbucket|https?:|ssh:|git@/.test(push)) {
    throw new Error(`Source clone can push (origin push URL "${push}"). Disable it first:\n` +
      `  git -C "${src.path}" remote set-url --push origin no-push-readonly`);
  }
}

export function resolveCommit(src, ref) {
  try { return git(src, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim(); } catch { return null; }
}

const treeCache = new Map();
export function treeFiles(src, commit) {
  const key = src.path + '@' + commit;
  if (!treeCache.has(key)) treeCache.set(key, git(src, ['ls-tree', '-r', '--name-only', commit]).trim().split('\n').filter(Boolean));
  return treeCache.get(key);
}

export function inScope(file, scope) {
  return matchesAny(file, scope?.include || ['**']) && !matchesAny(file, scope?.exclude || []);
}

// ---------------------------------------------------------------- text helpers

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
export const localDigits = (kb, v) => (kb.lang === 'fa' ? String(v).replace(/\d/g, (d) => FA_DIGITS[d]) : String(v));

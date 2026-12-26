// The Shenas standard as code. Every rule has an id; references/STANDARD.md documents each one.
import fs from 'node:fs';
import path from 'node:path';
import {
  AUDIENCES, PAGE_TYPES, ROOT_ALLOWED, GEN_MARK, parseChangelog, proseLines, sourceInfo, git, assertReadOnly,
  resolveCommit, treeFiles, globToRegExp, matchesAny, inScope, today,
} from './kb.mjs';
import { generateAll } from './gen.mjs';
import { checkDiagrams } from './diagrams.mjs';
import { coverage as factCoverage } from './factcheck.mjs';
import { checkLive, checkStores } from './live.mjs';

const NAME_RX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ASSET_NAME_RX = /^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/;
const DATE_RX = /^\d{4}-\d{2}-\d{2}$/;
const SHA_RX = /^[0-9a-f]{7,40}$/;
const DEFAULT_INDEX_BUDGET = 150000;

export const SECRET_PATTERNS = [
  [/\bsk-[A-Za-z0-9_-]{20,}/, 'looks like an API secret key'],
  [/\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}/, 'looks like a GitHub token'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, 'looks like a Slack token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'looks like an AWS access key'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'looks like a JWT'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'contains a private key'],
  [/\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["'][^"'\s]{8,}["']/i, 'contains a credential assignment'],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i, 'contains a URL with a password'],
];
const IPV4 = /\b(?!127\.0\.0\.1\b|0\.0\.0\.0\b)(?:\d{1,3}\.){3}\d{1,3}\b(?!\.\d)/;
const CODE_EXT = /\.(?:[cm]?[jt]sx?|py|go|rb|php|java|kt|swift|rs|cs|prisma|sql|vue|svelte|ya?ml|toml|sh)\b/;

/**
 * Runs every rule. opts: { full, strict, source }.
 * Returns { issues: [{level:'error'|'warn', rule, file, line, msg}], stats }.
 */
export function runChecks(kb, opts = {}) {
  const issues = [];
  const add = (level, rule, file, msg, line) => issues.push({ level, rule, file, line: line || null, msg });
  const E = (rule, file, msg, line) => add('error', rule, file, msg, line);
  const W = (rule, file, msg, line) => add('warn', rule, file, msg, line);
  const cfg = kb.config || {};

  // ---------------- S: structure
  if (kb.configError) E('S01', 'shenas.json', `missing or invalid JSON: ${kb.configError}`);
  else {
    if (cfg.shenas !== 1) E('S01', 'shenas.json', '"shenas" must be 1 (spec version)');
    for (const k of ['name', 'language', 'direction']) if (typeof cfg[k] !== 'string' || !cfg[k]) E('S01', 'shenas.json', `"${k}" is required`);
    if (cfg.direction && !['rtl', 'ltr'].includes(cfg.direction)) E('S01', 'shenas.json', '"direction" must be "rtl" or "ltr"');
    if (!cfg.audiences || typeof cfg.audiences !== 'object') E('S01', 'shenas.json', '"audiences" must be {"internal": bool, "public": bool}');
    if (!cfg.scope || !Array.isArray(cfg.scope.include) || !cfg.scope.include.length) E('S01', 'shenas.json', '"scope.include" must list the source globs in scope');
    if (!cfg.source || typeof cfg.source !== 'object') E('S01', 'shenas.json', '"source" is required ({repo, branch, path})');
  }
  if (kb.stateError) E('S02', '.shenas/state.json', `missing or invalid: ${kb.stateError}`);
  else {
    if (!SHA_RX.test(String(kb.state.last_synced_commit || ''))) E('S02', '.shenas/state.json', '"last_synced_commit" must be a commit SHA');
    if (!DATE_RX.test(String(kb.state.last_synced_at || ''))) E('S02', '.shenas/state.json', '"last_synced_at" must be YYYY-MM-DD');
  }

  const rootEntries = new Set([...kb.files, ...kb.dirs].map((r) => r.split('/')[0]));
  for (const e of rootEntries) if (!ROOT_ALLOWED.has(e)) E('S03', e, 'not allowed at the root (see STANDARD.md "Layout")');
  for (const req of ['index.md', 'changelog.md', 'whats-new.md', 'shenas.json']) if (!kb.files.includes(req)) E('S03', req, 'required file is missing');

  for (const aud of AUDIENCES) {
    const on = cfg.audiences ? cfg.audiences[aud] !== false : true;
    const exists = kb.dirs.includes(aud);
    if (on && !exists) E('S04', `${aud}/`, 'audience is enabled in shenas.json but the folder is missing');
    if (!on && exists) E('S04', `${aud}/`, 'audience is disabled in shenas.json but the folder exists');
  }

  for (const rel of [...kb.dirs, ...kb.files]) {
    const parts = rel.split('/');
    if (!AUDIENCES.includes(parts[0]) && parts[0] !== 'assets') continue;
    const name = parts[parts.length - 1];
    const isDir = kb.dirs.includes(rel);
    if (parts[0] === 'assets') {
      if (name !== '.gitkeep' && parts.length > 1 && !ASSET_NAME_RX.test(name)) E('S05', rel, 'asset names: lowercase letters, digits, "-", "_" and "."');
      continue;
    }
    if (isDir) { if (parts.length > 1 && !NAME_RX.test(name)) E('S05', rel, 'folder names must be lowercase kebab-case'); continue; }
    if (name === '_meta.json' || name === 'index.md') continue;
    if (!name.endsWith('.md')) { E('S07', rel, 'only Markdown pages live in audience folders; put files in assets/'); continue; }
    if (!NAME_RX.test(name.slice(0, -3))) E('S05', rel, 'page file names must be lowercase kebab-case .md');
  }

  for (const [rel, s] of kb.sections) {
    if (s.depth > 2) E('S08', rel, 'too deep: at most audience/section/subsection');
    if (s.error) { E('S06', `${rel}/_meta.json`, `invalid JSON: ${s.error}`); continue; }
    if (!s.meta) { E('S06', `${rel}/_meta.json`, 'missing (needs title, order, description)'); continue; }
    if (typeof s.meta.title !== 'string' || !s.meta.title.trim()) E('S06', `${rel}/_meta.json`, '"title" is required');
    if (!Number.isInteger(s.meta.order)) E('S06', `${rel}/_meta.json`, '"order" must be an integer');
    if (typeof s.meta.description !== 'string' || !s.meta.description.trim()) E('S06', `${rel}/_meta.json`, '"description" is required (one sentence, shown in index.md)');
    if (s.depth > 0) {
      const hasContent = kb.pages.some((p) => p.dir === rel) || [...kb.sections.keys()].some((d) => path.posix.dirname(d) === rel);
      if (!hasContent) E('S09', rel, 'empty section');
    }
  }

  // ---------------- F + C: pages
  const known = new Set(kb.files);
  const titles = new Map();
  const publicAllow = (cfg.rules?.public_allow || []).map((r) => new RegExp(r));
  const scopeTops = [...new Set((cfg.scope?.include || []).map((g) => g.split('/')[0]).filter((t) => t && !/[*?{]/.test(t)))];
  const requiredHeadings = cfg.rules?.required_headings || {};
  const minChars = cfg.rules?.min_body_chars ?? 200;
  const maxDesc = cfg.rules?.max_description_chars ?? 300;

  for (const p of kb.pages) {
    const d = p.data;
    const at = (bodyLine) => p.bodyLine + bodyLine - 1;
    if (!p.hasFrontmatter) { E('F01', p.rel, 'missing frontmatter'); continue; }
    for (const prob of p.fmProblems) E('F01', p.rel, prob);
    if (typeof d.title !== 'string' || !d.title.trim()) E('F02', p.rel, '"title" is required');
    if (typeof d.description !== 'string' || !d.description.trim()) E('F02', p.rel, '"description" is required');
    else if (d.description.length > maxDesc) E('F02', p.rel, `"description" is ${d.description.length} characters; keep it under ${maxDesc} (it is one line in index.md)`);
    if (d.type !== undefined && !PAGE_TYPES.includes(d.type)) E('F03', p.rel, `"type" must be one of ${PAGE_TYPES.join(', ')}`);
    if (p.base === 'overview' && d.type && d.type !== 'overview') E('F03', p.rel, 'overview.md must have type overview');
    const needsSources = p.type !== 'overview';
    if (needsSources) {
      if (!Array.isArray(d.sources) || !d.sources.length) E('F04', p.rel, '"sources" (globs of the code this page describes) is required');
      if (!d.synced_commit) E('F04', p.rel, '"synced_commit" is required');
      if (!Number.isInteger(d.order)) E('F04', p.rel, '"order" must be an integer');
    } else if (d.sources !== undefined && !Array.isArray(d.sources)) E('F04', p.rel, '"sources" must be a list');
    if (d.synced_commit && !SHA_RX.test(String(d.synced_commit))) E('F07', p.rel, `"synced_commit" must be a hex SHA, got "${d.synced_commit}"`);
    if (!d.updated) E('F05', p.rel, '"updated" is required (YYYY-MM-DD)');
    else if (!DATE_RX.test(String(d.updated))) E('F05', p.rel, `"updated" must be YYYY-MM-DD, got "${d.updated}"`);
    else if (String(d.updated) > today()) E('F05', p.rel, `"updated" is in the future: ${d.updated}`);
    const tkey = `${p.dir}|${d.title}`;
    if (titles.has(tkey)) W('F06', p.rel, `same title as ${titles.get(tkey)}`); else titles.set(tkey, p.rel);

    const bodyText = p.body.replace(/```[\s\S]*?```/g, '').trim();
    if (bodyText.length < minChars) E('C01', p.rel, `body has ${bodyText.length} characters of prose; minimum ${minChars}`);
    const h1 = p.headings.find((h) => h.level === 1);
    if (h1) E('C02', p.rel, 'no "# " headings: the title comes from frontmatter; start sections at "##"', at(h1.line));
    if (p.type === 'feature') {
      for (const want of requiredHeadings[p.audience] || []) {
        if (!p.headings.some((h) => h.level === 2 && h.text.trim() === want)) E('C03', p.rel, `missing required section "## ${want}"`);
      }
    }
    let prev = 1;
    for (const h of p.headings) { if (h.level > prev + 1) W('C04', p.rel, `heading jumps from h${prev} to h${h.level}`, at(h.line)); prev = h.level; }

    // links and images
    for (const { text, line } of proseLines(p.body)) {
      for (const m of text.matchAll(/(!?)\[([^\]]*)\]\(([^)\s]+?)(?:\s+"[^"]*")?\)/g)) {
        const [, bang, alt, href] = m;
        if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)) {
          if (bang && !alt.trim()) E('C07', p.rel, 'image needs alt text', at(line));
          continue;
        }
        if (href.startsWith('/')) { E('C05', p.rel, `use relative links, not "${href}"`, at(line)); continue; }
        const target = path.posix.normalize(path.posix.join(p.dir, decodeURI(href.split('#')[0])));
        if (!href.split('#')[0]) continue;
        if (bang) {
          if (!alt.trim()) E('C07', p.rel, 'image needs alt text', at(line));
          if (!target.startsWith('assets/')) E('C07', p.rel, `images must live in assets/: ${href}`, at(line));
        }
        const exists = known.has(target) || known.has(target.replace(/\/$/, '') + '/index.md');
        if (!exists) E('C05', p.rel, `broken link: ${href}`, at(line));
        if (p.audience === 'public' && target.startsWith('internal/')) E('C06', p.rel, `public page links to internal docs: ${href}`, at(line));
      }
    }

    for (const e of checkDiagrams(p.body)) E('C08', p.rel, `diagram: ${e}`);

    if (p.audience === 'public') {
      for (const { text, line } of proseLines(p.body)) {
        for (const m of text.matchAll(/`([^`]+)`/g)) {
          const code = m[1];
          if (publicAllow.some((r) => r.test(code))) continue;
          let why = null;
          if (/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\//.test(code)) why = 'an API endpoint';
          else if (/^[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(code)) why = 'an environment variable name';
          else if (code.includes('/') && CODE_EXT.test(code)) why = 'a source file path';
          else if (scopeTops.some((t) => code.startsWith(t + '/'))) why = 'a source repo path';
          if (why) E('C09', p.rel, `public page shows ${why}: \`${code}\` (internals stay in internal/; allow-list in shenas.json rules.public_allow)`, at(line));
        }
      }
    }
  }

  // ---------------- L: values set outside the code
  checkLive(kb, E, W, today());

  // secrets in every text file
  for (const rel of kb.files) {
    if (!/\.(md|json|txt|ya?ml|csv)$/.test(rel) || rel.startsWith('.shenas/factcheck/')) continue;
    const text = fs.readFileSync(path.join(kb.root, rel), 'utf8');
    text.split('\n').forEach((line, i) => {
      for (const [rx, what] of SECRET_PATTERNS) if (rx.test(line)) E('C10', rel, `${what}; never put secrets in the knowledge base`, i + 1);
      if (IPV4.test(line)) W('C10', rel, 'contains an IPv4 address; make sure it is not a private host', i + 1);
    });
  }

  // ---------------- G: generated files
  const expected = generateAll(kb);
  for (const [rel, content] of expected) {
    const f = path.join(kb.root, rel);
    if (!fs.existsSync(f)) { E('G01', rel, 'generated file is missing; run `shenas index`'); continue; }
    if (fs.readFileSync(f, 'utf8') !== content) E('G01', rel, 'out of date or edited by hand; run `shenas index`');
  }
  for (const rel of kb.files) {
    if (path.posix.basename(rel) === 'index.md' && !expected.has(rel)) E('G01', rel, 'index.md is generated; this one belongs to no section (remove it)');
  }
  const budget = cfg.rules?.index_max_chars ?? DEFAULT_INDEX_BUDGET;
  const rootLen = expected.get('index.md').length;
  if (rootLen > budget) E('G02', 'index.md', `${rootLen} characters; budget is ${budget}. Shorten descriptions or raise rules.index_max_chars.`);

  // ---------------- H: history
  let entries = [];
  if (kb.files.includes('changelog.md')) {
    const text = fs.readFileSync(path.join(kb.root, 'changelog.md'), 'utf8');
    if (text.startsWith(GEN_MARK)) E('H01', 'changelog.md', 'changelog is written by people, not generated');
    entries = parseChangelog(text);
    if (!entries.length) E('H01', 'changelog.md', 'no entries; every sync adds one "## …" entry at the top');
    let prevDate = null;
    for (const e of entries) {
      const m = e.meta;
      if (!m) { E('H02', 'changelog.md', `entry "${e.heading}" lacks the line <!-- shenas:sync date=YYYY-MM-DD from=<sha|none> to=<sha> --> under its heading`, e.line); continue; }
      if (!DATE_RX.test(m.date || '')) E('H02', 'changelog.md', `entry "${e.heading}": date must be YYYY-MM-DD`, e.line);
      if (!SHA_RX.test(m.to || '')) E('H02', 'changelog.md', `entry "${e.heading}": "to" must be a SHA`, e.line);
      if (!(m.from === 'none' || SHA_RX.test(m.from || ''))) E('H02', 'changelog.md', `entry "${e.heading}": "from" must be a SHA or "none"`, e.line);
      if (!e.lines.some((l) => /^[-*]\s+\S/.test(l))) E('H02', 'changelog.md', `entry "${e.heading}" has no bullet points`, e.line);
      if (prevDate && m.date > prevDate) E('H03', 'changelog.md', 'entries must be newest first', e.line);
      prevDate = m.date || prevDate;
    }
    const top = entries[0]?.meta;
    if (top && kb.state?.last_synced_commit && !String(kb.state.last_synced_commit).startsWith(top.to) && !String(top.to).startsWith(short7(kb.state.last_synced_commit))) {
      E('H04', 'changelog.md', `latest entry ends at ${top.to}, but .shenas/state.json says ${short7(kb.state.last_synced_commit)}; add an entry for the last sync`);
    }
    if (top && kb.state?.last_synced_at && top.date !== kb.state.last_synced_at) W('H05', 'changelog.md', `latest entry date ${top.date} differs from last_synced_at ${kb.state.last_synced_at}`);
  }

  // ---------------- R: source
  const src = sourceInfo(kb, opts.source);
  let sourceChecked = false;
  if (!src.available) {
    (opts.full ? E : W)('R00', 'shenas.json', `source checks skipped: ${src.reason}`);
  } else {
    try { assertReadOnly(src); } catch (e) { E('R05', 'source', e.message.split('\n')[0]); }
    const head = kb.state?.last_synced_commit && resolveCommit(src, kb.state.last_synced_commit);
    if (!head) E('R01', '.shenas/state.json', `commit ${kb.state?.last_synced_commit} not found in the source clone (fetch it)`);
    else {
      sourceChecked = true;
      checkStores(kb, src, head, E, W, opts.full);
      const files = treeFiles(src, head);
      const diffCache = new Map();
      const changedSince = (from) => {
        if (!diffCache.has(from)) diffCache.set(from, git(src, ['diff', '--name-only', '--no-renames', from, head]).trim().split('\n').filter(Boolean));
        return diffCache.get(from);
      };
      for (const p of kb.pages) {
        const d = p.data;
        if (Array.isArray(d.sources)) {
          for (const g of d.sources) {
            const rx = globToRegExp(g);
            if (!files.some((f) => rx.test(f))) E('R03', p.rel, `source glob matches no file at ${short7(head)}: ${g}`);
          }
        }
        if (!d.synced_commit || !SHA_RX.test(String(d.synced_commit))) continue;
        const pc = resolveCommit(src, d.synced_commit);
        if (!pc) { E('R02', p.rel, `synced_commit ${d.synced_commit} not found in the source`); continue; }
        if (pc === head) continue;
        let ancestor = true;
        try { git(src, ['merge-base', '--is-ancestor', pc, head]); } catch { ancestor = false; }
        if (!ancestor) { E('R02', p.rel, `synced_commit ${d.synced_commit} is not an ancestor of the synced commit ${short7(head)}`); continue; }
        if (Array.isArray(d.sources)) {
          const hit = changedSince(pc).filter((f) => matchesAny(f, d.sources));
          if (hit.length) E('R04', p.rel, `stale: ${hit.length} source file(s) changed since ${short7(pc)} (e.g. ${hit[0]}); review the page and update synced_commit`);
        }
      }
    }
  }

  // ---------------- V: fact-check, K: git
  const cov = factCoverage(kb);
  if (opts.full) {
    for (const p of cov.uncovered) E('V01', p.rel, 'no closed fact-check covers this version of the page (`shenas factcheck new`, verify, `close`)');
    for (const msg of cov.problems) E('V02', '.shenas/factcheck', msg);
    if (!fs.existsSync(path.join(kb.root, '.git'))) E('K01', '.', 'the knowledge base must be a git repository (`git init`)');
  } else if (cov.uncovered.length) {
    W('V01', '.shenas/factcheck', `${cov.uncovered.length} page(s) have no closed fact-check for their current text (required by --full)`);
  }

  if (opts.strict) for (const i of issues) i.level = 'error';
  return {
    issues,
    stats: {
      pages: kb.pages.length,
      internal: kb.pages.filter((p) => p.audience === 'internal').length,
      public: kb.pages.filter((p) => p.audience === 'public').length,
      sections: [...kb.sections.values()].filter((s) => s.depth > 0).length,
      assets: kb.assets.length,
      changelog_entries: entries.length,
      source_checked: sourceChecked,
      factchecked_pages: kb.pages.length - cov.uncovered.length,
      index_chars: rootLen,
    },
  };
}
const short7 = (s) => String(s || '').slice(0, 7);

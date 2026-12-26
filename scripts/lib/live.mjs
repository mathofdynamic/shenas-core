// live.json: values the company sets outside the code (admin panel, database, environment).
// The code only holds a starting default for them; the default is not what the product does today.
import fs from 'node:fs';
import path from 'node:path';
import { git, inScope } from './kb.mjs';

export const LIVE_FILE = 'live.json';
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_AGE = 30;
export const SAYS_DEFAULT = /پیش‌?\s?فرض(?:‌?\s?های)?\s+کد|\bcode defaults?\b|\bdefaults? in (?:the )?code\b/i;
export const SAYS_UNCONFIRMED = /ت[أا]یید\s?‌?نشده|\bnot confirmed\b|\bunconfirmed\b/i;

/** Persian and Arabic digits to Latin, thousands separators removed, so ۶٬۴۹۰٬۰۰۰ equals 6,490,000. */
export const plainNumbers = (s) => String(s)
  .replace(/[۰-۹]/g, (c) => c.charCodeAt(0) - 0x6f0).replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 0x660)
  .replace(/٫/g, '.').replace(/(?<=\d)[٬,](?=\d{3})/g, '');
const numbers = (s) => plainNumbers(s).match(/\d+(?:\.\d+)?/g) || [];

/** { values } or { error }; null when the knowledge base has no live.json. */
export function loadLive(root) {
  const f = path.join(root, LIVE_FILE);
  if (!fs.existsSync(f)) return null;
  try {
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!Array.isArray(d?.values)) return { error: '"values" must be a list', values: [] };
    if (d.values.some((v) => !v || typeof v !== 'object' || Array.isArray(v))) return { error: 'every value must be an object', values: [] };
    if (d.not_settings !== undefined && !Array.isArray(d.not_settings)) return { error: '"not_settings" must be a list', values: [] };
    return { values: d.values, dismissed: d.not_settings || [] };
  } catch (e) { return { error: e.message, values: [] }; }
}
export const isKnown = (v) => typeof v.live === 'string' && v.live.trim() !== '';
export const ageDays = (date, now) => Math.round((Date.parse(now) - Date.parse(date)) / 864e5);
export const maxAge = (kb) => kb.config?.rules?.live_max_age_days ?? MAX_AGE;

/** What a person at the company has to answer: values nobody confirmed, and values confirmed too long ago. */
export function questions(kb, now) {
  const all = kb.live?.values || [];
  return {
    unknown: all.filter((v) => !isKnown(v)),
    old: all.filter((v) => isKnown(v) && DATE.test(String(v.checked)) && ageDays(v.checked, now) > maxAge(kb)),
  };
}

export function checkLive(kb, E, W, now) {
  const listed = new Set();
  if (kb.live?.error) E('L01', LIVE_FILE, `invalid: ${kb.live.error}`);
  const pages = new Map(kb.pages.map((p) => [p.rel, p]));
  const seen = new Set();
  for (const v of kb.live?.values || []) {
    const id = String(v.id ?? '');
    const bad = (msg) => E('L01', LIVE_FILE, `"${id || '?'}": ${msg}`);
    if (!ID.test(id)) bad('"id" must be lowercase kebab-case');
    if (seen.has(id)) bad('the id is used twice');
    seen.add(id);
    if (typeof v.title !== 'string' || !v.title.trim()) bad('"title" is required');
    if (typeof v.set_in !== 'string' || !v.set_in.trim()) bad('"set_in" is required (where the company changes it)');
    if (!(v.live === null || isKnown(v))) bad('"live" is the current value as text, or null when nobody confirmed it');
    if (v.last_announced != null) {
      const a = v.last_announced;
      if (typeof a !== 'object' || !['value', 'date', 'origin'].every((k) => typeof a[k] === 'string' && a[k].trim()) || !DATE.test(a.date) || a.date > now) bad('"last_announced" needs "value", "origin" and a "date" (YYYY-MM-DD, not in the future)');
    }
    if (!Array.isArray(v.pages) || !v.pages.length) { bad('"pages" is required (the pages that speak about it)'); continue; }
    if (isKnown(v)) {
      if (typeof v.origin !== 'string' || !v.origin.trim()) bad('"origin" is required (who or what confirmed the value)');
      if (!DATE.test(String(v.checked)) || String(v.checked) > now) bad('"checked" must be the YYYY-MM-DD it was confirmed, not in the future');
      else if (ageDays(v.checked, now) > maxAge(kb)) W('L04', LIVE_FILE, `"${id}" was confirmed ${ageDays(v.checked, now)} days ago; confirm it again`);
    } else W('L03', LIVE_FILE, `"${id}": nobody confirmed the current value; ask the company (${v.set_in})`);
    for (const rel of v.pages) {
      const p = pages.get(rel);
      if (!p) { bad(`page ${rel} does not exist`); continue; }
      listed.add(rel);
      if (p.audience === 'public' && v.public !== true) bad(`${rel} is public but the value is not marked "public": true`);
      if (isKnown(v)) {
        const has = new Set(numbers(p.body));
        const missing = numbers(v.live).filter((n) => !has.has(n));
        if (missing.length) E('L02', rel, `does not show the current value of "${id}" (${v.live}); missing: ${missing.join(', ')}`);
      } else if (!SAYS_UNCONFIRMED.test(p.body)) E('L03', rel, `must say that the current value of "${id}" is not confirmed (تأیید نشده / not confirmed)`);
    }
  }
  for (const d of kb.live?.dismissed || []) if (!d || typeof d.store !== 'string' || !String(d.why ?? '').trim()) E('L01', LIVE_FILE, 'every "not_settings" entry needs "store" and "why"');
  checkOldFigures(kb, E, W);
  checkUnlisted(kb, W);
  for (const p of kb.pages) {
    if (listed.has(p.rel)) {
      for (const m of p.body.matchAll(/```(stats|chart|bars)\b[\s\S]*?```/g)) if (SAYS_DEFAULT.test(m[0])) E('L05', p.rel, `a ${m[1]} block draws code defaults; readers take a drawing as today's value. Draw current values or remove it`);
    } else if (SAYS_DEFAULT.test(p.body)) W('L06', p.rel, 'quotes a code default, but no value in live.json covers this page; add the value (or null) so readers learn what is true today');
  }
}

// ---------------------------------------------------------------- finding them in the source
// A store is a place the company changes without a deploy: a settings table, or an on/off switch in the environment.
const STORE_WORD = /(?:^|[a-z0-9_])(?:configs?|configurations?|settings?|plans?|prices?|pricing|tariffs?|flags?|overrides?|quotas?|limits?|program(?:config)?|polic(?:y|ies)|packages?|system_?messages?|system_?prompts?)$/i;
const TABLES = [
  [/^\s*model\s+(\w+)\s*\{/, 'prisma'],
  [/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?["`[]?(?:\w+["`\]]?\.["`[]?)?(\w+)/i, 'sql'],
  [/\b(?:pg|mysql|sqlite)Table\(\s*['"`](\w+)/, 'drizzle'],
  [/^\s*class\s+(\w+)\((?:\w+\.)*(?:Model|Base|SQLModel)\b/, 'python'],
  [/Schema::create\(\s*['"](\w+)/, 'laravel'],
  [/\bcreate_table\s+[:"'](\w+)/, 'rails'],
  [/@Entity\(\s*(?:\{\s*name:\s*)?['"](\w+)/, 'typeorm'],
  [/\bmongoose\.model\w*(?:<[^>]*>)?\(\s*['"](\w+)/, 'mongoose'],
];
const GREP = '^[[:space:]]*model[[:space:]]+[A-Za-z]|[Cc][Rr][Ee][Aa][Tt][Ee][[:space:]]+[Tt][Aa][Bb][Ll][Ee]|(pg|mysql|sqlite)Table\\(|^[[:space:]]*class[[:space:]]+[A-Za-z0-9_]+\\(|Schema::create|create_table|@Entity\\(|mongoose\\.model';
const SWITCH = /^(?:[A-Z][A-Z0-9_]*_(?:ENABLED|DISABLED)|(?:ENABLE|DISABLE|FEATURE)_[A-Z0-9_]+)$/;
// Other environment names: amounts and choices a reader may notice, and keys without which a feature is off.
const TUNING = /_(?:LIMIT|LIMITS|MAX|MIN|PERCENT|FEE|PRICE|RATE|QUOTA|MODEL|VOICE|COUNTRY|LANGUAGE|DAYS|GB|MB|CREDITS?|USD|DOWNLOADS|COUNT)$|_(?:MAX|MIN)_/;
const PLUMBING = /(?:POOL|TIMEOUT|INTERVAL|CONCURRENCY|RETRY|RETRIES|MEMORY|LOG|CACHE|_MS$|PORT$|WORKERS?|CONNECTIONS?|SAMPLE)/;
const NEEDS_KEY = /_(?:API_KEY|CLIENT_ID|SNAPSHOT_ID|ACCESS_KEY|APP_ID|BOT_TOKEN)$/;
const ENV_NAME = /(?:process\.env\.|import\.meta\.env\.|\benv\.|\benv\(\s*['"]|getenv\(\s*['"]|environ(?:\.get\(|\[)\s*['"]|ENV\[\s*['"]|config\(\s*['"])([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)|^\s*([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\s*:\s*(?:z\b|str\b|int\b|bool\b|float\b)/g;
const NOT_PRODUCT = /(?:^|\/)(?:node_modules|vendor|dist|build|generated|__tests__|tests?|fixtures|docs?|scripts|evals?)\/|\.(?:test|spec)\.|\.md$/;

const grep = (src, commit, args, pathspec = []) => {
  try { return git(src, ['grep', '-I', ...args, commit, '--', ...pathspec]).split('\n').filter(Boolean).map((l) => l.slice(commit.length + 1)); } catch (e) { if (e.status === 1) return []; throw e; }
};
const camel = (n) => n[0].toLowerCase() + n.slice(1);
const cache = new Map();

/** [{ name, kind, file, users }]: every settings store in the source at a commit, and the in-scope files that use it. */
export function findStores(kb, src, commit) {
  const key = `${src.path}@${commit}@${JSON.stringify(kb.config?.scope)}`; if (cache.has(key)) return cache.get(key);
  const scope = kb.config?.scope, stores = new Map(), mine = (f) => !NOT_PRODUCT.test(f);
  for (const l of grep(src, commit, ['-n', '-E', '-e', GREP])) {
    const m = l.match(/^(.+?):(\d+):(.*)$/); if (!m || !mine(m[1])) continue;
    for (const [rx] of TABLES) { const t = m[3].match(rx); if (t && STORE_WORD.test(t[1]) && (!stores.has(t[1]) || /migrations?\//.test(stores.get(t[1]).file))) stores.set(t[1], { name: t[1], kind: 'table', file: m[1], users: [] }); }
  }
  for (const l of grep(src, commit, ['-n', '-E', '-e', '_(ENABLED|DISABLED)|(ENABLE|DISABLE|FEATURE)_[A-Z]'])) {
    const m = l.match(/^(.+?):(\d+):(.*)$/); if (!m || !mine(m[1]) || !inScope(m[1], scope) || /^\s*(?:\/\/|\/?\*|#)/.test(m[3])) continue;
    // read from the environment here, or handed by name to a helper that reads it: off('X_ENABLED'). An error code is neither.
    const found = [...[...m[3].matchAll(ENV_NAME)].map((x) => x[1] ?? x[2]).filter((n) => SWITCH.test(n)), ...[...m[3].matchAll(/\w\(\s*['"`]([A-Z][A-Z0-9_]*_ENABLED)['"`]/g)].map((x) => x[1])];
    for (const n of found) if (!stores.has(n)) stores.set(n, { name: n, kind: 'switch', file: m[1], users: [] });
  }
  for (const l of grep(src, commit, ['-n', '-E', '-e', '(env|ENV|environ|config)[.([]|^[[:space:]]*[A-Z][A-Z0-9_]+[[:space:]]*:[[:space:]]*(z|str|int|bool|float)'])) {
    const m = l.match(/^(.+?):(\d+):(.*)$/); if (!m || !mine(m[1]) || !inScope(m[1], scope) || /^\s*(?:\/\/|\/?\*|#)/.test(m[3])) continue;
    for (const x of m[3].matchAll(ENV_NAME)) { const n = x[1] ?? x[2]; if (stores.has(n)) continue; const kind = NEEDS_KEY.test(n) ? 'key' : TUNING.test(n) && !PLUMBING.test(n) ? 'env value' : null; if (kind) stores.set(n, { name: n, kind, file: m[1], users: [] }); }
  }
  const list = [...stores.values()];
  if (list.length) {
    const words = new Map(list.flatMap((s) => [[s.name, s], [camel(s.name), s]]));
    const used = new Map(list.map((s) => [s.name, new Set([s.file])]));
    for (const l of grep(src, commit, ['-w', '-o', '-F', ...[...words.keys()].flatMap((w) => ['-e', w])])) {
      const i = l.lastIndexOf(':'), f = l.slice(0, i), s = words.get(l.slice(i + 1)); if (s && mine(f) && inScope(f, scope)) used.get(s.name).add(f);
    }
    for (const s of list) s.users = [...used.get(s.name)].filter((f) => f !== s.file).sort();
  }
  list.sort((a, b) => a.name.localeCompare(b.name)); cache.set(key, list); return list;
}
const names = (text, store) => new RegExp(`(?<![A-Za-z0-9_])${store}(?![A-Za-z0-9_])`).test(String(text ?? ''));
/** `*_OAUTH_CLIENT_ID` in "set_in" or "store" stands for a whole family. */
const covers = (text, store) => names(text, store) || (String(text ?? '').match(/[A-Za-z0-9_]*\*[A-Za-z0-9_*]*/g) || []).some((w) => w.replace(/\*/g, '').length > 4 && new RegExp(`^${w.replace(/\*/g, '\\w*')}$`).test(store));
export const valuesOf = (kb, store) => (kb.live?.values || []).filter((v) => covers(v.set_in, store));
export const isDismissed = (kb, store) => (kb.live?.dismissed || []).some((d) => covers(d?.store, store) && String(d.why ?? '').trim());

const DEFAULT_FIGURE = /پیش‌?\s?فرض[^.\n|؛]{0,40}(?:\d|خاموش|روشن|غیرفعال|فعال)|(?:\d|خاموش|روشن)[^.\n|؛]{0,16}پیش‌?\s?فرض|\bdefault(?:s|ed)?\b[^.\n|;]{0,40}(?:\d|\bon\b|\boff\b|enabled|disabled)|\d[^.\n|;]{0,16}\bby default\b/i;
/** A sentence that gives a figure or an on/off state as a default. */
export const givesDefault = (text) => DEFAULT_FIGURE.test(plainNumbers(text));

export function checkStores(kb, src, commit, E, W, full) {
  const keys = [];
  for (const s of findStores(kb, src, commit)) if (!isDismissed(kb, s.name) && !valuesOf(kb, s.name).length) {
    if (s.kind === 'env value') W('L10', LIVE_FILE, `"${s.name}" (${s.file}) is an amount or choice set in the environment; list it if a reader can notice it, or dismiss it`);
    else if (s.kind === 'key') { const n = kb.pages.filter((p) => names(p.body, s.name)).length; if (n) keys.push(`${s.name} (${n})`); }
    else (full ? E : W)('L07', LIVE_FILE, `"${s.name}" (${s.file}) can be changed without a deploy, but live.json neither lists its values nor dismisses it in "not_settings"`);
  }
  if (keys.length) W('L10', LIVE_FILE, `features that are off without a key, and how many pages name it: ${keys.join(', ')}. Record whether each is on, or dismiss the key`);
}

/** Code names a value goes by (table and field), as written in its "set_in". */
const codeNames = (v) => [...new Set(String(v.set_in ?? '').match(/[A-Za-z_][A-Za-z0-9_]{5,}/g) || [])].filter((n) => /[a-z][A-Z]|_/.test(n));
const defaultOwner = (text) => { const at = text.search(/پیش‌?\s?فرض|\bdefault/i), before = [...text.slice(0, Math.max(0, at)).matchAll(/`([^`]+)`/g)].at(-1); return before && at - before.index - before[0].length < 40 ? before[1] : null; };
function checkUnlisted(kb, W) {
  const all = (kb.live?.values || []).map((v) => ({ v, names: codeNames(v) })).filter((x) => x.names.length);
  for (const p of kb.pages) p.body.split('\n').forEach((text, i) => {
    if (!givesDefault(text)) return;
    // the default belongs to the code name written just before it; only without one does the whole sentence count
    const own = defaultOwner(text), hit = all.filter((x) => x.names.some((n) => names(own ?? text, n)));
    if (hit.length && !hit.some((x) => (x.v.pages || []).includes(p.rel))) W('L08', p.rel, `gives a default of "${hit[0].v.id}", but live.json does not list this page for it`, p.bodyLine + i);
  });
}

/** A known value replaced its default: no page may still show the old figure with the same unit. */
const AS_OLD = /قدیم|قبلی|پیشین|پیش‌?\s?فرض|\b(?:old|former|formerly|previous|previously|default)\b/i;
export function checkOldFigures(kb, E, W) {
  const squash = (t) => plainNumbers(t).replace(/[*_`]/g, '').replace(/\s+/g, ' ');
  const old = (kb.live?.values || []).filter(isKnown).flatMap((v) => { const now = squash(v.live); return [...new Set([...squash(v.default ?? '').matchAll(/\d{2,}(?:\.\d+)? \p{L}+/gu)].map((m) => m[0]))].filter((x) => !now.includes(x)).map((x) => ({ v, x, rx: new RegExp(`(?<![\\d.])${x.replace('.', '\\.')}(?!\\p{L})`, 'u') })); });
  if (old.length) for (const p of kb.pages) p.body.split('\n').forEach((text, i) => {
    if (!/[\d۰-۹]/.test(text) || AS_OLD.test(text)) return;
    const t = squash(text), hit = old.find((o) => o.rx.test(t));
    if (hit) W('L09', p.rel, `still shows "${hit.x}", the default of "${hit.v.id}" (now ${hit.v.live.slice(0, 60)})`, p.bodyLine + i);
  });
}

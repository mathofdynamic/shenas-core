#!/usr/bin/env node
// End-to-end tests: a fixture product repo + a KB built with the CLI. A valid KB must pass `check --full`;
// each mutation must fail with the expected rule id. Run: node tests/run.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/shenas.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shenas-test-'));
const SRC = path.join(tmp, 'acme-source');
let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ok   ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? `\n${extra}` : ''}`); } };

const sh = (cwd, ...args) => execFileSync(args[0], args.slice(1), { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const shenas = (kb, ...args) => spawnSync('node', [CLI, ...args, '--kb', kb], { encoding: 'utf8', env: { ...process.env, SHENAS_SOURCE: SRC } });
const write = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const today = new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------- fixture source repo
fs.mkdirSync(SRC);
sh(SRC, 'git', 'init', '-q', '-b', 'main');
sh(SRC, 'git', 'config', 'user.email', 't@example.com');
sh(SRC, 'git', 'config', 'user.name', 'test');
write(path.join(SRC, 'apps/web/billing/checkout.tsx'), 'export const MAX_ITEMS = 5; // label: «پرداخت»\n');
write(path.join(SRC, 'apps/server/billing/pay.ts'), 'export function pay() { return "zarinpal"; }\n');
write(path.join(SRC, 'apps/web/chat/chat.tsx'), 'export const MODELS = ["a", "b"];\n');
sh(SRC, 'git', 'add', '-A');
sh(SRC, 'git', 'commit', '-q', '-m', 'first');
const C1 = sh(SRC, 'git', 'rev-parse', 'HEAD').trim();
const c1 = C1.slice(0, 7);

// ---------------------------------------------------------------- build a valid KB with the CLI
const KB = path.join(tmp, 'acme-knowledge');
console.log('init');
let r = shenas(KB, 'init', KB, '--name', 'Acme', '--source', SRC, '--lang', 'fa', '--include', 'apps/**');
ok('init succeeds', r.status === 0, r.stderr + r.stdout);
r = shenas(KB, 'check');
ok('fresh KB fails (no changelog entry, empty audiences are fine but H01)', r.status === 1 && /H01/.test(r.stdout), r.stdout);

const body = 'این صفحه توضیح می‌دهد که پرداخت چطور کار می‌کند و چه محدودیت‌هایی دارد. کاربر از صفحهٔ «پرداخت» سبد را می‌بیند و پرداخت را کامل می‌کند. حداکثر ۵ قلم در هر سبد مجاز است و سرور پرداخت را به درگاه می‌فرستد.';
const page = (title, sources, extra = '', more = {}) => `---\ntitle: ${title}\ndescription: توضیح کوتاه ${title}.\n${more.type ? `type: ${more.type}\n` : ''}order: ${more.order ?? 10}\nsources:\n${sources.map((s) => `  - ${s}`).join('\n')}\nsynced_commit: ${more.commit ?? c1}\nupdated: ${more.updated ?? today}\n---\n\n${body}\n\n${extra}`;
const REF = '## فایل‌های مرجع\n\n- `apps/server/billing/pay.ts`\n';
write(path.join(KB, 'internal/billing/_meta.json'), JSON.stringify({ title: 'پرداخت', order: 10, description: 'خرید و پرداخت.' }));
write(path.join(KB, 'internal/billing/payment.md'), page('پرداخت', ['apps/web/billing/**', 'apps/server/billing/pay.ts'], `## جریان کار\n\n\`\`\`flow\ntitle: پرداخت\na: شروع {start}\nb: پایان {good}\na -> b\n\`\`\`\n\nبرای کاربران: [راهنما](../../public/billing/pay.md).\n\n${REF}`));
write(path.join(KB, 'internal/chat/_meta.json'), JSON.stringify({ title: 'چت', order: 20, description: 'گفتگو با مدل‌ها.' }));
write(path.join(KB, 'internal/chat/chat.md'), page('چت', ['apps/web/chat/*.tsx'], `![نمای چت](../../assets/chat.png)\n\n${REF}`));
write(path.join(KB, 'assets/chat.png'), 'PNG');
write(path.join(KB, 'public/billing/_meta.json'), JSON.stringify({ title: 'پرداخت', order: 10, description: 'راهنمای پرداخت.' }));
write(path.join(KB, 'public/billing/pay.md'), page('چطور پرداخت کنم', ['apps/web/billing/**'], '## گام‌ها\n\n1. روی «پرداخت» بزنید.\n'));
fs.appendFileSync(path.join(KB, 'changelog.md'), `\n## نگارش اول\n<!-- shenas:sync date=${today} from=none to=${c1} -->\n\n- نگارش اول از [پرداخت](internal/billing/payment.md).\n`);
r = shenas(KB, 'index'); ok('index succeeds', r.status === 0, r.stderr);
r = shenas(KB, 'check');
ok('valid KB passes the standard check', r.status === 0, r.stdout);
r = shenas(KB, 'check', '--full');
ok('valid KB fails --full until fact-checked (V01)', r.status === 1 && /V01/.test(r.stdout), r.stdout);

// fact-check cycle
console.log('factcheck');
r = shenas(KB, 'factcheck', 'new', '--per-page', '1');
ok('factcheck new', r.status === 0, r.stderr);
const runRel = r.stdout.match(/(\.shenas\/factcheck\/\S+\.json)/)[1];
const run = JSON.parse(fs.readFileSync(path.join(KB, runRel), 'utf8'));
ok('one claim per page', run.claims.length === 3, JSON.stringify(run.claims.map((c) => c.page)));
r = shenas(KB, 'factcheck', 'close', runRel);
ok('close refuses pending claims', r.status === 1 && /no verdict/.test(r.stdout), r.stdout);
const results = run.claims.map((c) => ({ id: c.id, verdict: 'ok', evidence: 'apps/web/billing/checkout.tsx:1' }));
const resFile = path.join(tmp, 'results.json');
fs.writeFileSync(resFile, JSON.stringify([...results.slice(0, -1), { id: results.at(-1).id, verdict: 'ok', evidence: 'apps/nope.ts' }]));
shenas(KB, 'factcheck', 'merge', runRel, resFile);
r = shenas(KB, 'factcheck', 'close', runRel);
ok('close refuses evidence that is not a source file', r.status === 1 && /matches no file in the source/.test(r.stdout), r.stdout);
fs.writeFileSync(resFile, JSON.stringify([{ id: results.at(-1).id, verdict: 'wrong', evidence: 'apps/web/chat/chat.tsx', note: 'three models' }]));
shenas(KB, 'factcheck', 'merge', runRel, resFile);
r = shenas(KB, 'factcheck', 'close', runRel);
ok('close refuses a wrong claim', r.status === 1 && /is wrong/.test(r.stdout), r.stdout);
fs.writeFileSync(resFile, JSON.stringify([{ id: results.at(-1).id, verdict: 'fixed', evidence: 'apps/web/chat/chat.tsx:1', note: 'corrected' }]));
shenas(KB, 'factcheck', 'merge', runRel, resFile);
r = shenas(KB, 'factcheck', 'close', runRel);
ok('close succeeds when every claim is decided with evidence', r.status === 0, r.stdout + r.stderr);
sh(KB, 'git', 'add', '-A');
r = shenas(KB, 'check', '--full');
ok('valid, fact-checked KB passes --full', r.status === 0, r.stdout);

// ---------------------------------------------------------------- mutations
console.log('mutations (each must fail with its rule)');
const mutate = (name, rule, fn, args = ['check'], opts = {}) => {
  const dir = path.join(tmp, 'm-' + name.replace(/\W+/g, '-'));
  fs.cpSync(KB, dir, { recursive: true });
  fn(dir);
  if (opts.reindex) shenas(dir, 'index');
  const res = shenas(dir, ...args);
  const rules = new Set([...res.stdout.matchAll(/ERROR (\w\d\d)/g)].map((m) => m[1]));
  const allowed = new Set([rule, ...(opts.allow || [])]);
  const hit = rules.has(rule) && [...rules].every((x) => allowed.has(x));
  ok(`${name} → ${rule}${hit ? '' : ` (got ${[...rules].join(', ') || 'none'})`}`, res.status === 1 && hit, res.stdout.split('\n').filter((l) => /ERROR/.test(l)).join('\n') || res.stdout);
};
const edit = (f, fn) => fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8')));
const P = (d) => path.join(d, 'internal/billing/payment.md');

mutate('hand-edited index.md', 'G01', (d) => edit(path.join(d, 'index.md'), (t) => t + '\nmy note\n'));
mutate('forgot shenas index after adding a page', 'G01', (d) => write(path.join(d, 'internal/billing/refund.md'), page('بازگشت وجه', ['apps/server/billing/pay.ts'], REF)));
mutate('missing description', 'F02', (d) => edit(P(d), (t) => t.replace(/^description:.*\n/m, '')), ['check'], { reindex: true });
mutate('no sources', 'F04', (d) => edit(P(d), (t) => t.replace(/sources:\n(  - .*\n)+/, '')), ['check'], { reindex: true });
mutate('updated in the future', 'F05', (d) => edit(P(d), (t) => t.replace(/^updated:.*$/m, 'updated: 2999-01-01')), ['check'], { reindex: true });
mutate('H1 inside a page', 'C02', (d) => edit(P(d), (t) => t + '\n# عنوان دوم\n'), ['check'], { reindex: true });
mutate('missing required heading', 'C03', (d) => edit(P(d), (t) => t.replace('## فایل‌های مرجع', '## منابع')), ['check'], { reindex: true });
mutate('broken link', 'C05', (d) => edit(P(d), (t) => t + '\n[x](../nope/page.md)\n'), ['check'], { reindex: true });
mutate('public page links to internal', 'C06', (d) => edit(path.join(d, 'public/billing/pay.md'), (t) => t + '\n[x](../../internal/billing/payment.md)\n'), ['check'], { reindex: true });
mutate('image without alt text', 'C07', (d) => edit(path.join(d, 'internal/chat/chat.md'), (t) => t.replace('![نمای چت]', '![]')), ['check'], { reindex: true });
mutate('broken diagram', 'C08', (d) => edit(P(d), (t) => t.replace('a -> b', 'a -> zz')), ['check'], { reindex: true });
mutate('public page shows an endpoint', 'C09', (d) => edit(path.join(d, 'public/billing/pay.md'), (t) => t + '\nسرور `POST /api/pay` را صدا می‌زند.\n'), ['check'], { reindex: true });
mutate('public page shows a source path', 'C09', (d) => edit(path.join(d, 'public/billing/pay.md'), (t) => t + '\nفایل `apps/web/billing/checkout.tsx`.\n'), ['check'], { reindex: true });
mutate('secret in a page', 'C10', (d) => edit(P(d), (t) => t + '\nکلید: sk-abcdefghijklmnopqrstuvwxyz123456\n'), ['check'], { reindex: true });
mutate('section without _meta.json', 'S06', (d) => fs.rmSync(path.join(d, 'internal/chat/_meta.json')), ['check'], { reindex: true });
mutate('CamelCase file name', 'S05', (d) => fs.renameSync(path.join(d, 'internal/chat/chat.md'), path.join(d, 'internal/chat/Chat.md')), ['check'], { reindex: true });
mutate('unknown file at the root', 'S03', (d) => write(path.join(d, 'notes.txt'), 'x'));
mutate('changelog entry without sync line', 'H02', (d) => edit(path.join(d, 'changelog.md'), (t) => t.replace(/<!-- shenas:sync.*-->\n/, '')), ['check'], { reindex: true });
mutate('state moved but no changelog entry', 'H04', (d) => {
  write(path.join(SRC, 'README'), 'x'); sh(SRC, 'git', 'add', '-A'); sh(SRC, 'git', 'commit', '-q', '-m', 'readme');
  const s = JSON.parse(fs.readFileSync(path.join(d, '.shenas/state.json'), 'utf8'));
  s.last_synced_commit = sh(SRC, 'git', 'rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(d, '.shenas/state.json'), JSON.stringify(s));
}, ['check'], { reindex: true });
mutate('source glob matches nothing', 'R03', (d) => edit(P(d), (t) => t.replace('apps/server/billing/pay.ts', 'apps/server/billing/gone.ts')), ['check'], { reindex: true });
mutate('stale page after the code changed', 'R04', (d) => {
  write(path.join(SRC, 'apps/server/billing/pay.ts'), 'export function pay() { return "bazaar"; }\n');
  sh(SRC, 'git', 'add', '-A'); sh(SRC, 'git', 'commit', '-q', '-m', 'switch gateway');
  const head = sh(SRC, 'git', 'rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(d, '.shenas/state.json'), JSON.stringify({ last_synced_commit: head, last_synced_at: today }));
  edit(path.join(d, 'changelog.md'), (t) => t.replace(/(---\n)(\n## )/, `$1\n## همگام‌سازی\n<!-- shenas:sync date=${today} from=${c1} to=${head.slice(0, 7)} -->\n\n- درگاه عوض شد.\n$2`));
}, ['check'], { reindex: true });
mutate('fact-checked page edited afterwards', 'V01', (d) => edit(P(d), (t) => t + '\nجملهٔ تازه.\n'), ['check', '--full'], { reindex: true });
mutate('sealed fact-check run tampered with', 'V02', (d) => edit(path.join(d, runRel), (t) => t.replace('"verdict": "fixed"', '"verdict": "ok"')), ['check', '--full'], { allow: ['V01'] }); // a broken run covers nothing
mutate('clone can push', 'R05', () => { sh(SRC, 'git', 'remote', 'add', 'origin', 'https://github.com/acme/app.git'); });
sh(SRC, 'git', 'remote', 'remove', 'origin');

// ---------------------------------------------------------------- values set outside the code
console.log('live values');
const PAY = 'internal/billing/payment.md';
const value = (more = {}) => ({ id: 'lum-price', title: 'قیمت هر لوم', set_in: 'پنل ادمین', default: '۳۴۰', live: '۶٬۴۹۰٬۰۰۰ تومان', origin: 'https://example.com/plans', checked: today, pages: [PAY], ...more });
const setLive = (d, ...values) => write(path.join(d, 'live.json'), JSON.stringify({ values }));
const say = (d, text) => edit(P(d), (t) => `${t}\n${text}\n`);
const accept = (name, fn, want) => {
  const dir = path.join(tmp, 'l-' + name.replace(/\W+/g, '-')); fs.cpSync(KB, dir, { recursive: true }); fn(dir); shenas(dir, 'index');
  const res = shenas(dir, 'check'); ok(name, res.status === 0 && want.test(res.stdout), res.stdout); return dir;
};
const known = accept('a known value shown on its page passes, in any digits', (d) => { setLive(d, value()); say(d, 'قیمت امروز 6,490,000 تومان است.'); }, /PASS/);
ok('the map lists the current value', /۶٬۴۹۰٬۰۰۰ تومان/.test(fs.readFileSync(path.join(known, 'index.md'), 'utf8')));
const unknown = accept('an unconfirmed value passes with a warning when the page says so', (d) => { setLive(d, value({ live: null })); say(d, 'مقدار فعلی تأیید نشده است.'); }, /warn\s+L03/);
r = shenas(unknown, 'live'); ok('shenas live asks the company about it', r.status === 0 && /1 not confirmed/.test(r.stdout) && /پنل ادمین/.test(r.stdout), r.stdout + r.stderr);
r = shenas(unknown, 'export', '--out', path.join(tmp, 'live.zip')); ok('the zip for the platform carries live.json', r.status === 0 && fs.readFileSync(path.join(tmp, 'live.zip')).includes('live.json'), r.stdout + r.stderr);
accept('an old confirmation warns', (d) => { setLive(d, value({ checked: '2020-01-01' })); say(d, '۶٬۴۹۰٬۰۰۰'); }, /L04/);
accept('a page that quotes a code default without live.json warns', (d) => say(d, 'پیش‌فرض کد ۳۴۰ تومان است.'), /L06/);
mutate('live value without an origin', 'L01', (d) => { setLive(d, value({ origin: '' })); say(d, '۶٬۴۹۰٬۰۰۰'); }, ['check'], { reindex: true });
mutate('live.json is not valid JSON', 'L01', (d) => write(path.join(d, 'live.json'), '{'), ['check'], { reindex: true });
mutate('page still shows the default, not the current value', 'L02', (d) => { setLive(d, value()); say(d, 'قیمت ۳۴۰ تومان است.'); }, ['check'], { reindex: true });
mutate('page hides that the value is unconfirmed', 'L03', (d) => { setLive(d, value({ live: null })); say(d, 'پیش‌فرض کد ۳۴۰ است.'); }, ['check'], { reindex: true });
mutate('diagram draws code defaults', 'L05', (d) => { setLive(d, value({ live: null })); say(d, 'تأیید نشده.\n\n```stats\ntitle: قیمت (پیش‌فرض کد)\nلوم: 340 تومان\n```'); }, ['check'], { reindex: true });

// settings found in the source: a second product repo with an admin table, a switch and a per-user table
const SRC2 = path.join(tmp, 'acme-settings');
fs.cpSync(SRC, SRC2, { recursive: true });
write(path.join(SRC2, 'apps/server/schema.prisma'), 'model TrialConfig {\n  lum Int\n}\nmodel UserSettings {\n  id Int\n}\nmodel AssistantSystemPrompt {\n  id Int\n}\nmodel Invoice {\n  id Int\n}\n');
write(path.join(SRC2, 'apps/server/old.sql'), 'CREATE TABLE IF NOT EXISTS price_plans (id int);\n');
write(path.join(SRC2, 'apps/server/env.ts'), 'export const on = process.env.REFUNDS_ENABLED === "1";\n// SOMETHING_ENABLED is only a word here\nconst off = (n: string) => process.env[n] === "0";\nexport const quiet = off(\'SOUNDS_ENABLED\');\nexport const config = { code: \'CHANNEL_DISABLED\', why: \'FEATURE_NOT_AVAILABLE\' };\nexport const fee = Number(process.env.SHOP_FEE_PERCENT ?? 18);\nexport const pool = process.env.DATABASE_POOL_MAX ?? 10;\nexport const maps = !!process.env.MAPS_API_KEY;\n');
write(path.join(SRC2, 'apps/server/env.test.ts'), 'process.env.FAKE_ENABLED = "1"; // CREATE TABLE fake_settings (id int)\n');
sh(SRC2, 'git', 'add', '-A'); sh(SRC2, 'git', 'commit', '-q', '-m', 'settings');
const at2 = (d) => { const s = JSON.parse(fs.readFileSync(path.join(d, '.shenas/state.json'), 'utf8')); s.last_synced_commit = sh(SRC2, 'git', 'rev-parse', 'HEAD').trim(); fs.writeFileSync(path.join(d, '.shenas/state.json'), JSON.stringify(s)); };
const on2 = (kb, ...args) => spawnSync('node', [CLI, ...args, '--kb', kb], { encoding: 'utf8', env: { ...process.env, SHENAS_SOURCE: SRC2 } });
const scanned = path.join(tmp, 's-scan'); fs.cpSync(KB, scanned, { recursive: true }); at2(scanned);
r = on2(scanned, 'live', 'scan');
ok('live scan finds tables and switches, not ordinary tables, tests or comments', /8 places.*8 missing/.test(r.stdout) && ['TrialConfig', 'UserSettings', 'price_plans', 'REFUNDS_ENABLED', 'SOUNDS_ENABLED', 'AssistantSystemPrompt', 'SHOP_FEE_PERCENT', 'MAPS_API_KEY'].every((n) => r.stdout.includes(n)) && !/CHANNEL_|FEATURE_|DATABASE_POOL|Invoice|FAKE_|fake_|SOMETHING_/.test(r.stdout), r.stdout + r.stderr);
r = on2(scanned, 'check', '--full'); ok('an unrecorded setting fails --full (L07)', (r.stdout.match(/ERROR L07/g) || []).length === 6 && /warn\s+L10: "SHOP_FEE_PERCENT"/.test(r.stdout) && !/MAPS_API_KEY/.test(r.stdout), r.stdout);
r = on2(scanned, 'check'); ok('and only warns in a standard check', !/ERROR L07/.test(r.stdout) && /warn\s+L07/.test(r.stdout), r.stdout);
write(path.join(scanned, 'live.json'), JSON.stringify({ values: [value({ live: null, set_in: 'پنل (TrialConfig.lum، price_plans، AssistantSystemPrompt، SOUNDS_*)' })], not_settings: [{ store: 'UserSettings', why: 'تنظیم شخصی کاربر' }, { store: 'REFUNDS_ENABLED', why: 'در صفحه‌ها نیست' }] }));
r = on2(scanned, 'check', '--full'); ok('listed and dismissed settings satisfy L07', !/L07/.test(r.stdout), r.stdout);
mutate('dismissed without a reason', 'L01', (d) => write(path.join(d, 'live.json'), JSON.stringify({ values: [], not_settings: [{ store: 'UserSettings' }] })), ['check'], { reindex: true });
accept('a page outside the list that gives the default warns', (d) => { setLive(d, value({ live: null, set_in: 'AppConfig.lumPrice' })); say(d, 'مقدار فعلی تأیید نشده است.'); edit(path.join(d, 'internal/chat/chat.md'), (t) => t + '\nنرخ `lumPrice` (پیش‌فرض ۳۴۰) است.\n'); }, /chat\.md[\s\S]*L08/);
const said = accept('the last public announcement is kept with its date', (d) => { setLive(d, value({ live: null, last_announced: { value: '۳۵۰ لوم', date: '2026-01-05', origin: 'changelog' } })); say(d, 'تأیید نشده است.'); }, /PASS/);
ok('and shown in the map as announced, not as current', /تأیید نشده\*\*؛ آخرین اعلام \(2026-01-05\): ۳۵۰ لوم/.test(fs.readFileSync(path.join(said, 'index.md'), 'utf8')));
mutate('announcement without a date', 'L01', (d) => { setLive(d, value({ live: null, last_announced: { value: 'x', origin: 'y' } })); say(d, 'تأیید نشده است.'); }, ['check'], { reindex: true });
{ const dir = path.join(tmp, 'l-owner'); fs.cpSync(KB, dir, { recursive: true }); setLive(dir, value({ live: null, set_in: 'AppConfig.lumPrice' })); say(dir, 'تأیید نشده.'); edit(path.join(dir, 'internal/chat/chat.md'), (t) => t + '\nاستخر `DATABASE_POOL_MAX` (پیش‌فرض ۱۰) است و تنظیمات از `AppConfig` می‌آید.\n'); shenas(dir, 'index'); r = shenas(dir, 'check'); ok("another setting's default in the same sentence is no alarm", r.status === 0 && !/L08/.test(r.stdout), r.stdout); }
accept('an old figure on another page warns, in other digits too', (d) => { setLive(d, value({ default: '۳٬۹۹۰٬۰۰۰ تومان' })); say(d, '۶٬۴۹۰٬۰۰۰ تومان'); edit(path.join(d, 'public/billing/pay.md'), (t) => t + '\nقیمت **3,990,000 تومان** است.\n'); }, /pay\.md[\s\S]*L09/);

// sync status sees the gateway change
console.log('sync');
r = spawnSync('node', [CLI, 'sync', 'status', '--no-fetch', '--to', 'HEAD', '--kb', KB], { encoding: 'utf8', env: { ...process.env, SHENAS_SOURCE: SRC } });
ok('sync status lists the affected billing pages', r.status === 0 && /internal\/billing\/payment\.md/.test(r.stdout) && !/internal\/chat\/chat\.md/.test(r.stdout.split('## Unclaimed')[0]), r.stdout + r.stderr);

// export: a clean, stable zip that says which pages the gateway change left behind
console.log('export');
const Z = path.join(tmp, 'out.zip'), exp = (f) => spawnSync('node', [CLI, 'export', '--kb', KB, '--out', f], { encoding: 'utf8', env: { ...process.env, SHENAS_SOURCE: SRC } });
r = exp(Z);
ok('export writes a zip', r.status === 0 && fs.existsSync(Z), r.stdout + r.stderr);
const { inflateRawSync } = await import('node:zlib');
const unzip = (b) => { const out = new Map(); for (let i = 0; b.readUInt32LE(i) === 0x04034b50;) { const z = b.readUInt32LE(i + 18), n = b.readUInt16LE(i + 26), x = b.readUInt16LE(i + 28), name = b.toString('utf8', i + 30, i + 30 + n), at = i + 30 + n + x; out.set(name, inflateRawSync(b.subarray(at, at + z)).toString('utf8')); i = at + z; } return out; };
const zipped = unzip(fs.readFileSync(Z)), all = [...zipped.values()].join('\n');
ok('export leaves out git and local paths', ![...zipped.keys()].some((k) => k.startsWith('.git')) && !all.includes(SRC) && !all.includes(KB));
ok('export removes sources from public pages only', [...zipped].filter(([k]) => k.startsWith('public/') && k.endsWith('.md')).every(([, t]) => !/^sources:/m.test(t)) && /^sources:/m.test(zipped.get('internal/billing/payment.md')));
ok('export lists pages behind the code', JSON.parse(zipped.get('.shenas/export.json')).affected.includes('internal/billing/payment.md'), zipped.get('.shenas/export.json'));
exp(path.join(tmp, 'out2.zip'));
ok('the same content gives the same zip', fs.readFileSync(Z).equals(fs.readFileSync(path.join(tmp, 'out2.zip'))));
ok('export refuses to write inside the knowledge base', exp(path.join(KB, 'x.zip')).status !== 0);

// a product whose main branch has another name
const UP = path.join(tmp, 'other-origin'), CL = path.join(tmp, 'other-source'), KB3 = path.join(tmp, 'other-knowledge');
fs.mkdirSync(UP); sh(UP, 'git', 'init', '-q', '-b', 'trunk'); write(path.join(UP, 'a.ts'), 'x\n'); sh(UP, 'git', 'add', '-A'); sh(UP, 'git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'a');
sh(tmp, 'git', 'clone', '-q', UP, CL); sh(CL, 'git', 'remote', 'set-url', '--push', 'origin', 'no-push-readonly');
spawnSync('node', [CLI, 'init', KB3, '--name', 'Other', '--source', CL], { encoding: 'utf8' });
r = spawnSync('node', [CLI, 'sync', 'status', '--kb', KB3], { encoding: 'utf8' }); ok('a repository on another main branch can sync', r.status === 0, r.stdout + r.stderr);

console.log(`\n${pass} passed, ${fail} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fail ? 1 : 0);

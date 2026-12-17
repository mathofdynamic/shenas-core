// Analytic charts for LUMA docs: fenced blocks ```chart and ```stats, parsed at build time into a figure that
// carries its data as JSON plus a real <table> (the table view, the screen-reader text and the no-JS fallback).
// site/assets/charts.js draws the interactive SVG (it needs the real width). No third-party code.
// Syntax reference: AUTHORING.md §8.

export const CHART_KINDS = ['chart', 'stats'];
export const CHART_TYPES = ['line', 'area', 'column', 'donut', 'stream', 'bubble'];
const SERIES_TYPES = ['line', 'area', 'column', 'stream'];
const MAX_SERIES = 5; // the validated categorical palette has five slots (styles.css --c1..--c5)
const MAX_ITEMS = { donut: 5, bubble: 14 };
const STAT_TAGS = ['accent', 'good', 'bad', 'warn'];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const faDigits = (s) => String(s).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
const enDigits = (s) => String(s).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/[,٬]/g, '');
const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code dir="ltr">$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
const plain = (s) => String(s).replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1');
export const fmtNum = (v) => faDigits(Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })).replace(/,/g, '٬').replace(/\./g, '٫');

class ChartError extends Error {
  constructor(kind, line, msg) { super(`\`\`\`${kind}, line ${line}: ${msg}`); }
}
function lines(src) {
  return src.split('\n').map((raw, i) => ({ n: i + 1, t: raw.trim() })).filter((l) => l.t && !l.t.startsWith('%%'));
}
function num(kind, l, raw) {
  const t = raw.trim();
  if (t === '-' || t === '—') return null;
  const v = Number(enDigits(t));
  if (!/^[-+]?[\d۰-۹٠-٩.,٫٬]+$/.test(t) || !Number.isFinite(v)) throw new ChartError(kind, l.n, `"${t}" is not a number`);
  return v;
}

/* ------------------------------------------------------------------ chart */

function parseChart(src) {
  const c = { type: '', title: '', unit: '', note: '', stacked: false, x: null, series: [], items: [] };
  const rows = [];
  for (const l of lines(src)) {
    const d = l.t.match(/^(type|title|unit|note|x|stacked)\s*:\s*(.*)$/);
    if (d) {
      const [, k, v] = d;
      if (k === 'type') {
        if (!CHART_TYPES.includes(v.trim())) throw new ChartError('chart', l.n, `unknown type "${v.trim()}"; use one of: ${CHART_TYPES.join(', ')}`);
        c.type = v.trim();
      } else if (k === 'x') c.x = v.split('|').map((s) => s.trim());
      else if (k === 'stacked') c.stacked = /^(yes|true|بله)$/i.test(v.trim());
      else c[k] = v.trim();
      continue;
    }
    const m = l.t.match(/^(.+?)\s*:\s*(.+)$/);
    if (!m) throw new ChartError('chart', l.n, `expected "name: value" or "name: v | v | v"; got "${l.t}"`);
    rows.push({ l, name: m[1].trim(), vals: m[2] });
  }
  if (!c.type) throw new ChartError('chart', 1, `missing "type:"; use one of: ${CHART_TYPES.join(', ')}`);
  if (!c.title) throw new ChartError('chart', 1, 'missing "title:" (say what the chart shows)');
  if (!rows.length) throw new ChartError('chart', 1, 'no data rows');

  if (SERIES_TYPES.includes(c.type)) {
    if (!c.x || c.x.length < 2 || c.x.some((s) => !s)) throw new ChartError('chart', 1, `type ${c.type} needs "x: a | b | c" with at least two labels`);
    if (rows.length > MAX_SERIES) throw new ChartError('chart', rows[MAX_SERIES].l.n, `at most ${MAX_SERIES} series (fold the rest into another chart)`);
    if (c.type === 'stream' && rows.length < 2) throw new ChartError('chart', rows[0].l.n, 'a stream needs at least two series (parts of a whole)');
    for (const r of rows) {
      const values = r.vals.split('|').map((s) => num('chart', r.l, s));
      if (values.length !== c.x.length) throw new ChartError('chart', r.l.n, `"${r.name}" has ${values.length} values but x has ${c.x.length}`);
      if (values.some((v) => v !== null && v < 0)) throw new ChartError('chart', r.l.n, 'negative values are not supported');
      if (values.every((v) => v === null)) throw new ChartError('chart', r.l.n, `"${r.name}" has no values`);
      if (c.type === 'stream' && values.some((v) => v === null)) throw new ChartError('chart', r.l.n, 'a stream needs a value at every x (use 0)');
      c.series.push({ name: r.name, values });
    }
  } else {
    if (c.x) throw new ChartError('chart', 1, `type ${c.type} takes "label: value" rows, not "x:"`);
    if (c.stacked) throw new ChartError('chart', 1, '"stacked" only applies to column');
    const max = MAX_ITEMS[c.type];
    if (rows.length > max) throw new ChartError('chart', rows[max].l.n, `at most ${max} items for ${c.type}`);
    if (c.type === 'donut' && rows.length < 2) throw new ChartError('chart', rows[0].l.n, 'a donut needs at least two parts');
    for (const r of rows) {
      const v = num('chart', r.l, r.vals);
      if (v === null || v <= 0) throw new ChartError('chart', r.l.n, `"${r.name}" needs a positive value`);
      c.items.push({ name: r.name, value: v });
    }
  }
  if (c.stacked && c.type !== 'column') throw new ChartError('chart', 1, '"stacked" only applies to column');
  return c;
}

const TYPE_LABEL = { line: 'نمودار خطی', area: 'نمودار ناحیه‌ای', column: 'نمودار ستونی', donut: 'نمودار سهم', stream: 'نمودار جریانی', bubble: 'نمودار حبابی' };
const TABLE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11zM2.5 6.5h11M2.5 9.5h11M6.5 6.5v6"/></svg>';

function renderChart(src) {
  const c = parseChart(src);
  const unit = c.unit ? ` ${plain(c.unit)}` : '';
  let table, legend = '';
  if (c.series.length) {
    const head = `<tr><th scope="col"></th>${c.series.map((s) => `<th scope="col">${inline(s.name)}</th>`).join('')}</tr>`;
    const body = c.x.map((x, i) => `<tr><th scope="row">${inline(x)}</th>${c.series.map((s) => `<td>${s.values[i] === null ? '—' : fmtNum(s.values[i])}</td>`).join('')}</tr>`).join('');
    table = `<thead>${head}</thead><tbody>${body}</tbody>`;
    if (c.series.length > 1) {
      legend = `<div class="chart-legend">${c.series.map((s, i) => `<button type="button" class="chart-key k-${c.type === 'line' ? 'line' : 'box'}" data-s="${i}" aria-pressed="true" style="--c:var(--c${i + 1})"><i aria-hidden="true"></i><span>${inline(s.name)}</span></button>`).join('')}</div>`;
    }
  } else {
    const total = c.items.reduce((a, b) => a + b.value, 0);
    const share = (v) => `${fmtNum(Math.round((v / total) * 1000) / 10)}٪`;
    table = `<thead><tr><th scope="col"></th><th scope="col">${c.unit ? inline(c.unit) : 'مقدار'}</th>${c.type === 'donut' ? '<th scope="col">سهم</th>' : ''}</tr></thead><tbody>` +
      c.items.map((it) => `<tr><th scope="row">${inline(it.name)}</th><td>${fmtNum(it.value)}</td>${c.type === 'donut' ? `<td>${share(it.value)}</td>` : ''}</tr>`).join('') + '</tbody>';
    if (c.type === 'donut') {
      legend = `<div class="chart-legend is-list">${c.items.map((it, i) => `<button type="button" class="chart-key k-box" data-s="${i}" aria-pressed="true" style="--c:var(--c${i + 1})"><i aria-hidden="true"></i><span>${inline(it.name)}</span><b>${share(it.value)}</b></button>`).join('')}</div>`;
    }
  }
  // the JSON keeps names as plain text; the client inserts them with textContent
  const data = { type: c.type, unit: plain(c.unit), stacked: c.stacked || undefined, x: c.x?.map(plain),
    series: c.series.length ? c.series.map((s) => ({ name: plain(s.name), values: s.values })) : undefined,
    items: c.items.length ? c.items.map((it) => ({ name: plain(it.name), value: it.value })) : undefined };
  const cap = `<figcaption><span class="diagram-kind">${TYPE_LABEL[c.type]}</span><span class="diagram-title">${inline(c.title)}</span>` +
    `${c.unit ? `<span class="chart-unit">${inline(c.unit)}</span>` : ''}<button type="button" class="chart-view" aria-pressed="false" title="نمایش جدول داده‌ها">${TABLE_ICON}<span>جدول</span></button></figcaption>`;
  const note = c.note ? `<p class="diagram-note">${inline(c.note)}</p>` : '';
  return `<figure class="diagram chart chart-${c.type}" data-diagram="chart" data-chart="${esc(JSON.stringify(data))}">${cap}` +
    `<div class="chart-stage"><div class="chart-plot" aria-hidden="true"></div>${legend}</div>` +
    `<div class="chart-table-wrap"><table class="chart-table"><caption class="sr-only">${esc(plain(c.title))}${esc(unit)}</caption>${table}</table></div>${note}</figure>\n`;
}

/* ------------------------------------------------------------------ stats */

function parseStats(src) {
  const s = { title: '', note: '', tiles: [] };
  for (const l of lines(src)) {
    const d = l.t.match(/^(title|note)\s*:\s*(.*)$/);
    if (d) { s[d[1]] = d[2].trim(); continue; }
    const m = l.t.match(/^(.+?)\s*:\s*(.+)$/);
    if (!m) throw new ChartError('stats', l.n, `expected "label: value [unit] | caption {tag}"; got "${l.t}"`);
    let rest = m[2], tag = '';
    const t = rest.match(/^(.*?)\s*\{([^}]*)\}\s*$/);
    if (t) {
      tag = t[2].trim();
      if (!STAT_TAGS.includes(tag)) throw new ChartError('stats', l.n, `unknown tag {${tag}}; allowed: ${STAT_TAGS.join(', ')}`);
      rest = t[1];
    }
    const [valPart, ...capParts] = rest.split('|');
    const vm = valPart.trim().match(/^([-+]?[\d۰-۹٠-٩.,٫٬]+)\s*(.*)$/);
    if (!vm) throw new ChartError('stats', l.n, `the value must start with a number; got "${valPart.trim()}"`);
    const value = Number(enDigits(vm[1]));
    if (!Number.isFinite(value)) throw new ChartError('stats', l.n, `"${vm[1]}" is not a number`);
    s.tiles.push({ label: m[1].trim(), value, suffix: vm[2].trim(), caption: capParts.join('|').trim(), tag });
  }
  if (!s.tiles.length) throw new ChartError('stats', 1, 'no tiles');
  if (s.tiles.length > 6) throw new ChartError('stats', 1, 'at most 6 tiles');
  return s;
}

function renderStats(src) {
  const s = parseStats(src);
  const dec = (v) => (String(v).split('.')[1] || '').length;
  const tiles = s.tiles.map((t, k) => `<div class="stat-tile${t.tag ? ` is-${t.tag}` : ''}" style="--k:${k}">` +
    `<span class="stat-label">${inline(t.label)}</span>` +
    `<span class="stat-value"><b data-to="${t.value}" data-dec="${dec(t.value)}">${fmtNum(t.value)}</b>${t.suffix ? `<small>${inline(t.suffix)}</small>` : ''}</span>` +
    `${t.caption ? `<span class="stat-caption">${inline(t.caption)}</span>` : ''}</div>`).join('');
  const cap = s.title ? `<figcaption><span class="diagram-kind">عددهای کلیدی</span><span class="diagram-title">${inline(s.title)}</span></figcaption>` : '';
  const note = s.note ? `<p class="diagram-note">${inline(s.note)}</p>` : '';
  return `<figure class="diagram stats${s.title ? '' : ' is-bare'}" data-diagram="stats" style="--n:${s.tiles.length === 4 ? 4 : Math.min(s.tiles.length, 3)}">${cap}<div class="stat-grid">${tiles}</div>${note}</figure>\n`;
}

export function renderChartBlock(kind, src) {
  if (kind === 'chart') return renderChart(src);
  if (kind === 'stats') return renderStats(src);
  throw new Error(`unknown chart kind ${kind}`);
}

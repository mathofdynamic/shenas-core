// Diagrams for LUMA docs: fenced blocks ```flow, ```sequence and ```bars, rendered to themed HTML at build time.
// No third-party code. Layout happens here; site/assets/app.js only draws the flow connectors (it can measure
// Persian text, the build cannot). The fenced source stays in the Markdown exports, so agents read it as text.
// Syntax reference: AUTHORING.md §8.

import { CHART_KINDS, renderChartBlock } from './charts.mjs';

export const DIAGRAM_KINDS = ['flow', 'sequence', 'bars', ...CHART_KINDS];

const FLOW_TAGS = ['start', 'end', 'decision', 'good', 'bad', 'warn', 'muted', 'ext', 'data', 'accent'];
const SEQ_TAGS = ['ext', 'data', 'accent', 'muted'];
const BAR_TAGS = ['accent', 'good', 'bad', 'warn', 'muted'];
const ID = '[A-Za-z][\\w-]*';
const RESERVED = new Set(['title', 'note', 'unit']);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const faDigits = (s) => String(s).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
const enDigits = (s) => String(s).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٫]/g, '.').replace(/,/g, '');
/** Labels allow `code` and **bold** only. */
const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code dir="ltr">$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
const plain = (s) => String(s).replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1');

class DiagramError extends Error {
  constructor(kind, line, msg) { super(`\`\`\`${kind}, line ${line}: ${msg}`); }
}

function lines(src) {
  return src.split('\n').map((raw, i) => ({ n: i + 1, t: raw.trim() })).filter((l) => l.t && !l.t.startsWith('%%'));
}
function splitTags(kind, l, text, allowed) {
  const m = text.match(/^(.*?)\s*\{([^}]*)\}\s*$/);
  if (!m) return { text: text.trim(), tags: [] };
  const tags = m[2].split(/[\s,]+/).filter(Boolean);
  for (const t of tags) if (!allowed.includes(t)) throw new DiagramError(kind, l.n, `unknown tag {${t}}; allowed: ${allowed.join(', ')}`);
  return { text: m[1].trim(), tags };
}

/* ------------------------------------------------------------------ flow */

function parseFlow(src) {
  const out = { title: '', nodes: new Map(), edges: [] };
  const pending = [];
  for (const l of lines(src)) {
    if (/^title\s*:/.test(l.t)) { out.title = l.t.replace(/^title\s*:\s*/, ''); continue; }
    if (/-->|->/.test(l.t)) { pending.push(l); continue; }
    const m = l.t.match(new RegExp(`^(${ID})\\s*:\\s*(.+)$`));
    if (!m) throw new DiagramError('flow', l.n, `expected "id: label" or "a -> b"; got "${l.t}"`);
    if (RESERVED.has(m[1])) throw new DiagramError('flow', l.n, `"${m[1]}" is reserved; pick another id`);
    if (out.nodes.has(m[1])) throw new DiagramError('flow', l.n, `node "${m[1]}" defined twice`);
    const { text, tags } = splitTags('flow', l, m[2], FLOW_TAGS);
    out.nodes.set(m[1], { id: m[1], label: text, tags, idx: out.nodes.size });
  }
  for (const l of pending) {
    const em = l.t.match(new RegExp(`^((?:${ID}\\s*(?:-->|->)\\s*)+${ID})\\s*(?::\\s*(.*))?$`));
    if (!em) throw new DiagramError('flow', l.n, `bad edge "${l.t}"; use "a -> b", "a -> b -> c" or "a -> b : label"`);
    const label = (em[2] || '').trim();
    const parts = em[1].split(/\s*(-->|->)\s*/);
    if (label && parts.length > 3) throw new DiagramError('flow', l.n, 'an edge label is only allowed on a single hop (a -> b : label)');
    for (let i = 0; i < parts.length; i += 2) {
      if (!out.nodes.has(parts[i])) throw new DiagramError('flow', l.n, `unknown node "${parts[i]}"; define it first as "${parts[i]}: label"`);
    }
    for (let i = 0; i + 2 < parts.length; i += 2) out.edges.push({ from: parts[i], to: parts[i + 2], dashed: parts[i + 1] === '-->', label });
  }
  if (!out.nodes.size) throw new DiagramError('flow', 1, 'no nodes');
  return out;
}

/** Layered (Sugiyama-style) layout: break cycles, rank by longest path, add dummies, order by barycenter. */
function layoutFlow(g) {
  const ids = [...g.nodes.keys()];
  const out = new Map(ids.map((id) => [id, []]));
  g.edges.forEach((e, i) => out.get(e.from).push(i));
  // 1. back edges by DFS (in declaration order)
  const state = new Map();
  const back = new Set();
  const visit = (u) => {
    state.set(u, 1);
    for (const i of out.get(u)) {
      const v = g.edges[i].to;
      if (state.get(v) === 1) back.add(i);
      else if (!state.get(v)) visit(v);
    }
    state.set(u, 2);
  };
  ids.forEach((id) => { if (!state.get(id)) visit(id); });
  const fwd = g.edges.map((e, i) => i).filter((i) => !back.has(i));
  // 2. ranks: longest path
  const rank = new Map(ids.map((id) => [id, 0]));
  const indeg = new Map(ids.map((id) => [id, 0]));
  fwd.forEach((i) => indeg.set(g.edges[i].to, indeg.get(g.edges[i].to) + 1));
  const queue = ids.filter((id) => !indeg.get(id));
  const topo = [];
  while (queue.length) {
    const u = queue.shift();
    topo.push(u);
    for (const i of fwd.filter((k) => g.edges[k].from === u)) {
      const v = g.edges[i].to;
      rank.set(v, Math.max(rank.get(v), rank.get(u) + 1));
      indeg.set(v, indeg.get(v) - 1);
      if (!indeg.get(v)) queue.push(v);
    }
  }
  // pull side inputs (sources) down next to the first node they feed
  for (const u of topo) {
    const ins = fwd.filter((i) => g.edges[i].to === u);
    const outs = fwd.filter((i) => g.edges[i].from === u);
    if (!ins.length && outs.length) rank.set(u, Math.min(...outs.map((i) => rank.get(g.edges[i].to))) - 1);
  }
  // 3. layers with dummies for long edges
  const maxRank = Math.max(...rank.values());
  const layers = Array.from({ length: maxRank + 1 }, () => []);
  const item = new Map(); // id -> {id, dummy, key}
  ids.forEach((id) => { const it = { id, dummy: false, key: g.nodes.get(id).idx }; item.set(id, it); layers[rank.get(id)].push(it); });
  const segs = []; // [upperId, lowerId]
  const via = new Map(); // edge index -> dummy ids
  let dn = 0;
  for (const i of fwd) {
    const { from, to } = g.edges[i];
    let prev = from;
    const chain = [];
    for (let r = rank.get(from) + 1; r < rank.get(to); r++) {
      const id = `~${dn++}`;
      const it = { id, dummy: true, key: g.nodes.get(from).idx + 0.5 + dn / 1000 };
      item.set(id, it);
      layers[r].push(it);
      chain.push(id);
      segs.push([prev, id]);
      prev = id;
    }
    segs.push([prev, to]);
    via.set(i, chain);
  }
  // 4. ordering: barycenter sweeps
  layers.forEach((L) => L.sort((a, b) => a.key - b.key));
  const pos = new Map();
  const index = () => layers.forEach((L) => L.forEach((it, k) => pos.set(it.id, k)));
  index();
  const ups = new Map(), downs = new Map();
  for (const [a, b] of segs) {
    if (!downs.has(a)) downs.set(a, []); downs.get(a).push(b);
    if (!ups.has(b)) ups.set(b, []); ups.get(b).push(a);
  }
  const sweep = (L, nb) => {
    const bc = new Map(L.map((it) => {
      const n = nb.get(it.id) || [];
      return [it.id, n.length ? n.reduce((s, x) => s + pos.get(x), 0) / n.length : pos.get(it.id)];
    }));
    L.sort((a, b) => bc.get(a.id) - bc.get(b.id) || pos.get(a.id) - pos.get(b.id));
    L.forEach((it, k) => pos.set(it.id, k));
  };
  for (let iter = 0; iter < 6; iter++) {
    for (let r = 1; r < layers.length; r++) sweep(layers[r], ups);
    for (let r = layers.length - 2; r >= 0; r--) sweep(layers[r], downs);
  }
  return { layers, via, back };
}

function renderFlow(src) {
  const g = parseFlow(src);
  const { layers, via, back } = layoutFlow(g);
  const rows = layers.map((L, r) => `<div class="flow-row" style="--r:${r}">${L.map((it) => {
    if (it.dummy) return `<span class="flow-dummy" data-id="${it.id}" aria-hidden="true"></span>`;
    const n = g.nodes.get(it.id);
    const cls = ['flow-node', ...n.tags.map((t) => `is-${t}`)].join(' ');
    return `<div class="${cls}" data-id="${esc(n.id)}"><span>${inline(n.label)}</span></div>`;
  }).join('')}</div>`).join('');
  const edges = g.edges.map((e, i) => ({ f: e.from, t: e.to, v: via.get(i) || [], d: e.dashed ? 1 : 0, b: back.has(i) ? 1 : 0 }));
  const labels = g.edges.map((e, i) => (e.label ? `<span class="flow-elabel" data-e="${i}">${inline(e.label)}</span>` : '')).join('');
  const alt = g.edges.map((e) => `${plain(g.nodes.get(e.from).label)} ← ${plain(g.nodes.get(e.to).label)}${e.label ? ` (${plain(e.label)})` : ''}`);
  const labelled = g.edges.some((e) => e.label) ? ' has-labels' : '';
  return figure('flow', g.title, `<div class="diagram-scroll"><div class="flow-canvas${labelled}">${rows}<svg class="flow-svg" aria-hidden="true"></svg>${labels}</div></div>`,
    alt, ` data-edges="${esc(JSON.stringify(edges))}"`);
}

/* -------------------------------------------------------------- sequence */

function parseSequence(src) {
  const out = { title: '', actors: new Map(), steps: [] };
  for (const l of lines(src)) {
    if (/^title\s*:/.test(l.t)) { out.title = l.t.replace(/^title\s*:\s*/, ''); continue; }
    let m = l.t.match(new RegExp(`^note\\s+(${ID})(?:\\s*,\\s*(${ID}))?\\s*:\\s*(.+)$`));
    if (m) {
      for (const a of [m[1], m[2]].filter(Boolean)) if (!out.actors.has(a)) throw new DiagramError('sequence', l.n, `unknown participant "${a}"`);
      out.steps.push({ note: true, a: m[1], b: m[2] || m[1], label: m[3].trim() });
      continue;
    }
    m = l.t.match(new RegExp(`^(${ID})\\s*(-->|->)\\s*(${ID})\\s*(?::\\s*(.*))?$`));
    if (m) {
      for (const a of [m[1], m[3]]) if (!out.actors.has(a)) throw new DiagramError('sequence', l.n, `unknown participant "${a}"; define it first as "${a}: label"`);
      out.steps.push({ a: m[1], b: m[3], reply: m[2] === '-->', label: (m[4] || '').trim() });
      continue;
    }
    m = l.t.match(new RegExp(`^(${ID})\\s*:\\s*(.+)$`));
    if (!m) throw new DiagramError('sequence', l.n, `expected "id: label", "a -> b: message" or "note a: text"; got "${l.t}"`);
    if (RESERVED.has(m[1])) throw new DiagramError('sequence', l.n, `"${m[1]}" is reserved; pick another id`);
    if (out.steps.length) throw new DiagramError('sequence', l.n, 'define all participants before the first message');
    const { text, tags } = splitTags('sequence', l, m[2], SEQ_TAGS);
    out.actors.set(m[1], { label: text, tags, col: out.actors.size + 1 });
  }
  if (out.actors.size < 2) throw new DiagramError('sequence', 1, 'needs at least two participants');
  if (!out.steps.length) throw new DiagramError('sequence', 1, 'no messages');
  return out;
}

function renderSequence(src) {
  const g = parseSequence(src);
  const n = g.actors.size;
  const total = g.steps.length;
  const cells = [];
  for (const [, a] of g.actors) {
    cells.push(`<div class="seq-actor${a.tags.map((t) => ` is-${t}`).join('')}" style="grid-column:${a.col};grid-row:1"><span>${inline(a.label)}</span></div>`);
    cells.push(`<div class="seq-life" style="grid-column:${a.col};grid-row:2/${total + 2}" aria-hidden="true"></div>`);
  }
  let num = 0;
  const alt = [];
  g.steps.forEach((s, k) => {
    const ca = g.actors.get(s.a).col, cb = g.actors.get(s.b).col;
    const lo = Math.min(ca, cb), hi = Math.max(ca, cb);
    const style = `grid-column:${lo}/${hi + 1};grid-row:${k + 2};--span:${hi - lo + 1};--k:${k}`;
    if (s.note) {
      cells.push(`<div class="seq-note${hi > lo ? ' is-wide' : ''}" style="${style}"><span>${inline(s.label)}</span></div>`);
      alt.push(`یادداشت: ${plain(s.label)}`);
      return;
    }
    num++;
    const dir = ca === cb ? 'is-self' : ca < cb ? 'to-end' : 'to-start';
    cells.push(`<div class="seq-msg ${dir}${s.reply ? ' is-reply' : ''}" style="${style}"><span class="seq-label"><b>${faDigits(num)}</b>${inline(s.label)}</span><i class="seq-line" aria-hidden="true"></i></div>`);
    alt.push(`${faDigits(num)}. ${plain(g.actors.get(s.a).label)} ← ${plain(g.actors.get(s.b).label)}${s.label ? `: ${plain(s.label)}` : ''}`);
  });
  return figure('sequence', g.title,
    `<div class="diagram-scroll"><div class="seq-grid" style="--n:${n};grid-template-columns:repeat(${n},minmax(128px,1fr))">${cells.join('')}</div></div>`, alt);
}

/* ------------------------------------------------------------------ bars */

function parseBars(src) {
  const out = { title: '', unit: '', note: '', rows: [] };
  for (const l of lines(src)) {
    const d = l.t.match(/^(title|unit|note)\s*:\s*(.*)$/);
    if (d) { out[d[1]] = d[2].trim(); continue; }
    const m = l.t.match(/^(.+?)\s*:\s*([-\d۰-۹.,٫]+)\s*(\{[^}]*\})?$/);
    if (!m) throw new DiagramError('bars', l.n, `expected "label: number"; got "${l.t}"`);
    const v = Number(enDigits(m[2]));
    if (!Number.isFinite(v) || v < 0) throw new DiagramError('bars', l.n, `"${m[2]}" is not a non-negative number`);
    const { tags } = splitTags('bars', l, `x ${m[3] || ''}`, BAR_TAGS);
    out.rows.push({ label: m[1].trim(), v, tags });
  }
  if (!out.rows.length) throw new DiagramError('bars', 1, 'no rows');
  return out;
}

function renderBars(src) {
  const g = parseBars(src);
  const max = Math.max(...g.rows.map((r) => r.v)) || 1;
  const fmt = (v) => faDigits(v.toLocaleString('en-US', { maximumFractionDigits: 2 })).replace(/,/g, '٬').replace(/\./g, '٫');
  const unit = g.unit ? ` ${inline(g.unit)}` : '';
  const rows = g.rows.map((r, k) => `<div class="bar-row${r.tags.map((t) => ` is-${t}`).join('')}" style="--k:${k}">` +
    `<span class="bar-label">${inline(r.label)}</span><span class="bar-track"><i style="--v:${(r.v / max).toFixed(4)}"></i></span>` +
    `<span class="bar-val">${fmt(r.v)}${unit}</span></div>`).join('');
  const note = g.note ? `<p class="diagram-note">${inline(g.note)}</p>` : '';
  return figure('bars', g.title, `<div class="bars-body">${rows}</div>${note}`, g.rows.map((r) => `${plain(r.label)}: ${fmt(r.v)}${g.unit ? ` ${plain(g.unit)}` : ''}`));
}

/* ---------------------------------------------------------------- shared */

const KIND_LABEL = { flow: 'نمودار جریان', sequence: 'نمودار توالی', bars: 'نمودار مقایسه' };

function figure(kind, title, body, alt, attrs = '') {
  const cap = `<figcaption><span class="diagram-kind">${KIND_LABEL[kind]}</span>${title ? `<span class="diagram-title">${inline(title)}</span>` : ''}</figcaption>`;
  const sr = `<ul class="sr-only">${alt.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`;
  return `<figure class="diagram diagram-${kind}" data-diagram="${kind}"${attrs}>${cap}${body}${sr}</figure>\n`;
}

/** Render a fenced diagram block. Throws a DiagramError (with line number) on invalid syntax. */
export function renderDiagram(kind, src) {
  if (kind === 'flow') return renderFlow(src);
  if (kind === 'sequence') return renderSequence(src);
  if (kind === 'bars') return renderBars(src);
  if (CHART_KINDS.includes(kind)) return renderChartBlock(kind, src);
  throw new Error(`unknown diagram kind ${kind}`);
}

/** Validate every diagram block in a markdown body. Returns a list of error messages. */
export function checkDiagrams(body) {
  const errors = [];
  const re = new RegExp(`^(\`\`\`|~~~)[ \\t]*(${DIAGRAM_KINDS.join('|')})[ \\t]*\\n([\\s\\S]*?)\\n\\1[ \\t]*$`, 'gm');
  let m;
  while ((m = re.exec(body))) {
    try { renderDiagram(m[2], m[3]); } catch (e) { errors.push(e.message); }
  }
  return errors;
}

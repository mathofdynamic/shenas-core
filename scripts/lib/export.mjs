// The bundle a Shenas platform accepts: a plain zip of the knowledge base, made safe to hand over.
// Left out: git history, README, unfinished fact-check runs, the local source path, and `sources` of public pages.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { loadKb, writeJson, readJson, git, resolveCommit, matchesAny, today } from './kb.mjs';
import { generateAll } from './gen.mjs';

const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (b) => { let c = ~0; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

/** Minimal zip writer. Fixed timestamps, so the same content always gives the same file. */
export function zip(entries) {
  const parts = [], dir = []; let at = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name), z = deflateRawSync(data), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc32(data), 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, z); dir.push(c, n); at += 30 + n.length + z.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}

/** Pages whose source files changed after the page was written, up to the newest commit the clone already has. */
export function freshness(kb, src) {
  if (!src?.available) return { behind: null, affected: [] };
  const to = resolveCommit(src, `origin/${src.branch}`) || resolveCommit(src, 'HEAD'), from = resolveCommit(src, kb.state.last_synced_commit);
  if (!to || !from) return { behind: null, affected: [] };
  const behind = Number(git(src, ['rev-list', '--count', '--no-merges', `${from}..${to}`]).trim());
  const changed = behind ? git(src, ['diff', '--name-only', from, to]).trim().split('\n').filter(Boolean) : [];
  return { behind, head: to, affected: kb.pages.filter((p) => Array.isArray(p.data.sources) && changed.some((f) => matchesAny(f, p.data.sources))).map((p) => p.rel) };
}

export function exportBundle(kb, src, out) {
  const fresh = freshness(kb, src), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shenas-export-'));
  try {
    for (const rel of kb.files) {
      if (['README.md', '.gitignore', '.gitattributes'].includes(rel) || rel.endsWith('.gitkeep')) continue;
      if (rel.startsWith('.shenas/') && !/^\.shenas\/(?:state\.json|manifest\.json|factcheck\/[^/]+\.json)$/.test(rel)) continue;
      if (rel.startsWith('.shenas/factcheck/')) { try { if (!readJson(path.join(kb.root, rel)).closed) continue; } catch { continue; } }
      const to = path.join(tmp, rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(kb.root, rel), to);
    }
    const cfg = readJson(path.join(tmp, 'shenas.json')); if (cfg.source) delete cfg.source.path; writeJson(path.join(tmp, 'shenas.json'), cfg);
    for (const p of kb.pages) if (p.audience === 'public') {
      const f = path.join(tmp, p.rel), text = fs.readFileSync(f, 'utf8');
      fs.writeFileSync(f, text.replace(/^(---\r?\n[\s\S]*?)^sources:[^\n]*\n(?:[ \t]+-[^\n]*\n)*/m, '$1'));
    }
    writeJson(path.join(tmp, '.shenas', 'export.json'), { format: 1, exported_at: today(), public_sources_removed: true, commits_behind: fresh.behind, source_head: fresh.head ?? null, affected: fresh.affected });
    for (const [rel, content] of generateAll(loadKb(tmp))) { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); }
    const files = loadKb(tmp).files.sort(), data = zip(files.map((rel) => [rel, fs.readFileSync(path.join(tmp, rel))]));
    fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, data);
    return { files: files.length, bytes: data.length, behind: fresh.behind, affected: fresh.affected.length };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

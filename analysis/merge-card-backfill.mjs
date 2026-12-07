#!/usr/bin/env node
// 补卡合并——把代理产出的五区补丁文件合并进 plugin/data/books/<书id>/book.json。
// 设计稿之外的铁律（2026-12-07）：先全量校验、全部合法才写入（一份坏补丁就一份都不写）；
// 只动目标人物的 stages / relationships / timeline / persona / evidence 五个字段；输出只打计数与 ASCII id。
// 用法：node analysis/merge-card-backfill.mjs <patch.json> [<patch.json> …] [--dry]
// 退出码：0 成功（含 --dry）；1 有补丁不合法；2 用法错误。
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const files = args.filter(a => !a.startsWith('--'));
if (!files.length) { console.error('usage: node merge-card-backfill.mjs <patch.json>… [--dry]'); process.exit(2); }

const ENUM_REL = new Set(['ally', 'child', 'foe', 'master', 'parent', 'sibling', 'spouse']);
const SECTION_KEYS = {
  stages: ['id', 'title', 'chapterStart', 'chapterEnd', 'situation', 'cultivationAt', 'visual', 'spoiler'],
  relationships: ['name', 'relation', 'relationType'],
  timeline: ['chapter', 'event'],
};
const PERSONA_KEYS = ['appearance', 'personality', 'motivation', 'arc'];

const problems = [];
const patches = [];
for (const f of files) {
  let p;
  try { p = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { problems.push(`${path.basename(f)}: parse ${e.message}`); continue; }
  if (typeof p.id !== 'string' || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(p.id)) problems.push(`${path.basename(f)}: bad id`);
  const bad = (msg) => problems.push(`${path.basename(f)}: ${msg}`);
  for (const sec of ['stages', 'relationships', 'timeline', 'evidence']) {
    if (p[sec] !== undefined && !Array.isArray(p[sec])) bad(`${sec} not array`);
  }
  for (const st of p.stages || []) {
    const missing = SECTION_KEYS.stages.filter(k => st[k] === undefined);
    if (missing.length) bad(`stages item missing ${missing.join(',')}`);
    if (typeof st.spoiler !== 'boolean') bad('stages spoiler must be boolean');
    for (const k of ['chapterStart', 'chapterEnd']) if (!Number.isInteger(st[k])) bad(`stages ${k} must be int`);
  }
  for (const r of p.relationships || []) {
    const missing = SECTION_KEYS.relationships.filter(k => r[k] === undefined);
    if (missing.length) bad(`relationship missing ${missing.join(',')}`);
    if (r.id !== undefined && r.id !== null && typeof r.id !== 'string') bad('relationship id must be string');
    if (!ENUM_REL.has(r.relationType)) bad(`relationship relationType "${r.relationType}" not in enum`);
  }
  for (const t of p.timeline || []) {
    if (!Number.isInteger(t.chapter)) bad('timeline chapter must be int');
    if (typeof t.event !== 'string' || !t.event) bad('timeline event must be non-empty string');
  }
  if (p.persona !== undefined && p.persona !== null) {
    if (Array.isArray(p.persona) || typeof p.persona !== 'object') bad('persona must be object or null');
    const missing = PERSONA_KEYS.filter(k => p.persona[k] === undefined);
    if (missing.length) bad(`persona missing ${missing.join(',')}`);
  }
  if (p.evidence !== undefined) {
    for (const q of p.evidence) if (typeof q !== 'string' || !q.trim()) bad('evidence items must be non-empty strings');
  }
  patches.push({ file: f, patch: p });
}
if (problems.length) {
  console.log(`INVALID patches: ${problems.length} problem(s)`);
  for (const s of problems) console.log('  - ' + s);
  process.exit(1);
}

// load books, index by id
const byBook = new Map();
for (const { file, patch } of patches) {
  // find which book has this character: search all book.json files
  if (!byBook.size) {
    for (const bj of fs.readdirSync('plugin/data/books')) {
      const dir = path.join('plugin/data/books', bj);
      if (!fs.existsSync(path.join(dir, 'book.json'))) continue;
      const data = JSON.parse(fs.readFileSync(path.join(dir, 'book.json'), 'utf8'));
      byBook.set(bj, data);
    }
  }
}
const idx = new Map(); // charId -> {data, char}
for (const [bj, data] of byBook) for (const c of data.characters) idx.set(c.id, { data, char: c, bj });

let applied = 0;
const report = [];
for (const { file, patch } of patches) {
  const hit = idx.get(patch.id);
  if (!hit) { console.log(`INVALID: ${path.basename(file)} — character not found: ${patch.id}`); process.exit(1); }
  const secCounts = [];
  for (const sec of ['stages', 'relationships', 'timeline', 'evidence']) {
    if (patch[sec] !== undefined) { hit.char[sec] = patch[sec]; secCounts.push(`${sec}=${patch[sec].length}`); }
  }
  if (patch.persona !== undefined) { hit.char.persona = patch.persona; secCounts.push('persona=yes'); }
  report.push(`  ${patch.id} (${hit.bj}): ${secCounts.join(', ')}`);
  applied++;
}
if (dry) {
  console.log(`DRY RUN — ${applied} patch(es) valid, nothing written`);
  for (const l of report) console.log(l);
  process.exit(0);
}
const written = new Set();
for (const { patch } of patches) { const hit = idx.get(patch.id); written.add(hit.bj); }
for (const bj of written) {
  const data = byBook.get(bj);
  data.updatedAt = new Date().toISOString().slice(0, 10);   // 书级校验要求 YYYY-MM-DD（tests/data-schema）
  fs.writeFileSync(path.join('plugin/data/books', bj, 'book.json'), JSON.stringify(data, null, 1) + '\n');
}
console.log(`merged ${applied} patch(es) into ${written.size} book file(s)`);
for (const l of report) console.log(l);

#!/usr/bin/env node
// 跨书角色 id 去重（2026-12-01）
// 背景：plugin/data/<book>.json 的 characters[].id 是全局主键——立绘 PNG / images.json / prompts.json / archives.json 全部按 id 存，
//       前端按 id 取图（api.js: imgSet.has(cid)）不校验书归属。不同书的拼音 id 撞车 → A 书角色卡显示 B 书立绘与提示词；
//       立绘管线同样按 id 存文件，给撞车 id 出图会直接覆盖另一方的三件套。
// 规则：每组撞车只保留一方用原 id，其余改为 <id>2 / <id>3 …，并同步改本书内的 relationships[].id 引用。
//       保留优先级：① 三件套文本（archives.json / prompts.json / prompts/<id>.prompt.txt）里出现其名字的一方（=已有立绘者）
//                   ② 提及数高者 ③ index.json 中书序靠前者
// 用法：node analysis/resolve-id-collisions.mjs --dry   只报告不改
//       node analysis/resolve-id-collisions.mjs         改 plugin/data/*.json 并写 analysis/id-collisions-resolved.json
//       改完须跑：node analysis/sync-data.mjs → plugin-src 下 vite build → npm test → node analysis/立绘成品/audit.mjs
// 时机：每次 build-<book>.mjs 重建书目后、给任何新角色出立绘前（audit.mjs 有同口径的阻断检查）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'plugin', 'data');
const KIT = path.join(ROOT, 'analysis', '立绘成品', 'prompts');
const DRY = process.argv.includes('--dry');

const files = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8')).map(p => path.basename(p));
const books = files.map(file => {
  const raw = fs.readFileSync(path.join(DATA, file), 'utf8');
  const data = JSON.parse(raw);
  if (JSON.stringify(data) !== raw) { console.error(`✗ ${file} 不是紧凑单行 JSON，脚本会改动格式，已中止`); process.exit(1); }
  return { file, data, raw };
});
const archives = JSON.parse(fs.readFileSync(path.join(DATA, 'archives.json'), 'utf8'));
const prompts = JSON.parse(fs.readFileSync(path.join(DATA, 'prompts.json'), 'utf8'));
// 三件套文本：档案与提示词正文通常不写人名，清单首行「# <人名> · …」才是可靠的归属证据
const kitText = id => {
  let t = (archives[id] || '') + '\n' + (prompts[id] || '');
  for (const ext of ['prompt.txt', 'checklist.md']) {
    const f = path.join(KIT, `${id}.${ext}`);
    if (fs.existsSync(f)) t += '\n' + (ext === 'checklist.md' ? fs.readFileSync(f, 'utf8').split('\n').slice(0, 2).join('\n') : fs.readFileSync(f, 'utf8').slice(0, 200));
  }
  return t;
};

// 1) 分组
const groups = new Map();
const allIds = new Set();
books.forEach((b, bi) => b.data.characters.forEach((c, ci) => {
  allIds.add(c.id);
  if (!groups.has(c.id)) groups.set(c.id, []);
  groups.get(c.id).push({ bi, ci, c });
}));

// 2) 逐组裁定
const plan = [];   // { id, keep:{file,name}, rename:[{file,ci,from,to,name,refs}] }
for (const [id, members] of groups) {
  if (members.length < 2) continue;
  const kit = kitText(id);
  const hasKit = kit.trim() ? members.filter(m => kit.includes(m.c.name)) : [];
  const score = m => (hasKit.length === 1 && hasKit[0] === m ? 1e9 : 0) + (m.c.mentions || 0);
  const sorted = [...members].sort((a, b) => score(b) - score(a) || a.bi - b.bi);
  const keep = sorted[0];
  const item = { id, keep: { file: books[keep.bi].file, name: keep.c.name }, rename: [] };
  for (const m of sorted.slice(1)) {
    let n = 2, to;
    do { to = `${id}${n++}`; } while (allIds.has(to));
    allIds.add(to);
    item.rename.push({ bi: m.bi, ci: m.ci, from: id, to, name: m.c.name });
  }
  plan.push(item);
}

if (!plan.length) { console.log('✓ 无跨书 id 撞车'); process.exit(0); }

// 3) 报告
console.log(`跨书 id 撞车 ${plan.length} 组：`);
for (const it of plan) {
  console.log(`  ${it.id}  保留 → ${it.keep.file.replace('.json', '')}·${it.keep.name}`);
  for (const r of it.rename) console.log(`      改名 → ${r.to.padEnd(it.id.length + 1)} ${books[r.bi].file.replace('.json', '')}·${r.name}`);
}

if (DRY) { console.log('\n（--dry：未改动任何文件）'); process.exit(0); }

// 4) 应用：改 id + 同步本书 relationships 引用
const log = {};
for (const it of plan) for (const r of it.rename) {
  const b = books[r.bi];
  const chars = b.data.characters;
  let refs = 0;
  for (const o of chars) for (const rel of (o.relationships || [])) if (rel && rel.id === r.from) { rel.id = r.to; refs++; }
  chars[r.ci].id = r.to;
  log[r.from] = log[r.from] || { keptBy: it.keep };
  (log[r.from].renamed = log[r.from].renamed || []).push({ book: b.data.id, name: r.name, newId: r.to, relationshipRefsUpdated: refs });
}
const touched = new Set(plan.flatMap(it => it.rename.map(r => r.bi)));
for (const bi of touched) fs.writeFileSync(path.join(DATA, books[bi].file), JSON.stringify(books[bi].data));
fs.writeFileSync(path.join(ROOT, 'analysis', 'id-collisions-resolved.json'), JSON.stringify(log, null, 1) + '\n');

// 5) 自检：重读全库，不得再有撞车；关系引用不得悬空
const seen = new Map(), dangling = [];
for (const file of files) {
  const d = JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8'));
  const local = new Set(d.characters.map(c => c.id));
  for (const c of d.characters) {
    if (!seen.has(c.id)) seen.set(c.id, []);
    seen.get(c.id).push(file);
    for (const rel of (c.relationships || [])) if (rel && rel.id && !local.has(rel.id)) dangling.push(`${file}:${c.id}→${rel.id}`);
  }
}
const still = [...seen].filter(([, v]) => v.length > 1);
const bad = dangling.filter(x => { const [f, , t] = x.split(/[:→]/); return plan.some(it => it.rename.some(r => books[r.bi].file === f && r.to === t)); });
if (still.length) { console.error('✗ 仍有撞车：', still.map(([id, v]) => `${id}→${v.join('/')}`).join('；')); process.exit(1); }
if (bad.length) { console.error('✗ 改名后出现悬空关系引用：', bad.join('；')); process.exit(1); }
console.log(`\n✓ 已改 ${touched.size} 个书目文件、${plan.reduce((n, it) => n + it.rename.length, 0)} 个角色 id；复查无撞车、改名项无悬空引用`);
console.log(`  （全库原有悬空关系引用 ${dangling.length - bad.length} 处，与本次无关，未处理）`);

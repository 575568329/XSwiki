// 批内固定项查重——「档案固定句绕过轮换查重」的口子闸。
// 轮换槽自带批内避让与频次降权（engine 的 meta.json 避让、least-used、同批不重样），
// 但 attireFixed／sceneFixed／postureFixed 这些钉死项不在其管辖内：同一积木／同一固定句
// 被同批两人钉死就是撞款（2026-12-07 白绒鹿皮靴同钉两人案）。排程后、出配方前跑本工具。
//
// 用法：node check-batch-dup.mjs <书id/人物id> [<书id/人物id> …] [--allow <词,词>] [--json]
//       node check-batch-dup.mjs --sheets <sheet.json,sheet.json> [--allow <词,词>] [--json]
// 三类检查（同一批内）：
//   撞件——同一 blockId 被两人以上钉死（attireFixed[].blockId、postureFixed.heldBlockId）
//   撞句——同一 type 固定句（去标点归一、≥4 字）被两人以上钉死（含 signatureItems）
//   撞锚——本书设计锁专属锚词（costume/scene/motif）出现在两人以上的固定句文本里
// 确需同款的（同门制式、双生、一图双用对）用 --allow 登记豁免词，豁免在输出里留痕。
// 退出码：0 无撞款；1 有撞款（未豁免）；2 用法错误。
import path from 'node:path';
import { fs, path as _p, exists, readJSON, parseTarget, charDir, bookTitle } from './lib/layout.mjs';

const usage = () => console.error(`用法: node check-batch-dup.mjs <书id/人物id> […] [--allow <词,词>] [--json]
       node check-batch-dup.mjs --sheets <f1.json,f2.json> […] [--allow <词,词>] [--json]`);

const argv = process.argv.slice(2);
let json = false;
const allow = new Set();
const targets = [];
const sheetFiles = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') json = true;
  else if (a === '--allow') { for (const t of (argv[++i] || '').split(/[,，]+/)) if (t.trim()) allow.add(t.trim()); }
  else if (a === '--sheets') { for (const f of (argv[++i] || '').split(/[,，]+/)) if (f.trim()) sheetFiles.push(f.trim()); }
  else if (a.startsWith('--')) { console.error(`✗ 未知参数：${a}`); usage(); process.exit(2); }
  else targets.push(a);
}
if (!targets.length && !sheetFiles.length) { usage(); process.exit(2); }

// 读设计锁（撞锚检查用：costume/scene/motif 三族锚词）
const LOCK = readJSON(path.join(_p.resolve(import.meta.dirname, '..'), '..', 'skills', 'dbst', 'books', 'design-lock.json')) || { books: {} };
const anchorsOf = bid => {
  const L = LOCK.books?.[bid];
  if (!L) return [];
  return [...(L.anchors?.costume || []), ...(L.anchors?.scene || []), ...(L.anchors?.motif || [])];
};

const norm = s => String(s || '').replace(/[，。；、！？：·「」『』""''()\[\]（）\s\-—]/g, '');

function sheetText(sh) {
  // 收集固定句文本池：type 固定句、signatureItems、场景 place/action、姿势四轴
  const parts = [];
  for (const a of sh.attireFixed || []) if (a.type) parts.push(String(a.type));
  for (const s of sh.identity?.signatureItems || []) parts.push(String(s));
  for (const s of sh.sceneFixed || []) { if (s.place) parts.push(String(s.place)); if (s.action) parts.push(String(s.action)); }
  const pf = sh.postureFixed || {};
  for (const k of ['facing', 'legs', 'hands', 'gaze']) if (pf[k]) parts.push(String(pf[k]));
  if (pf.held) parts.push(String(pf.held));
  return parts;
}

function fixedBlocks(sh) {
  const out = [];
  for (const a of sh.attireFixed || []) if (a.blockId) out.push(String(a.blockId));
  if (sh.postureFixed?.heldBlockId) out.push(String(sh.postureFixed.heldBlockId));
  return out;
}

// 组装人员清单：{key, bid, sheet}
const persons = [];
for (const t of targets) {
  let bid, cid;
  try { ({ bid, cid } = parseTarget(t)); } catch { console.error(`✗ 目标写法不对：${t}（书id/人物id）`); process.exit(2); }
  const f = path.join(charDir(bid, cid), 'sheet.json');
  if (!exists(f)) { console.error(`✗ ${t} 没有 sheet.json（先建档转写）`); process.exit(2); }
  const sh = readJSON(f);
  persons.push({ key: `${bid}/${cid}`, bid, sheet: sh });
}
for (const f of sheetFiles) {
  if (!fs.existsSync(f)) { console.error(`✗ 找不到文件：${f}`); process.exit(2); }
  const sh = JSON.parse(fs.readFileSync(f, 'utf-8'));
  persons.push({ key: sh.id || f, bid: sh.book || '?', sheet: sh });
}
// 同一人写两遍去重
const seen = new Set();
const uniq = persons.filter(p => (seen.has(p.key) ? false : (seen.add(p.key), true)));

const hit = (s, allowSet) => allowSet.has(norm(s)) || [...allowSet].some(w => norm(s).includes(norm(w)));
const allowed = s => [...allow].some(w => {
  const nw = norm(w);
  return nw && (norm(s).includes(nw) || nw.includes(norm(s)));
});

const dupBlocks = new Map();   // blockId -> [persons]
const sentPool = [];           // {s, who, raw}——撞句用包含判定（后缀不同的同款句也要抓）
const dupAnch = new Map();     // 锚词 -> [persons]

for (const p of uniq) {
  for (const b of fixedBlocks(p.sheet)) {
    if (allowed(b)) continue;
    (dupBlocks.get(b) || dupBlocks.set(b, []).get(b)).push(p.key);
  }
  for (const raw of sheetText(p.sheet)) {
    const s = norm(raw);
    if (s.length >= 4 && !allowed(raw)) sentPool.push({ s, who: p.key, raw });
  }
  const terms = anchorsOf(p.bid);
  const joined = norm(sheetText(p.sheet).join(''));
  for (const t of terms) {
    const nt = norm(t);
    if (nt && joined.includes(nt) && !allowed(t)) {
      (dupAnch.get(t) || dupAnch.set(t, []).get(t)).push(p.key);
    }
  }
}

// 撞句：归一后一句包含另一句（同款件、只差零星后缀）即算
const sentHits = new Map();    // 代表句（短的那句）-> {who:Set, raws:[]}
for (const a of sentPool) for (const b of sentPool) {
  if (a.who === b.who || a.s === b.s) continue;
  const [shorter, longer] = a.s.length <= b.s.length ? [a, b] : [b, a];
  if (!longer.s.includes(shorter.s)) continue;
  const rec = sentHits.get(shorter.s) || sentHits.set(shorter.s, { who: new Set(), raws: [] }).get(shorter.s);
  rec.who.add(a.who);
  rec.who.add(b.who);
  for (const r of [shorter.raw, longer.raw]) if (!rec.raws.includes(r)) rec.raws.push(r);
}
const collisions = {
  block: [...dupBlocks.entries()].filter(([, v]) => v.length > 1),
  sentence: [...sentHits.entries()].map(([k, v]) => [k, [...v.who].map(w => ({ who: w, raw: v.raws.find(r => norm(r) === k) || v.raws[0] }))]),
  anchor: [...dupAnch.entries()].filter(([, v]) => v.length > 1),
};

if (json) {
  console.log(JSON.stringify({ persons: uniq.length, allow: [...allow], collisions }, null, 1));
} else {
  console.log(`=== 批内固定项查重（${uniq.length} 人${allow.size ? `；豁免 ${allow.size} 词` : ''}）===`);
  const label = { block: '撞件（同一积木钉给多人）', sentence: '撞句（同一固定句钉给多人）', anchor: '撞锚（本书专属锚词出现在多人固定句）' };
  let bad = 0;
  for (const k of ['block', 'sentence', 'anchor']) {
    if (!collisions[k].length) continue;
    bad += collisions[k].length;
    console.log(`\n✗ ${label[k]}`);
    for (const [term, who] of collisions[k]) {
      const names = k === 'sentence' ? who.map(x => `${x.who}「${x.raw.slice(0, 24)}…」`).join('；') : who.join('、');
      console.log(`  - ${term}：${names}`);
    }
  }
  if (!bad) console.log('✓ 无撞款');
  else console.log(`\n共 ${bad} 处撞款：改由各自原文事实重写、或换不同专属锚件；确需同款（同门制式/双生/一图双用）用 --allow <词> 登记豁免。`);
}
process.exit(Object.values(collisions).some(v => v.length) ? 1 : 0);

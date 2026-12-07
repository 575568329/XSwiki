// 吸收 xianzu-wiki 的结构化关系边（parent / spouse / master / sibling），写进两端人物都在我库的 relationships
// 方向（2026-12-07 核实并订正；规则在 wiki-rels-plan.mjs）：
//   parent 边 from 是父母、to 是儿女；master 边 from 是师父、to 是徒弟；spouse / sibling 对称。
//   此前本脚本把 parent、master 两类写反了，存量数据由 fix-wiki-rels-direction.mjs 订正。
// 去重：同一张卡上指向同一个人的同一种关系不重复写（「叔祖父」与「师父」这类不同关系可以并存）；
//   配偶／兄弟姐妹这两类说明力弱的边，卡上已有指向对方的任何条目就不写
// 同时给没有 relationType 的关系按关键词回填
// 用法：node analysis/merge-wiki-rels.mjs [--dry]      （--dry 只报告不落盘）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexNames, wikiEdges, symmetricPlan, parentPlan, masterPlan, applyOp } from './wiki-rels-plan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRY = process.argv.includes('--dry');
const wiki = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'reference-xianzu-wiki', 'frontend', 'public', 'data.json'), 'utf8'));
const FILE = path.join(__dirname, '..', 'plugin', 'data', 'books', 'xuanjianxianzu', 'book.json');
const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const edges = wikiEdges(wiki, indexNames(d));
let added = 0, skipped = 0;
const lines = [];
const apply = o => { const r = applyOp(o); if (r.added) { added++; lines.push(`${o.card.name} + ${o.entry.name}：${o.entry.relation}`); } else skipped++; };
[symmetricPlan(edges), parentPlan(edges), masterPlan(edges)].forEach(p => { p.ops.forEach(apply); p.notes.forEach(n => lines.push('· ' + n)); });

// relationType 回填: 既有关系按关键词分类（父子/夫妻/师徒/敌对）
const KW = [
  ['sibling', /(兄|弟|姐|妹|堂兄|堂弟|族兄|族弟)/],
  ['parent', /(父|母|大父|祖父|外祖)/],
  ['spouse', /(妻|夫|道侣|双修|妾)/],
  ['master', /(师|徒|弟子)/],
  ['foe', /(敌|仇|对手|斩杀|杀死)/],
];
for (const c of d.characters) {
  for (const r of c.relationships || []) {
    if (r.relationType) continue;
    for (const [t, re] of KW) if (re.test(r.relation)) { r.relationType = t; break; }
    if (!r.relationType) r.relationType = 'ally';
  }
}

console.log(lines.join('\n'));
console.log(`wiki 关系吸收: 两端都在库里 ${edges.length} 条边 → 新写 ${added} 条（已有同类条目跳过 ${skipped} 条）${DRY ? '（--dry：没有落盘）' : ''}`);
if (!DRY) { fs.writeFileSync(FILE, JSON.stringify(d)); console.log('已落盘 ' + FILE); }

// 订正 wiki 关系边的方向（2026-12-07，一次性）
// 起因：merge-wiki-rels.mjs 当初吸收 xianzu-wiki 关系边时，把两类有向边写反了——
//   wiki 的 parent 边是「from 是父母、to 是儿女」，master 边是「from 是师父、to 是徒弟」，
//   脚本却按相反方向写在了 from 的卡上（家长卡上出现「某某：父亲」，师父卡上出现「某某：师父」）。
// 做法：以 wiki 原始边为准重新落位（规则在 wiki-rels-plan.mjs，与吸收脚本共用）——
//   删掉写反的那条，把「父亲／母亲」「师父」写到儿女／徒弟卡上，家长／师父卡上补儿女／徒弟一侧。
//   几处不是机械翻转：同一个儿女有多条父亲边时，拿不准的写成「父子之说系推断」「父子存疑」；
//   过继的写「过继父」；role 未定的按注写「高祖」「疑为父祖」「疑为父子」。
// 另订正一处建库时写错的条目：李木田卡上「柳林云：母亲」应为妻子（本人小传记柳林云为「李木田之妻」，
//   wiki 记两人为夫妻；不改的话族谱图里她会同时是木田的母亲和儿子们的母亲）。
// 再删两条 wiki 自己写岔的配偶边（做族谱图谱时发现，规则见 wiki-rels-plan.mjs 的 spouseConflicts）：
//   「李渊平 — 任屏儿」（她是李渊平之兄长湖的妻子、玄宣的母亲）、「萧久庆 — 李清晓」（李清晓嫁的是萧久庆之子）。
// 用法：node analysis/fix-wiki-rels-direction.mjs [--dry]     （只动玄鉴仙族一本；--dry 只报告不落盘；
//       逐条记录写在 _tmp/probes/project-design-review/fix-wiki-rels.log）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexNames, wikiEdges, spouseConflicts, symmetricPlan, parentPlan, masterPlan, applyOp, put, rels, DIRECT, TAGGED } from './wiki-rels-plan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRY = process.argv.includes('--dry');
const wiki = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'reference-xianzu-wiki', 'frontend', 'public', 'data.json'), 'utf8'));
const FILE = path.join(__dirname, '..', 'plugin', 'data', 'books', 'xuanjianxianzu', 'book.json');
const LOG = path.join(__dirname, '..', '_tmp', 'probes', 'project-design-review', 'fix-wiki-rels.log');

const raw = fs.readFileSync(FILE, 'utf8');
const d = JSON.parse(raw);
const edges = wikiEdges(wiki, indexNames(d));

const log = [];
const say = s => log.push(s);
const before = d.characters.reduce((n, c) => n + rels(c).length, 0);
let removed = 0, added = 0;

// type 为空的是对称边（配偶／兄弟姐妹），只补不删。isWrong 认得出「当初写反的那条」的样子：
//   亲子边在长辈卡上成了「父亲／母亲（…）【wiki】」，师徒边在师父卡上成了「师父【wiki】」（当年不带括注）
const OLD = { parent: x => DIRECT.test(x.relation) && TAGGED.test(x.relation), master: x => x.relation === '师父【wiki】' };
const run = (title, plan, type) => {
  say('', `===== ${title} =====`);
  plan.notes.forEach(n => say('· ' + n));
  const seen = new Set();
  for (const o of plan.ops) {
    const { f, t } = o.edge;
    if (type && !seen.has(o.edge)) {
      seen.add(o.edge);
      const bits = [o.edge.role, o.edge.note].filter(Boolean);
      say(`· ${f.name} → ${t.name}｜${bits.length ? bits.join('｜') : '（无注）'}${o.edge.unsure ? '｜存疑' : ''}`);
      const gone = rels(f).filter(x => x.name === t.name && OLD[type](x));
      if (gone.length) { f.relationships = rels(f).filter(x => !gone.includes(x)); removed += gone.length; say(`      ${f.name} 卡删：${gone.map(x => x.relation).join(' ／ ')}`); }
    }
    const r = applyOp(o);
    if (r.added) { added++; say(`      ${o.card.name} 卡 + ${o.entry.name}：${o.entry.relation}〔${o.entry.relationType}〕（${o.why}）`); }
    else if (type) say(`      跳过：${o.card.name} 卡上已有「${r.existing.map(x => x.relation).join(' ／ ')}」`);
  }
};
// wiki 自己写岔的配偶边（规则见 spouseConflicts）：当初照写进库的那条删掉
const bad = spouseConflicts(edges);
say('===== wiki 自己写岔的配偶边 =====');
for (const { r, f, t } of edges) {
  if (r.type !== 'spouse' || !bad.has(r.id)) continue;
  const gone = rels(f).filter(x => x.name === t.name && x.relation === '道侣/配偶【wiki】');
  if (gone.length) { f.relationships = rels(f).filter(x => !gone.includes(x)); removed += gone.length; say(`· ${f.name} 卡删：${t.name}「${gone[0].relation}」（按 wiki 自己的亲子边，一人是另一人的长辈，或一方的儿女是另一方的配偶）`); }
  else say(`· ${f.name} — ${t.name}：库里没有这条，未动`);
}

run('亲子边', parentPlan(edges), 'parent');
run('师徒边', masterPlan(edges), 'master');
run('配偶与兄弟姐妹边（原本方向就对，只补缺）', symmetricPlan(edges), null);

say('', '===== 另订正一处建库时写错的条目 =====');
{
  const mt = d.characters.find(c => c.name === '李木田');
  const lly = d.characters.find(c => c.name === '柳林云');
  const x = rels(mt).find(y => y.name === '柳林云');
  say(`· 柳林云小传：${lly.oneLiner || '（无）'}`);
  if (x && x.relation === '母亲') { x.relation = '妻子'; x.relationType = 'spouse'; say('      李木田 卡改：柳林云「母亲」→「妻子」〔spouse〕'); }
  else say('      李木田卡上没有「柳林云：母亲」这条，未改');
  const r = put(lly, { name: '李木田', relation: '丈夫【wiki】', id: mt.id, relationType: 'spouse' });
  if (r.added) { added++; say('      柳林云 卡 + 李木田：丈夫【wiki】〔spouse〕（wiki 配偶边：夫妻）'); } else say('      跳过：柳林云卡上已有配偶条目');
}

const after = d.characters.reduce((n, c) => n + rels(c).length, 0);
const out = JSON.stringify(d);
say('');
say('===== 小结 =====');
say(`关系条目 ${before} → ${after}：删写反的 ${removed} 条，新写 ${added} 条`);
say(`文件 ${raw.length} → ${out.length} 字符｜${DRY ? '--dry：没有落盘' : '已落盘 ' + FILE}`);
fs.mkdirSync(path.dirname(LOG), { recursive: true });
fs.writeFileSync(LOG, log.join('\n'));
if (!DRY) fs.writeFileSync(FILE, out);
console.log(log.slice(-5).join('\n'));
console.log('逐条记录：' + LOG);

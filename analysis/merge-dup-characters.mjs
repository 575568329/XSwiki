#!/usr/bin/env node
// 同一人拆成多条目的归并（layout v2，2026-12-07；当日两批：任氏／窦氏与用户点头的 64 对）
// 背景：名册按名字合并、wiki 关系按名字与别名吸收，同一个人会各成一条——「任屏儿（别名任氏）」与「任氏」、
//       「永恒烈阳」与「奥赛库斯」（wiki 重定向页）这类。人物 id 是全库主键（立绘、档案、读者本机的立绘库都按它存），归并要留账。
// 规则（MERGES 里每一对都是对着双方的材料认定过才写进来的）：
//   keep 留、drop 并进 keep——drop 名下的关系条目并过去（已有的不加），全书 relationships[].id 指到 drop 的改指 keep，
//   并完后指向自己的自指条目清掉（唐摄都「师父是唐摄郡」这类 wiki 自己绕晕的写法）；
//   keep 可用 name 指定并完的显名（旧名收作别名），别人卡上指到 keep 且写着旧名的条目跟着改口；
//   别名、拼音取并集（drop 的名字收作别名）；名册笔记按块取并集；keep 空着的字段用 drop 的补；
//   提及数相加（两边原本数的就是同一份时不加）、章数取大、起止章取宽；分层计数按人物表重算；
//   drop 名下有立绘的：图片挪进 keep 工作区（归档立绘-<id>.webp）、索引条目删除；
//   drop 的工作区文件夹并进 keep 的（归档-<id>/；keep 没有工作区就直接改名顶上）；
//   drop 的 id 记进 analysis/id-lock.json 的 merged（旧 id → keep），verify-ids 认这本账。
// 用法：node analysis/merge-dup-characters.mjs --dry    只报告
//       node analysis/merge-dup-characters.mjs         改 plugin/data/books/<书id>/、工作区与注册表
//       node analysis/merge-dup-characters.mjs --list  列出「名字正好是别的条目的别名」的疑似重复（只报告，并不并要人定）
// 改完须跑：node analysis/sync-data.mjs → npm test
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BOOKS = path.join(ROOT, 'plugin', 'data', 'books');
const LOCK_FILE = path.join(ROOT, 'analysis', 'id-lock.json');
const WS = path.join(ROOT, 'analysis', '立绘成品', 'books');

// 归并表：book／keep／drop 都是人物 id，name 是并完的显名（可省），note 写认定依据
export const MERGES = [
  { book: 'xuanjianxianzu', keep: 'renpinger', drop: 'renshi', note: '「任屏儿」（别名任氏）与「任氏」：两边的提及统计一模一样，「任氏」的名册笔记里写着「几年前刚送走自己的父亲任平安」' },
  { book: 'xuanjianxianzu', keep: 'doufuren', drop: 'doushi', note: '「窦夫人」（别名窦氏）与「窦氏」：两边的名册笔记都写她是李玄宣之妻、李渊修与李渊平之母，境界胎息五层→胎息巅峰→练气一层首尾相接' },

  // ---- 凡人修仙传 ----
  { book: 'fanrenxiuxianzhuan', keep: 'quhun', drop: 'zhangtie', note: '曲魂档案首句「本名张铁」——韩立师弟张铁被墨大夫炼成炼尸后称曲魂' },

  // ---- 诡秘之主（wiki 重定向页各自立了条） ----
  { book: 'guimizhizhu', keep: 'zhengqiyujixiezhishen', drop: 'yougesisidiyanuo', note: '「蒸汽与机械之神」是「尤格斯·斯蒂亚诺」条目自己的别名（真名与神职同一位真神），留下的是字段齐全的 tier1 卡' },
  { book: 'guimizhizhu', keep: 'suolunaiyinhuoenmeidiqi', drop: 'suolun', note: '「索伦」是「索伦·艾因霍恩·梅迪奇」的别名（红天使梅迪奇），短条只有「家族先祖」一句' },
  { book: 'guimizhizhu', keep: 'luoyijin', drop: 'luoyi', note: '「罗伊」是「罗伊·金」的别名，短条只有一句外貌打趣' },
  { book: 'guimizhizhu', keep: 'aosaikusi', drop: 'yonghenglieyang', note: '「永恒烈阳」条目身份栏原文「REDIRECT 奥赛库斯」——wiki 重定向页；真神本名条字段齐全且有立绘' },
  { book: 'guimizhizhu', keep: 'tuoerzina', drop: 'beifuzhishen', note: '「被缚之神」条目身份栏原文「REDIRECT 托尔兹纳」' },
  { book: 'guimizhizhu', keep: 'lieaodeluo', drop: 'fengbaozhizhu', note: '「风暴之主」条目身份栏原文「REDIRECT 列奥德罗」' },
  { book: 'guimizhizhu', keep: 'keenlihuaite', drop: 'keenli', note: '「科恩黎」条目身份栏原文「REDIRECT 科恩黎·怀特」' },
  { book: 'guimizhizhu', keep: 'aierlankage', drop: 'aierlan', note: '「艾尔兰」条目一句简介原文「REDIRECT 艾尔兰·卡格」' },

  // ---- 玄鉴仙族（2026-12-07 用户「重复的你看下吧。处理一下」，逐对看过双方材料） ----
  { book: 'xuanjianxianzu', keep: 'tinglan', drop: 'tinglanzhenren', note: '互为别名，「汀兰」笔记原文「汀兰真人，名殊袖」；两边首现同为 738 章' },
  { book: 'xuanjianxianzu', keep: 'changxi', drop: 'changxizhenren', note: '互为别名，首现末章同为 230–1477，两边笔记都是玄岳门长奚真人的事' },
  { book: 'xuanjianxianzu', keep: 'lizhouwei', drop: 'minghuang', note: '「明煌」是「李周巍」条目的别名（明煌真人／明煌道友）；「李家（当为李明煌）荡平诸方」对上魏王战功' },
  { book: 'xuanjianxianzu', keep: 'jiangliang', name: '李绛梁', drop: 'lijiangliang', note: '「一个绛梁属下」对上李绛梁「与典签陈问尧共议军政」——李周巍长子；留有立绘的一条' },
  { book: 'xuanjianxianzu', keep: 'lijiangqun', drop: 'donghuazhenren', note: '「洞骅真人」是「李江群」的别名，笔记互见（其仙剑落在寻阳池）' },
  { book: 'xuanjianxianzu', keep: 'chibuzi', drop: 'buzizhenren', note: '「步梓真人」是「迟步梓」的别名；袁立成之师两边的笔记是同一件事' },
  { book: 'xuanjianxianzu', keep: 'simayuanli', drop: 'qinghuzhenren', note: '「青忽真人」是「司马元礼」的别名，笔记互见（持明阳灵宝【淮江图】数十年）' },
  { book: 'xuanjianxianzu', keep: 'zipei', drop: 'zipeizhenren', note: '「紫霈真人」是「紫霈」条目的别名（紫烟门女真人）' },
  { book: 'xuanjianxianzu', keep: 'zipei', drop: 'kanxuyu', note: '「紫霈」是「阚絮雨」的别名——「紫烟门紫府真人（当为沈雁青之师）」即紫霈本人' },
  { book: 'xuanjianxianzu', keep: 'yangtianya', name: '杨金新', drop: 'yangjinxin', note: '杨金新条目一句话写明「原文『杨天衙——或者说杨判』，同一人」；留有立绘的一条' },
  { book: 'xuanjianxianzu', keep: 'yangtianya', drop: 'yangpan', note: '「杨判」即杨天衙（同上句原文）；显名杨金新' },
  { book: 'xuanjianxianzu', keep: 'liulinyun', drop: 'liushi', note: '两边提及数、章数、起止章一模一样（54/23/17–1292），笔记同写李木田之妻、四兄弟之母' },
  { book: 'xuanjianxianzu', keep: 'liuchangdie', drop: 'liuqianbei', note: '「刘前辈」是「刘长迭」的别名（李阙宛建议赠礼对象两边笔记同）' },
  { book: 'xuanjianxianzu', keep: 'liuchangdie', drop: 'yuanbianzhenren', note: '「远变真人」是「刘长迭」的别名，别名里原样写着「远变真人（李遂宁推测即同一人）」' },
  { book: 'xuanjianxianzu', keep: 'qingyan', drop: 'qingyanyaowang', note: '互为别名，「青衍出事，复勋重伤」「与复勋同避西海博焌山相候」同一事' },
  { book: 'xuanjianxianzu', keep: 'tangshejun', drop: 'tangshedou', note: '「唐摄都」是「唐摄郡」的别名；两边统计一模一样（236/47/455–1204），别名里康摄都、唐摄城都标「讹」——同名的讹变写法' },
  { book: 'xuanjianxianzu', keep: 'tangshejun', drop: 'tangyuanwu', note: '「唐元乌」是「唐摄郡」的别名（元乌峰峰主）' },
  { book: 'xuanjianxianzu', keep: 'kuangyu', drop: 'kuangyuzhenren', note: '互为别名；「曲巳一脉」对「曲祀一派」是同源的讹写，都写与郭南杌相交' },
  { book: 'xuanjianxianzu', keep: 'suiguan', drop: 'suiguanzhenren', note: '两边提及数、章数、起止章一模一样（187/53/396–1463），互为别名' },
  { book: 'xuanjianxianzu', keep: 'qingxiao', name: '李清晓', drop: 'liqingxiao', note: '互为别名，「陈冬河与李景恬之女」两边的笔记同一句；留有立绘的一条' },
  { book: 'xuanjianxianzu', keep: 'changyun', drop: 'zhangyun', note: '「张允」是「常昀」的别名，笔记原文「称昀门主人，实为金羽宗张允——金一道统安插的暗子」' },
  { book: 'xuanjianxianzu', keep: 'yangzhuo', drop: 'songdi', note: '「宋帝」是「杨浞」的别名（杨氏帝裔、大宋皇帝本人），两边笔记都写与杨锐仪的君臣默契，材料互见' },
  { book: 'xuanjianxianzu', keep: 'liqianyuan', drop: 'weidi', note: '「魏帝」是「李乾元」的别名（魏太祖、魏国李氏李乾元），笔记互见' },
  { book: 'xuanjianxianzu', keep: 'shamoli', drop: 'mujiaoman', note: '「木焦蛮」是「唦摩里」的别名，两边都写前山越王／前山越之主，都与木芽鹿同族' },
  { book: 'xuanjianxianzu', keep: 'qiushui', drop: 'qiushuizhenren', note: '互为别名，笔记原文「926提及『秋水真人』…疑为同一人」，都是金羽宗之首' },
  { book: 'xuanjianxianzu', keep: 'qiushui', drop: 'zhangqiushui', note: '两边提及数、章数、起止章一模一样（13/8/356–1463），「张秋水」是「秋水真人」的别名' },
  { book: 'xuanjianxianzu', keep: 'yuansu', drop: 'yuansuzhenren', note: '互为别名，都是宁迢宵（元素真人）——宁家已故真人、元乌之师弟' },
  { book: 'xuanjianxianzu', keep: 'xiangchun', drop: 'xiangchunzhenren', note: '互为别名，白道服女真人为李玄宣诊病两边笔记同一事' },
  { book: 'xuanjianxianzu', keep: 'lujiangxian', drop: 'xianjian', note: '「仙鉴」条目笔记首句「望月李家供奉的铜镜器灵（本书主角陆江仙）」' },
  { book: 'xuanjianxianzu', keep: 'lujiangxian', drop: 'yingze', note: '「盈昃」是「陆江仙」的别名（青松观一脉的古称），材料互见' },
  { book: 'xuanjianxianzu', keep: 'jingtian', name: '李景恬', drop: 'lijingtian', note: '互为别名，都是陈冬河之妻（李家景字辈）；留有立绘的一条' },
  { book: 'xuanjianxianzu', keep: 'jiangchun', name: '李绛淳', drop: 'lijiangchun', note: '互为别名，都是李氏绛字辈（李周洛长子、剑仙）' },
  { book: 'xuanjianxianzu', keep: 'jianglong', name: '李绛垄', drop: 'lijianglong', note: '互为别名，都是李周巍之子（绛梁的二哥、宋廷持玄）' },
  { book: 'xuanjianxianzu', keep: 'liqueyi', drop: 'queyi', note: '「阙宜」是「李阙宜」的别名，首现末章同为 707–1501' },
  { book: 'xuanjianxianzu', keep: 'liyuanyun', drop: 'yuanyun', note: '互为别名，535 番外的孩童渊云即李清虹胞弟（无灵窍、骄傲、梦中化童）' },
  { book: 'xuanjianxianzu', keep: 'yuanxiu', drop: 'siboxiu', note: '「元修」「元修真人」「元修老真人」都是「司伯休」条目的别名，笔记互见（司家真人、青池硕果仅存的紫府）' },
  { book: 'xuanjianxianzu', keep: 'yuanxiu', drop: 'simaboxiu', note: '「司马伯休」是「司伯休」的别名（司马／司同族写法），都写提防着长霄' },
  { book: 'xuanjianxianzu', keep: 'jinlian', drop: 'jinlianmohe', note: '「堇莲摩诃」是「堇莲」的别名（释门七世摩诃之首，记忆碎片为陆江仙所得）' },
  { book: 'xuanjianxianzu', keep: 'shanbai', drop: 'shanbaizhenren', note: '互为别名，海边老真人善柏两边笔记同一人（角木、与大鸺葵观交好）' },
  { book: 'xuanjianxianzu', keep: 'tianque', drop: 'tianquezhenren', note: '「天炔真人」是「天炔」的别名（报号「金一轨下，天炔张骄益」）' },
  { book: 'xuanjianxianzu', keep: 'tianhuo', drop: 'tianhuozhenren', note: '「天霍真人」是「天霍」的别名，都是金羽山天字辈（天炔的师侄／与天炔同来同去）' },
  { book: 'xuanjianxianzu', keep: 'duqing', drop: 'lushuizhenjun', note: '「渌水真君」是「杜青」的别名（迟步梓当面直呼杜青）' },
  { book: 'xuanjianxianzu', keep: 'duqing', drop: 'lushuidaren', note: '「渌水大人」是「杜青」的别名（李周巍由五德变位推演所警觉的同一位）' },
  { book: 'xuanjianxianzu', keep: 'yangruiyi', drop: 'yangjiangjun', note: '「杨将军」是「杨锐仪」的别名；征兵授越兵战法的笔记与李木田卡上「杨锐仪：师父（军中传授越兵战法）」同源' },
  { book: 'xuanjianxianzu', keep: 'liquewan', drop: 'suyunzhenren', note: '「素韫真人」是「李阙宛」的别名，其身份栏原文就带「素韫真人」' },
  { book: 'xuanjianxianzu', keep: 'canlufu', drop: 'bifushanzhu', note: '「碧馥山主」是「参渌馥」的别名（南疆妖山之主，镇压碧馥一系会引来其出手）' },
  { book: 'xuanjianxianzu', keep: 'chenlaozhenren', drop: 'chenzhenren', note: '「陈老真人」是「陈真人」的别名（讨好李氏与支援李家是同一人的两面笔记）' },
  { book: 'xuanjianxianzu', keep: 'tulongjian', drop: 'junjianzhenren', note: '「钧蹇真人」是「屠龙蹇」的别名（李曦治拿他当修行速度的标杆是同一人）' },
  { book: 'xuanjianxianzu', keep: 'dangjiang', drop: 'shuifuxianguan', note: '「水府仙官」是「荡江」的别名（曾任荡江溪水府水官而人称荡江）' },
  { book: 'xuanjianxianzu', keep: 'wangxun', drop: 'xiaowangjianxian', note: '「小王剑仙」是「王寻」的别名（王家逍金道承的剑仙）' },
  { book: 'xuanjianxianzu', keep: 'suyan', drop: 'suzhenren', note: '「苏真人」是「苏晏」的别名（蓝衣青年，修『浩瀚海』）' },
  { book: 'xuanjianxianzu', keep: 'chenggao', drop: 'chengzhenren', note: '「程真人」是「程稿」的别名（剑门真人，潜心修行久不出世）' },
  { book: 'xuanjianxianzu', keep: 'changxiao', drop: 'changxiaozi', note: '「长霄子」是「长霄」的别名（海外上岸先例与其「自滁仪洞天而出」同源）' },
  { book: 'xuanjianxianzu', keep: 'changxiao', drop: 'yanjianxiao', note: '互为别名，「颜见霄」条目一句简介原文「长霄真人」' },
  { book: 'xuanjianxianzu', keep: 'changxiao', drop: 'changxiaozhenren', note: '「长霄真人」是「颜见霄」的别名（得兜玄遗产的大真人），并入长霄' },
];

const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const empty = v => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !!v && !Object.keys(v).length);
// 并集：a 在前，b 里键没见过的接在后面
const unionBy = (a, b, key) => { const out = [...(a || [])], seen = new Set(out.map(key)); for (const x of b || []) { const k = key(x); if (!seen.has(k)) { seen.add(k); out.push(x); } } return out; };

// 在 keep 上并（调用方要留原样就传副本）；返回补了哪些
export function mergeCharacters(keep, drop) {
  const notes = [];
  for (const k of ['faction', 'identity', 'cultivation', 'status', 'gender', 'generation', 'toProtagonist', 'role', 'visualLine', 'importance', 'oneLiner', 'oneLinerSafe', 'stages', 'seal'])
    if (empty(keep[k]) && !empty(drop[k])) { keep[k] = drop[k]; notes.push(k); }
  if (!empty(drop.persona)) {
    keep.persona = keep.persona || {};
    for (const [k, v] of Object.entries(drop.persona)) if (empty(keep.persona[k]) && !empty(v)) { keep.persona[k] = v; notes.push('persona.' + k); }
  }
  for (const [k, key] of [['relationships', r => r.name + '：' + r.relation], ['timeline', t => t.chapter + '：' + t.event], ['evidence', e => String(e)], ['rosterNotes', n => n.chunk]]) {
    if (empty(drop[k])) continue;
    const had = (keep[k] || []).length;
    keep[k] = unionBy(keep[k], drop[k], key);
    if (k === 'rosterNotes') keep[k].sort((a, b) => a.chunk - b.chunk);
    if (keep[k].length > had) notes.push(`${{ relationships: '关系', timeline: '经历', evidence: '原文', rosterNotes: '名册笔记' }[k]} +${keep[k].length - had}`);
  }
  const names = new Set([keep.name, ...(keep.aliases || [])]);
  const add = [drop.name, ...(drop.aliases || [])].filter(n => n && !names.has(n) && names.add(n));
  if (add.length) { keep.aliases = [...(keep.aliases || []), ...add]; notes.push(`别名 +${add.length}（${add.join('、')}）`); }
  const py = [...new Set([...String(keep.pinyin || '').split(','), ...String(drop.pinyin || '').split(',')])].filter(Boolean);
  if (py.length && py.join(',') !== keep.pinyin) { keep.pinyin = py.join(','); notes.push('拼音'); }
  // 统计：两边数的是同一份（名字与别名各立了一条，数字一模一样）时提及数不加；缺的字段不动
  const num = k => [keep[k], drop[k]].filter(v => typeof v === 'number' && !Number.isNaN(v));
  const st = {}, st0 = {};
  if (drop.mentions !== keep.mentions && num('mentions').length) st.mentions = num('mentions').reduce((a, b) => a + b, 0);
  if (num('chapterCount').length) st.chapterCount = Math.max(...num('chapterCount'));
  const pos = num('firstChapter').filter(v => v > 0);
  if (pos.length) st.firstChapter = Math.min(...pos);
  if (num('lastChapter').length) st.lastChapter = Math.max(...num('lastChapter'));
  for (const k of Object.keys(st)) st0[k] = keep[k];
  Object.assign(keep, st);
  const diff = Object.keys(st).filter(k => st[k] !== st0[k]);
  if (diff.length) notes.push(`统计 ${diff.map(k => `${st0[k]}→${st[k]}`).join('、')}`);
  // 印章：keep 刚补上势力、自己那枚没带势力小字时，用 drop 那枚同姓的
  if (notes.includes('faction') && drop.seal && keep.seal && keep.seal !== drop.seal && !keep.seal.includes(keep.faction) && drop.seal.includes(keep.faction)) { keep.seal = drop.seal; notes.push('印章'); }
  return notes;
}

// 分层计数按人物表现状重算（不按格减：存量那一格本来就多记过，减一只是把旧偏差原样带走）；没变返回 null
export function recountTiers(book) {
  if (!book.stats) return null;
  const t = {};
  for (const c of book.characters) if (c.tier != null) t[c.tier] = (t[c.tier] || 0) + 1;
  const next = Object.keys(t).sort((a, b) => a - b).reduce((o, k) => (o[k] = t[k], o), {});
  const was = book.stats.tiers || {};
  book.stats.tiers = next;
  const changed = Object.keys(next).filter(k => next[k] !== was[k]);
  return changed.length ? changed.map(k => `${k}层 ${was[k] ?? 0}→${next[k]}`).join('、') : null;
}

// 显名：旧名收作别名，别人卡上指到 keep 且写着旧名的条目跟着改口；返回旧名（没改返回 null）
export function renameKeep(book, keepId, name) {
  const keep = book.characters.find(c => c.id === keepId);
  if (!keep || keep.name === name) return null;
  const old = keep.name;
  if (!(keep.aliases || []).includes(old)) keep.aliases = [...(keep.aliases || []), old];
  keep.name = name;
  for (const c of book.characters) for (const r of c.relationships || []) if (r.id === keepId && r.name === old) r.name = name;
  return old;
}

// 并完后指向自己的自指条目清掉（drop 与 keep 互指的 wiki 关系条目）；返回清了几条
export function stripSelfRefs(book) {
  let n = 0;
  for (const c of book.characters) {
    const rels = c.relationships || [];
    const next = rels.filter(r => r.id !== c.id);
    if (next.length !== rels.length) { c.relationships = next; n += rels.length - next.length; }
  }
  return n;
}

export function listCandidates(book) {
  const byName = new Map(book.characters.map(c => [c.name, c]));
  const owner = new Map();
  for (const c of book.characters) for (const a of c.aliases || []) if (!owner.has(a)) owner.set(a, c);
  const out = [];
  for (const c of book.characters) {
    const o = owner.get(c.name);
    if (!o || o.id === c.id) continue;
    out.push({ name: c.name, id: c.id, other: o.name, otherId: o.id, mentions: c.mentions, otherMentions: o.mentions, first: c.firstChapter, otherFirst: o.firstChapter });
  }
  return out;
}

// 并掉的条目名下挂着的资产：立绘（索引条目＋图片文件）与工作区文件夹。
// 立绘索引整轮共用一份缓存：一本书并好几条时，每行都重新读盘会让后一行把前一行删掉的条目带回来。
function dropAssets(bid, dropId, ptOf) {
  const ptFile = path.join(BOOKS, bid, 'portraits.json');
  const pt = fs.existsSync(ptFile) ? ptOf(bid) : null;
  const img = pt && pt[dropId] ? (pt[dropId].file || dropId + '.webp') : null;
  const ws = path.join(WS, bid, dropId);
  return { ptFile, pt, img, hasImg: !!img && fs.existsSync(path.join(BOOKS, bid, 'images', img)), ws, hasWs: fs.existsSync(ws) };
}

function main() {
  const dry = process.argv.includes('--dry'), list = process.argv.includes('--list');
  if (list) {
    for (const bid of fs.readdirSync(BOOKS)) {
      const f = path.join(BOOKS, bid, 'book.json');
      if (!fs.existsSync(f)) continue;
      const book = readJSON(f);
      const rows = listCandidates(book).sort((a, b) => Math.max(b.mentions, b.otherMentions) - Math.max(a.mentions, a.otherMentions));
      if (!rows.length) continue;
      console.log(`《${book.title}》名字正好是别的条目别名的：${rows.length} 对（只报告；已并掉的不会再出现，剩下的逐对看是不是同一个人）`);
      for (const r of rows) console.log(`  ·「${r.name}」(${r.id}，提及 ${r.mentions}，首现 ${r.first}) ←→ 「${r.other}」(${r.otherId}，提及 ${r.otherMentions}，首现 ${r.otherFirst})`);
    }
    return;
  }
  const lock = fs.existsSync(LOCK_FILE) ? readJSON(LOCK_FILE) : { version: 1, books: {}, chars: {} };
  lock.merged = lock.merged || {};
  const touched = new Map();                                   // 书 id → 改过的 book 对象
  const ptCache = new Map();                                   // 书 id → portraits 对象（整轮共用，防后读覆盖先删）
  const ptDirty = new Set();                                   // 动过条目的书，落盘时才写
  const ptOf = bid => { if (!ptCache.has(bid)) ptCache.set(bid, readJSON(path.join(BOOKS, bid, 'portraits.json'))); return ptCache.get(bid); };
  let n = 0, bad = 0;
  for (const m of MERGES) {
    const file = path.join(BOOKS, m.book, 'book.json');
    if (!fs.existsSync(file)) { console.log(`✗ 没有 ${path.relative(ROOT, file)}`); bad++; continue; }
    const book = touched.get(m.book) || readJSON(file);
    const keep = book.characters.find(c => c.id === m.keep), drop = book.characters.find(c => c.id === m.drop);
    if (!drop) {
      if (((lock.merged[m.book] || {})[m.drop] || {}).into === m.keep) console.log(`· ${m.book}/${m.drop} 已并进 ${m.keep}，不用再并`);
      else { console.log(`✗ ${m.book}/${m.drop} 不在书里，注册表也没记过——先查 id`); bad++; }
      continue;
    }
    if (!keep) { console.log(`✗ ${m.book}/${m.keep} 不在书里，不能并`); bad++; continue; }
    const A = dropAssets(m.book, m.drop, ptOf);
    const keepWsExists = fs.existsSync(path.join(WS, m.book, m.keep));
    const renamed = !dry && m.name ? renameKeep(book, m.keep, m.name) : null;
    const notes = dry ? mergeCharacters(JSON.parse(JSON.stringify(keep)), drop) : mergeCharacters(keep, drop);   // 只报告时在副本上并
    const refs = book.characters.filter(c => c.id !== m.drop && (c.relationships || []).some(r => r.id === m.drop)).map(c => c.name);
    const asset = [A.hasImg ? '立绘归档→keep 工作区' : '', A.hasWs ? (keepWsExists ? '工作区并进 keep 的（归档-）' : '工作区改名顶到 keep') : ''].filter(Boolean).join('，');
    console.log(`${dry ? '［只报告］' : '✓'} ${m.book}：「${drop.name}」(${m.drop}) 并进「${keep.name}」(${m.keep})｜补了 ${notes.join('、') || '没有要补的'}｜${asset || '无挂产'}｜改指的关系在 ${refs.join('、') || '无人'} 名下｜依据：${m.note}`);
    if (dry) continue;
    book.characters = book.characters.filter(c => c.id !== m.drop);
    for (const c of book.characters) for (const r of c.relationships || []) if (r.id === m.drop) r.id = m.keep;
    if (A.hasWs) {                                             // 工作区：keep 没有就直接改名顶上，有就收进归档子目录
      const keepWs = path.join(WS, m.book, m.keep);
      fs.renameSync(A.ws, keepWsExists ? path.join(keepWs, '归档-' + m.drop) : keepWs);
    }
    if (A.hasImg) {                                            // 立绘归档：图片挪进 keep 工作区，索引条目删除
      const keepWs = path.join(WS, m.book, m.keep);
      fs.mkdirSync(keepWs, { recursive: true });
      fs.renameSync(path.join(BOOKS, m.book, 'images', A.img), path.join(keepWs, '归档立绘-' + m.drop + '.webp'));
      delete A.pt[m.drop];
      ptDirty.add(m.book);
    }
    lock.merged[m.book] = lock.merged[m.book] || {};
    lock.merged[m.book][m.drop] = { into: m.keep, name: drop.name, at: new Date().toISOString().slice(0, 10) };
    if (lock.chars && lock.chars[m.book]) delete lock.chars[m.book][m.drop];
    touched.set(m.book, book);
    n++;
  }
  if (bad) process.exitCode = 1;
  // 兜底自愈：账上记了归并、索引里还挂着条目的（图已不在 images/ 才清，防误删）——dry 只报告
  for (const [bid, recs] of Object.entries(lock.merged || {})) {
    const ptFile = path.join(BOOKS, bid, 'portraits.json');
    if (!fs.existsSync(ptFile)) continue;
    const pt = dry ? readJSON(ptFile) : ptOf(bid);
    const stale = Object.keys(recs).filter(id => pt[id] && !fs.existsSync(path.join(BOOKS, bid, 'images', pt[id].file || '')));
    if (!stale.length) continue;
    console.log(`  ${dry ? '［只报告］' : '清掉 '}${bid} 索引里挂着但图已归档的条目 ${stale.length} 条：${stale.join('、')}`);
    if (!dry) { for (const id of stale) delete pt[id]; ptDirty.add(bid); }
  }
  if (dry) return;
  if (!n && !ptDirty.size) return;
  for (const [bid, book] of touched) {
    const selfs = stripSelfRefs(book);
    if (selfs) console.log(`  《${book.title}》清掉并出来的自指关系条目 ${selfs} 条`);
    const t = recountTiers(book);
    if (t) console.log(`  《${book.title}》分层计数按人物表重算：${t}`);
    fs.writeFileSync(path.join(BOOKS, bid, 'book.json'), JSON.stringify(book));
  }
  for (const bid of ptDirty) fs.writeFileSync(path.join(BOOKS, bid, 'portraits.json'), JSON.stringify(ptOf(bid)));
  fs.writeFileSync(LOCK_FILE, JSON.stringify(lock, null, 1) + '\n');
  console.log(`已落盘：${[...touched.keys()].join('、') || '（无书变更）'} 的 book.json${ptDirty.size ? '与 portraits.json' : ''}、${path.relative(ROOT, LOCK_FILE)}（归并账 merged）——接着跑 node analysis/sync-data.mjs → npm test`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

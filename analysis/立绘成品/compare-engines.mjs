// 新旧引擎并行对比（设计稿十一节第四步的做完标志：新引擎与现行工具输出等价或更好，差异逐条归因并有台账）。
// 旧引擎＝legacy/pick-recipe-v2.1.mjs（旧抽取器 v2.1 冻结件，读旧 10 张 JSON；第五步切换前是 pick-recipe.mjs 不带 --character）；新引擎＝lib/engine.mjs（读新库）。
// 同语境两边各出 1 套，逐槽比对、逐处归因。第四步的并行对比已做完、差异台账在 docs/新旧引擎并行对比-20261205.md；切换后本工具留给统一自测复跑。
// 语境：九本书 × 两性 × 十个场景（180 个，不带气质与事实）＋第三轮五张测试卡（带气质与事实）。
// 新引擎出两版：N1 与旧引擎同样的信息（身份档未填＝按平民取严）；N2 把身份档放到皇室（抵消身份档闸，看引擎机制本身的差异）。
// 归因：同槽同一件＝相同；旧件新引擎也准入＝「都可选、排位不同」；旧件被新引擎挡住＝按拒绝理由归类；某一边没出这一槽。
// 用法：node analysis/立绘成品/compare-engines.mjs [--out <目录>] [--only grid|card]
//   --out   产物目录，默认 _tmp/work/compare-engines/（临时区，不进 git）：compare-engines.json（全部差异）、compare-engines.md（汇总）、
//           old-cache.json（旧引擎结果的缓存：旧库与冻结件不动就可以复用，重跑只要几秒）
//   --only  只跑全景（grid）或只跑测试卡（card）
// 退出码：0 跑完；2 用法错误；3 环境错误（旧引擎一个语境都跑不出来）。只读：不落账、不写人物目录。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadBank, SCENES } from './lib/bank.mjs';
import { composeRecipe, SCENE_LOC_WORDS, BIG_CANVAS } from './lib/engine.mjs';
import { loadUsage } from './lib/usage.mjs';
import { ROOT } from './lib/layout.mjs';

const argv = process.argv.slice(2);
const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
const only = get('--only');
if (only !== undefined && !['grid', 'card'].includes(only)) { console.error('U: --only 须为 grid 或 card'); process.exit(2); }
const bank = loadBank();
const OUT = path.resolve(get('--out') || path.join(ROOT, '_tmp', 'work', 'compare-engines'));
fs.mkdirSync(OUT, { recursive: true });
const GOLD = new Set(['vm_xuanpaper_pure_margin', 'vm_parchment_blank_margin']);
const REASON_ZH = {
  scenes: '场景打标硬滤', books: '书目白名单', worlds: '世界观闸', styleChannel: '水墨／钢笔通道', '东方词': '世界观闸（东方词兜底）', gender: '性别闸', '性别': '性别闸（语义兜底）',
  '流派×世界': '流派×世界', identity: '身份词条闸', '语境': '语境守卫', '幼态': '幼态模式', '露肤超上限': '露肤上限', season: '季节闸', '保暖不足': '保暖窗口', '过暖': '保暖窗口',
  '体纹闸': '体纹闸', '零描写': '零描写', tier_fabric_gate: '身份档料子闸', tier_motif_gate: '身份档纹样闸', '归属校验': '纹样归属校验', book_ban: '本书设计锁禁用词', exploration_quota: '探索配额',
  floor_length_hem: '及地下摆不配鞋履', airborne_or_env: '空中姿势不配地面小景，或与配角的空间域不合', slot_rule: '槽位搭配条件没选它（流派锁、单焦点、足部合一等）', exclude: '排除', status: '状态不可用',
};
// 与命令行同一份输入：本书设计锁的禁用词与锚词（lib/character-cli.mjs 的做法）
const LOCK = JSON.parse(fs.readFileSync(path.join(bank.dir, '..', 'books', 'design-lock.json'), 'utf8'));
const lockOf = book => {
  const b = LOCK.books?.[book] || {};
  return { bannedWords: [...(b.banned_template || []), ...(b.generic_banned || [])], anchorWords: [...(b.prompt_keys || []), ...Object.values(b.anchors || {}).flat()] };
};
const BOOKS = Object.keys(bank.routing.bookWorlds.books);
const CARDS = [
  { label: '卡a', book: 'xuanjianxianzu', gender: 'male', scene: 'battle_melee', vibe: '英气', facts: [] },
  { label: '卡b', book: 'limingzhijian', gender: 'male', scene: 'western_combat', vibe: '英气', facts: ['骑士'] },
  { label: '卡c', book: 'guimizhizhu', gender: 'male', scene: 'standoff', vibe: '清冷', facts: ['值夜者', '黑发'] },
  { label: '卡d', book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷', facts: [] },
  { label: '卡e', book: 'wojiazaileshenmixuemianban', gender: 'female', scene: 'western_society', vibe: '端庄', facts: ['红发'] },
];
const contexts = [];
for (const book of BOOKS) for (const gender of ['female', 'male']) for (const scene of SCENES) contexts.push({ label: `${book}·${gender}·${scene}`, book, gender, scene, vibe: null, facts: [], kind: 'grid' });
for (const c of CARDS) contexts.push({ ...c, kind: 'card' });
const list = only ? contexts.filter(c => c.kind === only) : contexts;

const oldCache = new Map(Object.entries(fs.existsSync(path.join(OUT, 'old-cache.json')) ? JSON.parse(fs.readFileSync(path.join(OUT, 'old-cache.json'), 'utf8')) : {}));
function oldRun(c) {
  const key = JSON.stringify([c.book, c.gender, c.scene, c.vibe, c.facts]);
  if (oldCache.has(key)) return oldCache.get(key);
  const args = [path.join(ROOT, 'analysis', '立绘成品', 'legacy', 'pick-recipe-v2.1.mjs'), '--book', c.book, '--gender', c.gender, '--scene', c.scene, '--candidates', '1', '--json'];
  if (c.vibe) args.push('--vibe', c.vibe);
  if (c.facts.length) args.push('--facts', c.facts.join(','));
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, cwd: ROOT });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* 记为失败 */ }
  const ok = Boolean(out && Array.isArray(out.recipes) && out.recipes.length);
  const res = { status: r.status, ok, error: ok ? null : ((out?.errors || []).join('；') || (r.stderr || r.stdout) || '').slice(0, 200), ids: ok ? out.recipes[0].recipeIds : [] };
  oldCache.set(key, res);
  fs.writeFileSync(path.join(OUT, 'old-cache.json'), JSON.stringify(Object.fromEntries(oldCache)), 'utf8');
  return res;
}
// 对比档案的地点栏填上全部强地点词（词表与 lib/adhoc-cli.mjs 同取引擎的 SCENE_LOC_WORDS）：抵消「场景件原文的地点与档案场景对不上」的降权
// （第三步定的规则，看的是档案信息；对比用的是空档案，不抵消的话带地点词的场景件会一律排到最后，那是档案带来的差异，不是引擎机制的差异）
const ALL_PLACES = SCENE_LOC_WORDS.join(' ');
const sheetOf = (c, tier) => ({ id: 'compare', book: c.book, gender: c.gender, ageStage: 'young_adult', ...(c.vibe ? { vibes: [c.vibe] } : {}), identity: tier ? { tier, tierEvidence: '并行对比' } : {}, sceneFixed: [{ name: '并行对比场景', place: ALL_PLACES, confidence: 'inferred', basis: '并行对比', sceneKey: c.scene }] });
const usageCache = new Map();
const usageOf = book => { if (!usageCache.has(book)) usageCache.set(book, loadUsage(bank, book)); return usageCache.get(book); };
function newRun(c, tier) {
  // 旧抽取器没有画幅概念、每张都带留白金标句与留白小景；对比时新引擎按够大的画幅出（画幅闸放开），两边口径才对齐
  const r = composeRecipe(bank, sheetOf(c, tier), { facts: c.facts, usage: usageOf(c.book), explainIds: oldRun(c).ids, canvas: BIG_CANVAS, ...lockOf(c.book) });
  const rc = r.recipes[0];
  const bySlot = {};
  if (rc) for (const [slot, list] of Object.entries(rc.slots)) { const b = list.filter(x => x.kind === 'block').map(x => x.id); if (b.length) bySlot[slot] = b; }
  const candIds = rc ? rc.items.filter(x => bank.byId.get(x.id)?.status === 'candidate').map(x => x.id) : [];
  return { ok: r.ok, errors: r.errors, bySlot, explained: r.explained, strategyUsed: rc?.strategyUsed || null, candIds };
}

const rows = [];      // 每个语境的汇总
const diffs = [];     // 每一处差异
// 小件＝下摆、鞋履、腰饰、配饰、外披（旧引擎里腰饰＋鞋履是一个合并槽、下摆＋鞋履是一个合并槽，各只抽 1 件）
const SMALL = new Set(['hem', 'footwear', 'waist', 'accessories', 'outerwear']);
const smallOf = bySlot => Object.entries(bySlot).filter(([s, l]) => SMALL.has(s)).reduce((n, [, l]) => n + l.length, 0);
// 新引擎没出这一槽、旧件又可选：多半是新引擎的槽位搭配条件没选它，按槽位给出最可能的那条
const FLOOR = /至脚背|及地|落地|曳地|垂地|拖尾|长拖裙|扫地|拂地/;
const txtOf = it => `${it?.name || ''}${it?.zh || ''}${it?.en || ''}`;
const ruleNote = (slot, n) => slot === 'footwear' && (n.bySlot.hem || []).some(id => FLOOR.test(txtOf(bank.byId.get(id))))
  ? 'floor_length_hem' : slot === 'vignette' ? 'airborne_or_env' : 'slot_rule';
for (const c of list) {
  const o = oldRun(c);
  const n1 = newRun(c, null);
  const n2 = newRun(c, 'royal');
  const oldSlots = {};
  for (const id of o.ids) { if (GOLD.has(id)) continue; const it = bank.byId.get(id); if (it) (oldSlots[it.slot] ||= []).push(id); }
  for (const [variant, n] of [['N1', n1], ['N2', n2]]) {
    const stat = { context: c.label, kind: c.kind, variant, oldOk: o.ok, newOk: n.ok, same: 0, rankDiff: 0, quota: 0, blocked: 0, sceneOnly: 0, newMissing: 0, newExtra: 0, oldSmall: smallOf(oldSlots), newSmall: smallOf(n.bySlot), oldN: Object.values(oldSlots).reduce((a, l) => a + l.length, 0), newN: Object.values(n.bySlot).reduce((a, l) => a + l.length, 0) };
    const reasons = {};
    if (!o.ok || !n.ok) { rows.push({ ...stat, note: !o.ok ? `旧引擎失败：${o.error}` : `新引擎被拒：${n.errors.join('；').slice(0, 200)}` }); continue; }
    for (const slot of new Set([...Object.keys(oldSlots), ...Object.keys(n.bySlot)])) {
      const a = oldSlots[slot] || [], b = n.bySlot[slot] || [];
      const shared = a.filter(x => b.includes(x)).length;
      stat.same += shared;
      const nameOf = id => bank.byId.get(id)?.name || id;
      // 新引擎多出的件（旧引擎这一槽一件都没有）
      if (!a.length) for (const y of b) { stat.newExtra++; diffs.push({ context: c.label, kind: c.kind, variant, slot, old: null, oldName: '（旧引擎没出这一槽）', new: `${nameOf(y)}（${y}）`, newId: y, cat: 'newExtra', reason: null }); }
      for (const x of a.filter(x => !b.includes(x))) {
        const e = n.explained[x];
        const isCand = bank.byId.get(x)?.status === 'candidate';
        const newPick = b.find(y => !a.includes(y));
        // 旧件是候选而新引擎没用它：配额已用在别的槽，或这一槽改选了已转正的件（配额先省着）——都归到探索配额
        const quotaHit = isCand && !n.candIds.includes(x) && (b.length ? bank.byId.get(newPick)?.status !== 'candidate' : n.candIds.length > 0);
        // 归因顺序：硬挡（严格与放宽都进不了）→ 探索配额 → 都可选只是排位不同 → 只被严格场景滤掉 → 新引擎没出这一槽
        const hardBlocked = Boolean(e && e.strict !== null && e.relaxed !== null);
        let cat, reason = null;
        if (hardBlocked) { cat = 'blocked'; reason = e.relaxed ?? e.strict; }
        else if (quotaHit) cat = 'quota';
        else if (b.length) cat = e?.strict === null ? 'rankDiff' : 'sceneOnly';
        else { cat = 'newMissing'; reason = e?.strict ?? null; if (!reason) reason = ruleNote(slot, n); }
        stat[cat]++;
        if (reason) reasons[reason] = (reasons[reason] || 0) + 1;
        diffs.push({
          context: c.label, kind: c.kind, variant, slot, old: x, oldName: bank.byId.get(x)?.name || x,
          new: b.filter(y => !a.includes(y)).map(y => `${nameOf(y)}（${y}）`).join('＋') || '（空）', newId: b.filter(y => !a.includes(y))[0] || null,
          cat, reason: reason ? `${reason}（${REASON_ZH[reason] || '其他'}）` : null, oldCandidate: isCand,
        });
      }
    }
    rows.push({ ...stat, reasons });
  }
}
const sum = kind => {
  const out = {};
  for (const v of ['N1', 'N2']) {
    const rs = rows.filter(r => r.kind === kind && r.variant === v);
    out[v] = { contexts: rs.length, bothOk: rs.filter(r => r.oldOk && r.newOk).length, refused: rs.filter(r => r.oldOk && !r.newOk).length };
    const okr = rs.filter(r => r.oldOk && r.newOk);
    const avg = k => Number((okr.reduce((n, r) => n + r[k], 0) / (okr.length || 1)).toFixed(2));
    out[v].avgOldItems = avg('oldN'); out[v].avgNewItems = avg('newN'); out[v].avgOldSmall = avg('oldSmall'); out[v].avgNewSmall = avg('newSmall');
    for (const k of ['same', 'rankDiff', 'quota', 'blocked', 'sceneOnly', 'newMissing', 'newExtra']) out[v][k] = rs.reduce((n, r) => n + (r[k] || 0), 0);
    const reasons = {};
    for (const r of rs) for (const [k, n] of Object.entries(r.reasons || {})) reasons[k] = (reasons[k] || 0) + n;
    out[v].reasons = Object.entries(reasons).sort((a, b) => b[1] - a[1]);
  }
  return out;
};
const totals = { grid: sum('grid'), card: sum('card') };
const KINDS = [['grid', '全景'], ['card', '测试卡']].filter(([k]) => !only || k === only);
const DATE = new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(OUT, 'compare-engines.json'), JSON.stringify({ date: DATE, totals, rows, diffs }, null, 1), 'utf8');

// 人读报告
const L = [];
L.push(`# 新旧引擎并行对比（${DATE}）`, '');
L.push('语境：九本书 × 两性 × 十个场景共 180 个（不带气质与事实），加第三轮五张测试卡（带气质与事实）。旧引擎＝`legacy/pick-recipe-v2.1.mjs`（旧抽取器 v2.1 冻结件，读旧库），新引擎＝`lib/engine.mjs`（新库）。');
L.push('新引擎出两版：**N1** 与旧引擎拿同样的信息（身份档未填，按平民取严）；**N2** 把身份档放到皇室，抵消身份档闸，看引擎机制本身的差异。两边都读真用量。', '');
L.push('## 汇总', '');
L.push('| 语境 | 版本 | 语境数 | 两边都出配方 | 旧出新拒 | 同槽同一件 | 都可选、排位不同 | 探索配额让位 | 旧件被新闸挡住 | 旧件只被严格场景滤掉 | 新引擎没出这一槽 | 新引擎多出的件 |');
for (const [kind, name] of KINDS) for (const v of ['N1', 'N2']) { const t = totals[kind][v]; L.push(`| ${name} | ${v} | ${t.contexts} | ${t.bothOk} | ${t.refused} | ${t.same} | ${t.rankDiff} | ${t.quota} | ${t.blocked} | ${t.sceneOnly} | ${t.newMissing} | ${t.newExtra} |`); }
L.push('', '## 每套件数（两边都出配方的语境，平均）', '');
for (const [kind, name] of KINDS) for (const v of ['N1', 'N2']) { const t = totals[kind][v]; L.push(`- ${name} ${v}：旧 ${t.avgOldItems} 件、新 ${t.avgNewItems} 件；其中小件（下摆／鞋履／腰饰／配饰／外披）旧 ${t.avgOldSmall}、新 ${t.avgNewSmall}`); }
L.push('', '## 逐处差异的原因分布（旧件被新闸挡住的与新引擎没出这一槽的，按原因计）', '');
for (const [kind, name] of KINDS) for (const v of ['N1', 'N2']) L.push(`- ${name} ${v}：${totals[kind][v].reasons.map(([r, n]) => `${REASON_ZH[r] || r} ${n}`).join('、') || '无'}`);
L.push('', '## 新引擎被拒的语境', '');
for (const r of rows.filter(r => r.oldOk && !r.newOk)) L.push(`- ${r.variant} ${r.context}：${r.note}`);
L.push('', '## 逐处差异（只列被挡住的与没出槽的；排位不同的、新引擎多出的见 compare-engines.json）', '');
for (const d of diffs.filter(d => d.cat !== 'rankDiff' && d.cat !== 'newExtra').slice(0, 400)) L.push(`- ${d.variant} ${d.context}｜${d.slot}｜旧 ${d.oldName}（${d.old}）→ 新 ${d.new}${d.reason ? `｜${d.reason}` : ''}`);
fs.writeFileSync(path.join(OUT, 'compare-engines.md'), L.join('\n') + '\n', 'utf8');
// 屏幕上只打一行一个版本的汇总（全部细节在产物里）
for (const [kind, name] of KINDS) for (const v of ['N1', 'N2']) {
  const t = totals[kind][v];
  console.log(`${name} ${v}：语境 ${t.contexts}，两边都出配方 ${t.bothOk}，旧出新拒 ${t.refused}；同槽同一件 ${t.same}、排位不同 ${t.rankDiff}、探索配额让位 ${t.quota}、被新闸挡住 ${t.blocked}、只被严格场景滤掉 ${t.sceneOnly}、新引擎没出这一槽 ${t.newMissing}、新引擎多出 ${t.newExtra}`);
}
console.log(`产物：${path.relative(ROOT, OUT).replace(/\\/g, '/')}（compare-engines.md 汇总、compare-engines.json 全部差异）`);
if (!rows.some(r => r.oldOk)) { console.error('E: 旧引擎一个语境都没出配方——旧入口或旧库坏了，先修它再比'); process.exit(3); }

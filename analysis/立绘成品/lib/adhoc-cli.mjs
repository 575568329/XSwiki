// pick-recipe 的临时语境模式（迁移步 5 切换，设计稿十四节「保留现行参数面」）：没有人物档案时，按命令行给的书目／性别／场景／气质／事实
// 现搭一份临时档案，交给同一个引擎（lib/engine.mjs）出配方。只读、不落账——要落账（台账 recipe 事件＋meta.json）走 --character … --record。
// 旧抽取器的同名参数同义：--book --gender --scene --vibe --facts --weapon --element --max-level --candidates --exclude --full --json；
// 切换时新增 --tier（身份档：不给按 commoner 取严，等于旧抽取器不认识身份档时的口径）；另有 --coverage（槽位覆盖度）与 --stats（库的健康总览），都读新库。
// 旧抽取器 v2.1 冻结在 legacy/pick-recipe-v2.1.mjs（只给新旧对比与统一自测复跑旧配方用）。
// 退出码：0 出得了配方；1 配方有拒绝级问题（如黎明之剑男不给事实时主装束没有候选）；2 用法错误；3 环境错误（库加载失败、用量读不出）
import fs from 'node:fs';
import path from 'node:path';
import { loadBank, SCENES, foldScenes } from './bank.mjs';
import { composeRecipe, SCENE_LOC_WORDS, canvasOf } from './engine.mjs';
import { loadUsage } from './usage.mjs';
import { foldVibe } from './sheet.mjs';
import { coverageOf } from './index.mjs';
import { printHuman } from './character-cli.mjs';
import { WORK } from './layout.mjs';

export const USAGE = `用法：
  node analysis/立绘成品/pick-recipe.mjs --book <书id> --gender <female|male> --scene <场景id> [--vibe 气质] [--facts "原文事实,逗号分隔"]
      [--weapon 兵器词] [--element 元素] [--max-level 0-3] [--tier commoner|merchant|noble|royal|n/a] [--candidates 3] [--exclude id1,id2] [--canvas 宽x高] [--full] [--json] [--out <文件>]
  node analysis/立绘成品/pick-recipe.mjs --coverage [--book <书id> --gender <female|male> --scene <场景id> [--facts "原文事实"] [--tier 身份档]]    槽位覆盖度：每个通配槽位在本书真正可选几条
  node analysis/立绘成品/pick-recipe.mjs --stats [--json]                                                                            新库的健康总览
  node analysis/立绘成品/pick-recipe.mjs --character <书id>/<人物id> …                                                     读人物档案出配方（正式流程，参数见该用法）

临时语境：没有人物档案，按命令行给的语境出配方。身份档不给按 commoner 取严（高档料子与限档纹样不配），要放开给 --tier。
只读、不落账；要落账（台账 recipe 事件＋meta.json.recipeIds）先建 sheet.json，走 --character … --record。
固定项不抽：年龄／性别／发色瞳色／体型／族群阵营／标志器物、原文明写的衣色衣型与成名场景招式、书目垫图色彩谱专属锚、手位合同与安全握持。
通配项自动轮换（新库槽位）：主装束／领口／袖型／下摆／鞋履／外披／发型／头面／腰饰／配饰／体态／面料／纹样／姿势／兵器／特效／配角／机位／光影／留白。
--facts：给出原文事实才会放行身份类词条（如 "白发,老者,僧侣,眉心朱砂"）；含幼／童／少年等事实自动进入幼态模式。
--canvas：出图像素，默认 1344x1792；画幅不够大（长边不到 2560）不加留白提示词——不带留白金标句、不抽留白小景（用户 2026-12-05）。`;
const VALUE_FLAGS = ['--book', '--gender', '--scene', '--vibe', '--facts', '--weapon', '--element', '--max-level', '--tier', '--candidates', '--exclude', '--canvas', '--out', '--work', '--bank'];
const FLAGS = ['--coverage', '--stats', '--json', '--full', '--no-usage', '-h', '--help'];

// 临时档案：成年、没有外貌与固定项；场景名取路由里的标签，地点栏填上全部强地点词——临时语境没有场景原文，
// 不填的话带地点词的场景件（配角／留白／特效／光影）会一律被「与档案场景对不上」降权，那是没有档案带来的，不是引擎该判的
export function adhocSheet(bank, { book, gender, scene, vibe = null, tier = null }) {
  return {
    id: 'adhoc', book, gender, ageStage: 'young_adult',
    ...(vibe ? { vibes: [vibe] } : {}),
    ...(tier ? { identity: { tier, tierEvidence: '命令行临时语境（--tier）' } } : { identity: {} }),
    sceneFixed: [{ name: bank.routing.scenes?.[scene]?.label || '临时语境场景', place: SCENE_LOC_WORDS.join(' '), confidence: 'inferred', basis: '命令行临时语境（没有人物档案）', sceneKey: scene }],
  };
}

// 新库的健康总览（替代旧 --stats 的文件／分组计数）
export function bankHealth(bank) {
  const status = {};
  for (const it of bank.byId.values()) status[it.status] = (status[it.status] || 0) + 1;
  const order = bank.slots?.order || [];
  const files = Object.entries(bank.files)
    .map(([slot, f]) => {
      const by = {};
      for (const it of f.items || []) by[it.status] = (by[it.status] || 0) + 1;
      return { slot, file: f.file, count: (f.items || []).length, status: by, templates: (f.items || []).filter(it => bank.templates.has(it.id)).length };
    })
    .sort((a, b) => (order.includes(a.slot) ? order.indexOf(a.slot) : 99) - (order.includes(b.slot) ? order.indexOf(b.slot) : 99));
  return {
    total: bank.byId.size, duplicateIds: bank.duplicateIds, status, files,
    scenes: Object.keys(bank.routing.scenes || {}).length,
    books: Object.keys(bank.routing.bookWorlds?.books || {}).length,
    globalConflicts: bank.compatibility?.globalConflicts?.length || 0,
    textConflictPairs: bank.compatibility?.textConflictPairs?.length || 0,
    ensembles: bank.ensembles.length, trends: bank.trends.length,
  };
}

export function printStats(bank) {
  const s = bankHealth(bank);
  console.log(`=== 积木库健康总览（新库 skills/dbst/prompt-bank/）===`);
  console.log(`槽位文件：${s.files.length} 个｜积木总数：${s.total}（${Object.entries(s.status).map(([k, v]) => `${k}=${v}`).join('，')}）｜重复 ID：${s.duplicateIds.length}`);
  console.log(`场景：${s.scenes} 类｜书目：${s.books} 本｜全局冲突：${s.globalConflicts} 条｜文本互斥对：${s.textConflictPairs} 对｜成套：${s.ensembles} 套｜潮流包：${s.trends} 个`);
  for (const f of s.files) {
    const by = Object.entries(f.status).map(([k, v]) => `${k}=${v}`).join(' ');
    console.log(`  - ${f.slot.padEnd(12)} ${String(f.count).padStart(4)} 条  ${by}${f.templates ? `（其中模板件 ${f.templates}）` : ''}`);
  }
  console.log(`（成套与潮流包里候选件的转正走台账 promote；--strict 校验与体检见 validate-bank、ledger-status）`);
  return s;
}

// 中文按两格宽补齐（矩阵表头与行名对齐用）
const padZh = (s, width) => { const w = [...s].reduce((n, ch) => n + (ch.codePointAt(0) > 0x2e7f ? 2 : 1), 0); return s + ' '.repeat(Math.max(0, width - w)); };
const THIN_MARK = n => (n < 3 ? '✗' : n < 6 ? '⚠' : '✓');

// 槽位覆盖度：给了 --book 出单书明细（支持 --facts／--tier），否则出全库矩阵（每格＝该书该性别在 10 个场景里「最薄」时候的可选条数）
function coverage(bank, { get, has }) {
  const wild = Object.keys(bank.slots?.wildcard || {});
  const book = get('--book');
  if (book) {
    const gender = get('--gender'), sceneArg = get('--scene');
    const missing = [['--gender', gender], ['--scene', sceneArg]].filter(([, v]) => !v).map(([f]) => f);
    if (missing.length) { console.error(`U: 单书覆盖度要带 ${missing.join(' ')}\n${USAGE}`); return 2; }
    const scene = foldScenes([sceneArg], bank.facets)[0];
    if (!bank.routing.bookWorlds.books[book]) { console.error(`E: 没有这本书：${book}`); return 1; }
    if (!scene) { console.error(`U: --scene 不是场景规范键或别名：${sceneArg}（${SCENES.join(' / ')}）\n${USAGE}`); return 2; }
    if (!bank.facets.dimensions.gender.values.includes(gender)) { console.error(`U: --gender 须为 female 或 male：${gender}\n${USAGE}`); return 2; }
    const tier = get('--tier');
    if (tier !== undefined && !bank.facets.dimensions.statusTier.values.includes(tier)) { console.error(`U: --tier 须为身份档之一：${bank.facets.dimensions.statusTier.values.join(' / ')}\n${USAGE}`); return 2; }
    const facts = get('--facts');
    const r = composeRecipe(bank, adhocSheet(bank, { book, gender, scene, tier }), { facts, usageEmpty: true, coverageOnly: true });
    if (!r.ok) { for (const e of r.errors) console.error('  ✗ ' + e); return 1; }
    const title = bank.routing.bookWorlds.books[book].title;
    console.log(`=== 槽位覆盖度：${title}（${book}｜${r.context.world}）｜${gender}｜场景 ${scene}${facts ? `｜原文事实 ${String(facts).split(/[,，]/).join('、')}` : ''}｜身份档 ${tier || '未给（按 commoner 取严）'} ===`);
    for (const c of r.coverage) {
      console.log(`  ${THIN_MARK(c.eligible)} ${c.slot.padEnd(11)} 可选 ${String(c.eligible).padStart(3)} / 共 ${String(c.total).padStart(3)}${c.identityLocked ? `｜身份锁 ${c.identityLocked}（--facts 放行）` : ''}　${c.ids.join(', ') || '—'}`);
    }
    console.log(`  （✗ 不足 3 条：同批必撞款　⚠ 不足 6 条：一本几十人就会重复　✓ 暂够用；覆盖度与出配方是同一套准入）`);
    return 0;
  }
  const books = Object.keys(bank.routing.bookWorlds.books);
  const rows = [];
  for (const bid of books) for (const gender of bank.facets.dimensions.gender.values) {
    const mins = {};
    for (const scene of SCENES) {
      const c = coverageOf(bank, { book: bid, gender, scene });
      if (c.error) continue;
      for (const s of c.coverage) mins[s.slot] = mins[s.slot] === undefined ? s.eligible : Math.min(mins[s.slot], s.eligible);
    }
    rows.push({ bid, gender, mins });
  }
  console.log(`=== 槽位覆盖度矩阵（可选积木数，取 ${SCENES.length} 个场景里的最小值；✗<3 同批必撞款　⚠<6 几十人即重复　— 不适用）===`);
  console.log(`${padZh('书/性别', 14)}${wild.map(n => n.padEnd(10)).join('')}`);
  for (const l of rows) {
    const cells = wild.map(n => { const v = l.mins[n]; if (v === undefined) return '-'.padEnd(10); return `${THIN_MARK(v)}${v}`.padEnd(10); });
    console.log(`${padZh(`${bank.routing.bookWorlds.books[l.bid].title}·${l.gender === 'female' ? '女' : '男'}`, 14)}${cells.join('')}`);
  }
  console.log(`\n看单书明细：node analysis/立绘成品/pick-recipe.mjs --coverage --book <书id> --gender <female|male> --scene <场景id> [--facts "原文事实"] [--tier 身份档]`);
  return 0;
}

export function main(argv) {
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const has = flag => argv.includes(flag);
  const stray = [];
  for (let i = 0; i < argv.length; i++) {
    if (VALUE_FLAGS.includes(argv[i])) i++;                        // 带值的参数：跳过它的值
    else if (!FLAGS.includes(argv[i])) stray.push(argv[i]);
  }
  if (stray.length) { console.error(`U: 不认识的参数：${stray.join(' ')}\n${USAGE}`); return 2; }
  for (let i = 0; i < argv.length; i++) {
    if (VALUE_FLAGS.includes(argv[i]) && (i + 1 >= argv.length || String(argv[i + 1]).startsWith('--'))) { console.error(`U: ${argv[i]} 后面要带一个值\n${USAGE}`); return 2; }
  }
  if (has('--help') || has('-h')) { console.log(USAGE); return 0; }
  let bank;
  try { bank = loadBank(get('--bank') ? path.resolve(get('--bank')) : undefined); } catch (e) { console.error(`E: 库加载失败：${e.message}`); return 3; }
  if (has('--stats')) { if (has('--json')) console.log(JSON.stringify(bankHealth(bank), null, 2)); else printStats(bank); return 0; }
  if (has('--coverage')) return coverage(bank, { get, has });

  const book = get('--book'), gender = get('--gender'), sceneArg = get('--scene');
  const missing = [['--book', book], ['--gender', gender], ['--scene', sceneArg]].filter(([, v]) => !v).map(([f]) => f);
  if (missing.length) { console.error(`U: 临时语境出配方要带 ${missing.join(' ')}（有人物档案走 --character <书id>/<人物id>）\n${USAGE}`); return 2; }
  const books = Object.keys(bank.routing.bookWorlds.books);
  if (!books.includes(book)) { console.error(`E: 没有这本书：${book}（${books.join(' / ')}）`); return 1; }
  if (!bank.facets.dimensions.gender.values.includes(gender)) { console.error(`U: --gender 须为 female 或 male：${gender}\n${USAGE}`); return 2; }
  const scene = foldScenes([sceneArg], bank.facets)[0];
  if (!scene) { console.error(`U: --scene 不是场景规范键或别名：${sceneArg}（${SCENES.join(' / ')}）\n${USAGE}`); return 2; }
  const vibeArg = get('--vibe');
  const vibe = vibeArg ? foldVibe(vibeArg, bank.facets) : null;
  if (vibeArg && !vibe) { console.error(`U: --vibe 词表越值：${vibeArg}（${bank.facets.dimensions.vibe.values.join(' /')}，别名见词表）\n${USAGE}`); return 2; }
  const tier = get('--tier');
  if (tier !== undefined && !bank.facets.dimensions.statusTier.values.includes(tier)) { console.error(`U: --tier 须为身份档之一：${bank.facets.dimensions.statusTier.values.join(' / ')}\n${USAGE}`); return 2; }
  const intArg = (flag, lo, hi) => { const raw = get(flag); if (raw === undefined) return { ok: true }; const n = Number(raw); return Number.isInteger(n) && n >= lo && n <= hi ? { ok: true, n } : { ok: false, msg: `${flag} 须为 ${lo}–${hi} 的整数：${raw}` }; };
  const count = intArg('--candidates', 1, 6);
  if (!count.ok) { console.error(`U: ${count.msg}\n${USAGE}`); return 2; }
  const maxLevel = intArg('--max-level', 0, 3);
  if (!maxLevel.ok) { console.error(`U: ${maxLevel.msg}\n${USAGE}`); return 2; }
  const canvasArg = get('--canvas');
  if (canvasArg !== undefined && !canvasOf(canvasArg)) { console.error(`U: --canvas 要写成 宽x高（像素），如 1344x1792（收到 ${canvasArg}）\n${USAGE}`); return 2; }
  // 本书设计锁的禁用词与锚词（与 lib/character-cli.mjs 同一份输入）
  let bannedWords = [], anchorWords = [];
  try {
    const b = JSON.parse(fs.readFileSync(path.join(bank.dir, '..', 'books', 'design-lock.json'), 'utf8')).books?.[book];
    bannedWords = [...(b?.banned_template || []), ...(b?.generic_banned || [])];
    anchorWords = [...(b?.prompt_keys || []), ...Object.values(b?.anchors || {}).flat()];
  } catch { /* 没有设计锁就不拦 */ }
  const opts = {
    strategy: 'rotation', count: count.n ?? 3, weapon: get('--weapon'), element: get('--element'), facts: get('--facts'), maxLevel: maxLevel.n, canvas: canvasArg,
    exclude: (get('--exclude') || '').split(',').filter(Boolean), full: has('--full'), bannedWords, anchorWords,
  };
  if (!has('--no-usage')) {
    const work = path.resolve(get('--work') || WORK);              // --work 指工作区根（测试用），默认 analysis/立绘成品
    try { opts.usage = loadUsage(bank, book, { workRoot: work }); } catch (e) { console.error(`E: 用量统计读不出来：${e.message}`); return 3; }
  }
  const r = composeRecipe(bank, adhocSheet(bank, { book, gender, scene, vibe, tier }), opts);
  // 临时档案没有身份事实，「身份档没填」这类档案提醒在这里没有对象，换成一句说明
  const sheetOnly = r.warnings.filter(w => w.startsWith('档案：identity'));
  r.warnings = r.warnings.filter(w => !sheetOnly.includes(w));
  if (!tier) r.notes.unshift('临时语境：没有人物档案，身份档按 commoner 取严（高档料子与限档纹样不配）；要放开给 --tier，要按原文事实出配方请建 sheet.json 走 --character');
  if (get('--out')) {
    const out = path.resolve(get('--out'));
    try { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(r, null, 2) + '\n', 'utf8'); }
    catch (e) { console.error(`E: 写不出 --out 文件：${e.message}`); return 3; }
  }
  if (has('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    r.context.id = '临时语境·无档案';
    printHuman(bank, r, opts);
    if (r.ok) console.log(`\n（临时语境不落账：以上 ${r.recipes.length} 套只供查阅与对账；正式出图先建 sheet.json，走 --character … --record）`);
  }
  return r.ok ? 0 : 1;
}

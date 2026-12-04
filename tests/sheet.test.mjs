// 人物档案 sheet.json（迁移步 3，设计稿第六节；身份字段按 docs/服饰纹理与身份-资料汇集-20261204.md 6.4）的回归测试：
// 骨架与词表校验 lib/sheet.mjs、档案→引擎 context、命令行 validate-sheet.mjs 的退出码与输出。
// 写操作全部落在系统临时目录；仓库内文件只读。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank } from '../analysis/立绘成品/lib/bank.mjs';
import { validateSheet, sheetContext, parseSheet, foldVibe } from '../analysis/立绘成品/lib/sheet.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const bank = loadBank();
const runTool = (args, opts = {}) => spawnSync('node', [path.join(TOOLS, 'validate-sheet.mjs'), ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, ...opts });
const inTemp = label => fs.mkdtempSync(path.join(os.tmpdir(), label));
// 词表取值：多数维度是 { values }，appearance 下的子维度（hairColor／build…）直接是数组
const v = (dim, sub) => { const x = sub ? bank.facets.dimensions[dim][sub] : bank.facets.dimensions[dim]; const values = Array.isArray(x) ? x : x.values; assert.ok(Array.isArray(values) && values.length, `词表 ${dim}${sub ? '.' + sub : ''} 取不到值`); return values; };
const check = sheet => validateSheet(sheet, { schema: bank.sheetSchema, facets: bank.facets, bank, bid: 'xuanjianxianzu', cid: 'baiyue' });

// 一份各字段都齐、全部合规的档案；各项测试在它的副本上只改一处
const baseSheet = () => ({
  id: 'baiyue', book: 'xuanjianxianzu', gender: 'female', ageStage: v('ageStage')[2], vibes: ['清冷', '骁勇'],
  exposureCap: 'T1',
  appearance: { hair: { color: v('appearance', 'hairColor')[0], length: v('appearance', 'hairLength')[0] }, eyes: v('appearance', 'eyeColor')[0], build: v('appearance', 'build')[0], face: '面容姣好清丽' },
  identity: { tier: 'noble', tierEvidence: '#1075', realm: { system: 'xuanjianxianzu', value: '紫府' }, role: '观化道紫府女弟子', faction: '观化道', signatureItems: ['白玉净瓶'] },
  attireFixed: [
    { slot: 'garment', blockId: 'ma_rob_05', confidence: 'stated', evidence: '#940' },
    { slot: 'waist', blockId: 'ha_wai_04', confidence: 'stated', evidence: '#947' },
    { slot: 'headwear', blockId: 'ha_hed_01', confidence: 'inferred', basis: '紫府素白制式下的束发惯例' },
  ],
  sceneFixed: [{ name: '观化道后山雪夜', confidence: 'inferred', basis: '档案标志场景', sceneKey: 'sect_quiet', climate: 'cold', season: 'winter' }],
  postureFixed: { facing: '正面微侧', legs: '并立', hands: '观者左侧的手抬至肩畔拂发；观者右侧的手轻搭腰际丝绦', gaze: '直视观者', held: '', confidence: 'inferred', basis: '按场景派生' },
  notes: '不施粉黛',
});

test('骨架规格随库加载：identity 字段名对齐资料汇集 6.4，姿势四轴可缺省', () => {
  const s = bank.sheetSchema;
  assert.ok(s, 'loadBank 应带上 schema/sheet.schema.json');
  assert.deepEqual(s.required, ['id', 'book', 'gender', 'ageStage', 'identity', 'sceneFixed']);
  const idFields = s.identityFields.optional;
  for (const k of ['tier', 'tierEvidence', 'wealth', 'realm', 'zeroDescription', 'zeroDescriptionScope', 'faction', 'rank', 'role', 'signatureItems']) assert.ok(idFields.includes(k), `identity 应有 ${k}`);
  for (const k of ['statusTier', 'roleType']) assert.ok(!idFields.includes(k), `identity 不该有自造字段 ${k}（文档定名是 tier）`);
  assert.equal(s.fields.postureFixed.optional, true, '原文没写姿势的人物不写 postureFixed，由引擎从姿势库抽');
});

test('各字段齐全的档案：零错误零警告', () => {
  const { errors, warnings } = check(baseSheet());
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
});

test('必填缺失、id 与书目的归属和词表', () => {
  const cases = [
    [s => { delete s.identity; }, 'identity', '必填字段缺失'],
    [s => { delete s.sceneFixed; }, 'sceneFixed', '必填字段缺失'],
    [s => { delete s.gender; }, 'gender', '必填字段缺失'],
    [s => { delete s.postureFixed; }, null, null],                                   // 姿势可缺省：不算错
    [s => { s.id = 'BaiYue'; }, 'id', '纯 ASCII 小写'],
    [s => { s.id = 'other'; }, 'id', '与目录名不一致'],
    [s => { s.book = 'shared_eastern'; }, 'book', '须是一本具体的书'],
    [s => { s.book = 'zhetian'; }, 'book', '与所属书目不一致'],
    [s => { s.gender = 'unknown'; }, 'gender', '词表越值'],
    [s => { s.ageStage = 'old'; }, 'ageStage', '词表越值'],
    [s => { s.vibes = ['清冷', '不存在的气质']; }, 'vibes', '词表越值'],
    [s => { s.exposureCap = '2'; }, 'exposureCap', '词表越值'],
    [s => { s.appearance.hair.color = 'rainbow'; }, 'appearance.hair.color', '词表越值'],
    [s => { s.appearance.skin = 'rainbow'; }, 'appearance.skin', '词表越值：rainbow（skin：fair'],   // 外貌子词表：报错里要列出全部合法值
    [s => { s.identity.tier = 'emperor'; }, 'identity.tier', '词表越值'],
    [s => { s.identity.wealth = 'rich'; }, 'identity.wealth', '词表越值'],
  ];
  for (const [mutate, field, word] of cases) {
    const sheet = baseSheet(); mutate(sheet);
    const { errors } = check(sheet);
    if (field === null) { assert.deepEqual(errors, []); continue; }
    assert.ok(errors.some(e => e.startsWith(`${field}：`) && e.includes(word)), `${field} 应报「${word}」，实得：${errors.join(' | ')}`);
  }
});

test('事实的可信度：stated 必须有出处，inferred 必须有依据，confidence 只有两个值', () => {
  const pick = (mutate) => { const s = baseSheet(); mutate(s); return check(s).errors; };
  let e = pick(s => { delete s.attireFixed[0].evidence; });
  assert.ok(e.some(x => x.startsWith('attireFixed[0].evidence：')), e.join(' | '));
  e = pick(s => { s.attireFixed[2].confidence = 'stated'; });
  assert.ok(e.some(x => x.startsWith('attireFixed[2].evidence：')), '改成 stated 就必须有 evidence');
  e = pick(s => { delete s.sceneFixed[0].basis; });
  assert.ok(e.some(x => x.startsWith('sceneFixed[0].basis：')), e.join(' | '));
  e = pick(s => { s.postureFixed.confidence = 'guessed'; });
  assert.ok(e.some(x => x.startsWith('postureFixed.confidence：')), e.join(' | '));
});

test('attireFixed：槽位须是衣饰槽、积木须存在且槽位相符、没有 blockId 就必须有 type', () => {
  const pick = (mutate) => { const s = baseSheet(); mutate(s); return check(s).errors; };
  let e = pick(s => { s.attireFixed[0].slot = 'not_a_slot'; });
  assert.ok(e.some(x => x.includes('不是积木库的槽位')), e.join(' | '));
  e = pick(s => { s.attireFixed[0].slot = 'pose'; });
  assert.ok(e.some(x => x.includes('不是衣饰槽位')), e.join(' | '));
  e = pick(s => { s.attireFixed[0].blockId = 'no_such_block'; });
  assert.ok(e.some(x => x.includes('积木不存在')), e.join(' | '));
  e = pick(s => { s.attireFixed[0].slot = 'hair'; });                                 // ma_rob_05 在 garment 槽
  assert.ok(e.some(x => x.includes('与 slot=hair 不符')), e.join(' | '));
  e = pick(s => { delete s.attireFixed[0].blockId; });
  assert.ok(e.some(x => x.includes('没有 blockId 时必须写 type')), e.join(' | '));
  e = pick(s => { s.attireFixed = [{ slot: 'hair', type: '高髻', confidence: 'inferred', basis: '按档案' }]; });
  assert.deepEqual(e, [], '只带 type 的固定项合规');
});

test('sceneFixed 与 postureFixed 的结构', () => {
  const pick = (mutate) => { const s = baseSheet(); mutate(s); return check(s).errors; };
  let e = pick(s => { s.sceneFixed = []; });
  assert.ok(e.some(x => x.startsWith('sceneFixed：')), e.join(' | '));
  e = pick(s => { s.sceneFixed[0].sceneKey = 'battle'; });
  assert.ok(e.some(x => x.includes('词表越值') && x.startsWith('sceneFixed[0].sceneKey')), 'scenes 只收规范键，不收旧别名');
  e = pick(s => { s.sceneFixed[0].sceneKey = 'sect_quiet'; s.sceneFixed[0].climate = 'freezing'; });
  assert.ok(e.some(x => x.startsWith('sceneFixed[0].climate：')), e.join(' | '));
  e = pick(s => { delete s.postureFixed.gaze; });
  assert.ok(e.some(x => x.startsWith('postureFixed.gaze：')), e.join(' | '));
  e = pick(s => { s.postureFixed.held = null; });
  assert.ok(e.some(x => x.startsWith('postureFixed.held：')), e.join(' | '));
  e = pick(s => { s.postureFixed.heldBlockId = 'no_such_block'; });
  assert.ok(e.some(x => x.startsWith('postureFixed.heldBlockId：')), e.join(' | '));
});

test('身份：realm 是 { system, value }，零描写标记要带范围且不能与固定项矛盾', () => {
  const pick = (mutate) => { const s = baseSheet(); mutate(s); return check(s); };
  let r = pick(s => { s.identity.realm = '紫府'; });
  assert.ok(r.errors.some(x => x.startsWith('identity.realm：')), r.errors.join(' | '));
  r = pick(s => { s.identity.realm = { system: 'harry_potter', value: 'x' }; });
  assert.ok(r.errors.some(x => x.startsWith('identity.realm.system：')), r.errors.join(' | '));
  r = pick(s => { s.identity.zeroDescription = true; });
  assert.ok(r.errors.some(x => x.startsWith('identity.zeroDescriptionScope：') && x.includes('必须列出范围')), r.errors.join(' | '));
  r = pick(s => { s.identity.zeroDescription = true; s.identity.zeroDescriptionScope = ['fabric', 'silhouette']; });
  assert.ok(r.errors.some(x => x.includes('取值只能是 fabric / motif')), r.errors.join(' | '));
  r = pick(s => { s.identity.zeroDescription = true; s.identity.zeroDescriptionScope = ['motif']; s.attireFixed.push({ slot: 'motif', blockId: 'mo_ink_black_clouds', confidence: 'stated', evidence: '#940' }); });
  assert.ok(r.errors.some(x => x.includes('两处矛盾')), '原文写明了的纹样不能再标「没写」');
  r = pick(s => { s.identity.zeroDescription = true; s.identity.zeroDescriptionScope = ['fabric', 'motif']; });
  assert.deepEqual(r.errors, [], '料子纹样都没写、也没固定这两槽：合规');
  r = pick(s => { s.identity.zeroDescription = 'yes'; });
  assert.ok(r.errors.some(x => x.startsWith('identity.zeroDescription：')), r.errors.join(' | '));
});

test('警告不拦：骨架外字段、没填身份档、没填身份事实、范围写了但标记不是 true', () => {
  const pick = (mutate) => { const s = baseSheet(); mutate(s); return check(s); };
  let r = pick(s => { s.nickname = '月儿'; });
  assert.deepEqual(r.errors, []); assert.ok(r.warnings.some(w => w.startsWith('nickname：')), r.warnings.join(' | '));  r = pick(s => { delete s.identity.tier; });
  assert.deepEqual(r.errors, []); assert.ok(r.warnings.some(w => w.startsWith('identity.tier：') && w.includes('commoner')), r.warnings.join(' | '));
  r = pick(s => { s.identity = {}; });
  assert.deepEqual(r.errors, []); assert.ok(r.warnings.some(w => w.startsWith('identity：')), r.warnings.join(' | '));
  r = pick(s => { s.identity.zeroDescriptionScope = ['fabric']; });
  assert.deepEqual(r.errors, []); assert.ok(r.warnings.some(w => w.includes('不起作用')), r.warnings.join(' | '));
});

test('会拼进提示词的开放文本必须是中文短语：蛇形标签报错（标签没有词表可翻译，拼不进中文句）', () => {
  const pick = (mutate) => { const s = baseSheet(); mutate(s); return check(s).errors; };
  const cases = [
    [s => { s.appearance.hair.style = 'tall_chignon'; }, 'appearance.hair.style'],
    [s => { s.appearance.hair.ornament = 'jade_pin'; }, 'appearance.hair.ornament'],
    [s => { s.appearance.face = 'pretty'; }, 'appearance.face'],
    [s => { s.appearance.makeup = 'none'; }, 'appearance.makeup'],
    [s => { s.identity.role = 'disciple'; }, 'identity.role'],
    [s => { s.attireFixed.push({ slot: 'hair', type: 'high_bun', confidence: 'inferred', basis: '按档案' }); }, 'attireFixed[3].type'],
    [s => { s.sceneFixed[0].place = 'north_tower'; }, 'sceneFixed[0].place'],
    [s => { s.postureFixed.gaze = 'look_back'; }, 'postureFixed.gaze'],
  ];
  for (const [mutate, field] of cases) {
    const e = pick(mutate);
    assert.ok(e.some(x => x.startsWith(`${field}：`) && x.includes('中文短语')), `${field} 应报「中文短语」，实得：${e.join(' | ')}`);
  }
  // 中文短语、空串的 held、不进提示词的 stage／note／tierEvidence／realm.value 都不受这条限制
  let e = pick(s => { s.appearance.hair.style = '乌黑长发挽成清雅高髻'; s.postureFixed.held = ''; s.attireFixed.push({ slot: 'hair', type: '高髻', confidence: 'inferred', basis: '按档案', stage: 'post', note: 'per archive' }); s.identity.tierEvidence = 'per archive'; });
  assert.deepEqual(e, []);
  e = pick(s => { s.identity.realm = { system: 'xuanjianxianzu', value: 'ZiFu' }; });
  assert.deepEqual(e, [], '境界原词按书体系存，不做中文限制');
});

test('parseSheet：不是 JSON、不是对象都抛错；foldVibe 把别名折成规范值', () => {
  assert.throws(() => parseSheet('{'), /不是合法 JSON/);
  assert.throws(() => parseSheet('[1]'), /须是 JSON 对象/);
  assert.equal(foldVibe('骁勇', bank.facets), '英气');
  assert.equal(foldVibe('妩媚', bank.facets), '妩媚');
  assert.equal(foldVibe('查无此词', bank.facets), null);
});

test('sheetContext：场景、阶段、气候季节、场合、世界与垫图、境界闸、气质折叠', () => {
  const ctx = sheetContext(baseSheet(), { bank, routing: bank.routing });
  assert.equal(ctx.scene, 'sect_quiet');
  assert.equal(ctx.climate, 'cold');
  assert.equal(ctx.season, 'winter');
  assert.deepEqual(ctx.occasion, { min: 2, max: 2 }, '场合档由场景推导（宗门/日常＝2）');
  assert.equal(ctx.world, 'eastern_xianxia');
  assert.equal(ctx.styleRef, 'FE-013');
  assert.equal(ctx.bookTitle, '玄鉴仙族');
  assert.equal(ctx.realmGate, true, '境界衣着闸只有玄鉴仙族开');
  assert.deepEqual(ctx.vibes, ['清冷', '英气'], '别名折叠成规范值');
  assert.equal(ctx.exposureCap, 'T1');
  assert.equal(ctx.identity.tierRank, 2);
  assert.deepEqual(ctx.identity.realm, { system: 'xuanjianxianzu', value: '紫府' });
  assert.deepEqual(ctx.attireFixed.map(f => f.slot), ['garment', 'waist', 'headwear']);
  assert.deepEqual(ctx.warnings, []);

  // 路由里的季节是数组：一个就是它，多个（四季）等于不限；气候没有默认值给 warning 并按 temperate
  const s2 = baseSheet(); delete s2.sceneFixed[0].climate; delete s2.sceneFixed[0].season;
  const cfg = bank.routing.scenes.sect_quiet;
  const c2 = sheetContext(s2, { bank, routing: bank.routing });
  const season = Array.isArray(cfg.season) ? (cfg.season.length === 1 ? cfg.season[0] : 'any') : cfg.season;
  assert.equal(c2.season, season);
  assert.equal(c2.climate, cfg.climate || 'temperate');
  assert.equal(c2.warnings.some(w => w.includes('按 temperate')), !cfg.climate);

  // --scene 指定第二个场景、--stage 指定阶段；多阶段不指定时按第一个并提醒
  const s3 = baseSheet();
  s3.sceneFixed.push({ name: '山门迎战', confidence: 'stated', evidence: '#1200', sceneKey: 'battle_spell' });
  s3.attireFixed[0].stage = 'pre';
  s3.attireFixed.push({ slot: 'garment', blockId: 'ma_rob_02', confidence: 'stated', evidence: '#1300', stage: 'post' });
  assert.equal(sheetContext(s3, { bank, routing: bank.routing, scene: 'battle_spell' }).scene, 'battle_spell');
  assert.equal(sheetContext(s3, { bank, routing: bank.routing, scene: 'battle_spell' }).occasion.min, 5);
  assert.equal(sheetContext(s3, { bank, routing: bank.routing, scene: 'combat_melee' }).scene, 'battle_melee', '场景旧别名经 foldScenes 折成规范键');
  const c3 = sheetContext(s3, { bank, routing: bank.routing });
  assert.equal(c3.stage, 'pre');
  assert.deepEqual(c3.attireFixed.map(f => f.blockId), ['ma_rob_05', 'ha_wai_04', 'ha_hed_01'], '阶段筛掉别的阶段的固定项，没标 stage 的全程有效');
  assert.equal(c3.warnings.length, 1);
  assert.ok(c3.warnings[0].includes('2 个阶段'), c3.warnings[0]);
  // 西幻三书：worldTags 与垫图从 bookWorlds.books 取；境界闸关着
  const s4 = { ...baseSheet(), book: 'guimizhizhu', identity: { tier: 'merchant', wealth: 'modest', zeroDescription: true, zeroDescriptionScope: ['fabric', 'motif'] } };
  const c4 = sheetContext(s4, { bank, routing: bank.routing });
  assert.equal(c4.world, 'western_fantasy');
  assert.deepEqual(c4.worldTags, ['western_fantasy', 'victorian_gothic']);
  assert.equal(c4.styleRef, 'FH-040');
  assert.equal(c4.realmGate, false);
  assert.equal(c4.identity.tierRank, 1, '富户＝1：料子按贵族算是引擎闸的事，档位本身不抬');
  assert.deepEqual(c4.identity.zeroScope, ['fabric', 'motif']);
  // 身份档折算：n/a 不设闸、没填按 commoner 取严并标记
  const tierOf = tier => sheetContext({ ...baseSheet(), identity: { tier } }, { bank, routing: bank.routing }).identity;
  assert.equal(tierOf('royal').tierRank, 3);
  assert.equal(tierOf('n/a').tierRank, null);
  assert.equal(tierOf(undefined).tierRank, 0);
  assert.equal(tierOf(undefined).tierMissing, true);
});

test('validate-sheet 命令行：合法退出码 0，有错 1，用法错 2，档案读不出 3，--json 可机读', () => {
  const tmp = inTemp('sheet-cli-');
  try {
    const dir = path.join(tmp, 'books', 'xuanjianxianzu', 'baiyue');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'sheet.json');
    fs.writeFileSync(file, JSON.stringify(baseSheet(), null, 2), 'utf8');
    let r = runTool(['xuanjianxianzu/baiyue', '--work', tmp]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('✅ 全部通过'), r.stdout);

    const bad = baseSheet(); bad.identity.tier = 'emperor';
    fs.writeFileSync(file, JSON.stringify(bad, null, 2), 'utf8');
    r = runTool(['xuanjianxianzu/baiyue', '--work', tmp, '--json']);
    assert.equal(r.status, 1);
    const rows = JSON.parse(r.stdout);
    assert.equal(rows[0].character, 'xuanjianxianzu/baiyue');
    assert.equal(rows[0].status, 'error');
    assert.ok(rows[0].errors[0].startsWith('identity.tier：'), JSON.stringify(rows));

    r = runTool(['--work', tmp, '--all']);
    assert.equal(r.status, 1, '--all 扫到同一份坏档案');
    assert.ok(r.stdout.includes('1 份不合规'), r.stdout);

    r = runTool(['xuanjianxianzu/nobody', '--work', tmp]);
    assert.equal(r.status, 1, '指定的人物没有档案也算不通过');
    assert.ok(r.stdout.includes('缺档案'), r.stdout);

    r = runTool(['not a target']);
    assert.equal(r.status, 2);
    assert.ok(r.stderr.startsWith('U:'), r.stderr);

    fs.writeFileSync(file, '{ broken', 'utf8');
    r = runTool(['xuanjianxianzu/baiyue', '--work', tmp]);
    assert.equal(r.status, 3);
    assert.ok(r.stderr.startsWith('E:'), r.stderr);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('仓库里已有的 sheet.json 全部通过校验', () => {
  const r = runTool(['--all']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

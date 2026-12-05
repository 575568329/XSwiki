// 提示词积木库（skills/dbst/prompt-bank/ 新库）与配方入口 pick-recipe.mjs 的回归测试
// 2026-12-05 第五步切换：原按旧抽取器 v2.1 写的 16 项，改指新引擎的临时语境模式（lib/adhoc-cli.mjs：保留旧参数面）与新库。
// 与 tests/engine.test.mjs 重复的闸（世界观闸、身份词条闸、硬绑、批内配额、幼态、同件拆条、least-used）那里按档案口径测过，这里只留入口层要守的：
// 词表守护、标签覆盖、手位合同全量过、流派锁、物理合一、三套候选不重样、世界观闸的全景扫描、check-design 静态闸。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank, SCENES, foldScenes } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe, handFit, poseView, weaponView } from '../analysis/立绘成品/lib/engine.mjs';
import { adhocSheet, bankHealth } from '../analysis/立绘成品/lib/adhoc-cli.mjs';
import { foldVibe } from '../analysis/立绘成品/lib/sheet.mjs';
import { loadConflictRules, checkConflicts, checkTexts, loadLock } from '../analysis/立绘成品/check-design.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const bank = loadBank();
const run = args => spawnSync('node', [path.join(TOOLS, 'pick-recipe.mjs'), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const item = id => bank.byId.get(id);
const items = [...bank.byId.values()].filter(it => !bank.templates.has(it.id));      // 模板件不进轮换，也不参与红线扫描以外的断言
const txt = it => `${it.name || ''}${it.zh || ''}`;
const idsOf = (rc, slot) => (rc.slots[slot] || []).filter(x => x.kind === 'block').map(x => x.id);
const attireIds = rc => ['garment', 'neckline', 'sleeve', 'hem', 'footwear', 'outerwear', 'hair', 'headwear', 'waist', 'accessories'].flatMap(s => idsOf(rc, s));
const WESTERN = new Set(['western_combat', 'western_formal']);
// 与命令行同一份输入：本书设计锁的禁用词与锚词（lib/adhoc-cli.mjs 的做法）；不读用量，结果确定
const LOCK = JSON.parse(fs.readFileSync(path.join(TOOLS, '..', '..', 'skills', 'dbst', 'books', 'design-lock.json'), 'utf8'));
const lockOf = book => {
  const b = LOCK.books?.[book] || {};
  return { bannedWords: [...(b.banned_template || []), ...(b.generic_banned || [])], anchorWords: [...(b.prompt_keys || []), ...Object.values(b.anchors || {}).flat()] };
};
const pick = c => composeRecipe(bank, adhocSheet(bank, c), { count: 3, usageEmpty: true, weapon: c.weapon, facts: c.facts, exclude: c.exclude, ...lockOf(c.book) });
const CASES = [
  { book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷' },
  { book: 'xuanjianxianzu', gender: 'female', scene: 'battle_melee', vibe: '飒爽' },
  { book: 'xuanjianxianzu', gender: 'male', scene: 'battle_melee', vibe: '英气', weapon: '锤' },
  { book: 'guimizhizhu', gender: 'female', scene: 'western_combat', vibe: '妩媚' },
  { book: 'guimizhizhu', gender: 'male', scene: 'western_combat', vibe: '英气' },
  { book: 'dafengdagengren', gender: 'female', scene: 'palace_court', vibe: '端庄' },
  { book: 'dafengdagengren', gender: 'male', scene: 'standoff', vibe: '英气' },
  { book: 'zhetian', gender: 'female', scene: 'battle_aerial', vibe: '飒爽' },
  { book: 'fanrenxiuxianzhuan', gender: 'male', scene: 'battle_spell', vibe: '端庄' },
];
const RESULTS = CASES.map(pick);
const allRecipes = RESULTS.flatMap(r => r.recipes);

test('prompt-bank：新库合法加载、全局 id 零重复、积木总量 ≥700、场景 10 类、书目 9 本、文本互斥对 ≥10', () => {
  const s = bankHealth(bank);
  assert.ok(s.total >= 700, `期望 ≥700 条，实际 ${s.total}`);
  assert.equal(s.scenes, 10);
  assert.equal(s.books, 9);
  assert.ok(s.textConflictPairs >= 10, `文本互斥对 ${s.textConflictPairs}`);
  assert.ok(s.globalConflicts >= 10, `全局冲突 ${s.globalConflicts}`);
  assert.deepEqual(s.duplicateIds, [], `存在重复 ID: ${s.duplicateIds.join(',')}`);
  // 已转正＋候选之外的只认台账产生的少数（可疑、停用）；停用的每一件都要在台账里找得到 retire 事件
  // （2026-12-05 起有 5 条：同件拆条并成一条时并掉的那一侧）
  const others = Object.entries(s.status).filter(([k]) => k !== 'verified' && k !== 'candidate');
  assert.deepEqual(others.map(([k]) => k).sort(), ['retired'], `存量与候选之外的件（可疑、停用）应为由台账产生的少数，这里只认已转正与候选；现有 ${JSON.stringify(s.status)}`);
  const ledgerDir = path.join(TOOLS, 'ledger');
  const retiredInLedger = new Set(fs.readdirSync(ledgerDir).filter(f => /^events-\d{4}\.jsonl$/.test(f))
    .flatMap(f => fs.readFileSync(path.join(ledgerDir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)))
    .filter(ev => ev.type === 'retire' && ev.block?.kind === 'block').map(ev => ev.block.id));
  for (const it of items.filter(x => x.status === 'retired')) assert.ok(retiredInLedger.has(it.id), `${it.id} 是停用件，台账里却没有 retire 事件`);
  assert.equal(retiredInLedger.size, others[0][1], '台账里 retire 过的积木数应与库里的停用件数对得上');
});

test('prompt-bank 红线扫描：零「圆立领五扣民国校服」词与零 modest 压制词', () => {
  for (const it of items) {
    const body = `${it.zh || ''} ${it.en || ''}`;
    assert.ok(!/Mandarin standing-collar|五枚布扣|五枚盘扣/.test(body), `${it.slot}/${it.id} 混入民国五扣校服词`);
    assert.ok(!/\bmodest(?:y)?\b/i.test(it.en || ''), `${it.slot}/${it.id} 英文含 modest 压制词`);
  }
});

test('词表守护：所有 scenes / vibes / worlds 原值都在规范集或别名表里；临时语境命令行认别名', () => {
  const dim = bank.facets.dimensions;
  const bad = [];
  const ANY = new Set(['any', 'all', '*']);
  for (const it of items) {
    for (const s of it.facets?.scenes || []) if (!ANY.has(s) && !foldScenes([s], bank.facets).length) bad.push(`${it.id}.scenes=${s}`);
    for (const v of it.facets?.vibes || []) if (!ANY.has(v) && !foldVibe(v, bank.facets)) bad.push(`${it.id}.vibes=${v}`);
    for (const w of it.facets?.worlds || []) if (!ANY.has(w) && !dim.world.values.includes(w) && !dim.world.aliases[w]) bad.push(`${it.id}.worlds=${w}`);
  }
  assert.deepEqual(bad, [], `词表外原值：${bad.join('，')}`);
  // 命令行：场景别名 combat_melee → battle_melee，气质别名「凶悍」→ 英气
  const r = run(['--book', 'xuanjianxianzu', '--gender', 'male', '--scene', 'combat_melee', '--vibe', '凶悍', '--candidates', '1', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.context.scene, 'battle_melee');
  assert.deepEqual(out.context.vibes, ['英气']);
  assert.equal(run(['--book', 'xuanjianxianzu', '--gender', 'male', '--scene', 'no_such_scene', '--json']).status, 2);
  assert.equal(run(['--book', 'xuanjianxianzu', '--gender', 'male', '--scene', 'standoff', '--vibe', '不存在的气质', '--json']).status, 2);
});

test('标签覆盖：主装束 100% 有流派、女装子件 100% 有 families 且五流派都有可搭子件、姿势与兵器 100% 有手位标签', () => {
  const of = slot => items.filter(x => x.slot === slot);
  const mains = of('garment');
  assert.ok(mains.length >= 100, `主装束应有百条上下，实际 ${mains.length}`);
  assert.ok(mains.every(x => x.facets.families?.length), `主服缺 family：${mains.filter(x => !x.facets.families?.length).map(x => x.id).join(',')}`);
  for (const slot of ['neckline', 'sleeve', 'hem', 'outerwear']) assert.ok(of(slot).every(x => Array.isArray(x.facets.families) && x.facets.families.length), `${slot} 子件缺 families`);
  for (const fam of ['martial', 'formal_court', 'ethereal_boudoir', 'fitted_gown', 'western_formal']) {
    for (const slot of ['neckline', 'sleeve', 'hem']) {
      assert.ok(of(slot).some(x => x.facets.families.includes(fam)), `流派 ${fam} 在 ${slot} 里没有任何可搭配子件`);
    }
  }
  const poses = of('pose');
  assert.ok(poses.length >= 90, `姿势应有九十余条，实际 ${poses.length}`);
  assert.ok(poses.every(x => ['combat', 'presence', 'leisure'].includes(x.attrs?.kind) && [0, 1, 2].includes(x.attrs?.handUse) && typeof x.attrs?.left === 'string' && typeof x.attrs?.right === 'string'), '姿势缺手位标签');
  const weapons = of('weapon').filter(x => x.attrs?.kind === 'weapon');
  assert.ok(weapons.length >= 60, `兵器应有六十余条，实际 ${weapons.length}`);
  assert.ok(weapons.every(x => [0, 1, 2].includes(x.attrs?.hand) && x.attrs?.type && x.attrs?.gripText), '兵器缺手位标签');
  const gripHand = { one_hand: 1, two_hands: 2, waist_only: 0, floating: 0 };
  for (const w of weapons) if (gripHand[w.attrs.grip] !== undefined) assert.equal(w.attrs.hand, gripHand[w.attrs.grip], `${w.id} 的 hand 与 grip 不一致`);
});

test('手位合同：九个语境 27 套配方自检全过，带兵器的全部手位自洽，战斗场景不出闲姿', () => {
  let armed = 0, withWeapon = 0, ownProp = 0;
  for (const r of RESULTS) assert.equal(r.ok, true, `${r.context.book}/${r.context.gender}/${r.context.scene}：${r.errors.join(' | ')}`);
  for (const rc of allRecipes) {
    assert.ok(rc.pose, '配方必须有姿势');
    assert.deepEqual(rc.selfCheck.failed, [], `自检未过：${rc.selfCheck.failed.join('、')}`);
    if (rc.weapon) {
      withWeapon++;
      assert.ok(rc.handContract?.ok && rc.handContract.sentence.length >= 10, `必须产出单份合并手位合同：${rc.handContract?.sentence}`);
      assert.ok(handFit(poseView(item(rc.pose.id)), weaponView(item(rc.weapon.id))).ok, `${item(rc.pose.id).name} × ${item(rc.weapon.id).name} 手位冲突`);
    } else if (rc.propContract) ownProp++;
    if (rc.weapon || rc.propContract) armed++;
  }
  assert.ok(armed >= 20, `持械配方太少（${armed}），手位合同没被覆盖到`);
  assert.ok(withWeapon >= 3, `兵器条目（${withWeapon}）太少，手位合同没被覆盖到`);
  const combatScenes = new Set(['battle_melee', 'battle_spell', 'battle_aerial', 'standoff', 'western_combat']);
  for (const [i, c] of CASES.entries()) {
    if (!combatScenes.has(c.scene)) continue;
    for (const rc of RESULTS[i].recipes) {
      assert.notEqual(item(rc.pose.id).attrs.kind, 'leisure', `战斗场景 ${c.scene} 抽到闲姿：${item(rc.pose.id).name}`);
      assert.ok(rc.weapon || rc.propContract, `战斗场景 ${c.scene} 空手：${item(rc.pose.id).name}`);
    }
  }
});

test('身份词条闸：不给 --facts 时配方里零身份词条；给事实才放行；幼态事实自动进幼态模式', () => {
  for (const rc of allRecipes) {
    const hit = rc.items.map(x => item(x.id)).filter(x => x.attrs?.identity?.length);
    assert.deepEqual(hit, [], `未给原文事实却抽到身份词条：${hit.map(x => `${x.id}${x.name}`).join('、')}`);
  }
  const hairIds = items.filter(x => x.slot === 'hair' && x.facets?.gender?.includes('female')).map(x => x.id);
  const withFacts = pick({ book: 'xuanjianxianzu', gender: 'female', scene: 'sect_quiet', vibe: '清冷', facts: '白发', exclude: hairIds.filter(id => id !== 'ha_fem_10') });
  assert.equal(withFacts.ok, true, withFacts.errors.join(' | '));
  assert.ok(withFacts.recipes.every(rc => idsOf(rc, 'hair').includes('ha_fem_10')), '原文写明白发时应放行白发词条');
  const minor = pick({ book: 'dafengdagengren', gender: 'female', scene: 'sect_quiet', vibe: '娇柔', facts: '女童' });
  assert.ok(minor.notes.some(n => n.includes('幼态模式')), '幼态事实应进入幼态模式');
  for (const rc of minor.recipes) {
    for (const x of rc.items.map(y => item(y.id))) {
      if (x.attrs?.exposure) assert.equal(x.attrs.exposure, 'T0', `幼态配方出现露肤词条：${x.id}${x.name}`);
    }
    assert.notEqual(item(rc.pose.id).attrs.kind, 'leisure', '幼态配方不得用闲适姿势');
    assert.ok(!(item(rc.pose.id).facets?.vibes || []).includes('妩媚'), '幼态配方不得用妩媚姿势');
  }
});

test('流派锁：女装子件流派与主装束一致，武修不混柔媚纱衣，西幻书只出西幻流派，东方书不出西幻流派', () => {
  for (const rc of allRecipes) {
    const fam = rc.styleFamily;
    assert.ok(fam, '配方必须有流派');
    for (const slot of ['neckline', 'sleeve', 'hem', 'outerwear']) for (const id of idsOf(rc, slot)) {
      const fams = item(id).facets.families || [];
      assert.ok(fams.includes(fam) || (fams.includes('any') && !WESTERN.has(fam)), `主装束流派 ${fam} 混入 ${item(id).name}(${fams.join('/')})`);
    }
    if (fam === 'martial') assert.ok(!/宋抹|抹胸|舞姬|堕马髻|羽衣法衣/.test(attireIds(rc).map(id => txt(item(id))).join(' ')), '武修流派混入柔媚纱衣');
  }
  for (const [i, c] of CASES.entries()) {
    const world = RESULTS[i].context.world;
    for (const rc of RESULTS[i].recipes) assert.equal(WESTERN.has(rc.styleFamily), world.startsWith('western') || world === 'victorian_gothic' || world === 'edwardian_mystery', `${c.book} 的流派 ${rc.styleFamily} 与世界 ${world} 不符`);
  }
});

test('物理合一与语义配对：赤足不配靴履、男角零女性妆饰、战斗场景不混文戏配角、露背钉死时机位强绑背侧回眸', () => {
  for (const [i, c] of CASES.entries()) for (const rc of RESULTS[i].recipes) {
    const text = attireIds(rc).map(id => txt(item(id))).join(' ');
    if (/赤足踏波|双足赤裸|脚环铜铃赤足/.test(text)) assert.ok(!/鹿皮靴|乌金战靴|及膝皮靴|软底绣履|过膝袜|长皮靴/.test(text), `赤足与靴履物理互斥：${text}`);
    if (c.gender === 'male') assert.ok(!/轻纱面纱|蝶纹|僧侣|光头|戒疤|步摇|花钗/.test(text), `男角配方不应混入女性妆饰：${text}`);
  }
  for (const [i, c] of CASES.entries()) {
    if (!/battle|combat|standoff/.test(c.scene)) continue;
    for (const rc of RESULTS[i].recipes) assert.ok(!/渡口舟子|执笔录册|宫娥|侍女|请安|宾客/.test(item(idsOf(rc, 'crowd')[0])?.name || ''), `战斗场景 ${c.scene} 混入文戏配角：${item(idsOf(rc, 'crowd')[0])?.name}`);
  }
  // 钉死一件露背领型：机位自动锁 ca_back_34_glance（3/4 侧背回眸）
  const openBack = items.find(x => x.slot === 'neckline' && x.id === 'fa_nec_09');
  assert.ok(openBack, '库里应有交叉系带露背领型 fa_nec_09');
  const r = composeRecipe(bank, adhocSheet(bank, { book: 'xuanjianxianzu', gender: 'female', scene: 'standoff' }), { count: 1, usageEmpty: true, pin: { neckline: 'fa_nec_09' }, ...lockOf('xuanjianxianzu') });
  assert.equal(r.ok, true, r.errors.join(' | '));
  assert.equal(r.recipes[0].visual.camera, 'ca_back_34_glance', '露背剪裁必须自动强绑 3/4 侧背回眸机位');
});

test('临时语境出 3 套互不重样的候选：玄鉴女修战斗场景主装束、下摆、姿势都岔开；同一次调用里没有两套完全相同', () => {
  const r = RESULTS[0];
  assert.equal(r.recipes.length, 3);
  assert.equal(r.context.styleRef, 'FE-013');
  const uniq = slot => new Set(r.recipes.map(rc => idsOf(rc, slot).join('+'))).size;
  assert.equal(uniq('garment'), 3, '3 套候选主装束应互不重复');
  assert.equal(uniq('pose'), 3, '3 套候选姿势应互不重复');
  assert.equal(new Set(r.recipes.map(rc => JSON.stringify(rc.items))).size, 3, '3 套候选的积木集合应互不相同');
  for (const rc of r.recipes) assert.deepEqual(rc.selfCheck.failed, [], rc.selfCheck.failed.join('、'));
});

test('临时语境按语境自动路由：玄鉴男修要锤给锤（原文指明的兵器是硬约束，三套都是锤）、东方书不出钢笔特效、远景配角带空间隔离；诡秘西幻女切 FH-040 与西幻服制，不串东方纹样与仙侠姿势', () => {
  const [xjMale] = [RESULTS[2]];
  assert.equal(xjMale.ok, true, xjMale.errors.join(' | '));
  for (const rc of xjMale.recipes) {
    const got = rc.weapon ? item(rc.weapon.id).name : (rc.propContract ? `姿势自带${rc.propContract.noun}` : '空手');
    assert.ok(/锤/.test(got), `--weapon 锤 应配锤：${got}`);
    assert.ok(rc.weapon || rc.propContract, '--weapon 给了兵器就不该空手');
    const fx = idsOf(rc, 'fx').map(id => item(id));
    assert.ok(fx.every(x => x.attrs?.styleChannel !== 'pen_fh040_fd012'), '东方书不应抽到西幻钢笔特效');
    const crowd = idsOf(rc, 'crowd').map(id => item(id));
    assert.ok(crowd.every(x => x.attrs?.separationRule), '远景配角必须附带空间隔离合同');
  }
  const gm = RESULTS[3];
  assert.equal(gm.context.world, 'western_fantasy');
  assert.equal(gm.context.styleRef, 'FH-040');
  for (const rc of gm.recipes) {
    assert.ok(idsOf(rc, 'fx').every(id => item(id).attrs?.styleChannel !== 'ink_fe013'), '西幻书不应抽到东方水墨特效');
    assert.ok(!/御云|御剑|掐诀|结印|拂尘|灵伞/.test(['pose', 'weapon'].flatMap(s => idsOf(rc, s)).map(id => txt(item(id))).join(' ')), '西幻书不应抽到仙侠姿势/法宝');
    for (const id of idsOf(rc, 'motif')) assert.ok(item(id).facets.books?.some(b => b === 'guimizhizhu' || /western|all|shared/.test(b)), `西幻纹样不应跨书串入: ${id}`);
  }
});

test('世界观闸全景：三本西幻书按时代放行标签、不串东方件与水墨通道；两本东方书不出钢笔排线件与纯西幻件；黎明之剑男不给事实时拒绝并说清原因', () => {
  const EAST_ONLY = t => /^eastern/.test(t);
  const WEST_ONLY = t => /^(western_fantasy|victorian_gothic|edwardian_mystery)$/.test(t);
  const INK_WORDS = /宣纸|生宣|飞白|淡墨|御剑|御宝|御器|掐诀|结印|拱手|禅杖|灵舟|竹径|青铜小鼎|道袍/;
  const VICT_WORDS = /维多利亚|雾都|煤气灯|红砖|矿渣巷|暗巷|礼帽/;
  const worldAlias = bank.facets.dimensions.world.aliases;
  const canon = ws => [...new Set(ws.flatMap(w => bank.facets.dimensions.world.values.includes(w) ? [w] : [].concat(worldAlias[w] || w)))];
  for (const bid of ['limingzhijian', 'guimizhizhu', 'wojiazaileshenmixuemianban']) {
    const allowed = new Set(['western_fantasy', ...(bank.routing.bookWorlds.books[bid].worldTags || [])]);
    for (const gender of ['female', 'male']) for (const scene of SCENES) {
      const r = pick({ book: bid, gender, scene });
      if (!r.ok) { assert.ok(bid === 'limingzhijian' && gender === 'male', `${bid}/${gender}/${scene} 不该拒绝：${r.errors.join(' | ')}`); assert.ok(r.errors.some(e => /主装束|身份|事实/.test(e)), '拒绝要说清是主装束挂在身份词条后'); continue; }
      for (const rc of r.recipes) for (const it of rc.items.map(x => item(x.id))) {
        if (it.facets?.worlds?.length && !it.facets.worlds.includes('any')) {
          const ws = canon(it.facets.worlds);
          assert.ok(!ws.some(EAST_ONLY) || ws.some(t => allowed.has(t)), `${bid} 抽到纯东方件 ${it.id}（${it.name}）worlds=${JSON.stringify(it.facets.worlds)}`);
          assert.ok(ws.some(t => allowed.has(t)), `${bid} 抽到别的时代/别界的件 ${it.id}（${it.name}）worlds=${JSON.stringify(it.facets.worlds)}`);
        }
        assert.notEqual(it.attrs?.styleChannel, 'ink_fe013', `${bid} 抽到水墨通道件 ${it.id}`);
        assert.ok(!INK_WORDS.test(txt(it)), `${bid} 抽到水墨/仙侠词件 ${it.id}：${it.name}`);
        if (gender === 'male') assert.ok(!/纱帽|缎带|钗|步摇|璎珞|帷帽|面纱/.test(it.name || ''), `${bid} 男角抽到女性妆饰 ${it.id}：${it.name}`);
        if (/battle|western_combat/.test(scene)) assert.ok(rc.weapon || rc.propContract, `${bid}/${gender}/${scene} 战斗场景空手：${item(rc.pose.id).name}`);
        // books 白名单里明写了本书的（如 fb_velvet_western 天鹅绒三书通用，名字里的「维多利亚」只是出处括注）不算串味
        if (bid === 'limingzhijian' && !(it.facets?.books || []).includes(bid)) assert.ok(!VICT_WORDS.test(txt(it)), `黎明之剑抽到维多利亚时代件 ${it.id}：${it.name}`);
      }
    }
  }
  for (const bid of ['xuanjianxianzu', 'dafengdagengren']) for (const gender of ['female', 'male']) for (const scene of SCENES) {
    const r = pick({ book: bid, gender, scene });
    assert.equal(r.ok, true, `${bid}/${gender}/${scene}：${r.errors.join(' | ')}`);
    for (const rc of r.recipes) for (const it of rc.items.map(x => item(x.id))) {
      assert.notEqual(it.attrs?.styleChannel, 'pen_fh040_fd012', `${bid} 抽到钢笔排线通道件 ${it.id}`);
      if (it.facets?.worlds?.length && !it.facets.worlds.includes('any')) assert.ok(!canon(it.facets.worlds).every(WEST_ONLY), `${bid} 抽到纯西幻件 ${it.id}（${it.name}）`);
    }
  }
  // 词表归一与时代放行：左轮只归维多利亚/爱德华两书；黎明之剑放行集不含维多利亚；托灵珠的姿势不再接念珠
  assert.deepEqual(item('ww_01').facets.worlds, ['victorian_gothic', 'edwardian_mystery'], '左轮应只归维多利亚/爱德华两书');
  assert.deepEqual(bank.routing.bookWorlds.books.limingzhijian.worldTags, ['western_fantasy']);
  assert.equal(handFit(poseView(item('ps_32')), weaponView(item('art_24'))).ok, false, '托灵珠的姿势不应再接念珠');
});

test('通配项轮换：同批在途 meta.json 命中后，下一位自动避开刚用过的通配槽位', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-recipe-batch-'));
  try {
    const empty = path.join(tmp, 'empty');
    fs.mkdirSync(empty, { recursive: true });
    // 按够大的画幅出：这条查的是「池子够大的槽必须避开在途已用的件」，留白金标机位在默认画幅下不进轮换（画幅闸），
    // 这个语境的机位池会从 5 件掉到 4 件、剔完只剩 3 件，够不着「剔完还剩 4 条」的安全余量——那是机位库存薄，不是这条要查的
    const first = run(['--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'battle_spell', '--vibe', '清冷', '--candidates', '1', '--work', empty, '--canvas', '2688x3584', '--json']);
    assert.equal(first.status, 0, first.stderr);
    const r0 = JSON.parse(first.stdout).recipes[0];
    assert.ok(Array.isArray(r0.items) && r0.items.length >= 10, `应产出完整积木清单，实际 ${r0.items?.length}`);
    const busy = path.join(tmp, 'busy');
    for (const cid of ['mock_a', 'mock_b', 'mock_c']) {
      fs.mkdirSync(path.join(busy, 'books', 'xuanjianxianzu', cid), { recursive: true });
      fs.writeFileSync(path.join(busy, 'books', 'xuanjianxianzu', cid, 'meta.json'), JSON.stringify({ book: 'xuanjianxianzu', recipeIds: r0.items.map(x => x.id) }), 'utf8');
    }
    const second = run(['--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'battle_spell', '--vibe', '清冷', '--candidates', '1', '--work', busy, '--canvas', '2688x3584', '--json']);
    assert.equal(second.status, 0, second.stderr);
    const r1 = JSON.parse(second.stdout).recipes[0];
    const used = new Set(r0.items.map(x => x.id));
    // 在途硬剔除要「剔完还剩 4 条」才生效；姿势、机位、光影、特效是全库轮换的槽，池子够大，必须避开（留白槽在这个场景只有 3 条可选，不在此列）
    for (const slot of ['pose', 'camera', 'light', 'fx']) {
      const before = r0.slots[slot]?.filter(x => x.kind === 'block').map(x => x.id) || [];
      const after = r1.slots[slot]?.filter(x => x.kind === 'block').map(x => x.id) || [];
      assert.ok(!after.some(id => used.has(id)), `同批在途已用后，下一位角色的${slot}通配槽位应自动避开：${after.join(',')}`);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('check-design 静态防打架闸：互斥对读新库 rules/compatibility.json；物理/风控类阻断、审美口味类只提醒、否定句豁免、[原文豁免] 标记放行', () => {
  assert.deepEqual(loadConflictRules(), bank.compatibility.textConflictPairs, 'check-design 的互斥对应与新库规则层是同一份');
  const hit1 = checkConflicts('身着轻甲短战裙配素白细麻长内袍');
  assert.ok(hit1.some(x => x.id === 'cf_short_war_skirt_x_inner_robe'), '应拦截短战裙+长内袍');
  const hit2 = checkConflicts('她双手负于身后悬停半空，另一只手轻捏一枚黄铜怀表');
  assert.ok(hit2.some(x => x.id === 'cf_hands_behind_back_x_handheld'), '应拦截「双手负后 + 又单手持物」的三只手写法');
  assert.ok(checkConflicts('赤足踏波，脚穿白绒鹿皮靴').some(x => x.id === 'cf_barefoot_x_footwear'), '应拦截赤足+鹿皮靴');
  const taste = checkConflicts('大露背交叉系带配高侧开衩至大腿').find(x => x.id === 'cf_openback_x_highslit');
  assert.equal(taste?.severity, 'warn', '露背+高开衩属审美口味，只提醒不阻断');
  assert.equal(checkConflicts('交叉系带露背的修身鱼尾仙裙，完全无高侧开衩，绝非高开衩').filter(x => x.id === 'cf_openback_x_highslit').length, 0, '否定句「完全无高开衩」不应误报');
  assert.equal(checkConflicts('赤足踏波，脚穿白绒鹿皮靴', undefined, '- [硬] 足部：[原文豁免: cf_barefoot_x_footwear]（#1230 原文如此）').length, 0, '原文豁免标记应放行对应规则');

  const lock = loadLock();
  const dir = path.join('analysis', '立绘成品', 'books', 'xuanjianxianzu', 'baiyue');
  const prompt = fs.readFileSync(path.join(dir, 'prompt.txt'), 'utf8');
  const checklist = fs.readFileSync(path.join(dir, 'checklist.md'), 'utf8');
  assert.ok(checkTexts('xuanjianxianzu', prompt, checklist, lock).pass, '存量过审样例不应被新闸误杀');
  const blocked = checkTexts('xuanjianxianzu', prompt + '\n她双手负于身后，另一只手单手轻捏一枚黄铜怀表。', checklist, lock);
  assert.ok(!blocked.pass && blocked.problems.some(p => p.includes('cf_hands_behind_back_x_handheld')), '物理类互斥应让设计闸不过');
  const exempted = checkTexts('xuanjianxianzu', prompt + '\n她双手负于身后，另一只手单手轻捏一枚黄铜怀表。', checklist + '\n- [原文豁免: cf_hands_behind_back_x_handheld]（原文 #1230 如此）\n', lock);
  assert.ok(exempted.pass, '清单里写明原文豁免后应过闸');
  const noted = checkTexts('xuanjianxianzu', prompt + '\n大露背之下高开衩至大腿中段。', checklist, lock);
  assert.ok(noted.pass && noted.notes.some(n => n.includes('cf_openback_x_highslit')), '审美口味类互斥只进提醒、不阻断');
});

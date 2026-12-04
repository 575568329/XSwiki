// 提示词积木库（skills/dbst/prompt-bank/）与场景路由抽选器（pick-recipe.mjs）回归测试
// 2026-12-03 v2：固定项不抽 / 通配项轮换 / 手位合同 / 身份词条闸 / 流派标签锁 / 词表守护 / 设计闸豁免
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadBank, bankStats, pickRecipes, styleFamilyOf, bodyFocusAnchorOf, handFit, SCENES, VIBES, BANK_DIR } from '../analysis/立绘成品/pick-recipe.mjs';
import { checkConflicts, checkTexts, loadLock } from '../analysis/立绘成品/check-design.mjs';

const bank = loadBank();
const rawOf = f => JSON.parse(fs.readFileSync(path.join(BANK_DIR, f), 'utf8'));
const entryGroups = d => Object.entries(d).filter(([, v]) => Array.isArray(v) && v[0] && typeof v[0] === 'object' && v[0].id);
const itemsOf = r => [...Object.values(r.attire), ...Object.values(r.styling), ...Object.values(r.action), ...Object.values(r.visual)].filter(x => x && x.id);
const WESTERN = new Set(['western_combat', 'western_formal']);
const CASES = [
  { book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷', candidates: 3 },
  { book: 'xuanjianxianzu', gender: 'female', scene: 'battle_melee', vibe: '飒爽', candidates: 3 },
  { book: 'xuanjianxianzu', gender: 'male', scene: 'battle_melee', vibe: '凶悍', weapon: '锤', candidates: 3 },
  { book: 'guimizhizhu', gender: 'female', scene: 'western_combat', vibe: '妩媚', candidates: 3 },
  { book: 'guimizhizhu', gender: 'male', scene: 'western_combat', vibe: '凶悍', candidates: 3 },
  { book: 'dafengdagengren', gender: 'female', scene: 'palace_court', vibe: '端庄', candidates: 3 },
  { book: 'dafengdagengren', gender: 'male', scene: 'standoff', vibe: '英气', candidates: 3 },
  { book: 'zhetian', gender: 'female', scene: 'battle_aerial', vibe: '飒爽', candidates: 3 },
  { book: 'fanrenxiuxianzhuan', gender: 'male', scene: 'battle_spell', vibe: '端庄', candidates: 3 },
];
const allRecipes = CASES.flatMap(c => pickRecipes(c, bank).recipes);

test('prompt-bank：10 张 JSON 合法加载、全局 id 零重复、条目总量 ≥700', () => {
  const s = bankStats(bank);
  assert.equal(s.totalFiles, 10);
  assert.ok(s.totalEntries >= 700, `期望 ≥700 条，实际 ${s.totalEntries}`);
  assert.equal(s.scenesCount, 10);
  assert.equal(s.booksCount, 9);
  assert.ok(s.conflictsCount >= 10);
  assert.deepEqual(s.duplicateIds, [], `存在重复 ID: ${s.duplicateIds.join(', ')}`);
});

test('prompt-bank 红线扫描：零「圆立领五扣民国校服」词与零 modest 压制词', () => {
  for (const fname of ['female-attire', 'male-attire', 'hair-accessories', 'poses-combat', 'weapons-artifacts', 'spell-fx', 'crowd-staging']) {
    for (const [, gv] of entryGroups(bank[fname])) {
      for (const item of gv) {
        const body = `${item.zh || ''} ${item.en || ''}`;
        assert.ok(!/Mandarin standing-collar|五枚布扣|五枚盘扣/.test(body), `${fname}/${item.id} 混入民国五扣校服词`);
        assert.ok(!/\bmodest(?:y)?\b/i.test(item.en || ''), `${fname}/${item.id} 英文含 modest 压制词`);
      }
    }
  }
});

test('词表守护：所有 scenes / vibes 原值都在规范集或别名表里（防路由静默失效）', () => {
  const vocab = bank['scene-routing'].vocab;
  const sceneOk = new Set([...SCENES, ...Object.keys(vocab.sceneAliases)]);
  const vibeOk = new Set([...VIBES, ...Object.keys(vocab.vibeAliases)]);
  const bad = [];
  for (const f of fs.readdirSync(BANK_DIR)) {
    if (f === 'scene-routing.json') continue;
    if (!f.endsWith('.json')) continue;   // 步 1 后根下有新库子目录（blocks/rules/schema/ensembles），只守护旧条目 JSON
    for (const [, arr] of entryGroups(rawOf(f))) for (const it of arr) {
      for (const s of it.scenes || []) if (!sceneOk.has(s)) bad.push(`${it.id}.scenes=${s}`);
      for (const v of it.vibes || []) if (!vibeOk.has(v)) bad.push(`${it.id}.vibes=${v}`);
    }
  }
  assert.deepEqual(bad, [], `词表外原值：${bad.join('，')}`);
});

test('标签覆盖：主服 100% 有 family、女装子件 100% 有 families、姿势与兵器 100% 有手位标签', () => {
  const fa = bank['female-attire'], ma = bank['male-attire'];
  const mains = [...fa.silhouettes, ...ma.robes_literati, ...ma.armor_martial, ...ma.western_attire];
  assert.ok(mains.every(x => x.family), `主服缺 family：${mains.filter(x => !x.family).map(x => x.id).join(',')}`);
  assert.ok(fa.silhouettes.every(x => styleFamilyOf(x) === x.family), '廓形流派以显式标签为准');
  const subs = [...fa.necklines_back, ...fa.sleeves_layers, ...fa.hems_legs];
  assert.ok(subs.every(x => Array.isArray(x.families) && x.families.length), '女装子件缺 families');
  for (const fam of ['martial', 'formal_court', 'ethereal_boudoir', 'fitted_gown', 'western_formal']) {
    for (const g of ['necklines_back', 'sleeves_layers', 'hems_legs']) {
      assert.ok(fa[g].some(x => x.families.includes(fam)), `流派 ${fam} 在 ${g} 里没有任何可搭配子件`);
    }
  }
  const poses = [...bank['poses-combat'].combat_melee, ...bank['poses-combat'].combat_spell_aerial, ...bank['poses-combat'].agile_martial_female, ...bank['poses-combat'].standoff_presence, ...bank['poses-combat'].leisure_alluring];
  assert.ok(poses.every(x => ['combat', 'presence', 'leisure'].includes(x.kind) && [0, 1, 2].includes(x.handUse) && typeof x.left === 'string' && typeof x.right === 'string'), '姿势缺手位标签');
  const weapons = ['eastern_cold_weapons', 'xianxia_artifacts', 'western_weapons'].flatMap(g => bank['weapons-artifacts'][g]);
  assert.ok(weapons.every(x => [0, 1, 2].includes(x.hand) && x.type && x.gripText), '兵器缺手位标签');
  const gripHand = { one_hand: 1, two_hands: 2, waist_only: 0, floating: 0 };
  for (const w of weapons) if (gripHand[w.grip] !== undefined) assert.equal(w.hand, gripHand[w.grip], `${w.id} 的 hand 与原 grip 不一致`);
});

test('手位合同：带兵器的配方全部手位自洽，战斗场景不出闲姿，姿势自带器物时不再叠第二件', () => {
  let armed = 0, withWeapon = 0, ownProp = 0;
  for (const r of allRecipes) {
    const { pose, weapon, poseProp } = r.action;
    assert.ok(pose, '配方必须有姿势');
    assert.ok(r.selfCheck && r.selfCheck.failed.length === 0, `自检未过：${r.selfCheck.failed.join('、')}`);
    if (weapon || poseProp) armed++;
    if (weapon) {
      withWeapon++;
      const fit = handFit(pose, weapon);
      assert.ok(fit.ok, `${pose.name} × ${weapon.name} 手位冲突`);
      assert.ok(['same', 'free', 'handsfree'].includes(fit.mode));
      assert.ok(fit.mode !== 'free' || pose.handUse + weapon.hand <= 2, `${pose.name} 双手已占却再塞 ${weapon.name}`);
      assert.ok(fit.mode !== 'free' || [pose.left, pose.right].includes('空'), `${pose.name} 没有空手却按「空手接住」配了 ${weapon.name}`);
      assert.ok(r.handContract?.ok && r.handContract.sentence.includes('画面左侧的手'), '必须产出单份合并手位合同');
      // 姿势自带器物（托灵珠/横戟…）不得再配另一件兵器：念珠≠灵珠、玄铁长枪≠方天画戟
      const propNoun = poseProp;
      if (propNoun && fit.mode !== 'handsfree') {
        const wNoun = ['方天画戟', '画戟', '念珠', '灵珠', '长枪', '长剑', '长刀', '短刃', '戟', '枪', '剑', '刀', '锤', '弓', '盾', '伞', '扇', '钵', '镜', '珠', '印', '琴', '环', '鼎'].find(n => `${weapon.name}${weapon.zh}`.includes(n)) || weapon.type;
        assert.equal(wNoun, propNoun, `${pose.name}（自带${propNoun}）却配了 ${weapon.name}（${wNoun}）——两件东西打架`);
      }
    } else if (poseProp) ownProp++;
  }
  assert.ok(armed >= 10, `持械配方太少（${armed}），手位合同没被覆盖到`);
  assert.ok(withWeapon >= 3 && ownProp >= 3, `兵器条目（${withWeapon}）与姿势自带器物（${ownProp}）两类组合都应出现，手位合同没被覆盖到`);
  const combatScenes = new Set(['battle_melee', 'battle_spell', 'battle_aerial', 'standoff', 'western_combat']);
  for (const c of CASES) {
    if (!combatScenes.has(c.scene)) continue;
    for (const r of pickRecipes(c, bank).recipes) assert.notEqual(r.action.pose?.kind, 'leisure', `战斗场景 ${c.scene} 抽到闲姿：${r.action.pose?.name}`);
  }
});

test('身份词条闸：不给 --facts 时配方里零身份词条；给事实才放行；幼态事实自动进幼态模式', () => {
  for (const r of allRecipes) {
    const hit = itemsOf(r).filter(x => x.identity?.length);
    assert.deepEqual(hit, [], `未给原文事实却抽到身份词条：${hit.map(x => `${x.id}${x.name}`).join('、')}`);
  }
  const hairIds = bank['hair-accessories'].female_hair.map(x => x.id);
  const withFacts = pickRecipes({ book: 'xuanjianxianzu', gender: 'female', scene: 'sect_quiet', vibe: '清冷', candidates: 1, facts: '白发', exclude: hairIds.filter(id => id !== 'ha_fem_10') }, bank);
  assert.equal(withFacts.recipes[0].styling.hair?.id, 'ha_fem_10', '原文写明白发时应放行白发词条');
  const minor = pickRecipes({ book: 'dafengdagengren', gender: 'female', scene: 'sect_quiet', vibe: '娇柔', candidates: 3, facts: '女童' }, bank);
  assert.ok(minor.meta.minorMode, '幼态事实应进入幼态模式');
  for (const r of minor.recipes) {
    for (const x of itemsOf(r)) assert.ok(!(typeof x.level === 'number' && x.level > 0), `幼态配方出现身材曲线词条：${x.id}${x.name}`);
    assert.notEqual(r.action.pose?._group, 'leisure_alluring', '幼态配方不得用媚态组姿势');
    assert.ok(!(r.action.pose?.vibes || []).includes('妩媚'), '幼态配方不得用妩媚姿势');
  }
});

test('流派锁：女装子件流派与主装束一致，西幻书只出西幻流派，东方书不出西幻流派', () => {
  for (const r of allRecipes) {
    if (r.attire.mainAttire) { assert.ok(r.attire.mainAttire.family, '男装主服必须有 family'); continue; }
    const fam = r.attire.silhouette?.family;
    for (const x of [r.attire.necklineBack, r.attire.sleevesLayers, r.attire.hemsLegs].filter(Boolean)) {
      const ok = x.families.includes(fam) || (x.families.includes('any') && !WESTERN.has(fam));
      assert.ok(ok, `主装束 ${r.attire.silhouette?.name}(${fam}) 混入 ${x.name}(${x.families.join('/')})`);
    }
    if (fam === 'martial') assert.ok(!/宋抹|抹胸|舞姬|堕马髻|羽衣法衣/.test(JSON.stringify(r.attire)), `武修流派混入柔媚纱衣：${JSON.stringify(r.attire)}`);
  }
  for (const c of CASES) {
    const res = pickRecipes(c, bank);
    for (const r of res.recipes) {
      const fam = r.attire.mainAttire?.family || r.attire.silhouette?.family;
      if (res.meta.world === 'western_fantasy') assert.ok(WESTERN.has(fam), `西幻书出现东方流派 ${fam}`);
      else assert.ok(!WESTERN.has(fam), `东方书出现西幻流派 ${fam}`);
    }
  }
});

test('物理合一与语义配对：赤足不配靴履、男角零女性妆饰、露背配方自动锁背侧回眸、足部与袖型自检全过', () => {
  for (const r of allRecipes) {
    const txt = JSON.stringify([r.attire, r.styling]);
    if (/赤足踏波|双足赤裸|脚环铜铃赤足/.test(txt)) assert.ok(!/鹿皮靴|乌金战靴|及膝皮靴|软底绣履|过膝袜|长皮靴/.test(txt), `赤足与靴履物理互斥：${txt}`);
    if (r.attire.necklineBack && /露背|蝴蝶骨镂空/.test(r.attire.necklineBack.name)) assert.equal(r.visual.camera?.id, 'ca_back_34_glance', '露背剪裁必须自动强绑 3/4 侧背回眸机位');
    if (r.attire.mainAttire) {
      assert.ok(!/轻纱面纱|蝶纹|僧侣|光头|戒疤|步摇|花钗/.test(JSON.stringify([r.attire, r.styling])), `男角配方不应混入女性妆饰：${JSON.stringify([r.attire, r.styling])}`);
    }
  }
  for (const c of CASES) {
    if (!/battle|combat|standoff/.test(c.scene)) continue;
    for (const r of pickRecipes(c, bank).recipes) {
      assert.ok(!/渡口舟子|执笔录册|宫娥|侍女|请安|宾客/.test(r.action.crowdStaging?.name || ''), `战斗场景 ${c.scene} 混入文戏配角：${r.action.crowdStaging?.name}`);
    }
  }
});

test('pickRecipes：玄鉴女修战斗场景吐出 3 套互不重样配方，且高侧开衩受配额限制 ≤1', () => {
  const res = pickRecipes({ book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷', candidates: 3 }, bank);
  assert.equal(res.recipes.length, 3);
  assert.equal(res.meta.styleRef, 'FE-013');
  assert.ok(res.meta.paletteSentence.length > 5);
  const uniq = k => new Set(res.recipes.map(r => k(r)?.id).filter(Boolean)).size;
  assert.equal(uniq(r => r.attire.silhouette), 3, '3 套候选廓形应互不重复');
  assert.equal(uniq(r => r.attire.hemsLegs), 3, '3 套候选下摆应互不重复');
  assert.equal(uniq(r => r.action.pose), 3, '3 套候选姿势应互不重复');
  const slitCount = res.recipes.filter(r => /高侧开衩|高开衩|side slit/i.test(`${r.attire.hemsLegs?.name || ''}${r.attire.hemsLegs?.en || ''}`)).length;
  assert.ok(slitCount <= 1, `3 套候选中高侧开衩应 ≤1，实际 ${slitCount}`);
});

test('pickRecipes：玄鉴男修近战武将自动匹配东方战甲/冷兵器/水墨特效与远景配角', () => {
  const res = pickRecipes({ book: 'xuanjianxianzu', gender: 'male', scene: 'battle_melee', vibe: '凶悍', weapon: '锤', candidates: 3 }, bank);
  assert.equal(res.recipes.length, 3);
  assert.ok(res.recipes[0].attire.mainAttire, '应产出男性战甲/服饰');
  assert.match(`${res.recipes[0].action.weapon.name}${res.recipes[0].action.weapon.zh}`, /锤/);
  assert.ok(res.recipes[0].action.spellFx?.styleChannel !== 'pen_fh040_fd012', '东方书不应抽到西幻钢笔特效');
  assert.ok(res.recipes[0].action.crowdStaging?.separationRule, '远景配角必须附带空间隔离合同');
});

test('pickRecipes：诡秘西幻女角自动切 FH-040 与西幻服制/纹样/非凡特效，绝不串东方纹样与仙侠姿势', () => {
  const res = pickRecipes({ book: 'guimizhizhu', gender: 'female', scene: 'western_combat', vibe: '妩媚', candidates: 2 }, bank);
  assert.equal(res.meta.world, 'western_fantasy');
  assert.equal(res.meta.styleRef, 'FH-040');
  for (const r of res.recipes) {
    assert.ok(r.action.spellFx?.styleChannel !== 'ink_fe013', '西幻书不应抽到东方水墨特效');
    assert.ok(!/御云|御剑|掐诀|结印|拂尘|灵伞/.test(JSON.stringify(r.action)), '西幻书不应抽到仙侠姿势/法宝');
    if (r.styling.motif?.books) assert.ok(r.styling.motif.books.some(b => b === 'guimizhizhu' || /western|all/.test(b)), `西幻纹样不应跨书串入: ${r.styling.motif.id}`);
  }
});

test('世界观闸：三本西幻书按时代放行标签，不串东方件/水墨件；黎明之剑不出维多利亚件；东方书不出钢笔排线件', () => {
  const routing = bank['scene-routing'];
  const EAST_ONLY = t => /^eastern/.test(t);
  const WEST_ONLY = t => /^(western_fantasy|victorian_gothic|edwardian_mystery)$/.test(t);
  const INK_WORDS = /宣纸|生宣|飞白|淡墨|御剑|御宝|御器|掐诀|结印|拱手|禅杖|灵舟|竹径|青铜小鼎|道袍/;
  const VICT_WORDS = /维多利亚|雾都|煤气灯|红砖|矿渣巷|暗巷|礼帽/;
  const scenes = Object.keys(routing.scenes);
  for (const bid of ['limingzhijian', 'guimizhizhu', 'wojiazaileshenmixuemianban']) {
    const allowed = new Set(['western_fantasy', ...(routing.bookWorlds.books[bid].worldTags || [])]);
    for (const gender of ['female', 'male']) for (const scene of scenes) for (const vibe of ['清冷', '妖异', '华贵']) {
      for (const r of pickRecipes({ book: bid, gender, scene, vibe, candidates: 2, full: true }, bank).recipes) {
        for (const it of itemsOf(r)) {
          if (it.worlds?.length) {
            assert.ok(!it.worlds.some(EAST_ONLY) || it.worlds.some(t => allowed.has(t)), `${bid} 抽到纯东方件 ${it.id}（${it.name}）worlds=${JSON.stringify(it.worlds)}`);
            assert.ok(it.worlds.some(t => t === 'all' || t === 'both' || allowed.has(t)), `${bid} 抽到别的时代/别界的件 ${it.id}（${it.name}）worlds=${JSON.stringify(it.worlds)}`);
          }
          assert.notEqual(it.styleChannel, 'ink_fe013', `${bid} 抽到水墨通道件 ${it.id}`);
          assert.ok(!INK_WORDS.test(`${it.name || ''}${it.zh || ''}`), `${bid} 抽到水墨/仙侠词件 ${it.id}：${it.name}`);
          if (gender === 'male') assert.ok(!/纱帽|缎带|钗|步摇|璎珞|帷帽|面纱/.test(it.name || ''), `${bid} 男角抽到女性妆饰 ${it.id}：${it.name}`);
          if (/battle|western_combat/.test(scene)) assert.ok(r.action.weapon || r.action.poseProp, `${bid}/${gender}/${scene} 战斗场景空手：${r.action.pose?.name}`);
          // books 白名单里明写了本书的（如 fb_velvet_western 天鹅绒三书通用，名字里的「维多利亚」只是出处括注）不算串味
          if (bid === 'limingzhijian' && !(it.books || []).includes(bid)) assert.ok(!VICT_WORDS.test(`${it.name || ''}${it.zh || ''}`), `黎明之剑抽到维多利亚时代件 ${it.id}：${it.name}`);
        }
      }
    }
  }
  for (const bid of ['xuanjianxianzu', 'dafengdagengren']) for (const gender of ['female', 'male']) for (const scene of scenes) {
    for (const r of pickRecipes({ book: bid, gender, scene, vibe: '清冷', candidates: 2, full: true }, bank).recipes) {
      for (const it of itemsOf(r)) {
        assert.notEqual(it.styleChannel, 'pen_fh040_fd012', `${bid} 抽到钢笔排线通道件 ${it.id}`);
        if (it.worlds?.length) assert.ok(!it.worlds.every(WEST_ONLY), `${bid} 抽到纯西幻件 ${it.id}（${it.name}）`);
      }
    }
  }
  // 词表归一：兵器/配角表的旧写法在加载后带规范 id，且黎明之剑放行集不含维多利亚
  const ww = bank['weapons-artifacts'].western_weapons.find(x => x.id === 'ww_01');
  assert.ok(ww.worlds.includes('victorian_gothic') && !ww.worlds.includes('western_fantasy'), '左轮应只归维多利亚/爱德华两书');
  assert.deepEqual(routing.bookWorlds.books.limingzhijian.worldTags, ['western_fantasy']);
  assert.equal(handFit(bank['poses-combat'].combat_spell_aerial.find(p => p.id === 'ps_32'), bank['weapons-artifacts'].xianxia_artifacts.find(a => a.id === 'art_24')).ok, false, '托灵珠的姿势不应再接念珠');
});

test('若抽到露背领型，机位自动强绑 ca_back_34_glance（3/4 侧背回眸）', () => {
  const fa = bank['female-attire'];
  const nonOpenBackIds = fa.necklines_back.filter(x => !/露背|open back|lace-up back|backless/i.test(`${x.id} ${x.name} ${x.zh} ${x.en}`)).map(x => x.id);
  const awkwardSil = fa.silhouettes.filter(x => x.family === 'martial' || (bodyFocusAnchorOf(x) && bodyFocusAnchorOf(x) !== 'open_back')).map(x => x.id);
  const res = pickRecipes({ book: 'xuanjianxianzu', gender: 'female', scene: 'standoff', vibe: '清冷', candidates: 1, exclude: [...nonOpenBackIds, ...awkwardSil] }, bank);
  assert.equal(res.recipes[0].visual.camera?.id, 'ca_back_34_glance', '露背剪裁必须自动强绑 3/4 侧背回眸机位');
});

test('通配项轮换：建档期产出 recipeIds，同批在途 meta.json 命中后下一位自动避开刚用过的通配槽位', () => {
  const first = pickRecipes({ book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷', candidates: 1 }, bank);
  const r0 = first.recipes[0];
  assert.ok(Array.isArray(r0.recipeIds) && r0.recipeIds.length >= 10, `应产出完整 recipeIds，实际 ${r0.recipeIds?.length}`);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-recipe-batch-'));
  try {
    for (const cid of ['mock_a', 'mock_b', 'mock_c']) {
      fs.mkdirSync(path.join(tmpDir, cid), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, cid, 'meta.json'), JSON.stringify({ book: 'xuanjianxianzu', recipeIds: r0.recipeIds }), 'utf8');
    }
    const second = pickRecipes({ book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷', candidates: 1, workBookDir: tmpDir }, bank);
    const r1 = second.recipes[0];
    for (const [label, get] of [['廓形', r => r.attire.silhouette], ['姿势', r => r.action.pose], ['机位', r => r.visual.camera], ['光影', r => r.visual.lighting], ['留白', r => r.visual.vignette], ['特效', r => r.action.spellFx]]) {
      assert.notEqual(get(r1)?.id, get(r0)?.id, `同批在途已用后，下一位角色的${label}通配槽位应自动避开`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('批内流派配额：同批在途某流派已满 3 人，主装束优先换别的流派', () => {
  const sil = bank['female-attire'].silhouettes;
  const martialIds = sil.filter(x => x.family === 'martial' && !x.identity?.length && (x.worlds || []).includes('eastern_xianxia')).slice(0, 3);
  assert.ok(martialIds.length >= 1);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-recipe-fam-'));
  try {
    ['a', 'b', 'c'].forEach(cid => {
      fs.mkdirSync(path.join(tmpDir, cid), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, cid, 'meta.json'), JSON.stringify({ book: 'xuanjianxianzu', recipeIds: [martialIds[cid.charCodeAt(0) % martialIds.length].id] }), 'utf8');
    });
    const res = pickRecipes({ book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '飒爽', candidates: 3, workBookDir: tmpDir }, bank);
    assert.ok(res.meta.batchFamiliesCapped.includes('martial'), '在途 3 人武修流派应触发配额');
    assert.ok(res.recipes.every(r => r.attire.silhouette?.family !== 'martial'), '触发配额后候选主装束应换别的流派');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('check-design 静态防打架闸：物理/风控类阻断、审美口味类只提醒、否定句豁免、[原文豁免] 标记放行', () => {
  const hit1 = checkConflicts('身着轻甲短战裙配素白细麻长内袍');
  assert.ok(hit1.some(x => x.id === 'cf_short_war_skirt_x_inner_robe'), '应拦截短战裙+长内袍');
  const hit2 = checkConflicts('她双手负于身后悬停半空，另一只手轻捏一枚黄铜怀表');
  assert.ok(hit2.some(x => x.id === 'cf_hands_behind_back_x_handheld'), '应拦截「双手负后 + 又单手持物」的三只手写法');
  const hit3 = checkConflicts('赤足踏波，脚穿白绒鹿皮靴');
  assert.ok(hit3.some(x => x.id === 'cf_barefoot_x_footwear'), '应拦截赤足+鹿皮靴');
  const taste = checkConflicts('大露背交叉系带配高侧开衩至大腿').find(x => x.id === 'cf_openback_x_highslit');
  assert.equal(taste?.severity, 'warn', '露背+高开衩属审美口味，只提醒不阻断');
  assert.equal(checkConflicts('交叉系带露背的修身鱼尾仙裙，完全无高侧开衩，绝非高开衩').filter(x => x.id === 'cf_openback_x_highslit').length, 0, '否定句「完全无高侧开衩」不应误报');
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

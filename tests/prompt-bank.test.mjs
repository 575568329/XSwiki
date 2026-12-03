// 提示词积木库（skills/dbst/prompt-bank/）与场景路由抽选器（pick-recipe.mjs）回归测试
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadBank, bankStats, pickRecipes } from '../analysis/立绘成品/pick-recipe.mjs';

const bank = loadBank();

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
  const checkFiles = ['female-attire', 'male-attire', 'hair-accessories', 'poses-combat', 'weapons-artifacts', 'spell-fx', 'crowd-staging'];
  for (const fname of checkFiles) {
    for (const [gk, gv] of Object.entries(bank[fname])) {
      if (!Array.isArray(gv)) continue;
      for (const item of gv) {
        if (!item || typeof item !== 'object' || !item.id) continue;
        const body = `${item.zh || ''} ${item.en || ''}`;
        assert.ok(!/Mandarin standing-collar|五枚布扣|五枚盘扣/.test(body), `${fname}/${gk}/${item.id} 混入民国五扣校服词`);
        assert.ok(!/\bmodest(?:y)?\b/i.test(item.en || ''), `${fname}/${gk}/${item.id} 英文含 modest 压制词`);
      }
    }
  }
});

test('pickRecipes：玄鉴女修战斗场景吐出 3 套互不重样配方，且高侧开衩受配额限制 ≤1', () => {
  const res = pickRecipes({ book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷', candidates: 3 }, bank);
  assert.equal(res.recipes.length, 3);
  assert.equal(res.meta.styleRef, 'FE-013');
  assert.ok(res.meta.paletteSentence.length > 5);

  const silIds = new Set(res.recipes.map(r => r.attire.silhouette?.id).filter(Boolean));
  const hemIds = new Set(res.recipes.map(r => r.attire.hemsLegs?.id).filter(Boolean));
  const poseIds = new Set(res.recipes.map(r => r.action.pose?.id).filter(Boolean));
  assert.equal(silIds.size, 3, '3 套候选廓形应互不重复');
  assert.equal(hemIds.size, 3, '3 套候选下摆应互不重复');
  assert.equal(poseIds.size, 3, '3 套候选姿势应互不重复');

  const slitCount = res.recipes.filter(r => /高侧开衩|高开衩|side slit/i.test(`${r.attire.hemsLegs?.name || ''}${r.attire.hemsLegs?.en || ''}`)).length;
  assert.ok(slitCount <= 1, `3 套候选中高侧开衩应 ≤1，实际 ${slitCount}`);
});

test('pickRecipes：玄鉴男修近战武将自动匹配东方战甲/冷兵器/水墨特效与远景配角', () => {
  const res = pickRecipes({ book: 'xuanjianxianzu', gender: 'male', scene: 'battle_melee', vibe: '凶悍', weapon: '锤', candidates: 3 }, bank);
  assert.equal(res.recipes.length, 3);
  assert.ok(res.recipes[0].attire.mainAttire, '应产出男性战甲/服饰');
  assert.ok(res.recipes[0].action.weapon, '战斗场景应匹配兵器');
  assert.match(`${res.recipes[0].action.weapon.name}${res.recipes[0].action.weapon.zh}`, /锤/);
  assert.ok(res.recipes[0].action.spellFx?.styleChannel !== 'pen_fh040_fd012', '东方书不应抽到西幻钢笔特效');
  assert.ok(res.recipes[0].action.crowdStaging?.separationRule, '远景配角必须附带空间隔离合同');
});

test('pickRecipes：诡秘西幻女角自动切 FH-040 与西幻服制/纹样/非凡特效，绝不串东方纹样', () => {
  const res = pickRecipes({ book: 'guimizhizhu', gender: 'female', scene: 'western_combat', vibe: '妩媚', candidates: 2 }, bank);
  assert.equal(res.meta.world, 'western_fantasy');
  assert.equal(res.meta.styleRef, 'FH-040');
  for (const r of res.recipes) {
    assert.ok(r.action.spellFx?.styleChannel !== 'ink_fe013', '西幻书不应抽到东方水墨特效');
    if (r.styling.motif?.books) {
      assert.ok(
        r.styling.motif.books.some(b => b === 'guimizhizhu' || /western|all/.test(b)),
        `西幻纹样不应跨书串入: ${r.styling.motif.id}`
      );
    }
  }
});

test('pickRecipes：若抽到露背领型，机位自动强绑 ca_back_34_glance（3/4 侧背回眸）', () => {
  const nonOpenBackIds = bank['female-attire'].necklines_back
    .filter(x => !/露背|open back|lace-up back|backless/i.test(`${x.id} ${x.name} ${x.zh} ${x.en}`))
    .map(x => x.id);
  const res = pickRecipes({
    book: 'xuanjianxianzu',
    gender: 'female',
    scene: 'palace_court',
    vibe: '清冷',
    candidates: 1,
    exclude: nonOpenBackIds,
  }, bank);
  assert.equal(res.recipes[0].visual.camera?.id, 'ca_back_34_glance', '露背剪裁必须自动强绑 3/4 侧背回眸机位');
});

test('pickRecipes：建档期产出 recipeIds，且读取同书工作区 meta.json.recipeIds 自动降权防撞款', () => {
  const first = pickRecipes({ book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷', candidates: 1 }, bank);
  const ids = first.recipes[0].recipeIds;
  assert.ok(Array.isArray(ids) && ids.length >= 10, `应产出完整 recipeIds 列表，实际 ${ids?.length}`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-recipe-batch-'));
  try {
    // 模拟同批前 2 位已建档尚未入库的角色都用了这套 recipeIds
    for (const cid of ['mock_a', 'mock_b']) {
      const cdir = path.join(tmpDir, cid);
      fs.mkdirSync(cdir, { recursive: true });
      fs.writeFileSync(path.join(cdir, 'meta.json'), JSON.stringify({ book: 'xuanjianxianzu', recipeIds: ids }), 'utf8');
    }
    const second = pickRecipes({
      book: 'xuanjianxianzu',
      gender: 'female',
      scene: 'battle_spell',
      vibe: '清冷',
      candidates: 1,
      workBookDir: tmpDir,
    }, bank);
    assert.notEqual(
      second.recipes[0].attire.silhouette?.id,
      first.recipes[0].attire.silhouette?.id,
      '同批在建 meta.json 命中后，下一位角色应自动避开刚用过的廓形积木'
    );
    assert.notEqual(
      second.recipes[0].action.pose?.id,
      first.recipes[0].action.pose?.id,
      '同批在建 meta.json 命中后，下一位角色应自动避开刚用过的姿势积木'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pickRecipes 语义配对守护：男角零女性妆饰与无故僧侣、战斗零文戏配角与坐姿下摆、兵器与姿势不互斥', () => {
  const maleMelee = pickRecipes({ book: 'xuanjianxianzu', gender: 'male', scene: 'battle_melee', vibe: '凶悍', weapon: '锤', candidates: 3 }, bank);
  for (const r of maleMelee.recipes) {
    const allMaleTxt = JSON.stringify([r.attire, r.styling]);
    assert.ok(!/轻纱面纱|蝶纹|僧侣|光头|戒疤|步摇|花钗/.test(allMaleTxt), `男武将配方不应混入女性妆饰或僧侣词: ${allMaleTxt}`);
    assert.ok(!/渡口舟子|执笔录册|宫娥|侍女/.test(r.action.crowdStaging?.name || ''), `战斗场景不应抽入文戏配角: ${r.action.crowdStaging?.name}`);
    const wName = `${r.action.weapon?.name || ''}${r.action.weapon?.zh || ''}`;
    const pName = `${r.action.pose?.name || ''}${r.action.pose?.zh || ''}`;
    if (/长剑|直刃/.test(wName)) assert.ok(!/挥锤|擎锤/.test(pName), `长剑不应配挥锤姿势: ${pName}`);
    if (/金锤|瓜棱/.test(wName)) assert.ok(!/横剑|拔剑/.test(pName), `金锤不应配剑招姿势: ${pName}`);
  }
  const femSpell = pickRecipes({ book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷', candidates: 3 }, bank);
  for (const r of femSpell.recipes) {
    assert.ok(!/玉台露足踝/.test(r.attire.hemsLegs?.name || ''), '站立施法场景不应抽入坐姿玉台下摆');
    assert.ok(!/渡口舟子|执笔录册/.test(r.action.crowdStaging?.name || ''), `斗法场景不应抽入文戏配角: ${r.action.crowdStaging?.name}`);
  }
});

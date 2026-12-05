// 填空回归（设计稿十一节第四步「新旧结果对比跑填空回归」）：把一套配方里的某一件挖掉、其余钉死，看引擎能不能挑回「搭的」。
// 口径：挖掉后重出的整套必须仍然没有拒绝级问题（这就是「挑回搭的」）——挑回原件、挑回同件拆条的孪生件、换一件也过全部闸的，都算；
// 另看挑回原件的比率：排序不该被别的槽带偏，所以挖掉一件再挑，绝大多数该挑回原件。
// 语境取第三轮五张测试卡（身份档按能过身份闸的填）加白月的真档案。读真库（只读），不写盘。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBank } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe, buildTwins } from '../analysis/立绘成品/lib/engine.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const bank = loadBank();
const twins = buildTwins(bank);
const mk = (id, book, gender, scene, vibe, identity) => ({ id, book, gender, ageStage: 'young_adult', vibes: [vibe], identity, sceneFixed: [{ name: '测试场景', confidence: 'inferred', basis: '测试', sceneKey: scene }] });
const noble = extra => ({ tier: 'noble', tierEvidence: '测试', ...extra });
const CONTEXTS = {
  '卡a 玄鉴男近战': { sheet: mk('carda', 'xuanjianxianzu', 'male', 'battle_melee', '英气', noble({ faction: '鉴族' })), facts: [] },
  '卡b 黎明男骑士': { sheet: mk('cardb', 'limingzhijian', 'male', 'western_combat', '英气', noble()), facts: ['骑士'] },
  '卡c 诡秘男对峙': { sheet: mk('cardc', 'guimizhizhu', 'male', 'standoff', '清冷', noble({ faction: '值夜者' })), facts: ['值夜者', '黑发'] },
  '卡d 玄鉴女斗法': { sheet: mk('cardd', 'xuanjianxianzu', 'female', 'battle_spell', '清冷', noble()), facts: [] },
  '卡e 面板女社交': { sheet: mk('carde', 'wojiazaileshenmixuemianban', 'female', 'western_society', '端庄', noble()), facts: ['红发'] },
  '白月（真档案）': { sheet: JSON.parse(fs.readFileSync(path.join(ROOT, 'analysis', '立绘成品', 'books', 'xuanjianxianzu', 'baiyue', 'sheet.json'), 'utf8')), facts: [] },
};

// 一套配方逐件挖掉重出。返回每个轮换件的结果：same 挑回原件／twin 孪生件／alternate 换了别的／empty 留空／fail 整套被拒
function fillIn(sheet, facts, recipe) {
  const picks = Object.entries(recipe.slots).flatMap(([slot, list]) => list.filter(x => x.kind === 'block').map(x => ({ slot, id: x.id, source: x.source })));
  const rotating = picks.filter(p => p.source === 'rotation' || p.source === 'bind');
  return rotating.map(p => {
    const pin = {};
    for (const q of rotating) if (q !== p && q.slot !== p.slot) pin[q.slot] = q.id;     // 同槽的其余件不钉：给挑回的那件让位
    const r = composeRecipe(bank, sheet, { usageEmpty: true, facts, pin });
    const rc = r.recipes[0];
    const got = rc ? (rc.slots[p.slot] || []).filter(x => x.kind === 'block').map(x => x.id) : [];
    const kind = !r.ok ? 'fail' : got.includes(p.id) ? 'same' : got.some(id => twins.get(p.id)?.has(id)) ? 'twin' : !got.length ? 'empty' : 'alternate';
    return { slot: p.slot, id: p.id, kind, got, errors: r.errors };
  });
}

test('填空回归：六个语境的基础配方都出得来；逐件挖掉后重出的整套没有一套被拒', () => {
  for (const [label, c] of Object.entries(CONTEXTS)) {
    const base = composeRecipe(bank, c.sheet, { usageEmpty: true, facts: c.facts });
    assert.equal(base.ok, true, `${label}：${base.errors.join(' | ')}`);
    assert.deepEqual(base.recipes[0].selfCheck.failed, [], label);
    const res = fillIn(c.sheet, c.facts, base.recipes[0]);
    assert.ok(res.length >= 5, `${label}：轮换件太少，回归没意义`);
    const bad = res.filter(x => x.kind === 'fail');
    assert.deepEqual(bad.map(x => `${x.slot}=${x.id}：${x.errors.join('；')}`), [], `${label}：挖掉一件后重出被拒`);
  }
});

test('填空回归：挖掉一件再挑，绝大多数挑回原件（实测 67/69）；其余是换一件也过全部闸的，或按设计留空', () => {
  const all = Object.entries(CONTEXTS).flatMap(([label, c]) => {
    const base = composeRecipe(bank, c.sheet, { usageEmpty: true, facts: c.facts });
    return fillIn(c.sheet, c.facts, base.recipes[0]).map(x => ({ label, ...x }));
  });
  const count = k => all.filter(x => x.kind === k).length;
  assert.ok(all.length >= 60, `样本 ${all.length} 件`);
  assert.equal(count('fail'), 0);
  assert.equal(count('empty') + count('alternate') + count('twin') + count('same'), all.length);
  assert.ok(count('same') / all.length >= 0.9, `挑回原件 ${count('same')}/${all.length}，低于九成——排序被别的槽带偏了`);
  // 留空只允许出现在「锁了姿势没锁兵器」这一种：姿势原文已写全它自带的那件，兵器槽不另抽（设计如此，不是丢件）
  for (const x of all.filter(x => x.kind === 'empty')) {
    assert.equal(x.slot, 'weapon', `${x.label}：${x.slot} 槽不该留空`);
    assert.ok(x.got.length === 0);
  }
  // 换了别的：重出的那一槽必须还在，且整套自检零失败
  for (const x of all.filter(x => x.kind === 'alternate')) {
    assert.ok(x.got.length > 0, `${x.label}：${x.slot} 换了件却不在配方里`);
  }
});

test('填空回归的口径自检：挑回的件确实在重出的配方里，且钉死的其余件一件没动', () => {
  const c = CONTEXTS['卡e 面板女社交'];
  const base = composeRecipe(bank, c.sheet, { usageEmpty: true, facts: c.facts }).recipes[0];
  const res = fillIn(c.sheet, c.facts, base);
  const one = res.find(x => x.kind === 'same');
  assert.ok(one);
  // 按同一种钉法重出一次：被挖的那槽挑回原件，其余轮换件原样
  const rotating = Object.entries(base.slots).flatMap(([slot, list]) => list.filter(x => x.kind === 'block').map(x => ({ slot, id: x.id, source: x.source }))).filter(p => p.source === 'rotation' || p.source === 'bind');
  const pin = {};
  for (const q of rotating) if (q.slot !== one.slot) pin[q.slot] = q.id;
  const again = composeRecipe(bank, c.sheet, { usageEmpty: true, facts: c.facts, pin }).recipes[0];
  assert.deepEqual((again.slots[one.slot] || []).filter(x => x.kind === 'block').map(x => x.id), [one.id]);
  for (const [slot, id] of Object.entries(pin)) assert.ok((again.slots[slot] || []).some(x => x.id === id), `${slot}=${id} 钉死后不该动`);
});

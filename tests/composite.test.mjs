// 组合件占槽（设计稿第五节 attrs.covers；2026-12-05 第五步收尾补上引擎与校验器这两半）：一件条目占了哪几个槽，
// 抽出它之后那些槽不再另抽。测的是引擎的几条路径（轮换、钉死、档案固定、造型师交回的 outfit、validateOutfit）与 validate-bank 的字段校验。
// 合成条目只加进系统临时目录里的库副本；仓库内文件只读。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadBank, BANK_DIR } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe, validateOutfit } from '../analysis/立绘成品/lib/engine.mjs';
import { adhocSheet } from '../analysis/立绘成品/lib/adhoc-cli.mjs';
import { validateBank } from '../analysis/立绘成品/validate-bank.mjs';

const copyDir = (src, dst) => {                            // 手工递归复制（本机 cpSync 撞中文路径会硬崩）
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
};
const PROBE = { channel: 'work', source: '测试探针（tests/composite.test.mjs，只进临时副本）' };
// 配饰槽的整套行头：占了主装束到腰饰七个衣饰槽，外加兵器
const FULL = {
  id: 'zz_test_full_outfit', slot: 'accessories', name: '测试整套行头',
  zh: '绣金黑礼服外套罩着素色衬衣，下身黑色长裤，腰系银扣腰带，头戴三角帽，佩一柄长剑',
  en: 'gold-embroidered black tailcoat over a plain shirt, black trousers with a silver-buckled belt, a tricorn hat and a long sword at the hip',
  facets: { worlds: ['victorian_gothic'], scenes: ['any'], gender: ['male'] },
  attrs: { kind: 'accessory', formality: 3, layer: 'whole', covers: ['garment', 'neckline', 'sleeve', 'hem', 'outerwear', 'headwear', 'waist', 'weapon'] },
  check: ['头戴三角帽', '黑礼服外套罩着素色衬衣，下身黑色长裤'], rev: 1, status: 'verified', provenance: PROBE,
};
const FULL_COVERS_DRESS = ['garment', 'neckline', 'sleeve', 'hem', 'outerwear', 'headwear', 'waist'];
// 配饰槽的帽件：只占发饰槽
const HAT = {
  id: 'zz_test_bowler_umbrella', slot: 'accessories', name: '测试圆顶硬礼帽雨伞',
  zh: '圆顶硬礼帽压得端正，手边一卷直的雨伞',
  en: 'bowler hat set square, a furled umbrella at hand',
  facets: { worlds: ['victorian_gothic'], scenes: ['western_society'], gender: ['male'], vibes: ['端庄'] },
  attrs: { kind: 'accessory', bodyFocus: ['head'], formality: 2, layer: 'head', covers: ['headwear'] },
  check: ['头戴圆顶硬礼帽', '手边一把卷收笔直的雨伞'], rev: 1, status: 'verified', provenance: PROBE,
};
// 发型件自带整顶帽：只占发饰槽
const CHIGNON = {
  id: 'zz_test_chignon_hat', slot: 'hair', name: '测试低挽髻压软帽',
  zh: '栗色低挽髻压在软帽下，帽纱垂落',
  en: 'chestnut low chignon tucked under a soft hat with a falling veil',
  facets: { worlds: ['victorian_gothic'], scenes: ['western_society'], gender: ['female'], vibes: ['端庄'] },
  attrs: { kind: 'hair', bodyFocus: ['head'], formality: 2, layer: 'head', covers: ['headwear'] },
  check: ['栗色发在低处挽成髻', '软帽压在发髻上'], rev: 1, status: 'verified', provenance: PROBE,
};
const GMZ_M = { book: 'guimizhizhu', gender: 'male', scene: 'western_combat', vibe: '英气' };
const GMZ_M_SOCIETY = { book: 'guimizhizhu', gender: 'male', scene: 'western_society', vibe: '端庄' };
const GMZ_F_SOCIETY = { book: 'guimizhizhu', gender: 'female', scene: 'western_society', vibe: '端庄' };

// 建一个临时库副本并往里加合成条目；返回 { tmp, bank, with(fn) }——with 改副本里的条目后重新加载
function probeBank(t, slot, items) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'composite-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  copyDir(BANK_DIR, tmp);
  const file = path.join(tmp, 'blocks', `${slot}.json`);
  const edit = fn => { const d = JSON.parse(fs.readFileSync(file, 'utf8')); fn(d); fs.writeFileSync(file, JSON.stringify(d, null, 2) + '\n', 'utf8'); };
  edit(d => d.items.push(...items));
  return { tmp, file, edit, bank: () => loadBank(tmp) };
}
const ids = (rc, slot) => (rc.slots[slot] || []).filter(x => x.kind === 'block').map(x => x.id);
const realGarments = b => [...b.byId.values()].filter(it => it.slot === 'garment' && !String(it.id).startsWith('zz_test_')).map(it => it.id);
const assertCoversHeld = (rc, slots) => { for (const s of slots) assert.equal((rc.slots[s] || []).length, 0, `${s} 槽被组合件占了，不该再抽（现有 ${JSON.stringify(rc.slots[s] || [])}）`); };

test('整套行头（配饰槽）：钉死后被占的七个衣饰槽全空、兵器槽不另抽按空手选姿势、自检全过', t => {
  const p = probeBank(t, 'accessories', [FULL]);
  const b = p.bank();
  const r = composeRecipe(b, adhocSheet(b, GMZ_M), { usageEmpty: true, count: 1, pin: { accessories: FULL.id } });
  assert.equal(r.ok, true, r.errors.join(' | '));
  const rc = r.recipes[0];
  assert.deepEqual(ids(rc, 'accessories'), [FULL.id]);
  assertCoversHeld(rc, FULL_COVERS_DRESS);
  assert.equal(rc.weapon, null, '组合件自带兵器：兵器槽不另抽');
  assert.ok(rc.pose?.id, '战斗场景照样要有姿势（按空手选）');
  assert.ok(ids(rc, 'pose').length && ids(rc, 'motif').length, '没被占的槽照常抽');
  assert.deepEqual(rc.selfCheck.failed, []);
  assert.ok(rc.warnings.some(w => w.includes('自带兵器') && w.includes('兵器槽不另抽')), rc.warnings.join(' | '));
  const check = rc.checks.find(c => c.name === '组合件占槽');
  assert.ok(check?.ok && check.detail.includes('测试整套行头'), JSON.stringify(check));
});

test('轮换路径：轮到主装束槽时组合件提前参与竞争，抽中后它就是主装束；没有它时这个语境直接拒绝', t => {
  const p = probeBank(t, 'accessories', [FULL]);
  const b = p.bank();
  const sheet = adhocSheet(b, GMZ_M);
  const others = realGarments(b);
  const r = composeRecipe(b, sheet, { usageEmpty: true, count: 1, exclude: others });
  assert.equal(r.ok, true, r.errors.join(' | '));
  const rc = r.recipes[0];
  assert.deepEqual(ids(rc, 'accessories'), [FULL.id]);
  assert.equal(rc.slots.accessories[0].source, 'rotation');
  assertCoversHeld(rc, FULL_COVERS_DRESS);
  assert.equal(rc.weapon, null);
  assert.deepEqual(rc.selfCheck.failed, []);
  const why = rc.reasons.find(x => x.id === FULL.id)?.why || [];
  assert.ok(why.some(w => w.startsWith('组合件：一并占了') && w.includes('garment')), why.join(' / '));
  const none = composeRecipe(b, sheet, { usageEmpty: true, count: 1, exclude: [...others, FULL.id] });
  assert.equal(none.ok, false);
  assert.ok(none.errors.some(e => e.includes('主装束槽没有可用积木')), none.errors.join(' | '));
});

test('被占的槽里已有档案固定项：钉死的组合件进不了本套并说清；档案同时固定两件时都保留、只提醒', t => {
  const p = probeBank(t, 'accessories', [FULL]);
  const b = p.bank();
  const base = adhocSheet(b, GMZ_M);
  const coatFixed = { ...base, attireFixed: [{ slot: 'garment', blockId: 'ma_wes_09', confidence: 'inferred', basis: '测试' }] };
  const clash = composeRecipe(b, coatFixed, { usageEmpty: true, count: 1, pin: { accessories: FULL.id } });
  assert.equal(clash.ok, false);
  assert.ok(clash.errors.some(e => e.includes('是组合件') && e.includes('garment 槽')), clash.errors.join(' | '));
  const both = { ...base, attireFixed: [{ slot: 'accessories', blockId: FULL.id, confidence: 'inferred', basis: '测试' }, { slot: 'garment', blockId: 'ma_wes_09', confidence: 'inferred', basis: '测试' }] };
  const r = composeRecipe(b, both, { usageEmpty: true, count: 1 });
  assert.equal(r.ok, true, r.errors.join(' | '));
  const rc = r.recipes[0];
  assert.deepEqual(ids(rc, 'accessories'), [FULL.id]);
  assert.deepEqual(ids(rc, 'garment'), ['ma_wes_09'], '两件都是档案固定项，都保留');
  assert.deepEqual(rc.selfCheck.failed, [], '档案同时固定的两件不算撞');
  assert.ok(rc.warnings.some(w => w.includes('档案同时固定了组合件') && w.includes('garment')), rc.warnings.join(' | '));
});

test('组合件自带兵器、本套另有兵器约束（--weapon）：轮换与钉死两条路都进不了池', t => {
  const p = probeBank(t, 'accessories', [FULL]);
  const b = p.bank();
  const sheet = adhocSheet(b, GMZ_M);
  const pinned = composeRecipe(b, sheet, { usageEmpty: true, count: 1, pin: { accessories: FULL.id }, weapon: '锤' });
  assert.equal(pinned.ok, false);
  assert.ok(pinned.errors.some(e => e.includes('自带兵器')), pinned.errors.join(' | '));
  const others = realGarments(b);
  const rotated = composeRecipe(b, sheet, { usageEmpty: true, count: 1, exclude: others, weapon: '锤' });
  assert.equal(rotated.ok, false, '只剩这一件主装束候选时，带兵器约束的套里不能有它');
  assert.ok(rotated.errors.some(e => e.includes('主装束槽没有可用积木')), rotated.errors.join(' | '));
});

test('造型师交回的 outfit（validateOutfit）：只带组合件能过；再往它所占的槽里放一件就不过，不论两件的先后', t => {
  const p = probeBank(t, 'accessories', [FULL]);
  const b = p.bank();
  const sheet = adhocSheet(b, GMZ_M);
  const good = validateOutfit(b, sheet, { slots: { accessories: [{ kind: 'block', id: FULL.id, rev: 1 }] } });
  assert.equal(good.ok, true, good.errors.join(' | '));
  assert.deepEqual(ids(good.recipe, 'accessories'), [FULL.id]);
  assertCoversHeld(good.outfit, FULL_COVERS_DRESS);
  const entries = [['accessories', FULL.id], ['garment', 'ma_wes_09']];
  for (const order of [entries, [...entries].reverse()]) {
    const slots = Object.fromEntries(order.map(([slot, id]) => [slot, [{ kind: 'block', id, rev: 1 }]]));
    const bad = validateOutfit(b, sheet, { slots });
    assert.equal(bad.ok, false, `${order.map(o => o[0]).join('→')} 的顺序应不过`);
    assert.ok(bad.errors.some(e => e.includes('组合件') && e.includes('garment')), bad.errors.join(' | '));
  }
});

test('只占发饰槽的件：发型件自带整顶帽、配饰槽的帽件，抽中后发饰槽都留空（发饰照抽的档位下也一样）', t => {
  const p = probeBank(t, 'accessories', [HAT]);
  const b = p.bank();
  const hat = composeRecipe(b, adhocSheet(b, GMZ_M_SOCIETY), { usageEmpty: true, count: 1, full: true, pin: { accessories: HAT.id } });
  assert.equal(hat.ok, true, hat.errors.join(' | '));
  assert.deepEqual(ids(hat.recipes[0], 'accessories'), [HAT.id]);
  assert.equal((hat.recipes[0].slots.headwear || []).length, 0, '帽子已由配饰件带了，发饰槽不再抽');
  assert.ok(ids(hat.recipes[0], 'garment').length && !ids(hat.recipes[0], 'garment').includes(HAT.id), '主装束照常另抽');
  const q = probeBank(t, 'hair', [CHIGNON]);
  const b2 = q.bank();
  const chignon = composeRecipe(b2, adhocSheet(b2, GMZ_F_SOCIETY), { usageEmpty: true, count: 1, full: true, pin: { hair: CHIGNON.id } });
  assert.equal(chignon.ok, true, chignon.errors.join(' | '));
  assert.deepEqual(ids(chignon.recipes[0], 'hair'), [CHIGNON.id]);
  assert.equal((chignon.recipes[0].slots.headwear || []).length, 0, '帽子已由发型件带了，发饰槽不再抽');
});

test('validate-bank：attrs.covers 只能列衣饰类槽位与 weapon、不列自己的槽、不重复、至少一项，只有衣饰类条目能登记', t => {
  const p = probeBank(t, 'accessories', [FULL]);
  assert.deepEqual(validateBank(p.tmp).errors, [], '合成条目本身要能过校验，否则下面的用例说明不了问题');
  const cases = [
    [it => { it.attrs.covers = ['garment', 'garment']; }, '同一个槽重复列了'],
    [it => { it.attrs.covers = ['garment', 'pose']; }, '不能占 "pose"'],
    [it => { it.attrs.covers = ['garment', 'camera']; }, '不能占 "camera"'],
    [it => { it.attrs.covers = ['garment', 'accessories']; }, '不能列自己的槽'],
    [it => { it.attrs.covers = []; }, '至少一项'],
    [it => { it.attrs.covers = 'garment'; }, '至少一项'],
  ];
  for (const [mutate, expected] of cases) {
    p.edit(d => mutate(d.items.find(it => it.id === FULL.id)));
    const errs = validateBank(p.tmp).errors.filter(e => e.id === FULL.id && e.path === 'attrs.covers');
    assert.ok(errs.some(e => e.msg.includes(expected)), `期望「${expected}」，实得 ${JSON.stringify(errs)}`);
  }
  // 姿势槽的条目登记组合件占槽：槽位不对
  const poseFile = path.join(p.tmp, 'blocks', 'pose.json');
  const poseData = JSON.parse(fs.readFileSync(poseFile, 'utf8'));
  const firstPose = poseData.items[0].id;
  poseData.items[0].attrs.covers = ['weapon'];
  fs.writeFileSync(poseFile, JSON.stringify(poseData, null, 2) + '\n', 'utf8');
  const errs = validateBank(p.tmp).errors.filter(e => e.id === firstPose && e.path === 'attrs.covers');
  assert.ok(errs.some(e => e.msg.includes('pose 槽不是衣饰类槽位')), JSON.stringify(errs));
});

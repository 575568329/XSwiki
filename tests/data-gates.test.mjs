// 用户 2026-12-05 批准的数据修正（「按照你的推荐先做」）守住：制度符号类纹样每条都放得了行、归属校验也认词条、
// 平民料子槽每本书至少 3 条。来由见 docs/新旧引擎并行对比-20261205.md 第四节与设计稿十一节「第五步」一段。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBank, BANK_DIR } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe } from '../analysis/立绘成品/lib/engine.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const bank = loadBank();
const item = id => bank.byId.get(id);
const sheet = (id, book, sceneKey, identity, extra = {}) => ({ id, book, gender: 'female', ageStage: 'young_adult', identity, sceneFixed: [{ name: '测试场景', confidence: 'inferred', basis: '测试', sceneKey }], ...extra });
const whyOf = (book, sceneKey, identity, facts, ids) => composeRecipe(bank, sheet('datagates', book, sceneKey, identity), { usageEmpty: true, facts, explainIds: ids }).explained;
const SCENE_OF = book => ['limingzhijian', 'guimizhizhu', 'wojiazaileshenmixuemianban'].includes(book) ? 'western_society' : 'sect_quiet';

test('不变量：制度符号类纹样每条都放得了行——文案里带组织名，或登记了身份词条、拿词条当事实能放行', () => {
  const org = [...bank.byId.values()].filter(it => it.slot === 'motif' && ['sect_identity', 'heraldry'].includes(it.attrs?.meaningClass));
  assert.ok(org.length >= 10);
  for (const m of org) {
    const words = m.attrs?.identity || [];
    if (!words.length) {
      // 没登记词条的，文案里必须有能对上的组织名（拿文案里 2–4 字的词当事实试一遍放行即可）
      const text = `${m.name}${m.zh}${m.en}`;
      const hit = /帝国|骑士团|军团|教会/.exec(text);
      assert.ok(hit, `${m.name}（${m.id}）既没登记身份词条，文案里也没有组织名——归属校验会永久挡住它`);
      assert.equal(whyOf(m.facets.books[0], SCENE_OF(m.facets.books[0]), { tier: 'royal', tierEvidence: '测试' }, [hit[0]], [m.id])[m.id].relaxed, null, `${m.name} 带「${hit[0]}」该放行`);
      continue;
    }
    const e = whyOf(m.facets.books[0], SCENE_OF(m.facets.books[0]), { tier: m.attrs.minStatusTier === 'royal' ? 'royal' : 'noble', tierEvidence: '测试' }, [words[0]], [m.id])[m.id];
    assert.equal(e.relaxed, null, `${m.name}（${m.id}）带「${words[0]}」该放行，实际被 ${e.relaxed} 挡着`);
  }
});

test('归属校验认词条：李家的弯月湖波纹只给事实里带「李家」的人物，观化道的照样挡住', () => {
  const royal = { tier: 'royal', tierEvidence: '测试' };
  assert.equal(whyOf('xuanjianxianzu', 'sect_quiet', royal, [], ['mo_crescent_lakewave', 'mo_bronze_mirror']).mo_crescent_lakewave.relaxed, 'identity');
  assert.equal(whyOf('xuanjianxianzu', 'sect_quiet', royal, ['观化道'], ['mo_crescent_lakewave']).mo_crescent_lakewave.relaxed, 'identity', '观化道的人物不该配上李家的袖纹');
  for (const [id, fact] of [['mo_crescent_lakewave', '玄鉴李家'], ['mo_bronze_mirror', '李家'], ['mo_tarot_emblem', '塔罗会成员'], ['mo_storm_sigil', '风暴教会'], ['mo_gear_thorn', '巡查总署'], ['mo_laurel_gold_brooch', '古典学会'], ['mo_clan_sigil', '魂族'], ['mo_sleeve_green_flame', '七玄门']]) {
    const m = item(id);
    assert.equal(whyOf(m.facets.books[0], SCENE_OF(m.facets.books[0]), royal, [fact], [id])[id].relaxed, null, `${m.name} 带「${fact}」该放行`);
  }
});

test('斗破设计锁推荐的两条纹样放开了：有斗气阶位的配徽章金星，有本命异火的配离火符文；都不是的照样不配', () => {
  const noble = { tier: 'noble', tierEvidence: '测试' };
  assert.equal(whyOf('doupocangqiong', 'sect_quiet', noble, ['斗者·三星'], ['mo_badge_goldstar']).mo_badge_goldstar.relaxed, null);
  assert.equal(whyOf('doupocangqiong', 'sect_quiet', noble, [], ['mo_badge_goldstar']).mo_badge_goldstar.relaxed, 'identity');
  assert.equal(item('mo_lihuo_rune').attrs.meaningClass, 'religion_ward', '离火符文是本命异火的火印，不是组织标识');
  assert.equal(whyOf('doupocangqiong', 'sect_quiet', noble, ['本命异火：陨落心炎'], ['mo_lihuo_rune']).mo_lihuo_rune.relaxed, null);
  assert.equal(whyOf('doupocangqiong', 'sect_quiet', noble, [], ['mo_lihuo_rune']).mo_lihuo_rune.relaxed, 'identity');
});

test('平民料子槽：身份档没填（按平民取严）时每本书至少 3 条已转正的料子可选', () => {
  const fabrics = [...bank.byId.values()].filter(it => it.slot === 'fabric');
  for (const book of Object.keys(bank.routing.bookWorlds.books)) {
    const e = whyOf(book, SCENE_OF(book), {}, [], fabrics.map(f => f.id));
    const ok = fabrics.filter(f => (f.facets?.books || []).includes(book) || (f.facets?.books || []).some(b => String(b).startsWith('shared_')))
      .filter(f => e[f.id] && e[f.id].relaxed === null && f.status !== 'candidate' && f.status !== 'suspect');
    assert.ok(ok.length >= 3, `${book} 的平民料子只有 ${ok.length} 条：${ok.map(f => f.name).join('、')}`);
  }
});

test('改过的 13 件积木与成套 a 都在台账里对得上（rev 与 edit 事件）', () => {
  const ledgerDir = path.join(ROOT, 'analysis', '立绘成品', 'ledger');
  const events = fs.readdirSync(ledgerDir).filter(f => /^events-\d{4}\.jsonl$/.test(f)).flatMap(f => fs.readFileSync(path.join(ledgerDir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
  const edited = new Map(events.filter(e => e.type === 'edit').map(e => [`${e.block.kind}:${e.block.id}`, e.block.rev]));
  for (const id of ['mo_crescent_lakewave', 'mo_bronze_mirror', 'mo_sleeve_green_flame', 'mo_lihuo_rune', 'mo_badge_goldstar', 'mo_clan_sigil', 'mo_gear_thorn', 'mo_laurel_gold_brooch', 'mo_tarot_emblem', 'mo_storm_sigil', 'fb_fine_hemp', 'fb_coarse_hemp', 'fb_grey_coarse_wool']) {
    assert.equal(item(id).rev, 2, `${id} 该是 rev 2`);
    assert.equal(edited.get(`block:${id}`), 2, `${id} 在台账里没有 rev 2 的 edit 事件`);
  }
  const a = bank.ensembleById.get('ens_xuanjianxianzu_tiger_spirit_armor');
  assert.equal(a.slots.motif.rev, item('mo_bronze_mirror').rev, '成套 a 的成员 rev 要跟着积木走');
  assert.equal(edited.get(`ensemble:${a.id}`), a.rev);
});

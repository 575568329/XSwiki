// 第四步（设计稿 5.2、第九、十节）的回归测试：六种搭配方式、成套层、潮流包、钉死槽位、造型师在环的校验器、命令行。
// 读真库（只读）；写操作全部落在系统临时目录（临时库副本、临时工作区）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank, BANK_DIR } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe, outfitOf, validateOutfit, STRATEGIES, STRATEGY_ZH } from '../analysis/立绘成品/lib/engine.mjs';
import { validateEnsembles, effectiveStatus, mostConservative, ensembleUsable, ensembleFromRecipe } from '../analysis/立绘成品/lib/ensembles.mjs';
import { validateTrends, boostWeights } from '../analysis/立绘成品/lib/trends.mjs';
import { recompute, healthCheck, blockKey } from '../analysis/立绘成品/lib/ledger.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const bank = loadBank();
const inTemp = label => fs.mkdtempSync(path.join(os.tmpdir(), label));
const run = args => spawnSync('node', [path.join(TOOLS, 'pick-recipe.mjs'), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const item = id => bank.byId.get(id);
const name = id => item(id)?.name || id;
const ids = (rc, slot) => (rc.slots[slot] || []).filter(x => x.kind === 'block').map(x => x.id);
const mkSheet = (id, book, gender, sceneKey, vibe, extra = {}) => ({ id, book, gender, ageStage: 'young_adult', vibes: [vibe], identity: {}, sceneFixed: [{ name: '测试场景', confidence: 'inferred', basis: '测试', sceneKey: sceneKey }], ...extra });
const compose = (sheet, opts = {}) => composeRecipe(bank, sheet, { usageEmpty: true, ...opts });
const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJSON = (f, data) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(data, null, 2) + '\n', 'utf8'); };
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) { const s = path.join(src, e.name), d = path.join(dst, e.name); if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d); }
}
// 临时库副本：改数据用（成套、潮流包、成员状态），真库不动。返回 { dir, cleanup }
const scratchBank = () => { const root = inTemp('bank-scratch-'); const dir = path.join(root, 'prompt-bank'); copyDir(BANK_DIR, dir); return { dir, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }; };
// 光影槽的潮流机制测试（下面「潮流包…」三条）要隔离掉「机位的条款要轮廓光时，光影先挑写轮廓光的」这条规矩（engine 的 cameraWantsRim）：
// 这几份玄鉴女·宗门的档案轮换到的机位正是 3/4 侧背回眸机位，不隔离的话写轮廓光的那件永远排最前、权重顶不动别的件（2026-12-06 加规矩后查出）
const composeNoRim = (b, sheet, opts) => composeRecipe(b, sheet, { exclude: ['ca_back_34_glance'], ...opts });
const baiyueSheet = JSON.parse(fs.readFileSync(path.join(TOOLS, 'books', 'xuanjianxianzu', 'baiyue', 'sheet.json'), 'utf8'));
const ENS_E = 'ens_wojiazaileshenmixuemianban_wool_suit_gloves';
const royal = extra => ({ tier: 'royal', tierEvidence: '测试', ...extra });
const panel = (id, extra = {}, identity = royal({ faction: '帝国' })) => mkSheet(id, 'wojiazaileshenmixuemianban', 'female', 'western_society', '端庄', { identity, ...extra });

// ---------- 成套层（第九节） ----------
test('成套层：真库的三份草稿读得出来、过骨架校验；有效状态取自己与成员里最保守的', () => {
  assert.deepEqual(bank.ensembles.map(e => e.id).sort(), ['ens_limingzhijian_knight_charge', ENS_E, 'ens_xuanjianxianzu_tiger_spirit_armor']);
  assert.deepEqual(bank.ensembleProblems, []);
  const v = validateEnsembles(bank);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
  assert.equal(v.stats.ensembles, 3);
  assert.deepEqual(v.stats.byType, { outfit: 3 });
  for (const e of bank.ensembles) {
    assert.equal(e.file, `${e.id}.json`);
    assert.equal(e.status, 'candidate');                                     // 新登记的一律候选
    assert.equal(e.provenance.channel, 'work');
    assert.ok(e.provenance.source.includes('盲审通过'));
    assert.equal(effectiveStatus(bank, e), 'candidate');
    assert.ok(Object.keys(e.slots).length >= 5);
    assert.ok(!Object.keys(e.slots).some(s => ['camera', 'light', 'vignette', 'fx', 'crowd'].includes(s)), '视觉槽不进成套');
  }
  // 成员里有候选的：种子 a 的「魁梧猛将」、种子 b 的「乱蓬短发」「及膝长皮靴」
  const candMembers = e => Object.values(e.slots).filter(ref => item(ref.id).status === 'candidate').map(ref => ref.id);
  assert.deepEqual(candMembers(bank.ensembleById.get('ens_xuanjianxianzu_tiger_spirit_armor')), ['ma_bod_04']);
  assert.deepEqual(candMembers(bank.ensembleById.get('ens_limingzhijian_knight_charge')), ['ha_mal_29', 'ha_wai_12']);
  assert.equal(mostConservative('verified', 'candidate'), 'candidate');
  assert.equal(mostConservative('verified', 'candidate', 'suspect'), 'suspect');
  assert.equal(mostConservative('retired', 'candidate', 'verified'), 'retired');
  assert.equal(mostConservative(), 'verified');
  assert.equal(effectiveStatus(bank, { status: 'verified', slots: { garment: { id: 'no_such_block' } } }), 'suspect');   // 成员不在库里按可疑
  assert.equal(effectiveStatus(bank, { status: 'candidate', slots: {} }), 'candidate');
});

test('成套层：成员改版或被降可疑后整套先用不了（防坏积木经由成套这条侧门进配方）', () => {
  const { dir, cleanup } = scratchBank();
  try {
    const f = path.join(dir, 'ensembles', `${ENS_E}.json`);
    const original = readJSON(f);
    const ctx = { book: 'wojiazaileshenmixuemianban', gender: 'female', scene: 'western_society' };
    const why = (b, ens) => ensembleUsable(b, ens, ctx, () => null).why.join('；');
    assert.equal(ensembleUsable(loadBank(dir), original, ctx, () => null).ok, true);
    // 成员 fa_slv_12 记的 rev 是 2（等于积木改过版）
    writeJSON(f, { ...original, slots: { ...original.slots, sleeve: { ...original.slots.sleeve, rev: 2 } } });
    const b2 = loadBank(dir);
    assert.ok(why(b2, readJSON(f)).includes('已改版'));
    assert.ok(validateEnsembles(b2).warnings.some(w => w.startsWith(`ensembles/${ENS_E}.json:${ENS_E}:slots.sleeve.rev`) && w.includes('改过版')));
    // 成员 fa_slv_12 标成 suspect：有效状态跟着变，整套不可用
    writeJSON(f, original);
    const sf = path.join(dir, 'blocks', 'sleeve.json');
    const slotFile = readJSON(sf);
    writeJSON(sf, { ...slotFile, items: slotFile.items.map(x => x.id === 'fa_slv_12' ? { ...x, status: 'suspect' } : x) });
    const b3 = loadBank(dir);
    assert.equal(effectiveStatus(b3, original), 'suspect');
    assert.ok(why(b3, original).includes('整套可疑'));
    assert.ok(validateEnsembles(b3).warnings.some(w => w.includes('slots.sleeve.id') && w.includes('及肘长手套') && w.includes('suspect')));
    // 引擎侧：方式 2 不再用这套
    const r = composeRecipe(b3, panel('enssuspect'), { strategy: 'ensemble_first', usageEmpty: true });
    assert.equal(r.ok, false);
    assert.ok(r.errors[0].includes('整套可疑'));
  } finally { cleanup(); }
});

test('成套层校验：缺字段、id 写法、放错槽位、引用不存在的积木、公式没留轮换槽、出处不写、场景键不对——逐条报清', () => {
  const { dir, cleanup } = scratchBank();
  try {
    const good = readJSON(path.join(dir, 'ensembles', `${ENS_E}.json`));
    const wildcard = Object.keys(bank.slots.wildcard);
    const cases = {
      'bad_id.json': { ...good, id: 'Bad-ID' },
      'ens_missing.json': { ...good, id: 'ens_missing', book: undefined },
      'ens_wrongslot.json': { ...good, id: 'ens_wrongslot', slots: { ...good.slots, hem: good.slots.sleeve } },
      'ens_noblock.json': { ...good, id: 'ens_noblock', slots: { ...good.slots, hem: { kind: 'block', id: 'no_such_block', rev: 1 } } },
      'ens_formula.json': { ...good, id: 'ens_formula', type: 'formula', leaveEmpty: wildcard.filter(s => !(s in good.slots)) },
      'ens_overlap.json': { ...good, id: 'ens_overlap', leaveEmpty: ['sleeve'] },
      'ens_nosrc.json': { ...good, id: 'ens_nosrc', provenance: { channel: 'original', source: '' } },
      'ens_badscene.json': { ...good, id: 'ens_badscene', scenes: ['no_such_scene'] },
      'ens_badgender.json': { ...good, id: 'ens_badgender', gender: 'unknown' },
    };
    for (const [f, data] of Object.entries(cases)) writeJSON(path.join(dir, 'ensembles', f), data);
    const v = validateEnsembles(loadBank(dir));
    const has = (file, frag) => v.errors.some(e => e.startsWith(`ensembles/${file}`) && e.includes(frag));
    assert.ok(has('bad_id.json', '不合 id 写法') && has('bad_id.json', '文件名须与 id 一致'));
    assert.ok(has('ens_missing.json', 'book 缺必填字段'));
    assert.ok(has('ens_wrongslot.json', '放错了槽位'));
    assert.ok(has('ens_noblock.json', '没有的积木'));
    assert.ok(has('ens_formula.json', '至少留一个槽位'));
    assert.ok(has('ens_overlap.json', '同时出现在 slots 与 leaveEmpty'));
    assert.ok(has('ens_nosrc.json', '出处不能为空') && has('ens_nosrc.json', '必附章节'));
    assert.ok(has('ens_badscene.json', '不是场景规范键'));
    assert.ok(has('ens_badgender.json', '须为词表 gender 的值'));
    assert.equal(v.errors.filter(e => e.startsWith(`ensembles/${ENS_E}`)).length, 0, '原来那份不该报错');
    // 坏 JSON 记进 problems
    fs.writeFileSync(path.join(dir, 'ensembles', 'ens_broken.json'), '{ not json', 'utf8');
    const b2 = loadBank(dir);
    assert.ok(b2.ensembleProblems.some(p => p.includes('ens_broken.json')));
    assert.ok(validateEnsembles(b2).errors.some(e => e.includes('ens_broken.json')));
  } finally { cleanup(); }
});

test('从配方起草成套：默认锁衣饰与造型骨干、视觉槽与留白金标不进、同槽只留一件、不存在的记下来', () => {
  const items = ['fa_sil_21', 'fa_slv_12', 'ha_fem_19', 'ps_76', 'cs_28', 'ca_frontal_centered', 'vm_xuanpaper_pure_margin', 'ha_wai_12', 'no_such_block', 'fa_slv_20'].map(id => ({ id, rev: 1 }));
  const a = ensembleFromRecipe(bank, { id: 'ens_test_draft', book: 'wojiazaileshenmixuemianban', gender: 'female', scenes: ['western_society'], items, provenance: { channel: 'work', source: '测试' } });
  assert.deepEqual(Object.keys(a.ens.slots), ['garment', 'sleeve', 'hair', 'footwear']);
  assert.equal(a.ens.type, 'outfit'); assert.equal(a.ens.rev, 1); assert.equal(a.ens.status, 'candidate');
  assert.equal(a.ens.slots.footwear.rev, 1);
  assert.deepEqual(Object.fromEntries(a.dropped.map(d => [d.id, d.why])), {
    ps_76: '不在锁定范围', cs_28: '视觉槽／留白金标不进成套', ca_frontal_centered: '视觉槽／留白金标不进成套',
    'vm_xuanpaper_pure_margin': '视觉槽／留白金标不进成套', no_such_block: '不在库里', fa_slv_20: '同槽位已有 fa_slv_12',
  });
  const b = ensembleFromRecipe(bank, { id: 'ens_test_draft2', book: 'x', gender: 'female', scenes: ['sect_quiet'], items, withPose: true, lock: ['garment', 'pose'] });
  assert.deepEqual(Object.keys(b.ens.slots), ['garment', 'pose']);
  assert.equal(a.ens.vibes, undefined);
});

// ---------- 潮流包（第十节） ----------
// 临时库里只留本测试写的潮流包：真库从 2026-12-05 起开着三份包，不清掉的话同一件会被再乘一层权重，基线也带着真库的潮流
const onlyOwnTrends = dir => { const tdir = path.join(dir, 'blocks', 'trend'); for (const f of fs.readdirSync(tdir)) if (f.endsWith('.json')) fs.unlinkSync(path.join(tdir, f)); return tdir; };
test('潮流包：只有开着的包生效、同一积木多包取乘积；坏条目逐条报；指向已转正件只提醒', () => {
  const { dir, cleanup } = scratchBank();
  try {
    const tdir = path.join(dir, 'blocks', 'trend');
    for (const f of fs.readdirSync(tdir)) if (f.endsWith('.json')) fs.unlinkSync(path.join(tdir, f));   // 真库里的潮流包不参与这个测试（2026-12-05 起真库有三份开着、一份关着）
    writeJSON(path.join(tdir, 'trend_2026-12_a.json'), { id: 'trend_2026-12_a', kind: 'trend', asOf: '2026-12', enabled: true, boost: [{ ref: 'ps_03', weight: 2, why: '测试' }, { ref: 'fa_sil_01', weight: 3, why: '测试' }] });
    writeJSON(path.join(tdir, 'trend_2026-12_b.json'), { id: 'trend_2026-12_b', kind: 'trend', asOf: '2026-12', enabled: false, boost: [{ ref: 'ps_03', weight: 10, why: '测试' }] });
    writeJSON(path.join(tdir, 'trend_2026-11_c.json'), { id: 'trend_2026-11_c', kind: 'trend', asOf: '2026-11', enabled: true, boost: [{ ref: 'ps_03', weight: 1.5, why: '测试' }], newCandidates: [{ ref: 'ma_bod_04', note: '候选' }, { ref: 'fa_sil_01', note: '已转正' }] });
    let b = loadBank(dir);
    assert.equal(b.trends.length, 3);
    assert.deepEqual(b.trendProblems, []);
    let v = validateTrends(b);
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.warnings, [`blocks/trend/trend_2026-11_c.json:trend_2026-11_c:newCandidates[1].ref 指向的「${name('fa_sil_01')}」已不是候选（verified）——newCandidates 只登记候选件，转正后这一条可以删`]);
    assert.deepEqual(v.stats, { packs: 3, enabled: 2, boosts: 4, newCandidates: 2 });
    const w = boostWeights(b);
    assert.equal(w.get('ps_03'), 3);                                         // 2 × 1.5；关着的包不算
    assert.equal(w.get('fa_sil_01'), 3);
    assert.equal(w.size, 2);
    // 真库（2026-12-05 用户按推荐定：三份开着、宽袖大摆关着）：权重表只含开着那三份的成员，权重都收在轻偏好档（主力 2、其余 1.5）
    const rw = boostWeights(bank);
    const onIds = bank.trends.filter(t => t.enabled).flatMap(t => t.boost.map(b => b.ref));
    assert.deepEqual([...rw.keys()].sort(), [...onIds].sort(), '真库的权重表该正好是开着的三份包的成员');
    assert.deepEqual([...new Set(rw.values())].sort((a, b) => a - b), [1.5, 2], '真库的潮流权重只该有 2 与 1.5 两档（用户 12-05「光影要有约束不要滥用」）');
    assert.equal(bank.trends.filter(t => !t.enabled).map(t => t.id).join(), 'trend_2026-12_wide_drape', '真库里只有宽袖大摆这一份关着');
    writeJSON(path.join(tdir, 'trend_bad.json'), { id: 'trend_bad', kind: 'pack', asOf: '2026-13', enabled: 'yes', boost: [{ ref: 'no_such_block', weight: 0, why: '' }], newCandidates: [{ ref: 'ps_03', note: '' }] });
    b = loadBank(dir);
    v = validateTrends(b);
    for (const frag of ['kind 固定填 trend', 'YYYY-MM', 'enabled 要是布尔值', 'weight 要是大于 0 的数', 'why 要写依据', '没有的积木：no_such_block', 'note 要写说明']) assert.ok(v.errors.some(e => e.includes(frag)), frag);
    assert.deepEqual(boostWeights(b), w);                                    // 坏条目不进权重表
    fs.writeFileSync(path.join(tdir, 'trend_broken.json'), '{ nope', 'utf8');
    assert.ok(loadBank(dir).trendProblems.some(p => p.includes('trend_broken.json')));
  } finally { cleanup(); }
});

test('潮流包权重进 least-used：没领先时有效使用次数＝usage／weight；比池内最少用的多用 2 次后权重再大也救不回来（潮流加权暂停）；只调排序、不放宽准入；关掉即恢复原排序', () => {
  const { dir, cleanup } = scratchBank();
  try {
    const tdir = onlyOwnTrends(dir);
    const sheet = mkSheet('trendcase', 'xuanjianxianzu', 'female', 'sect_quiet', '清冷', { identity: { tier: 'noble', tierEvidence: '测试' } });
    const base = composeRecipe(loadBank(dir), sheet, { usageEmpty: true }).recipes[0];
    const top = ids(base, 'garment')[0];
    assert.equal(top, 'fa_sil_24');
    const usage = entries => ({ exact: new Map(entries), global: new Map(), probe: new Map(), inFlight: new Set(), inFlightRecipes: new Map() });
    assert.equal(ids(composeRecipe(loadBank(dir), sheet, { usage: usage([[top, 15]]) }).recipes[0], 'garment')[0], 'fa_sil_11', '用量 15 次后排第一的主装束应掉下去');
    const garmentIds = bank.files.garment.items.filter(it => !bank.templates.has(it.id)).map(it => it.id);
    const eligible = garmentIds.filter(id => composeRecipe(bank, sheet, { usageEmpty: true, explainIds: garmentIds }).explained[id].strict === null);
    assert.ok(eligible.length >= 5 && eligible.includes(top), `可进的主装束太少，测试没有分辨力：${eligible.length}`);
    const tf = path.join(tdir, 'trend_2026-12_test.json');
    writeJSON(tf, { id: 'trend_2026-12_test', kind: 'trend', asOf: '2026-12', enabled: true, boost: [{ ref: top, weight: 1000, why: '测试：本月偏好' }] });
    // 别的件一次没用、它已经用了 15 次：权重 1000 也不拉回来（用户 2026-12-05「光影要有约束不要滥用」）
    assert.equal(ids(composeRecipe(loadBank(dir), sheet, { usage: usage([[top, 15]]) }).recipes[0], 'garment')[0], 'fa_sil_11', '比池内最少用的多用了 15 次：潮流加权暂停，排序与不加权一字不差');
    // 大家都用了 15 次、它没领先：有效用量降到 0.015，回到最前
    const on = composeRecipe(loadBank(dir), sheet, { usage: usage(eligible.map(id => [id, 15])) }).recipes[0];
    assert.equal(ids(on, 'garment')[0], top, '没领先时加权后有效用量降到 0.015，应回到最前');
    assert.ok(on.reasons.find(t => t.slot === 'garment' && t.id === top).why.some(w => w.includes('潮流加权 ÷1000')), JSON.stringify(on.reasons.find(t => t.slot === 'garment')));
    assert.equal(on.usage.find(u => u.id === top).used, 0.015);
    // 只领先 1 次：偏好分与轮换提速都按一半折算
    const half = composeRecipe(loadBank(dir), sheet, { usage: usage(eligible.map(id => [id, id === top ? 16 : 15])) }).recipes[0];
    assert.equal(ids(half, 'garment')[0], top, '领先 1 次：提携减半，仍在前头');
    const hw = half.reasons.find(t => t.slot === 'garment' && t.id === top).why.join('，');
    assert.ok(hw.includes('领先 1 次，按 0.5 折算') && hw.includes('潮流加权 ÷31.62'), hw);
    assert.ok(Math.abs(half.usage.find(u => u.id === top).used - 16 / Math.sqrt(1000)) < 1e-9, `领先 1 次时的有效用量应是 16÷√1000：${half.usage.find(u => u.id === top).used}`);
    writeJSON(tf, { id: 'trend_2026-12_test', kind: 'trend', asOf: '2026-12', enabled: false, boost: [{ ref: top, weight: 1000, why: '测试' }] });
    assert.equal(ids(composeRecipe(loadBank(dir), sheet, { usage: usage([[top, 15]]) }).recipes[0], 'garment')[0], 'fa_sil_11', '关掉就恢复原排序');
    // 加权放宽不了准入：给一件这个人物进不了的积木（别的书的专属主装束）加权，它照样不进配方
    writeJSON(tf, { id: 'trend_2026-12_test', kind: 'trend', asOf: '2026-12', enabled: true, boost: [{ ref: 'fa_sil_21', weight: 1000, why: '测试' }] });
    const still = composeRecipe(loadBank(dir), sheet, { usageEmpty: true, explainIds: ['fa_sil_21', top] });
    assert.equal(still.ok, true);
    assert.ok(!still.recipes[0].items.some(x => x.id === 'fa_sil_21'));
    assert.equal(still.explained.fa_sil_21.strict, 'books');
    assert.equal(still.explained.fa_sil_21.relaxed, 'books');
    assert.equal(still.explained[top].strict, null);
    assert.equal(still.explained[top].slot, 'garment');
    assert.equal(composeRecipe(loadBank(dir), sheet, { usageEmpty: true, explainIds: ['no_such_block'] }).explained.no_such_block.slot, null);
  } finally { cleanup(); }
});

test('潮流包在零用量下也改得了抽选：偏好分 8×log2(weight)、封顶 24；关掉或权重 1 即原样；到顶后权重再大也一样；加权放宽不了准入', () => {
    const { dir, cleanup } = scratchBank();
    try {
      const sheet = mkSheet('trendzero', 'xuanjianxianzu', 'female', 'sect_quiet', '清冷', { identity: { tier: 'noble', tierEvidence: '测试' } });
      onlyOwnTrends(dir);
      const base = composeNoRim(loadBank(dir), sheet, { usageEmpty: true }).recipes[0];
    const tf = path.join(dir, 'blocks', 'trend', 'trend_2026-12_zero.json');
    const run = (ref, weight, enabled = true) => { writeJSON(tf, { id: 'trend_2026-12_zero', kind: 'trend', asOf: '2026-12', enabled, boost: [{ ref, weight, why: '测试' }] }); return composeNoRim(loadBank(dir), sheet, { usageEmpty: true }); };
    // 光影槽没有被档案固定、用量全零——只靠 usage／weight 时这里权重不起作用（2026-12-05 实测 1152 个槽位全一样）
    const lightIds = bank.files.light.items.map(it => it.id);
    const top = ids(base, 'light')[0];
    assert.ok(lightIds.includes(top), `基线光影 ${top}`);
    assert.equal(ids(run(top, 4, false).recipes[0], 'light')[0], top, '关着的包不生效');
    assert.equal(ids(run(top, 1).recipes[0], 'light')[0], top, '权重 1 不加分');
    const acc = composeNoRim(loadBank(dir), sheet, { usageEmpty: true, explainIds: lightIds }).explained;
    const eligible = lightIds.filter(id => acc[id].strict === null);
    const barred = lightIds.filter(id => acc[id].strict !== null);
    assert.ok(eligible.length >= 3 && barred.length >= 1, `光影槽可进 ${eligible.length} 件、进不了 ${barred.length} 件`);
    const flipped = w => new Set(eligible.filter(id => id !== top && ids(run(id, w).recipes[0], 'light')[0] === id));
    const f2 = flipped(2), f4 = flipped(4);
    assert.ok(f4.size >= 1, '权重 4 至少让一件原本没选中的可进件排到最前');
    for (const id of f2) assert.ok(f4.has(id), `权重 2 能顶上来的 ${id}，权重 4 也该能`);
    const f16 = flipped(16), f1000 = flipped(1000);
    assert.deepEqual([...f1000], [...f16], '权重 16 已到封顶 24，再大也不多加分');
    assert.ok(f16.size < eligible.length, `封顶 24 只是倾向，不是每件都能被顶上来（到顶能 ${f16.size}／可进 ${eligible.length}）`);
    const pick = [...f4][0];
    assert.ok(run(pick, 4).recipes[0].reasons.find(t => t.slot === 'light' && t.id === pick).why.some(w => w.includes('潮流包加权 ×4')));
    for (const id of barred) assert.ok(!ids(run(id, 1000).recipes[0], 'light').includes(id), `进不了的 ${id} 加权 1000 也进不了`);
  } finally { cleanup(); }
});

test('命令行 --bank 指临时副本时照样读得到设计锁：本书禁用词仍拦在配方层（原先读不到就静默跳过，到设计闸才拦）', () => {
  const { dir, cleanup } = scratchBank();                 // 临时库旁边没有 books/design-lock.json
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-fallback-'));
  try {
    // 遮天禁用「交领」：把一件交领领口当原文固定项——库里挡不下固定项，但成套闸要硬拒并报出是哪一件
    fs.mkdirSync(path.join(work, 'books', 'zhetian', 'lockcase'), { recursive: true });
    writeJSON(path.join(work, 'books', 'zhetian', 'lockcase', 'sheet.json'), mkSheet('lockcase', 'zhetian', 'female', 'sect_quiet', '清冷', { attireFixed: [{ slot: 'neckline', blockId: 'fa_nec_11', confidence: 'stated', evidence: '测试' }] }));
    const r = run(['--character', 'zhetian/lockcase', '--work', work, '--bank', dir, '--no-usage']);
    assert.notEqual(r.status, 0, '命中本书禁用词的固定项该让配方被拒');
    assert.match(`${r.stdout}${r.stderr}`, /禁用词/);
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, /找不到设计锁/);
  } finally { cleanup(); fs.rmSync(work, { recursive: true, force: true }); }
});

test('潮流包防滥用：领先折算——加权件比轮换队首多用了 2 次，偏好分与轮换提速一起归零、回到原排序；只看相对领先；权重到顶档与半个槽被加权时校验器提醒', () => {
  const { dir, cleanup } = scratchBank();
  try {
    const sheet = mkSheet('trendlead', 'xuanjianxianzu', 'female', 'sect_quiet', '清冷', { identity: { tier: 'noble', tierEvidence: '测试' } });
    const tf = path.join(onlyOwnTrends(dir), 'trend_2026-12_lead.json');
    const lightIds = bank.files.light.items.filter(it => !bank.templates.has(it.id)).map(it => it.id);
    const acc = composeNoRim(bank, sheet, { usageEmpty: true, explainIds: lightIds }).explained;
    const eligible = lightIds.filter(id => acc[id].strict === null);
    const usageOf = entries => ({ exact: new Map(entries), global: new Map(), probe: new Map(), inFlight: new Set(), inFlightRecipes: new Map() });
    const pickWith = (ref, usage) => { writeJSON(tf, { id: 'trend_2026-12_lead', kind: 'trend', asOf: '2026-12', enabled: true, boost: [{ ref, weight: 4, why: '测试' }] }); const r = composeNoRim(loadBank(dir), sheet, { usage }); return r.recipes[0]; };
    const top = ids(composeNoRim(loadBank(dir), sheet, { usageEmpty: true }).recipes[0], 'light')[0];   // 原排序：临时库此刻没有潮流包（真库开着包，不能拿真库当原排序）
    // 找一件原本不在最前、零用量时权重 4 能顶到最前的可进件（原本就在最前的那件测不出「回到原排序」）
    const pick = eligible.find(id => id !== top && ids(pickWith(id, usageOf([])), 'light')[0] === id);
    assert.ok(pick, '应有一件原本不在最前、能被权重 4 顶上来');
    const whyOf = rc => (rc.reasons.find(t => t.slot === 'light' && t.id === pick)?.why || []).join('，');
    assert.ok(whyOf(pickWith(pick, usageOf([]))).includes('潮流包加权 ×4') && !/暂停|折算/.test(whyOf(pickWith(pick, usageOf([])))), '用量持平时提携全额');
    // 两处一起归零才回得去：只归零偏好分的话，「有效用量＝用量÷权重」还让这件把 2 次用量记成 0.5 次、少扣 6 分（2026-12-05 补漏前的形态）
    assert.equal(ids(pickWith(pick, usageOf([[pick, 2]])), 'light')[0], top, '比轮换队首多用了 2 次：偏好分与轮换提速都归零，回到原排序（这件没被选中，所以配方理由里也不会有它）');
    const half = pickWith(pick, usageOf([[pick, 1]]));
    if (ids(half, 'light')[0] === pick) assert.match(whyOf(half), /领先 1 次，按 0\.5 折算/);
    assert.equal(ids(pickWith(pick, usageOf(eligible.map(id => [id, 2]))), 'light')[0], pick, '只看相对领先：大家都用了 2 次，提携照常');
    // 自己就是队首时拿第二件当基准：自然排最前的件被加权、比别的件多用 1 次，提携按一半算（拿自己当基准的话永远「没领先」、提携全额）
    writeJSON(tf, { id: 'trend_2026-12_lead', kind: 'trend', asOf: '2026-12', enabled: true, boost: [{ ref: top, weight: 4, why: '测试' }] });
    const selfLead = composeNoRim(loadBank(dir), sheet, { usage: usageOf(eligible.map(id => [id, id === top ? 5 : 4])) }).recipes[0];
    assert.equal(ids(selfLead, 'light')[0], top, '领先队首 1 次的件提携减半，仍排最前');
    assert.match((selfLead.reasons.find(t => t.slot === 'light' && t.id === top)?.why || []).join('，'), /潮流包加权 ×4（领先 1 次，按 0\.5 折算）/);
    // 校验器的防滥用提醒
    const waist = bank.files.waist.items.filter(it => !bank.templates.has(it.id)).slice(0, 7).map(it => ({ ref: it.id, weight: 2, why: '测试' }));
    writeJSON(tf, { id: 'trend_2026-12_lead', kind: 'trend', asOf: '2026-12', enabled: true, boost: [{ ref: 'ps_03', weight: 8, why: '测试' }, ...waist] });
    const v = validateTrends(loadBank(dir));
    assert.ok(v.warnings.some(w => w.includes('权重 8 已到顶档')), v.warnings.join('；'));
    assert.ok(v.warnings.some(w => /把 waist 槽的 7\/\d+ 件都加了权/.test(w)), v.warnings.join('；'));
    assert.deepEqual(validateTrends(bank).warnings, [], '真库开着的三份潮流包不该触发防滥用提醒');
  } finally { cleanup(); }
});

test('潮流包有约束：按用量轮换模拟 60 回，加权件只在领先轮换队首 0–1 次时被提携、连着最多两回，被提携的回数不超过一半；其余时候与不开包一样按排序轮换', () => {
  const { dir, cleanup } = scratchBank();
  try {
    const sheet = mkSheet('trendshare', 'xuanjianxianzu', 'female', 'sect_quiet', '清冷', { identity: { tier: 'noble', tierEvidence: '测试' } });
    const tf = path.join(onlyOwnTrends(dir), 'trend_2026-12_share.json');
    const lightIds = bank.files.light.items.filter(it => !bank.templates.has(it.id)).map(it => it.id);
    const eligible = lightIds.filter(id => composeNoRim(bank, sheet, { usageEmpty: true, explainIds: lightIds }).explained[id].strict === null);
    assert.ok(eligible.length >= 6, `光影槽可进的件太少，模拟没有分辨力：${eligible.length}`);
    const pack = (ref, weight, enabled) => { writeJSON(tf, { id: 'trend_2026-12_share', kind: 'trend', asOf: '2026-12', enabled, boost: [{ ref, weight, why: '测试' }] }); return loadBank(dir); };
    const first = b => ids(composeNoRim(b, sheet, { usageEmpty: true }).recipes[0], 'light')[0];
    const baseTop = first(pack(eligible[0], 4, false));
    const pick = eligible.find(id => id !== baseTop && first(pack(id, 4, true)) === id);
    assert.ok(pick, '应有一件原本不在最前、权重 4 能顶上来');
    // 一回出一套、只把光影槽的选用记进用量，60 回。被提携＝这一回抽到加权件、且理由里带「潮流包加权 ×」（不带「暂停」）
    const run = enabled => {
      const b = pack(pick, 4, enabled);
      const usage = { exact: new Map(), global: new Map(), probe: new Map(), inFlight: new Set(), inFlightRecipes: new Map() };
      const count = new Map(); let firstAt = -1, assisted = 0, streak = 0, maxStreak = 0;
      for (let i = 0; i < 60; i++) {
        const rc = composeNoRim(b, sheet, { usage }).recipes[0];
        const id = ids(rc, 'light')[0];
        usage.exact.set(id, (usage.exact.get(id) || 0) + 1);
        count.set(id, (count.get(id) || 0) + 1);
        if (id === pick && firstAt < 0) firstAt = i;
        const helped = id === pick && (rc.reasons.find(t => t.slot === 'light' && t.id === pick)?.why || []).some(w => /^潮流包加权 ×/.test(w));
        streak = helped ? streak + 1 : 0;
        maxStreak = Math.max(maxStreak, streak);
        if (helped) assisted++;
      }
      return { count, firstAt, assisted, maxStreak };
    };
    const off = run(false), on = run(true);
    const nOff = off.count.get(pick) || 0, nOn = on.count.get(pick) || 0;
    assert.equal(on.firstAt, 0, '零用量时开着包：第一回就该抽到加权件（否则这个测试没在测潮流）');
    assert.notEqual(off.firstAt, 0, '关着包时第一回不该是它（它原本不在最前）');
    assert.ok(on.maxStreak <= 2, `不该连着被提携超过 2 回（实际最多连着 ${on.maxStreak} 回）`);
    assert.ok(on.assisted <= 30, `被提携的回数不该超过一半（60 回里 ${on.assisted} 回；加权件共抽到 关 ${nOff} 回、开 ${nOn} 回）`);
  } finally { cleanup(); }
});

test('光影与场面时辰对位：档案场面写明夜晚就不配黄昏／夕阳的光，写明黄昏或白昼就不配月光；没写的照旧；钉死也过这一条', () => {
  const mk = (id, name) => mkSheet(id, 'xuanjianxianzu', 'female', 'standoff', '清冷', { identity: { tier: 'noble', tierEvidence: '测试' }, sceneFixed: [{ name, confidence: 'inferred', basis: '测试', sceneKey: 'standoff' }] });
  const night = mk('tonnight', '星河古路夜行'), day = mk('tonday', '残阳如血的城头'), plain = mk('tonplain', '城头对峙');
  const DUSK = /黄昏|夕阳|日落|残阳|暮色/, MOON = /月光|冷月|月色|夜雾|星辉/;
  const lightsOf = sheet => { const out = new Set(); for (const scene of ['standoff', 'sect_quiet', 'travel_water_wind']) for (const rc of composeRecipe(bank, sheet, { usageEmpty: true, count: 3, scene }).recipes) { const id = ids(rc, 'light')[0]; if (id) out.add(id); } return [...out]; };
  const text = id => bank.byId.get(id).name + bank.byId.get(id).zh;
  const lNight = lightsOf(night), lDay = lightsOf(day), lPlain = lightsOf(plain);
  assert.ok(lNight.length >= 3 && lDay.length >= 3 && lPlain.length >= 5, `抽到的光影太少，测试没有分辨力：夜 ${lNight.length}、昼 ${lDay.length}、无时辰 ${lPlain.length}`);
  assert.deepEqual(lNight.filter(id => DUSK.test(text(id))), [], '夜晚的场面不该抽到黄昏／夕阳的光');
  assert.deepEqual(lDay.filter(id => MOON.test(text(id))), [], '黄昏或白昼的场面不该抽到月光的光');
  assert.ok(lPlain.some(id => DUSK.test(text(id))) && lPlain.some(id => MOON.test(text(id))), '没写时辰的场面两类都抽得到');
  const pinned = composeRecipe(bank, night, { usageEmpty: true, pin: { light: 'ls_sunset_warm_slant' } });
  assert.equal(pinned.ok, false);
  assert.ok(pinned.errors.some(e => /过不了 light 槽的搭配条件：场面是夜晚/.test(e)), pinned.errors.join('；'));
});

// ---------- 六种搭配方式（5.2） ----------
test('六种搭配方式都接入了：未知方式拒绝；方式 6 默认出 3 套候选并附理由；统一输出 outfitOf', () => {
  assert.deepEqual(STRATEGIES, ['rotation', 'context_first', 'ensemble_first', 'formula', 'stylist_loop', 'pair_scoring']);
  assert.ok(STRATEGIES.every(s => STRATEGY_ZH[s]));
  const sheet = panel('sixways');
  assert.ok(compose(sheet, { strategy: 'nope' }).errors[0].includes('未知搭配方式'));
  const sl = compose(sheet, { strategy: 'stylist_loop' });
  assert.equal(sl.ok, true, sl.errors.join(' | '));
  assert.equal(sl.recipes.length, 3);
  assert.deepEqual(sl.recipes.map(r => r.candidate), [1, 2, 3]);
  assert.ok(sl.recipes.every(r => r.strategy === 'stylist_loop' && r.selfCheck.failed.length === 0));
  assert.ok(new Set(sl.recipes.map(r => JSON.stringify(r.items))).size >= 2, '三套候选不该完全一样');
  for (const rc of sl.recipes) for (const t of rc.reasons) { assert.ok(['rotation', 'bind', 'sheet', 'appearance', 'pin', 'ensemble'].includes(t.source)); assert.ok(Array.isArray(t.why)); }
  assert.equal(compose(sheet, { strategy: 'stylist_loop', count: 1 }).recipes.length, 1);
  assert.equal(compose(sheet, { strategy: 'stylist_loop', count: 9 }).recipes.length, 6);
  const o = outfitOf(sl.recipes[0]);
  assert.equal(o.strategy, 'stylist_loop');
  assert.deepEqual(o.reasons, sl.recipes[0].reasons);
  assert.deepEqual(o.warnings, sl.recipes[0].warnings);
  assert.ok(o.slots.garment.length === 1 && o.slots.garment[0].kind === 'block' && typeof o.slots.garment[0].id === 'string' && Number.isInteger(o.slots.garment[0].rev));
  assert.ok(Object.values(o.slots).flat().every(x => x.kind === 'block' || x.kind === 'text'));
  assert.deepEqual(outfitOf({}).slots, {});
});

test('方式 4 成对打分：权重没校准前只跑两道硬闸；场合差 ≥3 被拒，轮换方式没有这道闸', () => {
  assert.equal(bank.compatibility.pairScoring.weights, null);
  assert.deepEqual(bank.compatibility.pairScoring.hardGates, ['same_slot', 'occasion_gap_ge_3']);
  const sheet = mkSheet('paircase', 'xuanjianxianzu', 'female', 'palace_court', '端庄', { identity: { tier: 'noble', tierEvidence: '测试' } });
  const okCase = compose(sheet, { strategy: 'pair_scoring' });
  assert.equal(okCase.ok, true, okCase.errors.join(' | '));
  assert.deepEqual(okCase.recipes[0].selfCheck.failed, []);
  assert.ok(okCase.recipes[0].checks.some(c => c.name === '同槽位一件' && c.ok) && okCase.recipes[0].checks.some(c => c.name === '场合差' && c.ok));
  assert.ok(!compose(sheet, { strategy: 'rotation' }).recipes[0].checks.some(c => c.name === '场合差'), '轮换方式不跑这两道闸');
  // 朝会场景里的鱼尾长裙（场合 4–5）配一件闺阁玉台件（场合 1）：场合差 3，钉死后事后复核拒绝；其余搭配条件都过得去
  const pin = { garment: 'fa_sil_01', hem: 'fa_hem_11' };
  const pair = compose(sheet, { strategy: 'pair_scoring', pin });
  assert.equal(pair.ok, false);
  assert.ok(pair.errors.some(e => e.includes('场合差硬闸') && e.includes(`${name('fa_sil_01')}×${name('fa_hem_11')}`)), pair.errors.join(' | '));
  assert.deepEqual(pair.recipes[0].selfCheck.failed, ['场合差']);
  assert.deepEqual(pair.recipes[0].pinIssues, []);
  const rot = compose(sheet, { strategy: 'rotation', pin });
  assert.equal(rot.ok, true, rot.errors.join(' | '));
  assert.ok(!rot.errors.some(e => e.includes('场合差')), '轮换方式没有这道闸');
  // 同槽位只管轮换件：原文写死的固定项一个槽可以有几件（白月腰间两件），不算违规
  const by = compose(baiyueSheet, { strategy: 'pair_scoring' });
  assert.equal(by.ok, true, by.errors.join(' | '));
  assert.equal((by.recipes[0].slots.waist || []).length, 2);
});

test('方式 3 上下文先行：先换算出约束对象（场合档、正式度窗口、本书配色、保暖窗口），正式度与配色只调排序不拦截', () => {
  const sheet = mkSheet('ctxcase', 'xuanjianxianzu', 'female', 'sect_quiet', '清冷', { identity: { tier: 'noble', tierEvidence: '测试' } });
  const r = compose(sheet, { strategy: 'context_first' });
  const c = r.constraints;
  assert.equal(c.occasion, 2);
  assert.equal(c.climate, 'temperate');
  assert.deepEqual(c.formalityWindow, { min: 1, max: 3 });
  assert.ok(c.palette.base.includes('素白') && c.palette.accent.includes('暗金'));
  assert.deepEqual(Object.keys(c.warmth), ['garment', 'footwear']);
  assert.equal(c.minor, false);
  assert.equal(r.ok, true, r.errors.join(' | '));
  assert.ok(!r.errors.some(e => e.includes('正式度')), '正式度不进硬闸');
  const whyOf = res => res.recipes[0].reasons.filter(t => t.source === 'rotation').flatMap(t => t.why).join('｜');
  assert.ok(!/正式度|配色/.test(whyOf(compose(sheet, { strategy: 'rotation' }))), '轮换方式不带这两条理由');
  assert.ok(/正式度/.test(whyOf(r)), '上下文先行给每件带正式度的轮换件标出窗口内外');
  // 约束对象各方式都给（场景气候、季节、保暖窗口是公共的）
  assert.ok(compose(sheet, { strategy: 'rotation' }).constraints.warmth.garment);
});

test('方式 2 整套优先：成套当骨架、没锁的槽照常轮换；成员进不了配方时逐套说清；--allow-fallback 才退回轮换', () => {
  const sheet = panel('enscase');
  const r = compose(sheet, { strategy: 'ensemble_first' });
  assert.equal(r.ok, true, r.errors.join(' | '));
  assert.deepEqual(r.ensembles.map(e => e.id), [ENS_E]);
  const rc = r.recipes[0];
  assert.equal(rc.strategyUsed, 'ensemble_first');
  assert.equal(rc.ensemble.id, ENS_E);
  const ens = bank.ensembleById.get(ENS_E);
  const memberIds = Object.values(ens.slots).map(ref => ref.id);
  for (const [slot, ref] of Object.entries(ens.slots)) assert.deepEqual(ids(rc, slot), [ref.id], `${slot} 应是成套成员`);
  for (const list of Object.values(rc.slots)) for (const x of list) if (x.kind === 'block' && memberIds.includes(x.id)) { assert.equal(x.source, 'ensemble'); assert.equal(x.fixed, true); }
  for (const slot of ['neckline', 'hem', 'crowd', 'camera', 'light']) assert.ok((rc.slots[slot] || []).some(x => x.source === 'rotation' || x.source === 'bind'), `${slot} 应轮换出来`);
  assert.equal(rc.reasons[0].source, 'ensemble');
  assert.equal(rc.reasons[0].id, ENS_E);
  assert.ok(rc.reasons[0].why[0].includes('为骨架') && rc.reasons[0].why[1].includes('出处'));
  assert.deepEqual(rc.selfCheck.failed, []);
  const v = validateOutfit(bank, sheet, outfitOf(rc), { usageEmpty: true });
  assert.equal(v.ok, true, v.errors.join(' | '));
  // 身份对不上（没有皇室身份，也没有帝国归属）：展翅鹰徽进不了配方，逐套说清并拒绝
  const plain = mkSheet('enscase2', 'wojiazaileshenmixuemianban', 'female', 'western_society', '端庄');
  const bad = compose(plain, { strategy: 'ensemble_first' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors[0].includes('没有可用的成套') && bad.errors[0].includes('展翅鹰徽') && bad.errors[0].includes('tier_motif_gate'), bad.errors[0]);
  assert.equal(bad.errors[0].split('｜').length, 3, '三套成套各说一条原因');
  const fb = compose(plain, { strategy: 'ensemble_first', allowFallback: true });
  assert.equal(fb.ok, true, fb.errors.join(' | '));
  assert.equal(fb.recipes[0].strategyUsed, 'rotation');
  assert.equal(fb.recipes[0].ensemble, null);
  assert.ok(fb.notes.some(n => n.includes('退回槽位轮换')));
  // 指定一套用不了的成套：不是本书
  const forced = compose(sheet, { strategy: 'ensemble_first', ensemble: 'ens_limingzhijian_knight_charge' });
  assert.equal(forced.ok, false);
  assert.ok(forced.errors[0].includes('指定的成套 ens_limingzhijian_knight_charge'));
  // 指定一套类型不符的（方式 2 只取 outfit）
  assert.ok(compose(sheet, { strategy: 'formula', ensemble: ENS_E }).errors[0].includes('指定的成套'));
  // 探索配额按成员里的候选件数算：种子 b 有两件候选成员，超过每图 1 件，整套先用不了
  const knight = mkSheet('ensknight', 'limingzhijian', 'male', 'western_combat', '英气', { identity: { tier: 'noble', tierEvidence: '测试' } });
  const kb = compose(knight, { strategy: 'ensemble_first', facts: ['骑士'] });
  assert.equal(kb.ok, false);
  assert.ok(kb.errors[0].includes('整套含 2 件候选成员') && kb.errors[0].includes('ha_mal_29') && kb.errors[0].includes('ha_wai_12'), kb.errors[0]);
});

test('方式 5 搭配公式：只取 formula 类成套，锁住的几件当骨架、其余轮换、leaveEmpty 的槽不配；库里没有公式时拒绝', () => {
  const sheet = mkSheet('formcase', 'wojiazaileshenmixuemianban', 'female', 'western_society', '端庄');
  const none = compose(sheet, { strategy: 'formula' });
  assert.equal(none.ok, false);
  assert.ok(none.errors[0].includes('没有可用的搭配公式') && none.errors[0].includes('没有这一类'), none.errors[0]);
  const { dir, cleanup } = scratchBank();
  try {
    writeJSON(path.join(dir, 'ensembles', 'ens_test_formula_wool.json'), {
      id: 'ens_test_formula_wool', book: 'wojiazaileshenmixuemianban', gender: 'female', scenes: ['western_society', 'palace_court'], vibes: ['端庄'], type: 'formula', rev: 1,
      slots: { garment: { kind: 'block', id: 'fa_sil_21', rev: 1 }, sleeve: { kind: 'block', id: 'fa_slv_12', rev: 1 } }, leaveEmpty: ['headwear'],
      provenance: { channel: 'original', source: '第 1 章' }, status: 'verified',
    });
    const b = loadBank(dir);
    assert.deepEqual(validateEnsembles(b).errors, []);
    const r = composeRecipe(b, sheet, { strategy: 'formula', usageEmpty: true });
    assert.equal(r.ok, true, r.errors.join(' | '));
    assert.deepEqual(r.ensembles.map(e => [e.id, e.type, e.status]), [['ens_test_formula_wool', 'formula', 'verified']]);
    const rc = r.recipes[0];
    assert.deepEqual(ids(rc, 'garment'), ['fa_sil_21']);
    assert.deepEqual(ids(rc, 'sleeve'), ['fa_slv_12']);
    assert.equal((rc.slots.headwear || []).length, 0, 'leaveEmpty 的槽不配');
    for (const slot of ['hem', 'fabric', 'pose', 'light']) assert.ok((rc.slots[slot] || []).length, `${slot} 应照常轮换`);
    assert.equal(validateOutfit(b, sheet, outfitOf(rc), { usageEmpty: true }).ok, true);
    // 方式 2 不取公式
    assert.ok(!composeRecipe(b, sheet, { strategy: 'ensemble_first', usageEmpty: true }).ensembles.some(e => e.id === 'ens_test_formula_wool'));
    // 没给身份：公式里没有身份闸后的成员，照样能用
    assert.equal(r.ok, true);
  } finally { cleanup(); }
});

test('档案固定项优先于成套成员：同一槽位成员让位并提醒；人工钉死的也优先于成套成员', () => {
  const sheet = panel('ensover', { attireFixed: [{ slot: 'garment', blockId: 'fa_sil_09', confidence: 'stated', evidence: '第 2 章' }] });
  const r = compose(sheet, { strategy: 'ensemble_first' });
  assert.equal(r.ok, true, r.errors.join(' | '));
  const rc = r.recipes[0];
  assert.deepEqual(ids(rc, 'garment'), ['fa_sil_09']);
  assert.equal(rc.slots.garment[0].source, 'sheet');
  assert.ok(rc.warnings.some(w => w.includes('让位给档案固定项') && w.includes('garment')), rc.warnings.join(' | '));
  assert.deepEqual(ids(rc, 'sleeve'), ['fa_slv_12'], '没被固定项占的成员照常用');
  // 人工钉死优先于成套成员：把成套锁着的发式槽换成另一件这本书准入的发式
  const pinned = compose(sheet, { strategy: 'ensemble_first', pin: { hair: 'ha_fem_20' } });
  assert.equal(pinned.ok, true, pinned.errors.join(' | '));
  assert.deepEqual(ids(pinned.recipes[0], 'hair'), ['ha_fem_20']);
  assert.equal(pinned.recipes[0].slots.hair[0].source, 'pin');
  assert.ok(pinned.recipes[0].warnings.some(w => w.includes('让位给档案固定项或钉死的积木') && w.includes('hair')), pinned.recipes[0].warnings.join(' | '));
  assert.deepEqual(ids(pinned.recipes[0], 'sleeve'), ['fa_slv_12'], '没被占的成员照常用');
});

// ---------- 钉死槽位与校验器（方式 6） ----------
test('钉死槽位与留空：钉死的不轮换；槽位名、积木、槽位对不上直接拒；准入或搭配条件不过就拒；档案固定项优先', () => {
  const sheet = panel('pincase');
  const r = compose(sheet, { pin: { garment: 'fa_sil_21', camera: 'ca_frontal_centered' }, pinEmpty: ['crowd'] });
  assert.equal(r.ok, true, r.errors.join(' | '));
  const rc = r.recipes[0];
  assert.deepEqual(ids(rc, 'garment'), ['fa_sil_21']);
  assert.equal(rc.slots.garment[0].source, 'pin');
  assert.equal(rc.slots.garment[0].fixed, true);
  assert.deepEqual([...rc.pinned].sort(), ['camera', 'garment']);
  assert.deepEqual(rc.pinEmpty, ['crowd']);
  assert.equal((rc.slots.crowd || []).length, 0);
  assert.ok(rc.reasons.find(t => t.slot === 'garment').why[0].includes('人工指定'));
  assert.deepEqual(rc.pinIssues, []);
  assert.ok(compose(sheet, { pin: { nope: 'fa_sil_21' } }).errors[0].includes('不是通配槽位'));
  assert.ok(compose(sheet, { pin: { garment: 'no_such_block' } }).errors[0].includes('没有的积木'));
  assert.ok(compose(sheet, { pin: { garment: 'ha_fem_19' } }).errors[0].includes('放错了槽位'));
  assert.ok(compose(sheet, { pinEmpty: ['nope'] }).errors[0].includes('不是通配槽位'));
  // 准入不过：别的书的专属主装束
  const foreign = compose(sheet, { pin: { garment: 'ma_arm_18' } });
  assert.equal(foreign.ok, false);
  assert.ok(foreign.errors.some(e => e.includes('钉死的') && e.includes('进不了这个人物的配方') && e.includes('books')), foreign.errors.join(' | '));
  assert.equal(foreign.recipes[0].pinIssues[0].level, 'reject');
  // 搭配条件不过：露背的领口配高开衩的下摆（轮换时会被滤掉，钉死后用同一条复核）
  const clash = compose(baiyueSheet, { pin: { hem: 'fa_hem_13' } });
  assert.equal(clash.ok, false);
  assert.ok(clash.errors.some(e => e.includes('露背剪裁不配高开衩')), clash.errors.join(' | '));
  // 档案固定项优先：白月的发式是档案固定项，钉死的发式不生效并提醒
  const over = compose(baiyueSheet, { pin: { hair: 'ha_fem_01' } });
  assert.equal(over.ok, true);
  assert.deepEqual(ids(over.recipes[0], 'hair'), ['ha_fem_12']);
  assert.ok(over.recipes[0].pinIssues.some(x => x.level === 'warn' && x.message.includes('不生效') && x.message.includes('档案固定项')));
  assert.deepEqual(over.recipes[0].pinned, []);
  // 钉死的手持配饰没有空手接：不替你换，整套被拒（轮换出来的是丢弃并提醒）。面板女·双手奉上的姿势 × 金链怀表手杖
  const held = compose(panel('heldcase'), { pin: { pose: 'ps_76', accessories: 'ha_wai_18' } });
  assert.equal(held.ok, false);
  assert.ok(held.errors.some(e => e.includes('手位冲突') && e.includes('整套被拒')), held.errors.join(' | '));
  assert.equal(held.recipes[0].pinIssues[0].level, 'reject');
  // 档案固定了姿势：钉死的姿势不生效
  const poseOver = compose(baiyueSheet, { pin: { pose: 'ps_03' } });
  assert.equal(poseOver.recipes[0].pinned.includes('pose'), false);
  assert.ok(poseOver.recipes[0].pinIssues.some(x => x.message.includes('postureFixed')));
});

test('校验器 validateOutfit（造型师在环）：原样交回能过；换进不搭的件、拿掉原文事实、结构不对都不过，并带理由', () => {
  const sheet = baiyueSheet;
  const base = compose(sheet, { strategy: 'stylist_loop' });
  const first = outfitOf(base.recipes[0]);
  const ok = validateOutfit(bank, sheet, first, { usageEmpty: true });
  assert.equal(ok.ok, true, ok.errors.join(' | '));
  assert.equal(ok.outfit.slots.garment[0].id, first.slots.garment[0].id);
  assert.equal(ok.selfCheck.failed.length, 0);
  assert.ok(ok.checks.length >= 8);
  assert.equal(ok.context.id, 'baiyue');
  const clone = () => structuredClone(first);
  // 下摆换成高开衩：与露背剪裁互斥
  const o2 = clone(); o2.slots.hem = [{ kind: 'block', id: 'fa_hem_13', rev: 1 }];
  const v2 = validateOutfit(bank, sheet, o2, { usageEmpty: true });
  assert.equal(v2.ok, false);
  assert.ok(v2.errors.some(e => e.includes('露背剪裁不配高开衩')), v2.errors.join(' | '));
  assert.ok(v2.warnings.some(w => w.includes('cf_openback_x_highslit')), '引擎的文本互斥提醒要带出来');
  // 档案固定了姿势：不能再给姿势槽
  const o3 = clone(); o3.slots.pose = [{ kind: 'block', id: 'ps_03', rev: 1 }];
  const v3 = validateOutfit(bank, sheet, o3, { usageEmpty: true });
  assert.equal(v3.ok, false);
  assert.ok(v3.errors.some(e => e.includes('postureFixed')));
  // 放错槽位、不存在的积木、一个槽两件轮换件
  const o4 = clone(); o4.slots.crowd = [{ kind: 'block', id: 'fa_sil_01', rev: 1 }];
  assert.ok(validateOutfit(bank, sheet, o4, { usageEmpty: true }).errors.some(e => e.includes('放错了槽位')));
  const o5 = clone(); o5.slots.light = [{ kind: 'block', id: 'no_such_block', rev: 1 }];
  assert.equal(validateOutfit(bank, sheet, o5, { usageEmpty: true }).ok, false);
  const o6 = clone(); o6.slots.hem = [...o6.slots.hem, { kind: 'block', id: 'fa_hem_13', rev: 1 }];
  assert.ok(validateOutfit(bank, sheet, o6, { usageEmpty: true }).errors.some(e => e.includes('放了两件积木')));
  // 结构不对
  for (const bad of [null, {}, { slots: [] }, { slots: { garment: 'x' } }, { slots: { garment: [{ kind: 'bogus' }] } }]) assert.equal(validateOutfit(bank, sheet, bad, { usageEmpty: true }).ok, false, JSON.stringify(bad));
  // 拿掉腰间的档案固定项：引擎按档案补回并提醒（原文事实不能被造型师拿掉）
  const o7 = clone(); delete o7.slots.waist;
  const v7 = validateOutfit(bank, sheet, o7, { usageEmpty: true });
  assert.equal(v7.ok, true, v7.errors.join(' | '));
  assert.equal((v7.outfit.slots.waist || []).length, 2);
  assert.ok(v7.warnings.filter(w => w.includes('引擎已按档案补回')).length >= 1);
  // 留空的槽：写进 leaveEmpty
  const o8 = clone(); delete o8.slots.crowd; o8.leaveEmpty = ['crowd'];
  const v8 = validateOutfit(bank, sheet, o8, { usageEmpty: true });
  assert.equal(v8.ok, true, v8.errors.join(' | '));
  assert.equal((v8.outfit.slots.crowd || []).length, 0);
  // 一件都不给也不留空：不算一套
  assert.equal(validateOutfit(bank, sheet, { slots: {} }, { usageEmpty: true }).ok, false);
});

// ---------- 命令行 ----------
test('命令行：--strategy 六种、--pin、--pin-empty、--outfit、--validate-outfit、--allow-fallback、--ensemble、--as-ensemble；用法错 2', () => {
  const tmp = inTemp('strategies-cli-');
  try {
    const work = path.join(tmp, 'work');
    const dir = path.join(work, 'books', 'xuanjianxianzu', 'baiyue');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(TOOLS, 'books', 'xuanjianxianzu', 'baiyue', 'sheet.json'), path.join(dir, 'sheet.json'));
    const common = ['--character', 'xuanjianxianzu/baiyue', '--no-usage', '--work', work];
    let r = run([...common, '--strategy', 'stylist_loop', '--outfit']);
    assert.equal(r.status, 0, r.stderr);
    const outfits = JSON.parse(r.stdout);
    assert.equal(outfits.length, 3);
    assert.ok(outfits.every(o => o.strategy === 'stylist_loop' && o.slots.garment && o.reasons.length));
    // 造型师在环：把第 1 套原样交回 → 过；把下摆换成高开衩 → 不过，退出 1 并带理由
    const f = path.join(tmp, 'outfit.json');
    fs.writeFileSync(f, JSON.stringify(outfits[0]), 'utf8');
    r = run([...common, '--validate-outfit', f]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('✓ 通过'));
    outfits[0].slots.hem = [{ kind: 'block', id: 'fa_hem_13', rev: 1 }];
    fs.writeFileSync(f, JSON.stringify(outfits[0]), 'utf8');
    r = run([...common, '--validate-outfit', f]);
    assert.equal(r.status, 1);
    assert.ok(r.stdout.includes('✗ 未过') && r.stdout.includes('露背剪裁不配高开衩'), r.stdout);
    assert.ok(r.stdout.includes('重试一次'));
    r = run([...common, '--validate-outfit', f, '--json']);
    assert.equal(JSON.parse(r.stdout).ok, false);
    // --pin 简写与 JSON、--pin-empty（默认画幅不够大，留白小景槽整槽不抽：指定留空只得到一句「不必再指定」；够大的画幅才走「只写金标句」）
    r = run([...common, '--pin', 'crowd=cs_05', '--pin-empty', 'vignette']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('钉死不轮换：crowd') && r.stdout.includes('按指定留空：vignette') && r.stdout.includes('画幅不够大：留白小景槽整槽不抽，不必再指定留空'), r.stdout);
    r = run([...common, '--pin', 'crowd=cs_05', '--pin-empty', 'vignette', '--canvas', '2688x3584']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('留白小景按指定留空：提示词只写留白金标句'), r.stdout);
    r = run([...common, '--pin', '{"garment":"fa_sil_01","light":"ls_moonlight_pillar"}']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('钉死'));
    assert.ok(!r.stdout.includes('成套骨架'));
    // 钉进不搭的件 → 退出 1 并说清
    r = run([...common, '--pin', 'hem=fa_hem_13']);
    assert.equal(r.status, 1);
    assert.ok(r.stdout.includes('露背剪裁不配高开衩'));
    // 方式 2：没有可用成套 → 1；--allow-fallback → 0 并说明；--ensemble 指定 → 1
    r = run([...common, '--strategy', 'ensemble_first']);
    assert.equal(r.status, 1);
    assert.ok(r.stdout.includes('没有可用的成套'));
    r = run([...common, '--strategy', 'ensemble_first', '--allow-fallback']);
    assert.equal(r.status, 0, r.stdout);
    assert.ok(r.stdout.includes('用不上，本套按槽位轮换出'));
    r = run([...common, '--strategy', 'ensemble_first', '--ensemble', 'no_such_ens']);
    assert.equal(r.status, 1);
    assert.ok(r.stdout.includes('指定的成套 no_such_ens'));
    // 方式 4、3
    for (const s of ['pair_scoring', 'context_first']) { r = run([...common, '--strategy', s]); assert.equal(r.status, 0, s + r.stdout + r.stderr); }
    assert.ok(run([...common, '--strategy', 'pair_scoring']).stdout.includes('✓同槽位一件  ✓场合差'));
    // --outfit 被拒时：stdout 空数组、原因在 stderr、退出 1
    r = run([...common, '--strategy', 'formula', '--outfit']);
    assert.equal(r.status, 1);
    assert.deepEqual(JSON.parse(r.stdout), []);
    assert.ok(r.stderr.includes('没有可用的搭配公式'));
    // 用法错
    assert.equal(run([...common, '--pin']).status, 2);
    assert.equal(run([...common, '--pin', 'garment']).status, 2);
    assert.equal(run([...common, '--pin', 'garment=has space']).status, 2);
    assert.equal(run([...common, '--validate-outfit', f, '--outfit']).status, 2);
    assert.equal(run([...common, '--strategy', 'nope']).status, 2);
    assert.equal(run([...common, '--validate-outfit', path.join(tmp, 'missing.json')]).status, 3);
    // --as-ensemble：写进临时库副本（--bank），先过骨架校验；重复 id 不覆盖
    const { dir: bankDir, cleanup } = scratchBank();
    try {
      r = run([...common, '--bank', bankDir, '--as-ensemble', 'ens_test_from_cli']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const file = path.join(bankDir, 'ensembles', 'ens_test_from_cli.json');
      const ens = readJSON(file);
      assert.equal(ens.status, 'candidate');
      assert.equal(ens.book, 'xuanjianxianzu');
      assert.deepEqual(ens.scenes, ['sect_quiet']);
      assert.ok(ens.slots.garment && ens.slots.hair && !ens.slots.camera, '锁衣饰骨干、不锁机位');
      assert.ok(ens.provenance.source.includes('引擎配方：xuanjianxianzu/baiyue'));
      assert.deepEqual(validateEnsembles(loadBank(bankDir)).errors, []);
      r = run([...common, '--bank', bankDir, '--as-ensemble', 'ens_test_from_cli']);
      assert.equal(r.status, 1);
      assert.ok(r.stderr.includes('已有 ens_test_from_cli'));
      r = run([...common, '--bank', bankDir, '--as-ensemble', 'Bad-ID']);
      assert.equal(r.status, 1);
      assert.ok(r.stderr.includes('不合写法'));
      r = run([...common, '--bank', bankDir, '--as-ensemble', 'ens_formula_cli', '--ensemble-type', 'formula', '--ensemble-lock', 'garment,hair']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.deepEqual(Object.keys(readJSON(path.join(bankDir, 'ensembles', 'ens_formula_cli.json')).slots).sort(), ['garment', 'hair']);
      assert.equal(run([...common, '--bank', bankDir, '--as-ensemble', 'ens_x2', '--ensemble-scenes', 'nope']).status, 1);
    } finally { cleanup(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// ---------- 台账 ----------
test('台账：以成套为骨架的配方把成套的使用也记一笔；成套事件的 rev、status 与成套文件对账；成套与潮流包的骨架校验进体检', () => {
  const ens = { kind: 'ensemble', id: ENS_E, rev: 1 };
  const events = [
    { seq: 1, eventId: 't1', type: 'recipe', imageId: 'img-1', character: 'wojiazaileshenmixuemianban/p1', strategy: 'ensemble_first', items: [{ kind: 'block', id: 'fa_sil_21', rev: 1 }], ensemble: ens },
    { seq: 2, eventId: 't2', type: 'baseline', block: ens, status: 'verified' },
  ];
  const rc = recompute(events, { bank });
  const st = rc.blocks.get(blockKey('ensemble', ENS_E));
  assert.ok(st);
  assert.equal(st.kind, 'ensemble');
  assert.deepEqual(st.usageImages, ['img-1']);
  assert.equal(st.status, 'verified');
  const ledger = { files: [], events, problems: [], dropped: 0, missingSeq: 0, seqConflicts: false };
  const h = healthCheck(ledger, { bank });
  assert.ok(h.errors.some(e => e.includes(`ensemble:${ENS_E}`) && e.includes('status 对不上') && e.includes('成套文件 candidate') && e.includes('台账重算 verified')), h.errors.join(' | '));
  events[1].status = 'candidate';
  const h2 = healthCheck({ ...ledger, events }, { bank });
  assert.deepEqual(h2.errors, []);
  assert.equal(h2.stats.ensembles, 3);
  // 引用了不存在的成套：按孤儿引用报
  const h3 = healthCheck({ ...ledger, events: [{ seq: 1, eventId: 't9', type: 'baseline', block: { kind: 'ensemble', id: 'ens_no_such', rev: 1 }, status: 'verified' }] }, { bank });
  assert.ok(h3.errors.some(e => e.includes('没有的 ensemble：ens_no_such')), h3.errors.join(' | '));
  // 骨架校验进体检：临时库里放一份坏成套
  const { dir, cleanup } = scratchBank();
  try {
    writeJSON(path.join(dir, 'ensembles', 'ens_bad.json'), { ...readJSON(path.join(dir, 'ensembles', `${ENS_E}.json`)), id: 'ens_bad', provenance: { channel: 'original', source: '' } });
    const b = loadBank(dir);
    const h4 = healthCheck({ ...ledger, events }, { bank: b });
    assert.ok(h4.errors.some(e => e.includes('成套：ensembles/ens_bad.json:ens_bad:provenance.source 出处不能为空')), h4.errors.join(' | '));
  } finally { cleanup(); }
});

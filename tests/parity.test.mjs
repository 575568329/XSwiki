// 新旧并行对比（第四步）查出来并修掉的几处，逐条守住：本书设计锁禁用词在准入里就挡、探索配额在所有轮换路径里让位、
// 主装束为空时把原因说全、及地下摆不配鞋履、设计锚加分不压过场景贴合、薄纱联动只看袖型／下摆／外披、--max-level 接上。
// 对比口径见 docs/新旧引擎并行对比-20261205.md。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank, BANK_DIR, foldScenes } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe, BIG_CANVAS } from '../analysis/立绘成品/lib/engine.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const bank = loadBank();
const item = id => bank.byId.get(id);
const txtOf = it => `${it?.name || ''}${it?.zh || ''}${it?.en || ''}`;
// 与命令行同一份输入：本书设计锁的禁用词与锚词（lib/character-cli.mjs 的做法）
const LOCK = JSON.parse(fs.readFileSync(path.join(BANK_DIR, '..', 'books', 'design-lock.json'), 'utf8'));
const lockOf = book => { const b = LOCK.books?.[book] || {}; return { bannedWords: [...(b.banned_template || []), ...(b.generic_banned || [])], anchorWords: [...(b.prompt_keys || []), ...Object.values(b.anchors || {}).flat()] }; };
const sheet = (id, book, gender, sceneKey, extra = {}) => ({ id, book, gender, ageStage: 'young_adult', identity: { tier: 'royal', tierEvidence: '测试' }, sceneFixed: [{ name: '测试场景', confidence: 'inferred', basis: '测试', sceneKey }], ...extra });
const compose = (s, opts = {}) => composeRecipe(bank, s, { usageEmpty: true, ...lockOf(s.book), ...opts });
const candCount = rc => rc.items.filter(x => item(x.id)?.status === 'candidate').length;
const TIER = { T0: 0, T1: 1, T2: 2, T3: 3 };

test('本书设计锁的禁用词在准入里就挡：斗破不再抽到「交领」，配方里一件带禁用词的都没有', () => {
  const s = sheet('parityban', 'doupocangqiong', 'female', 'battle_aerial');
  const r = compose(s, { explainIds: ['fa_nec_17'] });
  assert.equal(r.explained.fa_nec_17.strict, 'book_ban');
  assert.equal(r.explained.fa_nec_17.relaxed, 'book_ban', '放宽场景也放不进带禁用词的件');
  assert.ok(r.ok, r.errors.join(' | '));
  const banned = [...(bank.compatibility.globalConflicts || []).filter(g => g.type === 'book_ban' && (g.books || []).includes('doupocangqiong')).flatMap(g => g.when.anyOf), ...lockOf('doupocangqiong').bannedWords];
  for (const [i, scene] of ['battle_aerial', 'standoff', 'sect_quiet', 'western_society'].entries()) {
    const rr = compose(sheet(`parityban${i}`, 'doupocangqiong', 'female', scene));
    assert.ok(rr.ok, `${scene}：${rr.errors.join(' | ')}`);
    for (const x of rr.recipes[0].items) {
    const hit = banned.filter(w => txtOf(item(x.id)).includes(w));
    assert.equal(hit.length, 0, `${scene}：${item(x.id).name}（${x.id}）带本书禁用词 ${hit.join('、')}`);
    }
  }
});

test('本书设计锁的禁用词：钉死带禁用词的件则整套被拒，报出是哪一件、命中哪个词', () => {
  const r = compose(sheet('paritybanpin', 'doupocangqiong', 'female', 'battle_aerial'), { pin: { neckline: 'fa_nec_17' } });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.includes('钉死的「深V交领」') && e.includes('禁用词「交领」') && e.includes('book_ban') && e.includes('neckline=fa_nec_17')), r.errors.join(' | '));
});

test('探索配额在所有轮换路径里让位：抽到第 2 件候选之前就改选已转正的件或留空，不再抽完整套才拒', () => {
  // 第一轮对比里这几处都是「本套含 2 件候选积木」整套被拒（候选出在鞋履、体型、发式、留白小景等不走 pickOne 的槽）。
  // 「配额已满、该槽留空」那条路靠留白小景槽走到，所以按够大的画幅出（默认画幅下留白槽整槽不抽，见画幅闸）
  const cases = [
    ['limingzhijian', 'female', 'standoff'], ['guimizhizhu', 'female', 'standoff'], ['wojiazaileshenmixuemianban', 'male', 'standoff'],
    ['doupocangqiong', 'male', 'battle_aerial'], ['dafengdagengren', 'male', 'standoff'], ['limingzhijian', 'male', 'palace_court', ['将军']],
  ];
  let leftEmpty = 0;
  for (const [book, gender, scene, facts] of cases) {
    const r = compose(sheet(`parityquota${book}${gender}`, book, gender, scene), { facts: facts || [], canvas: BIG_CANVAS });
    assert.ok(r.ok, `${book}·${gender}·${scene}：${r.errors.join(' | ')}`);
    assert.ok(candCount(r.recipes[0]) <= 1, `${book}·${gender}·${scene}：轮换出来的套有 ${candCount(r.recipes[0])} 件候选`);
    assert.ok(!r.errors.some(e => e.includes('exploration quota')), `${book}·${gender}·${scene} 不该再因配额被拒`);
    leftEmpty += r.warnings.filter(w => w.startsWith('探索配额已满：')).length;
  }
  assert.ok(leftEmpty > 0, '至少有一处是靠「配额已满、该槽留空」让位的，否则这条测试没测到那条路径');
});

test('主装束槽为空时把原因说全：黎明之剑男的主装束全挂在身份词条后，给出事实才出', () => {
  const none = compose(sheet('paritygar', 'limingzhijian', 'male', 'standoff'));
  assert.equal(none.ok, false);
  const msg = none.errors.find(e => e.startsWith('garment#1：'));
  assert.ok(msg && msg.includes('主装束槽没有可用积木') && msg.includes('件挂在身份词条后') && msg.includes('将军') && msg.includes('--facts'), msg);
  const withFact = compose(sheet('paritygar', 'limingzhijian', 'male', 'standoff'), { facts: ['将军'] });
  assert.ok(withFact.ok, withFact.errors.join(' | '));
  assert.ok(withFact.recipes[0].slots.garment?.length, '给出「将军」后主装束槽有件');
});

test('及地下摆不配鞋履：下摆垂到脚背、曳地或拖尾时鞋履槽留空；短下摆放行', () => {
  const mk = (id, hemId) => sheet(id, 'xuanjianxianzu', 'female', 'sect_quiet', { vibes: ['清冷'], attireFixed: [{ slot: 'hem', blockId: hemId, confidence: 'inferred', basis: '测试' }] });
  const floor = compose(mk('parityfloor1', 'fa_hem_29'));
  assert.ok(floor.ok, floor.errors.join(' | '));
  assert.equal(floor.recipes[0].slots.footwear, undefined, '鱼尾裙摆曳地：双足被盖住，不该再配鞋履');
  const floor2 = compose(mk('parityfloor2', 'fa_hem_01'));
  assert.ok(floor2.ok, floor2.errors.join(' | '));
  assert.equal(floor2.recipes[0].slots.footwear, undefined, '贴身垂坠至脚背：同上');
  const short = compose(mk('parityfloor3', 'fa_hem_20'));
  assert.ok(short.ok, short.errors.join(' | '));
  assert.ok(!short.warnings.some(w => w.includes('下摆及地遮住双足')), '南疆短裙不在这条规则里');
});

test('设计锚加分不压过场景贴合：放宽场景后，场景命中的件优先于带本书设计锚的非场景件', () => {
  const r = compose(sheet('parityanchor', 'xuanjianxianzu', 'male', 'battle_aerial'));
  assert.ok(r.ok, r.errors.join(' | '));
  const g = item(r.recipes[0].slots.garment[0].id);
  assert.ok(foldScenes(g.facets?.scenes || [], bank.facets).includes('battle_aerial'), `主装束「${g.name}」该带本场景的打标`);
});

test('薄纱联动：文本判据只看袖型／下摆／外披（主装束里的「白纱长冠」不再触发）；料子与光影自己登记的相吸对（binds）照旧生效', () => {
  // 相吸对是库里的数据：ls_backlight_sheer.binds 登了鲛绡、蝉翼薄纱、网纱——配了这些料子就配微逆光（旧引擎没读 binds）
  const bound = compose(sheet('paritysheer', 'xuanjianxianzu', 'male', 'sect_quiet', { attireFixed: [{ slot: 'fabric', blockId: 'fb_jiaoxiao_silk', confidence: 'inferred', basis: '测试' }] }));
  assert.ok(bound.ok, bound.errors.join(' | '));
  assert.ok(bound.warnings.some(w => w.includes('材质联动生效：已选fb_jiaoxiao_silk')), bound.warnings.join(' | '));
  assert.equal(bound.recipes[0].visual.lighting, 'ls_backlight_sheer');
  // 主装束原文带 gauze crown（白纱长冠）：不算薄纱层次——旧抽取器只看袖型与下摆两张表，外披件是从袖组拆出来的
  const crown = compose(sheet('paritysheer2', 'xuanjianxianzu', 'female', 'sect_quiet', { attireFixed: [{ slot: 'garment', blockId: 'ma_rob_05', confidence: 'inferred', basis: '测试' }] }));
  assert.ok(crown.ok, crown.errors.join(' | '));
  assert.ok(!crown.warnings.some(w => w.includes('已选薄纱层次')), crown.warnings.filter(w => w.includes('材质联动')).join(' | '));
});

test('--max-level（旧入口的同名参数）：露肤档上限按它执行，与档案 exposureCap 取低；出界是用法错误', () => {
  const base = sheet('paritylevel', 'wojiazaileshenmixuemianban', 'female', 'western_society', { identity: { tier: 'royal', tierEvidence: '测试', faction: '帝国' } });
  const capped = compose(base, { maxLevel: 1 });
  assert.ok(capped.ok, capped.errors.join(' | '));
  assert.ok(capped.notes.some(n => n.startsWith('--max-level 1：露肤档上限按 T1 执行')), capped.notes.join(' | '));
  for (const x of capped.recipes[0].items) {
    const exp = item(x.id).attrs?.exposure;
    if (TIER[exp] != null) assert.ok(TIER[exp] <= 1, `「${item(x.id).name}」露肤档 ${exp} 超过 --max-level 1`);
  }
  const both = compose({ ...base, id: 'paritylevel2', exposureCap: 'T0' }, { maxLevel: 3 });
  assert.ok(both.notes.some(n => n.includes('档案的露肤档上限 T0 更严或相同')), both.notes.join(' | '));
  assert.equal(both.context.exposureCap, 'T0');
  const bad = compose(base, { maxLevel: 9 });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors[0].includes('--max-level 须为 0–3'));
  const run = args => spawnSync('node', [path.join(TOOLS, 'pick-recipe.mjs'), '--character', 'xuanjianxianzu/baiyue', '--no-usage', '--json', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const ok = run(['--max-level', '2']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(JSON.parse(ok.stdout).notes.some(n => n.startsWith('--max-level 2')), '命令行的 --max-level 传到了引擎');
  const usage = run(['--max-level', '9']);
  assert.equal(usage.status, 2);
  assert.ok(usage.stderr.includes('--max-level 须为 0–3'));
});

test('对比工具 compare-engines.mjs：只跑测试卡也出得了产物，旧引擎结果落缓存；--only 写错是用法错误', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-engines-'));
  try {
    const r1 = spawnSync('node', [path.join(TOOLS, 'compare-engines.mjs'), '--only', 'card', '--out', dir], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.equal(r1.status, 0, r1.stderr);
    const J = JSON.parse(fs.readFileSync(path.join(dir, 'compare-engines.json'), 'utf8'));
    assert.equal(J.totals.card.N1.contexts, 5);
    assert.equal(J.totals.grid.N1.contexts, 0, '--only card 时不跑全景');
    assert.equal(J.diffs.filter(d => d.kind === 'grid').length, 0);
    for (const f of ['compare-engines.md', 'old-cache.json']) assert.ok(fs.existsSync(path.join(dir, f)), `${f} 没写出来`);
    const bad = spawnSync('node', [path.join(TOOLS, 'compare-engines.mjs'), '--only', 'nope'], { encoding: 'utf8' });
    assert.equal(bad.status, 2);
    assert.ok(bad.stderr.includes('--only 须为 grid 或 card'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

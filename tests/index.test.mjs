// 每书一份紧凑索引（设计稿第八节）的回归测试：lib/index.mjs（覆盖度与引擎同一套准入、查询索引、共现统计、汇总）与
// build-index 命令行。读真库（只读）；写操作落在系统临时目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank, SCENES } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe } from '../analysis/立绘成品/lib/engine.mjs';
import { coverageOf, cooccurrence, buildBookIndex, buildSummary, THIN, INDEX_VERSION } from '../analysis/立绘成品/lib/index.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const bank = loadBank();
const run = args => spawnSync('node', [path.join(TOOLS, 'build-index.mjs'), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const inTemp = label => fs.mkdtempSync(path.join(os.tmpdir(), label));
// 真台账的最大 seq（台账会随修订长大，不能写死）
const ledgerMaxSeq = () => fs.readdirSync(path.join(TOOLS, 'ledger')).filter(f => /^events-\d{4}\.jsonl$/.test(f))
  .flatMap(f => fs.readFileSync(path.join(TOOLS, 'ledger', f), 'utf8').split('\n').filter(Boolean)).reduce((m, l) => Math.max(m, JSON.parse(l).seq || 0), 0);
const BOOKS = Object.keys(bank.routing.bookWorlds.books);
const OPTS = { scenes: ['sect_quiet', 'battle_melee'], genders: ['female'] };

test('coverageOf 与引擎的覆盖度是同一套准入：ids 逐条相同；coverageOnly 不抽配方', () => {
  const probe = { id: 'index', book: 'xuanjianxianzu', gender: 'female', ageStage: 'young_adult', identity: {}, sceneFixed: [{ name: '测试场景', confidence: 'inferred', basis: '测试', sceneKey: 'sect_quiet' }] };
  const full = composeRecipe(bank, probe, { usageEmpty: true });
  const only = composeRecipe(bank, probe, { usageEmpty: true, coverageOnly: true });
  assert.equal(only.ok, true);
  assert.deepEqual(only.recipes, [], '只要覆盖度时不抽配方');
  const viaIndex = coverageOf(bank, { book: 'xuanjianxianzu', gender: 'female', scene: 'sect_quiet' });
  assert.equal(viaIndex.error, undefined);
  assert.equal(viaIndex.context.bookTitle, '玄鉴仙族');
  assert.deepEqual(viaIndex.coverage.map(c => [c.slot, c.ids]), full.coverage.map(c => [c.slot, c.ids]));
  for (const c of viaIndex.coverage) {
    assert.equal(c.ids.length, c.eligible);
    assert.equal(c.lockedIds.length, c.identityLocked);
    assert.ok(c.lockedIds.every(id => !c.ids.includes(id)), '只因身份词条被挡的不会同时算进可选');
  }
  assert.ok(coverageOf(bank, { book: 'xuanjianxianzu', gender: 'female', scene: 'sect_quiet' }).coverage.some(c => c.identityLocked > 0), '没有身份事实时应有只因身份词条被挡的积木');
});

test('buildBookIndex：查询索引、按场景分列、覆盖度、薄槽位、套数上限互相对得上', () => {
  const ix = buildBookIndex(bank, 'xuanjianxianzu', OPTS);
  assert.equal(ix.error, undefined);
  assert.equal(ix.version, INDEX_VERSION);
  assert.equal(ix.title, '玄鉴仙族');
  assert.equal(ix.world, 'eastern_xianxia');
  assert.equal(ix.styleRef, 'FE-013');
  assert.deepEqual([ix.builtFrom.scenes, ix.builtFrom.genders, ix.builtFrom.recipes], [2, 1, 0]);
  assert.ok(ix.slots.garment.ids.length > 0);
  for (const [slot, s] of Object.entries(ix.slots)) {
    assert.deepEqual(s.ids, [...s.ids].sort(), `${slot} 的 ids 应有序`);
    assert.equal(s.n, s.ids.length);
    assert.deepEqual(s.candidates, s.ids.filter(id => bank.byId.get(id).status === 'candidate'));
    assert.ok(s.ids.every(id => ['verified', 'candidate'].includes(bank.byId.get(id).status)), `${slot}：可疑与停用的不进索引`);
    assert.ok(s.locked.every(id => !s.ids.includes(id)), `${slot}：身份锁与可选不相交`);
    const union = new Set(Object.values(ix.byScene).flatMap(m => m[slot] || []));
    assert.deepEqual([...union].sort(), s.ids, `${slot}：slots.ids 是各场景的并集`);
  }
  assert.deepEqual(Object.keys(ix.byScene), OPTS.scenes);
  assert.deepEqual(Object.keys(ix.coverage), ['sect_quiet|female', 'battle_melee|female']);
  for (const scene of OPTS.scenes) for (const [slot, ids] of Object.entries(ix.byScene[scene])) assert.equal(ix.coverage[`${scene}|female`][slot].n, ids.length, `${scene} ${slot}`);
  let sum = 0;
  for (const c of Object.values(ix.coverage['sect_quiet|female'])) sum += Math.log10(Math.max(1, c.n));
  assert.equal(ix.log10Outfits['sect_quiet|female'], Number(sum.toFixed(2)));
  assert.ok(ix.thin.length > 0 && ix.thin.every(t => t.eligible < THIN.min && t.book === 'xuanjianxianzu' && t.gender === 'female' && OPTS.scenes.includes(t.scene)));
  assert.equal(ix.byGender.female.garment, new Set(OPTS.scenes.flatMap(s => ix.byScene[s].garment || [])).size, '不限场景的条数＝各场景并集');
  assert.deepEqual(ix.cooccurrence, [], '没有落账配方时共现为空');
  assert.ok(buildBookIndex(bank, 'no_such_book', OPTS).error, '没有这本书出不了索引');
});

test('共现统计：同一张图只算一次、重复积木只算一次、按书过滤、人工收下的单独计数', () => {
  const recipes = [
    { imageId: 'a-r1', book: 'xuanjianxianzu', character: 'x/a', accepted: true, items: [{ id: 'x', rev: 1 }, { id: 'y', rev: 1 }, { id: 'z', rev: 1 }, { id: 'y', rev: 1 }] },
    { imageId: 'b-r1', book: 'xuanjianxianzu', character: 'x/b', accepted: null, items: [{ id: 'y', rev: 1 }, { id: 'z', rev: 1 }] },
    { imageId: 'a-r2', book: 'xuanjianxianzu', character: 'x/a', accepted: false, items: [{ id: 'x', rev: 1 }, { id: 'y', rev: 1 }] },
    { imageId: 'c-r1', book: 'dafengdagengren', character: 'd/c', accepted: true, items: [{ id: 'x', rev: 1 }, { id: 'w', rev: 1 }] },
  ];
  const all = cooccurrence(recipes);
  assert.deepEqual(all.map(p => [p.a, p.b, p.images, p.accepted, p.books]), [['x', 'y', 2, 1, ['xuanjianxianzu']], ['y', 'z', 2, 1, ['xuanjianxianzu']], ['w', 'x', 1, 1, ['dafengdagengren']], ['x', 'z', 1, 1, ['xuanjianxianzu']]]);
  assert.deepEqual(cooccurrence(recipes, { book: 'xuanjianxianzu' }).map(p => `${p.a}+${p.b}`), ['x+y', 'y+z', 'x+z']);
  const ix = buildBookIndex(bank, 'xuanjianxianzu', { ...OPTS, recipes });
  assert.deepEqual(ix.cooccurrence.map(p => `${p.a}+${p.b}`), ['x+y', 'y+z', 'x+z']);
  assert.equal(ix.builtFrom.recipes, 3);
  assert.deepEqual(cooccurrence([]), []);
});

test('buildSummary：每书一行、按槽位汇总薄槽位、最薄清单有序、全库共现', () => {
  const indexes = BOOKS.map(b => buildBookIndex(bank, b, OPTS));
  assert.ok(indexes.every(ix => !ix.error));
  const recipes = [{ imageId: 'a-r1', book: 'xuanjianxianzu', items: [{ id: 'p', rev: 1 }, { id: 'q', rev: 1 }] }];
  const s = buildSummary(bank, indexes, { recipes, ledgerSeq: 791 });
  assert.deepEqual(s.books.map(b => b.book), BOOKS);
  assert.equal(s.builtFrom.combos, BOOKS.length * OPTS.scenes.length * OPTS.genders.length);
  assert.equal(s.builtFrom.recipes, 1);
  assert.equal(s.builtFrom.ledgerSeq, 791);
  assert.ok(s.books.every(b => b.blocks > 0 && b.candidates > 0));
  assert.ok(s.thinBySlot.every(x => x.combos === s.builtFrom.combos && x.thin <= x.combos && x.zero <= x.thin && x.min <= x.max));
  assert.ok(s.thinBySlot.every((x, i) => i === 0 || s.thinBySlot[i - 1].thin >= x.thin), '按断档组合数从多到少');
  assert.ok(s.thinnest.every((t, i) => i === 0 || s.thinnest[i - 1].eligible <= t.eligible));
  assert.equal(s.thinnest.length, s.books.reduce((n, b) => n + b.thinSlots, 0));
  assert.deepEqual(s.cooccurrence.map(p => `${p.a}+${p.b}`), ['p+q']);
});

test('build-index 命令行：默认出 9 本书＋汇总、--book 只出一本、--json 不写盘、没有的书 1、用法错 2', () => {
  const tmp = inTemp('index-cli-');
  try {
    const out = path.join(tmp, 'out');
    let r = run(['--out', out]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('=== 每书索引：9 本') && r.stdout.includes('薄槽位（严格按场景打标') && /\n共现统计：已落账配方 \d+ 份/.test(r.stdout), r.stdout.slice(0, 600));   // 已落账配方数跟着真台账走（2026-12-05 起真台账里有对比图的配方事件），不写死
    const files = fs.readdirSync(out).sort();
    assert.deepEqual(files, [...BOOKS.map(b => `${b}.json`), '_summary.json'].sort());
    const ix = JSON.parse(fs.readFileSync(path.join(out, 'xuanjianxianzu.json'), 'utf8'));
    assert.equal(ix.book, 'xuanjianxianzu');
    assert.deepEqual(Object.keys(ix.byScene), SCENES, '默认十个场景都出');
    assert.equal(Object.keys(ix.coverage).length, SCENES.length * 2, '十个场景 × 两性');
    const sum = JSON.parse(fs.readFileSync(path.join(out, '_summary.json'), 'utf8'));
    assert.equal(sum.builtFrom.combos, BOOKS.length * SCENES.length * 2);
    assert.equal(sum.builtFrom.ledgerSeq, ledgerMaxSeq(), '汇总记的台账位点的 seq 应是台账里最大的 seq');
    // --book 只出一本（汇总也只含这一本）
    const one = path.join(tmp, 'one');
    r = run(['--book', 'guimizhizhu', '--out', one]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fs.readdirSync(one).sort(), ['_summary.json', 'guimizhizhu.json']);
    assert.ok(r.stdout.includes('=== 每书索引：1 本'));
    const w = JSON.parse(fs.readFileSync(path.join(one, 'guimizhizhu.json'), 'utf8'));
    assert.equal(w.styleRef, 'FH-040');
    assert.equal(typeof w.byGender.female.garment, 'number');
    assert.ok(w.byGender.female.garment > 0);
    // --json 只打到 stdout
    r = run(['--json']);
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.ok(j.summary && j.books.length === BOOKS.length && j.books[0].slots);
    r = run(['--book', 'xuanjianxianzu', '--json']);
    assert.equal(JSON.parse(r.stdout).book, 'xuanjianxianzu');
    r = run(['--book', 'nope']);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.startsWith('E: 没有这本书'));
    assert.equal(run(['--bogus']).status, 2);
    assert.equal(run(['--out']).status, 2);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

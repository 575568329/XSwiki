// 评审台账状态机（设计稿第七节）的回归测试：lib/ledger.mjs（读账、按 (id,rev,model) 重算、转正口径、待归因、降级与恢复、
// 受影响图、配额对账、体检）、ledger-status 命令行、ledger-write 的批量写入。纯函数用临时拼的小库；命令行读真库真台账（只读）；
// 写操作全部落在系统临时目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank } from '../analysis/立绘成品/lib/bank.mjs';
import { readLedger, recompute, reconcileQuota, healthCheck, clauseHashOf, collectRecipes, blockKey, PROMOTE_PASS_IMAGES, PARTIAL_PER_FAIL } from '../analysis/立绘成品/lib/ledger.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const REAL_LEDGER = path.join(TOOLS, 'ledger');
const bank = loadBank();
const run = (tool, args, opts = {}) => spawnSync('node', [path.join(TOOLS, tool), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
const inTemp = label => fs.mkdtempSync(path.join(os.tmpdir(), label));
const stOf = (rc, id) => rc.blocks.get(blockKey('block', id));

// 临时拼的小库：每件两款条款
const CHECK = ['袖口纹样清晰', '裙摆无开衩'];
const mkItem = (id, { status = 'candidate', rev = 1, check = CHECK } = {}) => ({ id, slot: 'garment', name: id, zh: '', en: '', check, rev, status, facets: {}, attrs: {}, provenance: {} });
const fakeBank = items => ({ byId: new Map(items.map(i => [i.id, i])), templates: new Set() });
// 事件构造：不带 seq。台账里 seq 就是写入顺序，所以由 feed 按数组顺序补 seq 与 eventId；reviewRef 可以直接放事件对象
const ev = fields => ({ ts: '2026-12-05T10:00:00+08:00', ...fields });
const numbered = events => {
  const seqOf = new Map(events.map((e, i) => [e, i + 1]));
  return events.map((e, i) => ({ ...e, seq: i + 1, eventId: `e${i + 1}`, ...(e.reviewRef && typeof e.reviewRef === 'object' ? { reviewRef: seqOf.get(e.reviewRef) } : {}) }));
};
const feed = (events, fb) => recompute(numbered(events), { bank: fb });
const baseline = (id, status = 'candidate', rev = 1) => ev({ type: 'baseline', block: { kind: 'block', id, rev }, status, basis: '测试' });
const review = (id, imageId, idx, verdict, { model = 'm1', rev = 1, character = 'xuanjianxianzu/p1', reviewer = 'A', check = CHECK } = {}) =>
  ev({ type: 'review', imageId, character, model, block: { kind: 'block', id, rev }, clause: check[idx], clauseHash: clauseHashOf(check, check[idx]), verdict, reviewer });
const passImage = (id, imageId, opts = {}) => CHECK.map((_, i) => review(id, imageId, i, 'pass', opts));
const recipe = (imageId, items, character = 'xuanjianxianzu/p1') => ev({ type: 'recipe', imageId, character, strategy: 'rotation', items: items.map(([id, rev]) => ({ kind: 'block', id, rev })) });
const attributed = (imageId, id, attribution, ref) => ev({ type: 'attributed', imageId, block: { kind: 'block', id, rev: 1 }, attribution, reviewRef: ref });

test('clauseHashOf：check 数组的索引＋原文 sha256 前 4 位；条款不在数组里返回 null', () => {
  assert.match(clauseHashOf(CHECK, '裙摆无开衩'), /^chk1:[0-9a-f]{4}$/);
  assert.equal(clauseHashOf(CHECK, '袖口纹样清晰').slice(0, 4), 'chk0');
  assert.equal(clauseHashOf(CHECK, '没有这款'), null);
  assert.equal(clauseHashOf(undefined, 'x'), null);
});

test('readLedger：跨年文件合并、坏行记 problems、eventId 重复去重、按 seq 排序', () => {
  const dir = inTemp('ledger-read-');
  try {
    fs.writeFileSync(path.join(dir, 'events-2026.jsonl'), [
      JSON.stringify({ seq: 5, eventId: 'c', type: 'retire', ts: '2026-12-05T10:00:00+08:00', block: { kind: 'block', id: 'z', rev: 1 }, reason: 't' }),
      '{ broken line',
      JSON.stringify({ seq: 2, eventId: 'a', type: 'baseline', ts: '2026-12-04T10:00:00+08:00', block: { kind: 'block', id: 'x', rev: 1 }, status: 'verified' }),
    ].join('\n') + '\n');
    fs.writeFileSync(path.join(dir, 'events-2025.jsonl'), [
      JSON.stringify({ seq: 2, eventId: 'a', type: 'baseline', ts: '2026-12-04T10:00:00+08:00', block: { kind: 'block', id: 'x', rev: 1 }, status: 'verified' }),   // 重复行
      JSON.stringify({ seq: 3, eventId: 'b', type: 'baseline', ts: '2025-12-04T10:00:00+08:00', block: { kind: 'block', id: 'y', rev: 1 }, status: 'candidate' }),
      JSON.stringify({ type: 'edit', ts: '2025-12-04T11:00:00+08:00', block: { kind: 'block', id: 'y', rev: 2 }, fields: ['zh'], who: 't', why: 't' }),   // 没有 seq
    ].join('\n') + '\n');
    const led = readLedger(dir);
    assert.deepEqual(led.files, ['events-2025.jsonl', 'events-2026.jsonl']);
    assert.deepEqual(led.events.map(e => e.seq), [2, 3, 5, undefined], '按 seq 排序，没 seq 的排最后');
    assert.equal(led.events.filter(e => e.eventId === 'a').length, 1, '重复 eventId 只留一条');
    assert.equal(led.dropped, 1);
    assert.equal(led.problems.length, 1);
    assert.match(led.problems[0].message, /不是合法 JSON/);
    assert.equal(led.problems[0].line, 2);
    assert.equal(led.missingSeq, 1);
    assert.equal(led.seqConflicts, false);
    assert.equal(readLedger(path.join(dir, 'nope')).events.length, 0, '目录不存在不抛');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('初态：baseline 定状态；台账里没有事件的积木不建状态；verified 却没有 baseline 只提醒', () => {
  const fb = fakeBank([mkItem('v', { status: 'verified' }), mkItem('c', { status: 'candidate' }), mkItem('new', { status: 'candidate' }), mkItem('lonely', { status: 'verified' })]);
  const rc = feed([baseline('v', 'verified'), baseline('c', 'candidate')], fb);
  assert.equal(stOf(rc, 'v').status, 'verified');
  assert.equal(stOf(rc, 'c').status, 'candidate');
  assert.equal(rc.blocks.has(blockKey('block', 'new')), false, '台账里没有它的事件，状态以本体为准');
  assert.deepEqual(rc.counts.byStatus, { candidate: 1, verified: 1 });
  const empty = inTemp('ledger-empty-');
  try {
    const h = healthCheck(readLedger(path.join(empty, 'x')), { bank: fb });
    assert.deepEqual(h.errors, []);
    assert.ok(h.warnings.some(w => w.includes('lonely：本体是 verified，台账里没有它的 baseline 事件')), h.warnings.join(' | '));
    assert.ok(!h.warnings.some(w => w.includes('new：')), '候选件没有 baseline 是正常的');
  } finally { fs.rmSync(empty, { recursive: true, force: true }); }
});

test('转正口径：2 个不同 imageId 各自 pass 且每款 0 计败；按图计数；同一张图两位评审员都 pass 只算 1 次', () => {
  const fb = fakeBank([mkItem('c')]);
  let rc = feed([baseline('c'), ...passImage('c', 'p1-r1'), ...passImage('c', 'p2-r1', { character: 'xuanjianxianzu/p2' })], fb);
  assert.equal(PROMOTE_PASS_IMAGES, 2);
  assert.equal(stOf(rc, 'c').status, 'candidate', '满足口径但没落 promote，仍是候选');
  assert.deepEqual(rc.ready.map(r => [r.id, r.model, r.passImages, r.characters]), [['c', 'm1', ['p1-r1', 'p2-r1'], ['xuanjianxianzu/p1', 'xuanjianxianzu/p2']]]);
  // 同一张图两位评审员（都 pass）：只算 1 张
  rc = feed([baseline('c'), ...passImage('c', 'p1-r1', { reviewer: 'A' }), ...passImage('c', 'p1-r1', { reviewer: 'B' })], fb);
  assert.equal(stOf(rc, 'c').segments.m1.passImages.length, 1);
  assert.equal(rc.ready.length, 0, '同一张图审两遍不算 2 次');
  // 有一款没审到：这张图不算 pass
  rc = feed([baseline('c'), ...passImage('c', 'p1-r1'), review('c', 'p2-r1', 0, 'pass')], fb);
  assert.equal(stOf(rc, 'c').segments.m1.passImages.length, 1);
  assert.equal(rc.ready.length, 0, '条款全集已知时，没审到的款不算过');
  // 一位 pass 一位 fail：取最严
  rc = feed([baseline('c'), ...passImage('c', 'p1-r1'), ...passImage('c', 'p2-r1'), review('c', 'p2-r1', 1, 'fail', { reviewer: 'B' })], fb);
  assert.deepEqual(stOf(rc, 'c').segments.m1.failImages.map(x => x.imageId), ['p2-r1']);
  assert.equal(rc.ready.length, 0);
  // 清零点（baseline）之前记下的评审不计数
  rc = feed([review('c', 'p9-r1', 1, 'fail'), baseline('c'), ...passImage('c', 'p1-r1')], fb);
  assert.equal(stOf(rc, 'c').segments.m1.reviews, 2);
});

test('计败与待归因：fail 进队列；2 次 partial 按 1 次 fail；按模型分开记', () => {
  const fb = fakeBank([mkItem('c')]);
  let rc = feed([baseline('c'), ...passImage('c', 'p1-r1'), ...passImage('c', 'p2-r1'), review('c', 'p2-r1', 1, 'fail'), review('c', 'p3-r1', 0, 'pass', { model: 'm2' }), review('c', 'p3-r1', 1, 'fail', { model: 'm2' })], fb);
  const st = stOf(rc, 'c');
  assert.equal(st.segments.m1.passImages.length, 1);
  assert.deepEqual(st.segments.m1.clauses.map(c => [c.text, c.pass, c.fail, c.partial, c.effectiveFail]), [['袖口纹样清晰', 2, 0, 0, 0], ['裙摆无开衩', 1, 1, 0, 1]]);
  assert.equal(rc.ready.length, 0);
  assert.deepEqual(rc.pending.map(p => [p.id, p.model, p.imageId, p.clause, p.state]), [['c', 'm1', 'p2-r1', '裙摆无开衩', 'unattributed'], ['c', 'm2', 'p3-r1', '裙摆无开衩', 'unattributed']]);
  assert.equal(PARTIAL_PER_FAIL, 2);
  // partial：1 次只累计不计败；同款 2 次（两张图）折成 1 次 fail 进队列
  rc = feed([baseline('c'), ...passImage('c', 'p1-r1'), review('c', 'p2-r1', 0, 'partial'), review('c', 'p2-r1', 1, 'pass')], fb);
  assert.equal(stOf(rc, 'c').segments.m1.clauses[0].partial, 1);
  assert.equal(stOf(rc, 'c').segments.m1.clauses[0].effectiveFail, 0);
  assert.equal(stOf(rc, 'c').segments.m1.partialImages.length, 1);
  assert.equal(rc.pending.length, 0, '1 次 partial 不计败');
  rc = feed([baseline('c'), ...passImage('c', 'p1-r1'), review('c', 'p2-r1', 0, 'partial'), review('c', 'p2-r1', 1, 'pass'), review('c', 'p3-r1', 0, 'partial'), review('c', 'p3-r1', 1, 'pass')], fb);
  assert.equal(stOf(rc, 'c').segments.m1.clauses[0].effectiveFail, 1);
  assert.deepEqual(rc.pending.map(p => [p.imageId, p.partialAsFail]), [['p2-r1', true], ['p3-r1', true]]);
  // 同一张图上同款两位评审员都给 partial：按图计，只累计 1 次
  rc = feed([baseline('c'), review('c', 'p1-r1', 0, 'partial', { reviewer: 'A' }), review('c', 'p1-r1', 0, 'partial', { reviewer: 'B' }), review('c', 'p1-r1', 1, 'pass')], fb);
  assert.equal(stOf(rc, 'c').segments.m1.clauses[0].partial, 1);
});

test('不计败的三种情形：归因为 prior／artifact／nonBlock、人工终审收下的图、override；归因到积木的进待确认', () => {
  const fb = fakeBank([mkItem('c')]);
  // 四张图：ok1、ok2 全过，另一张图第二款 fail
  const failAt = (imageId, extra) => {
    const f = review('c', imageId, 1, 'fail');
    return feed([baseline('c'), ...passImage('c', 'ok1'), ...passImage('c', 'ok2'), f, ...extra(f)], fb);
  };
  for (const attribution of ['prior', 'artifact', 'nonBlock']) {
    const rc = failAt('bad1', f => [attributed('bad1', 'c', attribution, f)]);
    const c = stOf(rc, 'c').segments.m1.clauses[1];
    assert.deepEqual([c.fail, c.exemptFail, c.effectiveFail], [0, 1, 0], attribution);
    assert.equal(rc.pending.length, 0, `${attribution} 不计败`);
    assert.deepEqual(stOf(rc, 'c').segments.m1.exemptImages.map(x => x.imageId), ['bad1']);
    assert.equal(rc.ready.length, 1, `豁免后另两张 pass 图仍满足口径：${attribution}`);
  }
  let rc = failAt('bad2', () => [ev({ type: 'finalReview', imageId: 'bad2', accepted: true, note: '人工收下' })]);
  assert.equal(stOf(rc, 'c').segments.m1.clauses[1].exemptFail, 1);
  assert.equal(rc.pending.length, 0, '人工终审收下的图，盲审 fail 不计败');
  rc = failAt('bad3', () => [ev({ type: 'finalReview', imageId: 'bad3', accepted: false })]);
  assert.equal(rc.pending.length, 1, '终审没收下的图照常计败');
  rc = failAt('bad4', () => [ev({ type: 'override', imageId: 'bad4', block: { kind: 'block', id: 'c', rev: 1 }, clause: CHECK[1], note: '用户推翻判罚' })]);
  assert.equal(rc.pending.length, 0, 'override 不计败');
  rc = failAt('bad5', f => [attributed('bad5', 'c', 'block', f)]);
  assert.equal(stOf(rc, 'c').status, 'candidate', '初判归因到积木：人工确认前不降级');
  assert.deepEqual(rc.pending.map(p => [p.imageId, p.state, p.attribution]), [['bad5', 'awaitingConfirm', 'block']]);
  assert.equal(rc.ready.length, 0);
  // 归因写在评审之前（乱序补记）也能对上
  const f = review('c', 'bad6', 1, 'fail');
  rc = feed([baseline('c'), ...passImage('c', 'ok1'), ...passImage('c', 'ok2'), f, attributed('bad6', 'c', 'prior', f)], fb);
  assert.equal(rc.pending.length, 0);
});

test('生命周期：promote 转正；autoSuspect 降可疑并列受影响图；impactReview 逐图处置；reinstate 恢复并清零；verdict 不改状态；edit 新版回候选；retire 停用', () => {
  const fb = fakeBank([mkItem('c')]);
  const blk = { kind: 'block', id: 'c', rev: 1 };
  let events = [baseline('c'), recipe('p1-r1', [['c', 1]]), recipe('p2-r1', [['c', 1]], 'xuanjianxianzu/p2'), recipe('p3-r1', [['c', 1]], 'xuanjianxianzu/p3'),
    ...passImage('c', 'p1-r1'), ...passImage('c', 'p2-r1'), ev({ type: 'promote', block: blk, model: 'm1', basis: '两次 pass' })];
  let rc = feed(events, fb);
  assert.equal(stOf(rc, 'c').status, 'verified');
  assert.deepEqual(stOf(rc, 'c').promoted, [{ model: 'm1', seq: 9 }]);
  assert.equal(rc.ready.length, 0);
  assert.deepEqual(stOf(rc, 'c').statusAt(1), 'candidate');
  assert.equal(stOf(rc, 'c').statusAt(9), 'verified');
  assert.equal(stOf(rc, 'c').promoteChecks[0].ok, true);
  // 转正后再 fail：进待归因；归因到积木并人工确认（autoSuspect）后才降可疑；用过它的三张图逐张等 impactReview
  const f = review('c', 'p4-r1', 1, 'fail');
  events = [...events, f, attributed('p4-r1', 'c', 'block', f)];
  rc = feed(events, fb);
  assert.equal(stOf(rc, 'c').status, 'verified', '归因初判不降级');
  assert.deepEqual(rc.pending.map(p => [p.imageId, p.state]), [['p4-r1', 'awaitingConfirm']]);
  events = [...events, ev({ type: 'autoSuspect', block: blk, reviewRef: f })];
  rc = feed(events, fb);
  assert.equal(stOf(rc, 'c').status, 'suspect');
  assert.deepEqual(rc.impacted.map(x => x.imageId), ['p1-r1', 'p2-r1', 'p3-r1']);
  events = [...events, ev({ type: 'impactReview', imageId: 'p2-r1', block: blk, decision: 'keep', decidedBy: 'user' })];
  rc = feed(events, fb);
  assert.deepEqual(rc.impacted.map(x => x.imageId), ['p1-r1', 'p3-r1'], '处置过的图移出待办');
  // 回查结论是出图端先验：verdict(notBlock) 本身不改状态；reinstate 恢复到挂起前的 verified，计数清零、重走验证
  events = [...events, ev({ type: 'verdict', block: blk, outcome: 'notBlock' })];
  assert.equal(stOf(feed(events, fb), 'c').status, 'suspect');
  events = [...events, ev({ type: 'reinstate', block: blk })];
  rc = feed(events, fb);
  assert.equal(stOf(rc, 'c').status, 'verified');
  assert.equal(stOf(rc, 'c').segments.m1.reviews, 0, 'reinstate 清零：清零点之前的评审不再计');
  assert.equal(rc.pending.length, 0);
  // 清零之后重新攒：两张 pass 图后，已转正的件不再进「等点头」
  rc = feed([...events, ...passImage('c', 'p5-r1'), ...passImage('c', 'p6-r1')], fb);
  assert.equal(stOf(rc, 'c').segments.m1.passImages.length, 2);
  assert.equal(rc.ready.length, 0);
  // 回查结论是文案问题：edit 出新版（rev+1）清零；可疑件改版后回候选，重新走转正口径
  const g = review('c', 'q1-r1', 1, 'fail');
  events = [baseline('c'), g, attributed('q1-r1', 'c', 'block', g), ev({ type: 'autoSuspect', block: blk, reviewRef: g }), ev({ type: 'verdict', block: blk, outcome: 'wording' }),
    ev({ type: 'edit', block: { kind: 'block', id: 'c', rev: 2 }, fields: ['zh'], who: 't', why: 't' })];
  rc = feed(events, fakeBank([mkItem('c', { rev: 2 })]));
  assert.equal(stOf(rc, 'c').rev, 2);
  assert.equal(stOf(rc, 'c').status, 'candidate');
  assert.equal(stOf(rc, 'c').segments._.reviews, 0, '新版计数清零');
  assert.deepEqual(stOf(rc, 'c').timeline.map(t => t.status), ['candidate', 'suspect', 'candidate']);
  assert.equal(rc.impacted.length, 0, '改版后不再列受影响图');
  // 停用：人工点头，retire 后一直是 retired；再改版也不复活
  rc = feed([...events, ev({ type: 'retire', block: { kind: 'block', id: 'c', rev: 2 }, reason: '不用了' })], fakeBank([mkItem('c', { rev: 2, status: 'retired' })]));
  assert.equal(stOf(rc, 'c').status, 'retired');
  assert.equal(stOf(rc, 'c').retired, true);
});

test('配额对账：每图最多 1 件候选；落账之后才转正的按落账当时算；可疑与停用不得进配方；孤儿引用报错', () => {
  const fb = fakeBank([mkItem('a'), mkItem('b'), mkItem('s', { status: 'suspect' }), mkItem('v', { status: 'verified' })]);
  let rc = feed([baseline('a'), baseline('b'), baseline('s', 'suspect'), baseline('v', 'verified'), recipe('img1', [['a', 1], ['b', 1], ['v', 1]]), recipe('img2', [['a', 1], ['v', 1]]), recipe('img3', [['s', 1], ['v', 1]]), recipe('img4', [['ghost', 1]]), recipe('img5', [['v']])], fb);
  let q = reconcileQuota(rc, { bank: fb, quota: 1 });
  assert.equal(q.checked, 5);
  assert.ok(q.errors.some(e => e.startsWith('E: exploration quota') && e.includes('img1') && e.includes('2 件候选')), q.errors.join(' | '));
  assert.ok(q.errors.some(e => e.includes('img3') && e.includes('s（suspect）')), q.errors.join(' | '));
  assert.ok(q.errors.some(e => e.includes('img4') && e.includes('ghost')), q.errors.join(' | '));
  assert.ok(q.warnings.some(w => w.includes('img5') && w.includes('没记 rev')), q.warnings.join(' | '));
  assert.ok(!q.errors.some(e => e.includes('img2')), '1 件候选合规');
  // a 在 img1 落账时是候选，之后才转正：对 img1 仍按候选算
  rc = feed([baseline('a'), baseline('b'), baseline('v', 'verified'), recipe('img1', [['a', 1], ['b', 1]]), ev({ type: 'promote', block: { kind: 'block', id: 'a', rev: 1 }, model: 'm1' })], fakeBank([mkItem('a', { status: 'verified' }), mkItem('b'), mkItem('v', { status: 'verified' })]));
  q = reconcileQuota(rc, { bank: fb });
  assert.ok(q.errors.some(e => e.includes('img1') && e.includes('exploration quota')), q.errors.join(' | '));
  // 台账里没有事件的积木：退回本体现状
  const fb2 = fakeBank([mkItem('x'), mkItem('y')]);
  assert.equal(reconcileQuota(feed([recipe('img9', [['x', 1]])], fb2), { bank: fb2 }).errors.length, 0);
  assert.ok(reconcileQuota(feed([recipe('img9', [['x', 1], ['y', 1]])], fb2), { bank: fb2 }).errors.some(e => e.includes('exploration quota')), '本体是候选的两件同图：超配额');
  // 台账与库都没给状态的：判不了，只提醒不报错
  const q3 = reconcileQuota(feed([recipe('img9', [['x', 1], ['y', 1]])], fakeBank([])), {});
  assert.equal(q3.errors.length, 0, q3.errors.join(' | '));
  assert.ok(q3.warnings.some(w => w.includes('查不到状态')), q3.warnings.join(' | '));
});

test('体检：降级先归因确认、转正先满足口径、本体与台账对账、孤儿引用、坏行、seq', () => {
  const fb = fakeBank([mkItem('c'), mkItem('ok', { status: 'verified' })]);
  const blk = { kind: 'block', id: 'c', rev: 1 };
  const check = events => healthCheck({ ...readLedger(REAL_LEDGER), events: numbered(events), problems: [], dropped: 0, missingSeq: 0, seqConflicts: false }, { bank: fb });
  let h = check([baseline('ok', 'verified')]);
  assert.deepEqual(h.errors, []);
  h = check([baseline('c'), review('c', 'p1-r1', 1, 'fail'), ev({ type: 'autoSuspect', block: blk, reviewRef: 2 })]);
  assert.ok(h.errors.some(e => e.includes('autoSuspect') && e.includes('没有归因到积木')), h.errors.join(' | '));
  h = check([baseline('c'), ev({ type: 'promote', block: blk, model: 'm1' })]);
  assert.ok(h.errors.some(e => e.includes('promote') && e.includes('不满足转正口径')), h.errors.join(' | '));
  h = check([baseline('c', 'verified')]);                       // 台账 verified、本体 candidate
  assert.ok(h.errors.some(e => e.includes('c：status 对不上')), h.errors.join(' | '));
  h = check([baseline('c'), ev({ type: 'edit', block: { kind: 'block', id: 'c', rev: 2 }, fields: ['zh'], who: 't', why: 't' })]);   // 台账 rev 2、本体 rev 1
  assert.ok(h.errors.some(e => e.includes('c：rev 对不上')), h.errors.join(' | '));
  h = check([ev({ type: 'review', imageId: 'i', block: { kind: 'block', id: 'ghost', rev: 1 }, clause: 'x', verdict: 'fail' })]);
  assert.ok(h.errors.some(e => e.includes('ghost') && e.includes('积木库里没有')), h.errors.join(' | '));
  h = check([ev({ type: 'bogus', block: blk })]);
  assert.ok(h.errors.some(e => e.includes('未知事件类型 bogus')), h.errors.join(' | '));
  // 转正时满足口径、本体也同步成 verified：无错；评审条款不在 check 数组里只提醒
  const okBank = fakeBank([mkItem('c', { status: 'verified' }), mkItem('ok', { status: 'verified' })]);
  const checkWith = (fbk, events) => healthCheck({ ...readLedger(REAL_LEDGER), events: numbered(events), problems: [], dropped: 0, missingSeq: 0, seqConflicts: false }, { bank: fbk });
  h = checkWith(okBank, [baseline('c'), ...passImage('c', 'p1-r1'), ...passImage('c', 'p2-r1'), ev({ type: 'promote', block: blk, model: 'm1' })]);
  assert.deepEqual(h.errors, [], h.errors.join(' | '));
  // 落了 promote 本体却没改成 verified：对不上要报
  assert.ok(checkWith(fb, [baseline('c'), ...passImage('c', 'p1-r1'), ...passImage('c', 'p2-r1'), ev({ type: 'promote', block: blk, model: 'm1' })]).errors.some(e => e.includes('c：status 对不上')));
  // 评审条款不在这一版的 check 数组里（哪怕指纹指向第 1 款）：按原文另记一款，不记到别的款上，体检只提醒
  const odd = ev({ type: 'review', imageId: 'p3-r1', character: 'xuanjianxianzu/p1', model: 'm1', block: { kind: 'block', id: 'c', rev: 1 }, clause: '不在数组里的条款', clauseHash: 'chk0:dead', verdict: 'pass' });
  const okEvents = [baseline('c'), ...passImage('c', 'p1-r1'), ...passImage('c', 'p2-r1'), ev({ type: 'promote', block: blk, model: 'm1' }), odd];
  h = checkWith(okBank, okEvents);
  assert.deepEqual(h.errors, []);
  assert.equal(h.warnings.filter(w => w.includes('不在这一版的 check 数组里')).length, 1, h.warnings.join(' | '));
  const seg = stOf(feed(okEvents, okBank), 'c').segments.m1;
  assert.deepEqual(seg.clauses.filter(c => typeof c.key === 'number').map(c => [c.key, c.pass]), [[0, 2], [1, 2]], '另记的那款不挤进第 1 款的计数');
  assert.equal(seg.clauses.filter(c => typeof c.key === 'string').length, 1);
  // 坏行与 seq
  let led = readLedger(REAL_LEDGER);
  h = healthCheck({ ...led, problems: [{ file: 'events-2026.jsonl', line: 3, message: '不是合法 JSON：x' }], seqConflicts: true }, { bank });
  assert.ok(h.errors.some(e => e.includes('台账行损坏：events-2026.jsonl:3')) && h.errors.some(e => e.includes('seq 重复或乱序')), h.errors.join(' | '));
  // 真台账真库：现状一致，体检无错误
  const real = healthCheck(led, { bank });
  assert.deepEqual(real.errors, [], real.errors.join(' | '));
  assert.ok(real.rc.blocks.size >= 780, `台账里的积木应有七八百件：${real.rc.blocks.size}`);
  assert.ok(real.rc.counts.byStatus.verified > 700 && real.rc.counts.byStatus.candidate > 0, JSON.stringify(real.rc.counts.byStatus));
});

test('collectRecipes：台账 recipe 优先，meta.json 新旧格式都认，同一 imageId 不重复', () => {
  const dir = inTemp('ledger-recipes-');
  try {
    fs.mkdirSync(path.join(dir, 'books', 'xuanjianxianzu', 'p1'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'books', 'xuanjianxianzu', 'p2'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'books', 'xuanjianxianzu', 'p1', 'meta.json'), JSON.stringify({ recipeIds: [{ imageId: 'p1-r1', strategy: 'rotation', items: [{ id: 'a', rev: 1 }] }, { imageId: 'p1-r2', items: [{ id: 'b' }] }] }), 'utf8');
    fs.writeFileSync(path.join(dir, 'books', 'xuanjianxianzu', 'p2', 'meta.json'), JSON.stringify({ recipeIds: ['a', 'b'], ingested: true }), 'utf8');
    fs.mkdirSync(path.join(dir, 'books', 'xuanjianxianzu', 'p3'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'books', 'xuanjianxianzu', 'p3', 'meta.json'), JSON.stringify({ name: '存量人物', ingested: true }), 'utf8');   // 存量：没有 recipeIds
    const out = collectRecipes(numbered([recipe('p1-r1', [['a', 1]], 'xuanjianxianzu/p1')]), { workRoot: dir });
    assert.deepEqual(out.map(r => [r.imageId, r.source, r.character, r.items.map(i => i.id)]), [['p1-r1', 'ledger', 'xuanjianxianzu/p1', ['a']], ['p1-r2', 'meta', 'xuanjianxianzu/p1', ['b']], ['legacy', 'meta', 'xuanjianxianzu/p2', ['a', 'b']]]);
    assert.equal(out[2].accepted, true);
    assert.equal(collectRecipes(numbered([recipe('p1-r1', [['a', 1]])])).length, 1, '不给工作区就只有台账的');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ledger-status 命令行：总览 0、--check 有错 1、--block 状态卡、--json 可机读、用法错 2、台账目录没有 3', () => {
  let r = run('ledger-status.mjs', []);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('=== 评审台账：events-2026.jsonl ===') && r.stdout.includes('候选件转正进度：') && /\n待归因队列：(空|\d+ 项)/.test(r.stdout), r.stdout.slice(0, 400));   // 队列空不空跟着真台账走（2026-12-05 起真台账里有计败的评审），不写死
  r = run('ledger-status.mjs', ['--check']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(r.stdout.includes('台账体检：✓ 无错误'));
  r = run('ledger-status.mjs', ['--block', 'fb_victorian_lace']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('=== fb_victorian_lace（') && r.stdout.includes('rev 2 · 已转正') && r.stdout.includes('seq 1  edit（rev 2）→ 待 baseline'), r.stdout);
  r = run('ledger-status.mjs', ['--block', 'no_such_block']);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes('台账里没有它的事件'));
  r = run('ledger-status.mjs', ['--json']);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  // baseline 逐件落过账（迁移来的 788 件＋迁移后经台账进库的新件，另有成套也各有一条起点）：数台账本身与库本身，不写死条数
  const ledgerLines = fs.readdirSync(path.join(TOOLS, 'ledger')).filter(f => /^events-\d{4}\.jsonl$/.test(f)).flatMap(f => fs.readFileSync(path.join(TOOLS, 'ledger', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
  assert.equal(j.counts.byType.baseline, ledgerLines.filter(e => e.type === 'baseline').length);
  const blockCount = [...bank.byId.values()].filter(it => !bank.templates.has(it.id)).length;
  assert.ok(blockCount >= 788, `积木不应少于迁移来的 788 件（现在 ${blockCount}）`);
  assert.equal(ledgerLines.filter(e => e.type === 'baseline' && e.block?.kind !== 'ensemble').length, blockCount, '每件积木一条 baseline（迁移来的 788 件＋迁移后新增的候选件）');
  assert.ok(Array.isArray(j.blocks) && j.blocks.length > 700 && 'pending' in j && 'ready' in j);
  r = run('ledger-status.mjs', ['--bogus']);
  assert.equal(r.status, 2);
  assert.ok(r.stderr.startsWith('U:'));
  const none = inTemp('ledger-none-');
  try {
    r = run('ledger-status.mjs', ['--ledger', path.join(none, 'x')]);
    assert.equal(r.status, 3);
    assert.ok(r.stderr.startsWith('E:'));
  } finally { fs.rmSync(none, { recursive: true, force: true }); }
  // 临时台账里写一条与本体对不上的 baseline：--check 退出码 1、错误进 stderr
  const dir = inTemp('ledger-cli-');
  try {
    const cand = [...bank.byId.values()].find(i => i.status === 'candidate' && !bank.templates.has(i.id));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'events-2026.jsonl'), JSON.stringify({ seq: 1, eventId: 'x1', type: 'baseline', ts: '2026-12-05T10:00:00+08:00', block: { kind: 'block', id: cand.id, rev: cand.rev }, status: 'verified', basis: '测试' }) + '\n');
    r = run('ledger-status.mjs', ['--ledger', dir, '--check']);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(`E: ${cand.id}：status 对不上`), r.stderr);
    assert.ok(r.stdout.includes('台账体检：✗ 1 项错误'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ledger-write 批量：先整批校验、全过才写；seq 连续；重放全部跳过；同图同款两位评审员时间戳相同也各记一条；评审条款指纹自动补', () => {
  const dir = inTemp('ledger-batch-');
  try {
    const real = [...bank.byId.values()].find(i => i.status === 'verified' && !bank.templates.has(i.id) && Array.isArray(i.check) && i.check.length >= 2);
    const rv = (reviewer, verdict) => ({ type: 'review', imageId: 't-r1', character: 'x/t', model: 'seedream-5.0-flash', block: { kind: 'block', id: real.id, rev: real.rev }, clause: real.check[0], verdict, reviewer, ts: '2026-12-05T10:00:00+08:00' });
    const file = path.join(dir, 'batch.jsonl');
    fs.writeFileSync(file, [rv('A', 'pass'), rv('B', 'fail'), { type: 'finalReview', imageId: 't-r1', accepted: true, ts: '2026-12-05T10:01:00+08:00' }].map(e => JSON.stringify(e)).join('\n'), 'utf8');
    const lines = () => fs.readFileSync(path.join(dir, 'events-2026.jsonl'), 'utf8').split('\n').filter(l => l.trim());
    let r = run('ledger-write.mjs', ['--events', file, '--ledger', dir]);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(lines().length, 3, '两位评审员时间戳相同也各记一条');
    assert.deepEqual(lines().map(l => JSON.parse(l).seq), [1, 2, 3]);
    const first = JSON.parse(lines()[0]);
    assert.equal(first.clauseHash, clauseHashOf(real.check, real.check[0]), '没带 clauseHash 的按积木库这一版补上');
    assert.equal(first.model, 'seedream-5.0-flash');
    assert.ok(r.stdout.includes('批量写入完成：3 条写入，0 条重复跳过'), r.stdout);
    r = run('ledger-write.mjs', ['--events', file, '--ledger', dir]);
    assert.equal(r.status, 0);
    assert.equal(lines().length, 3, '重放不追加');
    assert.ok(r.stdout.includes('批量写入完成：0 条写入，3 条重复跳过'), r.stdout);
    // 整批里有一条不合法：一条都不写
    fs.writeFileSync(file, [JSON.stringify(rv('C', 'pass')), JSON.stringify({ type: 'review', imageId: 't-r2', block: { kind: 'block', id: real.id, rev: real.rev }, clause: real.check[0], verdict: 'maybe', ts: '2026-12-05T10:05:00+08:00' })].join('\n'), 'utf8');
    r = run('ledger-write.mjs', ['--events', file, '--ledger', dir]);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('E: 第 2 条：verdict 不合法'), r.stderr);
    assert.equal(lines().length, 3);
    // 单条与 stdin 照旧；没写 model 的评审记成 _；缺参数是用法错；文件读不到是环境错
    const one = path.join(dir, 'one.json');
    const single = { type: 'review', imageId: 't-r3', block: { kind: 'block', id: real.id, rev: real.rev }, clause: real.check[1], verdict: 'pass', ts: '2026-12-05T10:06:00+08:00' };
    fs.writeFileSync(one, JSON.stringify(single), 'utf8');
    assert.equal(run('ledger-write.mjs', ['--event', one, '--ledger', dir]).status, 0);
    assert.equal(JSON.parse(lines()[3]).model, '_');
    assert.equal(run('ledger-write.mjs', ['--stdin', '--ledger', dir], { input: JSON.stringify(single) }).status, 0);
    assert.equal(lines().length, 4, 'stdin 同一事件重放跳过');
    assert.equal(run('ledger-write.mjs', ['--events', '--ledger', dir]).status, 2);
    assert.equal(run('ledger-write.mjs', ['--events', path.join(dir, 'nope.jsonl'), '--ledger', dir]).status, 3);
    assert.equal(run('ledger-write.mjs', []).status, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('整图级条款：review 不带积木、标 scope=image，只记在图上、不进积木计数；整图裁定同条多评审员取最严、partial 与 [软] 不否决；写入口与体检都拦「没积木也没标 scope」', () => {
  const fb = fakeBank([mkItem('c')]);
  const img = (imageId, clause, verdict, { hard = true, reviewer = 'A' } = {}) => ev({ type: 'review', imageId, character: 'xuanjianxianzu/p1', model: 'm1', scope: 'image', clause, verdict, hard, reviewer });
  const events = [
    baseline('c'),
    recipe('img1', [['c', 1]]),
    review('c', 'img1', 0, 'pass'), review('c', 'img1', 1, 'pass'),
    img('img1', '构图完整与远景留白', 'fail'), img('img1', '构图完整与远景留白', 'pass', { reviewer: 'B' }),   // 同条两位评审员：取最严
    img('img1', '推定补足细节', 'fail', { hard: false }),                                                    // [软] 条款不否决
    review('c', 'img2', 0, 'pass'), review('c', 'img2', 1, 'pass'),
    img('img2', '构图完整与远景留白', 'partial'),                                                           // 硬条款 partial 不否决
    img('img2', '零文字零印章与画风', 'pass', { reviewer: 'B' })
  ];
  const rc = feed(events, fb);
  assert.equal(stOf(rc, 'c').segments.m1.reviews, 4, '整图级评审不进积木的评审计数');
  assert.equal(rc.images.get('img1').imageReviews.length, 3);
  assert.equal(rc.images.get('img1').imageResult, 'fail');
  assert.equal(rc.images.get('img1').imagePartial, 0);
  assert.equal(rc.images.get('img2').imageResult, 'pass');
  assert.equal(rc.images.get('img2').imagePartial, 1);
  assert.equal(stOf(rc, 'c').segments.m1.passImages.length, 2, '整图 fail 不影响积木这一张图的 pass');
  // 写入口：没积木也没标 scope 的 review 不收；既带积木又标 scope=image 的也不收
    const dir = inTemp('ledger-image-');
    try {
      const noScope = path.join(dir, 'no-scope.jsonl'), both = path.join(dir, 'both.jsonl');   // 写入口逐条校验、遇到第一条不合法就停：两种错分开试
      fs.writeFileSync(noScope, JSON.stringify({ type: 'review', imageId: 'img9', clause: '构图完整与远景留白', verdict: 'fail', ts: '2026-12-05T10:00:00+08:00' }), 'utf8');
      fs.writeFileSync(both, JSON.stringify({ type: 'review', imageId: 'img9', scope: 'image', block: { kind: 'block', id: 'c', rev: 1 }, clause: 'x', verdict: 'pass', ts: '2026-12-05T10:00:00+08:00' }), 'utf8');
      let r = run('ledger-write.mjs', ['--events', noScope, '--ledger', dir]);
      assert.equal(r.status, 1);
      assert.ok(r.stderr.includes('整图级条款请标 scope:"image"'), r.stderr);
      r = run('ledger-write.mjs', ['--events', both, '--ledger', dir]);
      assert.equal(r.status, 1);
      assert.ok(r.stderr.includes('既带 block 又标 scope=image'), r.stderr);
      assert.equal(fs.existsSync(path.join(dir, 'events-2026.jsonl')), false, '不合法的一条都不写');
    // 体检：直接塞进台账的同类事件报错（绕过写入口的也要拦）
    const h = healthCheck({ events: numbered([...events, ev({ type: 'review', imageId: 'img3', clause: '没标 scope', verdict: 'fail' }), ev({ type: 'review', imageId: 'img3', scope: 'image', block: { kind: 'block', id: 'c', rev: 1 }, clause: '两者都带', verdict: 'pass' })]), problems: [], seqConflicts: false, dropped: 0, missingSeq: 0 }, { bank: fb });
    assert.equal(h.errors.filter(e => e.includes('没标 scope=image')).length, 1, h.errors.join('；'));
    assert.equal(h.errors.filter(e => e.includes('既带积木又标 scope=image')).length, 1, h.errors.join('；'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ledger-status --image：一张图的评审记录——配方里的积木、整图级条款逐条判定、整图裁定、这张图上的计败；--json 带 image', () => {
  const dir = inTemp('ledger-image-cli-');
  try {
    const file = path.join(dir, 'ev.jsonl');
    fs.writeFileSync(file, [
      JSON.stringify(ev({ type: 'recipe', imageId: 'img-x', character: 'x/t', strategy: 'rotation', items: [{ kind: 'block', id: 'ha_wai_14', rev: bank.byId.get('ha_wai_14').rev }] })),
      JSON.stringify(ev({ type: 'review', imageId: 'img-x', character: 'x/t', model: 'm', scope: 'image', clause: '构图完整与远景留白', verdict: 'fail', hard: true, reviewer: 'A' })),
      JSON.stringify(ev({ type: 'review', imageId: 'img-x', character: 'x/t', model: 'm', scope: 'image', clause: '零文字零印章与画风', verdict: 'pass', hard: true, reviewer: 'A' })),
      JSON.stringify(ev({ type: 'review', imageId: 'img-x', character: 'x/t', model: 'm', block: { kind: 'block', id: 'ha_wai_14', rev: bank.byId.get('ha_wai_14').rev }, clause: bank.byId.get('ha_wai_14').check[0], verdict: 'fail', reviewer: 'A' }))
    ].join('\n'), 'utf8');
    assert.equal(run('ledger-write.mjs', ['--events', file, '--ledger', dir]).status, 0);
    let r = run('ledger-status.mjs', ['--ledger', dir, '--image', 'img-x']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('=== 图 img-x（x/t） ===') && r.stdout.includes('登云履') && r.stdout.includes('整图裁定（只看整图级条款') && r.stdout.includes('：fail'), r.stdout);
    assert.ok(r.stdout.includes('[硬] 构图完整与远景留白：A fail') && r.stdout.includes('[硬] 零文字零印章与画风：A pass'), r.stdout);
    assert.ok(r.stdout.includes('这一张图上的计败（待归因队列）：1 项') && r.stdout.includes('ha_wai_14（登云履）第 1 款'), r.stdout);
    r = run('ledger-status.mjs', ['--ledger', dir, '--image', 'no-such-image']);
    assert.ok(r.stdout.includes('台账里没有它的事件'), r.stdout);
    const j = JSON.parse(run('ledger-status.mjs', ['--ledger', dir, '--image', 'img-x', '--json']).stdout);
    assert.equal(j.image.imageId, 'img-x');
    assert.equal(j.image.imageResult, 'fail');
    assert.equal(j.pending.length, 1);
    assert.equal(j.pending[0].reviewer[0], 'A');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

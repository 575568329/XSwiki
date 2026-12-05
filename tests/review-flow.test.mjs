// 盲审报告转台账事件的常设流程（2026-12-05 起常设）：review-events.mjs（报告 → review 事件）、ledger-attribute.mjs（归因规则 → attributed 事件）。
// 纯函数直接调；命令行读真库（条款与 rev 取自真库），写操作全部落在系统临时目录的台账副本里。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank } from '../analysis/立绘成品/lib/bank.mjs';
import { marginKept } from '../analysis/立绘成品/lib/engine.mjs';
import { parseChecklist, parseReport, buildEvents, impliedOverall } from '../analysis/立绘成品/review-events.mjs';
import { buildAttributions } from '../analysis/立绘成品/ledger-attribute.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const bank = loadBank();
const run = (tool, args) => spawnSync('node', [path.join(TOOLS, tool), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const inTemp = label => fs.mkdtempSync(path.join(os.tmpdir(), label));
const HELM = bank.byId.get('ha_mal_11'), SHOE = bank.byId.get('ha_wai_14');
const clauseLine = (n, label, it) => `${n}. [硬] ${label}·${it.name}（${it.id}）：${it.check.join('；')}；任一条不符即 fail。`;
const CHECKLIST = [
  '1. [硬] 书目辨识度（≥3 锚）：①服制锚——测试；②色彩锚——测试；③场景锚——测试。',
  '2. [硬] 外貌事实（档案）：头发乌黑；与其中任一条不符即 fail。',
  clauseLine(3, '发式', HELM),
  clauseLine(4, '鞋履', SHOE),
  '5. [硬] 构图完整与远景留白：自发顶至双足完整入画；四边四角留白。',
  '6. [软] 推定补足细节：兜鍪顿项、登云履均为依档案推定补足，协调即可。'
].join('\n');
const REPORT = [
  '# 测试报告', '',
  '1. [硬] 书目辨识度（≥3 锚）：pass｜证据：三锚都在。',
  '2. [硬] 外貌事实（档案）：**pass**｜证据：发色对。**',
  `3. [硬] 发式·${HELM.name}：partial｜证据：兜鍪扣顶、顿项护颈成立；盔沿没压到眉上。`,
  `4. [硬] 鞋履·${SHOE.name}：fail｜证据：画成了战靴。`,
  '5. [硬] 构图完整与远景留白：fail｜证据：上两角被墨压住。',
  '6. [软] 推定补足细节：partial｜证据：战靴不协调。',
  '', '总裁定：fail'
].join('\n');
const MAP = { '3': ['pass', 'pass', 'partial'], '4': ['fail', 'fail'] };
const build = (opts = {}) => buildEvents({ bank, items: parseChecklist(CHECKLIST), report: parseReport(REPORT), imageId: 'img-t', character: 'x/t', model: 'm', reviewer: 'R', ts: '2026-12-05T10:00:00+08:00', ...opts });

test('review-events：清单条款对积木、报告行读判定；整图级条款出 scope=image 的事件；判 pass 的各款同判，判 fail／partial 的照 --map 逐款落', () => {
  const items = parseChecklist(CHECKLIST);
  assert.deepEqual(items.map(x => [x.n, x.hard, x.blockId]), [[1, true, null], [2, true, null], [3, true, HELM.id], [4, true, SHOE.id], [5, true, null], [6, false, null]]);
  const rep = parseReport(REPORT);
  assert.deepEqual([...rep.items.entries()].map(([n, r]) => [n, r.verdict]), [[1, 'pass'], [2, 'pass'], [3, 'partial'], [4, 'fail'], [5, 'fail'], [6, 'partial']]);
  assert.equal(rep.overall, 'fail');
  assert.equal(rep.items.get(2).evidence, '发色对。', '加粗记号不进证据');
  const { events, problems, rows } = build({ map: MAP });
  assert.deepEqual(problems, []);
  assert.equal(events.length, HELM.check.length + SHOE.check.length + 4, '积木级逐款、整图级逐条');
  const img = events.filter(e => e.scope === 'image');
  assert.equal(img.length, 4);
  assert.ok(img.every(e => !e.block && e.hard === true || (e.hard === false && e.item === 6)), '整图级不带积木；第 6 条是软条款');
  const helm = events.filter(e => e.block?.id === HELM.id);
  assert.deepEqual(helm.map(e => e.verdict), ['pass', 'pass', 'partial']);
  assert.deepEqual(helm.map(e => e.clause), HELM.check, '条款原文取积木库这一版的 check');
  assert.ok(helm.every(e => e.block.rev === HELM.rev && e.item === 3 && e.evidence.includes('盔沿没压到眉上')));
  assert.deepEqual(events.filter(e => e.block?.id === SHOE.id).map(e => e.verdict), ['fail', 'fail']);
  assert.deepEqual(impliedOverall(rows), { result: 'fail', partial: 1 });
});

test('review-events 认画幅闸：画幅不够大拼的清单里，要纸面留白的款本来就不出——判 pass 只落出了的款，判 fail／partial 的对位数按出了的款算；款照旧在清单里时照常落', () => {
  const FX = bank.byId.get('fx_06'), CAM = bank.byId.get('ca_frontal_centered');
  assert.equal(marginKept(FX.check).length, 2, '踏波浅青水墨涟漪 3 款里 1 款要纸面留白');
  assert.equal(marginKept(CAM.check).length, 3, '正向居中平视全身 4 款里 1 款要脚下留白');
  const line = (n, label, it, checks) => `${n}. [硬] ${label}·${it.name}（${it.id}）：${checks.join('；')}；任一条不符即 fail。`;
  const checklist = [line(1, '法术特效', FX, marginKept(FX.check)), line(2, '机位', CAM, marginKept(CAM.check)), line(3, '法术特效', FX, FX.check)].join('\n');
  const report = ['1. [硬] 法术特效：pass｜证据：涟漪对。', '2. [硬] 机位：fail｜证据：不是正面。', '3. [硬] 法术特效：pass｜证据：涟漪对。'].join('\n');
  const mk = (map) => buildEvents({ bank, items: parseChecklist(checklist), report: parseReport(report), imageId: 'img-t', character: 'x/t', model: 'm', reviewer: 'R', map, ts: '2026-12-05T10:00:00+08:00' });
  // 对位按出了的款算：机位 3 款（第 4 款「脚下留白」没出，评审员没判）
  let r = mk({ 2: ['fail', 'pass', 'pass'] });
  assert.deepEqual(r.problems, [], r.problems.join('；'));
  const cam = r.events.filter(e => e.block?.id === CAM.id);
  assert.deepEqual(cam.map(e => e.clause), marginKept(CAM.check), '只落出了的款，条款原文取积木的 check');
  assert.deepEqual(cam.map(e => e.verdict), ['fail', 'pass', 'pass']);
  assert.ok(!r.events.some(e => e.clause === CAM.check[3]), '没出的留白款不落事件');
  assert.deepEqual(r.rows[1].perAt, [0, 1, 2], '款号照积木的 check 数');
  assert.deepEqual(r.events.filter(e => e.block?.id === FX.id && e.item === 1).map(e => e.clause), marginKept(FX.check));
  // 同一件的留白款照旧在清单里（够大的画幅拼的）：照常落
  assert.deepEqual(r.events.filter(e => e.block?.id === FX.id && e.item === 3).map(e => e.clause), FX.check);
  // 对位仍按积木 check 的全款数写 → 对不上
  r = mk({ 2: ['fail', 'pass', 'pass', 'pass'] });
  assert.equal(r.events.length, 0);
  assert.ok(r.problems.some(p => p.includes('逐款对位有 4 项，清单里这一条出了 3 款')), r.problems.join('；'));
});

test('review-events：对不上就一条都不出——缺逐款对位、对位款数不对、判 fail 却没有 fail 款、判 partial 却全是 pass、清单条款与积木库当前版本对不上、报告缺条', () => {
  let r = build();
  assert.equal(r.events.length, 0);
  assert.ok(r.problems.some(p => p.startsWith(`第 3 条（${HELM.name}）判 partial，但没有逐款对位`)) && r.problems.some(p => p.startsWith(`第 4 条（${SHOE.name}）判 fail，但没有逐款对位`)), r.problems.join('；'));
  r = build({ map: { 3: ['pass', 'pass'], 4: ['fail', 'fail'] } });
  assert.ok(r.problems.some(p => p.includes('逐款对位有 2 项')), r.problems.join('；'));
  r = build({ map: { 3: ['pass', 'pass', 'partial'], 4: ['pass', 'pass'] } });
  assert.ok(r.problems.some(p => p.includes('判 fail，逐款对位里却没有一款是 fail')), r.problems.join('；'));
  r = build({ map: { 3: ['pass', 'pass', 'pass'], 4: ['fail', 'fail'] } });
  assert.ok(r.problems.some(p => p.includes('判 partial，逐款对位里却全是 pass')), r.problems.join('；'));
  r = build({ map: { 3: ['pass', 'pass', 'partial'], 4: ['fail', 'maybe'] } });
  assert.ok(r.problems.some(p => p.includes('不是 pass／fail／partial 的值：maybe')), r.problems.join('；'));
  // 清单是旧版草稿：积木库这一版的 check 多出一款
  const stale = CHECKLIST.replace(clauseLine(4, '鞋履', SHOE), `4. [硬] 鞋履·${SHOE.name}（${SHOE.id}）：${SHOE.check[0]}；任一条不符即 fail。`);
  r = buildEvents({ bank, items: parseChecklist(stale), report: parseReport(REPORT.replace(/^5\. /m, '50. ')), imageId: 'img-t', character: 'x/t', model: 'm', reviewer: 'R', map: MAP, ts: '2026-12-05T10:00:00+08:00' });
  assert.equal(r.events.length, 0);
  assert.ok(r.problems.some(p => p.includes('与积木库当前版本的 check 对不上')), r.problems.join('；'));
  assert.ok(r.problems.some(p => p.includes('第 5 条清单条款在报告里没有判定')) && r.problems.some(p => p.includes('报告里的第 50 条在清单里没有对应条款')), r.problems.join('；'));
  // 只取整图级（积木级已在账的图补整图级时用）；只取积木级
  assert.equal(build({ map: MAP, only: 'image' }).events.length, 4);
  assert.equal(build({ map: MAP, only: 'blocks' }).events.length, HELM.check.length + SHOE.check.length);
});

test('review-events 命令行：--write 经 ledger-write 落账；--image 在台账里看得见整图裁定；对不上时退出 1、不写事件文件、台账不动；表格行与列表符写法也读得出', () => {
  const dir = inTemp('review-events-');
  try {
    const ledger = path.join(dir, 'ledger');
    const checklist = path.join(dir, 'checklist.md'), report = path.join(dir, 'report.md'), map = path.join(dir, 'map.json');
    fs.writeFileSync(checklist, CHECKLIST + '\n', 'utf8');
    fs.writeFileSync(report, REPORT + '\n', 'utf8');
    fs.writeFileSync(map, JSON.stringify(MAP), 'utf8');
    const lines = () => fs.existsSync(path.join(ledger, 'events-2026.jsonl')) ? fs.readFileSync(path.join(ledger, 'events-2026.jsonl'), 'utf8').split('\n').filter(l => l.trim()) : [];
    // 没给 --map：退出 1，没写
    let r = run('review-events.mjs', ['--image', 'img-t', '--character', 'x/t', '--checklist', checklist, '--report', report, '--write', '--ledger', ledger]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stderr.includes('E: 共 2 处对不上，一条事件都没出'), r.stderr);
    assert.equal(lines().length, 0);
    assert.equal(fs.existsSync(report + '.events.jsonl'), false, '对不上时不写事件文件');
    // 表格行写法：判定在「证据」列之前
    const table = ['| # | 条款 | 判定 | 证据 |', '|---|---|---|---|',
      '| 1 | 书目辨识度 | pass | 三锚都在 |', '| 2 | 外貌事实 | pass | 发色对 |', `- 3. [硬] 发式：partial｜证据：盔沿没压到眉上`, `* **4.** 鞋履：fail｜证据：战靴`,
      '| 5 | 构图 | fail | 压角 |', '| 6 | 推定细节 | partial | 不协调 |'].join('\n');
    const t = parseReport(table);
    assert.deepEqual([...t.items.values()].map(x => x.verdict), ['pass', 'pass', 'partial', 'fail', 'fail', 'partial']);
    // 给了 --map：落账
    r = run('review-events.mjs', ['--image', 'img-t', '--character', 'x/t', '--checklist', checklist, '--report', report, '--map', map, '--reviewer', 'R1', '--model', 'm', '--write', '--ledger', ledger]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(lines().length, HELM.check.length + SHOE.check.length + 4);
    assert.ok(r.stdout.includes(`报告总裁定 fail；按硬条款推算 fail（1 条判了 partial，不否决）`), r.stdout);
    assert.ok(r.stdout.includes('台账里没有这张图的配方事件'), '没落配方就评审要提醒：' + r.stdout);
    const s = run('ledger-status.mjs', ['--ledger', ledger, '--image', 'img-t']);
    assert.ok(s.stdout.includes('整图裁定（只看整图级条款') && s.stdout.includes('：fail'), s.stdout);
    assert.ok(s.stdout.includes('[硬] 构图完整与远景留白：自发顶至双足完整入画；四边四角留白。：R1 fail'), s.stdout);
    assert.equal(run('ledger-status.mjs', ['--ledger', ledger, '--check']).status, 0);
    // 同一份再跑一遍：eventId 重复全部跳过（幂等只认 ts；这里 ts 不同所以不算重放，只验不报错）
    assert.equal(run('review-events.mjs', ['--image', 'img-t', '--character', 'x/t', '--checklist', checklist, '--report', report, '--map', map, '--out', path.join(dir, 'again.jsonl')]).status, 0);
    assert.equal(run('review-events.mjs', ['--image', 'img-t']).status, 2);
    assert.equal(run('review-events.mjs', ['--image', 'img-t', '--character', 'x/t', '--checklist', checklist, '--report', path.join(dir, 'nope.md')]).status, 3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ledger-attribute：规则对到待归因队列的未归因项上出 attributed 事件；对不到就报错不写；prior 不计败、block 进待确认且不落 autoSuspect', () => {
  const pending = [
    { kind: 'block', id: SHOE.id, rev: SHOE.rev, imageId: 'a-r1', character: 'x/t', clause: SHOE.check[0], clauseKey: 0, reviewSeqs: [7], partialAsFail: false, attribution: null, state: 'unattributed' },
    { kind: 'block', id: SHOE.id, rev: SHOE.rev, imageId: 'a-r1', character: 'x/t', clause: SHOE.check[1], clauseKey: 1, reviewSeqs: [8], partialAsFail: false, attribution: null, state: 'unattributed' },
    { kind: 'block', id: SHOE.id, rev: SHOE.rev, imageId: 'b-r1', character: 'x/t', clause: SHOE.check[0], clauseKey: 0, reviewSeqs: [12, 13], partialAsFail: false, attribution: null, state: 'unattributed' },
    { kind: 'block', id: HELM.id, rev: HELM.rev, imageId: 'a-r1', character: 'x/t', clause: HELM.check[2], clauseKey: 2, reviewSeqs: [9], partialAsFail: false, attribution: 'prior', state: 'unattributed' }
  ];
  const base = { pending, ts: '2026-12-05T10:00:00+08:00', who: '测试' };
  let r = buildAttributions({ ...base, rules: [{ id: SHOE.id, clause: 1, attribution: 'prior', basis: 'PLAYBOOK §2.5 P6', note: '甲配布履' }] });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.events.map(e => [e.imageId, e.clause, e.attribution, e.reviewRef]), [['a-r1', SHOE.check[0], 'prior', 7], ['b-r1', SHOE.check[0], 'prior', 12]], '按款序号对；两位评审员取最小的 seq 当 reviewRef；已归因的不重复');
  assert.ok(r.events.every(e => e.block.rev === SHOE.rev && e.who === '测试' && e.type === 'attributed'));
  r = buildAttributions({ ...base, rules: [{ id: SHOE.id, clause: SHOE.check[1], attribution: 'block', basis: 'x', note: '按原文对', images: ['a-r1'] }] });
  assert.deepEqual(r.events.map(e => [e.imageId, e.attribution]), [['a-r1', 'block']], '按条款原文对；images 限定图');
  for (const bad of [
    [{ id: SHOE.id, clause: 5, attribution: 'prior', basis: 'x' }],          // 没有第 5 款的队列项
    [{ id: SHOE.id, clause: 1, attribution: 'maybe', basis: 'x' }],          // 归因值不合法
    [{ id: SHOE.id, clause: 1, attribution: 'prior' }],                      // 缺依据
    [{ id: HELM.id, clause: 3, attribution: 'prior', basis: 'x' }],          // 这一项已归因过
    []
  ]) { const x = buildAttributions({ ...base, rules: bad }); assert.equal(x.events.length, 0); assert.ok(x.problems.length >= 1, JSON.stringify(bad)); }
  // 命令行：临时台账里先落一条 fail 评审 → 队列 → 规则落账
  const dir = inTemp('ledger-attribute-');
  try {
    const ledger = path.join(dir, 'ledger');
    const file = path.join(dir, 'review.jsonl');
    fs.writeFileSync(file, SHOE.check.map((c, i) => JSON.stringify({ type: 'review', imageId: 't-r1', character: 'x/t', model: 'm', block: { kind: 'block', id: SHOE.id, rev: SHOE.rev }, clause: c, verdict: i ? 'pass' : 'fail', reviewer: 'R', ts: '2026-12-05T10:00:00+08:00' })).join('\n'), 'utf8');
    assert.equal(run('ledger-write.mjs', ['--events', file, '--ledger', ledger]).status, 0);
    const rules = path.join(dir, 'rules.json'), out = path.join(dir, 'out.jsonl');
    fs.writeFileSync(rules, JSON.stringify([{ id: SHOE.id, clause: 2, attribution: 'prior', basis: 'PLAYBOOK §2.5 P6', note: '写错了款' }]), 'utf8');
    let c = run('ledger-attribute.mjs', ['--rules', rules, '--ledger', ledger, '--out', out]);
    assert.equal(c.status, 1, c.stdout + c.stderr);
    assert.ok(c.stderr.includes('队列里没有还没归因的对应项（这件还有 1 项未归因：第 1 款）'), c.stderr);
    assert.equal(fs.existsSync(out), false);
    fs.writeFileSync(rules, JSON.stringify([{ id: SHOE.id, clause: 1, attribution: 'block', basis: 'PLAYBOOK §2.5 P6', note: '甲配布履画成战靴' }]), 'utf8');
    c = run('ledger-attribute.mjs', ['--rules', rules, '--ledger', ledger, '--out', out, '--dry']);
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.ok(c.stdout.includes('→ 归因事件 1 条：prior 0、artifact 0、nonBlock 0、block 1') && c.stdout.includes('试跑，没写'), c.stdout);
    assert.equal(fs.existsSync(out), false, '--dry 不写文件');
    fs.writeFileSync(rules, JSON.stringify([{ id: SHOE.id, clause: 1, attribution: 'prior', basis: 'PLAYBOOK §2.5 P6', note: '甲配布履画成战靴' }]), 'utf8');
    c = run('ledger-attribute.mjs', ['--rules', rules, '--ledger', ledger, '--out', out]);
    assert.equal(c.status, 0, c.stdout + c.stderr);
    const s = run('ledger-status.mjs', ['--ledger', ledger, '--pending']);
    assert.equal(s.status, 0, s.stderr);
    assert.ok(s.stdout.includes('待归因队列：空'), '归因为 prior 的 fail 不计败、离开队列：' + s.stdout);
    assert.equal(run('ledger-status.mjs', ['--ledger', ledger, '--check']).status, 0);
    assert.equal(run('ledger-attribute.mjs', ['--rules', rules, '--ledger', ledger]).status, 1, '已归因的项不会再对上');
    assert.equal(run('ledger-attribute.mjs', []).status, 2);
    assert.equal(run('ledger-attribute.mjs', ['--rules', path.join(dir, 'nope.json'), '--ledger', ledger]).status, 3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

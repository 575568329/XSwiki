// validate-bank 的台账对账（2026-12-05 接线）：设计稿第七节 5「配额对账」「全库体检」、第十节探索配额、
// 十四节「validate-bank 同时承担配额对账与 baseline 核对」。此前这两样只从 ledger-status --check 与 audit 第 10 节跑。
// 规矩：只对默认库默认开；--bank 指临时副本时不带（副本没有自己的台账）；--ledger 另指台账目录；--no-ledger 跳过。
// 写操作全部落在系统临时目录；仓库内文件只读。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank, BANK_DIR } from '../analysis/立绘成品/lib/bank.mjs';
import { validateBank, checkLedger } from '../analysis/立绘成品/validate-bank.mjs';
import { WORK } from '../analysis/立绘成品/lib/layout.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOL = path.join(ROOT, 'analysis', '立绘成品', 'validate-bank.mjs');
const LEDGER = path.join(WORK, 'ledger');
const run = args => spawnSync('node', [TOOL, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const bank = loadBank();
const items = [...bank.byId.values()].filter(it => it.slot && !bank.templates.has(it.id));
const candidates = items.filter(it => it.status === 'candidate' && it.rev === 1).map(it => it.id);
const verifiedOne = items.find(it => it.status === 'verified' && it.slot === 'garment');
const copyDir = (src, dst) => {                            // 手工递归复制（本机 cpSync 撞中文路径会硬崩）
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
};
const inTemp = label => fs.mkdtempSync(path.join(os.tmpdir(), label));
const recipeEvent = (imageId, ids) => JSON.stringify({ seq: 1, eventId: `selftest-${imageId}`, ts: '2026-12-05T12:00:00+08:00', type: 'recipe', imageId, character: 'selftest/none', strategy: 'rotation', items: ids.map(id => ({ kind: 'block', id, rev: 1 })) });
const tmpLedger = lines => { const d = inTemp('validate-ledger-'); fs.writeFileSync(path.join(d, 'events-2026.jsonl'), lines.join('\n') + '\n', 'utf8'); return d; };
const garmentOf = tmp => path.join(tmp, 'blocks', 'garment.json');
const rewriteGarment = (tmp, fn) => { const f = garmentOf(tmp); const d = JSON.parse(fs.readFileSync(f, 'utf8')); fn(d, d.items.find(it => it.id === verifiedOne.id)); fs.writeFileSync(f, JSON.stringify(d, null, 2), 'utf8'); };

test('默认库：命令行在库校验之后带台账对账——真库真台账 0 错误、退出码 0，--strict 也过', () => {
  assert.ok(fs.existsSync(LEDGER), `默认台账目录应存在：${LEDGER}`);
  const r = run([]);
  assert.equal(r.status, 0, `退出码 ${r.status}，stderr：${r.stderr.slice(0, 600)}`);
  assert.ok(r.stdout.includes('✅ 校验通过'), '库那段的结论行照旧');
  assert.ok(r.stdout.includes('台账对账通过'), `应有台账对账结论：${r.stdout.slice(-400)}`);
  assert.ok(/台账对账通过（\d+ 条事件、\d+ 件积木、\d+ 份成套、\d+ 个潮流包、核对配方 \d+ 份/.test(r.stdout), '结论行应带事件、积木、成套、潮流包、配方五个数');
  assert.equal(run(['--strict']).status, 0, '--strict 对真库真台账也应退出码 0');
  const direct = checkLedger(undefined, {});
  assert.deepEqual(direct.errors, [], `checkLedger 直接调也应 0 错误：${direct.errors.slice(0, 5).join(' | ')}`);
  assert.equal(direct.missing, false, '真台账目录存在');
  assert.ok(direct.stats.events > 0 && direct.stats.blocks > 0, `stats 应带出事件数与积木数：${JSON.stringify(direct.stats)}`);
  assert.equal(direct.dir, LEDGER, '不给 ledgerDir 时用默认台账目录');
});

test('开关：--no-ledger 跳过；--bank 指临时副本时默认不带；--ledger 另指目录（不存在退 3）；不认识的参数退 2', () => {
  const off = run(['--no-ledger']);
  assert.equal(off.status, 0, off.stderr.slice(0, 400));
  assert.ok(!off.stdout.includes('台账对账'), '--no-ledger 不该有台账对账这一段');
  const tmp = inTemp('validate-ledger-bank-');
  try {
    copyDir(BANK_DIR, tmp);
    const copy = run(['--bank', tmp]);
    assert.equal(copy.status, 0, `副本本身合规：${copy.stderr.slice(0, 400)}`);
    assert.ok(!copy.stdout.includes('台账对账'), '--bank 指副本时默认不对着真台账对账');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  const missing = run(['--ledger', path.join(inTemp('validate-ledger-x-'), 'nope')]);
  assert.equal(missing.status, 3, '台账目录不存在是环境错误');
  assert.ok(missing.stderr.includes('E: 台账目录不存在'), missing.stderr.slice(0, 300));
  const usage = run(['--bogus']);
  assert.equal(usage.status, 2, '不认识的参数是用法错误');
  assert.ok(usage.stderr.startsWith('U: '), usage.stderr.slice(0, 200));
});

test('本体与台账对平：副本里把一件已转正的改成候选、或动了 rev 而台账没有对应事件 → status／rev 对不上；validateBank() 本身不读台账', () => {
  assert.ok(verifiedOne, '库里应有一件已转正的主装束');
  const tmp = inTemp('validate-ledger-bank-');
  try {
    copyDir(BANK_DIR, tmp);
    rewriteGarment(tmp, (d, it) => { it.status = 'candidate'; });
    const a = checkLedger(tmp, { ledgerDir: LEDGER });
    assert.ok(a.errors.some(e => e.includes(`${verifiedOne.id}：status 对不上`) && e.includes('candidate')), `应报 status 对不上：${a.errors.slice(0, 3).join(' | ')}`);
    assert.ok(!validateBank(tmp).errors.some(e => /台账/.test(e.msg)), 'validateBank() 只管库，不该冒出台账字样');
    rewriteGarment(tmp, (d, it) => { it.status = 'verified'; it.rev = it.rev + 1; });
    const b = checkLedger(tmp, { ledgerDir: LEDGER });
    assert.ok(b.errors.some(e => e.includes(`${verifiedOne.id}：rev 对不上`)), `应报 rev 对不上：${b.errors.slice(0, 3).join(' | ')}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('配方配额对账（临时台账）：一张图的配方含 2 件候选 → E: exploration quota；只含 1 件不报；引用库里没有的积木 → 报错', () => {
  assert.ok(candidates.length >= 2, `库里应至少有两件候选：现在 ${candidates.length}`);
  const [c1, c2] = candidates;
  const two = checkLedger(undefined, { ledgerDir: tmpLedger([recipeEvent('selftest-img-2', [c1, c2])]) });
  assert.ok(two.errors.some(e => e.startsWith('E: exploration quota') && e.includes('selftest-img-2') && e.includes(c1) && e.includes(c2)), `应报超额：${two.errors.slice(0, 3).join(' | ')}`);
  assert.equal(two.stats.recipesChecked, 1, '核对的配方数应为 1');
  const one = checkLedger(undefined, { ledgerDir: tmpLedger([recipeEvent('selftest-img-1', [c1])]) });
  assert.ok(!one.errors.some(e => e.includes('exploration quota')), `1 件候选不超额：${one.errors.slice(0, 3).join(' | ')}`);
  const cli = run(['--ledger', tmpLedger([recipeEvent('selftest-img-3', [c1, c2])])]);
  assert.equal(cli.status, 1, '配额超额应让命令行退出码 1');
  assert.ok(cli.stderr.includes('E: exploration quota'), cli.stderr.slice(0, 300));
  assert.ok(cli.stdout.includes('✗ 台账对账'), '应有台账对账的错误结论行');
  const ghost = checkLedger(undefined, { ledgerDir: tmpLedger([recipeEvent('selftest-img-4', ['zz_no_such_block'])]) });
  assert.ok(ghost.errors.some(e => e.includes('引用了积木库里没有的积木：zz_no_such_block')), `应报孤儿引用：${ghost.errors.slice(0, 3).join(' | ')}`);
});

test('可疑件不得进配方：副本里把一件改成 suspect，临时台账的配方引用它 → 报错（副本没有这件的台账事件，只按本体现状判）', () => {
  const tmp = inTemp('validate-ledger-bank-');
  try {
    copyDir(BANK_DIR, tmp);
    rewriteGarment(tmp, (d, it) => { it.status = 'suspect'; });
    const r = checkLedger(tmp, { ledgerDir: tmpLedger([recipeEvent('selftest-img-5', [verifiedOne.id])]) });
    assert.ok(r.errors.some(e => e.includes(`用了不可进配方的积木：${verifiedOne.id}（suspect）`)), `应报可疑件进配方：${r.errors.slice(0, 3).join(' | ')}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

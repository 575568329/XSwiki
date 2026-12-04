#!/usr/bin/env node
// 评审台账单一写入口（2026-12-04 设计稿第七节）：校验事件结构 → 分配单调 seq → 计算 eventId 幂等去重键 →
// 只追加写入 ledger/events-<年>.jsonl（一行一条有效 JSON，从不重写已有行）。
// 子代理只产出待写事件，不直接 append；并发由本单入口串行化。eventId 重复时跳过并 warn（幂等）。
// 用法：ledger-write.mjs --event <json-file> 或 stdin；可选 --ledger <dir>（默认 analysis/立绘成品/ledger/）
// 退出码：0 成功（跳过重复也算成功）；1 数据错误；2 用法错误；3 环境错误。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const USAGE = '用法：node ledger-write.mjs --event <json-file>|--stdin [--ledger <dir>]';
const THIS_FILE = fileURLToPath(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DEFAULT_LEDGER = path.join(ROOT, 'analysis', '立绘成品', 'ledger');

// 事件结构与关键字段（设计稿第七节事件表；kind ∈ block｜ensemble）
const TYPES = ['baseline', 'recipe', 'review', 'finalReview', 'override', 'attributed', 'promote', 'autoSuspect', 'verdict', 'reinstate', 'impactReview', 'edit', 'retire'];
const VERDICTS = ['pass', 'fail', 'partial'];
const ATTRIBUTIONS = ['prior', 'artifact', 'nonBlock', 'block'];

const eventIdOf = ev => {
  const b = ev.block || {};
  const seed = [ev.imageId, ev.type, b.kind, b.id, b.rev, ev.clause, ev.ts].map(x => x ?? '').join('|');
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 16);
};
const validate = ev => {
  const problems = [];
  if (!ev || typeof ev !== 'object') return ['事件必须是 JSON 对象'];
  if (!TYPES.includes(ev.type)) problems.push(`type 不合法：${ev.type}（允许：${TYPES.join('/')}）`);
  if (!ev.ts || !/^\d{4}-\d{2}-\d{2}T/.test(String(ev.ts))) problems.push(`缺 ts（ISO 时间）：${ev.ts}`);
  const b = ev.block;
  if (b !== undefined) {
    if (!b || !['block', 'ensemble'].includes(b.kind)) problems.push(`block.kind 不合法：${b?.kind}（block｜ensemble）`);
    if (!b?.id) problems.push('缺 block.id');
    if (!Number.isInteger(b?.rev) || b.rev < 1) problems.push(`block.rev 须为 ≥1 整数：${b?.rev}`);
  }
  if (ev.type === 'review') {
    if (!ev.imageId) problems.push('review 缺 imageId');
    if (!VERDICTS.includes(ev.verdict)) problems.push(`verdict 不合法：${ev.verdict}`);
    if (!ev.clause) problems.push('review 缺 clause 原文');
  }
  if (ev.type === 'finalReview' && typeof ev.accepted !== 'boolean') problems.push('finalReview 缺 accepted(bool)');
  if (ev.type === 'attributed' && !ATTRIBUTIONS.includes(ev.attribution)) problems.push(`attribution 不合法：${ev.attribution}`);
  if (ev.type === 'recipe' && !Array.isArray(ev.items)) problems.push('recipe 缺 items 数组');
  return problems;
};

function main(argv) {
  const ledgerDir = argv.includes('--ledger') ? path.resolve(argv[argv.indexOf('--ledger') + 1]) : DEFAULT_LEDGER;
  let raw;
  if (argv.includes('--stdin')) raw = fs.readFileSync(0, 'utf8');
  else if (argv.includes('--event')) {
    const f = path.resolve(argv[argv.indexOf('--event') + 1]);
    try { raw = fs.readFileSync(f, 'utf8'); } catch { console.error(`E: 事件文件读取失败：${f}`); return 3; }
  } else { console.error('U: ' + USAGE); return 2; }
  const rest = argv.filter((a, i) => a !== '--stdin' && a !== '--event' && a !== '--ledger' && argv[i - 1] !== '--event' && argv[i - 1] !== '--ledger');
  if (rest.length) { console.error('U: ' + USAGE); return 2; }

  let ev;
  try { ev = JSON.parse(raw); } catch (e) { console.error(`E: 事件不是合法 JSON：${e.message}`); return 1; }
  const problems = validate(ev);
  if (problems.length) { for (const p of problems) console.error(`E: ${p}`); return 1; }

  fs.mkdirSync(ledgerDir, { recursive: true });
  const year = String(ev.ts).slice(0, 4);
  const file = path.join(ledgerDir, `events-${year}.jsonl`);
  // 幂等去重：同一 eventId 已在账则跳过（重算前按 eventId 去重，写入前先挡一道）
  const eventIds = new Set();
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const old = JSON.parse(line); if (old.eventId) eventIds.add(old.eventId); } catch { /* 断行容错：台账行损坏由 validate-bank 体检报告 */ }
    }
  }
  ev.eventId = eventIdOf(ev);
  if (eventIds.has(ev.eventId)) {
    console.log(`⚠ eventId 重复，跳过（幂等）：${ev.eventId} type=${ev.type} block=${ev.block?.id ?? '-'} ts=${ev.ts}`);
    return 0;
  }
  // seq 由写入口分配：单调递增（跨年文件也按全部台账最大 seq +1，保证全局可比）
  let maxSeq = 0;
  if (fs.existsSync(ledgerDir)) {
    for (const f of fs.readdirSync(ledgerDir)) {
      if (!/^events-\d{4}\.jsonl$/.test(f)) continue;
      for (const line of fs.readFileSync(path.join(ledgerDir, f), 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { maxSeq = Math.max(maxSeq, JSON.parse(line).seq || 0); } catch { /* 断行容错 */ }
      }
    }
  }
  ev.seq = maxSeq + 1;
  fs.appendFileSync(file, JSON.stringify(ev) + '\n', 'utf8');
  console.log(`✓ 已追加：seq=${ev.seq} eventId=${ev.eventId} type=${ev.type} block=${ev.block?.id ?? '-'} → ${path.relative(ROOT, file)}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}

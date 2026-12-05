#!/usr/bin/env node
// 评审台账单一写入口（2026-12-04 设计稿第七节）：校验事件结构 → 分配单调 seq → 计算 eventId 幂等去重键 →
// 只追加写入 ledger/events-<年>.jsonl（一行一条有效 JSON，从不重写已有行）。
// 子代理只产出待写事件，不直接 append；并发由本单入口串行化。eventId 重复时跳过并 warn（幂等）。
// 用法：ledger-write.mjs --event <json-file>        写一条
//       ledger-write.mjs --stdin                    从标准输入读一条
//       ledger-write.mjs --events <jsonl-file>      批量：一行一条（盲审一份报告二三十条时用）；先整批校验，有一条不合法就一条都不写
// 可选 --ledger <dir>（默认 analysis/立绘成品/ledger/）
// 退出码：0 成功（跳过重复也算成功）；1 数据错误；2 用法错误；3 环境错误。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadBank } from './lib/bank.mjs';
import { clauseHashOf } from './lib/ledger.mjs';

const USAGE = '用法：node ledger-write.mjs (--event <json-file> | --stdin | --events <jsonl-file>) [--ledger <dir>]';
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DEFAULT_LEDGER = path.join(ROOT, 'analysis', '立绘成品', 'ledger');

// 事件结构与关键字段（设计稿第七节事件表；kind ∈ block｜ensemble）
const TYPES = ['baseline', 'recipe', 'review', 'finalReview', 'override', 'attributed', 'promote', 'autoSuspect', 'verdict', 'reinstate', 'impactReview', 'edit', 'retire'];
const VERDICTS = ['pass', 'fail', 'partial'];
const ATTRIBUTIONS = ['prior', 'artifact', 'nonBlock', 'block'];
const MODEL_EVENTS = ['review', 'promote'];                  // 按模型分开记的事件：没写模型的记成 _（重算按模型分段）

const eventIdOf = ev => {
  const b = ev.block || {};
  // 设计稿的幂等键＝imageId+type+kind+id+rev+clause+ts；带 reviewer 的（同图同款两位盲审员）把它也算进去，免得时间戳相同的一位被当重复丢掉
  const seed = [ev.imageId, ev.type, b.kind, b.id, b.rev, ev.clause, ev.ts, ev.reviewer].map(x => x ?? '').join('|');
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
    // 整图级条款（书目辨识度、构图留白、零文字…）没有积木可归属：不带 block，但必须明写 scope=image，免得漏写 block 的评审被悄悄记成整图级
    if (!b?.id && ev.scope !== 'image') problems.push('review 没有积木（block）：整图级条款请标 scope:"image"');
    if (b?.id && ev.scope === 'image') problems.push('review 既带 block 又标 scope=image，二者只能有其一');
  }
  if (ev.type === 'finalReview' && typeof ev.accepted !== 'boolean') problems.push('finalReview 缺 accepted(bool)');
  if (ev.type === 'attributed' && !ATTRIBUTIONS.includes(ev.attribution)) problems.push(`attribution 不合法：${ev.attribution}`);
  if (ev.type === 'recipe' && !Array.isArray(ev.items)) problems.push('recipe 缺 items 数组');
  return problems;
};

function main(argv) {
  const ledgerDir = argv.includes('--ledger') ? path.resolve(argv[argv.indexOf('--ledger') + 1]) : DEFAULT_LEDGER;
  const mode = ['--stdin', '--event', '--events'].find(m => argv.includes(m));
  let raws;
  if (mode === '--stdin') raws = [fs.readFileSync(0, 'utf8')];
  else if (mode) {
    const arg = argv[argv.indexOf(mode) + 1];
    if (!arg || arg.startsWith('--')) { console.error('U: ' + mode + ' 后面要带一个文件\n' + USAGE); return 2; }
    const f = path.resolve(arg);
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { console.error(`E: 事件文件读取失败：${f}`); return 3; }
    raws = mode === '--event' ? [text] : text.split('\n').filter(l => l.trim());
    if (!raws.length) { console.error(`E: 事件文件是空的：${f}`); return 1; }
  } else { console.error('U: ' + USAGE); return 2; }
  const rest = argv.filter((a, i) => a !== mode && a !== '--ledger' && argv[i - 1] !== mode && argv[i - 1] !== '--ledger');
  if (rest.length) { console.error('U: ' + USAGE); return 2; }

  // 整批先校验：有一条不合法就一条都不写（免得一份盲审报告写了一半）
  const evs = [];
  for (const [i, raw] of raws.entries()) {
    let ev;
    try { ev = JSON.parse(raw); } catch (e) { console.error(`E: 事件不是合法 JSON（第 ${i + 1} 条）：${e.message}`); return 1; }
    const problems = validate(ev);
    if (problems.length) { for (const p of problems) console.error(`E: ${raws.length > 1 ? `第 ${i + 1} 条：` : ''}${p}`); return 1; }
    evs.push(ev);
  }
  // 评审条款指纹：事件没带 clauseHash 时，按积木库这一版的 check 数组补上（条款找不到就不补，重算时按原文当键）
  if (evs.some(e => e.type === 'review' && !e.clauseHash)) {
    let bank = null;
    try { bank = loadBank(); } catch { /* 库读不出来就不补 */ }
    if (bank) for (const ev of evs) {
      if (ev.type !== 'review' || ev.clauseHash || !ev.block?.id) continue;
      const it = bank.byId.get(ev.block.id);
      if (it && it.rev === ev.block.rev) ev.clauseHash = clauseHashOf(it.check, ev.clause) || undefined;
    }
  }
  for (const ev of evs) if (MODEL_EVENTS.includes(ev.type) && !ev.model) ev.model = '_';

  fs.mkdirSync(ledgerDir, { recursive: true });
  // 幂等去重：同一 eventId 已在账则跳过（重算前按 eventId 去重，写入前先挡一道）；
  // seq 由写入口分配：单调递增（跨年文件也按全部台账最大 seq +1，保证全局可比）
  const eventIds = new Set();
  let maxSeq = 0;
  for (const f of fs.existsSync(ledgerDir) ? fs.readdirSync(ledgerDir) : []) {
    if (!/^events-\d{4}\.jsonl$/.test(f)) continue;
    for (const line of fs.readFileSync(path.join(ledgerDir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const old = JSON.parse(line); if (old.eventId) eventIds.add(old.eventId); maxSeq = Math.max(maxSeq, old.seq || 0); } catch { /* 断行容错：台账行损坏由台账体检报告 */ }
    }
  }
  let written = 0, skipped = 0;
  for (const ev of evs) {
    ev.eventId = eventIdOf(ev);
    if (eventIds.has(ev.eventId)) {
      skipped++;
      console.log(`⚠ eventId 重复，跳过（幂等）：${ev.eventId} type=${ev.type} block=${ev.block?.id ?? '-'} ts=${ev.ts}`);
      continue;
    }
    eventIds.add(ev.eventId);
    ev.seq = maxSeq + 1;
    const file = path.join(ledgerDir, `events-${String(ev.ts).slice(0, 4)}.jsonl`);
    fs.appendFileSync(file, JSON.stringify(ev) + '\n', 'utf8');
    maxSeq = ev.seq;
    written++;
    console.log(`✓ 已追加：seq=${ev.seq} eventId=${ev.eventId} type=${ev.type} block=${ev.block?.id ?? '-'} → ${path.relative(ROOT, file)}`);
  }
  if (evs.length > 1) console.log(`批量写入完成：${written} 条写入，${skipped} 条重复跳过`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}

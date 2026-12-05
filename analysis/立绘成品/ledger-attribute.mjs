#!/usr/bin/env node
// 待归因队列 → 归因事件（设计稿第七节降级机制第 3 步：按该积木 check 条款＋已知出图端先验清单出归因建议；2026-12-05 起的常设流程第二棒）。
//   规则写在一份 JSON 里（积木 × 条款 × 归因 × 依据），本工具把它们对到队列里还没归因的项上，一条队列项出一条 attributed 事件。
//   归因为 prior／artifact／nonBlock 的落账即不计败；归因为 block 的进「等人工确认」，确认后才由人落 autoSuspect——本工具从不落 autoSuspect。
//   一条规则对不到任何队列项就报错（防 id 或条款写错），有一条对不上就一条都不写。
// 用法：node analysis/立绘成品/ledger-attribute.mjs --rules <rules.json> [--image <imageId>] [--who <谁>] [--dry] [--ledger <dir>] [--out <events.jsonl>]
//   rules.json：[{ "id": "ha_wai_14", "clause": 1 | "条款原文", "attribution": "prior", "basis": "PLAYBOOK §2.5 P3", "note": "…",
//                 "images": ["<imageId>", …]（可选；不给就对到这个人物之外的所有图上） }]
// 退出码：0 成功（含 --dry）；1 规则对不上队列；2 用法错误；3 环境错误（台账或积木库读不出）
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadBank } from './lib/bank.mjs';
import { readLedger, recompute } from './lib/ledger.mjs';
import { WORK } from './lib/layout.mjs';

export const USAGE = `用法：
  node analysis/立绘成品/ledger-attribute.mjs --rules <rules.json> [--image <imageId>] [--who <谁>] [--dry] [--ledger <dir>] [--out <events.jsonl>]

  把归因规则对到待归因队列上，出 attributed 事件并经 ledger-write 落账（--dry 只打印不写）。归因到积木（block）的只进待确认，不自动降级。`;
const VALUES = ['--rules', '--image', '--who', '--ledger', '--out'];
const FLAGS = ['--dry'];
const ATTRIBUTIONS = ['prior', 'artifact', 'nonBlock', 'block'];

// 规则 → 事件。pending＝recompute().pending；problems 非空时 events 为空
export function buildAttributions({ pending, rules, image, ts, who }) {
  const events = [], problems = [], rows = [];
  if (!Array.isArray(rules) || !rules.length) return { events, problems: ['规则文件要是一个非空数组'], rows };
  for (const [i, r] of rules.entries()) {
    const at = `规则 ${i + 1}（${r?.id || '?'}／${r?.clause ?? '?'}）`;
    if (!r || typeof r !== 'object') { problems.push(`${at}：不是对象`); continue; }
    if (!r.id || typeof r.id !== 'string') { problems.push(`${at}：缺 id`); continue; }
    if (r.clause == null) { problems.push(`${at}：缺 clause（第几款从 1 数，或写条款原文）`); continue; }
    if (!ATTRIBUTIONS.includes(r.attribution)) { problems.push(`${at}：attribution 不合法（${r.attribution}）`); continue; }
    if (!r.basis) { problems.push(`${at}：缺 basis（依据哪条先验、哪次核对，写清楚）`); continue; }
    const want = String(r.clause);
    const hits = pending.filter(p => p.kind !== 'ensemble' && p.id === r.id && !p.attribution
      && (Number(want) >= 1 && String(p.clauseKey) === String(Number(want) - 1) || p.clause === r.clause)
      && (!image || p.imageId === image) && (!Array.isArray(r.images) || r.images.includes(p.imageId)));
    if (!hits.length) {
      const anyClause = pending.filter(p => p.id === r.id && !p.attribution && (!image || p.imageId === image));
      problems.push(`${at}：队列里没有还没归因的对应项${anyClause.length ? `（这件还有 ${anyClause.length} 项未归因：第 ${[...new Set(anyClause.map(p => Number(p.clauseKey) + 1))].join('、')} 款）` : ''}`);
      continue;
    }
    for (const p of hits) {
      events.push({ type: 'attributed', ts, imageId: p.imageId, character: p.character || undefined, block: { kind: 'block', id: p.id, rev: p.rev }, clause: p.clause,
        attribution: r.attribution, reviewRef: Math.min(...p.reviewSeqs), basis: r.basis, note: r.note || '', who: who || '主会话归因建议' });
      rows.push({ imageId: p.imageId, id: p.id, clause: p.clause, clauseKey: p.clauseKey, attribution: r.attribution });
    }
  }
  return { events: problems.length ? [] : events, problems, rows };
}

export function main(argv) {
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const stray = [];
  for (let i = 0; i < argv.length; i++) {
    if (VALUES.includes(argv[i])) { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) { console.error(`U: ${argv[i]} 后面要带一个值\n${USAGE}`); return 2; } i++; }
    else if (!FLAGS.includes(argv[i])) stray.push(argv[i]);
  }
  if (stray.length) { console.error(`U: 不认识的参数：${stray.join(' ')}\n${USAGE}`); return 2; }
  if (!get('--rules')) { console.error(`U: 缺 --rules\n${USAGE}`); return 2; }
  let rules;
  try { rules = JSON.parse(fs.readFileSync(path.resolve(get('--rules')), 'utf8')); } catch (e) { console.error(`E: 规则文件读不出或不是合法 JSON：${get('--rules')}（${e.message}）`); return 3; }
  let bank;
  try { bank = loadBank(); } catch (e) { console.error(`E: 积木库加载失败：${e.message}`); return 3; }
  const ledgerDir = get('--ledger') ? path.resolve(get('--ledger')) : path.join(WORK, 'ledger');
  let ledger;
  try { ledger = readLedger(ledgerDir); } catch (e) { console.error(`E: 台账读不出来：${e.message}`); return 3; }
  if (!fs.existsSync(ledgerDir)) { console.error(`E: 台账目录不存在：${path.relative(process.cwd(), ledgerDir).replace(/\\/g, '/')}`); return 3; }
  const pending = recompute(ledger.events, { bank }).pending;
  const { events, problems, rows } = buildAttributions({ pending, rules, image: get('--image'), ts: new Date().toISOString(), who: get('--who') });
  const out = [];
  for (const r of rows) out.push(`  ${r.attribution.padEnd(8)} ${r.id} 第 ${Number(r.clauseKey) + 1} 款「${r.clause}」·图 ${r.imageId}`);
  out.push(`待归因队列 ${pending.length} 项（未归因 ${pending.filter(p => !p.attribution).length} 项）；规则 ${rules.length} 条 → 归因事件 ${events.length} 条${events.length ? `：${['prior', 'artifact', 'nonBlock', 'block'].map(a => `${a} ${events.filter(e => e.attribution === a).length}`).join('、')}` : ''}`);
  console.log(out.join('\n'));
  if (problems.length) { for (const p of problems) console.error(`E: ${p}`); console.error('E: 有规则对不上，一条都没写'); return 1; }
  if (!events.length || argv.includes('--dry')) { console.log(argv.includes('--dry') ? '（试跑，没写）' : '（没有要写的）'); return 0; }
  // 事件文件留在仓库根的 _tmp/work/ledger/ 下当这次归因的留底（临时物只住 _tmp/），写台账仍经 ledger-write
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const file = path.resolve(get('--out') || path.join(import.meta.dirname, '..', '..', '..', '_tmp', 'work', 'ledger', `attributed-${stamp}.jsonl`));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, events.map(e => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  const args = [path.join(import.meta.dirname, 'ledger-write.mjs'), '--events', file, '--ledger', ledgerDir];
  try { process.stdout.write(execFileSync(process.execPath, args, { encoding: 'utf8' }).trim().split(/\r?\n/).slice(-1).join('\n') + '\n'); return 0; }
  catch (e) { process.stderr.write(`${e.stdout || ''}${e.stderr || ''}`); return 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}

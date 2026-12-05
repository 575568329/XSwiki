#!/usr/bin/env node
// 盲审报告 → 台账评审事件（设计稿第七节「盲审单条款判定」；2026-12-05 起的常设流程：评审员交报告 → 本工具出事件 → ledger-write 落账 → 归因）。
//   清单里带积木 id 的条款，按该积木这一版的 check 数组逐款落 review 事件（带 block）；
//   整图级条款（书目辨识度、构图留白、零文字、姿势粗类……）没有积木可归属，落 scope=image 的 review 事件，只记在图上。
//   评审员按「条」判，一条含几款：整条判 pass 的各款同判；判 fail／partial 的必须有逐款对位（--map，照评审员的证据写），
//   对不上位、缺判定、清单与报告条数不符，都一条事件都不出——免得一份报告写一半。
// 本工具只产出待写事件（JSONL）；写台账仍只有 ledger-write 一个入口（--write 时由本工具转交）。
// 用法：node analysis/立绘成品/review-events.mjs --image <imageId> --character <书id/人物id> --checklist <checklist.md> --report <report.md>
//            [--reviewer <名>] [--model <模型>] [--map <对位.json>] [--only image|blocks] [--out <events.jsonl>] [--write] [--ledger <dir>]
//   --map 的写法：{ "<清单序号>": ["pass","fail",…] }（款数＝清单里这一条实际出的款数；画幅不够大时积木的要纸面留白的款不出，见 engine.mjs 画幅闸）；多张图合写一份时外层按 imageId 再包一层
// 退出码：0 成功；1 报告与清单对不上；2 用法错误；3 环境错误（文件读不出、积木库读不出）
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadBank } from './lib/bank.mjs';
import { MARGIN_CLAUSE } from './lib/engine.mjs';
import { readLedger } from './lib/ledger.mjs';
import { WORK } from './lib/layout.mjs';

export const USAGE = `用法：
  node analysis/立绘成品/review-events.mjs --image <imageId> --character <书id/人物id> --checklist <checklist.md> --report <报告.md> [--reviewer <名>] [--model <模型>] [--map <对位.json>] [--only image|blocks] [--out <events.jsonl>] [--write] [--ledger <dir>]

  把一份盲审报告转成台账评审事件。--write 之前只写事件文件（默认放在报告旁边：<报告>.events.jsonl），不碰台账。`;
const VALUES = ['--image', '--character', '--checklist', '--report', '--reviewer', '--model', '--map', '--only', '--out', '--ledger'];
const FLAGS = ['--write'];
const VERDICTS = ['pass', 'fail', 'partial'];

// 清单条款行：「序号. [硬|软] 正文」。正文里第一个「（xxx_yyy）」是积木 id（拼草稿时写的）；没有的算整图级条款
export function parseChecklist(text) {
  const items = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^(\d+)\. \[(硬|软)\] (.+)$/);
    if (!m) continue;
    const body = m[3];
    const cut = body.indexOf('：');
    const id = (cut >= 0 ? body.slice(0, cut) : body).match(/（([a-z]+_[a-z0-9_]+)）/);
    items.push({ n: Number(m[1]), hard: m[2] === '硬', text: body, blockId: id ? id[1] : null });
  }
  return items;
}

// 报告：逐条判定行（序号开头，允许列表符、加粗、表格行）→ { 序号 → { verdict, evidence, raw } }，另读「总裁定」。
// 判定取「证据」之前第一个 pass／fail／partial——评审员常写成「：**pass**｜证据：…」；证据取「证据：」到行尾
export function parseReport(text) {
  const items = new Map();
  let overall = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const om = line.match(/^[*\-\s]*总裁定[：:]\s*\**\s*\**\s*(pass|fail|partial)\b/i);
    if (om) { overall = om[1].toLowerCase(); continue; }
    const m = line.match(/^(?:[-*]\s*)?\**\s*(\d+)\s*[.、)]\s*(.*)$/);
    const t = m ? null : line.match(/^\|\s*\**(\d+)\**\s*\|(.*)$/);
    if (!m && !t) continue;
    const n = Number(m ? m[1] : t[1]);
    const rest = m ? m[2] : t[2];
    const before = rest.split(/证据[：:]/)[0];
    const vm = before.match(/\b(pass|fail|partial)\b/i);
    const em = rest.match(/证据[：:]\s*(.*)$/);
    if (!items.has(n)) items.set(n, { verdict: vm ? vm[1].toLowerCase() : null, evidence: em ? em[1].replace(/\*\*/g, '').replace(/\s*[｜|]\s*$/, '').trim() : '', raw: line });
  }
  return { items, overall };
}

// 出事件。bank＝积木库（取积木这一版的 check 与 rev）；map＝逐款对位（{ 序号: [判定…] }）；problems 非空时 events 为空
export function buildEvents({ bank, items, report, imageId, character, model, reviewer, map = {}, only = null, ts }) {
  const events = [], problems = [], rows = [];
  const seen = new Set();
  for (const it of items) {
    seen.add(it.n);
    const before = problems.length;                             // 本条有没有出问题：出了就不出这一条的事件（最后有任一条问题时整份都不出）
    const r = report.items.get(it.n);
    if (!r) { problems.push(`第 ${it.n} 条清单条款在报告里没有判定`); continue; }
    if (!r.verdict) { problems.push(`第 ${it.n} 条：报告里有这一条，但读不出 pass／fail／partial（原文：${r.raw.slice(0, 80)}）`); continue; }
    const isBlock = Boolean(it.blockId && bank.byId.has(it.blockId));
    const scope = isBlock ? 'blocks' : 'image';
    if (only && only !== 'all' && scope !== only) continue;
    const base = { type: 'review', ts, imageId, character, model, reviewer, item: it.n, hard: it.hard, evidence: r.evidence.slice(0, 300) };
    if (!isBlock) {
      if (it.blockId && !bank.byId.has(it.blockId)) problems.push(`第 ${it.n} 条写的积木 ${it.blockId} 不在积木库里`);
      events.push({ ...base, scope: 'image', clause: it.text, verdict: r.verdict });
      rows.push({ n: it.n, hard: it.hard, label: '整图级', name: it.text.slice(0, it.text.indexOf('：') >= 0 ? it.text.indexOf('：') : 24), verdict: r.verdict, per: null });
      continue;
    }
    const blk = bank.byId.get(it.blockId);
    const check = Array.isArray(blk.check) ? blk.check : [];
    if (!check.length) { problems.push(`第 ${it.n} 条指向的积木 ${it.blockId} 没有盲审条款（check 为空）`); continue; }
    // 这一条实际出了哪几款：清单是按画幅拼的——画幅不够大时，要纸面留白的款不进清单（engine.mjs 的画幅闸），评审员没判、这里也不落。
    // 库里的款没出现在清单正文时，只有本来就是留白款的才当作按画幅拿掉的；别的仍按积木改过版处理。款的序号照积木的 check 数，不重排
    const absent = check.filter(c => !it.text.includes(c));
    const stale = absent.filter(c => !MARGIN_CLAUSE.test(c));
    if (stale.length) { problems.push(`第 ${it.n} 条的条款与积木库当前版本的 check 对不上（积木 ${it.blockId} 改过版？）：库里多出「${stale[0].slice(0, 40)}」`); continue; }
    const play = check.map((clause, k) => ({ clause, k })).filter(x => !absent.includes(x.clause));
    let per = null;
    if (r.verdict === 'pass') per = play.map(() => 'pass');
    else {
      per = map[it.n] || null;
      if (!per) problems.push(`第 ${it.n} 条（${blk.name}）判 ${r.verdict}，但没有逐款对位——评审员按条判、一条含 ${play.length} 款，请在 --map 里照证据写第 ${it.n} 条各款的判定`);
      else if (per.length !== play.length) problems.push(`第 ${it.n} 条（${blk.name}）的逐款对位有 ${per.length} 项，清单里这一条出了 ${play.length} 款`);
      else if (per.some(v => !VERDICTS.includes(v))) problems.push(`第 ${it.n} 条的逐款对位里有不是 pass／fail／partial 的值：${per.filter(v => !VERDICTS.includes(v)).join('、')}`);
      else if (r.verdict === 'fail' && !per.includes('fail')) problems.push(`第 ${it.n} 条判 fail，逐款对位里却没有一款是 fail`);
      else if (r.verdict === 'partial' && !per.some(v => v !== 'pass')) problems.push(`第 ${it.n} 条判 partial，逐款对位里却全是 pass`);
      else if (r.verdict === 'partial' && per.includes('fail')) problems.push(`第 ${it.n} 条判 partial，逐款对位里却有 fail（有 fail 的条评审员该判 fail）`);
    }
    if (!per || problems.length > before) continue;
    play.forEach((x, j) => events.push({ ...base, block: { kind: 'block', id: blk.id, rev: blk.rev }, clause: x.clause, verdict: per[j] }));
    rows.push({ n: it.n, hard: it.hard, label: '积木', name: `${blk.name}（${blk.id}）`, verdict: r.verdict, per, perAt: play.map(x => x.k) });
  }
  for (const n of report.items.keys()) if (!seen.has(n)) problems.push(`报告里的第 ${n} 条在清单里没有对应条款`);
  return { events: problems.length ? [] : events, problems, rows };
}

// 按清单判定规则推算整图裁定（口径同台账的整图裁定）：硬条款任一 fail 即 fail，partial 不否决，[软] 不管。返回 { result, partial }
export function impliedOverall(rows) {
  const hard = rows.filter(r => r.hard !== false);
  const worst = r => (r.per ? (r.per.includes('fail') ? 'fail' : r.per.includes('partial') ? 'partial' : 'pass') : r.verdict);
  const w = hard.map(worst);
  return { result: w.includes('fail') ? 'fail' : 'pass', partial: w.filter(x => x === 'partial').length };
}

export function main(argv) {
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const stray = [];
  for (let i = 0; i < argv.length; i++) {
    if (VALUES.includes(argv[i])) { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) { console.error(`U: ${argv[i]} 后面要带一个值\n${USAGE}`); return 2; } i++; }
    else if (!FLAGS.includes(argv[i])) stray.push(argv[i]);
  }
  if (stray.length) { console.error(`U: 不认识的参数：${stray.join(' ')}\n${USAGE}`); return 2; }
  const need = ['--image', '--character', '--checklist', '--report'].filter(f => !get(f));
  if (need.length) { console.error(`U: 缺 ${need.join('、')}\n${USAGE}`); return 2; }
  const only = get('--only') || null;
  if (only && !['image', 'blocks', 'all'].includes(only)) { console.error(`U: --only 只能是 image、blocks 或 all\n${USAGE}`); return 2; }
  let bank;
  try { bank = loadBank(); } catch (e) { console.error(`E: 积木库加载失败：${e.message}`); return 3; }
  const read = f => { try { return fs.readFileSync(path.resolve(f), 'utf8'); } catch (e) { console.error(`E: 文件读不出：${f}（${e.message}）`); return null; } };
  const checklist = read(get('--checklist')), report = read(get('--report'));
  if (checklist == null || report == null) return 3;
  let map = {};
  if (get('--map')) {
    const raw = read(get('--map'));
    if (raw == null) return 3;
    try { const j = JSON.parse(raw); map = j[get('--image')] && typeof j[get('--image')] === 'object' ? j[get('--image')] : j; } catch (e) { console.error(`E: --map 不是合法 JSON：${e.message}`); return 3; }
  }
  const imageId = get('--image');
  const items = parseChecklist(checklist);
  if (!items.length) { console.error('E: 清单里没有条款行（应形如「1. [硬] …」）'); return 1; }
  const { events, problems, rows } = buildEvents({ bank, items, report: parseReport(report), imageId, character: get('--character'), model: get('--model') || '_', reviewer: get('--reviewer') || 'R', map, only, ts: new Date().toISOString() });

  const out = [];
  for (const r of rows) out.push(`  第 ${String(r.n).padStart(2)} 条 ${r.hard ? '[硬]' : '[软]'} ${r.label} ${r.name}：${r.verdict}${r.per ? ` → ${r.per.map((v, j) => `款${(r.perAt ? r.perAt[j] : j) + 1} ${v}`).join('／')}` : ''}`);
  const nImage = events.filter(e => e.scope === 'image').length, nBlock = events.length - nImage;
  out.push(`清单 ${items.length} 条${only && only !== 'all' ? `（只取 ${only === 'image' ? '整图级' : '积木级'} ${rows.length} 条）` : ''} → 评审事件 ${events.length} 条：积木级 ${nBlock}、整图级 ${nImage}`);
  const overall = parseReport(report).overall;
  if (rows.length) {
    const implied = impliedOverall(rows);
    out.push(`报告总裁定 ${overall || '（没写）'}；按${only === 'blocks' ? '积木级' : ''}硬条款推算 ${implied.result}${implied.partial ? `（${implied.partial} 条判了 partial，不否决）` : ''}${overall && overall !== implied.result ? '　⚠ 两边不一致，核一下报告' : ''}`);
  }
  console.log(out.join('\n'));
  if (problems.length) { for (const p of problems) console.error(`E: ${p}`); console.error(`E: 共 ${problems.length} 处对不上，一条事件都没出`); return 1; }

  const file = path.resolve(get('--out') || `${get('--report')}.events.jsonl`);
  fs.writeFileSync(file, events.map(e => JSON.stringify(e)).join('\n') + (events.length ? '\n' : ''), 'utf8');
  console.log(`事件文件：${path.relative(process.cwd(), file)}${events.length ? '' : '（空）'}`);
  if (!argv.includes('--write')) return 0;
  const ledgerDir = get('--ledger') ? path.resolve(get('--ledger')) : path.join(WORK, 'ledger');
  // 落账前对一下台账里这张图的配方：评审该挂在已落账的配方上（清单里的积木不在配方里＝草稿与配方不是同一版）
  const found = fs.existsSync(ledgerDir) ? readLedger(ledgerDir).events.filter(e => e.type === 'recipe' && e.imageId === imageId) : [];
  if (!found.length) console.log(`⚠ 台账里没有这张图的配方事件（配方要先经 pick-recipe --record 落账，评审才有配方可挂）`);
  else {
    const inRecipe = new Set(found.flatMap(e => (e.items || []).map(x => x.id)));
    const miss = [...new Set(events.filter(e => e.block).map(e => e.block.id))].filter(id => !inRecipe.has(id));
    if (miss.length) console.log(`⚠ 清单里有、这张图的配方里却没有的积木：${miss.join('、')}（草稿与配方不是同一版？）`);
  }
  const args = [path.join(import.meta.dirname, 'ledger-write.mjs'), '--events', file];
  if (get('--ledger')) args.push('--ledger', ledgerDir);
  if (!events.length) return 0;
  try { process.stdout.write(execFileSync(process.execPath, args, { encoding: 'utf8' }).trim().split(/\r?\n/).slice(-1).join('\n') + '\n'); return 0; }
  catch (e) { process.stderr.write(`${e.stdout || ''}${e.stderr || ''}`); return 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}

#!/usr/bin/env node
// 人物档案校验器（迁移步 3，设计稿第六节）：按 schema/sheet.schema.json 与词表校验 books/<书id>/<人物id>/sheet.json。
// 查骨架必填、词表取值、事实的可信度与出处、blockId／heldBlockId 是否存在且槽位对得上、人物归属。
// 用法：node validate-sheet.mjs [<书id>/<人物id>...] [--all] [--work <dir>] [--json]
//   不带人物参数或带 --all：扫工作区里全部 sheet.json；--work 指工作区根（默认 analysis/立绘成品，测试用）
// 退出码：0 全部通过；1 有错误（或指定的人物没有档案）；2 用法错误；3 环境错误（档案读不到、不是 JSON、库加载失败）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBank, BANK_DIR } from './lib/bank.mjs';
import { SHEET_FILE, validateSheet } from './lib/sheet.mjs';

const USAGE = '用法：node validate-sheet.mjs [<书id>/<人物id>...] [--all] [--work <dir>] [--json]';
const SHEET_SCHEMA = 'sheet.schema.json';
const THIS_FILE = fileURLToPath(import.meta.url);
const WORK = path.resolve(import.meta.dirname);
const BAD_TARGET = /^(?:[a-z0-9]+\/)?[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

function main(argv) {
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const rest = argv.filter((a, i) => a !== '--all' && a !== '--json' && !['--work', '--bank'].includes(a) && !['--work', '--bank'].includes(argv[i - 1]));
  if (rest.some(t => !BAD_TARGET.test(t))) { console.error(`U: 人物参数须为 <书id>/<人物id>：${rest.filter(t => !BAD_TARGET.test(t)).join(' ')}\n${USAGE}`); return 2; }
  const work = path.resolve(get('--work') || WORK);
  let bank;
  try { bank = loadBank(get('--bank') ? path.resolve(get('--bank')) : undefined); } catch (e) { console.error(`E: 库加载失败：${e.message}`); return 3; }
  // 档案骨架是规格不是数据：--bank 指的副本里没有（旧副本）就用仓库里那份
  const sheetSchema = bank.sheetSchema || (() => { try { return JSON.parse(fs.readFileSync(path.join(BANK_DIR, 'schema', SHEET_SCHEMA), 'utf8')); } catch { return undefined; } })();
  if (!sheetSchema) { console.error(`E: 读不到 schema/${SHEET_SCHEMA}`); return 3; }

  // 要查哪些档案：指定的人物，或工作区里全部
  const targets = [];
  if (rest.length) {
    for (const t of rest) {
      const [a, b] = t.split('/');
      const bid = b ? a : null, cid = b || a;
      if (!bid) { console.error(`E: 请写成 <书id>/<人物id>：${t}`); return 2; }
      targets.push({ bid, cid, file: path.join(work, 'books', bid, cid, SHEET_FILE) });
    }
  } else {
    const root = path.join(work, 'books');
    if (fs.existsSync(root)) for (const bid of fs.readdirSync(root).sort()) {
      const d = path.join(root, bid);
      if (!fs.statSync(d).isDirectory()) continue;
      for (const cid of fs.readdirSync(d).sort()) if (fs.existsSync(path.join(d, cid, SHEET_FILE))) targets.push({ bid, cid, file: path.join(d, cid, SHEET_FILE) });
    }
  }

  const rows = [];
  for (const t of targets) {
    if (!fs.existsSync(t.file)) { rows.push({ ...t, status: 'missing', errors: ['档案不存在'], warnings: [] }); continue; }
    let sheet;
    try { sheet = JSON.parse(fs.readFileSync(t.file, 'utf8')); } catch (e) { console.error(`E: ${path.relative(work, t.file)} 读不出来：${e.message}`); return 3; }
    const { errors, warnings } = validateSheet(sheet, { schema: sheetSchema, facets: bank.facets, bank, bid: t.bid, cid: t.cid });
    rows.push({ ...t, status: errors.length ? 'error' : 'ok', errors, warnings });
  }

  if (argv.includes('--json')) {
    console.log(JSON.stringify(rows.map(r => ({ character: `${r.bid}/${r.cid}`, status: r.status, errors: r.errors, warnings: r.warnings })), null, 2));
  } else if (!rows.length) {
    console.log(`=== 人物档案校验 ===\n（${path.relative(WORK, work) || '.'} 下没有 ${SHEET_FILE}）`);
  } else {
    console.log(`=== 人物档案校验（${rows.length} 份）===`);
    for (const r of rows) {
      const tag = r.status === 'ok' ? '✓' : '✗';
      console.log(`${tag} ${r.bid}/${r.cid}${r.status === 'ok' ? '' : r.status === 'missing' ? '（缺档案）' : ''}`);
      for (const e of r.errors) console.log(`    ✗ ${e}`);
      for (const w of r.warnings) console.log(`    ⚠ ${w}`);
    }
  }
  const bad = rows.filter(r => r.status !== 'ok').length;
  if (!argv.includes('--json')) console.log(bad ? `\n✗ ${bad} 份不合规` : '\n✅ 全部通过');
  return bad ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}

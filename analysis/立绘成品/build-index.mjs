#!/usr/bin/env node
// 每书一份紧凑索引（设计稿第八节）：由积木库与台账重建，生成物不手改。算法在 lib/index.mjs。
// 用法：node build-index.mjs [--out <dir>] [--book <书id>] [--ledger <dir>] [--json]
// 默认写到 _tmp/work/index/：<书id>.json 各一份，加一份 _summary.json。索引是生成物，放临时区，要用的时候重建，不进 git；
// 给插件或别的工具用就 --out 指到目标目录。--json 把索引打到 stdout（不写盘）。
// 退出码：0 成功；1 数据错误（某本书出不了索引）；2 用法错误；3 环境错误（积木库、台账读不出，文件写不出）
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadBank } from './lib/bank.mjs';
import { readLedger, collectRecipes } from './lib/ledger.mjs';
import { buildBookIndex, buildSummary, THIN } from './lib/index.mjs';
import { WORK, ROOT } from './lib/layout.mjs';

export const USAGE = `用法：
  node analysis/立绘成品/build-index.mjs [--out <dir>] [--book <书id>] [--ledger <dir>] [--json]

  出每本书一份紧凑索引（查询索引、覆盖度矩阵、共现统计），默认写到 _tmp/work/index/，--out 另指目录；--json 只打到 stdout。`;
const VALUES = ['--out', '--book', '--ledger'];
const FLAGS = ['--json'];
const MARK = n => (n < THIN.min ? '✗' : n < THIN.ok ? '⚠' : '✓');
const GENDER_ZH = { female: '女', male: '男' };

export function main(argv) {
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const has = flag => argv.includes(flag);
  const stray = [];
  for (let i = 0; i < argv.length; i++) {
    if (VALUES.includes(argv[i])) { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) { console.error(`U: ${argv[i]} 后面要带一个值\n${USAGE}`); return 2; } i++; }
    else if (!FLAGS.includes(argv[i])) stray.push(argv[i]);
  }
  if (stray.length) { console.error(`U: 不认识的参数：${stray.join(' ')}\n${USAGE}`); return 2; }
  let bank;
  try { bank = loadBank(); } catch (e) { console.error(`E: 积木库加载失败：${e.message}`); return 3; }
  const ledgerDir = get('--ledger') ? path.resolve(get('--ledger')) : path.join(WORK, 'ledger');
  let ledger;
  try { ledger = readLedger(ledgerDir); } catch (e) { console.error(`E: 台账读不出来：${e.message}`); return 3; }
  const recipes = collectRecipes(ledger.events, { workRoot: WORK });
  const ledgerSeq = ledger.events.length ? Math.max(...ledger.events.map(e => e.seq ?? 0)) : null;
  const books = Object.keys(bank.routing.bookWorlds?.books || {});
  const want = get('--book');
  if (want && !books.includes(want)) { console.error(`E: 没有这本书：${want}（现有：${books.join(' / ')}）`); return 1; }
  const indexes = [];
  for (const book of want ? [want] : books) {
    const ix = buildBookIndex(bank, book, { recipes, ledgerSeq });
    if (ix.error) { console.error(`E: ${book} 出不了索引：${ix.error}`); return 1; }
    indexes.push(ix);
  }
  const summary = buildSummary(bank, indexes, { recipes, ledgerSeq });
  if (has('--json')) { console.log(JSON.stringify(want ? indexes[0] : { summary, books: indexes }, null, 2)); return 0; }
  const outDir = path.resolve(get('--out') || path.join(ROOT, '_tmp', 'work', 'index'));
  try {
    fs.mkdirSync(outDir, { recursive: true });
    for (const ix of indexes) fs.writeFileSync(path.join(outDir, `${ix.book}.json`), JSON.stringify(ix) + '\n', 'utf8');
    fs.writeFileSync(path.join(outDir, '_summary.json'), JSON.stringify(summary, null, 1) + '\n', 'utf8');
  } catch (e) { console.error(`E: 索引写不出：${e.message}`); return 3; }
  const name = id => bank.byId.get(id)?.name || id;
  console.log(`=== 每书索引：${indexes.length} 本 → ${path.relative(process.cwd(), outDir).replace(/\\/g, '/')} ===`);
  console.log(`依据：积木库 ${bank.byId.size - bank.templates.size} 条；台账事件 ${ledger.events.length} 条（seq 到 ${ledgerSeq ?? '—'}）；已落账的配方 ${recipes.length} 份`);
  const thinOf = ix => Object.values(ix.coverage).reduce((n, row) => n + Object.values(row).filter(c => c.n < THIN.min).length, 0);
  for (const ix of indexes) {
    const s = summary.books.find(b => b.book === ix.book);
    const rows = Object.entries(ix.log10Outfits).sort((a, b) => a[1] - b[1]);
    const g = Object.entries(ix.byGender).map(([gender, m]) => `${GENDER_ZH[gender] || gender}不限场景 ${Object.values(m).reduce((n, x) => n + x, 0)}`).join('、');
    console.log(`${ix.title}（${ix.book}）· ${ix.world} · ${ix.styleRef}：可用积木 ${s.blocks} 件（候选 ${s.candidates}；${g}）；严格按场景准入不足 ${THIN.min} 条的槽位 ${thinOf(ix)} 处；不重样套数上限 10^${Math.min(...rows.map(r => r[1]))}～10^${Math.max(...rows.map(r => r[1]))}（最薄的组合：${rows[0][0].replace('|', '·')}）`);
  }
  console.log(`\n薄槽位（严格按场景打标、与引擎同一套准入；共 ${summary.builtFrom.combos} 个「场景×性别」组合。按槽位看哪个槽最常断档，补积木先补排前面的；${MARK(0)} 一半以上组合不足 ${THIN.min} 条　${MARK(THIN.min)} 四分之一以上　${MARK(THIN.ok)} 其余）：`);
  for (const s of summary.thinBySlot) console.log(`  ${MARK(s.thin / s.combos >= 0.5 ? 0 : s.thin / s.combos >= 0.25 ? THIN.min : THIN.ok)} ${s.slot.padEnd(11)} ${String(s.thin).padStart(4)} / ${s.combos} 个组合不足 ${THIN.min} 条（其中 0 条的 ${s.zero} 个）；单组合可选 ${s.min}～${s.max} 条`);
  console.log(`\n共现统计：已落账配方 ${recipes.length} 份，共现对 ${summary.cooccurrence.length} 对${summary.cooccurrence.length ? '（按图数排前 10）' : '（台账里还没有 recipe 事件、meta.json 也没有 recipeIds，等新流程落账后重建）'}`);
  for (const p of summary.cooccurrence.slice(0, 10)) console.log(`  ${name(p.a)}＋${name(p.b)}：同图 ${p.images} 张，其中人工收下 ${p.accepted} 张`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}

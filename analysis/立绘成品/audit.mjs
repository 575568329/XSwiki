// 立绘内容审核（layout v2，2026-12-01 数据结构重设计）：
//   书目目录 ↔ 立绘索引 ↔ 图片文件 ↔ 人物归属 ↔ 盲审判定 ↔ 双副本 ↔ dist 全链一致性 + 临时产物遗留扫描 + 敏感词扫描
// 用法：node audit.mjs（在 sync-data / build / test 全绿之后作为交付前最后一道关）
// 设计：docs/plans/2026-12-01-数据结构重设计-design.md。全部按目录结构核对，不靠人工维护的名单；
//       仅保留两类历史豁免名单：SOP_ERA（B1/B2 历史批次，判定记录在成果台账）与 SUSPENDED（已裁决挂起）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { catalog, bookIds, bookTitle, bookOf, portraitsOf, portraitsFile, charDir, latestReview, readText, exists, readJSON } from './lib/layout.mjs';
import { verifyIds } from '../../analysis/verify-ids.mjs';
import { buildCatalog } from '../../analysis/catalog.mjs';
import { checkChar, loadLock, validateLock } from './check-design.mjs';
import { loadBank } from './lib/bank.mjs';
import { readLedger, healthCheck } from './lib/ledger.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const WORK = path.resolve(import.meta.dirname);
const DATA = path.join(ROOT, 'plugin', 'data');
const PUB = path.join(ROOT, 'plugin-src', 'public', 'data');
const DIST = path.join(ROOT, 'plugin-src', 'dist', 'data');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

const problems = [], warns = [], ok = [];
const bad = t => problems.push(t);

// 0) 书 / 人物 id 校验（格式、书内与跨书唯一、悬空引用、注册表冻结一致性）
{
  const v = verifyIds({ dataDir: DATA });
  for (const w of v.warnings) warns.push('id：' + w);
  for (const e of v.errors) bad('id：' + e);
  ok.push(`id 校验（${v.stats.books} 本书、${v.stats.characters} 人，注册表 analysis/id-lock.json）`);
}

// 1) 书目目录是否过期（大小 / 哈希 / 立绘数以当前文件为准重算）
{
  const disk = readJSON(path.join(DATA, 'books.json'));
  const now = buildCatalog(DATA);
  if (JSON.stringify(disk) !== JSON.stringify(now)) bad('书目目录 books.json 与当前文件不一致（过期）——跑 node analysis/sync-data.mjs');
  ok.push(`书目目录 books.json（${now.books.length} 本书、${now.books.reduce((n, b) => n + b.portraits, 0)} 张立绘）`);
}

// 历史豁免名单
const SOP_ERA = new Set(['jiangchun', 'jianglong', 'liqinghong', 'lijiangqian', 'litongya', 'lizhouwei', 'lixuanxuan', 'liyuanjiao', 'lixizhi', 'lixijun', 'lujiangxian', 'liquewan', 'lixuanfeng', 'chibuzi', 'liuchangdie']);
const SUSPENDED = new Set(['kelaienmoleidi', 'jiadeliya', 'dengenshimisi', 'yadang', 'helabogen', 'badehaier', 'beihailongwang', 'weiyuan', 'xiaoxuner', 'liximing', 'guhuojin', 'zhengqiyujixiezhishen']);
const MANUAL_OK = (() => { try { return new Set(Object.keys(readJSON(path.join(WORK, '人工验收.json')).accepted || {})); } catch { return new Set(); } })();
const IN_FLIGHT = (() => { try { return new Set(readJSON(path.join(WORK, '在途豁免.json'))); } catch { return new Set(); } })();

// verdict 解析：锚定"判定标题行内第一个判定词"；失败则 fallback 取最后出现的判定词（校准复判附录优先）
const verdictOf = last => {
  const m = last.match(/(?:总判定|总裁定|核验结论|判定结果|审查结论|最终判定|整图判定)[\s\S]{0,30}?(?:(?:accept(?:-with-notes)?|reject|pass)\b|收货)|判定\s*[：:]\s*\**\s*(?:accept(?:-with-notes)?|reject|pass)\b|判定\s*[：:]\s*\**\s*收货/i);
  if (m) return m[0];
  const all = [
    ...last.matchAll(/verdict\s*[：:]\s*\**\s*(accept(?:-with-notes)?|reject|pass)\b/gi),
    ...last.matchAll(/\*\*(accept(?:-with-notes)?|reject|pass)\b/gi),
    ...last.matchAll(/"verdict"\s*:\s*"(accept(?:-with-notes)?|reject)"/gi),
  ].map(m => {
    const lineStart = last.lastIndexOf('\n', m.index) + 1;
    const lineEndN = last.indexOf('\n', m.index);
    const line = last.slice(lineStart, lineEndN === -1 ? last.length : lineEndN);
    return { m, line };
  }).sort((x, y) => x.m.index - y.m.index);
  const isCalLine = x => String(x && x.line || '').includes('校准复判') || String(x && x.line || '').includes('校准后');
  const cal = all.filter(x => isCalLine(x));
  if (cal.length) { const mm = cal.at(-1).m; return mm.slice(1).find(x => x) || ''; }
  const onVerdictLine = all.filter(x => /^\s*(?:[-*]\s*)?(?:\*\*)?\s*(?:总判定|总裁定|核验结论|判定结果|审查结论|最终判定|整图判定|verdict)\b/i.test(String(x && x.line || '')));
  if (onVerdictLine.length) { const mm = onVerdictLine.at(-1).m; return mm.slice(1).find(x => x) || ''; }
  if (all.length) { const mm = all.at(-1).m; return mm.slice(1).find(x => x) || ''; }
  return '';
};
const isAccept = v => !!v && !/reject/i.test(v) && /accept|pass|收货/i.test(v);

// 敏感词（句子级否定豁免：禁令列举句合规）
const SENSITIVE = [/血(迹|腥|污|泊)/, /尸(体|斑|骸)/, /獠牙/, /腐(肉|烂)/, /斩首/, /断肢/, /内脏/];
const NEG = /(不|无|禁|没有|非|勿|避免|不许|不得)/;

let totalPortraits = 0, totalChecked = 0;
const seenDirs = new Set();
for (const bid of bookIds) {
  const chars = new Map(bookOf(bid).characters.map(c => [c.id, c]));
  const portraits = portraitsOf(bid);
  for (const [cid, p] of Object.entries(portraits)) {
    totalPortraits++;
    // 2) 归属：立绘索引里的人物必须属于本书
    if (!chars.has(cid)) bad(`立绘索引里的人物不属于本书：${bookTitle[bid]}/${cid}`);
    // 2) 图片双副本
    for (const base of [DATA, PUB]) if (!exists(path.join(base, 'books', bid, 'images', p.file || ''))) bad(`缺立绘副本：${path.relative(ROOT, path.join(base, 'books', bid, 'images', String(p.file)))}`);
    if (!p.prompt) warns.push(`缺提示词（历史批次以台账为准）：${cid}`);
    if (!p.archive) warns.push(`缺着装档案（卡片档案页将为空）：${cid}`);
    // 5) 敏感词扫描（登记进插件的提示词）
    if (p.prompt) for (const sentence of p.prompt.split(/[。；\n]/)) {
      if (NEG.test(sentence)) continue;
      for (const re of SENSITIVE) if (re.test(sentence)) { warns.push(`${cid}.prompt 正面语境含敏感词——人工确认：${sentence.trim().slice(0, 40)}`); break; }
    }
    if (p.prompt && /「[^」]{80,}」/.test(p.prompt)) warns.push(`${cid}.prompt 含超长引号句——人工确认是否原文泄漏`);
    const dir = charDir(bid, cid);
    seenDirs.add(dir);
    // 6) 工作区三件套（工作区是源头）
    if (!exists(path.join(dir, 'prompt.txt'))) warns.push(`工作区缺 prompt.txt（工作区是源头，建议补齐）：books/${bid}/${cid}/`);
    if (!exists(path.join(dir, 'archive.md'))) warns.push(`工作区缺 archive.md（工作区是源头，建议补齐）：books/${bid}/${cid}/`);
    const shared = exists(path.join(dir, 'SHARED.txt'));
    if (!shared && !SOP_ERA.has(cid) && !exists(path.join(dir, 'checklist.md'))) bad(`缺盲审清单：books/${bid}/${cid}/checklist.md`);
    // 3) 过审核对
    if (SOP_ERA.has(cid)) continue;
    const last = latestReview(dir);
    if (!last) { if (!MANUAL_OK.has(cid)) bad(`无盲审记录：books/${bid}/${cid}/reviews/`); continue; }
    const verdict = verdictOf(last.text);
    totalChecked++;
    if (!isAccept(verdict)) {
      if (MANUAL_OK.has(cid)) continue; // 用户人工验收覆盖最终轮否决
      bad(`${cid} 最终盲审非过审（r${last.n}：${String(verdict).replace(/\n/g, ' ').slice(0, 50)}）`);
    }
  }
}
ok.push(`立绘索引核对完成（${totalPortraits} 人，归属 / 双副本 / 盲审判定 ${totalChecked} 人）`);

// 4) 反向核查：工作区里已过审却没入立绘索引的人物
const reverse = [];
if (exists(path.join(WORK, 'books'))) for (const bid of fs.readdirSync(path.join(WORK, 'books'))) {
  if (!bookIds.includes(bid)) { warns.push(`工作区有一本书目里不存在的书：books/${bid}/（书 id 改过？）`); continue; }
  const chars = new Set(bookOf(bid).characters.map(c => c.id));
  const portraits = portraitsOf(bid);
  const root = path.join(WORK, 'books', bid);
  for (const cid of fs.readdirSync(root)) {
    const dir = path.join(root, cid);
    if (!fs.statSync(dir).isDirectory()) continue;
    if (!chars.has(cid)) { warns.push(`工作区人物文件夹不属于本书（id 改过或已删？）：books/${bid}/${cid}/`); continue; }
    if (cid in portraits || SUSPENDED.has(cid) || SOP_ERA.has(cid)) continue;
    const last = latestReview(dir);
    if (last && isAccept(verdictOf(last.text))) {
      if (IN_FLIGHT.has(cid)) { warns.push(`跨会话在途豁免（已过审未入库）：${cid}`); continue; }
      reverse.push(cid);
    }
    // 未入库的人物不应在插件数据里留有图片文件
    for (const base of [DATA, PUB]) if (exists(path.join(base, 'books', bid, 'images', cid + '.webp'))) bad(`未入库却有立绘文件：${path.relative(ROOT, path.join(base, 'books', bid, 'images', cid + '.webp'))}`);
  }
}
for (const cid of reverse) bad(`${cid} 已过审但未入立绘索引（反向核查）——入库：python analysis/立绘成品/ingest-images.py ${cid}`);
// 立绘索引之外的图片文件（孤儿图）
for (const bid of bookIds) {
  for (const base of [DATA, PUB]) {
    const d = path.join(base, 'books', bid, 'images');
    if (!exists(d)) continue;
    const keys = new Set(Object.values(portraitsOf(bid)).map(p => p.file));
    for (const f of fs.readdirSync(d)) if (!keys.has(f)) bad(`立绘索引之外的图片文件：${path.relative(ROOT, path.join(d, f))}`);
  }
}
ok.push('反向核查完成（已过审 → 必须已入立绘索引；未入库 → 不得留有立绘文件）');

// 7) dist 一致性（构建产物）
if (exists(DIST)) {
  const stale = [];
  const cmp = rel => exists(path.join(DIST, rel)) && sha(path.join(DATA, rel)) === sha(path.join(DIST, rel));
  if (!cmp('books.json')) stale.push('books.json');
  let distImages = 0;
  for (const bid of bookIds) {
    for (const rel of [`books/${bid}/book.json`, `books/${bid}/portraits.json`]) if (!cmp(rel)) stale.push(rel);
    const d = path.join(DIST, 'books', bid, 'images');
    if (exists(d)) distImages += fs.readdirSync(d).length;
  }
  if (distImages !== totalPortraits) stale.push(`立绘张数 dist ${distImages} ≠ 源 ${totalPortraits}`);
  if (stale.length) bad(`dist 构建产物与源不一致（${stale.slice(0, 4).join('、')}${stale.length > 4 ? ' …' : ''}）——先 node analysis/sync-data.mjs 再 vite build`);
  ok.push(`dist 一致性校验完成（${distImages} 张立绘）`);
} else warns.push('未找到 plugin-src/dist/data（尚未构建）');

// 8) 临时产物越界扫描（SKILL 规则 35：临时文件只准住仓库根 _tmp/，整目录可删、主线不得依赖）
const TMP = path.join(ROOT, '_tmp');
if (!exists(path.join(TMP, 'README.md'))) bad('_tmp/README.md 缺失（临时区规则说明，规则 35）');
try { execFileSync('git', ['check-ignore', '-q', '_tmp/README.md'], { cwd: ROOT }); ok.push('_tmp/ 已被 .gitignore 覆盖'); }
catch { bad('_tmp/ 未被 gitignore——临时文件会混进提交，检查 .gitignore'); }
const TMP_SKIP = new Set(['.git', 'node_modules', '.venv', '__pycache__', 'dist', 'tools', 'reference-xianzu-wiki', '.claude', '.test-plugin',
  'raw', 'raw-baike', 'text', 'repo', '生图', 'media', 'public', '_tmp']); // 第三方 / 原文 / 构建产物 / 临时根本身
const TMP_DIR = /^_|tmp|temp|probe|scratch/i;                   // 目录名
const TMP_FILE = /^_|^\.tmp|\.tmp$|\.bak$|\.orig$|\.rej$|~$/i; // 文件名
const TMP_ALLOW = new Set([ // 正当内容里名字撞上规则的例外（逐条写明理由）
]);
const stray = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name), r = path.relative(ROOT, p).replace(/\\/g, '/');
    if (e.isDirectory()) { if (TMP_SKIP.has(e.name)) continue; if (TMP_DIR.test(e.name) && !TMP_ALLOW.has(r)) stray.push(r + '/'); walk(p); }
    else if (TMP_FILE.test(e.name) && !TMP_ALLOW.has(r)) stray.push(r);
  }
})(ROOT);
for (const s of stray) warns.push(`临时产物越界：${s}（规则 35：搬进 _tmp/）`);
if (!stray.length) ok.push('临时产物全在 _tmp/（仓库其余位置无越界）');
// 成品目录根只放清单内的长期工具与台账：人物相关进 books/<书id>/<人物id>/，其余进 _tmp/
const WORK_ROOT_OK = new Set(['audit.mjs', 'gen-batch.mjs', 'ingest-images.py', 'check-design.mjs', 'pick-recipe.mjs', 'lib', 'books', 'style-ref.json', '人工验收.json', '在途豁免.json', '成果台账.md',
  'ser-bank.mjs', 'validate-bank.mjs', 'query-bank.mjs', 'export-legacy.mjs', 'ledger-write.mjs', 'ledger',   // 积木库步 1 新工具与台账目录（设计稿第十一节）
  'validate-sheet.mjs',                                                             // 人物档案校验器（迁移步 3，设计稿第六节；引擎与新入口在 lib/）
  'ledger-status.mjs', 'build-index.mjs',                                           // 台账状态与体检（第七节）、每书索引生成器（第八节；索引产物在 _tmp/）
  'review-events.mjs', 'ledger-attribute.mjs',                                      // 盲审报告→评审事件、归因规则→归因事件（第七节常设流程，2026-12-05；事件文件留底在 _tmp/）
  'compare-engines.mjs',                                                           // 新旧引擎并行对比（迁移步 4；产物在 _tmp/，差异台账在 docs/）
  'legacy']);                                                                      // 冻结件（迁移步 5 切换）：旧抽取器 v2.1 与说明，只给新旧对比与统一自测复跑旧配方用
for (const e of fs.readdirSync(WORK)) if (!WORK_ROOT_OK.has(e)) warns.push(`成品目录根多了清单外的条目：${e}（规则 35：临时物进 _tmp/；长期工具先登记进 audit §8 的 WORK_ROOT_OK）`);
{
  const um = path.join(TMP, 'work', '待处置');
  if (exists(um)) { const n = fs.readdirSync(um, { recursive: true }).filter(f => fs.statSync(path.join(um, f)).isFile()).length; if (n) warns.push(`_tmp/work/待处置/ 里有 ${n} 个归属不了的文件待人工处置`); }
  if (IN_FLIGHT.size) warns.push(`在途豁免 ${IN_FLIGHT.size} 人（入库后应清空）：${[...IN_FLIGHT].join(',')}`);
}

// 9) 书目设计语言机器闸（SKILL 规则 42）：按新流程（清单已有「书目辨识度」条款）建档的人物，提示词与清单必须过 check-design
{
  const lock = loadLock();
  const v = validateLock(lock || {});
  for (const e of v.errors) bad('设计锁：' + e);
  for (const w of v.warnings) warns.push('设计锁：' + w);
  if (!v.errors.length) {
    const fails = [];
    for (const bid of Object.keys(lock.books)) {
      const d = path.join(WORK, 'books', bid);
      if (!exists(d)) continue;
      for (const cid of fs.readdirSync(d)) {
        const p = path.join(d, cid, 'prompt.txt'), k = readText(path.join(d, cid, 'checklist.md'));
        if (!exists(p) || !k || !/\[硬\][^\n]*书目辨识度/.test(k)) continue;   // 只管新流程建档的；旧库按用户口径「先不管」
        const r = checkChar(bid, cid, lock);
        if (!r.pass) fails.push(r);
      }
    }
    for (const r of fails) warns.push(`设计闸未过 ${r.bid}/${r.cid}：${r.problems.join('；')}`);
    ok.push(`书目设计语言机器闸（新流程建档者逐人核对，未过 ${fails.length}；全库普查：node analysis/立绘成品/check-design.mjs --all）`);
  }
}

// 10) 评审台账体检（积木库设计稿第七节「全库体检」里属于台账的部分）：行损坏、seq、孤儿引用、降级先归因确认、转正先满足口径、
//     本体与台账对账（rev、status）、成套状态联动与成套／潮流包骨架、探索配额对账。对账逻辑在 lib/ledger.mjs，与 ledger-status --check 同一份。
{
  const bank = loadBank();
  const h = healthCheck(readLedger(path.join(WORK, 'ledger')), { bank, quota: bank.compatibility?.exploration?.unverifiedPerImage ?? 1 });
  for (const e of h.errors) bad('台账：' + e);
  for (const w of h.warnings) warns.push('台账：' + w);
  if (!h.errors.length) ok.push(`评审台账体检（事件 ${h.stats.events} 条、积木 ${h.stats.blocks} 件、成套 ${h.stats.ensembles} 套、潮流包 ${h.stats.trends} 包、配方 ${h.stats.recipesChecked} 份对账无误；全库普查：node analysis/立绘成品/ledger-status.mjs --check）`);
}

// 汇总
console.log('=== 内容审核报告 ===');
for (const o of ok) console.log('✓ ' + o);
if (warns.length) { console.log(`\n⚠ 人工复核项 ${warns.length}：`); for (const w of warns) console.log('  ⚠ ' + w); }
if (problems.length) { console.log(`\n✗ 阻断问题 ${problems.length}：`); for (const p of problems) console.log('  ✗ ' + p); process.exitCode = 1; }
else console.log('\n✅ 无阻断问题' + (warns.length ? `（含 ${warns.length} 项人工复核）` : ''));

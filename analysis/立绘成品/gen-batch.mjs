#!/usr/bin/env node
// 批量生成驱动（layout v2，2026-12-01 数据结构重设计）：
//   读 books/<书id>/<人物id>/prompt.txt → gen-portrait.mjs i2i（按书垫图）→ 自动去水印
// 用法：node gen-batch.mjs [--scene <场景slug>] [--ref <画风编号>] <人物id | 书id/人物id> ...
//   产物：analysis/立绘成品/books/<书id>/<人物id>/candidate.jpg；上一版自动归档到同目录 candidates/<时间戳>-<场景>.jpg
//   --scene：写进该人物 meta.json 的场景名，对其后的所有人物生效，直到下一个 --scene；不给则沿用 meta.json 里原有的
//   --ref  ：临时换垫图（测某本书的候选画风用；正式映射在 style-ref.json，一书一张）
// 对照模式（环境变量）：CMP_REF=<参考图绝对路径> [CMP_TAG=FE-048] [CMP_PROMPT=<换壳后的提示词文件>]
//   → 输出 <人物目录>/compare/<CMP_TAG>.jpg（对照图只落这里，不会顶替 candidate.jpg，更不会进插件数据）
//   局部改绘也走这里：CMP_REF=<某张合格成图的副本> + CMP_PROMPT=<编辑指令文件>（POSES §十）。底稿先复制到 _tmp/work/<任务>/，
//   不要直接指 compare/ 里的文件；参考图缓存统一落 _tmp/work/_refcache/。多图输入（图一人物穿图二服装）用 gen-portrait.mjs i2i --ref … --ref …
// 人物 id 全库唯一（analysis/verify-ids.mjs 保证）；参数带书 id 前缀时会核对归属，给错了直接报错不出图。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseTarget, charDir, styleRefOf, readText, readJSON } from './lib/layout.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const GEN = path.join(ROOT, 'skills', 'dbst', 'scripts', 'gen-portrait.mjs');
const STYLE_DIR = path.join(ROOT, 'tools', 'handraw-style', 'images', 'individual');
const BRIDGE = process.env.DOUBAO2API_BASE || 'http://127.0.0.1:9090';

const usage = () => console.error('用法: node gen-batch.mjs [--scene <场景slug>] [--ref <画风编号>] [--model <模型名|legacy>] <人物id | 书id/人物id> ...');
const argv = process.argv.slice(2);
const DEFAULT_MODEL = 'Seedream 5.0 Flash';
let scene = null, refOverride = null, modelOverride = process.env.CMP_MODEL || DEFAULT_MODEL;
const targets = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--scene') { const v = argv[++i]; if (!v || v.startsWith('--')) { console.error('✗ --scene 后面要跟场景名'); process.exit(1); } scene = v; }
  else if (a === '--ref') { const v = argv[++i]; if (!v || !/^(FE|FH|FD)-\d{3}$/.test(v)) { console.error('✗ --ref 后面要跟画风编号，如 FE-014'); process.exit(1); } refOverride = v; }
  else if (a === '--model') { const v = argv[++i]; if (!v || v.startsWith('--')) { console.error('✗ --model 后面要跟模型名，如 "Seedream 5.0 Flash" / "Seedream 5.5" / legacy'); process.exit(1); } modelOverride = v === 'legacy' ? null : v; }
  else if (a === '-h' || a === '--help') { usage(); process.exit(0); }
  else targets.push({ arg: a, scene });
}
if (modelOverride === 'legacy') modelOverride = null;
if (!targets.length) { usage(); process.exit(1); }

const resolveRef = code => {
  const file = path.join(STYLE_DIR, code.slice(0, 2), `${code}.webp`);
  if (!fs.existsSync(file)) { console.error(`✗ 风格库里没有 ${code}：${file}`); process.exit(1); }
  return { code, file };
};

// 批量前当场探桥：桥没起来时别让每个 id 白白失败两次（2026-12-01 教训：端口无监听、日志无报错 = 进程被结束，不是限流）
try {
  const r = await fetch(BRIDGE + '/auth/status', { signal: AbortSignal.timeout(5000) });
  const j = await r.json();
  if (!j.logged_in || !j.is_ready_flag) { console.error('✗ 豆包桥未就绪（未登录）：浏览器打开 http://127.0.0.1:9090/admin 扫码登录'); process.exit(2); }
  console.log(`豆包桥就绪（${BRIDGE}）｜Node ${process.version}`);
} catch (e) {
  console.error(`✗ 豆包桥无响应（${BRIDGE}）。启动：cd tools/doubao2api && .venv/Scripts/python.exe -m doubao2api`); process.exit(2);
}

// 对照模式
const CMP = process.env.CMP_REF ? {
  ref: path.resolve(process.env.CMP_REF),
  tag: process.env.CMP_TAG || path.basename(process.env.CMP_REF, '.webp'),
  prompt: process.env.CMP_PROMPT ? path.resolve(process.env.CMP_PROMPT) : null,
} : null;
if (CMP && !fs.existsSync(CMP.ref)) { console.error(`✗ CMP_REF 不存在：${CMP.ref}`); process.exit(1); }

const stamp = d => new Date(d).toISOString().replace(/[-:T]/g, '').slice(0, 14);
let ok = 0;
for (const t of targets) {
  const parsed = parseTarget(t.arg);
  if (parsed.error) { console.error(`✗ ${parsed.error}`); continue; }
  const { cid, bid } = parsed;
  const dir = charDir(bid, cid);
  const metaFile = path.join(dir, 'meta.json');
  const meta = readJSON(metaFile) || { book: bid, name: cid };
  if (t.scene) meta.scene = t.scene;

  const promptFile = (CMP && CMP.prompt) || path.join(dir, 'prompt.txt');
  const prompt = readText(promptFile);
  if (!prompt) { console.error(`✗ 缺提示词：${path.relative(ROOT, path.join(dir, 'prompt.txt'))}`); continue; }

  // 输出位置：普通模式 → 人物目录 / candidate.jpg；对照模式 → 人物目录 / compare / <tag>.jpg
  const outDir = CMP ? path.join(dir, 'compare') : dir;
  fs.mkdirSync(outDir, { recursive: true });
  const outBase = path.join(outDir, CMP ? CMP.tag : 'candidate');
  const out = outBase + '_nowm.jpg';                // gen-portrait 的落盘名，生成后改成下面这个稳定文件名
  const final = path.join(outDir, CMP ? `${CMP.tag}.jpg` : 'candidate.jpg');
  if (fs.existsSync(out)) fs.rmSync(out);           // 上次中途失败留下的半成品
  if (fs.existsSync(final)) {                       // 旧图归档（候选归档首先是用户挑图的工作台，定稿入库时才清）
    const archDir = CMP ? path.join(outDir, '_old') : path.join(dir, 'candidates');
    fs.mkdirSync(archDir, { recursive: true });
    const name = `${stamp(fs.statSync(final).mtimeMs)}-${CMP ? CMP.tag : (meta.scene || 'candidate')}.jpg`;
    fs.renameSync(final, path.join(archDir, name));
    console.log(`[${cid}] 旧图已归档 → ${path.relative(ROOT, path.join(archDir, name))}`);
  }

  const ref = CMP ? { code: CMP.tag, file: CMP.ref } : refOverride ? resolveRef(refOverride) : styleRefOf(bid);
  if (!ref.file || !fs.existsSync(ref.file)) { console.error(`✗ [${cid}] 垫图文件不存在：${ref.file || ref.code}`); continue; }
  const label = `${cid}｜${meta.name || ''}｜${meta.scene || ''}｜垫图 ${ref.code}${modelOverride ? `｜模型 ${modelOverride}` : ''}${CMP ? '｜对照' : ''}`;
  console.log(`\n===== ${label} =====`);
  const t0 = Date.now();
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const classifyFail = sec => sec >= 20 ? '慢失败(≥20s，疑似内容过滤拒答)' : sec <= 10 ? '快失败(≤10s，疑似上游瞬时限流)' : '失败';
  const genArgs = [GEN, 'i2i', '--ref', ref.file, '--prompt', prompt, '--out', outBase];
  if (modelOverride) genArgs.push('--model', modelOverride);
  const run = () => execFileSync('node', genArgs, { stdio: 'inherit', timeout: 200000 });
  try {
    run();
  } catch (e) {
    const dt1 = Math.round((Date.now() - t0) / 1000);
    console.error(`[${cid}] 第一次${classifyFail(dt1)}（${dt1}s）：${e.status || ''}，${dt1 <= 10 ? '退避 3s 后' : ''}重试一次`);
    if (dt1 <= 10) await sleep(3000);
    const t1 = Date.now();
    try {
      run();
    } catch (e2) {
      const dt2 = Math.round((Date.now() - t1) / 1000);
      const hint = (dt1 >= 20 && dt2 >= 20) ? ' → 连续两次慢失败，按 POSES §七.6 降敏重写 1 次后再试' : '';
      console.error(`[${cid}] 重试仍${classifyFail(dt2)}（${dt2}s），跳过${hint}：${String(e2.message).slice(0, 200)}`);
      continue;
    }
  }
  for (const raw of [outBase + '.raw.png', outBase + '.raw_nowm.jpg']) if (fs.existsSync(raw)) fs.rmSync(raw);
  fs.renameSync(out, final);
  if (!CMP) {
    meta.updated = new Date().toISOString().slice(0, 19);
    fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1) + '\n');
  }
  ok++;
  console.log(`[${cid}] 完成，用时 ${Math.round((Date.now() - t0) / 1000)}s → ${path.relative(ROOT, final)}（${(fs.statSync(final).size / 1024).toFixed(0)}KB）`);
}
console.log(`\n完成 ${ok}/${targets.length}`);
process.exitCode = ok === targets.length ? 0 : 1;

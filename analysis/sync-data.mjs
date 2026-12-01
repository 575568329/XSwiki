// 数据同步（layout v2，2026-12-01 数据结构重设计）：plugin/data（唯一编辑源）→ plugin-src/public/data（dev 预览 + vite 构建源）
// 设计：docs/plans/2026-12-01-数据结构重设计-design.md §五
// 用法：node analysis/sync-data.mjs   （改完 plugin/data 后跑一次；随后自动调用 gen-manifest.mjs 生成 server/data）
// 做三件事：①校验书/人物 id（有问题就中止，不把撞车、脏 id 带进分发层）②重算书目目录 books.json ③增量同步（只复制新增或内容变化的文件）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyIds } from './verify-ids.mjs';
import { writeCatalog } from './catalog.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(__dirname, '..', 'plugin', 'data');
const PUB = path.join(__dirname, '..', 'plugin-src', 'public', 'data');

if (!fs.existsSync(path.join(SRC, 'books'))) { console.error(`✗ ${SRC} 不是 v2 布局（缺 books/）——先跑 python analysis/migrate-layout-v2.py`); process.exit(1); }

// ① id 校验：error 即中止
const v = verifyIds({ dataDir: SRC });
for (const w of v.warnings) console.log('  ⚠ ' + w);
if (v.errors.length) { for (const e of v.errors) console.error('  ✗ ' + e); console.error('✗ id 校验未通过，已中止同步'); process.exit(1); }

// ② 书目目录重算（大小 / 哈希 / 立绘数以当前文件为准）
const cat = writeCatalog(SRC);
console.log(`→ books.json（${cat.books.length} 本书，${cat.books.reduce((n, b) => n + b.portraits, 0)} 张立绘）`);

// ③ 增量同步：大小相同再比内容哈希，相同则跳过
const walk = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(path.join(dir, e.name), `${base}${e.name}/`) : [`${base}${e.name}`]);
const srcFiles = ['books.json', ...walk(path.join(SRC, 'books')).map(f => `books/${f}`)];
const sha = f => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
let copied = 0, bytes = 0;
const t0 = Date.now();
for (const rel of srcFiles) {
  const a = path.join(SRC, rel), b = path.join(PUB, rel);
  const sa = fs.statSync(a);
  if (fs.existsSync(b) && fs.statSync(b).size === sa.size && sha(a) === sha(b)) continue;
  fs.mkdirSync(path.dirname(b), { recursive: true });
  fs.copyFileSync(a, b);
  copied++; bytes += sa.size;
}
// 目标里多余的文件清掉（含 v1 平铺遗留的 <书id>.json、images.json、prompts.json、archives.json、images/）
const srcSet = new Set(srcFiles);
let removed = 0;
const rmExtra = (dir, base = '') => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = `${base}${e.name}`;
    if (e.isDirectory()) {
      if (!srcFiles.some(f => f.startsWith(rel + '/'))) { fs.rmSync(path.join(dir, e.name), { recursive: true, force: true }); removed++; }
      else rmExtra(path.join(dir, e.name), rel + '/');
    } else if (!srcSet.has(rel)) { fs.unlinkSync(path.join(dir, e.name)); removed++; }
  }
};
if (fs.existsSync(PUB)) rmExtra(PUB);
console.log(`→ public/data/：复制 ${copied} 个文件（${(bytes / 1048576).toFixed(1)}MB），其余 ${srcFiles.length - copied} 个未变已跳过，清理多余 ${removed} 项，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// 服务端包 + manifest（sha256）
const r = spawnSync(process.argv[0], [path.join(__dirname, 'gen-manifest.mjs')], { stdio: 'inherit' });
process.exitCode = r.status;

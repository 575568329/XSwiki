// 插件资产同步：plugin/（编辑源，四件套）→ plugin-src/dist/（发版包）+ plugin-src/public/（dev）
// 同步项：preload.js / plugin.json / config.json / logo.png（数据副本由 analysis/sync-data.mjs 负责）
// 反向补齐：dist/index.html（vite 产物）→ plugin/，保证 plugin/ 目录可直接被 uTools 开发者工具加载
// 用法: 先 vite build 再 node analysis/sync-plugin.mjs（顺序反了 plugin/ 会缺新 index.html）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = path.join(ROOT, 'plugin');
const DIST = path.join(ROOT, 'plugin-src', 'dist');
const DESTS = [DIST, path.join(ROOT, 'plugin-src', 'public')];
const FILES = ['preload.js', 'plugin.json', 'config.json', 'logo.png'];

let fail = 0;
for (const dest of DESTS) {
  for (const f of FILES) {
    const from = path.join(SRC, f);
    const to = path.join(dest, f);
    if (!fs.existsSync(from)) { console.error('✗ 缺少编辑源', from); fail++; continue; }
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(from, to);
    const ok = fs.readFileSync(from).equals(fs.readFileSync(to));
    console.log(`${ok ? '✓' : '✗'} ${path.relative(ROOT, to)}`);
    if (!ok) fail++;
  }
}
// index.html 是唯一"构建产物回填"：源在 plugin-src/src（vite build 生成 dist/index.html）
const distIdx = path.join(DIST, 'index.html');
if (fs.existsSync(distIdx)) {
  fs.copyFileSync(distIdx, path.join(SRC, 'index.html'));
  console.log('✓ plugin/index.html（回填自 dist 构建产物）');
} else {
  console.error('✗ plugin-src/dist/index.html 不存在——先 vite build 再跑本脚本'); fail++;
}
if (fail) { console.error(`${fail} 项同步失败`); process.exit(1); }
console.log('插件资产同步完成');

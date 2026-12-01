// 生成服务端数据包（layout v2，2026-12-01 数据结构重设计）：plugin/data 书目 → server/data/ + manifest.json(sha256)
// 设计：docs/plans/2026-12-01-数据结构重设计-design.md §五
// server/data 放：books.json（书目目录）、books/<书id>/book.json（人物库）、manifest.json。
// 立绘与 portraits.json 不上热更新服务器（维持「立绘不参与热更新」的既有裁决，docs/发版清单.md §二.45）。
// 用法：由 analysis/sync-data.mjs 自动调用；也可单独跑 node analysis/gen-manifest.mjs，然后把整个 server/ 目录拷到服务器。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(__dirname, '..', 'plugin', 'data');
const DST = path.join(__dirname, '..', 'server', 'data');

const catFile = path.join(SRC, 'books.json');
if (!fs.existsSync(path.join(SRC, 'books')) || !fs.existsSync(catFile)) { console.error('✗ plugin/data 不是 v2 布局或缺 books.json——先跑 node analysis/sync-data.mjs'); process.exit(1); }
const cat = JSON.parse(fs.readFileSync(catFile, 'utf8'));

// server/data 是纯生成物（.gitignore 已排除）：整体重建，避免旧版平铺文件残留
fs.rmSync(DST, { recursive: true, force: true });
fs.mkdirSync(DST, { recursive: true });

const books = [];
for (const b of cat.books) {
  const from = path.join(SRC, 'books', b.id, 'book.json');
  const to = path.join(DST, 'books', b.id, 'book.json');
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  const buf = fs.readFileSync(to);
  books.push({
    id: b.id, file: `books/${b.id}/book.json`, title: b.title,
    version: String(b.updatedAt || '1').replace(/\D/g, '').slice(0, 8) || 1,
    size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  });
  console.log(`+ books/${b.id}/book.json (${(buf.length / 1024).toFixed(0)}KB) ${books.at(-1).sha256.slice(0, 12)}…`);
}
fs.copyFileSync(catFile, path.join(DST, 'books.json'));
const manifest = { version: Date.now(), layout: 2, books };
fs.writeFileSync(path.join(DST, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(`\nmanifest.json: layout 2, ${books.length} 本书, version=${manifest.version}`);
console.log(`输出: ${DST}（部署时整个 server/ 目录拷到服务器，node serve.mjs）`);

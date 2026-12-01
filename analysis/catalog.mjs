// 书目目录（plugin/data/books.json）生成：数据层 layout v2 的唯一入口清单
// 设计：docs/plans/2026-12-01-数据结构重设计-design.md §三
// 目录是插件书架唯一读取的文件（约 20KB）：每本书的头部信息 + 相对路径 + 内置文件大小/哈希 + 立绘数。
// 被 analysis/sync-data.mjs、analysis/gen-manifest.mjs、迁移脚本共用，保证三处算出来的目录一致。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// 从一本书的 JSON 里抽出书架需要的头部信息（preload 热更新下载后写缓存目录时也用同一套字段）
export function headerOf(j, extra = {}) {
  return {
    id: j.id, title: j.title || j.id, author: j.author || '', summary: j.summary || '',
    chapterCount: j.chapterCount || 0, theme: j.theme || '', sigil: j.sigil || '', familyLabel: j.familyLabel || '',
    updatedAt: j.updatedAt || '', factions: j.factions || [], generations: j.generations || [],
    stats: { total: (j.characters || []).length, tiers: (j.stats && j.stats.tiers) || {} },
    ...extra,
  };
}

// 目录顺序：沿用已有 books.json 的顺序（新书追加在后）；首次迁移时沿用旧 index.json 的顺序；都没有则按文件名排序
function bookOrder(dataDir, ids) {
  const prev = path.join(dataDir, 'books.json');
  if (fs.existsSync(prev)) { try { return readJSON(prev).books.map(b => b.id); } catch {} }
  const idx = path.join(dataDir, 'index.json');
  if (fs.existsSync(idx)) { try { return readJSON(idx).map(p => path.basename(p, '.json')); } catch {} }
  return [...ids].sort();
}

export function buildCatalog(dataDir) {
  const dir = path.join(dataDir, 'books');
  const present = fs.existsSync(dir) ? fs.readdirSync(dir).filter(d => fs.existsSync(path.join(dir, d, 'book.json'))) : [];
  const order = bookOrder(dataDir, present);
  const books = [];
  for (const id of [...new Set([...order.filter(i => present.includes(i)), ...present.sort()])]) {
    const file = path.join(dir, id, 'book.json');
    const buf = fs.readFileSync(file);
    const j = JSON.parse(buf.toString('utf8'));
    const pf = path.join(dir, id, 'portraits.json');
    const portraits = fs.existsSync(pf) ? Object.keys(readJSON(pf)).length : 0;
    books.push(headerOf(j, {
      file: `books/${id}/book.json`, portraits,
      size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    }));
  }
  return { layout: 2, books };
}

export function writeCatalog(dataDir) {
  const cat = buildCatalog(dataDir);
  fs.writeFileSync(path.join(dataDir, 'books.json'), JSON.stringify(cat));
  return cat;
}

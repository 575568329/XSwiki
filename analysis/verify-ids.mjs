#!/usr/bin/env node
// 书 / 人物 id 校验与冻结注册表（数据结构重设计步骤 A，2026-12-01）
// 设计：docs/plans/2026-12-01-数据结构重设计-design.md §二
//
// 规则：
//   书 id   ^[a-z][a-z0-9]*$                      人物 id  ^[a-z][a-z0-9]*(-[a-z0-9]+)*$（纯 ASCII 小写）
//   人物 id 一书内唯一（主约束）；跨书唯一（次级守卫，平铺场景不产生歧义）
//   书内 relationships[].id 必须指向本书人物
//   注册表 analysis/id-lock.json 冻结每个 (书, 人物 id) → 姓名：id 一经分配不得消失、不得换人（error）；姓名变化需人工确认（warn）
//   同一人拆成两条目、认定后并掉一条的，记在注册表的 merged（书 id → 旧 id → { into, name }）：这是唯一允许冻结 id 消失的方式；
//   并进的目标必须还在、并掉的 id 不得再出现（都是 error）。并并走 node analysis/merge-dup-characters.mjs，别手删
// 用法：
//   node analysis/verify-ids.mjs            校验（有问题时退出码 1）
//   node analysis/verify-ids.mjs --lock     把新出现的书 / 人物写进注册表（只增不改），然后校验
// 接入点：npm test（tests/id-lock.test.mjs）、analysis/立绘成品/audit.mjs、每次 build-<book>.mjs 重建书目之后。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(ROOT, 'plugin', 'data');
export const LOCK_FILE = path.join(ROOT, 'analysis', 'id-lock.json');
export const BOOK_ID_RE = /^[a-z][a-z0-9]*$/;
export const CHAR_ID_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// 兼容两种布局：v2（books/<书id>/book.json，目录来自 books.json 或直接扫目录）与 v1（顶层 <书id>.json，清单 index.json）
export function listBooks(dataDir = DATA_DIR) {
  const out = [];
  const v2 = path.join(dataDir, 'books');
  if (fs.existsSync(v2) && fs.statSync(v2).isDirectory()) {
    let order = [];
    const cat = path.join(dataDir, 'books.json');
    if (fs.existsSync(cat)) { try { order = readJSON(cat).books.map(b => b.id); } catch {} }
    const ids = new Set([...order, ...fs.readdirSync(v2).filter(d => fs.existsSync(path.join(v2, d, 'book.json')))]);
    for (const id of ids) {
      const f = path.join(v2, id, 'book.json');
      if (fs.existsSync(f)) out.push({ file: f, book: readJSON(f) });
    }
    return out;
  }
  const idxFile = path.join(dataDir, 'index.json');
  const files = fs.existsSync(idxFile) ? readJSON(idxFile).map(p => path.basename(p)) : fs.readdirSync(dataDir).filter(f => f.endsWith('.json'));
  for (const f of files) {
    const p = path.join(dataDir, f);
    try { const b = readJSON(p); if (b && b.id && Array.isArray(b.characters)) out.push({ file: p, book: b }); } catch {}
  }
  return out;
}

export function verifyIds({ dataDir = DATA_DIR, lockFile = LOCK_FILE } = {}) {
  const errors = [], warnings = [];
  const bad = m => errors.push(m);
  const books = listBooks(dataDir);
  if (!books.length) bad('未找到任何书目');
  const byBook = new Map();          // 书id → Map(人物id → 姓名)
  const seenBook = new Map();        // 书id → 出现次数（同名书文件）
  for (const { book } of books) {
    if (!BOOK_ID_RE.test(book.id)) bad(`书 id 不合规：${book.id}`);
    seenBook.set(book.id, (seenBook.get(book.id) || 0) + 1);
    const m = new Map();
    for (const c of book.characters) {
      if (!CHAR_ID_RE.test(String(c.id))) bad(`人物 id 不合规（须纯 ASCII 小写）：${book.id}/${c.id}（${c.name}）`);
      if (m.has(c.id)) bad(`书内人物 id 重复：${book.id}/${c.id}（${m.get(c.id)} 与 ${c.name}）`);
      m.set(c.id, c.name);
    }
    byBook.set(book.id, m);
  }
  for (const [id, n] of seenBook) if (n > 1) bad(`书 id 重复出现：${id} ×${n}`);
  for (const { book } of books) {
    const local = byBook.get(book.id);
    for (const c of book.characters) for (const r of (c.relationships || [])) {
      if (r && r.id && !local.has(r.id)) bad(`悬空关系引用：${book.id}/${c.id} → ${r.id}`);
    }
  }
  // 跨书重复（次级守卫）
  const owner = new Map();
  for (const [bid, m] of byBook) for (const cid of m.keys()) {
    if (!owner.has(cid)) owner.set(cid, []);
    owner.get(cid).push(bid);
  }
  for (const [cid, bs] of owner) if (bs.length > 1) bad(`跨书人物 id 撞车：${cid} → ${bs.join('/')}（修法：node analysis/resolve-id-collisions.mjs）`);

  // 注册表冻结一致性
  let lock = { version: 1, books: {}, chars: {} };
  if (fs.existsSync(lockFile)) { try { lock = readJSON(lockFile); } catch (e) { bad(`注册表解析失败：${e.message}`); } }
  lock.books = lock.books || {}; lock.chars = lock.chars || {}; lock.merged = lock.merged || {};
  for (const [bid, rec] of Object.entries(lock.books)) {
    if (!byBook.has(bid)) { bad(`注册表里的书已不存在：${bid}（${rec.title || ''}）`); continue; }
    const cur = byBook.get(bid);
    for (const [cid, name] of Object.entries(lock.chars[bid] || {})) {
      if (!cur.has(cid)) bad(`冻结的人物 id 已消失：${bid}/${cid}（原 ${name}）——重建数据时不得删改已冻结 id；认定是同一人要并掉的走 node analysis/merge-dup-characters.mjs`);
      else if (cur.get(cid) !== name) warnings.push(`冻结人物的姓名变化：${bid}/${cid} ${name} → ${cur.get(cid)}（人工确认是否同一人）`);
    }
  }
  // 归并账：并进别人的 id 不再要求存在，但目标必须在、这个 id 自己不得再回来
  for (const [bid, m] of Object.entries(lock.merged)) {
    const cur = byBook.get(bid);
    if (!cur) continue;                                     // 书没了，上面已经报过
    for (const [cid, rec] of Object.entries(m || {})) {
      const into = typeof rec === 'string' ? rec : rec && rec.into;
      if (!cur.has(into)) bad(`归并的目标已不存在：${bid}/${cid} → ${into}`);
      else if (cur.has(cid)) bad(`已并入 ${into} 的 id 又出现了：${bid}/${cid}（${cur.get(cid)}）`);
    }
  }
  // 构建下一版注册表（只增不改；归并账原样带上）
  const today = new Date().toISOString().slice(0, 10);
  const next = { version: 1, books: {}, chars: {}, merged: lock.merged };
  for (const bid of [...byBook.keys()].sort()) {
    next.books[bid] = lock.books[bid] || { title: books.find(b => b.book.id === bid).book.title || bid, lockedAt: today };
    const chars = {};
    for (const cid of [...byBook.get(bid).keys()].sort()) chars[cid] = (lock.chars[bid] || {})[cid] ?? byBook.get(bid).get(cid);
    next.chars[bid] = chars;
  }
  for (const bid of Object.keys(lock.books)) if (!byBook.has(bid)) { next.books[bid] = lock.books[bid]; next.chars[bid] = lock.chars[bid] || {}; } // 消失的书保留在表里以便报错，不静默丢弃
  const unlocked = [];
  for (const [bid, m] of byBook) for (const [cid] of m) if (!(lock.chars[bid] || {})[cid]) unlocked.push(`${bid}/${cid}`);
  if (unlocked.length) warnings.push(`未冻结的人物 ${unlocked.length} 个（跑 node analysis/verify-ids.mjs --lock 冻结）`);
  return { errors, warnings, stats: { books: byBook.size, characters: [...byBook.values()].reduce((n, m) => n + m.size, 0), unlocked: unlocked.length }, nextLock: next };
}

export function lockIds({ dataDir = DATA_DIR, lockFile = LOCK_FILE } = {}) {
  const r = verifyIds({ dataDir, lockFile });
  if (r.errors.length) throw new Error('有 error，不写注册表：\n' + r.errors.join('\n'));
  fs.writeFileSync(lockFile, JSON.stringify(r.nextLock, null, 1) + '\n');
  return r;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const quiet = process.argv.includes('--quiet');
  let r;
  if (process.argv.includes('--lock')) {
    lockIds();
    r = verifyIds();                                   // 写入后重验，报告的是当前状态
    if (!quiet) console.log(`✓ 注册表已更新 → ${path.relative(ROOT, LOCK_FILE)}`);
  } else r = verifyIds();
  if (!quiet) {
    console.log(`id 校验：${r.stats.books} 本书、${r.stats.characters} 人`);
    for (const w of r.warnings) console.log('  ⚠ ' + w);
    for (const e of r.errors) console.log('  ✗ ' + e);
  }
  if (r.errors.length) { if (!quiet) console.log(`✗ ${r.errors.length} 项 error`); process.exitCode = 1; }
  else if (!quiet) console.log('✓ 无 error');
}

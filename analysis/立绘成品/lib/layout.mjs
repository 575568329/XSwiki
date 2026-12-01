// 立绘管线共用层（layout v2，2026-12-01 数据结构重设计）：人物归属解析 / 目录定位 / 每本书的垫图
// 被 gen-batch.mjs、audit.mjs 共用。设计：docs/plans/2026-12-01-数据结构重设计-design.md §二 §六
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHAR_ID_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const HERE = path.dirname(fileURLToPath(import.meta.url));                 // analysis/立绘成品/lib
export const WORK = path.resolve(HERE, '..');                               // analysis/立绘成品（工作区根）
export const ROOT = path.resolve(WORK, '..', '..');
export const DATA = path.join(ROOT, 'plugin', 'data');
export const STYLE_DIR = path.join(ROOT, 'tools', 'handraw-style', 'images', 'individual');
const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const exists = f => fs.existsSync(f);

// 书目目录（plugin/data/books.json）
export const catalog = (() => { try { return readJSON(path.join(DATA, 'books.json')); } catch { return { layout: 2, books: [] }; } })();
export const bookIds = catalog.books.map(b => b.id);
export const bookTitle = Object.fromEntries(catalog.books.map(b => [b.id, b.title]));

// 人物归属：人物 id → 书 id（全库唯一；撞车由 analysis/verify-ids.mjs 拦截）
let owner = null;
export function ownerOf(cid) {
  if (!owner) {
    owner = new Map();
    for (const id of bookIds) {
      const f = path.join(DATA, 'books', id, 'book.json');
      if (!exists(f)) continue;
      for (const c of readJSON(f).characters) owner.set(c.id, id);
    }
  }
  return owner.get(cid) || null;
}

// 解析命令行里的人物参数："<人物id>" 或 "<书id>/<人物id>"；写明了书就对不上就报错（防止给别的书出图）
export function parseTarget(arg) {
  const m = /^(?:([a-z0-9]+)\/)?([a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/.exec(arg);
  if (!m) return { error: `格式不合规（须为纯 ASCII 小写的人物 id，可带书 id 前缀）：${arg}` };
  const [, wantBook, cid] = m;
  const bid = ownerOf(cid);
  if (!bid) return { error: `人物不在任何书目里：${cid}（书目重建后新增的人物先跑 node analysis/verify-ids.mjs --lock）`, cid };
  if (wantBook && wantBook !== bid) return { error: `人物归属不符：${cid} 属于 ${bookTitle[bid]}（${bid}），不是 ${wantBook}`, cid, bid };
  return { cid, bid };
}

export const charDir = (bid, cid) => path.join(WORK, 'books', bid, cid);

// 一本书一张垫图：analysis/立绘成品/style-ref.json { "<书id>": "FE-013" }
const DEFAULT_REF = { wojiazaileshenmixuemianban: 'FD-012', guimizhizhu: 'FH-040', limingzhijian: 'FH-040' };
export function styleRefOf(bid) {
  let custom = {};
  try { custom = readJSON(path.join(WORK, 'style-ref.json')); } catch {}
  const code = custom[bid] || DEFAULT_REF[bid] || 'FE-013';
  const fam = code.slice(0, 2);
  const file = path.join(STYLE_DIR, fam, `${code}.webp`);
  return { code, file, ok: exists(file) };
}

// 该书立绘索引 portraits.json
export const portraitsFile = bid => path.join(DATA, 'books', bid, 'portraits.json');
export function portraitsOf(bid) { try { return readJSON(portraitsFile(bid)); } catch { return {}; } }
export function bookOf(bid) { return readJSON(path.join(DATA, 'books', bid, 'book.json')); }

// 该人物最新的正式盲审轮：reviews/r<N>[-后缀].md。带后缀的（r1-calibrated / r1-patched / r3-calibrated…）
// 是同号轮的「后继轮」（校准复判 / 打补丁后复审），按 +0.5 排在同号原判之后——同一轮两份报告时，以后继轮为准。
export function latestReview(dir) {
  const rd = path.join(dir, 'reviews');
  if (!exists(rd)) return null;
  const files = fs.readdirSync(rd).map(f => ({ f, m: /^r(\d+)(-[a-z]+)?\.md$/.exec(f) })).filter(x => x.m)
    .map(x => ({ ...x, k: Number(x.m[1]) + (x.m[2] ? 0.5 : 0) }))
    .sort((a, b) => a.k - b.k || a.f.localeCompare(b.f));
  if (!files.length) return null;
  const file = path.join(rd, files.at(-1).f);
  return { n: Math.floor(files.at(-1).k), file, text: fs.readFileSync(file, 'utf8') };
}

export const readText = f => exists(f) ? fs.readFileSync(f, 'utf8') : null;
export { fs, path, exists, readJSON };

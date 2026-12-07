// preload 数据层 v2 冒烟测试（2026-12-01 数据结构重设计）：真实数据 + 隔离缓存目录，直接驱动 window.services
// 守护三件事：①书架只读书目目录、按书惰性取数；②立绘归属的唯一键是 (书 id, 人物 id)，跨书不串；
//            ③热更新清单 v2（按书 id 记账、落 books/<书id>/book.json、书目目录随之更新、兼容旧版清单）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nwiki-preload-data-'));
process.env.NOVEL_WIKI_CACHE = path.join(TMP, 'cache');           // 隔离：热更新落盘不碰真实 ~/.utools-novel-characters
fs.writeFileSync(path.join(TMP, 'config.json'), JSON.stringify({ dataServer: 'http://data.mock' }));
globalThis.window = globalThis;

// preload 以 __dirname/data 为内置数据目录：用目录联接指向真实 plugin/data（不复制 85MB）
fs.symlinkSync(path.join(ROOT, 'plugin', 'data'), path.join(TMP, 'data'), 'junction');
fs.copyFileSync(path.join(ROOT, 'plugin', 'preload.js'), path.join(TMP, 'preload.cjs'));
const realFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('unexpected fetch'); };   // 读取阶段不得有任何网络请求
createRequire(import.meta.url)(path.join(TMP, 'preload.cjs'));
const S = globalThis.services;

const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', 'data', 'books.json'), 'utf8'));
const totalPortraits = cat.books.reduce((n, b) => n + b.portraits, 0);
const xjCatPortraits = cat.books.find(b => b.id === 'xuanjianxianzu').portraits;

test('书架只读书目目录：书目数、立绘数与 books.json 一致', () => {
  const books = S.getBooks();
  assert.equal(books.length, cat.books.length);
  assert.deepEqual(books.map(b => b.id), cat.books.map(b => b.id), '书架顺序应与目录一致');
  assert.equal(books.reduce((n, b) => n + b.portraits, 0), totalPortraits);
  const xj = books.find(b => b.id === 'xuanjianxianzu');
  assert.equal(xj.stats.total, 735, "2026-12-07 并掉任氏、窦氏与 64 位同人异名条目后是 735");
  assert.equal(Object.values(xj.stats.tiers).reduce((a, b) => a + b, 0), 735, "书架上的分层计数相加应等于人数");
  assert.equal(xj.portraits, xjCatPortraits);
  assert.ok(xj.portraits >= 226);
  assert.ok(Array.isArray(xj.factions) && xj.factions.length > 0 && Array.isArray(xj.generations));
});

test('按书取数：体系页 / 全量人物 / 搜索都只经该书 book.json', () => {
  assert.equal(S.getMeta('xuanjianxianzu').systemPage.version, 2);
  assert.ok(S.getMeta('xuanjianxianzu').factions.length >= 10);
  assert.equal(S.allCharacters('zhetian').length, 107);
  const hits = S.search('doupocangqiong', '纳兰嫣然');
  assert.ok(hits.length >= 1 && hits[0].name === '纳兰嫣然');
  // 不存在的书：返回空而不抛错
  assert.deepEqual(S.search('no-such-book', 'x'), []);
  assert.deepEqual(S.allCharacters('no-such-book'), []);
  assert.equal(S.getCharacter('no-such-book', 'x'), null);
});

test('立绘的唯一键是 (书 id, 人物 id)：路径落在该书目录，换一本书就取不到', () => {
  const w = S.getCharacter('xuanjianxianzu', 'wangquwan');
  assert.equal(w.portrait, 'data/books/xuanjianxianzu/images/wangquwan.webp');
  assert.ok(typeof w.promptText === 'string' && w.promptText.length > 100);
  assert.ok(typeof w.archiveText === 'string' && w.archiveText.includes('王渠绾'));
  assert.ok(w.referrers === undefined || Array.isArray(w.referrers));
  // 同一个人物 id 放到另一本书的上下文里 → 这本书没有这个人 → null，绝不会串到玄鉴的立绘
  assert.equal(S.getCharacter('zhetian', 'wangquwan'), null);
  // 没有立绘的人物：不带 portrait / promptText / archiveText
  const none = S.getCharacter('xuanjianxianzu', 'licheng-canque');
  assert.ok(none && none.tier === 2);
  assert.ok(!none.portrait && !none.promptText && !none.archiveText);
  // 今天修过的撞车：斗破·苏千 suqian 有立绘；诡秘·苏茜已改号 suqian2，没有立绘
  const sq = S.getCharacter('doupocangqiong', 'suqian');
  assert.equal(sq.portrait, 'data/books/doupocangqiong/images/suqian.webp');
  assert.ok(!S.getCharacter('guimizhizhu', 'suqian2').portrait);
  assert.ok(!S.getCharacter('guimizhizhu', 'suqian'), '诡秘里不应再有 suqian 这个人物');
  // 清洗后的 id 能正常取到
  assert.ok(S.getCharacter('xuanjianxianzu', 'nvxiao').portrait, 'nvxiao 应有立绘');
  assert.ok(S.getCharacter('xuanjianxianzu', 'luozangmulv').portrait, 'luozangmulv 应有立绘');
});

test('热更新清单 v2：内置即最新的书只记账；新增的书落 books/<书id>/book.json 并出现在书架上；重复检查不重复下载', async () => {
  const buf = fs.readFileSync(path.join(ROOT, 'plugin', 'data', 'books', 'zhetian', 'book.json'));
  const sha = b => crypto.createHash('sha256').update(b).digest('hex');
  const newBook = Buffer.from(JSON.stringify({ id: 'newbook', title: '测试新书', updatedAt: '2026-12-01', characters: [{ id: 'zhujue', name: '主角', tier: 1, aliases: [], mentions: 9, pinyin: 'zhujue', oneLinerSafe: '', relationships: [], evidence: [], timeline: [] }], factions: [], generations: [] }));
  const manifest = { version: 42, layout: 2, books: [
    { id: 'zhetian', file: 'books/zhetian/book.json', title: '遮天', version: '20261024', size: buf.length, sha256: sha(buf) },   // 与内置一致 → 只记账
    { id: 'newbook', file: 'books/newbook/book.json', title: '测试新书', version: '20261201', size: newBook.length, sha256: sha(newBook) },
  ] };
  const fetched = [];
  globalThis.fetch = async (url, opt) => {
    const u = String(url);
    fetched.push(u);
    const body = u.endsWith('/manifest.json') ? Buffer.from(JSON.stringify(manifest)) : u.includes('/books/newbook/') ? newBook : u.includes('/books/zhetian/') ? buf : null;
    if (!body) return { status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
    return { status: 200, headers: { get: () => 'etag-1' }, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
  };
  try {
    const r1 = await S.checkUpdates(true);
    assert.deepEqual(r1.added, ['测试新书']);
    assert.deepEqual(r1.changed, []);
    assert.equal(r1.version, 42);
    assert.ok(fetched.some(u => u.includes('/manifest.json')), '应取清单');
    assert.ok(fetched.some(u => u.includes('/books/newbook/book.json')), '应下载新书');
    assert.ok(!fetched.some(u => u.includes('/books/zhetian/')), '内置即最新的书不应下载');
    // 落盘位置：缓存目录/books/<书id>/book.json；目录覆盖文件随之更新
    assert.ok(fs.existsSync(path.join(TMP, 'cache', 'books', 'newbook', 'book.json')));
    const over = JSON.parse(fs.readFileSync(path.join(TMP, 'cache', 'books.json'), 'utf8'));
    assert.equal(over.books.find(b => b.id === 'newbook').title, '测试新书');
    // 书架上出现新书，且能按书取数；原有书不受影响
    const ids = S.getBooks().map(b => b.id);
    assert.equal(ids.length, cat.books.length + 1);
    assert.ok(ids.includes('newbook'));
    assert.equal(S.getCharacter('newbook', 'zhujue').name, '主角');
    assert.equal(S.getBooks().find(b => b.id === 'xuanjianxianzu').portraits, xjCatPortraits, '原有书的立绘数不应被头部覆盖冲掉');
    // 再查一次：已记账，不再下载
    fetched.length = 0;
    const r2 = await S.checkUpdates(true);
    assert.equal(r2.updated, false);
    assert.deepEqual(fetched, ['http://data.mock/manifest.json']);
  } finally { globalThis.fetch = realFetch; }
});

test('热更新兼容旧版清单（file 形如 <书id>.json）：按返回 JSON 的 id 归位到 books/<书id>/book.json', async () => {
  const body = Buffer.from(JSON.stringify({ id: 'newbook', title: '测试新书·改', updatedAt: '2026-12-02', characters: [{ id: 'zhujue', name: '主角', tier: 1, aliases: [], mentions: 9, pinyin: 'zhujue', oneLinerSafe: '', relationships: [], evidence: [], timeline: [] }], factions: [], generations: [] }));
  globalThis.fetch = async url => {
    const m = url.endsWith('/manifest.json');
    const b = m ? Buffer.from(JSON.stringify({ version: 43, books: [{ id: 'newbook', file: 'newbook.json', title: '测试新书·改', version: '20261202', size: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') }] })) : body;
    return { status: 200, headers: { get: () => null }, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
  };
  try {
    const r = await S.checkUpdates(true);
    assert.deepEqual(r.changed, ['测试新书·改']);
    assert.equal(S.getBooks().find(b => b.id === 'newbook').title, '测试新书·改');
    assert.equal(JSON.parse(fs.readFileSync(path.join(TMP, 'cache', 'books', 'newbook', 'book.json'), 'utf8')).title, '测试新书·改');
    assert.ok(!fs.existsSync(path.join(TMP, 'cache', 'newbook.json')), '不应再落到缓存目录根上的平铺文件');
  } finally { globalThis.fetch = realFetch; }
});

test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

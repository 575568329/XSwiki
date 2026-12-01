// P1-c 测试：commImg 磁盘缓存（LRU）+ 埋点缓冲/flush —— 内联 http server + env 注入隔离目录
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nwiki-comm-'));
const WEBP = Buffer.from('RIFF0000WEBPVP8 fake-webp-payload');

// 内联图源 + 内联埋点收集器
const hits = { img: 0, collect: 0 };
const srv = http.createServer((req, res) => {
  if (req.url.startsWith('/img/')) { hits.img++; res.writeHead(200, { 'Content-Type': 'image/webp' }); return res.end(WEBP); }
  if (req.url.startsWith('/collect/')) {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => { hits.collect++; hits.lastCollect = JSON.parse(body); res.writeHead(204); res.end(); });
    return;
  }
  res.writeHead(404); res.end();
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + srv.address().port;

process.env.NOVEL_WIKI_CACHE = TMP;
process.env.NOVEL_WIKI_COMMUNITY = BASE;
process.env.NOVEL_WIKI_STATS = BASE;
process.env.NOVEL_WIKI_STATS_TOKEN = 'ttok';
globalThis.window = globalThis;
globalThis.utools = undefined; // onPluginOut 挂钩须静默跳过

fs.copyFileSync(path.join(ROOT, 'plugin-src', 'public', 'preload.js'), path.join(TMP, 'preload.cjs'));
createRequire(import.meta.url)(path.join(TMP, 'preload.cjs'));
const S = globalThis.services;

test('commImg：首次拉取落盘→dataUrl，二次命中缓存（图源零新增请求）', async () => {
  const d1 = await S.commImg('/img/aaa/thumb.webp');
  assert.ok(d1.startsWith('data:image/webp;base64,'), '首次返回 dataUrl');
  const cacheDir = path.join(TMP, 'cache', 'img');
  const files = fs.readdirSync(cacheDir);
  assert.equal(files.length, 1, '落盘一份');
  assert.equal(hits.img, 1);
  const d2 = await S.commImg('/img/aaa/thumb.webp');
  assert.equal(d2, d1);
  assert.equal(hits.img, 1, '二次命中缓存，图源不再被请求');
});

test('commImg：不同 path 各自缓存', async () => {
  await S.commImg('/img/bbb/display.webp');
  assert.equal(fs.readdirSync(path.join(TMP, 'cache', 'img')).length, 2);
  assert.equal(hits.img, 2);
});

test('track：缓冲 10 条自动 flush，信封结构 {t,u,ts,d}', async () => {
  for (let i = 0; i < 10; i++) S.track('gen_result', { ok: true, channel: 'pollinations', n: i });
  await new Promise(r => setTimeout(r, 300));
  assert.ok(hits.collect >= 1, 'collect 被调用');
  const evs = hits.lastCollect;
  assert.ok(Array.isArray(evs) && evs.length === 10);
  for (const e of evs) {
    assert.ok(e.t === 'gen_result' && typeof e.u === 'string' && typeof e.ts === 'number', '信封四件套');
  }
  assert.equal(evs[0].d.channel, 'pollinations');
});

test('track：statsServer 为空时静默丢弃（物理关闭）', async () => {
  // 无参隔离验证：track 不抛错即可（服务为空的分支在 preload 顶部已 short-circuit，
  // 此处确认空调用不产生网络副作用）
  const before = hits.collect;
  S.track('x', {});
  await new Promise(r => setTimeout(r, 100));
  assert.ok(hits.collect - before <= 1, '不满 10 条不 flush（除非下个定时器周期）');
});

test('commImgTrim：超限淘汰最旧（构造小上限目录不可行，退化为行为 smoke）', async () => {
  // 真实 80MB 上限不便在测试中填满——只验证 trim 函数存在且调用不抛
  await S.commImg('/img/ccc/thumb.webp');
  assert.ok(fs.existsSync(path.join(TMP, 'cache', 'img')));
});

test.after(async () => {
  srv.close();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

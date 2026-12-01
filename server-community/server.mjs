// 立绘社区服务 :8400 —— docs/立绘中心与社区方案.md §四(API)/§五(图片管线与频控)/§七(人工审核)
// 运行: ADMIN_TOKEN=xxx node server.mjs   （部署规范同 aliyun-ops：run.cmd 守护 + schtasks 自启）
// 依赖: sharp（图片重编码两档）+ node:sqlite（实验性 API，v22 内置）
// 协议: 上传为 JSON base64（原方案 multipart 改为 JSON，避免手写 multipart 解析边界 bug；r5 修订）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';

const PORT = +(process.env.PORT || 8400);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MEDIA = path.join(ROOT, 'media');
const DB_FILE = path.join(ROOT, 'community.db');
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
if (!ADMIN_TOKEN) { console.error('缺少 ADMIN_TOKEN 环境变量'); process.exit(1); }

// 印章枚举（§6.9，服务端校验合法集）/ 打回与举报原因枚举（§7.3/§7.4）
const STAMPS = ['妙', '绝', '贴', '泪', '燃', '笑'];
const REJECT_CODES = ['content', 'offchar', 'quality', 'rights', 'other'];
const REPORT_CODES = ['porn', 'violence', 'illegal', 'impersonation', 'other'];
const OFF_RE = /^off-[a-z0-9]+-[a-z0-9-]+$/; // 官方虚拟条目（r4：官方立绘点赞/落印复用本表，无 artworks 行）

// ---- SQLite ----
fs.mkdirSync(MEDIA, { recursive: true });
const db = new DatabaseSync(DB_FILE);
db.exec(`
CREATE TABLE IF NOT EXISTS artworks (
  id TEXT PRIMARY KEY, book_id TEXT NOT NULL, cid TEXT NOT NULL,
  uid TEXT NOT NULL, nickname TEXT NOT NULL, nickname_type TEXT NOT NULL,
  title TEXT DEFAULT '', prompt TEXT DEFAULT '', model TEXT DEFAULT '', ratio TEXT DEFAULT '2:3',
  likes INTEGER DEFAULT 0, reactions TEXT DEFAULT '{}',
  status TEXT DEFAULT 'pending', reject_code TEXT, reject_note TEXT,
  ip TEXT, created_at INTEGER, reviewed_at INTEGER, removed INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_aw_char ON artworks(book_id, cid, status, removed);
CREATE TABLE IF NOT EXISTS likes  (artwork_id TEXT, uid TEXT, created_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS idx_like ON likes(artwork_id, uid);
CREATE TABLE IF NOT EXISTS reacts (artwork_id TEXT, uid TEXT, code TEXT, created_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS idx_react ON reacts(artwork_id, uid, code);
CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, artwork_id TEXT, uid TEXT,
  code TEXT, created_at INTEGER, handled INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS bans (uid TEXT PRIMARY KEY, reason TEXT, created_at INTEGER);
`);
const q = (sql, ...p) => db.prepare(sql).all(...p);
const q1 = (sql, ...p) => db.prepare(sql).get(...p);
const ex = (sql, ...p) => db.prepare(sql).run(...p);

// ---- 留痕（§7.4：审核/下架/封禁操作 ≥6 个月）----
function audit(action, detail) {
  try {
    fs.appendFileSync(path.join(ROOT, 'audits.log'), JSON.stringify({ ts: Date.now(), action, ...detail }) + '\n');
  } catch {}
}

// ---- 频控（内存滑动窗口，§5.4；重启即清零，够用）----
const win = new Map();
function allow(key, cap, windowMs) {
  const now = Date.now();
  const arr = (win.get(key) || []).filter(t => now - t < windowMs);
  if (arr.length >= cap) { win.set(key, arr); return false; }
  arr.push(now);
  if (win.size > 5000) for (const [k, v] of win) { if (!v.some(t => now - t < 864e5)) win.delete(k); }
  win.set(key, arr);
  return true;
}
const dayKey = k => new Date().toISOString().slice(0, 10) + '|' + k;
const dayCnt = new Map();
function dayAllow(key, cap) {
  const k = dayKey(key);
  const n = dayCnt.get(k) || 0;
  if (n >= cap) return false;
  dayCnt.set(k, n + 1);
  if (dayCnt.size > 20000) for (const [x] of dayCnt) if (x < dayKey('')) dayCnt.delete(x);
  return true;
}

// ---- 图片管线（§5.1 两档：thumb 300×400 cover ≤30KB / display 1024 contain ≤150KB；重编码剥元数据）----
async function processImage(buf) {
  const meta = await sharp(buf).metadata();
  if (!meta.width || meta.width < 64 || meta.height < 64) throw new Error('bad-image');
  const thumb = await sharp(buf).rotate().resize(300, 400, { fit: 'cover' }).webp({ quality: 75 }).toBuffer();
  const display = await sharp(buf).rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  return { thumb, display };
}
const nid = () => crypto.randomBytes(9).toString('base64url'); // 12 字符 url 安全

// ---- 响应 ----
function send(res, code, obj, extra = {}) {
  let body = JSON.stringify(obj);
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', ...extra };
  if (body.length > 1024) { body = zlib.gzipSync(body); h['Content-Encoding'] = 'gzip'; }
  res.writeHead(code, h); res.end(body);
}
const ok = (res, data) => send(res, 200, { ok: true, data });
const err = (res, code, msg, extra = {}) => send(res, code, { ok: false, error: { code: code, msg } }, extra);

function readBody(req, limit = 13e6) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > limit) { reject(new Error('too-large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
const banned = uid => !!q1('SELECT uid FROM bans WHERE uid=?', uid);

function reactionsOf(artworkId, uid) {
  const rows = q('SELECT code, COUNT(*) n FROM reacts WHERE artwork_id=? GROUP BY code ORDER BY n DESC', artworkId);
  const mine = uid ? q('SELECT code FROM reacts WHERE artwork_id=? AND uid=?', artworkId, uid).map(r => r.code) : [];
  return { reactions: Object.fromEntries(rows.map(r => [r.code, r.n])), myReacts: mine };
}

// ---- 上传（JSON base64）----
async function handleUpload(req, res, ip) {
  const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
  const m = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(body.imgDataUrl || '');
  const meta = body.meta || {};
  const uid = clean(meta.uid, 64), bookId = clean(meta.bookId, 40), cid = clean(meta.cid, 60);
  if (!m || !uid || !bookId || !cid) return err(res, 422, '参数缺失');
  if (banned(uid)) return err(res, 403, '账号已被禁用');
  if (!dayAllow('u:' + uid, 10) || !dayAllow('ui:' + ip, 30)) return err(res, 429, '上传频率超限', { 'Retry-After': '3600' });
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch { return err(res, 422, '图片解码失败'); }
  if (!buf.length || buf.length > 8 * 1024 * 1024) return err(res, 422, '图片大小超限');
  let processed;
  try { processed = await processImage(buf); } catch { return err(res, 422, '图片校验失败'); }
  const id = nid();
  fs.writeFileSync(path.join(MEDIA, id + '_thumb.webp'), processed.thumb);
  fs.writeFileSync(path.join(MEDIA, id + '_display.webp'), processed.display);
  const nicknameType = meta.nicknameType === 'utools' ? 'utools' : 'anonymous';
  const nickname = nicknameType === 'utools' ? clean(meta.nickname, 20) : ('书友_' + crypto.randomBytes(2).toString('hex'));
  ex(`INSERT INTO artworks (id, book_id, cid, uid, nickname, nickname_type, title, prompt, model, ratio, ip, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, bookId, cid, uid, nickname, nicknameType,
    clean(meta.title, 50), clean(meta.prompt, 2000), clean(meta.model, 60), meta.ratio === '1:1' ? '1:1' : '2:3', ip, Date.now());
  audit('upload', { id, uid, bookId, cid, ip, thumbKB: Math.round(processed.thumb.length / 1024), displayKB: Math.round(processed.display.length / 1024) });
  ok(res, { id });
}

// ---- 列表（只出 pass；sort=hot|new；§6.9 排序只看 likes）----
function handleList(res, u, ip) {
  if (!allow('a:' + ip, 60, 60000)) return err(res, 429, '请求过快', { 'Retry-After': '10' });
  const bookId = clean(u.searchParams.get('bookId'), 40), cid = clean(u.searchParams.get('cid'), 60);
  if (!bookId || !cid) return err(res, 422, '参数缺失');
  const sort = u.searchParams.get('sort') === 'new' ? 'created_at DESC' : 'likes DESC, created_at DESC';
  const page = Math.max(1, +u.searchParams.get('page') || 1);
  const size = Math.min(24, Math.max(1, +u.searchParams.get('size') || 12));
  const uid = clean(u.searchParams.get('uid'), 64) || '';
  const rows = q(`SELECT id,title,nickname,likes,ratio,reactions FROM artworks
    WHERE book_id=? AND cid=? AND status='pass' AND removed=0 ORDER BY ${sort} LIMIT ? OFFSET ?`, bookId, cid, size, (page - 1) * size);
  const total = q1(`SELECT COUNT(*) n FROM artworks WHERE book_id=? AND cid=? AND status='pass' AND removed=0`, bookId, cid).n;
  const likedSet = new Set(uid ? q('SELECT artwork_id FROM likes WHERE uid=?', uid).map(r => r.artwork_id) : []);
  const mineMap = new Map(uid ? q('SELECT artwork_id, code FROM reacts WHERE uid=?', uid).map(r => [r.artwork_id, r.code]) : []);
  ok(res, {
    total, page, hasMore: page * size < total,
    items: rows.map(r => ({
      id: r.id, title: r.title, nickname: r.nickname, likes: r.likes, ratio: r.ratio,
      thumbUrl: `/img/${r.id}/thumb.webp`, displayUrl: `/img/${r.id}/display.webp`,
      liked: likedSet.has(r.id),
      myStamp: mineMap.get(r.id) || null,
      reactions: JSON.parse(r.reactions || '{}'),
    })),
  });
}

// ---- 点赞 / 落印（兼容 off-* 虚拟条目）----
function validTarget(id) {
  if (OFF_RE.test(id)) return true;
  return !!q1('SELECT id FROM artworks WHERE id=? AND removed=0', id);
}
async function handleEngage(req, res, u, kind, on, ip) {
  if (!allow('e:' + ip, 60, 60000)) return err(res, 429, '请求过快', { 'Retry-After': '10' });
  const id = clean(u.pathname.split('/')[4], 40);
  if (!validTarget(id)) return err(res, 404, '作品不存在');
  const body = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}');
  const uid = clean(body.uid, 64);
  if (!uid) return err(res, 422, '缺少 uid');
  if (banned(uid)) return err(res, 403, '账号已被禁用');
  if (kind === 'like') {
    if (on) {
      try { ex('INSERT INTO likes (artwork_id, uid, created_at) VALUES (?,?,?)', id, uid, Date.now()); } catch { return ok(res, { likes: countLikes(id) }); }
      if (!OFF_RE.test(id)) ex('UPDATE artworks SET likes=likes+1 WHERE id=?', id);
    } else {
      ex('DELETE FROM likes WHERE artwork_id=? AND uid=?', id, uid);
      if (!OFF_RE.test(id)) ex('UPDATE artworks SET likes=MAX(0,likes-1) WHERE id=?', id);
    }
    const liked = !!q1('SELECT 1 x FROM likes WHERE artwork_id=? AND uid=?', id, uid);
    return ok(res, { likes: countLikes(id), liked });
  }
  // react
  const code = clean(body.code, 2);
  if (!STAMPS.includes(code)) return err(res, 422, '非法印章');
  if (on) { try { ex('INSERT INTO reacts (artwork_id, uid, code, created_at) VALUES (?,?,?,?)', id, uid, code, Date.now()); } catch {} }
  else ex('DELETE FROM reacts WHERE artwork_id=? AND uid=? AND code=?', id, uid, code);
  if (!OFF_RE.test(id)) {
    const agg = Object.fromEntries(q('SELECT code, COUNT(*) n FROM reacts WHERE artwork_id=? GROUP BY code', id).map(r => [r.code, r.n]));
    ex('UPDATE artworks SET reactions=? WHERE id=?', JSON.stringify(agg), id);
  }
  ok(res, reactionsOf(id, uid));
}
function countLikes(id) {
  if (OFF_RE.test(id)) return q1('SELECT COUNT(*) n FROM likes WHERE artwork_id=?', id).n;
  return (q1('SELECT likes n FROM artworks WHERE id=?', id) || {}).n || 0;
}

// ---- 举报（作品转 pending 复核，§7.1）----
async function handleReport(req, res, ip) {
  if (!allow('r:' + ip, 10, 60000)) return err(res, 429, '请求过快', { 'Retry-After': '60' });
  const body = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}');
  const id = clean(body.artworkId, 40), uid = clean(body.uid, 64), code = clean(body.code, 20);
  if (!id || !uid || !REPORT_CODES.includes(code)) return err(res, 422, '参数缺失');
  const aw = q1('SELECT id, status FROM artworks WHERE id=? AND removed=0', id);
  if (!aw) return err(res, 404, '作品不存在');
  ex('INSERT INTO reports (artwork_id, uid, code, created_at) VALUES (?,?,?,?)', id, uid, code, Date.now());
  if (aw.status === 'pass') ex(`UPDATE artworks SET status='pending' WHERE id=?`, id); // 重新人工复核
  audit('report', { id, uid, code });
  ok(res, { done: true });
}

// ---- 我的分享状态 ----
function handleMine(res, u) {
  const ids = (u.searchParams.get('ids') || '').split(',').map(x => clean(x, 40)).filter(Boolean).slice(0, 50);
  if (!ids.length) return ok(res, { items: [] });
  const ph = ids.map(() => '?').join(',');
  const rows = q(`SELECT id, status, reject_code, reject_note, likes, removed FROM artworks WHERE id IN (${ph})`, ...ids);
  ok(res, { items: rows });
}

// ---- 本人删除 ----
async function handleDelete(req, res, u) {
  const id = clean(u.pathname.split('/')[4], 40);
  const body = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}');
  const uid = clean(body.uid, 64);
  const aw = q1('SELECT id, uid FROM artworks WHERE id=? AND removed=0', id);
  if (!aw) return err(res, 404, '作品不存在');
  if (aw.uid !== uid) return err(res, 403, '仅上传者本人可删除');
  ex('UPDATE artworks SET removed=1 WHERE id=?', id);
  audit('self-remove', { id, uid });
  ok(res, { done: true });
}

// ---- 官方立绘聚合（r4 虚拟条目）----
function handleOfficial(res, u) {
  const bookId = clean(u.pathname.split('/')[4], 40), cid = clean(u.pathname.split('/')[5], 60);
  if (!bookId || !cid || !OFF_RE.test(`off-${bookId}-${cid}`)) return err(res, 422, '参数非法');
  const id = `off-${bookId}-${cid}`;
  const uid = clean(u.searchParams.get('uid'), 64) || '';
  ok(res, { id, likes: countLikes(id), liked: uid ? !!q1('SELECT 1 x FROM likes WHERE artwork_id=? AND uid=?', id, uid) : false, ...reactionsOf(id, uid) });
}

// ---- 管理接口（Bearer ADMIN_TOKEN）----
async function handleAdmin(req, res, u, ip) {
  if (req.headers.authorization !== 'Bearer ' + ADMIN_TOKEN) return err(res, 401, 'token 无效');
  const seg = u.pathname.split('/').slice(4); // /api/v1/admin/<...> → 去掉 ['','api','v1','admin']
  const body0 = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}');
  if (req.method === 'GET' && seg[0] === 'pending') {
    const rows = q(`SELECT a.*, (SELECT COUNT(*) FROM reports r WHERE r.artwork_id=a.id AND r.handled=0) reports
      FROM artworks a WHERE a.status='pending' AND a.removed=0 ORDER BY a.created_at DESC LIMIT 200`);
    return ok(res, {
      items: rows.map(r => ({ ...r, thumbUrl: `/img/${r.id}/thumb.webp`, displayUrl: `/img/${r.id}/display.webp`, reactions: JSON.parse(r.reactions || '{}') })),
      diskPct: diskUsage(), todayHandled: dayCnt.get('admin:handled') || 0,
    });
  }
  if (req.method === 'GET' && seg[0] === 'reports') {
    return ok(res, { items: q(`SELECT r.*, a.status aw_status FROM reports r LEFT JOIN artworks a ON a.id=r.artwork_id WHERE r.handled=0 ORDER BY r.created_at DESC LIMIT 200`) });
  }
  if (req.method === 'POST' && seg[0] === 'ban') {
    const uid = clean(body0.uid, 64);
    if (!uid) return err(res, 422, '缺少 uid');
    ex('INSERT OR REPLACE INTO bans (uid, reason, created_at) VALUES (?,?,?)', uid, clean(body0.reason, 100), Date.now());
    if (body0.removeWorks) ex('UPDATE artworks SET removed=1 WHERE uid=?', uid);
    audit('ban', { uid, reason: clean(body0.reason, 100), removeWorks: !!body0.removeWorks });
    return ok(res, { done: true });
  }
  const id = clean(seg[0], 40);
  const body = body0;
  if (req.method === 'POST' && seg[1] === 'verdict') {
    const aw = q1('SELECT id FROM artworks WHERE id=? AND removed=0', id);
    if (!aw) return err(res, 404, '作品不存在');
    if (body.pass) {
      ex(`UPDATE artworks SET status='pass', reviewed_at=? WHERE id=?`, Date.now(), id);
    } else {
      if (!REJECT_CODES.includes(body.code)) return err(res, 422, '非法打回原因');
      ex(`UPDATE artworks SET status='reject', reject_code=?, reject_note=?, reviewed_at=? WHERE id=?`, body.code, clean(body.note, 50), Date.now(), id);
    }
    ex('UPDATE reports SET handled=1 WHERE artwork_id=?', id);
    dayCnt.set('admin:handled', (dayCnt.get('admin:handled') || 0) + 1);
    audit('verdict', { id, pass: !!body.pass, code: body.code || null, note: clean(body.note, 50) || null });
    return ok(res, { done: true });
  }
  if (req.method === 'POST' && seg[1] === 'remove') {
    ex('UPDATE artworks SET removed=1 WHERE id=?', id);
    audit('admin-remove', { id });
    return ok(res, { done: true });
  }
  err(res, 404, '未知管理接口');
}
function diskUsage() {
  try {
    const stat = fs.statfsSync(ROOT);
    return Math.round((1 - stat.bavail / stat.blocks) * 100);
  } catch { return -1; }
}

// ---- /img 静态（强缓存 immutable + ETag，§5.2）----
function serveImg(res, u, ip) {
  if (!allow('i:' + ip, 20, 10000)) { res.writeHead(429, { 'Retry-After': '10' }); return res.end(); }
  const m = /^\/img\/([A-Za-z0-9_-]{6,16})\/(thumb|display)\.webp$/.exec(u.pathname);
  if (!m) { res.writeHead(404); return res.end(); }
  const file = path.join(MEDIA, m[1] + '_' + m[2] + '.webp');
  let buf;
  try { buf = fs.readFileSync(file); } catch { res.writeHead(404); return res.end(); }
  const etag = '"' + crypto.createHash('md5').update(buf).digest('hex').slice(0, 16) + '"';
  if (reqEtag === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
  res.writeHead(200, {
    'Content-Type': 'image/webp', 'Content-Length': buf.length, ETag: etag,
    'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*',
  });
  res.end(buf);
}

// ---- 主路由 ----
let reqEtag = null;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  reqEtag = req.headers['if-none-match'] || null;
  try {
    if (req.method === 'OPTIONS') { // CORS 预检（渲染层 fetch POST JSON 触发）
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,Authorization', 'Access-Control-Max-Age': '86400',
      });
      return res.end();
    }
    if (u.pathname.startsWith('/img/')) return serveImg(res, u, ip);
    if (u.pathname === '/admin' || u.pathname === '/admin/') {
      const html = fs.readFileSync(path.join(ROOT, 'admin', 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (u.pathname.startsWith('/api/v1/admin')) return handleAdmin(req, res, u, ip);
    if (u.pathname === '/api/v1/artworks' && req.method === 'POST') return await handleUpload(req, res, ip);
    if (u.pathname === '/api/v1/artworks' && req.method === 'GET') return handleList(res, u, ip);
    if (u.pathname === '/api/v1/reports' && req.method === 'POST') return await handleReport(req, res, ip);
    if (u.pathname === '/api/v1/mine' && req.method === 'GET') return handleMine(res, u);
    if (u.pathname.startsWith('/api/v1/official/')) return handleOfficial(res, u);
    const pm = /^\/api\/v1\/artworks\/([A-Za-z0-9_-]+)\/(like|react)$/.exec(u.pathname);
    if (pm && (req.method === 'POST' || req.method === 'DELETE')) return await handleEngage(req, res, u, pm[2], req.method === 'POST', ip);
    const dm = /^\/api\/v1\/artworks\/([A-Za-z0-9_-]+)$/.exec(u.pathname);
    if (dm && req.method === 'DELETE') return await handleDelete(req, res, u);
    err(res, 404, '未知接口');
  } catch (e) {
    if (String(e.message) === 'too-large') return err(res, 422, '请求体过大');
    audit('error', { path: u.pathname, msg: String(e.message).slice(0, 200) });
    err(res, 503, '服务异常');
  }
});
server.listen(PORT, () => console.log(`community-server: http://127.0.0.1:${PORT} (admin: /admin, media: ${MEDIA})`));

const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

// 数据目录: plugin/data/*.json (构建期由 analysis 管线生成，首装快照)
const DATA_DIR = path.join(__dirname, 'data');
// 远端热更新缓存目录（可写、跨版本保留）；NOVEL_WIKI_CACHE 供测试注入隔离目录
const CACHE_DIR = process.env.NOVEL_WIKI_CACHE || path.join(os.homedir(), '.utools-novel-characters');
// 配置: 数据服务器与检查间隔
let CFG = { dataServer: '', communityServer: '', statsServer: '', statsToken: '', statsProject: 'novel-wiki', checkTtlMin: 30 };
try { CFG = { ...CFG, ...JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')) }; } catch (e) {}
// 测试/开发环境注入优先（NOVEL_WIKI_CACHE 同款机制）
const COMM_BASE = process.env.NOVEL_WIKI_COMMUNITY || CFG.communityServer || '';

// ===== 数据层 layout v2（2026-12-01 数据结构重设计）：一书一目录 + 按书惰性加载 =====
// plugin/data/books.json                  书目目录——书架只读它（约 20KB），不再启动时解析全部书目
// plugin/data/books/<书id>/book.json      人物库——进入某本书才解析
// plugin/data/books/<书id>/portraits.json 这本书的立绘：{ 人物id: { file, added, prompt, archive } }——打开角色卡才解析
// 立绘归属的唯一键是 (书 id, 人物 id)；portraits.json 是「有没有立绘」的唯一事实来源，不再逐个探文件。
let catalog = null;                     // 书目目录：内置 books.json + 缓存目录的头部覆盖（热更新 / 新增书目）
const bookCache = new Map();            // 书id → book.json
const portraitCache = new Map();        // 书id → portraits.json
function readJSON(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } }
function headerOf(j) {
  return {
    id: j.id, title: j.title || j.id, author: j.author || '', summary: j.summary || '',
    chapterCount: j.chapterCount || 0, theme: j.theme || '', sigil: j.sigil || '', familyLabel: j.familyLabel || '',
    updatedAt: j.updatedAt || '', factions: j.factions || [], generations: j.generations || [],
    stats: { total: (j.characters || []).length, tiers: (j.stats && j.stats.tiers) || {} },
  };
}
function loadCatalog() {
  if (catalog) return catalog;
  const bundled = (readJSON(path.join(DATA_DIR, 'books.json')) || {}).books || [];
  const byId = new Map(bundled.map(b => [b.id, { ...b }]));
  const over = readJSON(path.join(CACHE_DIR, 'books.json'));
  for (const b of (over && Array.isArray(over.books) ? over.books : [])) {
    const cur = byId.get(b.id);
    const merged = cur ? { ...cur, ...b } : { ...b };
    if (cur) { merged.size = cur.size; merged.sha256 = cur.sha256; }   // 内置文件的大小 / 哈希不被下载来的头部覆盖
    merged.file = `books/${b.id}/book.json`;
    byId.set(b.id, merged);
  }
  catalog = [...byId.values()];
  return catalog;
}
function loadBook(id) {
  if (bookCache.has(id)) return bookCache.get(id);
  const b = readJSON(path.join(CACHE_DIR, 'books', id, 'book.json')) || readJSON(path.join(DATA_DIR, 'books', id, 'book.json')); // 缓存后读，覆盖内置
  if (b) bookCache.set(id, b);
  return b || null;
}
function findBook(id) { return loadCatalog().some(c => c.id === id) ? loadBook(id) : null; }
function loadPortraits(id) {
  if (!portraitCache.has(id)) portraitCache.set(id, readJSON(path.join(CACHE_DIR, 'books', id, 'portraits.json')) || readJSON(path.join(DATA_DIR, 'books', id, 'portraits.json')) || {});
  return portraitCache.get(id);
}
function reload() { catalog = null; bookCache.clear(); portraitCache.clear(); }

function stateFile() { return path.join(CACHE_DIR, 'state.json'); }
function readState() { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return {}; } }
function writeState(s) { try { fs.mkdirSync(CACHE_DIR, { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(s)); } catch (e) {} }

// ===== 本地立绘库（多立绘：本机生成 + 社区下载，方案=docs/立绘中心与社区方案.md §3.2）=====
const PORTRAIT_DIR = path.join(CACHE_DIR, 'portraits');
const IDX_FILE = path.join(PORTRAIT_DIR, 'portraits-index.json');
const MAX_PER_CHAR = 20;

let pidx = null;
function loadIdx() {
  if (pidx) return pidx;
  try { pidx = JSON.parse(fs.readFileSync(IDX_FILE, 'utf8')).items || []; } catch (e) { pidx = []; }
  return pidx;
}
function saveIdx() {
  fs.mkdirSync(PORTRAIT_DIR, { recursive: true });
  const tmp = IDX_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ items: pidx }));
  fs.renameSync(tmp, IDX_FILE);
}
function portraitDataUrl(file) {
  try {
    const buf = fs.readFileSync(path.join(PORTRAIT_DIR, file));
    const ext = path.extname(file).slice(1).toLowerCase();
    const mime = ext === 'png' ? 'image/png' : (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg' : 'image/webp';
    return 'data:' + mime + ';base64,' + buf.toString('base64');
  } catch (e) { return null; }
}
function pad(n) { return n < 10 ? '0' + n : '' + n; }
function tsName(ts) {
  const d = new Date(ts);
  return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}

// 社区图片缓存目录（LRU 80MB，超限裁到 90%；mtime 即最近使用时点）
const COMM_IMG_DIR = path.join(CACHE_DIR, 'cache', 'img');
const COMM_IMG_MAX = 80 * 1024 * 1024;
function commImgTrim() {
  try {
    const files = fs.readdirSync(COMM_IMG_DIR).map(f => {
      const p = path.join(COMM_IMG_DIR, f);
      const st = fs.statSync(p);
      return { p, size: st.size, mtime: st.mtimeMs };
    });
    let total = files.reduce((s, x) => s + x.size, 0);
    if (total <= COMM_IMG_MAX) return;
    files.sort((a, b) => a.mtime - b.mtime);
    for (const f of files) {
      if (total <= COMM_IMG_MAX * 0.9) break;
      try { fs.unlinkSync(f.p); total -= f.size; } catch (e) {}
    }
  } catch (e) {}
}

// 埋点缓冲（§埋点设计：事件信封 {t,u,ts,d}；无 statsServer=零网络零落盘）
const STATS = {
  server: process.env.NOVEL_WIKI_STATS || CFG.statsServer || '',
  token: process.env.NOVEL_WIKI_STATS_TOKEN || CFG.statsToken || '',
  project: process.env.NOVEL_WIKI_STATS_PROJECT || CFG.statsProject || 'novel-wiki',
};
let trackBuf = [];
function trackAnonUid() {
  const st = readState();
  if (!st.trackUid) { st.trackUid = 'an' + crypto.randomBytes(6).toString('hex'); writeState(st); }
  return st.trackUid;
}
function track(t, d = {}) {
  if (!STATS.server || !STATS.token) return;
  trackBuf.push({ t, u: trackAnonUid(), ts: Date.now(), d });
  if (trackBuf.length >= 10) flushTracks();
}
function flushTracks() {
  if (!trackBuf.length || !STATS.server || !STATS.token) return;
  const body = JSON.stringify(trackBuf);
  trackBuf = [];
  fetch(`${STATS.server}/collect/${STATS.token}/${STATS.project}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
  }).catch(() => {}); // 统计尽力而为，失败即弃
}
const trackTimer = setInterval(flushTracks, 30000);
try { trackTimer.unref(); } catch (e) {}
try { if (typeof utools !== 'undefined' && utools.onPluginOut) utools.onPluginOut(() => flushTracks()); } catch (e) {}

async function fetchBuf(url, headers) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    return { status: res.status, etag: res.headers.get('etag'), buf: res.status === 200 ? Buffer.from(await res.arrayBuffer()) : null };
  } finally { clearTimeout(t); }
}

// ===== 生成通道（P0-b，方案 §一决策 1：方舟key → Pollinations 兜底 → 本地doubao2api）=====
function readGenCfg() { return readState().genCfg || {}; }
async function probeDoubao2api(base) {
  try {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 800);
    const r = await fetch((base || 'http://127.0.0.1:9090') + '/auth/status', { signal: ctrl.signal });
    clearTimeout(t);
    const j = await r.json().catch(() => null);
    return !!(j && j.logged_in === true && j.is_ready_flag === true);
  } catch (e) { return false; }
}
async function postJson(url, body, headers, timeoutMs) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs || 60000);
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(headers || {}) }, body: JSON.stringify(body), signal: ctrl.signal });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + JSON.stringify(j).slice(0, 200));
    return j;
  } finally { clearTimeout(t); }
}
async function toDataUrl(d) {
  if (d.b64_json) return 'data:image/png;base64,' + d.b64_json;
  if (d.url) {
    const r = await fetchBuf(d.url);
    if (r.buf) return 'data:image/png;base64,' + r.buf.toString('base64');
  }
  throw new Error('响应无图');
}
// 串行队列：张与张间隔——doubao2api/ark ≥2s（并发连发会 429，方案 §三·b）；
// pollinations 免费档限频 1 张/45 秒/IP（402 FREE_LIMIT，2026-10-30 实测）→ 间隔 50s
let genChain = Promise.resolve();
const lastGenAt = {};
function genQueue(fn, channel = '') {
  const gap = channel === 'pollinations' ? 50000 : 2000;
  const run = genChain.then(async () => {
    const wait = (lastGenAt[channel] || 0) + gap - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    try { return await fn(); } finally { lastGenAt[channel] = Date.now(); }
  });
  genChain = run.then(() => {}, () => {});
  return run;
}
async function genViaArk(cfg, { prompt, ratio, seed }) {
  const size = ratio === '1:1' ? '1024x1024' : '832x1248';
  const body = { model: cfg.arkModel || 'doubao-seedream-4-0-250828', prompt, size, response_format: 'b64_json' };
  if (seed != null) body.seed = seed; // 通道不支持时被忽略/报错由上层透传
  const j = await postJson('https://ark.cn-beijing.volces.com/api/v3/images/generations', body,
    { Authorization: 'Bearer ' + cfg.arkKey }, 120000);
  const d = j.data && j.data[0];
  if (!d) throw new Error('响应无图');
  return { dataUrl: await toDataUrl(d), model: body.model };
}
async function genViaD2a(cfg, { prompt, ratio }) {
  const base = cfg.d2aUrl || 'http://127.0.0.1:9090';
  const size = ratio === '1:1' ? '1024x1024' : '864x1152';
  const j = await postJson(base + '/v1/images/generations', { prompt, size, response_format: 'b64_json' }, null, 170000);
  const d = j.data && j.data[0];
  if (!d) throw new Error('响应无图');
  return { dataUrl: await toDataUrl(d), model: 'doubao2api-seedream' };
}
async function genViaPollinations({ prompt, ratio, seed }) {
  const w = ratio === '1:1' ? 1024 : 768, h = ratio === '1:1' ? 1024 : 1024;
  const sd = seed != null ? seed : Math.floor(Math.random() * 1e6);
  const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt.slice(0, 900))
    + `?width=${w}&height=${h}&nologo=true&seed=${sd}`;
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 90000);
  let res;
  try { res = await fetch(url, { signal: ctrl.signal }); } finally { clearTimeout(t); }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const ct = res.headers.get('content-type') || '';
  const mime = ct.includes('jpeg') ? 'image/jpeg' : ct.includes('webp') ? 'image/webp' : 'image/png';
  return { dataUrl: 'data:' + mime + ';base64,' + buf.toString('base64'), model: 'pollinations-sana', seed: sd };
}

// 热更新检查: manifest(ETag) -> 逐书 sha256 比对 -> 增量下载(原子写)
// manual=true 跳过 TTL。返回 {updated, added:[title], version, skipped?}
// opts.dry=true 只比对不下载、不记账，返回 { pending:[书名], latest, version, skipped? }（设置里「检查更新 → 立即同步」两步用）
async function checkUpdates(manual, opts) {
  const dry = !!(opts && opts.dry);
  if (!CFG.dataServer) return { skipped: 'no-server', ...(dry ? { pending: [], latest: false } : { updated: false }) };
  const st = readState();
  const now = Date.now();
  if (!manual && !dry && st.lastCheck && now - st.lastCheck < (CFG.checkTtlMin || 30) * 60000) {
    return { updated: false, skipped: 'ttl' };
  }
  let m;
  try {
    const r = await fetchBuf(CFG.dataServer + '/manifest.json', st.etag ? { 'If-None-Match': st.etag } : {});
    if (r.status === 304) { if (!dry) { st.lastCheck = now; writeState(st); } return dry ? { pending: [], latest: true } : { updated: false, skipped: 'etag' }; }
    if (r.status !== 200 || !r.buf) { if (!dry) { st.lastCheck = now; writeState(st); } return dry ? { pending: [], latest: false, skipped: 'net-' + r.status } : { updated: false, skipped: 'net-' + r.status }; }
    m = JSON.parse(r.buf.toString('utf8'));
    if (!dry) { st.etag = r.etag || undefined; st.lastCheck = now; }
  } catch (e) { if (!dry) { st.lastCheck = now; writeState(st); } return dry ? { pending: [], latest: false, skipped: 'offline' } : { updated: false, skipped: 'offline' }; }

  // 逐书比对: state.files 以书 id 记账 {<书id>:{size,sha}}；内置快照同尺寸则免下载
  const cat = new Map(loadCatalog().map(c => [c.id, c]));
  st.files = st.files || {};
  const added = [], changed = [], pending = [];
  for (const bk of m.books || []) {
    if (!bk.id) continue;
    const rec = st.files[bk.id];
    if (rec && rec.size === bk.size && rec.sha === bk.sha256) continue;         // 已记账未变
    const cur = cat.get(bk.id);
    const dest = path.join(CACHE_DIR, 'books', bk.id, 'book.json');
    // 内置即最新，仅记账：大小与哈希都对上才算（只比大小的话，等长的改动会被当成没变）
    if (!fs.existsSync(dest) && cur && cur.size === bk.size && cur.sha256 === bk.sha256) {
      if (!dry) st.files[bk.id] = { size: bk.size, sha: bk.sha256 };
      continue;
    }
    if (dry) { pending.push(bk.title || (cur && cur.title) || bk.id); continue; }
    try {
      // bk.file 兼容两种清单：v2 的 books/<书id>/book.json 与旧版的 <书id>.json；落盘位置只按返回 JSON 的 id 归位
      const r = await fetchBuf(`${CFG.dataServer}/${bk.file}?v=${bk.version}-${String(bk.sha256).slice(0, 10)}`);
      if (r.status !== 200 || !r.buf) continue;
      const sha = crypto.createHash('sha256').update(r.buf).digest('hex');
      if (sha !== bk.sha256) continue; // 校验失败拒绝落盘
      const j = JSON.parse(r.buf.toString('utf8'));
      const dir = path.join(CACHE_DIR, 'books', bk.id);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = path.join(dir, 'book.json.tmp');
      fs.writeFileSync(tmp, r.buf);
      fs.renameSync(tmp, dest);
      st.files[bk.id] = { size: bk.size, sha: bk.sha256 };
      // 该书的头部信息写进缓存目录的目录覆盖文件（书架信息随之更新；新增的书也出现在书架上）
      const ov = readJSON(path.join(CACHE_DIR, 'books.json')) || { layout: 2, books: [] };
      const list = Array.isArray(ov.books) ? ov.books : [];
      const i = list.findIndex(x => x.id === bk.id);
      const h = headerOf(j);
      if (i >= 0) list[i] = h; else list.push(h);
      fs.writeFileSync(path.join(CACHE_DIR, 'books.json'), JSON.stringify({ layout: 2, books: list }));
      (cur ? changed : added).push(j.title || bk.id);
    } catch (e) { /* 单本失败不影响其他 */ }
  }
  if (dry) return { pending, latest: !pending.length, version: m.version };
  if (added.length || changed.length) { reload(); st.version = m.version; }
  writeState(st);
  return { updated: !!(added.length || changed.length), added, changed, version: m.version };
}

window.services = {
  getBooks() {
    // 书架只读书目目录，不解析任何一本的人物库
    return loadCatalog().map(b => ({
      id: b.id, title: b.title, author: b.author, summary: b.summary,
      chapters: b.chapterCount, theme: b.theme, sigil: b.sigil, familyLabel: b.familyLabel, updatedAt: b.updatedAt,
      stats: b.stats || { total: 0, tiers: {} },
      factions: b.factions || [],
      generations: b.generations || [],
      portraits: b.portraits || 0,
    }));
  },
  // 体系/势力/原文页元数据（此前缺失会导致 uTools 实机这几页为空，浏览器预览走 fetch 降级才正常）
  getMeta(bookId) {
    const b = findBook(bookId);
    if (!b) return { factions: [], systemPage: null };
    return { factions: b.factionEntities || [], systemPage: b.systemPage || null };
  },
  // 全量人物（世代表/族谱用）
  allCharacters(bookId) {
    const b = findBook(bookId);
    return b ? b.characters.map(c => project(c)) : [];
  },
  // 热更新（UI 用于启动静默检查与手动"检查更新"按钮）
  checkUpdates,
  getDataServer() { return CFG.dataServer; },
  getCommunityServer() { return CFG.communityServer || ''; },
  // ===== 社区图片磁盘缓存（§5.2：webview HTTP 缓存升级会被清，浏览过的图必须落盘）=====
  // 命中缓存→dataUrl（touch 更新 LRU 时点）；未命中→拉取→落盘→dataUrl；失败抛错由渲染层回退直连
  async commImg(pathname) {
    if (!COMM_BASE) throw new Error('no-community-server');
    const key = crypto.createHash('md5').update(COMM_BASE + pathname).digest('hex') + '.webp';
    const file = path.join(COMM_IMG_DIR, key);
    try {
      const buf = fs.readFileSync(file);
      const now = new Date();
      try { fs.utimesSync(file, now, now); } catch (e) {}
      return 'data:image/webp;base64,' + buf.toString('base64');
    } catch (e) {}
    const res = await fetch(COMM_BASE + pathname);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    try {
      fs.mkdirSync(COMM_IMG_DIR, { recursive: true });
      fs.writeFileSync(file, buf);
      commImgTrim();
    } catch (e) {}
    return 'data:image/webp;base64,' + buf.toString('base64');
  },
  // ===== 埋点（docs/埋点设计.md 简版：statsServer 留空=物理关闭；缓冲 10 条或 30s flush）=====
  track(t, d) { track(t, d); },
  // 关键词搜索: 命中 name/aliases/identity/faction, 支持 pinyin 前缀
  search(bookId, keyword) {
    const b = findBook(bookId);
    if (!b) return [];
    const kw = (keyword || '').trim().toLowerCase();
    if (!kw) {
      return b.characters.slice(0, 50).map(c => project(c));
    }
    const hits = [];
    for (const c of b.characters) {
      let score = 0;
      if (c.name.toLowerCase().includes(kw)) score = 100 - (c.name.toLowerCase().indexOf(kw)) * 0.1;
      else if ((c.aliases || []).some(a => a.toLowerCase().includes(kw))) score = 80;
      else if ((c.pinyin || '').includes(kw)) score = 60;
      else if ((c.oneLinerSafe || c.oneLiner || '').includes(keyword.trim())) score = 30;
      if (score > 0) hits.push([score + Math.min(c.mentions || 0, 3000) / 300, c]);
    }
    hits.sort((x, y) => y[0] - x[0]);
    return hits.slice(0, 80).map(([, c]) => project(c));
  },
  getCharacter(bookId, id) {
    const b = findBook(bookId);
    const c = b && b.characters.find(x => x.id === id);
    if (!c) return null;
    // 立绘 / 立绘提示词 / 着装档案：全部挂在该书的 portraits.json 上，键是人物 id——(书 id, 人物 id) 才是唯一键
    const pt = loadPortraits(bookId)[c.id];
    if (pt && pt.file) c.portrait = `data/books/${bookId}/images/${pt.file}`;
    if (pt && pt.prompt) c.promptText = pt.prompt;
    if (pt && pt.archive) c.archiveText = pt.archive;
    // 关系反查: 谁的关系里提到我
    const referrers = [];
    if (b) for (const o of b.characters) {
      for (const r of o.relationships || []) {
        if (r.id === id) referrers.push({ fromId: o.id, fromName: o.name, relation: r.relation });
      }
    }
    return { ...c, referrers: referrers.slice(0, 30) };
  },
  listByFaction(bookId, faction) {
    const b = findBook(bookId);
    if (!b) return [];
    return b.characters.filter(c => (c.faction || '') === faction).map(c => project(c));
  },
  listByGeneration(bookId, gen) {
    const b = findBook(bookId);
    if (!b) return [];
    return b.characters.filter(c => (c.generation || '') === gen).map(c => project(c));
  },
  // ===== 本地立绘库（docs/立绘中心与社区方案.md §3.2）=====
  // 列表（新→旧），每项带 dataUrl 供 <img> 直显；文件丢失的项自动从索引剔除
  listLocalPortraits(bookId, cid) {
    const list = loadIdx().filter(x => x.b === bookId && x.c === cid).sort((a, b) => b.ts - a.ts);
    const out = [];
    for (const it of list) {
      const dataUrl = portraitDataUrl(it.f);
      if (!dataUrl) { pidx = pidx.filter(x => x !== it); saveIdx(); continue; } // 索引自愈
      out.push({ ...it, dataUrl });
    }
    return out;
  },
  // 保存：dataUrl(png/jpeg/webp) + meta{seed,prompt,model,channel,src,from,fromAuthor,nickname}
  // 返回 {ok,file,evicted?}；超过 MAX_PER_CHAR 淘汰最旧（evicted 数组回传给 UI 提示）
  saveLocalPortrait(bookId, cid, dataUrl, meta = {}) {
    const m = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(dataUrl || '');
    if (!m) return { ok: false, error: 'bad-data' };
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length || buf.length > 8 * 1024 * 1024) return { ok: false, error: 'bad-size' };
    const ts = Date.now();
    const tail = meta.seed != null ? '-' + String(meta.seed).slice(-4) : '';
    // 文件名唯一：秒级时间戳+毫秒位，仍冲突（同毫秒连存）则自增重试——否则多张图同名互相覆盖
    let seq = ts, file = '';
    for (;;) {
      file = `${cid}-${tsName(seq)}${String(seq % 1000).padStart(3, '0')}${tail}.${ext}`;
      if (!fs.existsSync(path.join(PORTRAIT_DIR, file))) break;
      seq += 1;
    }
    try {
      fs.mkdirSync(PORTRAIT_DIR, { recursive: true });
      fs.writeFileSync(path.join(PORTRAIT_DIR, file), buf);
    } catch (e) { return { ok: false, error: 'io' }; }
    const rec = {
      b: bookId, c: cid, f: file, ts: seq, src: meta.src || 'generated',
      seed: meta.seed ?? null, prompt: meta.prompt || '', model: meta.model || '', channel: meta.channel || '',
      from: meta.from || null, fromAuthor: meta.fromAuthor || null,
    };
    loadIdx().push(rec);
    // 上限淘汰：最旧的先走（community 来源也在淘汰序列，UI 在存量达上限时应提前提示）
    let evicted = null;
    const mine = pidx.filter(x => x.b === bookId && x.c === cid).sort((a, b) => a.ts - b.ts);
    if (mine.length > MAX_PER_CHAR) {
      evicted = [];
      while (mine.length > MAX_PER_CHAR) {
        const old = mine.shift();
        evicted.push(old.f);
        pidx = pidx.filter(x => x !== old);
        try { fs.unlinkSync(path.join(PORTRAIT_DIR, old.f)); } catch (e) {}
        try { fs.unlinkSync(path.join(PORTRAIT_DIR, old.f.replace(/\.\w+$/, '.json'))); } catch (e) {}
      }
    }
    saveIdx();
    // sidecar（导出备份用，与索引同内容）
    try { fs.writeFileSync(path.join(PORTRAIT_DIR, file.replace(/\.\w+$/, '.json')), JSON.stringify(rec)); } catch (e) {}
    return { ok: true, file, evicted };
  },
  deleteLocalPortrait(bookId, cid, file) {
    if (!/^[\w.-]+$/.test(file) || !file.startsWith(cid + '-')) return { ok: false, error: 'bad-name' }; // 防路径逃逸
    pidx = loadIdx().filter(x => !(x.b === bookId && x.c === cid && x.f === file));
    saveIdx();
    try { fs.unlinkSync(path.join(PORTRAIT_DIR, file)); } catch (e) {}
    try { fs.unlinkSync(path.join(PORTRAIT_DIR, file.replace(/\.\w+$/, '.json'))); } catch (e) {}
    const st = readState();
    if (st.portSel && st.portSel[bookId + '/' + cid] === file) { delete st.portSel[bookId + '/' + cid]; writeState(st); }
    return { ok: true };
  },
  // ===== 生成通道（P0-b）=====
  getGenConfig() { return { arkKey: '', arkModel: '', d2aUrl: '', channel: 'auto', ...readGenCfg() }; },
  setGenConfig(patch) {
    const st = readState();
    st.genCfg = { ...readGenCfg(), ...patch };
    writeState(st);
    return this.getGenConfig();
  },
  // 探测三通道可用性（UI 展示与降级提示；d2a 探测 800ms 超时）
  async checkGenChannels() {
    const cfg = this.getGenConfig();
    return { doubao2api: await probeDoubao2api(cfg.d2aUrl), ark: !!cfg.arkKey, pollinations: true };
  },
  // 生成：{bookId,cid,prompt,ratio:'2:3'|'1:1',channel:'auto'|'ark'|'pollinations'|'doubao2api',seed?}
  // 返回 {ok,dataUrl,model,seed,channel} / {ok:false,error,channel}；auto 降级链=doubao2api→ark→pollinations
  async generatePortrait(p) {
    const cfg = this.getGenConfig();
    let ch = p.channel || 'auto';
    if (ch === 'auto') {
      ch = (await probeDoubao2api(cfg.d2aUrl)) ? 'doubao2api' : (cfg.arkKey ? 'ark' : 'pollinations');
    }
    return genQueue(async () => {
      try {
        let r;
        if (ch === 'ark') {
          if (!cfg.arkKey) throw new Error('未配置火山方舟 API Key，请到设置填写');
          r = await genViaArk(cfg, p);
        } else if (ch === 'doubao2api') {
          if (!(await probeDoubao2api(cfg.d2aUrl))) throw new Error('本地 doubao2api 不可达（未启动或未登录）');
          r = await genViaD2a(cfg, p);
        } else {
          r = await genViaPollinations(p);
        }
        return { ok: true, ...r, seed: r.seed ?? p.seed ?? null, channel: ch };
      } catch (e) {
        return { ok: false, error: String(e.message || e), channel: ch };
      }
    }, ch);
  },
  // 选中记忆：'official' 或文件名；null=清空走默认优先级链
  getPortraitSelection(bookId, cid) {
    return readState().portSel?.[bookId + '/' + cid] || null;
  },
  setPortraitSelection(bookId, cid, file) {
    const st = readState();
    st.portSel = st.portSel || {};
    if (file) st.portSel[bookId + '/' + cid] = file; else delete st.portSel[bookId + '/' + cid];
    writeState(st);
  },
};

function project(c) {
  return {
    id: c.id, name: c.name, aliases: c.aliases, tier: c.tier,
    importance: c.importance, oneLiner: c.oneLiner, faction: c.faction,
    generation: c.generation, identity: c.identity, cultivation: c.cultivation,
    mentions: c.mentions, chapterCount: c.chapterCount, seal: c.seal, oneLinerSafe: c.oneLinerSafe,
    firstChapter: c.firstChapter, lastChapter: c.lastChapter, status: c.status,
    // 立绘排期/主角线（玄鉴仙族专用字段，世代表/纵表徽标用）
    toProtagonist: c.toProtagonist, visualLine: c.visualLine, role: c.role, stages: c.stages,
    relationships: c.relationships,   // 族谱图谱要从全书画人物的关系条目里找亲子对
  };
}

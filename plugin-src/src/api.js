// services 桥接层：uTools 用 preload（Node fs），浏览器/dev 用 fetch 降级 —— 两环境同一套调用
let impl = null;

async function makeFallback() {
  let webGenCfg = { arkKey: '', arkModel: '', d2aUrl: '', channel: 'auto' };
  // 数据层 layout v2（2026-12-01 数据结构重设计）：书目目录 books.json + 每书一书目录 books/<书id>/{book, portraits}.json
  // 浏览器降级分支保持同步接口：启动时按 v2 路径取全（仅用于开发预览与接口测试；uTools 生产路径走 preload 的按书惰性加载）
  let cat;
  try { cat = await (await fetch('data/books.json')).json(); } catch { cat = { books: [] }; }
  const books = [];
  const catalog = cat.books.map(b => ({ ...b }));   // 书架用：书目目录（热更新后头部随之覆盖）
  for (const c of cat.books) {
    try { books.push(await (await fetch('data/' + c.file)).json()); } catch {}
  }
  if (!books.length) throw new Error('no data');
  const portraits = {};                              // 书id → { 人物id: { file, prompt, archive } }
  for (const c of cat.books) {
    try { portraits[c.id] = await (await fetch(`data/books/${c.id}/portraits.json`)).json(); } catch { portraits[c.id] = {}; }
  }
  const headerOf = b => ({
    id: b.id, title: b.title || b.id, author: b.author || '', summary: b.summary || '',
    chapterCount: b.chapterCount || 0, theme: b.theme || '', sigil: b.sigil || '', familyLabel: b.familyLabel || '',
    updatedAt: b.updatedAt || '', factions: b.factions || [], generations: b.generations || [],
    stats: { total: b.characters.length, tiers: b.stats?.tiers || {} },
  });
  const project = c => ({
    id: c.id, name: c.name, aliases: c.aliases, tier: c.tier, importance: c.importance,
    oneLiner: c.oneLiner, faction: c.faction, generation: c.generation, identity: c.identity,
    cultivation: c.cultivation, mentions: c.mentions, chapterCount: c.chapterCount,
    firstChapter: c.firstChapter, lastChapter: c.lastChapter, status: c.status, gender: c.gender,
    toProtagonist: c.toProtagonist, visualLine: c.visualLine, role: c.role, stages: c.stages,
    seal: c.seal, oneLinerSafe: c.oneLinerSafe,
  });
  const findBook = id => books.find(b => b.id === id);
  return {
    getBooks: () => catalog.map(b => ({
      id: b.id, title: b.title, author: b.author, summary: b.summary, chapters: b.chapterCount,
      theme: b.theme, sigil: b.sigil, familyLabel: b.familyLabel, updatedAt: b.updatedAt,
      stats: b.stats || { total: 0, tiers: {} }, factions: b.factions || [], generations: b.generations || [],
      portraits: b.portraits || 0,
    })),
    search: (id, kw) => {
      const bk = findBook(id); if (!bk) return [];
      const k = (kw || '').trim().toLowerCase();
      if (!k) return bk.characters.slice(0, 50).map(project);
      const hits = [];
      for (const c of bk.characters) {
        let score = 0;
        if (c.name.toLowerCase().includes(k)) score = 100;
        else if ((c.aliases || []).some(a => a.toLowerCase().includes(k))) score = 80;
        else if ((c.pinyin || '').includes(k)) score = 60;
        else if ((c.oneLiner || '').includes(kw.trim())) score = 30;
        if (score) hits.push([score + Math.min(c.mentions || 0, 3000) / 300, c]);
      }
      hits.sort((a, b) => b[0] - a[0]);
      return hits.slice(0, 80).map(([, c]) => project(c));
    },
    getCharacter: (id, cid) => {
      const bk = findBook(id);
      const c = bk && bk.characters.find(x => x.id === cid);
      if (!c) return null;
      const pt = (portraits[id] || {})[cid];       // 立绘归属的唯一键是 (书 id, 人物 id)
      const referrers = [];
      if (bk) for (const o of bk.characters) for (const r of o.relationships || [])
        if (r.id === cid) referrers.push({ fromId: o.id, fromName: o.name, relation: r.relation });
      return { ...project(c), persona: c.persona, relationships: c.relationships, timeline: c.timeline, evidence: c.evidence, referrers: referrers.slice(0, 30), portrait: pt && pt.file ? `data/books/${id}/images/${pt.file}` : null, promptText: (pt && pt.prompt) || null, archiveText: (pt && pt.archive) || null };
    },
    // 纵表/势力页直接读全书（浏览器侧一次性拿全量更省事）
    allCharacters: (id) => { const bk = findBook(id); return bk ? bk.characters : []; },
    getMeta: (id) => { const bk = findBook(id); return { factions: (bk && bk.factionEntities) || [], systemPage: (bk && bk.systemPage) || null }; },
    // 浏览器降级热更新（Cache API，同 preload 协议）。opts.dry：只比对不下载，返回 { pending:[书名], latest }
    async checkUpdates(manual, opts) {
      const SERVER = 'http://127.0.0.1:8300';
      const dry = !!(opts && opts.dry);
      const st = JSON.parse(localStorage.getItem('updState') || '{}');
      if (!manual && !dry && st.lastCheck && Date.now() - st.lastCheck < 30 * 60000) return { updated: false, skipped: 'ttl' };
      const cc = await caches.open('novel-chars');
      let m;
      try {
        const h = st.etag ? { 'If-None-Match': st.etag } : {};
        const res = await fetch(SERVER + '/manifest.json', { headers: h, cache: 'no-store' });
        if (res.status === 304) {
          if (!dry) { st.lastCheck = Date.now(); localStorage.setItem('updState', JSON.stringify(st)); }
          return dry ? { pending: [], latest: true } : { updated: false, skipped: 'etag' };
        }
        if (!res.ok) return { updated: false, skipped: 'net-' + res.status, pending: [] };
        m = await res.json(); if (!dry) st.etag = res.headers.get('etag') || undefined;
      } catch (e) {
        if (!dry) { st.lastCheck = Date.now(); localStorage.setItem('updState', JSON.stringify(st)); }
        return { updated: false, skipped: 'offline', pending: [] };
      }
      const todo = (m.books || []).filter(bk => {               // 以书 id 记账（清单 v2 的 file 是 books/<书id>/book.json；旧版清单也按返回 JSON 的 id 归位）
        if (!bk.id) return false;
        const rec = st.files[bk.id];
        return !(rec && rec.size === bk.size && rec.sha === bk.sha256);
      });
      if (dry) return { pending: todo.map(bk => bk.title || bk.id), latest: !todo.length, version: m.version };
      st.lastCheck = Date.now();
      st.files = st.files || {};
      const added = [], changed = [];
      for (const bk of todo) {
        try {
          const res = await fetch(SERVER + '/' + bk.file + '?v=' + bk.version + '-' + bk.sha256.slice(0, 10));
          if (!res.ok) continue;
          const buf = await res.arrayBuffer();
          if (buf.byteLength !== bk.size) continue;
          const j = JSON.parse(new TextDecoder().decode(buf));
          await cc.put(SERVER + '/' + bk.file, new Response(buf, { headers: { 'Content-Type': 'application/json' } }));
          st.files[bk.id] = { size: bk.size, sha: bk.sha256 };
          const cur = books.find(b => b.id === j.id);
          const h = headerOf(j);
          const ci = catalog.findIndex(b => b.id === j.id);
          if (cur) { changed.push(j.title); Object.assign(cur, j); if (ci >= 0) catalog[ci] = { ...catalog[ci], ...h }; }
          else { added.push(j.title); books.push(j); catalog.push({ ...h, file: `books/${j.id}/book.json` }); }
        } catch (e) {}
      }
      localStorage.setItem('updState', JSON.stringify(st));
      return { updated: !!(added.length || changed.length), added, changed, version: m.version };
    },
    // 浏览器降级：本地立绘库不可用（无文件系统），UI 据此隐藏本地库/生成交互
    listLocalPortraits: () => [],
    saveLocalPortrait: async () => ({ ok: false, error: 'web' }),
    deleteLocalPortrait: async () => ({ ok: false, error: 'web' }),
    getPortraitSelection: () => null,
    setPortraitSelection: () => {},
    // 生成通道降级：仅免费直连（pollinations 开放 CORS），配置为内存态
    getGenConfig: () => webGenCfg,
    setGenConfig: (patch) => { webGenCfg = { ...webGenCfg, ...patch }; return webGenCfg; },
    checkGenChannels: async () => ({ doubao2api: false, ark: !!webGenCfg.arkKey, pollinations: true }),
    generatePortrait: async (p) => {
      const w = p.ratio === '1:1' ? 1024 : 768, h = 1024;
      const sd = p.seed != null ? p.seed : Math.floor(Math.random() * 1e6);
      try {
        const res = await fetch('https://image.pollinations.ai/prompt/' + encodeURIComponent(p.prompt.slice(0, 900)) + `?width=${w}&height=${h}&nologo=true&seed=${sd}`);
        if (!res.ok) return { ok: false, error: 'HTTP ' + res.status, channel: 'pollinations' };
        const blob = await res.blob();
        const dataUrl = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
        return { ok: true, dataUrl, model: 'pollinations-sana', seed: sd, channel: 'pollinations' };
      } catch (e) { return { ok: false, error: String(e), channel: 'pollinations' }; }
    },
  };
}

export const svc = {
  async init() {
    if (impl) return;
    if (window.services && window.services.getBooks) {
      const base = window.services;
      const all = [];
      impl = {
        getBooks: base.getBooks,
        search: base.search,
        getCharacter: base.getCharacter,
        // preload 无全量接口时退化为按势力聚合（后续在 preload 补 allCharacters）
        getMeta: base.getMeta || (() => ({ factions: [], systemPage: null })),
        checkUpdates: base.checkUpdates ? (m, o) => base.checkUpdates(m, o) : async () => ({ updated: false, skipped: 'no-server' }),
        allCharacters: base.allCharacters || ((bookId) => {
          const out = [];
          for (const f of (base.getBooks().find(b => b.id === bookId)?.factions || [])) out.push(...base.listByFaction(bookId, f));
          return out;
        }),
        // 本地立绘库（P0-a）：preload 侧 fs 实现
        listLocalPortraits: (bookId, cid) => base.listLocalPortraits(bookId, cid),
        saveLocalPortrait: (bookId, cid, dataUrl, meta) => base.saveLocalPortrait(bookId, cid, dataUrl, meta),
        deleteLocalPortrait: (bookId, cid, file) => base.deleteLocalPortrait(bookId, cid, file),
        getPortraitSelection: (bookId, cid) => base.getPortraitSelection(bookId, cid),
        setPortraitSelection: (bookId, cid, file) => base.setPortraitSelection(bookId, cid, file),
        // 生成通道（P0-b）
        getGenConfig: () => base.getGenConfig(),
        setGenConfig: (patch) => base.setGenConfig(patch),
        checkGenChannels: () => base.checkGenChannels(),
        generatePortrait: (p) => base.generatePortrait(p),
        // 社区图片磁盘缓存（P1-c）：preload 失败/缺失时回退直连 URL
        commImgSrc: (path) => base.commImg ? base.commImg(path).catch(() => COMM_BASE + path) : Promise.resolve(COMM_BASE + path),
        track: (t, d) => base.track && base.track(t, d),
      };
      return;
    }
    impl = await makeFallback();
  },
  get() { return impl; },
};

// ===== 社区接口层（P1-b，docs/立绘中心与社区方案.md §四）=====
// uid/偏好走 dbStorage（uTools 账号同步），降级 localStorage；图片直显 URL 拼接 base。
let COMM_BASE = '';
function kvGet(k) {
  try { if (typeof utools !== 'undefined' && utools.dbStorage) return utools.dbStorage.getItem(k); } catch {}
  try { return localStorage.getItem(k); } catch { return null; }
}
function kvSet(k, v) {
  try { if (typeof utools !== 'undefined' && utools.dbStorage) { utools.dbStorage.setItem(k, v); return; } } catch {}
  try { localStorage.setItem(k, v); } catch {}
}
export function myUid() {
  let u = kvGet('me.uid');
  if (!u) { u = 'u' + Math.random().toString(36).slice(2, 12); kvSet('me.uid', u); }
  return u;
}
export function myShares() { try { return JSON.parse(kvGet('shares.mine') || '[]'); } catch { return []; } }
// 本机记下分享 id，连同是哪本书的哪个人物——社区服务的「我的分享」接口只回 id 与审核状态，不回这两个
export function addMyShare(id, bid, cid) { kvSet('shares.mine', JSON.stringify([{ id, bid, cid, ts: Date.now() }, ...myShares().filter(x => x.id !== id)].slice(0, 50))); }
export function removeMyShare(id) { kvSet('shares.mine', JSON.stringify(myShares().filter(x => x.id !== id))); }
export async function initComm() {
  if (COMM_BASE) return COMM_BASE;
  const fromPreload = window.services?.getCommunityServer?.();
  COMM_BASE = fromPreload || 'http://127.0.0.1:8400';
  return COMM_BASE;
}
export const comm = {
  get base() { return COMM_BASE; },
  imgUrl: p => COMM_BASE + p,
  async _call(path, opt) {
    const res = await fetch(COMM_BASE + path, opt);
    const j = await res.json().catch(() => ({ ok: false, error: { code: res.status, msg: 'bad-json' } }));
    return j;
  },
  list: (bookId, cid, sort = 'hot', page = 1, uid = myUid()) =>
    comm._call(`/api/v1/artworks?bookId=${bookId}&cid=${cid}&sort=${sort}&page=${page}&size=12&uid=${encodeURIComponent(uid)}`).then(j => j.ok ? j.data : { items: [], total: 0, hasMore: false }),
  official: (bookId, cid, uid = myUid()) =>
    comm._call(`/api/v1/official/${bookId}/${cid}?uid=${encodeURIComponent(uid)}`).then(j => j.ok ? j.data : null),
  like: (id, on) => comm._call(`/api/v1/artworks/${id}/like`, { method: on ? 'POST' : 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uid: myUid() }) }),
  react: (id, code, on) => comm._call(`/api/v1/artworks/${id}/react`, { method: on ? 'POST' : 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uid: myUid(), code }) }),
  report: (artworkId, code) => comm._call('/api/v1/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artworkId, uid: myUid(), code }) }),
  // 社区服务按 meta.bookId / meta.cid 把作品归到人物名下，少传一个就是 422「参数缺失」
  upload: (bookId, cid, imgDataUrl, meta) => comm._call('/api/v1/artworks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imgDataUrl, meta: { uid: myUid(), bookId, cid, ...meta } }) }),
  mine: (ids) => comm._call(`/api/v1/mine?ids=${ids.join(',')}`).then(j => j.ok ? j.data.items : []),
  remove: (id) => comm._call(`/api/v1/artworks/${id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uid: myUid() }) }),
  // 下载 display 图为 dataUrl（存本地立绘库用；preload/浏览器双环境同一实现）
  async fetchDisplay(path) {
    const res = await fetch(COMM_BASE + path);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    return await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  },
};

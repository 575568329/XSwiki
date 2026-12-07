// 全局状态：视图、位置、阅读设置、弹层——一处修改，全 App 联动
// 设置存在 localStorage：防剧透与阅读进度按书各一份（沿用改版前的键 cq.<书id>.spoiler / cq.<书id>.progress），
// 每页条数、显示立绘、最近查看是全局的
import { reactive } from 'vue';
import { svc } from './api';

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const readJSON = (k, d) => { try { const v = ls.get(k); return v == null ? d : JSON.parse(v); } catch { return d; } };

export const PER_OPTIONS = [10, 20, 50, 100];
export const MODAL = new Set(['gen', 'share', 'shares', 'archive', 'set', 'view']);   // 模态：底下的页面设为 inert

export const store = reactive({
  ready: false, error: '', dataSeq: 0,        // dataSeq：热更新后加一，各页据此重取数据
  books: [],
  view: 'home',                               // 'home' 书架 | 'book' 书内 | 'char' 人物页
  bookId: null,
  tab: 'list', famView: 'table', kin: '', fmenu: null,   // fmenu：展开着的筛选菜单 'gen' | 'fac'
  kw: '', gen: '', fac: '', page: 1, per: readJSON('cq.pageSize', 10) || 10,
  detailId: null, sect: 'stg', stg: null,     // stg：发展阶段带选中的下标；null＝跟着阅读进度
  ps: 'official', pi: 0, artSort: 'hot',      // 立绘来源、第几张、社区排序
  portraitsDirty: 0,                           // 本机立绘库变了（存、删）时记一下时间，人物页据此重取
  veilOn: {},                                 // 临时点开的剧透块
  overlay: null, overlayTrigger: null, lastTrigger: null,
  toast: '',
  progress: {},                               // 书 id → 读到第几章
  spoiler: true, showPortrait: readJSON('cq.showPortrait', true) !== false,
  recent: readJSON('cq.recent', []),
});

export const progressOf = bid => store.progress[bid] || 0;
export const progText = b => (progressOf(b.id) ? `读到第 ${progressOf(b.id).toLocaleString('zh-CN')} 章` : '还没开始读');
export const isSp = ch => store.spoiler && ch > progressOf(store.bookId);
export const bookOf = id => store.books.find(b => b.id === id) || null;

let toastTimer = null;
export function toast(msg) { store.toast = msg; clearTimeout(toastTimer); toastTimer = setTimeout(() => { store.toast = ''; }, 1800); }

/* ---------- 阅读设置 ---------- */
export function loadProgress() {
  store.progress = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i), m = /^cq\.(.+)\.progress$/.exec(k || '');
      if (m) store.progress[m[1]] = +localStorage.getItem(k) || 0;
    }
  } catch {}
}
function loadBookSettings(bid) {
  store.spoiler = readJSON(`cq.${bid}.spoiler`, true) !== false;
}
export function setSpoiler(v) {
  store.spoiler = !!v; store.veilOn = {};
  if (store.bookId) ls.set(`cq.${store.bookId}.spoiler`, JSON.stringify(store.spoiler));
}
export function setShowPortrait(v) { store.showPortrait = !!v; ls.set('cq.showPortrait', JSON.stringify(store.showPortrait)); }
export function setProgress(n, o = {}) {
  const b = bookOf(store.bookId);
  const v = Math.max(0, Math.min((b && b.chapters) || 0, Math.round(+n) || 0));
  store.progress = { ...store.progress, [store.bookId]: v };
  ls.set(`cq.${store.bookId}.progress`, String(v));
  store.veilOn = {};
  if (!o.silent) toast(`阅读进度已设为第 ${v.toLocaleString('zh-CN')} 章`);
}
export function setPer(n) { store.per = +n || 10; ls.set('cq.pageSize', String(store.per)); store.page = 1; }

/* ---------- 位置 ---------- */
export function openBook(bid, tab = 'list', patch = {}) {
  const b = bookOf(bid);
  if (!b) return;
  if (store.bookId !== bid) { store.bookId = bid; loadBookSettings(bid); store.kw = ''; store.gen = ''; store.fac = ''; store.famView = 'table'; store.kin = ''; ls.set('cq.lastBook', bid); }
  store.view = 'book'; store.tab = tab; store.detailId = null; store.overlay = null; store.fmenu = null;
  Object.assign(store, { page: 1 }, patch);
  if (patch.page) store.page = patch.page;
}
export function openTab(tab, patch) { openBook(store.bookId, tab, patch); }
export function goHome() { store.view = 'home'; store.detailId = null; store.overlay = null; store.fmenu = null; }
export function openChar(bid, cid, sect = 'stg') {
  if (!bookOf(bid)) return;
  if (store.bookId !== bid) { store.bookId = bid; loadBookSettings(bid); ls.set('cq.lastBook', bid); }
  store.view = 'char'; store.detailId = cid; store.sect = sect; store.stg = null; store.ps = 'official'; store.pi = 0;
  store.veilOn = {}; store.overlay = null; store.fmenu = null;
  const c = svc.get().getCharacter(bid, cid);
  if (c) { store.recent = [{ bid, cid }, ...store.recent.filter(x => !(x.bid === bid && x.cid === cid))].slice(0, 3); ls.set('cq.recent', JSON.stringify(store.recent)); }
}
export function setSect(sect) { store.sect = sect; store.stg = null; store.pi = 0; store.veilOn = {}; }
export function closeChar() { openBook(store.bookId, 'list'); }

/* ---------- 弹层 ---------- */
// o.k：prog / menu / switch 是浮层，gen / share / shares / archive / set / view 是模态对话框；el 是打开它的那颗按钮（关掉后焦点回去）
export function openOverlay(o, el) { store.overlayTrigger = el || null; store.overlay = o; store.fmenu = null; }
export function toggleOverlay(o, el) { if (store.overlay && store.overlay.k === o.k) closeOverlay(); else openOverlay(o, el); }
export function closeOverlay() { store.lastTrigger = store.overlayTrigger; store.overlay = null; store.overlayTrigger = null; }
export const popOpen = k => !!(store.overlay && store.overlay.k === k);

/* ---------- 启动 ---------- */
export async function boot() {
  try {
    await svc.init();
    store.books = svc.get().getBooks();
    loadProgress();
    if (!PER_OPTIONS.includes(store.per)) store.per = 10;
    store.bookId = ls.get('cq.lastBook');
    if (!bookOf(store.bookId)) store.bookId = store.books.length ? store.books[0].id : null;
    if (store.bookId) loadBookSettings(store.bookId);
    store.ready = true;
  } catch (e) {
    store.error = '没有载入书目数据';
    store.ready = true;
  }
}

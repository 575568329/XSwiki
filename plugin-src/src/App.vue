<script setup>
// 应用外壳：顶栏（书架／书内／人物页三种）、主区、浮层（阅读进度／更多／换书）、模态对话框、提示条
// 键盘：Esc 收起弹层与筛选菜单、/ 聚焦搜索、模态对话框里 Tab 不跑出去；窗口宽度档位挂在 .xw 上，样式按档位走
import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { store, boot, openBook, closeChar, goHome, closeOverlay, openOverlay, toggleOverlay, setProgress, setSpoiler, setShowPortrait, toast, progressOf, progText, popOpen, MODAL, loadProgress } from './store';
import { svc, initComm } from './api';
import { THEME_BASE } from './lib/themeBase';
import { CN, fmt } from './helpers';
import BookShelf from './components/BookShelf.vue';
import CharacterList from './components/CharacterList.vue';
import FamilyTable from './components/FamilyTable.vue';
import FactionGrid from './components/FactionGrid.vue';
import SystemLadder from './components/SystemLadder.vue';
import CharacterCard from './components/CharacterCard.vue';
import GenerateDialog from './components/GenerateDialog.vue';
import ShareDialog from './components/ShareDialog.vue';
import SharesDialog from './components/SharesDialog.vue';
import ArchiveDialog from './components/ArchiveDialog.vue';
import SettingsDialog from './components/SettingsDialog.vue';
import ArtworkViewer from './components/ArtworkViewer.vue';
import Icon from './components/Icon.vue';

const root = ref(null);
const b = computed(() => store.books.find(x => x.id === store.bookId) || null);
const inBook = computed(() => store.view !== 'home' && !!b.value);
const overlay = computed(() => store.overlay);
const modal = computed(() => !!(overlay.value && MODAL.has(overlay.value.k)));
const theme = computed(() => (inBook.value && b.value.theme) || 'home');
const dark = computed(() => !!(THEME_BASE[theme.value] || {}).dark);
const total = computed(() => store.books.reduce((n, x) => n + ((x.stats && x.stats.total) || 0), 0));
const updated = computed(() => (store.books.map(x => x.updatedAt || '').sort().pop() || '').slice(5));
const tabs = computed(() => (b.value ? [['list', '人物', (b.value.stats && b.value.stats.total) || 0], ['fam', b.value.familyLabel || '分组', null], ['fac', '势力', null], ['sys', '体系', null]] : []));
const own = x => { const t = THEME_BASE[x.theme]; return t ? { color: t.pri, borderColor: t.pri } : null; };
const switchTo = x => openBook(x.id, store.view === 'char' ? 'list' : store.tab);

/* ---------- 窗口宽度档位（样式里的 data-le699 等按它走） ---------- */
const size = reactive({ le559: false, le699: false, le779: false, ge700: false, ge1000: false });
let ro = null;
const measure = () => {
  const w = root.value ? root.value.clientWidth : 0;
  size.le559 = w > 0 && w <= 559; size.le699 = w > 0 && w <= 699; size.le779 = w > 0 && w <= 779;
  size.ge700 = w >= 700; size.ge1000 = w >= 1000;
};

/* ---------- 搜索：输进去停 140 毫秒再查；在人物页里搜就跳到人物列表 ---------- */
const q = ref(store.kw);
let qTimer = null;
const onQ = () => {
  clearTimeout(qTimer);
  const v = q.value;
  qTimer = setTimeout(() => {
    if (store.view === 'char') openBook(store.bookId, 'list', { kw: v });
    else { store.kw = v; store.page = 1; }
  }, 140);
};
watch(() => store.kw, v => { if (q.value !== v) q.value = v; });

/* ---------- 阅读进度浮层 ---------- */
const pin = ref(0);
watch(() => popOpen('prog'), v => { if (v) pin.value = progressOf(store.bookId); });
const savePin = () => { setProgress(pin.value); closeOverlay(); };
// 点完「+1 章」把焦点放回输入框：读完一章点一下、回车就存
const bumpPin = async () => { pin.value = Math.min(b.value ? b.value.chapters : 0, (pin.value || 0) + 1); await nextTick(); const i = root.value && root.value.querySelector('#pin'); if (i) i.focus(); };
const progF = computed(() => (progressOf(store.bookId) ? `读到第 ${fmt(progressOf(store.bookId))} 章` : '设置阅读进度'));
const progS = computed(() => (progressOf(store.bookId) ? `${fmt(progressOf(store.bookId))} 章` : '进度'));
const openSet = (tab, e) => openOverlay({ k: 'set', tab }, e ? e.currentTarget : null);

/* ---------- 焦点：换了位置把焦点交给主区；关掉弹层回到打开它的那颗按钮；打开模态对话框时焦点进对话框 ---------- */
watch(() => [store.view, store.bookId, store.tab, store.detailId, store.sect, store.page, store.famView, store.kin], async () => {
  await nextTick();
  const a = document.activeElement;
  if (a && a.closest && a.closest('.srch')) return;        // 正在搜索框里打字，不抢焦点
  const m = root.value && root.value.querySelector('.xw .main');
  if (m) { m.setAttribute('tabindex', '-1'); m.focus({ preventScroll: true }); m.scrollTop = 0; }
});
watch(() => store.overlay, async (o, prev) => {
  await nextTick();
  if (!o) {
    if (prev) { const t = store.lastTrigger; if (t && t.isConnected) t.focus(); }
    return;
  }
  if (!MODAL.has(o.k) && o.k !== 'prog') return;
  const d = root.value && root.value.querySelector('.xw [role="dialog"]');
  if (!d || d.contains(document.activeElement)) return;
  const f = d.querySelector(o.k === 'prog' ? '#pin' : 'input:not([type="hidden"]):not([type="radio"]),button:not([disabled]),select,textarea,[tabindex="0"]');
  (f || d).focus();
});

/* ---------- 键盘 ---------- */
const onKey = e => {
  const ae = document.activeElement;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((ae && ae.tagName) || '');
  if (e.key === 'Escape') {
    if (store.overlay) { e.preventDefault(); closeOverlay(); }
    else if (store.fmenu) store.fmenu = null;
    else if (store.view === 'char') closeChar();
    return;
  }
  if (e.key === 'Enter' && ae && ae.id === 'pin') { e.preventDefault(); savePin(); return; }
  if (e.key === '/' && !typing && store.view !== 'home') { e.preventDefault(); const i = root.value && root.value.querySelector('#q'); if (i) i.focus(); return; }
  if (e.key === 'Tab' && modal.value) {
    const d = root.value && root.value.querySelector('.xw [role="dialog"]');
    if (!d) return;
    const f = [...d.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex="0"]')].filter(x => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (ae === first || !d.contains(ae))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (ae === last || !d.contains(ae))) { e.preventDefault(); first.focus(); }
  }
};
// 点到浮层外面收起它
const onDown = e => {
  const t = e.target;
  if (store.fmenu && !(t.closest && (t.closest('.fmenu') || t.closest('[data-fmenu]')))) store.fmenu = null;
  if (store.overlay && !MODAL.has(store.overlay.k) && !(t.closest && (t.closest('.pop') || t.closest('[data-pop]')))) closeOverlay();
};

/* ---------- 启动 ---------- */
onMounted(async () => {
  measure();
  if (typeof ResizeObserver !== 'undefined' && root.value) { ro = new ResizeObserver(measure); ro.observe(root.value); }
  window.addEventListener('resize', measure);
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onDown);
  await boot();
  if (store.error) return;
  initComm();
  // 启动静默热更新检查（TTL 受控）
  setTimeout(async () => {
    try {
      const r = await svc.get().checkUpdates(false);
      if (r && r.updated) { store.books = svc.get().getBooks(); loadProgress(); store.dataSeq++; toast('人物库已更新'); }
    } catch {}
  }, 1500);
  // uTools 子输入框：在书架时不一定有当前书，就近选上次那本或第一本
  if (typeof utools !== 'undefined' && utools.setSubInput) {
    const search = text => {
      const v = String(text || '');
      q.value = v;
      const bid = store.bookId || (store.books[0] || {}).id;
      if (bid) openBook(bid, 'list', { kw: v });
    };
    utools.setSubInput(({ text }) => search(text), '搜索人物名 / 别名 / 拼音');
    utools.onPluginEnter(({ payload }) => { if (payload) search(payload); });
  }
});
onUnmounted(() => {
  if (ro) ro.disconnect();
  window.removeEventListener('resize', measure);
  document.removeEventListener('keydown', onKey);
  document.removeEventListener('pointerdown', onDown);
});
</script>

<template>
  <div ref="root" class="xw" :data-theme="theme" :data-dark="dark ? '1' : '0'" :data-le559="size.le559 || undefined" :data-le699="size.le699 || undefined" :data-le779="size.le779 || undefined" :data-ge700="size.ge700 || undefined" :data-ge1000="size.ge1000 || undefined">
    <div class="xw-bg" :inert="modal || undefined" :aria-hidden="modal ? 'true' : undefined">
      <header class="hd">
        <div class="hd-top">
          <template v-if="!inBook">
            <span class="seal" aria-hidden="true">阁</span>
            <h1 class="brand">小说Wiki</h1>
            <span class="hd-sub num">{{ CN[store.books.length] || store.books.length }}本书 · {{ fmt(total) }} 位人物</span>
            <span class="sp"></span>
            <span class="hd-sub num">数据更新至 {{ updated }}</span>
            <button type="button" class="btn" @click="openSet('sync', $event)"><Icon name="refresh"/>检查更新</button>
            <button type="button" class="ibtn" aria-label="设置" aria-haspopup="dialog" @click="openSet('read', $event)"><Icon name="sliders"/></button>
          </template>
          <template v-else>
            <template v-if="store.view === 'char'">
              <button type="button" class="ibtn" aria-label="返回人物列表" @click="closeChar"><Icon name="back"/></button>
              <a class="bk" href="#" :title="b.title" @click.prevent="closeChar"><span class="seal" aria-hidden="true">{{ b.sigil }}</span><span class="crumb" :title="`${b.title} · 人物`">{{ b.title }} · 人物</span></a>
            </template>
            <template v-else>
              <button type="button" class="ibtn" aria-label="返回书架" @click="goHome"><Icon name="back"/></button>
              <a class="bk" href="#" :title="b.title" @click.prevent="openBook(b.id, 'list')"><span class="seal" aria-hidden="true">{{ b.sigil }}</span><h1 class="bk-t">{{ b.title }}</h1></a>
              <button type="button" class="ibtn" data-pop aria-label="换一本书" aria-haspopup="dialog" :aria-expanded="popOpen('switch')" @click="toggleOverlay({ k: 'switch' }, $event.currentTarget)"><Icon name="chev"/></button>
            </template>
            <label class="srch"><Icon name="search"/><input type="search" id="q" name="q" aria-label="搜索人物（人名、别名、拼音）" v-model="q" placeholder="搜人名、别名、拼音" autocomplete="off" @input="onQ"><kbd aria-hidden="true">/</kbd></label>
            <button type="button" class="prog num" data-pop aria-haspopup="dialog" :aria-label="progressOf(b.id) ? `阅读进度与防剧透（当前：${progF}）` : '设置阅读进度与防剧透'" :aria-expanded="popOpen('prog')" @click="toggleOverlay({ k: 'prog' }, $event.currentTarget)"><span class="prog-f">{{ progF }}</span><span class="prog-s" aria-hidden="true">{{ progS }}</span></button>
            <button type="button" class="ibtn" data-pop aria-label="更多操作" aria-haspopup="dialog" :aria-expanded="popOpen('menu')" @click="toggleOverlay({ k: 'menu' }, $event.currentTarget)"><Icon name="more"/></button>
          </template>
        </div>
        <nav v-if="store.view === 'book'" class="tabs" aria-label="分区">
          <a v-for="[k, t, n] in tabs" :key="k" class="tab" href="#" :aria-selected="store.tab === k" :aria-current="store.tab === k ? 'page' : undefined" @click.prevent="openBook(b.id, k)">{{ t }}<span v-if="n" class="n num">{{ fmt(n) }}</span></a>
        </nav>
      </header>

      <main v-if="!store.ready" class="main" aria-busy="true">
        <div class="filters"><span class="skel" style="width:36px;height:20px"></span><span class="skel" style="width:96px;height:26px"></span><span class="skel" style="width:96px;height:26px"></span><span class="sp"></span><span class="skel" style="width:48px;height:16px"></span></div>
        <div role="status" class="sr">正在载入书目…</div>
        <div v-for="i in 8" :key="i" class="skrow"><span class="skel" :style="{ width: (64 + (i * 37) % 60) + 'px' }"></span><span class="skel skel-fill"></span><span class="skel skel-w"></span></div>
      </main>
      <BookShelf v-else-if="store.view === 'home'"/>
      <CharacterCard v-else-if="store.view === 'char'"/>
      <CharacterList v-else-if="store.tab === 'list'"/>
      <FamilyTable v-else-if="store.tab === 'fam'"/>
      <FactionGrid v-else-if="store.tab === 'fac'"/>
      <SystemLadder v-else/>
    </div>

    <!-- 浮层：阅读进度、更多操作、换一本书 -->
    <div v-if="overlay && overlay.k === 'prog' && b" class="pop" role="dialog" aria-label="阅读进度与防剧透">
      <h2>我读到哪儿了</h2>
      <div class="field">
        <label for="pin">读到第几章<span class="hint">　全书 {{ fmt(b.chapters) }} 章</span></label>
        <div class="inrow">
          <input class="in num" id="pin" type="number" min="0" :max="b.chapters" v-model.number="pin" @keydown.enter.prevent="savePin">
          <button type="button" class="btn" title="读完一章后点一下" @click="bumpPin">+1 章</button>
          <button type="button" class="btn btn-pri" @click="savePin">保存</button>
        </div>
      </div>
      <label class="switch"><input type="checkbox" :checked="store.spoiler" @change="setSpoiler($event.target.checked)">防剧透模式</label>
      <p class="hint">进度之后的经历、现状与结局会遮起来，点一下可以临时看。</p>
      <label class="switch"><input type="checkbox" :checked="store.showPortrait" @change="setShowPortrait($event.target.checked)">显示人物立绘</label>
    </div>
    <div v-else-if="overlay && overlay.k === 'menu'" class="pop" role="dialog" aria-label="更多操作">
      <div class="menu">
        <button type="button" class="btn btn-ghost" @click="openSet('sync', $event)"><Icon name="refresh"/>同步数据</button>
        <button type="button" class="btn btn-ghost" @click="openSet('read', $event)"><Icon name="sliders"/>阅读设置</button>
        <button type="button" class="btn btn-ghost" @click="openSet('chan', $event)"><Icon name="spark"/>生成通道</button>
        <button type="button" class="btn btn-ghost" @click="openOverlay({ k: 'shares' }, $event.currentTarget)"><Icon name="share"/>我的分享</button>
      </div>
    </div>
    <div v-else-if="overlay && overlay.k === 'switch'" class="pop pop-left" role="dialog" aria-label="换一本书">
      <h2>换一本书</h2>
      <div class="menu bkmenu">
        <a v-for="x in store.books" :key="x.id" href="#" :aria-current="x.id === b.id ? 'true' : undefined" @click.prevent="switchTo(x)"><span class="seal" aria-hidden="true" :style="own(x)">{{ x.sigil }}</span><span class="bkmenu-t" :title="x.title">{{ x.title }}</span><span class="hint num">{{ progText(x) }}</span></a>
      </div>
    </div>

    <!-- 模态对话框 -->
    <GenerateDialog v-if="overlay && overlay.k === 'gen'"/>
    <ShareDialog v-else-if="overlay && overlay.k === 'share'"/>
    <SharesDialog v-else-if="overlay && overlay.k === 'shares'"/>
    <ArchiveDialog v-else-if="overlay && overlay.k === 'archive'"/>
    <SettingsDialog v-else-if="overlay && overlay.k === 'set'"/>
    <ArtworkViewer v-else-if="overlay && overlay.k === 'view'"/>

    <div v-if="store.toast" class="toast" role="status">{{ store.toast }}</div>
  </div>
</template>

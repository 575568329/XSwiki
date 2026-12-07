<script setup>
// 人物列表：先分组再分行，翻页条贴在筛选行右端；筛选菜单是从筛选片下面弹出的浮层
import { computed } from 'vue';
import { store, openChar, openBook } from '../store';
import { svc } from '../api';
import { realmList, realmColor, realmText, dimName, dimOf, dimShort, pageList, TIER, fmt } from '../helpers';
import Icon from './Icon.vue';

const b = computed(() => store.books.find(x => x.id === store.bookId) || null);
const all = computed(() => { void store.dataSeq; return (b.value && svc.get().allCharacters(store.bookId)) || []; });
const dims = computed(() => (b.value && b.value.generations || []).map(dimShort));
const counts = computed(() => {
  const g = {}, f = {};
  all.value.forEach(c => { const d = dimOf(c); g[d] = (g[d] || 0) + 1; if (c.faction) f[c.faction] = (f[c.faction] || 0) + 1; });
  return { g, f };
});
const facs = computed(() => Object.keys(counts.value.f).sort((p, q) => p.localeCompare(q, 'zh')));
const realms = computed(() => { void store.dataSeq; return realmList(svc.get().getMeta(store.bookId).systemPage); });
const list = computed(() => {
  void store.dataSeq;
  const k = store.kw.trim();
  const l = k ? (svc.get().search(store.bookId, k) || []) : all.value;
  return l
    .filter(c => (!store.gen || dimOf(c) === store.gen) && (!store.fac || c.faction === store.fac))
    .sort((p, q) => (p.tier || 9) - (q.tier || 9) || (q.mentions || 0) - (p.mentions || 0));
});
const pages = computed(() => Math.max(1, Math.ceil(list.value.length / (store.per || 10))));
const cur = computed(() => Math.min(Math.max(1, store.page || 1), pages.value));
const rows = computed(() => {
  const s = list.value.slice((cur.value - 1) * store.per, cur.value * store.per);
  return s.map((c, i) => ({ c, head: !i || s[i - 1].tier !== c.tier }));
});
const go = n => { if (n >= 1 && n <= pages.value) store.page = n; };
const toggleMenu = dim => { store.fmenu = store.fmenu === dim ? null : dim; };
const pick = v => {
  const dim = store.fmenu;
  openBook(store.bookId, 'list', dim === 'fac' ? { fac: v } : { gen: v });
};
const clear = () => openBook(store.bookId, 'list', { kw: '', gen: '', fac: '' });
const menuVals = computed(() => (store.fmenu === 'fac' ? facs.value : dims.value));
const menuCur = computed(() => (store.fmenu === 'fac' ? store.fac : store.gen));
const menuN = v => (store.fmenu === 'fac' ? counts.value.f[v] : counts.value.g[v]) || 0;
</script>

<template>
  <main class="main">
    <h2 class="sr">人物列表</h2>
    <div class="filters">
      <button type="button" class="chip" data-fmenu aria-haspopup="dialog" :aria-expanded="store.fmenu === 'gen'" @click="toggleMenu('gen')">{{ dimName(b) }}：{{ store.gen || '全部' }}<Icon name="chev"/></button>
      <button v-if="facs.length" type="button" class="chip" data-fmenu aria-haspopup="dialog" :aria-expanded="store.fmenu === 'fac'" @click="toggleMenu('fac')">势力：{{ store.fac || '全部' }}<Icon name="chev"/></button>
      <span class="sp"></span>
      <span class="cnt num">{{ fmt(list.length) }} 人</span>
      <nav v-if="pages > 1" class="ptop" aria-label="翻页">
        <button type="button" class="pg" :disabled="cur <= 1" aria-label="上一页" @click="go(cur - 1)"><Icon name="prev"/></button>
        <template v-for="(n, i) in pageList(pages, cur)" :key="i">
          <span v-if="n === '…'" class="pg" aria-hidden="true">…</span>
          <button v-else type="button" class="pg" :aria-current="n === cur ? 'page' : undefined" @click="go(n)">{{ n }}</button>
        </template>
        <button type="button" class="pg" :disabled="cur >= pages" aria-label="下一页" @click="go(cur + 1)"><Icon name="next"/></button>
      </nav>
      <div v-if="store.fmenu" class="pop fmenu" role="dialog" :aria-label="store.fmenu === 'gen' ? `按${dimName(b)}筛选` : '按势力筛选'">
        <div class="menu">
          <a href="#" :aria-current="menuCur ? undefined : 'true'" @click.prevent="pick('')">全部</a>
          <a v-for="v in menuVals" :key="v" href="#" :aria-current="menuCur === v ? 'true' : undefined" @click.prevent="pick(v)">{{ v }}<span class="sp"></span><span class="cap muted num">{{ menuN(v) }}</span></a>
        </div>
      </div>
    </div>
    <ul v-if="rows.length" class="listwrap">
      <template v-for="r in rows" :key="r.c.id">
        <li v-if="r.head" class="grp">{{ TIER[r.c.tier] || '人物' }}</li>
        <li><a class="row" :class="{ 'row-lead': r.c.tier === 1 }" href="#" @click.prevent="openChar(store.bookId, r.c.id)">
          <span class="row-n"><span class="dot" :style="{ '--c': realmColor(realms, r.c) }" aria-hidden="true"></span><span class="row-name">{{ r.c.name }}</span><span v-if="r.c.aliases && r.c.aliases[0]" class="row-al" :title="r.c.aliases[0]">{{ r.c.aliases[0] }}</span></span>
          <span class="row-i" :class="{ muted: !r.c.identity }" :title="r.c.identity">{{ r.c.identity || '身份还没有整理' }}</span>
          <span class="row-r num"><span v-if="r.c.cultivation && r.c.cultivation !== '-'" class="row-rv">{{ realmText(r.c) }}</span><span>{{ r.c.firstChapter ? `第 ${fmt(r.c.firstChapter)} 章首现` : `提及 ${fmt(r.c.mentions)} 次` }}</span></span>
        </a></li>
      </template>
    </ul>
    <div v-else class="empty">
      <span class="empty-seal" aria-hidden="true">{{ b.sigil }}</span>
      <h2>{{ store.kw ? `没有找到「${store.kw}」` : '这个筛选下没有人物' }}</h2>
      <p>{{ store.kw ? '换个写法、别名或拼音再试，或者清除筛选条件。' : '换一个筛选条件，或者清除筛选。' }}</p>
      <button type="button" class="btn" @click="clear">清除搜索与筛选</button>
    </div>
  </main>
</template>

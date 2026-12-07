<script setup>
// 书架：左边「继续查阅」，右边全部书目，每本带自己的主题色与阅读进度条
import { computed } from 'vue';
import { store, openChar, openBook, progText } from '../store';
import { svc } from '../api';
import { THEME_BASE } from '../lib/themeBase';
import { CN, fmt } from '../helpers';

const total = computed(() => store.books.reduce((n, b) => n + ((b.stats && b.stats.total) || 0), 0));
const recent = computed(() => store.recent.map(r => {
  const b = store.books.find(x => x.id === r.bid);
  const c = b ? svc.get().getCharacter(r.bid, r.cid) : null;
  return b && c ? { b, c } : null;
}).filter(Boolean));
const own = b => { const c = THEME_BASE[b.theme]; return c ? { color: c.pri, borderColor: c.pri } : null; };
const pct = b => { const p = store.progress[b.id] || 0; return b.chapters ? Math.min(100, Math.round(100 * p / b.chapters)) : 0; };
</script>

<template>
  <div v-if="store.error" class="empty"><span class="empty-seal" aria-hidden="true">阁</span><h2>{{ store.error }}</h2><p>请确认插件的数据目录完整，或者重新安装插件。</p></div>
  <div v-else class="shelf">
    <aside class="shelf-side">
      <h2 class="h-eyebrow">继续查阅</h2>
      <a v-for="r in recent" :key="r.b.id + '/' + r.c.id" class="recent" href="#" @click.prevent="openChar(r.b.id, r.c.id)">
        <span class="seal" aria-hidden="true" :style="own(r.b)">{{ r.b.sigil }}</span>
        <span class="recent-t">{{ r.b.title }}</span>
        <span class="recent-p num">{{ progText(r.b) }}</span>
        <span class="recent-s">上次查看 {{ r.c.name }}</span>
      </a>
      <div class="sp"></div>
      <p class="cap muted">{{ CN[store.books.length] || store.books.length }}本书的数据都存在本机，离线也能查。</p>
    </aside>
    <section>
      <h2 class="h-eyebrow">全部书目<span class="num">{{ store.books.length }} 本</span></h2>
      <div class="shelf-grid">
        <a v-for="b in store.books" :key="b.id" class="bcard" href="#" :style="{ '--bk': (THEME_BASE[b.theme] || {}).pri || 'var(--pri)' }" @click.prevent="openBook(b.id)">
          <span class="seal" aria-hidden="true" :style="own(b)">{{ b.sigil }}</span>
          <span class="bcard-t">{{ b.title }}</span>
          <span class="bcard-a">{{ b.author }} 著</span>
          <span class="bcard-m num">{{ fmt(b.chapters) }} 章 · 收录 {{ fmt((b.stats && b.stats.total) || 0) }} 人</span>
          <span class="bcard-p num">{{ progText(b) }}</span>
          <span class="bcard-bar" aria-hidden="true"><i :style="{ width: pct(b) + '%' }"></i></span>
        </a>
      </div>
    </section>
  </div>
</template>

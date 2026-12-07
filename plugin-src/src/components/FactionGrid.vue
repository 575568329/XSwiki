<script setup>
// 势力：按阵营归类的人物卡；核心成员点了去人物列表按这个势力筛；阶段超出阅读进度的遮起来
import { computed } from 'vue';
import { store, openBook, isSp } from '../store';
import { svc } from '../api';
import { stanceText, stanceCls, fmt } from '../helpers';
import Icon from './Icon.vue';
import Veil from './Veil.vue';

const b = computed(() => store.books.find(x => x.id === store.bookId) || null);
const factions = computed(() => { void store.dataSeq; return (svc.get().getMeta(store.bookId).factions || []); });
const list = name => openBook(store.bookId, 'list', { fac: name });
</script>

<template>
  <main class="main">
    <div v-if="factions.length" class="facs">
      <article v-for="f in factions" :key="f.id || f.name" class="fac">
        <div class="fac-h"><h2>{{ f.name }}</h2><span class="bdg" :class="stanceCls(f)">{{ stanceText(f) }}</span></div>
        <p v-if="f.stanceTxt && f.stanceTxt !== stanceText(f)" class="fac-s">{{ f.stanceTxt }}</p>
        <p v-if="f.one" class="fac-o">{{ f.one }}</p>
        <div v-if="f.core && f.core.length" class="fac-c"><a v-for="n in f.core" :key="n" class="chip" href="#" @click.prevent="list(f.name)">{{ n }}</a></div>
        <p v-if="f.members != null" class="fac-m num">收录成员 {{ fmt(f.members) }} 人</p>
        <details v-if="f.stages && f.stages.length">
          <summary><Icon name="chevr"/>{{ f.stages.length }} 个阶段</summary>
          <ol>
            <li v-for="st in f.stages" :key="st.title + st.s" class="ev">
              <span class="ev-c num">第 {{ fmt(st.s) }}{{ st.e && st.e !== st.s ? '–' + fmt(st.e) : '' }} 章</span>
              <span class="ev-t">
                <Veil v-if="isSp(st.s)" :k="'fac' + f.name + st.s" :ch="st.s">{{ st.title }}{{ st.sit ? '：' + st.sit : '' }}</Veil>
                <template v-else>{{ st.title }}{{ st.sit ? '：' + st.sit : '' }}</template>
              </span>
            </li>
          </ol>
        </details>
      </article>
    </div>
    <div v-else class="empty">
      <span class="empty-seal" aria-hidden="true">{{ b.sigil }}</span>
      <h2>这本书的势力还没有整理</h2>
      <p>势力页按书的阵营归类人物。这本书暂时没有阵营数据，可以先从人物列表按归属查找。</p>
      <button type="button" class="btn btn-pri" @click="openBook(store.bookId, 'list')">去人物列表</button>
    </div>
  </main>
</template>

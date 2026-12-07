<script setup>
// 发展脉络：阶段带按章回长度铺开，阅读进度是一根朱线，线右边的阶段遮起；连续几个未读到的阶段并成一段
import { computed } from 'vue';
import { store, progressOf, isSp } from '../store';
import { fmt } from '../helpers';
import Veil from './Veil.vue';

const props = defineProps({ c: { type: Object, required: true } });
const stages = computed(() => props.c.stages || []);
const p = computed(() => progressOf(store.bookId));
const first = computed(() => (stages.value.length ? stages.value[0].chapterStart : 0));
const last = computed(() => (stages.value.length ? stages.value[stages.value.length - 1].chapterEnd || stages.value[stages.value.length - 1].chapterStart : 0));
// 没点过阶段时，跟着阅读进度走：读到哪个阶段就展开哪个
const auto = computed(() => {
  let i = stages.value.findIndex(s => p.value >= s.chapterStart && p.value <= (s.chapterEnd || s.chapterStart));
  if (i < 0) i = p.value < first.value ? 0 : stages.value.length - 1;
  return i;
});
const idx = computed(() => Math.max(0, Math.min(stages.value.length - 1, store.stg == null ? auto.value : +store.stg)));
const cx = computed(() => (last.value > first.value ? Math.max(0, Math.min(100, (100 * (p.value - first.value)) / (last.value - first.value))) : 0));
const range = x => (x.chapterEnd > x.chapterStart ? `${fmt(x.chapterStart)}–${fmt(x.chapterEnd)}` : fmt(x.chapterStart));
const segs = computed(() => {
  const out = [];
  let total = 0;
  stages.value.forEach((s, i) => {
    const len = Math.max(1, (s.chapterEnd || s.chapterStart) - s.chapterStart), prev = out[out.length - 1], hid = isSp(s.chapterStart);
    if (hid && prev && prev.hid) { prev.n++; prev.len += len; } else out.push({ i, n: 1, len, hid });
  });
  out.forEach(g => { total += g.len; });
  out.forEach(g => {
    const s = stages.value[g.i];
    g.s = s;
    g.on = idx.value >= g.i && idx.value < g.i + g.n;
    g.narrow = g.len / (total || 1) < 0.14 && s.chapterEnd > s.chapterStart;
    g.tip = g.hid ? (g.n > 1 ? `未读到的 ${g.n} 个阶段` : '未读到的阶段') : `${s.title}（第 ${range(s)} 章）`;
  });
  return out;
});
const s = computed(() => stages.value[idx.value] || {});
const dSp = computed(() => isSp(s.value.chapterStart));
const at = computed(() => p.value >= first.value && p.value <= last.value);
</script>

<template>
  <div v-if="stages.length">
    <div class="band">
      <div class="band-in">
        <div class="band-track">
          <button v-for="g in segs" :key="g.i" type="button" class="stg" :class="{ 'stg-sp': g.hid, cmp: g.narrow }" :aria-selected="g.on" :style="{ flex: g.len }" :title="g.tip" @click="store.stg = g.i">
            <template v-if="g.hid"><span class="stg-t">未读到</span><span class="stg-c">{{ g.n > 1 ? `还有 ${g.n} 个阶段` : '第 … 章' }}</span></template>
            <template v-else>
              <span class="stg-t">{{ g.s.title }}</span>
              <span class="stg-c num">
                <template v-if="g.narrow"><span class="rng-full">第 {{ range(g.s) }} 章</span><span class="rng-min">第 {{ fmt(g.s.chapterStart) }} 章</span></template>
                <template v-else>第 {{ range(g.s) }} 章</template>
              </span>
            </template>
          </button>
        </div>
        <span v-if="at" class="cursor" :style="{ '--x': cx + '%' }" aria-hidden="true"><span>读到第 {{ fmt(p) }} 章</span></span>
      </div>
    </div>
    <div class="stg-d">
      <h2>
        <Veil v-if="dSp" :k="'stg' + idx" :ch="s.chapterStart">{{ s.title }}</Veil>
        <template v-else>{{ s.title }}</template>
        <span class="cap muted num">第 {{ range(s) }} 章</span>
        <span v-if="s.cultivationAt" class="bdg">{{ s.cultivationAt }}</span>
      </h2>
      <p><Veil v-if="dSp" :k="'stg' + idx" :ch="s.chapterStart" block>{{ s.situation }}</Veil><template v-else>{{ s.situation }}</template></p>
    </div>
  </div>
  <div v-else class="empty">
    <span class="empty-seal" aria-hidden="true">{{ (store.books.find(x => x.id === store.bookId) || {}).sigil }}</span>
    <h2>还没有整理出发展阶段</h2>
    <p>阶段按原著章回划分，证据不足时不硬凑。</p>
  </div>
</template>

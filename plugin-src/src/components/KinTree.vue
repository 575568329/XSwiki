<script setup>
// 族谱图谱：以「族谱中心」那个人为界，往上全是祖先、往下只跟这个人的后代；配偶挨着本人画
// 排位与连线在 lib/kinTree.js；这里画族谱中心条与图，点人名开人物页。图比窗口宽时先缩到适宽，再宽就横向滚动
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { store, openChar, openBook } from '../store';
import { kinGraph, LX, ROW, NH } from '../lib/kinTree';

const props = defineProps({ characters: { type: Array, default: () => [] }, kin: { type: String, default: '' } });
// 族谱中心的候选：历位家主，按辈分
const HEADS = ['李木田', '李项平', '李玄宣', '李渊蛟', '李曦城', '李周巍'];
const g = computed(() => kinGraph(props.characters, props.kin, { anchors: HEADS }));
const pick = id => openBook(store.bookId, 'fam', { famView: 'tree', kin: id });
const tip = p => (p.cls === 'spouse' ? `${g.value.name(p.a)} 与 ${g.value.name(p.z)}：${p.rel || '配偶'}` : `${g.value.name(p.a)} → ${g.value.name(p.z)}：${p.rel}（记在${p.by}名下）`);
const label = computed(() => g.value ? `以${g.value.name(g.value.focus)}为中心的李家族谱图谱，共 ${g.value.nodes.length} 人、${g.value.paths.length} 条线${g.value.weak ? `，其中 ${g.value.weak} 对条目写法与世代对不上` : ''}` : '');

// 适宽：缩放不低于 0.7（再小字就看不清了），放不下就横向滚动
const wrap = ref(null), cw = ref(0);
let ro = null;
const measure = () => {
  const el = wrap.value;
  if (!el) { cw.value = 0; return; }
  const cs = getComputedStyle(el);
  cw.value = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
};
onMounted(() => { measure(); if (typeof ResizeObserver !== 'undefined' && wrap.value) { ro = new ResizeObserver(measure); ro.observe(wrap.value); } });
onUnmounted(() => { if (ro) ro.disconnect(); });
const scale = computed(() => (g.value && cw.value ? Math.max(0.7, Math.min(1, (cw.value - 2) / g.value.W)) : 1));
const dw = computed(() => (g.value ? Math.ceil(g.value.W * scale.value) : 0));
const dh = computed(() => (g.value ? Math.ceil(g.value.H * scale.value) : 0));
</script>

<template>
  <template v-if="g">
    <div class="kin-bar">
      <span class="cap muted">族谱中心</span>
      <div class="chips">
        <a v-for="id in g.anchors" :key="id" class="chip" href="#" :aria-current="id === g.focus ? 'true' : undefined" @click.prevent="pick(id)">{{ g.name(id) }}</a>
      </div>
      <span class="cap muted num">这一脉 {{ g.nodes.length }} 人{{ g.rest ? ` · 另有 ${g.rest} 人暂无亲子条目与这一脉相连` : '' }}</span>
    </div>
    <div ref="wrap" class="tree">
      <svg :viewBox="`0 0 ${g.W} ${g.H}`" :width="dw" :height="dh" role="img" :aria-label="label">
        <text v-for="(lv, i) in g.levels" :key="lv" class="tg" :x="LX - 16" :y="i * ROW + 22">{{ g.label(lv) }}</text>
        <path v-for="(p, i) in g.paths" :key="i" class="te" :class="p.cls" :d="p.d"><title>{{ tip(p) }}</title></path>
        <g v-for="n in g.nodes" :key="n.id">
          <a href="#" @click.prevent="openChar(store.bookId, n.id)">
            <rect class="tn" :class="{ 'tn-hi': n.id === g.focus, mate: !!n.mate }" :x="n.x - n.w / 2" :y="n.y - NH / 2" :width="n.w" :height="NH" rx="4"/>
            <text :x="n.x" :y="n.y">{{ g.name(n.id) }}</text>
          </a>
        </g>
      </svg>
    </div>
  </template>
  <div v-else class="empty">
    <span class="empty-seal" aria-hidden="true">{{ (store.books.find(x => x.id === store.bookId) || {}).sigil }}</span>
    <h2>这本书的关系条目还连不成谱系</h2>
    <p>族谱图谱要有「父亲／母亲」「儿子／女儿」这样的条目才画得出来。可以先用字辈纵表，或者从人物列表查找。</p>
    <button type="button" class="btn btn-pri" @click="openBook(store.bookId, 'fam', { famView: 'table' })">看字辈纵表</button>
  </div>
</template>

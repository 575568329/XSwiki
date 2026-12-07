<script setup>
// 体系页：结构完全由书目数据 systemPage v2 驱动（analysis/gen-system.mjs 生成）
//   ladder 主阶梯（低→高）、extraLadders 独立体系（玄鉴释修六阶等，各自成节）、codex 图鉴
// v1 旧数据（顶层 realms/xianji）走适配器兜底，热更新旧包不至于白屏
import { computed } from 'vue';
import { store, openBook, openChar } from '../store';
import { svc } from '../api';
import { fmt } from '../helpers';

const b = computed(() => store.books.find(x => x.id === store.bookId) || null);

// v1 兼容：desc 含 → 时拆为小徽章流（v2 数据已在生成侧预解析）
function parseSeq(desc) {
  if (!desc) return null;
  const parts = String(desc).split('→').map(s => s.trim()).filter(Boolean);
  if (parts.length < 4) return null;
  return parts.map(p => {
    const m = p.match(/^序列\s*(\d+)\s*(.*)$/);
    return m ? { n: m[1], name: m[2] || '' } : { n: '', name: p };
  });
}

const sp = computed(() => {
  void store.dataSeq;
  const raw = svc.get().getMeta(store.bookId).systemPage;
  if (!raw) return null;
  if (raw.version === 2) return raw;
  if (!Array.isArray(raw.realms)) return null;
  // v1 适配：玄鉴旧数据为高→低，其余书按低→高；释修卡若混在主阶梯里摘出为独立节
  const isXj = store.bookId === 'xuanjianxianzu';
  const all = isXj ? [...raw.realms].reverse() : raw.realms;
  const realms = all.filter(r => r.key !== 'rv-shixiu');
  const shixiu = all.filter(r => r.key === 'rv-shixiu');
  return {
    version: 1,
    theme: isXj ? 'xianzu' : 'guimi',
    ladder: { title: '境界阶梯', sub: '由低到高 · 数字为已收录人数 · 点击人名查看档案', realms },
    extraLadders: shixiu.length ? [{ key: 'shixiu', title: '释修阶位', name: '释修（僧侣→世尊）', sub: '与仙修不对称的独立体系 · 同为由低到高', stages: shixiu }] : [],
    codex: {
      title: isXj ? '仙基图鉴' : '途径图鉴',
      sub: isXj ? '已证实的仙基种类与首位证得者' : '非凡途径 · 序列 9 → 0 完整阶梯',
      entries: (raw.xianji || []).map(x => ({ ...x, seqs: parseSeq(x.desc) })),
    },
  };
});

// 每节阶梯统一为 { key, title, sub, stages }
const ladders = computed(() => {
  if (!sp.value) return [];
  const out = [{ key: 'main', title: sp.value.ladder.title, sub: sp.value.ladder.sub, stages: sp.value.ladder.realms || [] }];
  for (const xl of sp.value.extraLadders || []) out.push({ key: xl.key, title: xl.title || xl.name, sub: xl.sub || '', stages: xl.stages || xl.realms || [] });
  return out;
});

// 点人名：去掉尾部的括注，按名字对上人物就开档案，对不上去人物列表搜这个名字
const idByName = computed(() => {
  void store.dataSeq;
  const m = new Map();
  for (const c of svc.get().allCharacters(store.bookId)) if (c.name && !m.has(c.name)) m.set(c.name, c.id);
  return m;
});
const clean = raw => String(raw || '').replace(/[（(][^（）()]*[）)]$/, '').trim();
const idOf = raw => idByName.value.get(clean(raw));
const openPerson = raw => { const n = clean(raw); const id = idOf(raw); if (id) openChar(store.bookId, id); else openBook(store.bookId, 'list', { kw: n }); };
// 阶梯名里的括注另起一行（「超凡者（骑士·法师）」）
const splitName = n => { const parts = String(n).split('（'); return { head: parts.shift(), rest: parts.join('（') }; };
const descOf = d => String(d || '').replace(/^[，。、；：」』》)\s]+/, '');
</script>

<template>
  <main class="main">
    <div v-if="sp" class="sys">
      <section v-for="lad in ladders" :key="lad.key">
        <div class="lad-h"><h2>{{ lad.title }}</h2><span>{{ lad.sub }}</span></div>
        <div class="rungs">
          <div v-for="r in lad.stages" :key="r.key" class="rung" :class="{ zero: !r.count }" :style="{ '--rc': `var(${r.key},var(--sub))` }">
            <span class="rung-n"><i class="dot" aria-hidden="true"></i>{{ splitName(r.name).head }}</span>
            <span v-if="splitName(r.name).rest" class="rung-a">（{{ splitName(r.name).rest }}</span>
            <span class="rung-c num">{{ r.count ? fmt(r.count) + ' 人' : '暂无收录' }}</span>
            <span class="rung-r">
              <template v-for="(p, i) in r.reps || []" :key="i">
                <a v-if="idOf(p)" class="rep" href="#" @click.prevent="openPerson(p)">{{ clean(p) }}</a>
                <span v-else class="rep">{{ clean(p) }}</span>
              </template>
            </span>
          </div>
        </div>
      </section>
      <section v-if="sp.codex">
        <div class="lad-h"><h2>{{ sp.codex.title }}</h2><span>{{ sp.codex.sub }}</span></div>
        <div class="codex">
          <div v-for="e in sp.codex.entries" :key="e.name" class="cx">
            <b>{{ e.name }}</b>
            <a v-if="e.member && idOf(e.member)" class="rep" href="#" @click.prevent="openPerson(e.member)">{{ clean(e.member) }}</a>
            <p v-if="e.desc">{{ descOf(e.desc) }}</p>
          </div>
        </div>
      </section>
    </div>
    <div v-else class="empty">
      <span class="empty-seal" aria-hidden="true">{{ b.sigil }}</span>
      <h2>这本书的体系还没有整理</h2>
      <p>体系页陈列力量分级与设定词条。</p>
      <button type="button" class="btn btn-pri" @click="openBook(store.bookId, 'list')">去人物列表</button>
    </div>
  </main>
</template>

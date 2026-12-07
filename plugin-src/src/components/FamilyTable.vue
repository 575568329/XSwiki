<script setup>
// 世家分区：玄鉴是「字辈纵表／族谱图谱」，别的书是品第、途径、境界的人物分组卡
import { computed } from 'vue';
import { store, openChar, openBook } from '../store';
import { svc } from '../api';
import { realmList, realmColor, genNum, CN, fmt } from '../helpers';
import KinTree from './KinTree.vue';

const b = computed(() => store.books.find(x => x.id === store.bookId) || null);
const isXj = computed(() => !!b.value && b.value.familyLabel === '世家');
const all = computed(() => { void store.dataSeq; return (b.value && svc.get().allCharacters(store.bookId)) || []; });
const realms = computed(() => { void store.dataSeq; return realmList(svc.get().getMeta(store.bookId).systemPage); });
const byTier = (p, q) => (p.tier || 9) - (q.tier || 9) || (q.mentions || 0) - (p.mentions || 0);
const open = c => openChar(store.bookId, c.id);
const tree = v => openBook(store.bookId, 'fam', { famView: v });

/* ---------- 玄鉴：字辈纵表 ---------- */
const rows = computed(() => ((b.value && b.value.generations) || []).map(g => ({ g, n: genNum(g), m: /^李家(\d+)世（(.+)）$/.exec(g), mem: all.value.filter(c => c.generation === g).sort(byTier) }))
  .sort((p, q) => (p.n || 0) - (q.n || 0) || (p.g < q.g ? -1 : 1)));
const span = computed(() => { const ns = rows.value.map(r => r.n).filter(Boolean); return ns.length ? `第${Math.min(...ns)}–${Math.max(...ns)}世` : ''; });

/* ---------- 别的书：按品第／途径／境界分组 ---------- */
const gens = computed(() => (b.value && b.value.generations) || []);
const withMem = computed(() => gens.value.map(g => ({ g, mem: all.value.filter(c => c.generation === g).sort(byTier) })).filter(x => x.mem.length));
const blank = computed(() => gens.value.filter(g => !all.value.some(c => c.generation === g)));
const other = computed(() => all.value.filter(c => !c.generation || !gens.value.includes(c.generation)).sort(byTier));
const countOf = g => { const r = realms.value.find(x => x.name === g || x.name.startsWith(g) || g.startsWith(x.name)); return r ? r.count : 0; };
const more = n => (n > 16 ? `其余 ${fmt(n - 16)} 人` : '');
</script>

<template>
  <main class="main">
    <!-- 玄鉴：字辈纵表／族谱图谱 -->
    <template v-if="isXj">
      <div class="fam-hd">
        <div class="seg" role="tablist" aria-label="世家视图">
          <button type="button" role="tab" :aria-selected="store.famView !== 'tree'" @click="tree('table')">字辈纵表</button>
          <button type="button" role="tab" :aria-selected="store.famView === 'tree'" @click="tree('tree')">族谱图谱</button>
        </div>
        <span v-if="store.famView === 'tree'" class="leg"><i></i><span class="cap muted">亲子关系</span><i class="dash"></i><span class="cap muted">条目写法与世代对不上</span><i class="wed"></i><span class="cap muted">配偶</span></span>
        <span v-else class="cap muted num">李家 · {{ span }}</span>
      </div>
      <KinTree v-if="store.famView === 'tree'" :characters="all" :kin="store.kin" />
      <template v-else>
        <div v-for="r in rows" :key="r.g" class="gen-row">
          <div class="gen-l"><b>{{ r.m ? `第${CN[+r.m[1]]}世` : r.g }}</b><span>{{ r.m ? r.m[2] : '' }}{{ r.mem.length ? ` · ${fmt(r.mem.length)} 人` : '' }}</span></div>
          <div class="gen-m">
            <a v-for="c in r.mem" :key="c.id" class="gm" :class="{ dim: c.tier === 3 }" href="#" @click.prevent="open(c)"><span class="dot" :style="{ '--c': realmColor(realms, c) }" aria-hidden="true"></span>{{ c.name }}</a>
            <span v-if="!r.mem.length" class="gm more">还没有收录</span>
          </div>
        </div>
      </template>
    </template>

    <!-- 别的书：品第／途径／境界分组 -->
    <div v-else-if="withMem.length || other.length" class="paths">
      <p v-if="!withMem.length" class="paths-note">这本书的数据里还没有按{{ b.familyLabel }}归类，人物先列在下面。</p>
      <section v-for="x in withMem" :key="x.g" class="path">
        <div class="path-h"><h2 class="path-t">{{ x.g }}</h2><span class="num">{{ countOf(x.g) ? fmt(countOf(x.g)) + ' 人' : '' }}</span></div>
        <div class="gen-m">
          <a v-for="c in x.mem.slice(0, 16)" :key="c.id" class="gm" :class="{ dim: c.tier === 3 }" href="#" @click.prevent="open(c)"><span class="dot" :style="{ '--c': realmColor(realms, c) }" aria-hidden="true"></span>{{ c.name }}</a>
          <span v-if="more(x.mem.length)" class="gm more">{{ more(x.mem.length) }}</span>
        </div>
      </section>
      <section v-if="other.length" class="path">
        <div class="path-h"><h2 class="path-t">{{ b.familyLabel }}未明</h2><span class="num">{{ fmt(other.length) }} 人</span></div>
        <div class="gen-m">
          <a v-for="c in other.slice(0, 16)" :key="c.id" class="gm" :class="{ dim: c.tier === 3 }" href="#" @click.prevent="open(c)"><span class="dot" :style="{ '--c': realmColor(realms, c) }" aria-hidden="true"></span>{{ c.name }}</a>
          <span v-if="more(other.length)" class="gm more">{{ more(other.length) }}</span>
        </div>
      </section>
      <section v-if="blank.length" class="path">
        <div class="path-h"><h2 class="path-t">其余 {{ blank.length }} 个{{ b.familyLabel }}</h2><span></span></div>
        <div class="gen-m"><span class="gm more">{{ blank.slice(0, 6).join('、') }}{{ blank.length > 6 ? ' 等' : '' }} · 暂未收录人物</span></div>
      </section>
    </div>
    <div v-else class="empty">
      <span class="empty-seal" aria-hidden="true">{{ b.sigil }}</span>
      <h2>这本书没有按{{ b.familyLabel }}分组</h2>
      <p>书里没有统一的力量分级，人物请直接从人物列表查找。</p>
      <button type="button" class="btn btn-pri" @click="openBook(store.bookId, 'list')">去人物列表</button>
    </div>
  </main>
</template>

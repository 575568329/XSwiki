<script setup>
// 人物页：左立绘栏常驻（官方／我的／社区三个来源），右速答区＋分区子导航（发展脉络／关系／经历／侧写／原文／立绘）
import { ref, computed, watch, nextTick } from 'vue';
import { store, openChar, openOverlay, setSect, isSp, progressOf, toast } from '../store';
import { svc, comm, initComm } from '../api';
import { realmList, realmColor, relType, REL_ORDER, hasAppearance, localLabel, fmt } from '../helpers';
import StageBand from './StageBand.vue';
import Veil from './Veil.vue';
import Icon from './Icon.vue';
import CommImg from './CommImg.vue';

const SRC = [['official', '官方'], ['mine', '我的'], ['comm', '社区']];
const b = computed(() => store.books.find(x => x.id === store.bookId) || null);
const c = computed(() => { void store.dataSeq; return store.detailId ? svc.get().getCharacter(store.bookId, store.detailId) : null; });
const realms = computed(() => { void store.dataSeq; return realmList(svc.get().getMeta(store.bookId).systemPage); });
const p = computed(() => progressOf(store.bookId));

/* ---------- 立绘：本机库与社区列表（换人物、热更新后两样都重取；本机库变了只重取本机的，换排序只重取社区的） ---------- */
const mine = ref([]), commList = ref([]), commErr = ref(false), commLoading = ref(false);
let loadSeq = 0;
async function loadArt(what = 'all') {
  const seq = ++loadSeq, id = store.detailId, bid = store.bookId;
  if (!id) { mine.value = []; commList.value = []; commErr.value = false; commLoading.value = false; return; }
  const impl = svc.get();
  if (what !== 'comm') {
    try { mine.value = (await impl.listLocalPortraits(bid, id)) || []; } catch { mine.value = []; }
    if (seq !== loadSeq) return;
  }
  if (what === 'mine') return;
  commList.value = []; commErr.value = false; commLoading.value = true;
  try {
    await initComm();
    const d = await comm.list(bid, id, store.artSort, 1);
    if (seq !== loadSeq) return;
    commList.value = (d && d.items) || [];
  } catch { if (seq === loadSeq) commErr.value = true; }
  finally { if (seq === loadSeq) commLoading.value = false; }
}
watch(() => [store.detailId, store.portraitsDirty, store.artSort, store.dataSeq], (n, o) => {
  if (!o || n[0] !== o[0] || n[3] !== o[3]) return loadArt('all');
  if (n[1] !== o[1]) return loadArt('mine');
  if (n[2] !== o[2]) return loadArt('comm');
}, { immediate: true });

const cur = computed(() => {
  const l = store.ps === 'mine' ? mine.value : store.ps === 'comm' ? commList.value : null;
  return l && l.length ? l[Math.min(store.pi, l.length - 1)] : null;
});
const has = computed(() => ({ official: !!(c.value && c.value.portrait), mine: mine.value.length, comm: commList.value.length }));
const canGen = computed(() => !!c.value && hasAppearance(c.value) && store.showPortrait);
const genTip = computed(() => (c.value && hasAppearance(c.value) ? '按人物档案预填提示词' : '原著没有外貌描写，暂时不能生成'));
// 左栏显示什么：立绘已隐藏 / 有图 / 占位（写明为什么没有）
const pt = computed(() => {
  if (!c.value) return { kind: 'hidden', text: '' };
  if (!store.showPortrait) return { kind: 'hidden', text: '立绘已隐藏' };
  if (store.ps === 'official') return c.value.portrait ? { kind: 'img', url: c.value.portrait } : { kind: 'empty', text: '还没有官方立绘' };
  if (cur.value) return store.ps === 'mine' ? { kind: 'img', url: cur.value.dataUrl } : { kind: 'comm', path: cur.value.thumbUrl };
  return { kind: 'empty', text: store.ps === 'mine' ? '你还没有生成过' : commErr.value ? '社区服务连不上' : '还没有人分享' };
});
const setPs = k => { store.ps = k; store.pi = 0; };
const openGen = (e, preset) => openOverlay({ k: 'gen', bid: store.bookId, cid: store.detailId, ...(preset || {}) }, e.currentTarget);
const openShare = e => openOverlay({ k: 'share', bid: store.bookId, cid: store.detailId }, e.currentTarget);
const openArchive = e => openOverlay({ k: 'archive', bid: store.bookId, cid: store.detailId, tab: 'prompt' }, e.currentTarget);
const openView = (v, i, e) => openOverlay({ k: 'view', v, bid: store.bookId, cid: store.detailId, i }, e.currentTarget);
function delMine(m) {
  svc.get().deleteLocalPortrait(store.bookId, store.detailId, m.f);
  store.pi = 0;
  store.portraitsDirty = Date.now();
  toast('已删除这张立绘');
}

/* ---------- 速答区 ---------- */
const statusSp = computed(() => !!c.value && store.spoiler && (c.value.lastChapter ? c.value.lastChapter > p.value : true));
const lastSp = computed(() => !!c.value && store.spoiler && c.value.lastChapter > p.value);
const stages = computed(() => (c.value && c.value.stages) || []);
const relGroups = computed(() => {
  const g = {};
  for (const rr of (c.value && c.value.relationships) || []) { const t = relType(rr.relation || ''); (g[t] = g[t] || []).push(rr); }
  return REL_ORDER.filter(t => g[t]).map(t => ({ t, list: g[t] }));
});
const nameId = computed(() => {
  void store.dataSeq;
  const m = new Map();
  for (const x of svc.get().allCharacters(store.bookId)) if (x.name && !m.has(x.name)) m.set(x.name, x.id);
  return m;
});
const pers = computed(() => {
  const P = (c.value && c.value.persona) || {};
  return [['外貌', P.appearance], ['性格', (P.personality || []).join(' · ')], ['动机', P.motivation], ['轨迹', P.arc]].filter(([, v]) => v);
});
const quotes = computed(() => ((c.value && c.value.evidence) || []).map(e => { const m = String(e).match(/^【(.+?)】\s*(.*)$/); return m ? { by: m[1], text: m[2] } : { by: '', text: String(e) }; }));
const timeline = computed(() => (c.value && c.value.timeline) || []);
const firstHid = computed(() => timeline.value.findIndex(t => isSp(t.chapter)));
const secs = computed(() => {
  const x = c.value || {};
  return [
    ['stg', '发展脉络', stages.value.length], ['rel', '关系', (x.relationships || []).length], ['tl', '经历', timeline.value.length],
    ['pers', '侧写', null], ['qt', '原文', quotes.value.length], ['art', '立绘', mine.value.length + commList.value.length || null],
  ];
});

/* ---------- 分区滚动位置：换分区再回来还在原处 ---------- */
const secEl = ref(null);
const memo = new Map();
watch(() => [store.detailId, store.sect], async () => { await nextTick(); if (secEl.value) secEl.value.scrollTop = memo.get(store.detailId + '/' + store.sect) || 0; });
const onScroll = () => { if (secEl.value) memo.set(store.detailId + '/' + store.sect, secEl.value.scrollTop); };
</script>

<template>
  <main v-if="c" class="main flush">
    <div class="ch">
      <div class="ch-l">
        <figure v-if="pt.kind === 'img'" class="pt"><img :src="pt.url" alt=""></figure>
        <figure v-else-if="pt.kind === 'comm'" class="pt"><CommImg :path="pt.path" alt=""></CommImg></figure>
        <div v-else class="pt-empty"><b aria-hidden="true">{{ pt.kind === 'hidden' ? b.sigil : c.name[0] }}</b><span>{{ pt.text }}</span></div>
        <div class="ch-tools">
          <div class="seg" role="tablist" aria-label="立绘来源">
            <button v-for="[k, t] in SRC" :key="k" type="button" role="tab" :aria-selected="store.ps === k" @click="setPs(k)">{{ t }}<span v-if="k !== 'official' && has[k]" class="num">{{ has[k] }}</span></button>
          </div>
          <div class="pt-acts">
            <button type="button" class="btn btn-pri" :disabled="!canGen" :title="genTip" @click="openGen($event)"><Icon name="spark"/>生成立绘</button>
            <button v-if="(store.ps === 'official' && c.portrait) || cur" type="button" class="btn" aria-label="查看大图" title="查看大图" @click="openView(store.ps, store.pi, $event)"><Icon name="expand"/></button>
            <button v-if="store.ps === 'official' && c.portrait && (c.promptText || c.archiveText)" type="button" class="btn" title="立绘档案：生成提示词与着装档案" @click="openArchive($event)"><Icon name="doc"/>档案</button>
          </div>
        </div>
      </div>
      <div class="ch-r">
        <div class="ch-hd">
          <h1 class="ch-name">{{ c.name }}<span v-if="c.aliases && c.aliases.length" class="ch-alias">{{ c.aliases.slice(0, 3).join(' · ') }}</span></h1>
          <p class="ch-meta">
            <span v-if="c.cultivation && c.cultivation !== '-'"><span class="dot" :style="{ '--c': realmColor(realms, c) }" aria-hidden="true"></span>{{ c.cultivation }}</span>
            <span v-if="c.faction">{{ c.faction }}</span>
            <span v-if="c.gender">{{ c.gender }}</span>
          </p>
          <p class="ch-id">{{ c.identity || c.oneLiner || '身份还没有整理' }}</p>
          <p v-if="c.toProtagonist" class="ch-tp"><b>与主线</b>{{ c.toProtagonist }}</p>
          <p v-if="c.status" class="ch-st"><span>现状</span><Veil v-if="statusSp" k="status" :ch="c.lastChapter || p + 1" label="">{{ c.status }}</Veil><span v-else>{{ c.status }}</span></p>
          <p class="ch-num num">
            <template v-if="c.firstChapter"><span>首现第 {{ fmt(c.firstChapter) }} 章</span><span>最近出场第 <Veil v-if="lastSp" k="last" :ch="c.lastChapter" label="">{{ fmt(c.lastChapter) }}</Veil><template v-else>{{ fmt(c.lastChapter) }}</template> 章</span></template>
            <span>原著提及 {{ fmt(c.mentions) }} 次</span>
          </p>
        </div>
        <nav class="subnav" aria-label="人物档案分区">
          <a v-for="[k, t, n] in secs" :key="k" class="tab" href="#" :aria-selected="store.sect === k" :aria-current="store.sect === k ? 'page' : undefined" @click.prevent="setSect(k)">{{ t }}<span v-if="n" class="n num">{{ n }}</span></a>
        </nav>
        <div ref="secEl" class="ch-sec" tabindex="0" @scroll.passive="onScroll">
          <!-- 发展脉络 -->
          <template v-if="store.sect === 'stg'"><StageBand :c="c"/></template>

          <!-- 关系：按类型分组 -->
          <div v-else-if="store.sect === 'rel' && relGroups.length" class="relwrap">
            <section v-for="g in relGroups" :key="g.t" class="relg">
              <h2>{{ g.t }}<span class="n num">{{ g.list.length }}</span></h2>              <template v-for="rr in g.list" :key="rr.name + rr.relation">
                <a v-if="nameId.get(rr.name)" class="rel" href="#" @click.prevent="openChar(store.bookId, nameId.get(rr.name))"><span class="rel-n">{{ rr.name }}</span><span class="rel-r">{{ rr.relation }}</span></a>
                <div v-else class="rel"><span class="rel-n">{{ rr.name }}</span><span class="rel-r">{{ rr.relation }}</span></div>
              </template>
            </section>
          </div>
          <div v-else-if="store.sect === 'rel'" class="empty"><span class="empty-seal" aria-hidden="true">{{ b.sigil }}</span><h2>还没有整理出关系</h2><p>关系取自原著，证据不足时留空。</p></div>

          <!-- 经历：章回时间线，游标之后逐条遮起 -->
          <ol v-else-if="store.sect === 'tl' && timeline.length" class="tl">
            <template v-for="(t, i) in timeline" :key="t.chapter + ':' + i">
              <li v-if="i === firstHid" class="ev-cur" aria-hidden="true"><span>{{ p ? `读到第 ${fmt(p)} 章` : '还没开始读，下面都遮着' }}</span></li>
              <li class="ev"><span class="ev-c">第 {{ fmt(t.chapter) }} 章</span><span class="ev-t"><Veil v-if="isSp(t.chapter)" :k="'tl' + t.chapter" :ch="t.chapter">{{ t.event }}</Veil><template v-else>{{ t.event }}</template></span></li>
            </template>
          </ol>
          <div v-else-if="store.sect === 'tl'" class="empty"><span class="empty-seal" aria-hidden="true">{{ b.sigil }}</span><h2>还没有整理出经历</h2><p>经历按章回排列，证据不足时留空。</p></div>

          <!-- 侧写 -->
          <dl v-else-if="store.sect === 'pers' && pers.length" class="pers"><template v-for="[k, v] in pers" :key="k"><dt>{{ k }}</dt><dd>{{ v }}</dd></template></dl>
          <div v-else-if="store.sect === 'pers'" class="empty"><span class="empty-seal" aria-hidden="true">{{ b.sigil }}</span><h2>侧写还没有整理</h2><p>外貌、性格、动机与轨迹取自原著，证据不足时留空。</p></div>

          <!-- 原文摘录 -->
          <template v-else-if="store.sect === 'qt' && quotes.length"><blockquote v-for="(q, i) in quotes" :key="i" class="qt"><b v-if="q.by">{{ q.by }}</b>{{ q.text }}</blockquote></template>
          <div v-else-if="store.sect === 'qt'" class="empty"><span class="empty-seal" aria-hidden="true">{{ b.sigil }}</span><h2>还没有摘录原文</h2><p>原文摘录按章号标注，证据不足时留空。</p></div>

          <!-- 立绘：我的（可删）＋社区（热门／最新，可分享） -->
          <template v-else-if="store.sect === 'art'">
            <div class="sect-h">
              <h2>我的立绘<span v-if="mine.length" class="n num">{{ mine.length }} 张</span></h2>
              <button type="button" class="btn" :class="{ 'btn-pri': !mine.length }" :disabled="!canGen" :title="genTip" @click="openGen($event)"><Icon name="spark"/>生成立绘</button>
            </div>
            <div v-if="mine.length" class="ag">
              <figure v-for="(m, i) in mine" :key="m.f" class="agc">
                <button type="button" class="agc-v" :aria-label="`我保存的立绘，${localLabel(m)}`" @click="openView('mine', i, $event)"><img :src="m.dataUrl" alt="" loading="lazy"></button>
                <figcaption class="agc-l" :title="localLabel(m) + (m.src === 'community' ? ' · 社区收藏' : '')">{{ localLabel(m) }}{{ m.src === 'community' ? ' · 社区' : '' }}</figcaption>
                <button type="button" class="agc-del" aria-label="删除这张立绘" title="删除" @click="delMine(m)"><Icon name="close"/></button>
              </figure>
            </div>
            <p v-else class="hint art-none">还没有为{{ c.name }}保存过立绘。</p>
            <div class="sect-h">
              <h2>社区立绘<span v-if="commList.length" class="n num">{{ commList.length }} 张</span></h2>
              <div class="seg" role="group" aria-label="社区立绘排序">
                <button type="button" :aria-pressed="store.artSort !== 'new'" @click="store.artSort = 'hot'">热门</button>
                <button type="button" :aria-pressed="store.artSort === 'new'" @click="store.artSort = 'new'">最新</button>
              </div>
              <button type="button" class="btn" :class="{ 'btn-pri': mine.length }" :disabled="!mine.length" :title="mine.length ? '' : '先生成一张立绘，再回来分享'" @click="openShare($event)"><Icon name="share"/>分享我的立绘</button>
            </div>
            <div v-if="commErr" class="err" role="alert"><Icon name="alert"/><span>社区服务连不上。可能是离线，或者服务器正在维护；本机的立绘与档案不受影响。<button type="button" class="btn btn-ghost" @click="loadArt('comm')">重试</button></span></div>
            <div v-else-if="commList.length" class="ag">
              <figure v-for="(m, i) in commList" :key="m.id" class="agc">
                <button type="button" class="agc-v" :aria-label="`${m.nickname} 分享的立绘，${m.likes} 人喜欢`" @click="openView('comm', i, $event)"><CommImg :path="m.thumbUrl" loading="lazy"/></button>
                <figcaption class="agc-l" :title="m.title || m.nickname">{{ m.nickname }}</figcaption>
              </figure>
            </div>
            <div v-else-if="!commLoading" class="empty">
              <span class="empty-seal" aria-hidden="true">{{ b.sigil }}</span>
              <h2>还没有人分享{{ c.name }}的立绘</h2>
              <p>{{ mine.length ? '把你的立绘分享出去，让后来查这个人物的书友第一眼看到他。' : '生成一张满意的立绘后，可以分享到这里。' }}</p>
              <button v-if="mine.length" type="button" class="btn btn-pri" @click="openShare($event)"><Icon name="share"/>分享我的立绘</button>
              <button v-else type="button" class="btn btn-pri" :disabled="!canGen" :title="genTip" @click="openGen($event)"><Icon name="spark"/>生成立绘</button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </main>
</template>

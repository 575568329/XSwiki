<script setup>
// 大图查看：官方／我的／社区三来源。官方与社区的可以喜欢、盖章（妙绝贴泪燃笑）；社区的还能存到我的立绘、举报
// （社区列表接口不回生成参数，「复用参数」没有东西可复用，2026-12-07 去掉了）
// 翻页只在同一来源有多张时出现；社区图走 preload 磁盘缓存
import { ref, computed, onMounted } from 'vue';
import { store, closeOverlay, openOverlay, toast } from '../store';
import { svc, comm, initComm } from '../api';
import { STAMPS, REPORTS, localLabel } from '../helpers';
import Icon from './Icon.vue';
import CommImg from './CommImg.vue';

const o = store.overlay;                                   // { k:'view', v:'official'|'mine'|'comm', bid, cid, i }
const v = o.v;
const c = ref(svc.get().getCharacter(o.bid, o.cid));
const list = ref([]), idx = ref(o.i || 0);
const likes = ref(0), liked = ref(false), reactions = ref({}), myStamps = ref([]);
const reactOn = ref(false);                                // 官方图：社区服务答了才给喜欢与盖章
const saved = ref(false), reportOpen = ref(false), reportCode = ref('porn');

const item = computed(() => (v === 'official' ? null : list.value[Math.min(idx.value, Math.max(0, list.value.length - 1))] || null));
const many = computed(() => v !== 'official' && list.value.length > 1);
const meta = computed(() => (v === 'official' ? '官方立绘' : v === 'comm' && item.value ? `${item.value.nickname || '书友'} · ${item.value.ratio || '2:3'} · 社区立绘` : `本机保存 · ${item.value ? localLabel(item.value) : ''}`));
const alt = computed(() => `${c.value ? c.value.name : ''}的立绘`);

function takeComm(it) {                                   // 社区图的喜欢与盖章状态
  if (!it) return;
  likes.value = it.likes || 0; liked.value = !!it.liked; reactions.value = it.reactions || {};
  myStamps.value = it.myStamp ? [it.myStamp] : (it.myReacts || []);
  saved.value = (svc.get().listLocalPortraits(o.bid, o.cid) || []).some(x => x.from === it.id);
}
onMounted(async () => {
  if (v === 'mine') list.value = svc.get().listLocalPortraits(o.bid, o.cid) || [];
  else if (v === 'comm') {
    try { await initComm(); list.value = ((await comm.list(o.bid, o.cid, 'hot', 1)).items) || []; } catch { list.value = []; }
    reactOn.value = true;
    takeComm(item.value);
  } else {
    try { await initComm(); const d = await comm.official(o.bid, o.cid); if (d) { likes.value = d.likes || 0; liked.value = !!d.liked; reactions.value = d.reactions || {}; myStamps.value = d.myReacts || []; reactOn.value = true; } } catch {}
  }
});
const step = d => { idx.value = (idx.value + d + list.value.length) % list.value.length; reportOpen.value = false; if (v === 'comm') takeComm(item.value); };
const artId = () => (v === 'official' ? `off-${o.bid}-${o.cid}` : item.value.id);
const oops = () => toast('操作失败，稍后再试');

async function toggleLike() {
  const on = !liked.value;
  liked.value = on; likes.value += on ? 1 : -1;             // 乐观更新，失败回滚
  try {
    const r = await comm.like(artId(), on);
    if (r && r.ok) { likes.value = r.data.likes; liked.value = r.data.liked; }
    else { liked.value = !on; likes.value -= on ? 1 : -1; oops(); }
  } catch { liked.value = !on; likes.value -= on ? 1 : -1; oops(); }
}
async function stamp(code) {
  const has = myStamps.value.includes(code);
  myStamps.value = has ? myStamps.value.filter(x => x !== code) : [...myStamps.value, code];
  reactions.value = { ...reactions.value, [code]: Math.max(0, (reactions.value[code] || 0) + (has ? -1 : 1)) };
  try {
    const r = await comm.react(artId(), code, !has);
    if (r && r.ok) { reactions.value = r.data.reactions || {}; myStamps.value = r.data.myReacts || []; }
    else oops();
  } catch { oops(); }
}
async function saveMine() {
  if (saved.value || !item.value) return;
  try {
    const dataUrl = await comm.fetchDisplay(item.value.displayUrl);
    const r = await svc.get().saveLocalPortrait(o.bid, o.cid, dataUrl, { src: 'community', from: item.value.id, fromAuthor: item.value.nickname, prompt: item.value.prompt || '', model: item.value.model || '' });
    if (!r || !r.ok) { toast(r && r.error === 'web' ? '本地立绘库仅 uTools 环境可用' : '保存失败'); return; }
    saved.value = true;
    store.portraitsDirty = Date.now();
    svc.get().track?.('download', { from: item.value.id });
    toast('已存到我的立绘');
  } catch { toast('下载失败，请重试'); }
}
const openArchive = () => openOverlay({ k: 'archive', bid: o.bid, cid: o.cid, tab: 'prompt', local: v === 'mine' ? item.value : null }, null);
async function sendReport() {
  let r = null;
  try { r = await comm.report(item.value.id, reportCode.value); } catch {}
  reportOpen.value = false;
  toast(r && r.ok ? '举报已提交，我们会尽快处理' : '提交失败，稍后再试');
}
</script>

<template>
  <div class="viewer" role="dialog" aria-modal="true" aria-label="查看大图">
    <figure>
      <button v-if="many" type="button" class="ibtn vnav" aria-label="上一张" @click="step(-1)"><Icon name="prev"/></button>
      <img v-if="v === 'official' && c" :src="c.portrait" :alt="alt">
      <img v-else-if="v === 'mine' && item" :src="item.dataUrl" :alt="alt">
      <CommImg v-else-if="item" :path="item.displayUrl" :alt="alt"></CommImg>
      <button v-if="many" type="button" class="ibtn vnav next" aria-label="下一张" @click="step(1)"><Icon name="next"/></button>
    </figure>
    <aside>
      <button type="button" class="ibtn vclose" aria-label="关闭" @click="closeOverlay"><Icon name="close"/></button>
      <div class="sp">
        <h2>{{ c ? c.name : '' }}</h2>
        <p>{{ meta }}</p>
        <template v-if="v === 'comm' || reactOn">
          <button type="button" class="like" :class="{ on: liked }" :aria-pressed="liked" @click="toggleLike"><Icon name="heart"/><span class="num">{{ likes }}</span></button>
          <div class="stamps" role="group" aria-label="盖章">
            <button v-for="[code, full] in STAMPS" :key="code" type="button" class="stamp" :aria-pressed="myStamps.includes(code)" :title="full" @click="stamp(code)">{{ code }}<i v-if="reactions[code]" class="num">{{ reactions[code] }}</i></button>
          </div>
        </template>
        <span class="bdg">AI 绘</span>
        <fieldset v-if="reportOpen" class="fs">
          <legend class="lab">举报原因</legend>
          <label v-for="[val, t] in REPORTS" :key="val" class="radio"><input type="radio" name="sreport" :value="val" v-model="reportCode">{{ t }}</label>
          <button type="button" class="btn" @click="sendReport">提交举报</button>
        </fieldset>
      </div>
      <div class="vops">
        <template v-if="v === 'official'">
          <button v-if="c && (c.promptText || c.archiveText)" type="button" class="btn" @click="openArchive"><Icon name="doc"/>立绘档案</button>
        </template>
        <template v-else-if="v === 'comm'">
          <button type="button" class="btn btn-pri" :disabled="saved" @click="saveMine">{{ saved ? '已在我的立绘' : '存到我的立绘' }}</button>
          <button type="button" class="btn btn-ghost" :aria-expanded="reportOpen" @click="reportOpen = !reportOpen">举报</button>
        </template>
        <template v-else><button type="button" class="btn" @click="openArchive"><Icon name="doc"/>查看参数</button></template>
      </div>
    </aside>
  </div>
</template>

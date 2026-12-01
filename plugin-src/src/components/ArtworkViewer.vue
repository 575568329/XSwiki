<script setup>
// 社区/官方大图查看器（方案 §6.3 + r4：官方立绘也可点赞落印，统一走本组件）
// 落印=单字印章闲章（§6.10：圆框朱砂/阴阳文映射/盖章动效）；操作条按 kind 裁剪
import { ref, computed, onMounted } from 'vue';
import { store } from '../store';
import { svc, comm } from '../api';
import Icon from './Icon.vue';
import CommImg from './CommImg.vue';

const STAMPS = [
  { code: '妙', full: '传神' }, { code: '绝', full: '绝美' }, { code: '贴', full: '贴脸 · 符合原著想象' },
  { code: '泪', full: '泪目' }, { code: '燃', full: '热血' }, { code: '笑', full: '有趣' },
];
const REPORTS = [
  { code: 'porn', label: '色情低俗' }, { code: 'violence', label: '暴力血腥' },
  { code: 'illegal', label: '内容不合规' }, { code: 'impersonation', label: '冒充或盗用' }, { code: 'other', label: '其他' },
];
const REJECT_TEXT = { content: '内容不合规', offchar: '与角色形象明显不符', quality: '画质过差', rights: '疑似侵权或真人肖像', other: '其他' };

const v = computed(() => store.viewerArt || {});
const isOfficial = computed(() => v.value.kind === 'official');
const likes = ref(0);
const liked = ref(false);
const reactions = ref({});
const myReacts = ref([]);
const stampPanel = ref(false);
const reportOpen = ref(false);
const reportCode = ref('porn');
const saved = ref(false); // 已在我的立绘
const justStamped = ref('');
const officialChar = ref(null); // 官方图取 promptText 用

const reactionList = computed(() => Object.entries(reactions.value).sort((a, b) => b[1] - a[1]));
const displaySrc = computed(() => isOfficial.value ? v.value.src : ''); // 社区图走 CommImg（磁盘缓存），官方图本机已有 src

onMounted(async () => {
  if (isOfficial.value) {
    officialChar.value = svc.get().getCharacter(v.value.bookId, v.value.cid);
    const d = await comm.official(v.value.bookId, v.value.cid);
    if (d) { likes.value = d.likes; liked.value = d.liked; reactions.value = d.reactions; myReacts.value = d.myReacts; }
  } else {
    likes.value = v.value.item.likes;
    liked.value = v.value.item.liked;
    reactions.value = v.value.item.reactions || {};
    myReacts.value = v.value.item.myStamp ? [v.value.item.myStamp] : [];
    const list = svc.get().listLocalPortraits?.(v.value.bookId, v.value.cid) || [];
    saved.value = list.some(x => x.from === v.value.item.id);
  }
});

function close() { store.viewerArt = null; }
async function toggleLike() {
  const on = !liked.value;
  liked.value = on; likes.value += on ? 1 : -1; // 乐观更新，失败回滚
  const r = await comm.like(artId(), on);
  if (r.ok) { likes.value = r.data.likes; liked.value = r.data.liked; }
  else { liked.value = !on; likes.value -= on ? 1 : -1; window.__toast?.('操作失败，稍后再试'); }
}
function artId() { return isOfficial.value ? `off-${v.value.bookId}-${v.value.cid}` : v.value.item.id; }
async function stamp(code) {
  const has = myReacts.value.includes(code);
  const next = has ? myReacts.value.filter(x => x !== code) : [...myReacts.value, code];
  myReacts.value = next;
  if (!has) { justStamped.value = code; setTimeout(() => justStamped.value = '', 300); }
  const r = await comm.react(artId(), code, !has);
  if (r.ok) { reactions.value = r.data.reactions; myReacts.value = r.data.myReacts; }
}
async function download() {
  if (saved.value) return;
  try {
    const dataUrl = await comm.fetchDisplay(v.value.item.displayUrl);
    const r = svc.get().saveLocalPortrait(v.value.bookId, v.value.cid, dataUrl, {
      src: 'community', from: v.value.item.id, fromAuthor: v.value.item.nickname,
      prompt: v.value.item.prompt || '', model: v.value.item.model || '',
    });
    if (!r.ok) { window.__toast?.(r.error === 'web' ? '本地立绘库仅 uTools 环境可用' : '保存失败'); return; }
    saved.value = true;
    store.portraitsDirty = Date.now(); // CharacterCard watch 刷新本地库
    svc.get().track?.('download', { from: v.value.item.id });
    window.__toast?.('已存入本机立绘库');
  } catch { window.__toast?.('下载失败，请重试'); }
}
function reusePrompt() {
  close();
  store.genTarget = { bookId: v.value.bookId, cid: v.value.cid, name: v.value.name, presetPrompt: v.value.item.prompt || '' };
}
async function submitReport() {
  const r = await comm.report(v.value.item.id, reportCode.value);
  window.__toast?.(r.ok ? '已收到，人工核实' : '提交失败');
  reportOpen.value = false;
}
function openArchive() {
  if (officialChar.value && (officialChar.value.promptText || officialChar.value.archiveText)) {
    store.promptView = { name: v.value.name, prompt: officialChar.value.promptText, archive: officialChar.value.archiveText };
  }
}
</script>

<template>
  <div id="artViewer" @click.self="close">
    <div class="av-box">
      <span class="av-close" @click="close"><Icon name="x" :size="15"/></span>
      <img v-if="displaySrc" class="av-img" :src="displaySrc" alt="" @click="close">
      <CommImg v-else class="av-img" :path="v.item.displayUrl" @click="close" />
      <span class="av-ai">AI 绘</span>
      <div class="av-info">
        <div class="av-line1">
          <span class="av-title">{{ isOfficial ? '官方立绘' : (v.item.title || '（无题）') }}</span>
          <button class="av-like" :class="{ on: liked }" @click="toggleLike">
            <Icon name="heart" :size="13"/>{{ likes }}</button>
        </div>
        <div v-if="!isOfficial" class="av-author">{{ v.item.nickname }} · {{ v.item.ratio }}</div>
        <div class="av-stamps">
          <span v-for="[code, n] in reactionList.slice(0, 4)" :key="code" class="stamp s20"
            :class="{ on: myReacts.includes(code) }" :title="code + ' × ' + n" @click="stamp(code)">{{ code }}<i>{{ n }}</i></span>
          <button class="av-stampbtn" @click="stampPanel = !stampPanel">盖章＋</button>
        </div>
        <div v-if="stampPanel" class="av-stamppanel">
          <button v-for="s in STAMPS" :key="s.code" class="stamp s36"
            :class="{ on: myReacts.includes(s.code), drop: justStamped === s.code }"
            :title="s.full" @click="stamp(s.code)">{{ s.code }}</button>
        </div>
        <div class="av-ops">
          <template v-if="isOfficial">
            <button v-if="officialChar && (officialChar.promptText || officialChar.archiveText)" @click="openArchive">立绘档案</button>
          </template>
          <template v-else>
            <button @click="download">{{ saved ? '已在我的立绘' : '存到我的立绘' }}</button>
            <button @click="reusePrompt">复用参数</button>
            <button @click="reportOpen = !reportOpen">举报</button>
          </template>
        </div>
        <div v-if="reportOpen" class="av-report">
          <label v-for="r in REPORTS" :key="r.code"><input type="radio" :value="r.code" v-model="reportCode">{{ r.label }}</label>
          <button @click="submitReport">提交</button>
        </div>
      </div>
    </div>
  </div>
</template>

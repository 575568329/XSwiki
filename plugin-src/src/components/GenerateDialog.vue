<script setup>
// 生成立绘：风格／比例／张数／通道 ＋ 按人物档案预填的提示词 → 候选格 → 存为我的立绘／以这张重生成
// 选项名与提示词拼法沿用改版前的弹窗；张与张之间由 preload 的串行队列隔开
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { store, closeOverlay, toast, setSect, openOverlay } from '../store';
import { svc } from '../api';
import { STYLES, CHANNELS, prefill, hasAppearance } from '../helpers';
import Dialog from './Dialog.vue';
import Icon from './Icon.vue';

const o = store.overlay;                                   // { k:'gen', bid, cid, prompt?, style?, n? }
const c = ref(svc.get().getCharacter(o.bid, o.cid));
const nameOf = (arr, v) => (arr.find(x => String(x[0]) === String(v)) || arr[0])[1];
const openSet = () => openOverlay({ k: 'set', tab: 'chan' }, null);   // 去配置通道；回来要重新打开这个弹窗

const style = ref(o.style || 'guofeng'), ratio = ref('2:3'), n = ref(o.n || 1), chan = ref('auto');
const step = ref('form');                                  // form 表单 | run 生成中 | done 出结果 | fail 全部失败
const text = ref(o.prompt != null ? o.prompt : prefill(c.value, o.style || 'guofeng'));
const results = ref([]), picked = ref(-1), wait = ref(0), err = ref(''), running = ref(false);
const channels = ref(null);
const edited = computed(() => text.value.trim() !== prefill(c.value, style.value).trim());
// 通道选了方舟或本地服务却还没配置：提示去设置，生成按钮先不可用
const needCfg = computed(() => chan.value !== 'auto' && chan.value !== 'pollinations' && !!channels.value && !channels.value[chan.value]);
const canGo = computed(() => !running.value && !!text.value.trim() && !needCfg.value);
let timer = null, alive = true;

onMounted(async () => { try { channels.value = await svc.get().checkGenChannels(); } catch { channels.value = { doubao2api: false, ark: false, pollinations: true }; } });
onUnmounted(() => { alive = false; clearInterval(timer); });

const setStyle = v => { const was = edited.value; style.value = v; if (!was) text.value = prefill(c.value, v); };
const opts = computed(() => [
  { name: '风格', arr: STYLES, cur: style.value, set: setStyle },
  { name: '比例', arr: [['2:3', '2:3'], ['1:1', '1:1']], cur: ratio.value, set: v => { ratio.value = v; } },
  { name: '张数', arr: [[1, '1 张'], [2, '2 张'], [4, '4 张']], cur: n.value, set: v => { n.value = +v; } },
  { name: '通道', arr: CHANNELS, cur: chan.value, set: v => { chan.value = v; } },
]);
const niceErr = e => {
  const s = String(e || '');
  if (/402|429|limit|too many|rate/i.test(s)) return '请求被限流，稍后再试，或者换一个通道';
  if (/HTTP 5\d\d|timeout|abort|fetch failed|网络|不可达/i.test(s)) return '生成服务暂时连不上，稍后再试，或者换一个通道';
  return s || '生成失败';
};

// 「以这张重生成」：只出一张；那张带 seed 的沿用 seed（各通道对 seed 的支持不一，带不动的就只沿用提示词）
async function runGen(seedLock, one) {
  if (running.value) return;
  running.value = true; step.value = 'run'; err.value = ''; picked.value = -1; wait.value = 0;
  const count = one ? 1 : n.value;
  results.value = Array.from({ length: count }, () => ({}));
  timer = setInterval(() => { wait.value++; }, 1000);
  const impl = svc.get(), bid = o.bid, cid = o.cid;
  for (let i = 0; i < count; i++) {
    if (!alive) break;
    const r = await impl.generatePortrait({ bookId: bid, cid, prompt: text.value, ratio: ratio.value, channel: chan.value, seed: seedLock != null ? seedLock : undefined });
    results.value[i] = r && r.ok ? { dataUrl: r.dataUrl, seed: r.seed, model: r.model } : { error: niceErr(r && r.error) };
    impl.track?.('gen_result', { channel: (r && r.channel) || chan.value, ok: !!(r && r.ok), bookId: bid });
  }
  clearInterval(timer);
  running.value = false;
  if (!alive) return;
  if (!results.value.some(r => r.dataUrl)) { step.value = 'fail'; err.value = (results.value[0] && results.value[0].error) || '生成失败'; return; }
  step.value = 'done';
  picked.value = results.value.findIndex(r => r.dataUrl);
}

async function save() {
  const it = results.value[picked.value];
  if (!it || !it.dataUrl) return;
  const r = await svc.get().saveLocalPortrait(o.bid, o.cid, it.dataUrl, { seed: it.seed, prompt: text.value, model: it.model, channel: chan.value === 'auto' ? '' : chan.value, src: 'generated' });
  if (!r || !r.ok) { toast(r && r.error === 'web' ? '本地立绘库仅 uTools 环境可用（浏览器预览不可保存）' : '保存失败：' + ((r && r.error) || '')); return; }
  store.portraitsDirty = Date.now();
  store.ps = 'mine'; store.pi = 0;
  setSect('art');
  closeOverlay();
  toast(r.evicted && r.evicted.length ? `已存到我的立绘（本机达 20 张上限，淘汰最旧 ${r.evicted.length} 张）` : '已存到我的立绘');
}
</script>

<template>
  <Dialog id="dlg-gen" title="生成立绘" :who="c ? c.name : ''" @close="closeOverlay">
    <template v-if="step === 'form'">
      <div class="opt-rows">
        <div v-for="op in opts" :key="op.name" class="opt-row">
          <span>{{ op.name }}</span>
          <div class="set" role="group" :aria-label="op.name">
            <button v-for="[v, t] in op.arr" :key="v" type="button" class="chip" :aria-pressed="String(op.cur) === String(v)" @click="op.set(v)">{{ t }}</button>
          </div>
        </div>
      </div>
      <div v-if="needCfg" class="notice"><Icon name="alert"/><span>这个通道还没有配置，暂时用不了。<button type="button" class="btn btn-ghost" @click="openSet">去设置</button></span></div>
      <div v-if="c && !hasAppearance(c)" class="notice"><Icon name="alert"/><span>原著里还没有整理出{{ c.name }}的外貌。提示词里的「（此处填写人物外貌描述）」需要你先换成原文描写，不然画出来的人不对。</span></div>
      <div class="field">
        <label for="gprompt">提示词</label>
        <textarea class="in" id="gprompt" rows="4" v-model="text"></textarea>
        <span class="hint">按人物档案自动预填，可以改。<button v-if="edited" type="button" class="btn btn-ghost" @click="text = prefill(c, style)">还原预填</button></span>
      </div>
    </template>
    <div v-else class="gen-sum">
      <span>{{ nameOf(STYLES, style) }}</span><span>{{ ratio }}</span><span>{{ results.length || n }} 张</span><span>{{ nameOf(CHANNELS, chan) }}</span>
      <button type="button" class="btn btn-ghost" @click="step = 'form'">改参数</button>
    </div>
    <div v-if="step === 'run'" class="wait" role="status"><Icon name="refresh"/>已等待 {{ wait }} 秒{{ wait > 45 ? ' · 免费通道偶尔排队，可以继续等，或者取消后换通道' : '' }}</div>
    <div v-if="step === 'fail'" class="err" role="alert"><Icon name="alert"/><span>{{ err }}<button type="button" class="btn btn-ghost" @click="runGen()">重试</button></span></div>
    <div v-if="results.length" class="results" role="group" aria-label="生成结果">
      <template v-for="(r, i) in results" :key="i">
        <button v-if="r.dataUrl" type="button" class="res" :aria-pressed="picked === i" :aria-label="`第 ${i + 1} 张，点选后保存`" @click="picked = i"><img :src="r.dataUrl" alt=""></button>
        <div v-else-if="r.error" class="res"><div class="res-err"><Icon name="alert"/><span>{{ r.error }}</span></div></div>
        <div v-else class="res"><div class="skel"></div></div>
      </template>
    </div>
    <template #foot>
      <template v-if="step === 'done'">
        <button type="button" class="btn" @click="closeOverlay">关闭</button>
        <button type="button" class="btn" :disabled="picked < 0" @click="runGen(results[picked] && results[picked].seed, true)">以这张重生成</button>
        <button type="button" class="btn btn-pri" :disabled="picked < 0" @click="save">存为我的立绘</button>
      </template>
      <template v-else>
        <button type="button" class="btn" @click="closeOverlay">取消</button>
        <span class="sp"></span>
        <button type="button" class="btn btn-pri" :disabled="!canGo" @click="runGen()"><Icon name="spark"/>{{ step === 'run' ? '生成中…' : '生成立绘' }}</button>
      </template>
    </template>
  </Dialog>
</template>

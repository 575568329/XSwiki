<script setup>
// 生成弹窗（docs/立绘中心与社区方案.md §6.5，交互蓝本=docs/用户自生成立绘方案.md §三·b）
// 风格/比例/张数 chips + 通道行 + 预填可编辑提示词 + 候选格 + 保存/以此重生成
// 保存 = saveLocalPortrait(src=generated) + 选中记忆；关闭弹窗由 CharacterCard watch 刷新本地库
import { ref, computed, watch, onMounted } from 'vue';
import { store } from '../store';
import { svc } from '../api';
import Icon from './Icon.vue';

const STYLES = {
  guofeng: { label: '国风厚涂', prefix: '国风厚涂插画，半写实厚涂画风，油画式笔触，无描线，体积光影厚重，国风游戏CG质感' },
  shuimo: { label: '水墨', prefix: '水墨古风插画，水墨晕染，留白意境，宣纸质感，写意笔法' },
  dongman: { label: '动漫', prefix: '日系动漫插画，赛璐璐上色，清晰描线，明亮通透色彩' },
  juzhao: { label: '剧照', prefix: '电影感写实插画，影视剧照构图，自然光，细腻胶片质感' },
};
const CHANNELS = [
  { v: 'auto', label: '自动' },
  { v: 'pollinations', label: '免费直连' },
  { v: 'ark', label: '豆包·Seedream' },
  { v: 'doubao2api', label: '本地服务' },
];

const styleKey = ref('guofeng');
const ratio = ref('2:3');
const count = ref(1);
const channel = ref('auto');
const prompt = ref('');
const edited = ref(false);
const channels = ref(null);
const running = ref(false);
const waitSec = ref(0);
let waitTimer = null;
const results = ref([]); // {dataUrl,seed,model} | {error,channel}
const picked = ref(-1);
const char = ref(null);

const basePrompt = computed(() => {
  if (!char.value) return '';
  const st = char.value.stages || [];
  const adult = st.length ? st[st.length - 1] : null;
  // 回退链：visualLine（t1 精修）→ 阶段 visual → persona.appearance（深提取档案，剥"名字："前缀）
  // 展示设计 §9.1：无原文依据不编造——全空时 onlyFill 提示用户自填人物描述
  const persona = char.value.persona;
  const dossier = persona && persona.appearance ? persona.appearance.replace(/^[^：:]{1,12}[：:]\s*/, '') : '';
  const vis = (adult && adult.visual) || char.value.visualLine || dossier;
  return `${STYLES[styleKey.value].prefix}，全身立绘：${vis || '（此处填写人物外貌描述）'}。超高细节，发丝级细节`;
});
const noDossier = computed(() => {
  if (!char.value) return false;
  const st = char.value.stages || [];
  const adult = st.length ? st[st.length - 1] : null;
  const persona = char.value.persona;
  return !((adult && adult.visual) || char.value.visualLine || (persona && persona.appearance));
});
watch([basePrompt, styleKey], () => { if (!edited.value) prompt.value = basePrompt.value; });

onMounted(async () => {
  const t = store.genTarget;
  if (!t) return;
  char.value = svc.get().getCharacter(t.bookId, t.cid);
  prompt.value = basePrompt.value;
  if (t.presetPrompt) { prompt.value = t.presetPrompt; edited.value = true; } // 复用参数回填（查看器入口）
  try { channels.value = await svc.get().checkGenChannels(); }
  catch { channels.value = { doubao2api: false, ark: false, pollinations: true }; }
});

function close() { store.genTarget = null; }
function restore() { edited.value = false; prompt.value = basePrompt.value; }
function pickChannel(v) {
  if (v === 'ark' && channels.value && !channels.value.ark) { window.__toast?.('未配置火山方舟 Key：右上角 ⚙ 设置 → 生成通道 填写'); return; }
  channel.value = v;
}
async function generate(seedLock) {
  if (running.value || !prompt.value.trim()) return;
  running.value = true;
  waitSec.value = 0;
  waitTimer = setInterval(() => waitSec.value++, 1000);
  const n = seedLock != null ? 1 : count.value;
  results.value = Array.from({ length: n }, () => ({}));
  picked.value = -1;
  const t = store.genTarget;
  const impl = svc.get();
  for (let i = 0; i < n; i++) {
    const r = await impl.generatePortrait({
      bookId: t.bookId, cid: t.cid, prompt: prompt.value, ratio: ratio.value,
      channel: channel.value, seed: seedLock != null ? seedLock : undefined,
    });
    results.value[i] = r.ok ? { dataUrl: r.dataUrl, seed: r.seed, model: r.model } : { error: r.error, channel: r.channel };
    impl.track?.('gen_result', { channel: r.channel || channel.value, ok: !!r.dataUrl, bookId: t.bookId }); // 通道健康度观测
  }
  clearInterval(waitTimer);
  running.value = false;
}
async function save() {
  const it = results.value[picked.value];
  if (!it || !it.dataUrl) return;
  const t = store.genTarget;
  const r = svc.get().saveLocalPortrait(t.bookId, t.cid, it.dataUrl, {
    seed: it.seed, prompt: prompt.value, model: it.model,
    channel: channel.value === 'auto' ? '' : channel.value, src: 'generated',
  });
  if (!r.ok) { window.__toast?.(r.error === 'web' ? '本地立绘库仅 uTools 环境可用（浏览器预览不可保存）' : '保存失败：' + (r.error || '')); return; }
  svc.get().setPortraitSelection(t.bookId, t.cid, r.file); // 保存即选中，卡片立即可见
  window.__toast?.(r.evicted && r.evicted.length ? `已保存（本机达 20 张上限，淘汰最旧 ${r.evicted.length} 张）` : '已保存到本机立绘库');
  close();
}
</script>

<template>
  <div id="genModal" @click.self="close">
    <div class="gd-box">
      <div class="gd-hd">✦ 生成立绘<span class="gd-name">{{ store.genTarget?.name }}</span>
        <span class="gd-x" title="关闭" @click="close"><Icon name="x" :size="13"/></span></div>

      <div class="gd-chips">
        <span class="gd-cap">风格</span>
        <button v-for="(s, k) in STYLES" :key="k" :class="{ on: styleKey === k }" @click="styleKey = k">{{ s.label }}</button>
        <span class="gd-cap">比例</span>
        <button v-for="r in ['2:3', '1:1']" :key="r" :class="{ on: ratio === r }" @click="ratio = r">{{ r }}</button>
        <span class="gd-cap">张数</span>
        <button v-for="n in [1, 2, 4]" :key="n" :class="{ on: count === n }" @click="count = n">{{ n }}</button>
      </div>
      <div class="gd-chips">
        <span class="gd-cap">通道</span>
        <button v-for="c in CHANNELS" :key="c.v" :class="{ on: channel === c.v, dim: c.v !== 'auto' && c.v !== 'pollinations' && channels && !channels[c.v === 'ark' ? 'ark' : 'doubao2api'] }"
          @click="pickChannel(c.v)">{{ c.label }}</button>
      </div>

      <textarea class="gd-prompt" v-model="prompt" rows="4" placeholder="提示词（自动预填，可编辑）" @input="edited = true"></textarea>
      <div class="gd-promptbar">
        <span v-if="noDossier" class="gd-nodossier">该角色暂无外貌档案（visualLine 批次未覆盖），请把"（此处填写人物外貌描述）"替换为原文外貌后再生成</span>
        <span v-else-if="edited" class="gd-edited">已修改 <a @click.prevent="restore">还原⟲</a></span>
        <span v-else class="gd-hint">按人物卡片自动预填 · 成年阶段形象</span>
      </div>

      <div class="gd-actions">
        <button class="gd-go" :disabled="running || !prompt.trim()" @click="generate()">
          <Icon name="sparkles" :size="13"/> {{ running ? '生成中…' : '生成' }}</button>
        <button class="gd-cancel" @click="close">取消</button>
      </div>
      <div v-if="running" class="gd-wait">已等待 {{ waitSec }} 秒{{ waitSec > 45 ? ' · 免费通道偶发排队，可继续等或取消后换通道' : '' }}</div>

      <div v-if="results.length" class="gd-results">
        <template v-for="(r, i) in results" :key="i">
          <div class="gd-cell" :class="{ on: picked === i }" @click="r.dataUrl && (picked = i)">
            <div v-if="running && !r.dataUrl && !r.error" class="gd-skel"></div>
            <img v-else-if="r.dataUrl" :src="r.dataUrl" alt="">
            <div v-else class="gd-err" :title="r.error">失败<br>{{ (r.error || '').slice(0, 40) }}</div>
          </div>
        </template>
        <div class="gd-ops">
          <button :disabled="picked < 0" @click="save">保存为立绘</button>
          <button :disabled="picked < 0 || !results[picked]?.dataUrl" title="同提示词重出一张（免费通道可锁定 seed）"
            @click="generate(results[picked].seed)">以此重生成</button>
        </div>
      </div>
    </div>
  </div>
</template>

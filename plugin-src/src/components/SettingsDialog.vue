<script setup>
// 设置：阅读设置／生成通道／数据同步
// 数据同步分两步（检查 → 立即同步），检查走 preload 的只比对模式；同步会重取书目并让各页重新取数
import { ref, computed, watch, onMounted } from 'vue';
import { store, closeOverlay, toast, setSpoiler, setShowPortrait, setProgress, setPer, progressOf, bookOf, loadProgress, PER_OPTIONS } from '../store';
import { svc } from '../api';
import { MODELS } from '../helpers';
import Dialog from './Dialog.vue';
import Icon from './Icon.vue';

const TABS = [['read', '阅读设置'], ['chan', '生成通道'], ['sync', '数据同步']];
const tab = ref((store.overlay && store.overlay.tab) || 'read');
const b = computed(() => bookOf(store.bookId));

/* ---------- 阅读设置 ---------- */
const pin = ref(progressOf(store.bookId));
watch(() => [tab.value, store.bookId], () => { pin.value = progressOf(store.bookId); });
const savePin = () => { setProgress(pin.value); closeOverlay(); };

/* ---------- 生成通道 ---------- */
const cfg = ref({ arkKey: '', arkModel: '', d2aUrl: '', channel: 'auto' });
const test = ref('');                                      // '' | wait | ok | fail
onMounted(() => { try { cfg.value = { ...cfg.value, ...(svc.get().getGenConfig() || {}) }; } catch {} });
const saveCfg = () => { try { cfg.value = svc.get().setGenConfig({ ...cfg.value }); } catch {} };
async function testChan() {
  test.value = 'wait';
  try { const r = await svc.get().checkGenChannels(); test.value = r && (r.ark || r.doubao2api) ? 'ok' : 'fail'; }
  catch { test.value = 'fail'; }
}

/* ---------- 数据同步 ---------- */
const sync = ref('idle');                                  // idle | check | new | run | done | latest | fail
const pending = ref([]), synced = ref([]);
const updated = computed(() => { const d = store.books.map(x => x.updatedAt || '').sort().pop(); return d ? `${+d.slice(5, 7)} 月 ${+d.slice(8, 10)} 日` : '—'; });
const syncText = computed(() => ({
  idle: '可以随时检查有没有新的章节与人物',
  check: '正在检查…',
  new: `远端有新的章节与人物（${pending.value.length} 本：${pending.value.slice(0, 3).join('、')}${pending.value.length > 3 ? ' 等' : ''}）`,
  run: '正在同步',
  done: `刚刚同步完${synced.value.length ? ' ' + synced.value.length + ' 本' : ''}，已是最新`,
  latest: '检查过了，已是最新',
  fail: '连不上数据服务器，请检查网络后重试',
}[sync.value] || ''));
async function check() {
  sync.value = 'check';
  try {
    const r = await svc.get().checkUpdates(true, { dry: true });
    if (!r || r.skipped === 'offline' || r.skipped === 'no-server' || /^net-/.test(r.skipped || '')) { sync.value = 'fail'; return; }
    pending.value = r.pending || [];
    sync.value = pending.value.length ? 'new' : 'latest';
  } catch { sync.value = 'fail'; }
}
async function syncNow() {
  sync.value = 'run';
  try {
    const r = await svc.get().checkUpdates(true);
    if (r && r.updated) {
      store.books = svc.get().getBooks();
      loadProgress();
      store.dataSeq++;                                     // 各页据此重取人物数据
      synced.value = [...(r.added || []), ...(r.changed || [])];
      toast(`${synced.value.length} 本书的数据已同步`);
      sync.value = 'done';
    } else if (r && r.skipped === 'offline') sync.value = 'fail';
    else sync.value = 'latest';
  } catch { sync.value = 'fail'; }
}
</script>

<template>
  <Dialog id="dlg-set" title="设置" @close="closeOverlay">
    <div class="seg" role="tablist" aria-label="设置分区">
      <button v-for="[k, t] in TABS" :key="k" type="button" role="tab" :aria-selected="tab === k" @click="tab = k">{{ t }}</button>
    </div>

    <template v-if="tab === 'read'">
      <label class="switch"><input type="checkbox" :checked="store.spoiler" @change="setSpoiler($event.target.checked)">防剧透模式</label>
      <div v-if="b" class="set-row">
        <span>我读到第几章<span class="hint">　{{ b.title }}</span></span>
        <span class="inrow"><input class="in num" type="number" min="0" :max="b.chapters" v-model.number="pin" aria-label="我读到第几章" @keydown.enter.prevent="savePin"><button type="button" class="btn btn-pri" @click="savePin">保存</button></span>
      </div>
      <label class="switch"><input type="checkbox" :checked="store.showPortrait" @change="setShowPortrait($event.target.checked)">显示人物立绘</label>
      <div class="set-row">
        <span>人物列表每页</span>
        <span class="seg" role="group" aria-label="每页条数"><button v-for="n in PER_OPTIONS" :key="n" type="button" :aria-pressed="store.per === n" @click="setPer(n)">{{ n }} 条</button></span>
      </div>
    </template>

    <template v-else-if="tab === 'chan'">
      <div class="field"><label for="ckey">方舟 Key</label><input class="in" id="ckey" type="password" placeholder="火山方舟 API Key" v-model="cfg.arkKey" autocomplete="off" @change="saveCfg"></div>
      <div class="field"><label for="cmodel">模型</label><input class="in" id="cmodel" list="xw-models" v-model="cfg.arkModel" @change="saveCfg"><datalist id="xw-models"><option v-for="m in MODELS" :key="m" :value="m"></option></datalist></div>
      <div class="field"><label for="curl">本地服务</label><input class="in" id="curl" type="url" placeholder="http://127.0.0.1:9090" v-model="cfg.d2aUrl" @change="saveCfg"></div>
      <p class="hint">豆包同款 Seedream 走方舟 Key（火山引擎注册送免费额度）；免费直连无需配置。</p>
      <div class="inrow">
        <button type="button" class="btn" :disabled="test === 'wait'" @click="testChan">测试连接</button>
        <span v-if="test === 'ok'" class="hint" role="status"><Icon name="check"/>连接正常</span>
        <span v-else-if="test === 'fail'" class="hint" role="alert"><Icon name="alert"/>连不上，检查地址或 Key</span>
      </div>
    </template>

    <template v-else>
      <p class="small">本地数据更新至 {{ updated }}，{{ syncText }}。</p>
      <div v-if="sync === 'run'" class="field" role="status">
        <span class="lab">正在同步{{ pending.length ? ` ${pending.length} 本` : '' }}…</span>
        <div class="bar indet" role="progressbar" aria-label="同步进度"><i></i></div>
      </div>
      <div v-else class="inrow">
        <button v-if="sync === 'new'" type="button" class="btn btn-pri" @click="syncNow">立即同步</button>
        <button v-else type="button" class="btn" :class="{ 'btn-pri': sync === 'idle' || sync === 'fail' }" :disabled="sync === 'check'" @click="check"><Icon name="refresh"/>{{ sync === 'check' ? '检查中…' : sync === 'fail' ? '重试' : sync === 'done' || sync === 'latest' ? '再查一次' : '检查更新' }}</button>
      </div>
    </template>

    <template #foot><button type="button" class="btn" @click="closeOverlay">完成</button></template>
  </Dialog>
</template>

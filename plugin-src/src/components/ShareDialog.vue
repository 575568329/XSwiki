<script setup>
// 分享弹窗（方案 §6.6）：选本机一张生成图 + 标题 + 署名二选一（匿名/utools 昵称）+ 合规勾选 → 上传走人工审核
import { ref, computed, onMounted } from 'vue';
import { store } from '../store';
import { svc, comm, addMyShare } from '../api';
import Icon from './Icon.vue';

const t = computed(() => store.shareTarget || {});
const locals = ref([]);      // 本机 generated 图
const pick = ref(null);      // 选中的文件名
const title = ref('');
const nickType = ref('anonymous');
const agreed = ref(false);
const sending = ref(false);
const utoolsNick = ref('');

const picked = computed(() => locals.value.find(x => x.f === pick.value));

onMounted(() => {
  const list = svc.get().listLocalPortraits(t.value.bookId, t.value.cid) || [];
  locals.value = list.filter(x => x.src === 'generated' || x.src === 'community'); // 本机任何自有图均可分享
  if (locals.value.length) pick.value = locals.value[0].f;
  try {
    if (typeof utools !== 'undefined' && utools.getUser) {
      const u = utools.getUser();
      if (u && u.nickname) { utoolsNick.value = u.nickname; }
    }
  } catch {}
});

function close() { store.shareTarget = null; }
async function submit() {
  if (!picked.value || !agreed.value || sending.value) return;
  sending.value = true;
  const r = await comm.upload(t.value.bookId, t.value.cid, picked.value.dataUrl, {
    nicknameType: nickType.value,
    nickname: nickType.value === 'utools' ? utoolsNick.value : '',
    title: title.value, prompt: picked.value.prompt || '', model: picked.value.model || '', ratio: '2:3',
  });
  sending.value = false;
  if (!r.ok) {
    window.__toast?.((r.error && r.error.code === 429) ? '分享太频繁，明天再试' : '提交失败：' + ((r.error && r.error.msg) || '网络异常'));
    return;
  }
  addMyShare(r.data.id);
  svc.get().track?.('share_submit', { bookId: t.value.bookId, cid: t.value.cid });
  window.__toast?.('已提交，等待人工审核（一般 24 小时内）');
  close();
}
</script>

<template>
  <div id="shareModal" @click.self="close">
    <div class="sd-box">
      <div class="sd-hd">分享到社区<span class="sd-name">{{ t.name }}</span>
        <span class="sd-x" @click="close"><Icon name="x" :size="13"/></span></div>
      <div class="sd-body">
        <img v-if="picked" class="sd-thumb" :src="picked.dataUrl" alt="">
        <div class="sd-form">
          <div v-if="!locals.length" class="sd-empty">本机还没有立绘——先在卡片页生成一张，再回来分享</div>
          <template v-else>
            <select v-model="pick">
              <option v-for="x in locals" :key="x.f" :value="x.f">{{ x.src === 'community' ? '（社区收藏）' : '本机生成' }} · {{ new Date(x.ts).toLocaleDateString() }}</option>
            </select>
            <input v-model="title" maxlength="50" placeholder="标题（选填，≤50 字）">
            <div class="sd-nick">
              <span>署名</span>
              <label><input type="radio" value="anonymous" v-model="nickType">匿名 · 书友</label>
              <label v-if="utoolsNick"><input type="radio" value="utools" v-model="nickType">{{ utoolsNick }}</label>
            </div>
          </template>
        </div>
      </div>
      <label class="sd-agree"><input type="checkbox" v-model="agreed">我确认内容合规；AI 生成图将保留 AI 标识</label>
      <div class="sd-ft">
        <span class="sd-hint">提交后人工审核，一般 24 小时内出结果</span>
        <button class="sd-cancel" @click="close">取消</button>
        <button class="sd-go" :disabled="!picked || !agreed || sending" @click="submit">{{ sending ? '提交中…' : '提交分享' }}</button>
      </div>
    </div>
  </div>
</template>

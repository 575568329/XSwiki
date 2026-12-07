<script setup>
// 分享到社区：选一张本机保存的立绘＋标题＋署名＋合规勾选，提交后人工审核
import { ref, computed, onMounted } from 'vue';
import { store, closeOverlay, openOverlay, toast } from '../store';
import { svc, comm, addMyShare } from '../api';
import { localLabel } from '../helpers';
import Dialog from './Dialog.vue';
import Icon from './Icon.vue';

const o = store.overlay;                                   // { k:'share', bid, cid }
const c = ref(svc.get().getCharacter(o.bid, o.cid));
const mine = ref([]), pick = ref(null), title = ref(''), nick = ref('anonymous'), nickName = ref('');
const agreed = ref(false), sending = ref(false), step = ref('form'), err = ref('');

onMounted(() => {
  const list = svc.get().listLocalPortraits(o.bid, o.cid) || [];   // 本机保存的图（自己生成的、从社区存的）都能分享
  mine.value = list.filter(x => x.src === 'generated' || x.src === 'community');
  if (mine.value.length) pick.value = 0;
  try {
    const u = typeof utools !== 'undefined' && utools.getUser ? utools.getUser() : null;
    if (u && u.nickname) nickName.value = u.nickname;
  } catch {}
});
const picked = computed(() => mine.value[pick.value]);
const canSend = computed(() => !!picked.value && agreed.value && !sending.value);
const goGen = () => openOverlay({ k: 'gen', bid: o.bid, cid: o.cid }, null);

async function submit() {
  if (!canSend.value) return;
  sending.value = true;
  let r;
  try {
    r = await comm.upload(o.bid, o.cid, picked.value.dataUrl, {
      nicknameType: nick.value, nickname: nick.value === 'utools' ? nickName.value : '',
      title: title.value, prompt: picked.value.prompt || '', model: picked.value.model || '', ratio: '2:3',
    });
  } catch { r = { ok: false, error: { msg: '网络异常' } }; }
  sending.value = false;
  if (!r || !r.ok) { step.value = 'fail'; err.value = r && r.error && r.error.code === 429 ? '分享太频繁，明天再试' : '提交失败：' + ((r && r.error && r.error.msg) || '网络异常'); return; }
  addMyShare(r.data.id, o.bid, o.cid);
  svc.get().track?.('share_submit', { bookId: o.bid, cid: o.cid });
  step.value = 'done';
}
</script>

<template>
  <Dialog id="dlg-share" title="分享到社区" :who="c ? c.name : ''" @close="closeOverlay">
    <!-- 已提交 -->
    <div v-if="step === 'done'" class="empty empty-in"><span class="empty-seal" aria-hidden="true"><Icon name="check"/></span><h2>已提交，等待人工审核</h2><p>一般 24 小时内出结果。通过后会出现在{{ c ? c.name : '这位人物' }}的「社区立绘」里。</p></div>
    <!-- 本机还没有图 -->
    <div v-else-if="!mine.length" class="empty empty-in"><span class="empty-seal" aria-hidden="true">{{ c ? c.name[0] : '立' }}</span><h2>本机还没有立绘</h2><p>先在人物页生成一张，再回来分享。</p><button type="button" class="btn btn-pri" @click="goGen">去生成</button></div>
    <!-- 表单 -->
    <template v-else>
      <div v-if="step === 'fail'" class="err" role="alert"><Icon name="alert"/><span>{{ err }}<button type="button" class="btn btn-ghost" @click="submit">重试</button></span></div>
      <fieldset class="fs">
        <legend class="lab">选一张本机立绘</legend>
        <div class="picklist">
          <label v-for="(m, i) in mine" :key="m.f" class="pick" :class="{ on: pick === i }">
            <input type="radio" name="spick" :value="i" :checked="pick === i" @change="pick = i">
            <img :src="m.dataUrl" alt="">
            <span :title="`本机保存 · ${localLabel(m)}`">{{ localLabel(m) }}{{ m.src === 'community' ? ' · 社区' : '' }}</span>
          </label>
        </div>
      </fieldset>
      <div class="field"><label for="stitle">标题<span class="hint">　选填，不超过 50 字</span></label><input class="in" id="stitle" maxlength="50" v-model="title" placeholder="给这张立绘起个名字"></div>
      <fieldset class="fs">
        <legend class="lab">署名</legend>
        <label class="radio"><input type="radio" name="snick" value="anonymous" v-model="nick">匿名 · 书友</label>
        <label v-if="nickName" class="radio"><input type="radio" name="snick" value="utools" v-model="nick">用我的 uTools 昵称（{{ nickName }}）</label>
      </fieldset>
      <label class="switch"><input type="checkbox" v-model="agreed">我确认内容合规；AI 生成图将保留 AI 标识</label>
    </template>
    <template #foot>
      <template v-if="step === 'done'"><button type="button" class="btn btn-pri" @click="closeOverlay">完成</button></template>
      <template v-else-if="mine.length">
        <button type="button" class="btn" @click="closeOverlay">取消</button>
        <span class="hint">提交后人工审核，一般 24 小时内出结果</span>
        <button type="button" class="btn btn-pri" :disabled="!canSend" @click="submit">{{ sending ? '提交中…' : '提交分享' }}</button>
      </template>
    </template>
  </Dialog>
</template>

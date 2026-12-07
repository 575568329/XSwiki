<script setup>
// 我的分享：本机记下的分享 id → 社区服务查审核状态；删除先在本机问一句，不必弹系统确认框
// 服务端只回 id 与审核状态，「是谁的」从本机记的那一笔里取；本人删过的（removed）不再列
import { ref, onMounted } from 'vue';
import { closeOverlay, toast } from '../store';
import { svc, comm, myShares, removeMyShare, initComm } from '../api';
import { SHARE_TXT } from '../helpers';
import Dialog from './Dialog.vue';
import CommImg from './CommImg.vue';

const items = ref([]), loading = ref(true), fail = ref(false), confirmId = ref('');
async function load() {
  loading.value = true; fail.value = false;
  const ids = myShares().map(x => x.id);
  try { await initComm(); items.value = ids.length ? ((await comm.mine(ids)) || []).filter(s => !s.removed) : []; } catch { items.value = []; fail.value = true; }
  loading.value = false;
}
onMounted(load);
const who = s => {
  const rec = myShares().find(x => x.id === s.id) || {};
  const c = rec.bid ? svc.get().getCharacter(rec.bid, rec.cid) : null;
  return (c && c.name) || s.title || s.characterName || '人物';
};
const badge = s => (s.status === 'pass' ? 'st-ally' : s.status === 'reject' ? 'st-enemy' : 'st-neutral');
async function remove(id) {
  const r = await comm.remove(id).catch(() => null);
  confirmId.value = '';
  if (r && r.ok) { removeMyShare(id); toast('已删除这条分享'); load(); } else toast('删除失败，稍后再试');
}
</script>

<template>
  <Dialog id="dlg-mine" title="我的分享" @close="closeOverlay">
    <template v-if="items.length">
      <template v-for="s in items" :key="s.id">
        <div v-if="confirmId === s.id" class="shr-confirm" role="alertdialog" aria-label="确认删除">
          <span>删除后，其他书友就看不到这张分享。原本机立绘不受影响。</span>
          <button type="button" class="btn btn-pri" @click="remove(s.id)">删除</button>
          <button type="button" class="btn" @click="confirmId = ''">先不删</button>
        </div>
        <div v-else class="shr">
          <CommImg :path="'/img/' + s.id + '/thumb.webp'" alt=""/>
          <div><b>{{ who(s) }}</b><span class="bdg" :class="badge(s)">{{ SHARE_TXT[s.status] || s.status || '审核中' }}</span><span v-if="s.status === 'reject'" class="hint">· {{ s.reject_note || s.rejectNote || '未通过审核' }}</span></div>
          <button type="button" class="btn btn-ghost" @click="confirmId = s.id">删除</button>
        </div>
      </template>
    </template>
    <p v-else-if="loading" class="hint">正在查询…</p>
    <p v-else-if="fail" class="hint">社区服务连不上，稍后再试。本机的立绘与档案不受影响。</p>
    <p v-else class="hint">还没有分享过。在人物页的「社区立绘」里可以分享你的作品。</p>
    <template #foot><button type="button" class="btn" @click="closeOverlay">关闭</button></template>
  </Dialog>
</template>

<script setup>
// 社区立绘区（方案 §6.2）：角色卡"关系网"之后的折叠区。网格 thumb-only、点赞角标、AI 绘角标、防剧透沿用
import { ref, watch } from 'vue';
import { store } from '../store';
import { comm } from '../api';
import Icon from './Icon.vue';
import CommImg from './CommImg.vue';

const props = defineProps({ bookId: String, cid: String, name: String });
const open = ref(false);
const sort = ref('hot');
const items = ref([]);
const total = ref(0);
const page = 1;
const loading = ref(false);
const offline = ref(false);

async function load(reset) {
  if (reset) { items.value = []; }
  loading.value = true;
  try {
    const d = await comm.list(props.bookId, props.cid, sort.value, 1);
    items.value = d.items;
    total.value = d.total;
    offline.value = false;
  } catch { offline.value = true; }
  loading.value = false;
}
watch(open, v => { if (v && !items.value.length) load(true); });
watch(sort, () => load(true));

function openViewer(it) { store.viewerArt = { kind: 'community', bookId: props.bookId, cid: props.cid, name: props.name, item: it }; }
function share() { store.shareTarget = { bookId: props.bookId, cid: props.cid, name: props.name }; }
</script>

<template>
  <div class="sect aw" :class="{ open }">
    <div class="hd" @click="open = !open"><span class="arr"><Icon name="chevron-right" :size="11"/></span>社区立绘
      <span class="cnt">{{ total }} 张</span></div>
    <div v-if="open" class="bd">
      <div class="ag-bar">
        <span class="chip" :class="{ on: sort === 'hot' }" @click="sort = 'hot'">热门</span>
        <span class="chip" :class="{ on: sort === 'new' }" @click="sort = 'new'">最新</span>
        <button class="ag-share" @click="share"><Icon name="copy" :size="12"/> 分享我的立绘</button>
      </div>
      <div v-if="loading" class="ag-skel-row"><div v-for="i in 4" :key="i" class="ag-skel"></div></div>
      <template v-else-if="offline">
        <div class="ag-empty">社区服务不可达（离线或服务器维护）——本地功能不受影响</div>
      </template>
      <template v-else-if="!items.length">
        <div class="ag-empty">
          <div class="ag-seal">{{ name[0] }}</div>
          <p>还没有人分享{{ name }}的立绘</p>
          <button class="ag-first" @click="share">✦ 我来画一张</button>
        </div>
      </template>
      <template v-else>
        <div class="ag-grid">
          <div v-for="it in items" :key="it.id" class="ag-card" @click="openViewer(it)">
            <CommImg :path="it.thumbUrl" loading="lazy" alt="">
            </CommImg>
            <span class="ag-ai">AI 绘</span>
            <span class="ag-likes" :class="{ on: it.liked }"><Icon name="heart" :size="10"/>{{ it.likes }}</span>
          </div>
        </div>
        <div v-if="total > items.length" class="ag-more">已展示 {{ items.length }} / {{ total }} 张（更多分页后续开放）</div>
      </template>
    </div>
  </div>
</template>

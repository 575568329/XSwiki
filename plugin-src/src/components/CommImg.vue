<script setup>
// 社区图片：uTools 走 preload 磁盘缓存（LRU 80MB），web 预览回退直连 URL（方案 §5.2）
// 取到之前先占位（.ci-skel），取到后换成 <img>；path 变了会重新取
import { ref, watch, onMounted } from 'vue';
import { svc, comm } from '../api';

const props = defineProps({ path: { type: String, required: true } });
const src = ref('');
let seq = 0;
async function load() {
  const mine = ++seq;
  src.value = '';
  const impl = svc.get();
  const s = await (impl.commImgSrc ? impl.commImgSrc(props.path).catch(() => comm.imgUrl(props.path)) : comm.imgUrl(props.path));
  if (mine === seq) src.value = s;
}
onMounted(load);
watch(() => props.path, load);
</script>

<template>
  <img v-if="src" v-bind="$attrs" :src="src">
  <div v-else class="ci-skel" v-bind="$attrs"></div>
</template>

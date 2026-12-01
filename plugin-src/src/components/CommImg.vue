<script setup>
// 社区图片：uTools 走 preload 磁盘缓存（LRU 80MB），web 预览回退直连 URL（方案 §5.2）
import { ref, onMounted } from 'vue';
import { svc, comm } from '../api';

const props = defineProps({ path: { type: String, required: true } });
const src = ref('');
onMounted(async () => {
  const impl = svc.get();
  src.value = impl.commImgSrc ? await impl.commImgSrc(props.path) : comm.imgUrl(props.path);
});
</script>

<template>
  <img v-if="src" v-bind="$attrs" :src="src">
  <div v-else class="ci-skel" v-bind="$attrs"></div>
</template>

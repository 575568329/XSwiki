<template>
  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" v-html="ICONS[name]"></svg>
</template>

<script setup>
// 图标壳：线宽、颜色、尺寸都交给 CSS（.ic 及各处的覆盖），这里只负责选图形
import { ICONS } from '../lib/icons.js';

defineProps({ name: { type: String, required: true } });
</script>

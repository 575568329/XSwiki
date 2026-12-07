<template>
  <button type="button" class="veil" :class="{ 'veil-block': block, on }" :aria-expanded="on" :aria-label="on ? undefined : '剧透内容，点击显示'" @click="toggle">
    <span class="veil-l">{{ label === '' ? '未读到' : `未读到 · ${label || `第 ${fmt(ch)} 章之后`}` }}</span>
    <span class="veil-t"><slot></slot></span>
  </button>
</template>

<script setup>
// 防剧透遮罩：墨块＋朱点，带「读到第几章」的标签；点一下临时显示，换人物或换分区后恢复
import { computed } from 'vue';
import { store } from '../store';
import { fmt } from '../helpers';

const props = defineProps({
  k: { type: String, default: '' },                 // 记「已点开」的键，同一页里各不相同的字符串
  ch: { type: [Number, String], default: 0 },
  label: { type: String, default: '' },             // ''＝只写「未读到」
  block: Boolean,                                   // 整段遮（独占一行）
});
const on = computed(() => !!store.veilOn[props.k]);
const toggle = () => { store.veilOn[props.k] = !store.veilOn[props.k]; };
</script>

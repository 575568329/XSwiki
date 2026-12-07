<template>
  <div class="scrim" @mousedown.self="$emit('close')">
    <div class="dlg" role="dialog" aria-modal="true" :aria-labelledby="id">
      <div class="dlg-h">
        <h2 :id="id">{{ title }}<span v-if="who" class="who">{{ who }}</span></h2>
        <button type="button" class="ibtn" aria-label="关闭" @click="$emit('close')"><Icon name="close"/></button>
      </div>
      <div class="dlg-b"><slot></slot></div>
      <div v-if="$slots.foot" class="dlg-f"><slot name="foot"></slot></div>
    </div>
  </div>
</template>

<script setup>
// 模态对话框的外壳：标题（可带「谁的」）、内容、底部操作；底下的页面由 App 设为 inert
import Icon from './Icon.vue';

defineProps({ title: { type: String, required: true }, who: { type: String, default: '' }, id: { type: String, required: true } });
defineEmits(['close']);
</script>

<script setup>
// 立绘切换条：官方(金框"官") + 本机生成(✨) + 社区收藏(👥按 source 区分角标) + 生成入口
// 选中记忆走 preload state.json（api.setPortraitSelection）；删除 community 来源先确认（方案 §3.2）
import Icon from './Icon.vue';

defineProps({
  hasOfficial: { type: Boolean, default: false },
  localList: { type: Array, default: () => [] }, // [{f, ts, src, dataUrl, prompt}]
  cur: { type: String, default: null },          // 'official' | 文件名 | null
  canGen: { type: Boolean, default: false },     // 浏览器降级环境隐藏生成入口
});
const emit = defineEmits(['select', 'remove', 'generate']);

function askRemove(it) {
  const tip = it.src === 'community' ? '这张来自社区收藏，删除后不可恢复（可重新下载）。' : '';
  if (confirm(tip + '删除这张本机立绘？')) emit('remove', it.f);
}
</script>

<template>
  <div class="pswitcher" v-if="hasOfficial || localList.length || canGen">
    <button v-if="hasOfficial" class="psoff" :class="{ on: cur === 'official' }" title="官方立绘"
      @click="emit('select', 'official')">官</button>
    <button v-for="it in localList" :key="it.f" class="psth" :class="{ on: cur === it.f }"
      :title="it.src === 'community' ? '社区收藏' + (it.fromAuthor ? ' · ' + it.fromAuthor : '') : '本机生成'"
      @click="emit('select', it.f)">
      <img :src="it.dataUrl" alt="">
      <span class="srctag" :class="it.src">{{ it.src === 'community' ? '友' : '我' }}</span>
      <span class="pdel" title="删除" @click.stop="askRemove(it)"><Icon name="x" :size="10"/></span>
    </button>
    <button v-if="canGen" class="psgen" title="生成立绘" @click="emit('generate')"><Icon name="sparkles" :size="14"/></button>
    <!-- 附加按钮插槽：详情卡传入「档/参」（立绘档案/生成参数），与切换按钮同行同款 -->
    <slot></slot>
  </div>
</template>

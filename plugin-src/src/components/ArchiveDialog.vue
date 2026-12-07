<script setup>
// 立绘档案：生成提示词（原样）／着装档案（带轻标记的纯文本，mdLite 排版）；本机生成的立绘只有「查看参数」
import { ref, computed } from 'vue';
import { store, closeOverlay, toast } from '../store';
import { svc } from '../api';
import { mdLite, copyText } from '../helpers';
import Dialog from './Dialog.vue';
import Icon from './Icon.vue';

const o = store.overlay;                                   // { k:'archive', bid, cid, tab, local? }
const tab = ref(o.tab === 'archive' ? 'archive' : 'prompt');
const c = ref(svc.get().getCharacter(o.bid, o.cid));
const local = o.local || null;
const txt = computed(() => (tab.value === 'archive' ? (c.value && c.value.archiveText) || '' : local ? local.prompt || '' : (c.value && c.value.promptText) || ''));
const isMd = computed(() => tab.value === 'archive');
const html = computed(() => mdLite(txt.value));
async function copy() { toast((await copyText(txt.value)) ? '已复制' : '复制失败，请手动选取文本'); }
</script>

<template>
  <Dialog id="dlg-archive" title="立绘档案" :who="c ? c.name : ''" @close="closeOverlay">
    <div class="seg" role="tablist" aria-label="档案内容">
      <button type="button" role="tab" :aria-selected="tab === 'prompt'" @click="tab = 'prompt'">{{ local ? '生成参数' : '生成提示词' }}</button>
      <button v-if="!local" type="button" role="tab" :aria-selected="tab === 'archive'" @click="tab = 'archive'">着装档案</button>
    </div>
    <p class="hint">{{ local ? '生这张图时用的提示词' : isMd ? '生图人物依据 · 按原文逐条标注章号' : '生图模型收到的完整提示词 · 独立盲审过审版' }}</p>
    <div v-if="isMd" class="doc md" tabindex="0" v-html="html || '<p>这一项还没有内容</p>'"></div>
    <pre v-else class="doc" tabindex="0">{{ txt || '这一项还没有内容' }}</pre>
    <template #foot><button type="button" class="btn" @click="copy"><Icon name="copy"/>复制</button></template>
  </Dialog>
</template>

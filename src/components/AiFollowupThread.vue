<script setup>
// AI 释义卡片内追问：针对当前释义回答继续提问
// 追问记录挂在对应释义记录上（由 useAiExplain 统一管理与持久化，切换会话后仍在）
import { ref, computed, watch, nextTick } from 'vue'
import { renderMarkdown } from '@/utils/markdown'

const props = defineProps({
  followups: { type: Array, default: () => [] },
})
const emit = defineEmits(['ask', 'stop'])

const draft = ref('')
const listRef = ref(null)
const streaming = computed(() => props.followups.some((f) => f.streaming))
const streamingId = computed(() => props.followups.find((f) => f.streaming)?.id || '')

function scrollToBottom() {
  nextTick(() => {
    const el = listRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

watch(
  () => props.followups.map((f) => `${f.id}:${(f.answer || '').length}:${f.error || ''}`).join('|'),
  scrollToBottom,
)

function send() {
  const question = draft.value.trim()
  if (!question || streaming.value) return
  draft.value = ''
  emit('ask', question)
  scrollToBottom()
}

function stop() {
  if (streamingId.value) emit('stop', streamingId.value)
}

function onKeydown(e) {
  if (e.key !== 'Enter') return
  if (e.isComposing || e.keyCode === 229) return
  if (e.shiftKey) return
  e.preventDefault()
  send()
}
</script>

<template>
  <div class="aif">
    <div v-if="followups.length" ref="listRef" class="aif-list">
      <div v-for="it in followups" :key="it.id" class="aif-item" :class="{ collapsed: it.collapsed }">
        <button
          type="button"
          class="aif-q"
          :aria-expanded="!it.collapsed"
          :title="it.collapsed ? '展开追问内容' : '收起追问内容'"
          @click="it.collapsed = !it.collapsed"
        >
          <span class="aif-tag">追问</span>
          <span class="aif-q-text">{{ it.question }}</span>
          <span class="aif-arrow">▾</span>
        </button>
        <div v-show="!it.collapsed" class="aif-a">
          <div v-if="it.answer" class="aif-md" v-html="renderMarkdown(it.answer)"></div>
          <div v-else-if="it.streaming" class="aif-wait">
            <span class="aif-spinner"></span>
            <span>正在思考...</span>
          </div>
          <div v-if="it.error" class="aif-err">{{ it.error }}</div>
          <div v-else-if="it.stopped" class="aif-meta">已停止</div>
          <div v-else-if="it.elapsedMs != null" class="aif-meta">耗时 {{ (it.elapsedMs / 1000).toFixed(1) }}s</div>
        </div>
      </div>
    </div>
    <div class="aif-bar">
      <input
        v-model="draft"
        class="aif-input"
        :disabled="streaming"
        placeholder="针对以上回答继续追问…"
        spellcheck="false"
        @keydown="onKeydown"
        @mousedown.stop
        @keydown.esc.stop
      />
      <button v-if="streaming" type="button" class="aif-btn aif-stop" @click="stop">停止</button>
      <button v-else type="button" class="aif-btn" :disabled="!draft.trim()" @click="send">追问</button>
    </div>
  </div>
</template>

<style scoped>
.aif {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px 10px;
  border-top: 1px solid #eef2f7;
  background: #fcfcfd;
}
.aif-list {
  max-height: 200px;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-right: 2px;
}
.aif-item {
  padding-bottom: 8px;
  border-bottom: 1px dashed #e6eaf2;
}
.aif-item:last-child {
  padding-bottom: 0;
  border-bottom: none;
}
.aif-q {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  width: 100%;
  box-sizing: border-box;
  padding: 3px 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  font-size: 12px;
  color: #1e293b;
  text-align: left;
  cursor: pointer;
  margin-bottom: 4px;
}
.aif-q:hover { background: #f1f5f9; }
.aif-item.collapsed .aif-q { margin-bottom: 0; }
.aif-arrow {
  flex: 0 0 auto;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.7;
  transition: transform 0.15s;
}
.aif-item.collapsed .aif-arrow { transform: rotate(-90deg); }
.aif-tag {
  flex: 0 0 auto;
  font-size: 10px;
  color: #3f5ca0;
  background: #eef3ff;
  border-radius: 4px;
  padding: 1px 5px;
  line-height: 1.6;
}
.aif-q-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: break-word;
  line-height: 1.55;
  font-weight: 600;
}
.aif-item.collapsed .aif-q-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.aif-a {
  font-size: 13px;
  line-height: 1.65;
  color: #1e293b;
  padding-left: 2px;
}
.aif-wait {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #64748b;
  font-size: 12px;
  padding: 2px 0;
}
.aif-spinner {
  width: 14px;
  height: 14px;
  border: 2px solid #e2e8f0;
  border-top-color: #4b6cb7;
  border-radius: 50%;
  animation: aif-spin 0.6s linear infinite;
}
@keyframes aif-spin {
  to { transform: rotate(360deg); }
}
.aif-err {
  color: #dc2626;
  font-size: 12px;
  padding: 2px 0;
}
.aif-meta {
  font-size: 11px;
  color: #94a3b8;
  margin-top: 2px;
}
.aif-bar {
  display: flex;
  align-items: center;
  gap: 6px;
}
.aif-input {
  flex: 1 1 auto;
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid #dbe2ee;
  border-radius: 8px;
  padding: 5px 9px;
  font-size: 12px;
  line-height: 1.5;
  color: #1e293b;
  background: #fff;
  outline: none;
  font-family: inherit;
}
.aif-input:focus {
  border-color: #4b6cb7;
  box-shadow: 0 0 0 2px rgba(75, 108, 183, 0.1);
}
.aif-input:disabled { opacity: 0.6; }
.aif-btn {
  flex: 0 0 auto;
  border: none;
  background: #4b6cb7;
  color: #fff;
  font-size: 12px;
  padding: 5px 11px;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
}
.aif-btn:hover:not(:disabled) { background: #3f5ca0; }
.aif-btn:disabled { opacity: 0.5; cursor: default; }
.aif-stop { background: #64748b; }
.aif-stop:hover { background: #475569; }

/* 追问回答的 Markdown / 公式渲染（与主回答保持一致的紧凑排版） */
.aif-md { overflow-wrap: break-word; word-break: break-word; }
.aif-md :deep(p) { margin: 0 0 6px; }
.aif-md :deep(p:last-child) { margin-bottom: 0; }
.aif-md :deep(strong) { font-weight: 700; color: #0f172a; }
.aif-md :deep(em) { font-style: italic; }
.aif-md :deep(ul),
.aif-md :deep(ol) { margin: 3px 0 6px; padding-left: 18px; }
.aif-md :deep(li) { margin: 2px 0; }
.aif-md :deep(code) {
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
  background: #f1f5f9;
  color: #b91c1c;
  padding: 1px 4px;
  border-radius: 4px;
}
.aif-md :deep(pre) {
  margin: 5px 0 6px;
  padding: 8px 10px;
  background: #0f172a;
  color: #e2e8f0;
  border-radius: 8px;
  overflow-x: auto;
  line-height: 1.5;
}
.aif-md :deep(pre code) {
  background: transparent;
  color: inherit;
  padding: 0;
}
.aif-md :deep(blockquote) {
  margin: 4px 0;
  padding: 4px 10px;
  border-left: 3px solid #cbd5e1;
  background: #f8fafc;
  color: #475569;
}
.aif-md :deep(a) { color: #2563eb; text-decoration: underline; }
.aif-md :deep(.md-math-block),
.aif-md :deep(.md-math-block-inline) {
  margin: 6px 0;
  overflow-x: auto;
  overflow-y: hidden;
  text-align: center;
}
.aif-md :deep(.md-math-inline) {
  display: inline-block;
  max-width: 100%;
  vertical-align: middle;
}
.aif-md :deep(.md-math .katex-display) { margin: 0; }
.aif-md :deep(.md-math-fallback) {
  white-space: pre-wrap;
  word-break: break-word;
}
</style>

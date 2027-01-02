<script setup>
// 右侧 AI 面板「AI 释义」站点内的一条 AI 释义卡片（解释 / 总结 / 句解），替代原浮动卡片
import { ref, computed, onUnmounted } from 'vue'
import { renderMarkdown } from '@/utils/markdown'
import { copyText } from '@/utils/clipboard'
import { useFontSize } from '@/composables/useFontSize'
import AiFollowupThread from '@/components/AiFollowupThread.vue'

const props = defineProps({
  record: { type: Object, required: true },
})
const emit = defineEmits(['stop', 'retry', 'remove', 'followup', 'stop-followup'])

// 卡片文字字号跟随正文工具栏 A− / A+ 设置（与正文完全同号），其余文字按 em 等比缩放
const { fontSize } = useFontSize()
const cardStyle = computed(() => ({ '--le-fs': `${fontSize.value}px` }))

const copied = ref(false)
// 引用区（选中内容 / 段落原文）默认折叠为单行，点击展开 / 收起
const quoteOpen = ref(false)
let copiedTimer = null

const renderedHtml = computed(() => renderMarkdown(props.record.answer || ''))
const hasAnswer = computed(() => !!(props.record.answer || '').trim())
const streaming = computed(() => !!props.record.streaming)
const isSummarize = computed(() => props.record.mode === 'summarize')
const isSentence = computed(() => props.record.mode === 'sentence')
const headerTitle = computed(() =>
  isSummarize.value ? 'AI 总结' : isSentence.value ? 'AI 句解' : 'AI 解释',
)
const quoteLabel = computed(() =>
  isSummarize.value ? '段落原文' : isSentence.value ? '悬停句' : '选中内容',
)

async function copyAnswer() {
  if (!hasAnswer.value) return
  await copyText(props.record.answer || '')
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = false), 1500)
}

onUnmounted(() => {
  clearTimeout(copiedTimer)
})
</script>

<template>
  <div class="le-card" :style="cardStyle">
    <div class="le-head">
      <span class="le-title">{{ headerTitle }}</span>
      <span class="le-sub">本地模型</span>
      <span class="le-spacer"></span>
      <button
        v-if="hasAnswer && !streaming"
        class="le-copy"
        :title="copied ? '已复制' : '复制回答'"
        @click="copyAnswer"
      >{{ copied ? '已复制' : '复制' }}</button>
      <button class="le-remove" title="移除这条释义" @click="emit('remove')">✕</button>
    </div>

    <div class="le-quote" :class="{ open: quoteOpen }">
      <button
        type="button"
        class="le-quote-toggle"
        :title="quoteOpen ? '收起引用内容' : '展开查看完整引用内容'"
        @click="quoteOpen = !quoteOpen"
      >
        <span class="le-quote-label">{{ quoteLabel }}</span>
        <span v-if="!quoteOpen" class="le-quote-text">{{ record.text }}</span>
        <span class="le-quote-spacer"></span>
        <span class="le-quote-arrow">▾</span>
      </button>
      <div v-if="quoteOpen" class="le-quote-body" :title="record.text">{{ record.text }}</div>
    </div>

    <div class="le-body">
      <div v-if="record.error" class="le-error">
        <span>{{ record.error }}</span>
        <button class="le-retry" @click="emit('retry')">重试</button>
      </div>
      <template v-else>
        <div v-if="!hasAnswer && streaming" class="le-loading">
          <span class="le-spinner"></span>
          <span>正在请求本地模型...</span>
        </div>
        <div v-else-if="hasAnswer" class="le-answer le-md" v-html="renderedHtml"></div>
        <div v-else-if="record.stopped" class="le-empty">已停止</div>
        <div v-else-if="!streaming" class="le-empty">暂无回答</div>
      </template>
    </div>

    <AiFollowupThread
      v-if="hasAnswer && !streaming"
      :followups="record.followups || []"
      @ask="emit('followup', $event)"
      @stop="emit('stop-followup', $event)"
    />

    <div class="le-foot">
      <span v-if="streaming" class="le-status">生成中...</span>
      <span v-else-if="record.elapsedMs != null" class="le-status">耗时 {{ (record.elapsedMs / 1000).toFixed(1) }}s</span>
      <span v-else class="le-status"></span>
      <button v-if="streaming" class="le-stop" @click="emit('stop')">停止</button>
    </div>
  </div>
</template>

<style scoped>
.le-card {
  display: flex;
  flex-direction: column;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
  color: #1e293b;
  font-size: var(--le-fs, 16px);
  overflow: hidden;
}
.le-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid #eef2f7;
  background: #f8fafc;
  flex: 0 0 auto;
}
.le-title { font-weight: 700; font-size: 1em; color: #334155; }
.le-sub {
  font-size: 11px;
  color: #64748b;
  background: #e8f0fe;
  border-radius: 6px;
  padding: 1px 6px;
}
.le-spacer { flex: 1; }
.le-copy {
  border: 1px solid #cbd5e1;
  background: #fff;
  color: #475569;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.le-copy:hover { background: #f1f5f9; }
.le-remove {
  border: none;
  background: none;
  color: #94a3b8;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 5px;
  border-radius: 4px;
}
.le-remove:hover { color: #475569; background: #e2e8f0; }
.le-quote {
  flex: 0 0 auto;
  background: #fffbeb;
  border-bottom: 1px solid #fde68a;
  font-size: 0.92em;
  color: #92400e;
}
.le-quote-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  box-sizing: border-box;
  padding: 6px 12px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.le-quote-toggle:hover { background: #fef3d6; }
.le-quote-label {
  flex: 0 0 auto;
  color: #b45309;
  font-weight: 600;
}
.le-quote-text {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.5;
}
.le-quote-spacer { flex: 1 1 auto; }
.le-quote-arrow {
  flex: 0 0 auto;
  color: #b45309;
  font-size: 11px;
  line-height: 1;
  transition: transform 0.15s;
}
.le-quote.open .le-quote-arrow { transform: rotate(180deg); }
.le-quote-body {
  padding: 0 12px 8px;
  overflow-wrap: break-word;
  line-height: 1.5;
  white-space: pre-wrap;
  user-select: text;
}
/* 回答正文不限制高度：随内容自然展开，由外层列表滚动 */
.le-body {
  flex: 1 1 auto;
  min-height: 48px;
  padding: 10px 12px;
  line-height: 1.65;
}
.le-loading,
.le-empty {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #64748b;
  font-size: 0.92em;
  padding: 6px 0;
}
.le-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid #e2e8f0;
  border-top-color: #4b6cb7;
  border-radius: 50%;
  animation: le-spin 0.6s linear infinite;
}
@keyframes le-spin { to { transform: rotate(360deg); } }
.le-error {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #dc2626;
  font-size: 0.92em;
  padding: 4px 0;
}
.le-retry {
  border: 1px solid #fecaca;
  background: #fef2f2;
  color: #dc2626;
  font-size: 12px;
  padding: 2px 10px;
  border-radius: 6px;
  cursor: pointer;
}
.le-retry:hover { background: #fee2e2; }
.le-foot {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  border-top: 1px solid #eef2f7;
  background: #f8fafc;
  min-height: 28px;
}
.le-status { font-size: 11px; color: #64748b; }
.le-stop {
  border: 1px solid #cbd5e1;
  background: #fff;
  color: #475569;
  font-size: 12px;
  padding: 2px 10px;
  border-radius: 6px;
  cursor: pointer;
}
.le-stop:hover { background: #f1f5f9; }

/* ===== Markdown 渲染样式（v-html 内容）===== */
.le-md { overflow-wrap: break-word; word-break: break-word; color: #1e293b; }
.le-md :deep(p) { margin: 0 0 8px; }
.le-md :deep(p:last-child) { margin-bottom: 0; }
.le-md :deep(h1),
.le-md :deep(h2),
.le-md :deep(h3),
.le-md :deep(h4),
.le-md :deep(h5),
.le-md :deep(h6) {
  margin: 10px 0 6px;
  font-weight: 700;
  line-height: 1.4;
  color: #0f172a;
}
.le-md :deep(h1) { font-size: 1.23em; }
.le-md :deep(h2) { font-size: 1.15em; }
.le-md :deep(h3) { font-size: 1.08em; }
.le-md :deep(h4),
.le-md :deep(h5),
.le-md :deep(h6) { font-size: 1em; }
.le-md :deep(strong) { font-weight: 700; color: #0f172a; }
.le-md :deep(em) { font-style: italic; }
.le-md :deep(del) { text-decoration: line-through; color: #94a3b8; }
.le-md :deep(ul),
.le-md :deep(ol) { margin: 4px 0 8px; padding-left: 20px; }
.le-md :deep(li) { margin: 2px 0; }
.le-md :deep(code) {
  font-family: Consolas, 'Courier New', monospace;
  font-size: 0.92em;
  background: #f1f5f9;
  color: #b91c1c;
  padding: 1px 4px;
  border-radius: 4px;
}
.le-md :deep(pre) {
  margin: 6px 0 8px;
  padding: 8px 10px;
  background: #0f172a;
  color: #e2e8f0;
  border-radius: 8px;
  overflow-x: auto;
  font-size: 0.92em;
  line-height: 1.5;
}
.le-md :deep(pre code) {
  background: transparent;
  color: inherit;
  padding: 0;
  font-size: 1em;
}
.le-md :deep(blockquote) {
  margin: 6px 0;
  padding: 4px 10px;
  border-left: 3px solid #cbd5e1;
  background: #f8fafc;
  color: #475569;
}
.le-md :deep(hr) { border: none; border-top: 1px solid #e2e8f0; margin: 10px 0; }
.le-md :deep(table) {
  border-collapse: collapse;
  width: 100%;
  margin: 6px 0 8px;
  font-size: 0.92em;
}
.le-md :deep(th),
.le-md :deep(td) {
  border: 1px solid #e2e8f0;
  padding: 4px 8px;
  text-align: left;
  vertical-align: top;
}
.le-md :deep(th) { background: #f8fafc; font-weight: 600; }
.le-md :deep(a) { color: #2563eb; text-decoration: underline; }

/* ===== 数学公式（KaTeX，见 src/utils/math.js）===== */
.le-md :deep(.md-math-block) {
  margin: 8px 0;
  overflow-x: auto;
  overflow-y: hidden;
  text-align: center;
}
.le-md :deep(.md-math-block-inline) {
  display: block;
  margin: 6px 0;
  overflow-x: auto;
  overflow-y: hidden;
  text-align: center;
}
.le-md :deep(.md-math-inline) {
  display: inline-block;
  max-width: 100%;
  vertical-align: middle;
}
.le-md :deep(.md-math .katex-display) { margin: 0; }
.le-md :deep(.md-math-fallback) {
  white-space: pre-wrap;
  word-break: break-word;
}
</style>

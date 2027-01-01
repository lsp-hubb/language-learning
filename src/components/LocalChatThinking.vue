<script setup>
// 本地聊天的思考过程折叠块（参考元宝 / 深度思考样式）：
// 思考中展开并滚动，回答开始输出或生成结束后自动收起，点击标题可手动展开 / 收起回看
import { computed, ref, watch, nextTick } from 'vue'

const props = defineProps({
  thinking: { type: String, default: '' },
  streaming: { type: Boolean, default: false },
  hasContent: { type: Boolean, default: false },
  thinkingMs: { type: Number, default: 0 },
})

const open = ref(true)
const bodyRef = ref(null)

const isThinking = computed(() => props.streaming && !props.hasContent)

const phaseLabel = computed(() => {
  if (isThinking.value) return '正在思考'
  if (props.streaming && props.hasContent) return '思考中'
  if (props.thinkingMs > 0) {
    const secs = Math.max(1, Math.round(props.thinkingMs / 1000))
    return `已深度思考（用时 ${secs} 秒）`
  }
  return '思考过程'
})

watch(
  () => props.hasContent,
  (has) => {
    if (has) open.value = false
  },
)
watch(
  () => props.streaming,
  (now, prev) => {
    if (prev && !now) open.value = false
  },
)
watch(
  () => props.thinking,
  () => {
    if (!open.value) return
    nextTick(() => {
      const el = bodyRef.value
      if (el) el.scrollTop = el.scrollHeight
    })
  },
)
</script>

<template>
  <div class="lct" :class="{ open, 'is-thinking': isThinking }">
    <button type="button" class="lct-head" :aria-expanded="open" @click="open = !open">
      <span class="lct-arrow" :class="{ open }">›</span>
      <span class="lct-label">{{ phaseLabel }}</span>
      <span v-if="isThinking" class="lct-dots"><i></i><i></i><i></i></span>
      <span v-if="thinking" class="lct-hint">{{ open ? '收起' : '展开' }}</span>
    </button>
    <div v-show="open" ref="bodyRef" class="lct-body">
      <div v-if="thinking" class="lct-text">{{ thinking }}</div>
      <div v-else class="lct-wait">模型正在思考，请稍候…</div>
    </div>
  </div>
</template>

<style scoped>
.lct { margin: 0 0 10px; }
.lct-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 2px 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #6b7280;
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}
.lct-head:hover { color: #334155; background: #f3f5f9; }
.lct-arrow {
  display: inline-block;
  flex: 0 0 auto;
  font-size: 14px;
  line-height: 1;
  color: #9ca3af;
  transform: rotate(0deg);
  transition: transform 0.15s;
}
.lct-arrow.open { transform: rotate(90deg); }
.lct-label { flex: 0 0 auto; font-weight: 500; }
.lct-hint { margin-left: 4px; font-size: 11px; color: #b0b7c3; }
.lct-dots { display: inline-flex; gap: 3px; margin-left: 2px; }
.lct-dots i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #8fa6cf;
  animation: lct-bounce 1s infinite ease-in-out;
}
.lct-dots i:nth-child(2) { animation-delay: 0.15s; }
.lct-dots i:nth-child(3) { animation-delay: 0.3s; }
@keyframes lct-bounce {
  0%, 80%, 100% { opacity: 0.3; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-2px); }
}
.lct-body {
  margin-top: 4px;
  padding: 2px 2px 2px 10px;
  border-left: 2px solid #e5e7eb;
  max-height: 220px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.lct-text {
  font-size: 12px;
  line-height: 1.7;
  color: #6b7280;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.lct-wait {
  font-size: 12px;
  color: #9ca3af;
  padding: 1px 0;
}
</style>

<script setup>
// 助手回答底部操作栏（参考元宝：线条图标，浅灰悬停高亮）：复制回答 + 重新生成
import { ref, onUnmounted } from 'vue'
import { copyText } from '@/utils/clipboard'

const props = defineProps({
  content: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['regenerate'])

const copied = ref(false)
let timer = null

async function onCopy() {
  const ok = await copyText(props.content || '')
  if (!ok) return
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => {
    copied.value = false
  }, 1600)
}

onUnmounted(() => clearTimeout(timer))
</script>

<template>
  <div class="lca">
    <button
      type="button"
      class="lca-btn"
      :class="{ ok: copied }"
      :title="copied ? '已复制' : '复制回答（Markdown 原文）'"
      :aria-label="copied ? '已复制' : '复制回答'"
      @click="onCopy"
    >
      <svg
        v-if="!copied"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <rect x="8" y="4" width="12" height="14" rx="2.5" />
        <path d="M16 8H6.5A2.5 2.5 0 0 0 4 10.5V18a2 2 0 0 0 2 2h8" />
      </svg>
      <svg
        v-else
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
      <span v-if="copied" class="lca-tip">已复制</span>
    </button>

    <button
      type="button"
      class="lca-btn"
      :disabled="disabled"
      :title="disabled ? '正在生成，请稍候' : '重新生成（保留提问，替换当前回答）'"
      aria-label="重新生成"
      @click="emit('regenerate')"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M5.48 15.04A7.2 7.2 0 1 0 5.48 8.96" />
        <path d="M3.5 8.1L4.8 10.7L7.5 9.9" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.lca {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-top: 5px;
  padding-left: 2px;
}
.lca-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 28px;
  height: 28px;
  padding: 0 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #8a94a6;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.lca-btn:hover:not(:disabled) { background: #f1f5f9; color: #475569; }
.lca-btn:disabled { opacity: 0.45; cursor: default; }
.lca-btn.ok { color: #15803d; }
.lca-btn.ok:hover { background: #f0fdf4; color: #15803d; }
.lca-tip { font-size: 11px; }
</style>

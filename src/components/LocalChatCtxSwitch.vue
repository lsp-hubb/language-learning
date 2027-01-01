<script setup>
// 本地聊天输出档位切换（8K / 16K：上下文总预算越大，单次输出上限越高）
defineProps({
  modelValue: { type: Number, default: 8192 },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['update:model-value'])

const OPTIONS = [
  { value: 8192, label: '8K' },
  { value: 16384, label: '16K' },
]

const HINT =
  '输出档位：8K 档单次可输出普通 2048 / 思考 4096 tokens，16K 档提升为普通 4096 / 思考 8192 tokens（同时能容纳更多前文）；16K 更吃显存、可能变慢；对后续提问生效'

function pick(v) {
  emit('update:model-value', v)
}
</script>

<template>
  <div class="lcs" role="group" aria-label="输出档位" :title="HINT">
    <span class="lcs-label">输出</span>
    <button
      v-for="opt in OPTIONS"
      :key="opt.value"
      type="button"
      class="lcs-opt"
      :class="{ on: modelValue === opt.value }"
      :disabled="disabled"
      :aria-pressed="modelValue === opt.value"
      @click="pick(opt.value)"
    >{{ opt.label }}</button>
  </div>
</template>

<style scoped>
.lcs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: 1px solid #dbe2ee;
  background: #fff;
  border-radius: 999px;
  padding: 2px 3px 2px 8px;
  font-size: 12px;
  white-space: nowrap;
}
.lcs-label {
  color: #64748b;
  margin-right: 3px;
}
.lcs-opt {
  border: none;
  background: transparent;
  color: #64748b;
  font-size: 12px;
  padding: 1px 7px;
  border-radius: 999px;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.lcs-opt:hover:not(:disabled):not(.on) { background: #f4f7fd; }
.lcs-opt:disabled { opacity: 0.55; cursor: default; }
.lcs-opt.on {
  background: #4b6cb7;
  color: #fff;
  font-weight: 600;
}
</style>

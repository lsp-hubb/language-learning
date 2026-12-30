<script setup>
defineProps({ rows: { type: Array, required: true }, submitDisabled: Boolean })
const emit = defineEmits(['press', 'submit'])
</script>

<template>
  <div class="nl-keypad" @mousedown.prevent>
    <div v-for="(row, ri) in rows" :key="ri" class="nl-kb-row">
      <button
        v-for="k in row"
        :key="k"
        type="button"
        class="nl-key"
        :class="{ 'nl-key-fn': k === '⌫' || k === '清' || k === '+000' }"
        @click="emit('press', k)"
      >{{ k }}</button>
    </div>
    <div class="nl-kb-row nl-kb-submit-row">
      <button type="button" class="nl-primary nl-kb-submit" :disabled="submitDisabled" @click="emit('submit')">判分 ↵</button>
    </div>
  </div>
</template>

<style scoped>
.nl-keypad { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; user-select: none; }
.nl-kb-row { display: flex; gap: 6px; }
.nl-key {
  flex: 1; min-width: 0; height: 46px; border: 1px solid #ddd0ba; border-radius: 8px;
  background: #fff; color: #4a3f33; font-size: 18px; font-weight: 600; cursor: pointer;
}
.nl-key:active { background: #f6efe2; }
.nl-key-fn { background: #f6efe2; color: #8b3a2a; font-size: 15px; }
.nl-kb-submit-row { margin-top: 2px; }
.nl-kb-submit { width: 100%; height: 46px; }
.nl-kb-submit:disabled { opacity: 0.5; }
</style>

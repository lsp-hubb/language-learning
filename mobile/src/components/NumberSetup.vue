<script setup>
import { CATEGORIES, NUMBER_LENGTH_MIN, NUMBER_LENGTH_MAX } from '@shared/numberListening.js'

defineProps({
  selectedCategory: String,
  selectedSub: String,
  currentSubs: { type: Array, required: true },
  numberLength: Number,
  preloadError: String,
})
const emit = defineEmits([
  'update:selectedCategory', 'update:selectedSub', 'update:numberLength', 'start',
])
</script>

<template>
  <section class="nl-setup">
    <div v-if="preloadError" class="nl-preload-err">⚠ {{ preloadError }}</div>
    <div class="nl-section-title">选择训练内容</div>
    <div class="nl-cats">
      <button
        v-for="c in CATEGORIES"
        :key="c.id"
        class="nl-cat"
        :class="{ active: selectedCategory === c.id }"
        @click="emit('update:selectedCategory', c.id)"
      >
        <span class="nl-cat-id">{{ c.id }}</span>
        <b>{{ c.name }}</b>
        <span class="nl-cat-desc">{{ c.desc }}</span>
      </button>
    </div>
    <div class="nl-chips">
      <button class="nl-chip" :class="{ active: selectedSub === 'all' }" @click="emit('update:selectedSub', 'all')">全部混合</button>
      <button
        v-for="s in currentSubs"
        :key="s.id"
        class="nl-chip"
        :class="{ active: selectedSub === s.id }"
        @click="emit('update:selectedSub', s.id)"
      >{{ s.name }}</button>
    </div>
    <div v-if="selectedCategory === 'B' || selectedCategory === 'C'" class="nl-range-row">
      <span>{{ selectedCategory === 'B' ? '号码长度' : '字母长度' }}：{{ numberLength }} 位</span>
      <input
        type="range"
        :value="numberLength"
        :min="NUMBER_LENGTH_MIN"
        :max="NUMBER_LENGTH_MAX"
        @input="emit('update:numberLength', Number($event.target.value))"
      />
    </div>
    <button class="nl-primary nl-start" @click="emit('start')">开始训练（20 题）</button>
  </section>
</template>

<style scoped>
.nl-setup { border: none; background: none; padding: 0; }
.nl-section-title { font-size: 14px; font-weight: 700; margin-bottom: 10px; }
.nl-cats { display: flex; flex-direction: column; gap: 8px; }
.nl-cat {
  display: flex; flex-direction: column; align-items: flex-start; gap: 4px; text-align: left;
  border: 1px solid #ddd0ba; border-radius: 10px; background: #fff; padding: 12px 14px; color: #4a3f33;
}
.nl-cat.active { border-color: #8b3a2a; background: #f6efe2; }
.nl-cat-id { font-size: 11px; color: #8b3a2a; font-weight: 700; }
.nl-cat-desc { font-size: 12px; color: #8a7a63; }
.nl-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.nl-chip { border: 1px solid #ddd0ba; border-radius: 16px; background: #fff; padding: 6px 12px; font-size: 12px; color: #6b5b46; }
.nl-chip.active { background: #8b3a2a; border-color: #8b3a2a; color: #fff; }
.nl-range-row { display: flex; align-items: center; gap: 12px; margin-top: 12px; font-size: 13px; color: #6b5b46; }
.nl-range-row input { flex: 1; accent-color: #8b3a2a; }
.nl-primary { border: none; border-radius: 8px; background: #8b3a2a; color: #fff; padding: 12px 18px; font-size: 15px; font-weight: 700; }
.nl-start { width: 100%; margin-top: 16px; }
.nl-preload-err { background: #fff1f0; border: 1px solid #ffccc7; border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; color: #cf1322; font-size: 12px; line-height: 1.5; }
</style>

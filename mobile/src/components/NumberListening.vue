<script setup>
import { useNumberRound } from '../composables/useNumberRound.js'
import NumberQuestion from './NumberQuestion.vue'
import NumberSetup from './NumberSetup.vue'

const emit = defineEmits(['back'])
const {
  selectedCategory, selectedSub, currentSubs, numberLength, preloading, preloadDone,
  preloadError, roundFinished, roundStats, current, index, questions, fieldInputs,
  keypadRows, paused, showTranscript, audioError, grade, answeredCorrect,
  startRound, togglePause, pressKey, onFieldEnter, handleBack, goBack,
} = useNumberRound(emit)

defineExpose({ handleBack })
</script>

<template>
  <div class="nl-mobile">
    <header class="topbar nl-topbar">
      <button class="icon-btn back-btn" title="返回" @click="goBack">←</button>
      <span class="brand">🔢 数字听力训练</span>
    </header>
    <div class="nl-body">
      <section v-if="preloading" class="nl-card">
        <div class="nl-title">正在准备积木音频… {{ preloadDone }}%</div>
        <div class="nl-bar"><div :style="{ width: preloadDone + '%' }"></div></div>
        <div class="nl-tip">首次需在线合成固定积木并缓存到本机，之后随机组合本地拼接不再重新下载</div>
        <div v-if="preloadError" class="nl-err">{{ preloadError }}</div>
      </section>
      <template v-else-if="roundFinished">
        <section class="nl-card nl-summary">
          <h2>本轮完成</h2>
          <p class="nl-score">答对 {{ roundStats.correct }} / {{ roundStats.done }}</p>
          <button class="nl-primary" @click="startRound">再来一轮</button>
        </section>
      </template>
      <NumberQuestion
        v-else-if="current"
        :q="current"
        :index="index"
        :total="questions.length"
        :round-stats="roundStats"
        :field-inputs="fieldInputs"
        :keypad-rows="keypadRows"
        :paused="paused"
        :show-transcript="showTranscript"
        :audio-error="audioError"
        :grade="grade"
        :answered-correct="answeredCorrect"
        @toggle-pause="togglePause"
        @toggle-transcript="showTranscript = !showTranscript"
        @press="pressKey"
        @submit="onFieldEnter"
      />
      <NumberSetup
        v-else
        v-model:selected-category="selectedCategory"
        v-model:selected-sub="selectedSub"
        v-model:number-length="numberLength"
        :current-subs="currentSubs"
        :preload-error="preloadError"
        @start="startRound"
      />
    </div>
  </div>
</template>

<style scoped>
.nl-mobile { display: flex; flex-direction: column; height: 100%; background: #faf7f1; color: #4a3f33; }
.nl-topbar { display: flex; align-items: center; justify-content: space-between; }
.nl-body { flex: 1; overflow-y: auto; padding: 12px; }
.nl-card { background: #fff; border: 1px solid #ebe1d2; border-radius: 10px; padding: 14px; margin-bottom: 12px; }
.nl-title { font-size: 16px; font-weight: 700; color: #8b3a2a; }
.nl-bar { height: 6px; border-radius: 3px; background: #ece4d6; margin: 10px 0 14px; overflow: hidden; }
.nl-bar div { height: 100%; background: #8b3a2a; transition: width 0.2s; }
.nl-primary { border: none; border-radius: 8px; background: #8b3a2a; color: #fff; padding: 12px 18px; font-size: 15px; font-weight: 700; }
.nl-err { color: #cf1322; font-size: 12px; }
.nl-tip { margin-top: 12px; color: #a08f76; font-size: 11px; line-height: 1.5; }
.nl-summary h2 { margin: 0 0 8px; color: #8b3a2a; }
.nl-score { font-size: 20px; font-weight: 700; margin: 0 0 16px; }
</style>

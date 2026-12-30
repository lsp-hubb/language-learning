<script setup>
import NumberKeypad from './NumberKeypad.vue'

defineProps({
  q: { type: Object, required: true },
  index: Number,
  total: Number,
  roundStats: { type: Object, required: true },
  fieldInputs: { type: Array, required: true },
  keypadRows: { type: Array, required: true },
  paused: Boolean,
  showTranscript: Boolean,
  audioError: String,
  grade: Object,
  answeredCorrect: Boolean,
})
const emit = defineEmits(['togglePause', 'toggleTranscript', 'press', 'submit'])
</script>

<template>
  <section class="nl-card">
    <div class="nl-row-head">
      <span>第 {{ index + 1 }} / {{ total }} 题 · {{ q.subName }}</span>
      <span class="nl-round-score">{{ roundStats.correct }}/{{ roundStats.done }}</span>
    </div>
    <div class="nl-bar"><div :style="{ width: (index / total) * 100 + '%' }"></div></div>
    <div class="nl-prompt">{{ q.prompt }}</div>
    <div class="nl-play-row">
      <button class="nl-play" @click="emit('togglePause')">
        {{ paused ? '▶ 继续' : '⏸ 暂停' }}
      </button>
      <button class="nl-link" @click="emit('toggleTranscript')">
        {{ showTranscript ? '隐藏原文' : '显示原文' }}
      </button>
      <span v-if="audioError" class="nl-err">{{ audioError }}</span>
      <div v-if="showTranscript" class="nl-transcript">{{ q.transcript }}</div>
    </div>
    <div class="nl-fields">
      <div
        v-for="(f, i) in q.fields"
        :key="i"
        class="nl-input"
        role="textbox"
        aria-readonly="true"
      >{{ fieldInputs[i] }}</div>
    </div>
    <NumberKeypad :rows="keypadRows" :submit-disabled="answeredCorrect" @press="emit('press', $event)" @submit="emit('submit')" />
    <div v-if="grade && !grade.correct" class="nl-err nl-feedback">
      ✗ 输入有误，已清空请重新输入（须在下次重播前答对）
    </div>
    <div class="nl-tip">使用下方键盘输入 · 输入满位数自动判分 · 空格暂停/继续</div>
  </section>
</template>

<style scoped>
.nl-card { background: #fff; border: 1px solid #ebe1d2; border-radius: 10px; padding: 14px; margin-bottom: 12px; }
.nl-bar { height: 6px; border-radius: 3px; background: #ece4d6; margin: 10px 0 14px; overflow: hidden; }
.nl-bar div { height: 100%; background: #8b3a2a; transition: width 0.2s; }
.nl-row-head { display: flex; align-items: center; justify-content: space-between; font-size: 13px; color: #6b5b46; }
.nl-round-score { color: #8b3a2a; font-weight: 700; }
.nl-prompt { font-size: 15px; font-weight: 600; margin: 4px 0 14px; }
.nl-play-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 16px; }
.nl-transcript { flex-basis: 100%; padding: 10px 12px; background: #f6efe2; border-radius: 8px; color: #6b5b46; line-height: 1.6; font-size: 14px; word-break: break-all; }
.nl-play { border: 1px solid #8b3a2a; border-radius: 8px; background: #fff; color: #8b3a2a; padding: 10px 20px; font-size: 16px; font-weight: 700; }
.nl-play:disabled { opacity: 0.5; }
.nl-fields { display: flex; flex-direction: column; gap: 10px; }
.nl-input {
  width: 100%; box-sizing: border-box; border: 1px solid #d4c5b0; border-radius: 8px;
  background: #fff; padding: 12px 14px; min-height: 46px; display: flex; align-items: center;
  font-size: 18px; color: #4a3f33; outline: none;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
}
.nl-err { color: #cf1322; font-size: 12px; }
.nl-feedback { margin-top: 12px; }
.nl-tip { margin-top: 12px; color: #a08f76; font-size: 11px; line-height: 1.5; }
.nl-link { border: none; background: none; color: #8b3a2a; font-size: 12px; text-decoration: underline; }
</style>

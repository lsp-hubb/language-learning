import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { CATEGORIES, NUMBER_LENGTH_MIN, NUMBER_LENGTH_MAX, generateQuestions, gradeQuestion, normalizeField } from '@shared/numberListening.js'
import { buildWavUrl, prepareAudioBlocks, isPrepReady, disposeBlockAudio } from './useBlockAudio.js'
import { useNumberAudio } from './useNumberAudio.js'
import { useNumberKeypad } from './useNumberKeypad.js'

// 数字听力训练一轮的完整状态与流程（偏好、出题、播放、物理键盘、分级返回）
export function useNumberRound(emit) {
const ROUND_SIZE = 20
const PREFS_KEY = 'mobile-number-listening-prefs'

function loadJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') || fallback } catch { return fallback }
}
function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch {}
}

const prefs = ref(loadJson(PREFS_KEY, { subByCategory: {}, numberLength: 15 }))
// 旧偏好里可能残留已废弃的细分类型，不在当前分类细分列表内时回落到全部混合
function normalizeSub(categoryId, sub) {
  if (sub === 'all') return 'all'
  const cat = CATEGORIES.find((c) => c.id === categoryId) || CATEGORIES[0]
  return cat.subs.some((s) => s.id === sub) ? sub : 'all'
}
const selectedCategory = ref('A')
const selectedSub = ref(normalizeSub('A', prefs.value.subByCategory?.A))
const numberLength = ref(Math.min(NUMBER_LENGTH_MAX, Math.max(NUMBER_LENGTH_MIN, Number(prefs.value.numberLength) || 15)))
const currentCat = computed(() => CATEGORIES.find((c) => c.id === selectedCategory.value) || CATEGORIES[0])
const currentSubs = computed(() => currentCat.value.subs)
watch(selectedCategory, (cat) => { selectedSub.value = normalizeSub(cat, prefs.value.subByCategory?.[cat] || 'all') })
watch(selectedSub, (sub) => {
  prefs.value.subByCategory[selectedCategory.value] = sub
  saveJson(PREFS_KEY, prefs.value)
})
watch(numberLength, (len) => {
  prefs.value.numberLength = len
  saveJson(PREFS_KEY, prefs.value)
})

const questions = ref([])
const index = ref(0)
const current = computed(() => questions.value[index.value] || null)
const fieldInputs = ref([])
const grade = ref(null)
const showTranscript = ref(false)
const answeredCorrect = ref(false)
const roundStats = ref({ done: 0, correct: 0 })
const roundFinished = ref(false)
const loadingAudio = ref(false)
const playing = ref(false)
const paused = ref(false)
const audioError = ref('')
const preloading = ref(false)
const preloadDone = ref(0)
const preloadError = ref('')
let preloadToken = 0

const { stopAudio, clearInputArea, togglePause, playCurrent, cancelAudio } = useNumberAudio({
  current, fieldInputs, grade, preloading, roundFinished, answeredCorrect,
  playing, paused, loadingAudio, audioError,
})

const DOT_KEYS = new Set(['.', ',', '。', '．', '，'])
const PLUS_KEYS = new Set(['+', '＋'])
function isDotKey(e) {
  return DOT_KEYS.has(e.key) || e.code === 'Period' || e.code === 'NumpadDecimal' || e.code === 'Comma'
}
function isPlusKey(e) {
  return PLUS_KEYS.has(e.key) || e.code === 'NumpadAdd' || (e.code === 'Equal' && e.shiftKey)
}

// ===== 前端自定义键盘（答案区不含可聚焦 input，彻底不拉起系统输入法；物理键盘走全局 keydown）=====
const { keypadKind, keypadRows, pressKey, setIntField } = useNumberKeypad({ current, fieldInputs, preloading, answeredCorrect })

function resetAnswer() {
  clearInputArea()
  answeredCorrect.value = false
  showTranscript.value = false
  audioError.value = ''
}
async function prepareRound(list) {
  const token = ++preloadToken
  stopAudio()
  preloading.value = true
  preloadDone.value = 0
  preloadError.value = ''
  try {
    await prepareAudioBlocks((p) => { preloadDone.value = Math.round(p * 100) })
    if (token !== preloadToken) return
    questions.value = list
    index.value = 0
    roundStats.value = { done: 0, correct: 0 }
    roundFinished.value = false
    resetAnswer()
    preloading.value = false
    preloadDone.value = 0
    nextTick(() => playCurrent(true))
  } catch (err) {
    if (token !== preloadToken) return
    preloading.value = false
    preloadError.value = err?.message || '音频加载失败，请检查网络后重试'
  }
}
function startRound() {
  prepareRound(generateQuestions(selectedCategory.value, selectedSub.value, ROUND_SIZE, Math.random, { numberLength: numberLength.value }))
}
function finishQuestion() {
  const q = current.value
  if (!q) return
  answeredCorrect.value = true
  cancelAudio()
  roundStats.value.done++
  roundStats.value.correct++
  if (index.value + 1 < questions.value.length) {
    index.value++
    resetAnswer()
    nextTick(() => playCurrent(true))
  } else {
    index.value = questions.value.length
    roundFinished.value = true
  }
}
function onFieldEnter() {
  if (preloading.value || !current.value || answeredCorrect.value) return
  const q = current.value
  if (fieldInputs.value.every((v) => !String(v ?? '').trim())) return
  const res = gradeQuestion(q, { fields: [...fieldInputs.value] })
  grade.value = res
  if (res.correct) finishQuestion()
  else fieldInputs.value = q.fields.map(() => '')
}
// 输入长度与答案长度一致（按字段格式归一，自动忽略千分位逗号）时立即判分，无需再点判分按钮；
// 答错由 onFieldEnter 清空输入重来，答对自动进下一题
watch(fieldInputs, () => {
  if (preloading.value || !current.value || answeredCorrect.value || roundFinished.value) return
  const f = current.value.fields?.[0]
  if (!f) return
  const expectedLen = normalizeField(f.answer, f.format).length
  const actualLen = normalizeField(fieldInputs.value[0] ?? '', f.format).length
  if (expectedLen > 0 && actualLen === expectedLen) onFieldEnter()
}, { deep: true })
// 统一返回（顶栏 ← 与 App 系统返回共用）：答题中 / 准备中 / 结算页先回数字听力主页面（返回 true 表示已消费）；
// 已在主页面时返回 false，由 App 决定退回软件主界面（顶栏按钮则 emit('back')）
function handleBack() {
  if (preloading.value || current.value || roundFinished.value) {
    preloadToken++
    cancelAudio()
    preloading.value = false
    preloadDone.value = 0
    preloadError.value = ''
    questions.value = []
    index.value = 0
    roundFinished.value = false
    roundStats.value = { done: 0, correct: 0 }
    resetAnswer()
    return true
  }
  return false
}

  function goBack() {
    if (!handleBack()) emit('back')
  }
function onKeydown(e) {
  if (preloading.value || !current.value || roundFinished.value || answeredCorrect.value) return
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Enter') {
    e.preventDefault() // 同时取消聚焦按钮的默认回车激活，避免重复触发
    onFieldEnter()
    return
  }
  if (e.key === ' ') {
    e.preventDefault()
    togglePause()
    return
  }
  if (e.key === 'Backspace') {
    e.preventDefault()
    pressKey('⌫')
    return
  }
  const fmt = keypadKind.value
  if (fmt === 'int') {
    if (isDotKey(e)) {
      e.preventDefault()
      setIntField(String(fieldInputs.value[0] ?? '') + ',')
      return
    }
    if (isPlusKey(e)) {
      e.preventDefault()
      pressKey('+000')
      return
    }
  }
  if (fmt === 'letters' && /^[a-zA-Z]$/.test(e.key)) {
    e.preventDefault()
    pressKey(e.key.toUpperCase())
    return
  }
  if (fmt !== 'letters' && /^\d$/.test(e.key)) {
    e.preventDefault()
    pressKey(e.key)
  }
}

  onMounted(() => window.addEventListener('keydown', onKeydown))
  onUnmounted(() => {
    window.removeEventListener('keydown', onKeydown)
    preloadToken++
    cancelAudio()
    disposeBlockAudio()
  })
  return {
    selectedCategory, selectedSub, currentSubs, numberLength, preloading, preloadDone,
    preloadError, roundFinished, roundStats, current, index, questions, fieldInputs,
    keypadRows, paused, showTranscript, audioError, grade, answeredCorrect,
    startRound, togglePause, pressKey, onFieldEnter, handleBack, goBack,
  }
}

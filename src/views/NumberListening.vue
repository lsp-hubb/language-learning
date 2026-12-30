<script setup>
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import { useReadAloud } from '@/composables/useReadAloud'
import { fetchTtsBlocks } from '@/api'
import {
  CATEGORIES,
  ALL_VOICES,
  AUDIO_BLOCKS,
  NUMBER_LENGTH_MIN,
  NUMBER_LENGTH_MAX,
  formatThousands,
  generateQuestions,
  gradeQuestion,
} from '@/utils/numberListening'

const router = useRouter()
const { prepare, prefetch } = useReadAloud()

const ROUND_SIZE = 20
const BLOCK_CHUNK = 30
const STATS_KEY = 'number-listening-stats'
const PREFS_KEY = 'number-listening-prefs'
// 积木音频跨组件实例复用（key = 音色 + NUL + 文本），由 MySQL 持久化提供。
// 首轮下载后解码为 PCM 并裁掉首尾静音，播放时按样本无缝拼接，消除积木间停顿。
const blockUrls = new Map()
const pcmBlocks = new Map()
const loadedVoices = new Set()
let audioCtx = null
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)()
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {})
  return audioCtx
}
function base64ToBytes(b64) {
  const bin = atob(b64 || '')
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}
function decodeAudioUrl(b64) {
  return URL.createObjectURL(new Blob([base64ToBytes(b64)], { type: 'audio/mpeg' }))
}
// 积木内置语速：拼题前先把单个积木压缩到 1.5 倍，拼接整句更紧凑连贯
const BLOCK_SPEED = 1.5
// 优先用 OfflineAudioContext 保调加速（detune 抵消 playbackRate 引起的升调）；
// 不支持时回退线性插值重采样。
async function speedUpBuffer(buffer, speed) {
  const len = Math.max(1, Math.floor(buffer.length / speed))
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext
  if (Ctx) {
    try {
      const ctx = new Ctx(buffer.numberOfChannels, len, buffer.sampleRate)
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.playbackRate.value = speed
      src.detune.value = -1200 * Math.log2(speed)
      src.connect(ctx.destination)
      src.start(0)
      return await ctx.startRendering()
    } catch (_) { /* 回退到线性插值 */ }
  }
  const ch = buffer.numberOfChannels
  const channels = Array.from({ length: ch }, () => new Float32Array(len))
  for (let c = 0; c < ch; c++) {
    const from = buffer.getChannelData(c)
    const to = channels[c]
    for (let i = 0; i < len; i++) {
      const pos = i * speed
      const i0 = Math.floor(pos)
      const v0 = from[i0] || 0
      const v1 = from[i0 + 1] || v0
      to[i] = v0 + (v1 - v0) * (pos - i0)
    }
  }
  return {
    sampleRate: buffer.sampleRate,
    length: len,
    numberOfChannels: ch,
    getChannelData: (c) => channels[c],
  }
}
// 5ms 窗口 RMS 找首尾有效声音，两侧各保留 15ms，避免吞掉词首辅音
async function trimSilencePcm(buffer) {
  const sr = buffer.sampleRate
  const len = buffer.length
  const ch = buffer.numberOfChannels
  const data = Array.from({ length: ch }, (_, i) => buffer.getChannelData(i))
  const win = Math.max(1, Math.floor(sr * 0.005))
  const wins = Math.ceil(len / win)
  const rms = new Float32Array(wins)
  let peak = 0
  for (let w = 0; w < wins; w++) {
    const s = w * win
    const e = Math.min(len, s + win)
    let sum = 0
    for (let i = s; i < e; i++) {
      let v = 0
      for (let c = 0; c < ch; c++) v += data[c][i]
      v /= ch
      sum += v * v
      const av = Math.abs(v)
      if (av > peak) peak = av
    }
    rms[w] = Math.sqrt(sum / (e - s))
  }
  const threshold = Math.max(0.003, peak * 0.015)
  let first = 0
  let last = wins - 1
  while (first < wins && rms[first] <= threshold) first++
  while (last > first && rms[last] <= threshold) last--
  if (first >= wins) { first = 0; last = wins - 1 }
  const pad = Math.floor(sr * 0.015)
  const start = Math.max(0, first * win - pad)
  const end = Math.min(len, (last + 1) * win + pad)
  const out = new Int16Array(end - start)
  for (let i = start; i < end; i++) {
    let v = 0
    for (let c = 0; c < ch; c++) v += data[c][i]
    v /= ch
    out[i - start] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)))
  }
  return { samples: out, sampleRate: sr }
}
async function loadBlocks(voiceId, onProgress) {
  if (loadedVoices.has(voiceId)) { onProgress?.(1); return }
  const total = AUDIO_BLOCKS.length
  let done = 0
  for (let start = 0; start < total; start += BLOCK_CHUNK) {
    const chunk = AUDIO_BLOCKS.slice(start, start + BLOCK_CHUNK)
    let res = null
    for (let attempt = 0; attempt < 2; attempt++) {
      try { res = await fetchTtsBlocks(chunk, voiceId); break } catch (e) { if (attempt === 1) throw e }
    }
    for (const text of chunk) {
      const p = res?.results?.[text]
      if (!p || p.error || !p.audio) continue
      const key = `${voiceId}\u0000${text}`
      if (!blockUrls.has(key)) blockUrls.set(key, decodeAudioUrl(p.audio))
      if (!pcmBlocks.has(key)) {
        try {
          const bytes = base64ToBytes(p.audio)
          const buf = await getAudioCtx().decodeAudioData(
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          )
          pcmBlocks.set(key, await trimSilencePcm(await speedUpBuffer(buf, BLOCK_SPEED)))
        } catch (_) { /* 解码失败时保留 mp3，播放自动回退二进制拼接 */ }
      }
    }
    done += chunk.length
    onProgress?.(done / total)
  }
  loadedVoices.add(voiceId)
}
// PCM 样本直接顺序拼接成单一 WAV（无编码间隙），比 mp3 帧拼接更连贯
const concatCache = new Map()
function encodeWav(samples, sampleRate) {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buf)
  const putStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)) }
  putStr(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true)
  putStr(8, 'WAVE'); putStr(12, 'fmt '); view.setUint32(16, 16, true)
  view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  putStr(36, 'data'); view.setUint32(40, samples.length * 2, true)
  let off = 44
  for (let i = 0; i < samples.length; i++, off += 2) view.setInt16(off, samples[i], true)
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))
}
function buildWavUrl(blocks, voiceId) {
  const parts = blocks.map((b) => pcmBlocks.get(`${voiceId}\u0000${b}`))
  if (parts.some((p) => !p || !p.samples.length)) return null
  const key = `wav\u0000${voiceId}\u0000${blocks.join('\u0000')}`
  if (concatCache.has(key)) return concatCache.get(key)
  const sampleRate = parts[0].sampleRate
  const total = parts.reduce((n, p) => n + p.samples.length, 0)
  const merged = new Int16Array(total)
  let off = 0
  for (const p of parts) { merged.set(p.samples, off); off += p.samples.length }
  const url = encodeWav(merged, sampleRate)
  if (concatCache.size >= 200) {
    const oldest = concatCache.keys().next().value
    URL.revokeObjectURL(concatCache.get(oldest))
    concatCache.delete(oldest)
  }
  concatCache.set(key, url)
  return url
}
// 兜底：同音色 / 同码率的 Edge TTS mp3 帧可直接顺序拼接（跳过后续片段 ID3v2 头）
function stripId3(bytes) {
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14)
      | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f)
    return bytes.subarray(10 + size)
  }
  return bytes
}
async function concatAudioUrl(blocks, voiceId) {
  const key = `mp3\u0000${voiceId}\u0000${blocks.join('\u0000')}`
  if (concatCache.has(key)) return concatCache.get(key)
  const chunks = await Promise.all(blocks.map(async (b) => {
    const url = blockUrls.get(`${voiceId}\u0000${b}`)
    if (!url) return null
    const buf = await (await fetch(url)).arrayBuffer()
    return stripId3(new Uint8Array(buf))
  }))
  if (chunks.some((c) => !c || !c.length)) throw new Error('积木音频缺失')
  const url = URL.createObjectURL(new Blob(chunks, { type: 'audio/mpeg' }))
  if (concatCache.size >= 200) {
    const oldest = concatCache.keys().next().value
    URL.revokeObjectURL(concatCache.get(oldest))
    concatCache.delete(oldest)
  }
  concatCache.set(key, url)
  return url
}
// 千分位输入：末尾逗号可暂留以便按 . 后继续输入 000；光标按已输入数字位数定位
function formatInputThousands(raw) {
  const s = String(raw ?? '')
  const trailingComma = /,\s*$/.test(s) ? ',' : ''
  const digits = s.replace(/\D/g, '')
  if (!digits && !trailingComma) return ''
  return formatThousands(digits) + trailingComma
}
// 按 raw 中光标前的数字位数 + 逗号数映射回格式化字符串的光标位置：
// 这样按 . 插入逗号后光标留在逗号右侧，继续输入 000 正好接成 5,236,000
function caretForRawPos(formatted, raw, rawPos) {
  const before = raw.slice(0, rawPos)
  const digitsBefore = before.replace(/\D/g, '').length
  const commasBefore = (before.match(/,/g) || []).length
  if (digitsBefore <= 0) return Math.min(commasBefore, formatted.length)
  let seen = 0
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i])) seen++
    if (seen === digitsBefore) return Math.min(i + 1 + commasBefore, formatted.length)
  }
  return formatted.length
}
const DOT_KEYS = new Set(['.', ',', '。', '．', '，'])
const PLUS_KEYS = new Set(['+', '＋'])
function isDotKey(e) {
  return DOT_KEYS.has(e.key) || e.code === 'Period' || e.code === 'NumpadDecimal' || e.code === 'Comma'
}
function isPlusKey(e) {
  return PLUS_KEYS.has(e.key) || e.code === 'NumpadAdd' || (e.code === 'Equal' && e.shiftKey)
}
function applyFieldValue(el, i, raw, rawPos = null) {
  const pos = rawPos ?? (el.selectionStart ?? raw.length)
  const formatted = formatInputThousands(raw)
  fieldInputs.value[i] = formatted
  nextTick(() => {
    el.value = formatted
    const caret = caretForRawPos(formatted, raw, pos)
    try { el.setSelectionRange(caret, caret) } catch (_) {}
  })
}
// 兜底：中文输入法可能绕过 keydown 直接上屏全角「。／＋」，在 input 中补做转换
function onFieldInput(e, i, format) {
  if (format !== 'int') return
  const el = e.target
  const val = el.value
  const pos = el.selectionStart ?? val.length
  const ch = val[pos - 1]
  if (DOT_KEYS.has(ch)) {
    applyFieldValue(el, i, val.slice(0, pos - 1) + ',' + val.slice(pos), pos)
    return
  }
  if (PLUS_KEYS.has(ch)) {
    applyFieldValue(el, i, val.slice(0, pos - 1) + '000' + val.slice(pos), pos + 2)
    return
  }
  applyFieldValue(el, i, val, pos)
}
function onFieldKeydown(e, i, format) {
  if (format !== 'int') return
  const val = e.target.value
  const pos = e.target.selectionStart ?? val.length
  if (isDotKey(e)) {
    e.preventDefault()
    applyFieldValue(e.target, i, val.slice(0, pos) + ',' + val.slice(pos), pos + 1)
  } else if (isPlusKey(e)) {
    e.preventDefault()
    applyFieldValue(e.target, i, val.slice(0, pos) + '000' + val.slice(pos), pos + 3)
  }
}

function loadStats() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STATS_KEY) || 'null')
    if (parsed && typeof parsed === 'object') {
      // 忽略旧版可能残留的 wrong 字段，仅保留累计统计
      return {
        total: Number(parsed.total) || 0,
        correct: Number(parsed.correct) || 0,
        byCategory: parsed.byCategory && typeof parsed.byCategory === 'object' ? parsed.byCategory : {},
      }
    }
  } catch {}
  return { total: 0, correct: 0, byCategory: {} }
}
const stats = ref(loadStats())
function saveStats() {
  try { localStorage.setItem(STATS_KEY, JSON.stringify(stats.value)) } catch {}
}

// 细分类型（按分类分别记忆）与连续号码长度持久化，刷新后恢复上次选择
function loadPrefs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null')
    const len = Number(parsed?.numberLength)
    return {
      subByCategory: parsed?.subByCategory && typeof parsed.subByCategory === 'object' ? parsed.subByCategory : {},
      numberLength: Number.isFinite(len)
        ? Math.min(NUMBER_LENGTH_MAX, Math.max(NUMBER_LENGTH_MIN, Math.round(len)))
        : 15,
    }
  } catch {}
  return { subByCategory: {}, numberLength: 15 }
}
const prefs = ref(loadPrefs())
function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs.value)) } catch {}
}
// 旧偏好里可能残留已废弃的细分类型（如 random / three），不在当前分类细分列表内时回落到全部混合
function normalizeSub(categoryId, sub) {
  if (sub === 'all') return 'all'
  const cat = CATEGORIES.find((c) => c.id === categoryId) || CATEGORIES[0]
  return cat.subs.some((s) => s.id === sub) ? sub : 'all'
}
const selectedCategory = ref('A')
const selectedSub = ref(normalizeSub('A', prefs.value.subByCategory.A))
const numberLength = ref(prefs.value.numberLength)
const voice = ref('en-US-AndrewNeural')
const rate = ref(1)
const currentCat = computed(() => CATEGORIES.find((c) => c.id === selectedCategory.value) || CATEGORIES[0])
const currentSubs = computed(() => currentCat.value.subs)
watch(selectedCategory, (cat) => { selectedSub.value = normalizeSub(cat, prefs.value.subByCategory[cat] || 'all') })
watch(selectedSub, (sub) => {
  prefs.value.subByCategory[selectedCategory.value] = sub
  savePrefs()
})
watch(numberLength, (len) => {
  prefs.value.numberLength = len
  savePrefs()
})

const questions = ref([])
const index = ref(0)
const current = computed(() => questions.value[index.value] || null)
const fieldInputs = ref([])
const grade = ref(null)
const answeredCorrect = ref(false)
const roundStats = ref({ done: 0, correct: 0 })
const roundFinished = ref(false)
const showTranscript = ref(false)
const loadingAudio = ref(false)
const playing = ref(false)
const paused = ref(false)
const audioError = ref('')
const preloading = ref(false)
const preloadDone = ref(0)
const preloadError = ref('')
let preloadToken = 0

const accuracy = computed(() => stats.value.total ? Math.round((stats.value.correct / stats.value.total) * 100) : 0)

// 音频：A/B 类把已入库的固定积木本地解码 PCM 裁静音后拼成单一 WAV 播放（无片段切换空隙）。
// 单个 Audio 元素按所选倍速播放，空格暂停/继续；未答对期间每次播完等 2 秒自动重播，答对才停止。
let audio = null
let audioToken = 0
let repeatTimer = 0
const REPEAT_DELAY_MS = 2000
function stopAudio() {
  if (repeatTimer) { clearTimeout(repeatTimer); repeatTimer = 0 }
  if (audio) {
    audio.pause()
    audio.onended = null
    audio.onerror = null
    audio = null
  }
  playing.value = false
  paused.value = false
}
function clearInputArea() {
  fieldInputs.value = (current.value?.fields || []).map(() => '')
  grade.value = null
}
// 按钮只由「是否主动暂停」决定：循环播放期间（含 2 秒重播间隙）恒显示「暂停」，避免抖动
function togglePause() {
  if (preloading.value || roundFinished.value || answeredCorrect.value) return
  if (paused.value) {
    paused.value = false
    const needReplay = !audio || audio.ended || audio.currentTime >= (audio.duration || 0) - 0.05
    if (needReplay) {
      clearInputArea()
      playCurrent(false)
    } else {
      audio.play().then(() => { playing.value = true }).catch(() => { audioError.value = '音频播放失败' })
    }
    return
  }
  // 播放中或 2 秒重播间隙：暂停整个循环
  paused.value = true
  playing.value = false
  if (repeatTimer) { clearTimeout(repeatTimer); repeatTimer = 0 }
  if (audio) audio.pause()
}
function scheduleRepeat(token) {
  if (token !== audioToken || answeredCorrect.value || paused.value || repeatTimer) return
  repeatTimer = setTimeout(() => {
    repeatTimer = 0
    if (token === audioToken && !answeredCorrect.value && !paused.value) {
      clearInputArea()
      playCurrent(true)
    }
  }, REPEAT_DELAY_MS)
}
async function playCurrent(showAutoBlockHint = false) {
  const q = current.value
  if (!q) return
  const token = ++audioToken
  stopAudio()
  loadingAudio.value = true
  audioError.value = ''
  try {
    let url
    if (q.blocks?.length) {
      const missing = q.blocks.some((b) => !blockUrls.get(`${voice.value}\u0000${b}`))
      if (missing) await loadBlocks(voice.value)
      if (token !== audioToken) return
      url = buildWavUrl(q.blocks, voice.value) || await concatAudioUrl(q.blocks, voice.value)
    } else {
      const payload = await prepare(q.audioText, q.audioText, 0, voice.value)
      url = payload.url
    }
    if (token !== audioToken) return
    // 加载/重播间隙已被主动暂停：不再起播，等用户点「继续」时重新走 playCurrent
    if (paused.value) return
    audio = new Audio(url)
    audio.playbackRate = rate.value
    audio.onended = () => {
      if (audioToken === token) { playing.value = false; paused.value = false; scheduleRepeat(token) }
    }
    audio.onerror = () => { if (audioToken === token) { playing.value = false; paused.value = false; audioError.value = '音频播放失败' } }
    await audio.play()
    if (token !== audioToken) return
    playing.value = true
  } catch (err) {
    if (token !== audioToken) return
    playing.value = false
    audioError.value = showAutoBlockHint
      ? '浏览器拦截了自动播放，请点击「播放」按钮'
      : (err?.message || '音频生成失败，请检查后端服务与网络')
  } finally {
    if (token === audioToken) loadingAudio.value = false
  }
}
watch(rate, (v) => { if (audio) audio.playbackRate = v })
// 换音色后前端缓存按「音色 + 文本」寻址，需重新一次性预加载当前 20 题音频
watch(voice, () => {
  if (preloading.value || !questions.value.length || roundFinished.value) return
  prepareRound([...questions.value], { focusKey: current.value?.key })
})

function resetAnswer() {
  clearInputArea()
  answeredCorrect.value = false
  showTranscript.value = false
  audioError.value = ''
}

// 开练前一次性加载全部音频：A/B 类所需固定积木（POST /api/tts/blocks，MySQL 命中即返），
// C/D 类整题走 POST /api/tts/read/batch；整题失败重试一次，仍失败则换新题补齐，保证满 20 题开练。
const toItems = (list) => list.map((q) => ({ text: q.audioText, fullText: q.audioText, startOffset: 0 }))

async function ensureAudio(list, voiceId, token, onProgress) {
  await prefetch(toItems(list), voiceId)
  if (token !== preloadToken) return []
  const failed = []
  for (let i = 0; i < list.length; i++) {
    const q = list[i]
    try {
      await prepare(q.audioText, q.audioText, 0, voiceId)
    } catch {
      failed.push(q)
    }
    onProgress?.((i + 1) / list.length)
    if (token !== preloadToken) return []
  }
  if (!failed.length) return []
  const stillFailed = []
  for (const q of failed) {
    try { await prepare(q.audioText, q.audioText, 0, voiceId) } catch { stillFailed.push(q) }
    if (token !== preloadToken) return []
  }
  return stillFailed
}

async function prepareRound(rawList, { focusKey = null } = {}) {
  const token = ++preloadToken
  stopAudio()
  preloading.value = true
  preloadDone.value = 0
  preloadError.value = ''
  let list = [...rawList]

  try {
    if (list.some((q) => q.blocks?.length)) {
      await loadBlocks(voice.value, (p) => { preloadDone.value = Math.round(p * 60) })
      if (token !== preloadToken) return
    }
    for (let pass = 0; pass < 3; pass++) {
      const cd = list.filter((q) => !q.blocks?.length)
      if (!cd.length) break
      const failed = await ensureAudio(cd, voice.value, token, (p) => {
        preloadDone.value = 60 + Math.round(p * 40)
      })
      if (token !== preloadToken) return
      if (!failed.length) break
      const failedKeys = new Set(failed.map((q) => q.key))
      if (pass === 2) {
        list = list.filter((q) => !failedKeys.has(q.key))
        if (!list.length) break
      } else {
        const replacements = generateQuestions(selectedCategory.value, selectedSub.value, failed.length, Math.random, { numberLength: numberLength.value })
        list = list.map((q) => (failedKeys.has(q.key) ? replacements.shift() : q))
      }
    }
  } catch (err) {
    if (token !== preloadToken) return
    preloading.value = false
    preloadError.value = err?.message || '音频加载失败，请重试'
    return
  }

  if (token !== preloadToken) return
  preloading.value = false
  preloadDone.value = 0
  if (!list.length) {
    preloadError.value = '题目音频全部加载失败，请检查后端与网络后重试'
    return
  }
  questions.value = list
  index.value = focusKey ? Math.max(0, list.findIndex((q) => q.key === focusKey)) : 0
  roundStats.value = { done: 0, correct: 0 }
  roundFinished.value = false
  resetAnswer()
  nextTick(() => playCurrent(true))
}

function startRound() {
  const list = generateQuestions(selectedCategory.value, selectedSub.value, ROUND_SIZE, Math.random, { numberLength: numberLength.value })
  prepareRound(list)
}

// 答对：停止循环发音、更新统计并立即进入下一题
function finishQuestion() {
  const q = current.value
  if (!q) return
  answeredCorrect.value = true
  audioToken++ // 作废在途播放与 2 秒定时器
  stopAudio()
  roundStats.value.done++
  roundStats.value.correct++
  stats.value.total++
  stats.value.correct++
  const catStat = stats.value.byCategory[q.category] || { total: 0, correct: 0 }
  catStat.total++
  catStat.correct++
  stats.value.byCategory[q.category] = catStat
  saveStats()

  if (index.value + 1 < questions.value.length) {
    index.value++
    resetAnswer()
    nextTick(() => playCurrent(true))
  } else {
    // 清空当前题指向，让模板切到本轮完成页（否则 current 非空会继续显示最后一题）
    index.value = questions.value.length
    roundFinished.value = true
  }
}

// 回车立即判分；错误清空重新输入，正确进入下一题
function onFieldEnter() {
  if (preloading.value || !current.value || answeredCorrect.value) return
  const q = current.value
  // 空输入直接忽略，避免误按回车跳题
  if (fieldInputs.value.every((v) => !String(v ?? '').trim())) return
  const res = gradeQuestion(q, { fields: [...fieldInputs.value] })
  grade.value = res
  if (res.correct) finishQuestion()
  else fieldInputs.value = q.fields.map(() => '')
}

function clearStats() {
  if (!window.confirm('确定清空累计统计？')) return
  stats.value = { total: 0, correct: 0, byCategory: {} }
  saveStats()
}

function onKeydown(e) {
  if (preloading.value || !current.value || roundFinished.value || answeredCorrect.value) return
  const tag = e.target?.tagName?.toLowerCase()
  const inInput = tag === 'input' || tag === 'textarea' || tag === 'select'
  if (e.key === ' ' && !inInput) {
    e.preventDefault()
    togglePause()
  }
  // 回车判分只由输入框 @keyup.enter 触发，避免与全局 keydown 双触发导致下一题被误判
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  audioToken++
  stopAudio()
})
</script>

<template>
  <div class="nl-root">
    <header class="nl-head">
      <button class="nl-back" @click="router.push('/')">← 返回</button>
      <h1>🔢 数字听力训练</h1>
      <div class="nl-head-stat">累计正确率 {{ accuracy }}% · {{ stats.correct }}/{{ stats.total }}</div>
      <button class="nl-link" @click="clearStats">清空统计</button>
    </header>

    <main class="nl-main">
      <section class="nl-setup">
        <div class="nl-section-title">1. 选择训练内容</div>
        <div class="nl-cats">
          <button
            v-for="c in CATEGORIES"
            :key="c.id"
            class="nl-cat"
            :class="{ active: selectedCategory === c.id }"
            @click="selectedCategory = c.id"
          >
            <div class="nl-cat-top">
              <span class="nl-cat-id">{{ c.id }}</span>
              <b>{{ c.name }}</b>
              <span class="nl-cat-mode">{{ c.mode === 'choice' ? '选择题' : '听写' }}</span>
            </div>
            <div class="nl-cat-desc">{{ c.desc }}</div>
          </button>
        </div>

        <div class="nl-subs">
          <span class="nl-label">细分类型</span>
          <button class="nl-chip" :class="{ active: selectedSub === 'all' }" @click="selectedSub = 'all'">全部混合</button>
          <button
            v-for="s in currentSubs"
            :key="s.id"
            class="nl-chip"
            :class="{ active: selectedSub === s.id }"
            @click="selectedSub = s.id"
          >{{ s.name }}</button>
        </div>

        <div v-if="selectedCategory === 'B' || selectedCategory === 'C'" class="nl-subs">
          <span class="nl-label">{{ selectedCategory === 'B' ? '号码长度' : '字母长度' }}（{{ numberLength }} 位）</span>
          <input
            v-model.number="numberLength"
            type="range"
            :min="NUMBER_LENGTH_MIN"
            :max="NUMBER_LENGTH_MAX"
            class="nl-range"
          />
          <span class="nl-fixed-count">{{ NUMBER_LENGTH_MIN }}–{{ NUMBER_LENGTH_MAX }} 位可自定义</span>
        </div>

        <div class="nl-opts">
          <span class="nl-fixed-count">每轮固定 {{ ROUND_SIZE }} 题 · 开始前一次性加载全部音频</span>
          <label>音色
            <select v-model="voice">
              <option v-for="v in ALL_VOICES" :key="v.id" :value="v.id">{{ v.name }}</option>
            </select>
          </label>
          <label>语速（积木已内置 1.5x）
            <select v-model.number="rate">
              <option :value="0.75">0.75x 慢速</option>
              <option :value="1">1.0x 常速</option>
              <option :value="1.25">1.25x 快速</option>
            </select>
          </label>
          <button class="nl-start" :disabled="preloading" @click="startRound">开始训练</button>
        </div>
      </section>

      <section v-if="preloading" class="nl-card nl-preload">
        <div class="nl-preload-title">正在一次性加载 {{ ROUND_SIZE }} 题音频… {{ preloadDone }}%</div>
        <div class="nl-progress"><div :style="{ width: preloadDone + '%' }"></div></div>
        <div class="nl-preload-hint">首次下载固定数字积木音频入 MySQL 后永久复用，之后任意随机组合本地拼接、不再重新合成</div>
        <div v-if="preloadError" class="nl-err">{{ preloadError }}</div>
      </section>

      <section v-else-if="current" class="nl-card">
        <div class="nl-card-head">
          <span>第 {{ index + 1 }} / {{ questions.length }} 题 · {{ current.categoryName }} / {{ current.subName }}</span>
          <span class="nl-round-score">本轮 {{ roundStats.correct }}/{{ roundStats.done }}</span>
        </div>
        <div class="nl-progress"><div :style="{ width: (index / questions.length) * 100 + '%' }"></div></div>

        <p class="nl-prompt">{{ current.prompt }}</p>

        <div class="nl-audio">
          <button class="nl-play" @click="togglePause">{{ paused ? '▶ 继续' : '⏸ 暂停' }}</button>
          <button class="nl-link" @click="showTranscript = !showTranscript">
            {{ showTranscript ? '隐藏原文' : '显示原文' }}
          </button>
          <span v-if="audioError" class="nl-err">{{ audioError }}</span>
          <div v-if="showTranscript" class="nl-transcript">{{ current.transcript }}</div>
        </div>

        <div class="nl-fields">
          <label v-for="(f, i) in current.fields" :key="i" class="nl-field">
            <span class="nl-field-label">{{ f.label }}</span>
            <input
              v-model="fieldInputs[i]"
              autocomplete="off"
              spellcheck="false"
              @input="onFieldInput($event, i, f.format)"
              @keydown="onFieldKeydown($event, i, f.format)"
              @keyup.enter="onFieldEnter()"
            />
          </label>
        </div>

        <div class="nl-actions">
          <div v-if="grade && !grade.correct" class="nl-feedback no">
            ✗ 输入有误，已清空请重新输入（须在下次重播前答对，否则重播会再次清空）
          </div>
        </div>
        <div class="nl-shortcut">回车立即判分，答对自动进入下一题 · 空格暂停 / 继续 · 数字输入按 . 插千分位逗号、按 + 补 000</div>
      </section>

      <section v-else-if="roundFinished" class="nl-card nl-summary">
        <h2>本轮完成</h2>
        <p class="nl-summary-score">
          答对 {{ roundStats.correct }} / {{ roundStats.done }}
          （{{ roundStats.done ? Math.round((roundStats.correct / roundStats.done) * 100) : 0 }}%）
        </p>
        <div class="nl-summary-actions">
          <button class="nl-start" @click="startRound">再来一轮</button>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.nl-root {
  min-height: 100vh;
  background: #f7f4ec;
  color: #4a3f33;
  font-size: 14px;
}
.nl-head {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 24px;
  background: #fffdf8;
  border-bottom: 1px solid #e2d8c8;
}
.nl-head h1 { margin: 0; font-size: 18px; color: #8b3a2a; }
.nl-back {
  border: 1px solid #d4c5b0;
  border-radius: 6px;
  background: #fff;
  padding: 6px 12px;
  cursor: pointer;
  color: #6b5b46;
}
.nl-back:hover { background: #f0e8d8; }
.nl-head-stat { margin-left: auto; color: #8a7a63; font-size: 13px; }
.nl-main { max-width: 960px; margin: 0 auto; padding: 20px 24px 48px; display: flex; flex-direction: column; gap: 18px; }
.nl-setup, .nl-card {
  background: #fffdf8;
  border: 1px solid #e2d8c8;
  border-radius: 10px;
  padding: 18px 20px;
}
.nl-section-title { font-weight: 700; color: #8b3a2a; margin-bottom: 12px; }
.nl-cats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.nl-cat {
  text-align: left;
  border: 1px solid #ddd0ba;
  border-radius: 8px;
  background: #fff;
  padding: 10px 12px;
  cursor: pointer;
  color: #4a3f33;
  transition: all 0.15s;
}
.nl-cat:hover { border-color: #8b3a2a; background: #fbf6ec; }
.nl-cat.active { border-color: #8b3a2a; background: #f6efe2; box-shadow: inset 0 0 0 1px #8b3a2a; }
.nl-cat-top { display: flex; align-items: center; gap: 8px; }
.nl-cat-id {
  display: inline-block; width: 22px; height: 22px; line-height: 22px; text-align: center;
  border-radius: 5px; background: #8b3a2a; color: #fff; font-weight: 700; font-size: 12px;
}
.nl-cat-mode { margin-left: auto; font-size: 11px; color: #8a7a63; background: #efe8da; padding: 2px 6px; border-radius: 4px; }
.nl-cat-desc { margin-top: 6px; font-size: 12px; color: #8a7a63; }
.nl-subs { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 14px; }
.nl-label { color: #8a7a63; font-size: 12px; margin-right: 4px; }
.nl-chip {
  border: 1px solid #ddd0ba; border-radius: 16px; background: #fff;
  padding: 4px 12px; font-size: 12px; cursor: pointer; color: #6b5b46;
}
.nl-chip:hover { border-color: #8b3a2a; }
.nl-chip.active { background: #8b3a2a; border-color: #8b3a2a; color: #fff; }
.nl-range { width: 160px; accent-color: #8b3a2a; }
.nl-opts { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-top: 16px; }
.nl-opts label { display: flex; align-items: center; gap: 6px; color: #6b5b46; font-size: 13px; }
.nl-opts select {
  border: 1px solid #d4c5b0; border-radius: 6px; background: #fff;
  padding: 5px 8px; color: #4a3f33; font-size: 13px;
}
.nl-start {
  border: none; border-radius: 6px; background: #8b3a2a; color: #fff;
  padding: 8px 18px; font-size: 13px; cursor: pointer;
}
.nl-fixed-count { color: #8a7a63; font-size: 12px; }
.nl-start:hover { background: #6f2c20; }
.nl-start:disabled { opacity: 0.45; cursor: default; }
.nl-preload-title { font-size: 16px; font-weight: 700; color: #8b3a2a; }
.nl-preload-hint { margin-top: 10px; color: #8a7a63; font-size: 12px; }
.nl-preload .nl-progress { margin: 12px 0 0; }
.nl-card-head { display: flex; align-items: center; justify-content: space-between; font-weight: 600; color: #6b5b46; }
.nl-round-score { color: #8b3a2a; font-size: 13px; }
.nl-progress { height: 6px; border-radius: 3px; background: #ece4d6; margin: 10px 0 16px; overflow: hidden; }
.nl-progress div { height: 100%; background: #8b3a2a; transition: width 0.2s; }
.nl-prompt { margin: 0 0 12px; font-size: 15px; font-weight: 600; }
.nl-audio { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 16px; }
.nl-play {
  border: 1px solid #8b3a2a; border-radius: 6px; background: #fff; color: #8b3a2a;
  padding: 8px 16px; font-size: 14px; font-weight: 600; cursor: pointer;
}
.nl-play:hover:not(:disabled) { background: #f6efe2; }
.nl-play:disabled { opacity: 0.5; cursor: default; }
.nl-link { border: none; background: none; color: #8b3a2a; text-decoration: underline; cursor: pointer; font-size: 12px; padding: 0; }
.nl-err { color: #cf1322; font-size: 12px; }
.nl-transcript { flex-basis: 100%; padding: 10px 12px; background: #f6efe2; border-radius: 6px; color: #6b5b46; line-height: 1.6; }
.nl-fields { display: flex; flex-wrap: wrap; gap: 12px; }
.nl-field {
  display: flex; flex-direction: column; gap: 5px; min-width: 140px; flex: 1 1 150px;
  color: #6b5b46; font-size: 12px;
}
.nl-field input {
  border: 1px solid #d4c5b0; border-radius: 6px; background: #fff;
  padding: 8px 10px; font-size: 16px; color: #4a3f33; outline: none;
}
.nl-field input:focus { border-color: #8b3a2a; }
.nl-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 18px; }
.nl-feedback { flex: 1; min-width: 220px; font-size: 13px; line-height: 1.5; }
.nl-feedback.no { color: #cf1322; }
.nl-shortcut { margin-top: 12px; color: #a08f76; font-size: 11px; }
.nl-summary h2 { margin: 0 0 8px; color: #8b3a2a; }
.nl-summary-score { font-size: 20px; font-weight: 700; margin: 0 0 16px; }
.nl-summary-actions { display: flex; gap: 10px; }
@media (max-width: 640px) {
  .nl-cats { grid-template-columns: 1fr; }
  .nl-head { flex-wrap: wrap; }
}
</style>

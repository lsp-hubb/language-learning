import { nextTick } from 'vue'
import {
  paraList, activeTab, readerScrollEl, isPlaying, playingPara,
} from './state.js'
import { readTtsKey, getAudio, normalizeTtsText } from '../data.js'
import { showToast } from './toast.js'
import { clearAudioPrefetch, hasAudioPrefetch, getCachedAudio, setCachedAudio, syncPrefetchWindow, base64ToBlob } from './audioPrefetch.js'
import { playbackState } from './audioState.js'
import {
  setHighlightAudio, setLocatedWords, stopWordHighlight, startWordHighlight,
  updateWordHighlight,
} from './audioHighlight.js'

// ===== 朗读：按段取本地音频逐段播放，word boundary 驱动逐词高亮 =====
// 对齐网页 useReadAloud.play()：每次播放新建 Audio(blobUrl)，避免安卓 WebView 复用同一元素
// 反复改 src / revokeObjectURL 后媒体播放器卡在旧状态导致「没声音」
let audio = null
let playToken = 0          // 每次起播 / 停止递增，作废旧的 play 超时回调
let playWatchdog = 0       // audio.play() 挂起兜底计时器

function clearPlayWatchdog() {
  if (playWatchdog) { clearTimeout(playWatchdog); playWatchdog = 0 }
}
// 息屏时 WebView 会暂停 requestAnimationFrame，故逐词高亮 / 单句到点停止改用 setInterval
// （配合原生 PARTIAL_WAKE_LOCK 保活，息屏仍能持续更新并触发段落续播）
function setNativeReadingActive(active) {
  try { window.NativeBridge?.setReadingActive?.(!!active) } catch (_) { /* 桌面预览无 Bridge */ }
}
function newAudioPlayer(url) {
  const a = new Audio(url)
  a.onended = handleAudioEnded
  a.onerror = () => {
    if (audio !== a) return
    showToast('音频播放失败，请重试或重新下载音频')
    stopReading()
  }
  return a
}
function releaseAudioPlayer() {
  clearPlayWatchdog()
  setHighlightAudio(null)
  if (!audio) return
  audio.pause()
  audio.onended = null
  audio.onerror = null
  audio.onloadedmetadata = null
  // blobUrl 统一由 audioPrefetch 持有，换段不能 revoke，否则预热缓存会被破坏
  audio = null
}

export function stopReading() {
  playToken++
  releaseAudioPlayer()
  isPlaying.value = false
  setNativeReadingActive(false)
  playingPara.value = -1
  stopWordHighlight()
}

// audio.play() 在 Android WebView 首次播放时偶发 Promise 永久挂起（无 error 回调、界面卡在播放条），
// 这里统一起播：成功后才开原生保活与逐词高亮；超过 4s 未 settle 则重建 Audio 重试一次。
function startAudioPlayback(player, token, fallbackIdx, retryOnStall = true) {
  clearPlayWatchdog()
  // 起播同步栈内即申请原生保活 + 启动续播看门狗，不等待 play() Promise
  // （息屏时 Promise 可能未 resolve，但音频仍在播）
  setNativeReadingActive(true)
  let settled = false
  const onPlaying = () => {
    if (token !== playToken || audio !== player) return
    settled = true
    clearPlayWatchdog()
    isPlaying.value = true
    startWordHighlight()
  }
  const onFail = (e) => {
    if (token !== playToken || audio !== player) return
    clearPlayWatchdog()
    showToast('朗读失败：' + (e?.message || '音频无法播放'))
    stopReading()
  }
  let p
  try { p = player.play() } catch (e) { onFail(e); return }
  if (p && typeof p.then === 'function') p.then(onPlaying).catch(onFail)
  else onPlaying()
  playWatchdog = setTimeout(() => {
    if (token !== playToken || audio !== player || settled || isPlaying.value) return
    if (retryOnStall) playParagraph(fallbackIdx, 0, false)
    else { showToast('音频启动超时，请重试或重新下载音频'); stopReading() }
  }, 4000)
}

// 按文章循环朗读：到末段后从第一段重新开始；缺音频段自动跳过，整篇都没有则停下提示下载
export async function playParagraph(pIdx, missTries = 0, retryOnStall = true) {
  const len = paraList.value.length
  if (!len) { stopReading(); return }
  const idx = ((pIdx % len) + len) % len
  const cached = getCachedAudio(idx)
  let blobUrl = cached?.blobUrl || ''
  let words = cached?.words || []
  if (!blobUrl) {
    if (cached === null) {
      if (missTries + 1 >= len) {
        stopReading()
        showToast('本文音频未下载，点右上角音频按钮查看并下载')
        return
      }
      return playParagraph(idx + 1, missTries + 1, retryOnStall)
    }
    const key = await readTtsKey(normalizeTtsText(paraList.value[idx]))
    const payload = await getAudio(key)
    if (!payload?.audio) {
      setCachedAudio(idx, null)
      if (missTries + 1 >= len) {
        stopReading()
        showToast('本文音频未下载，点右上角音频按钮查看并下载')
        return
      }
      return playParagraph(idx + 1, missTries + 1, retryOnStall)
    }
    blobUrl = URL.createObjectURL(base64ToBlob(payload.audio, 'audio/mpeg'))
    words = payload.words || []
    setCachedAudio(idx, { key, blobUrl, words })
  }
  playingPara.value = idx
  syncPrefetchWindow(idx) // 滚动窗口模式随播放进度释放窗口外内存、补齐后续段落
  releaseAudioPlayer()
  const token = ++playToken
  audio = newAudioPlayer(blobUrl)
  setHighlightAudio(audio)

  // 双语字幕由 updateWordHighlight() 逐词按笔记句区间更新（与网页 syncReadSubtitle 一致），换段先清空
  // 逐词高亮：与网页同源的 WordBoundary 时间戳 → 正文字符区间
  setLocatedWords(paraList.value[idx], words)

  startAudioPlayback(audio, token, idx, retryOnStall)
}

function handleAudioEnded() {
  // releaseAudioPlayer()/stopReading() 已把 onended 置空，能触发即代表当前 audio 仍在播；
  // 不依赖 isPlaying（息屏时 play() Promise 可能未 resolve 导致它为 false）
  if (audio && playingPara.value >= 0) playParagraph(playingPara.value + 1)
}

// APK 原生看门狗定时调用：息屏后 WebView 的 onended / 定时器可能被冻结，
// 由原生 Handler 唤醒本函数补切下一段；playParagraph 取模保证末段后回第一段循环。
export function onNativePlaybackTick() {
  const a = audio
  if (!a || playingPara.value < 0) return false
  if (a.ended || (a.duration > 0 && a.currentTime >= a.duration - 0.25)) {
    playParagraph(playingPara.value + 1)
  }
  return true
}

export function toggleReading() {
  if (isPlaying.value && audio) {
    audio.pause()
    isPlaying.value = false
    setNativeReadingActive(false)
    if (playbackState.wordTimerId) { clearInterval(playbackState.wordTimerId); playbackState.wordTimerId = 0 }
  } else if (playingPara.value >= 0 && audio) {
    startAudioPlayback(audio, ++playToken, playingPara.value)
  } else {
    // 先在点击同步栈内让 APK 申请音频焦点，再同步起播（命中首段预取时无 IndexedDB 等待）
    try { window.NativeBridge?.prepareAudioFocus?.() } catch (_) { /* 桌面预览无 Bridge */ }
    playParagraph(0)
  }
}

// 逐段跳转（控制条最外层两个按钮）
export function prevParagraph() { playParagraph(playingPara.value - 1) }
export function nextParagraph() { playParagraph(playingPara.value + 1) }

// 逐句跳转（控制条靠近暂停键的两个按钮）：以当前句为基准跳到前/后一句句首，越界则切段
function seekSentence(delta) {
  const pIdx = playingPara.value
  if (pIdx < 0 || !audio) return
  const ms = audio.currentTime * 1000
  const times = playbackState.currentSentences
  if (!times.length) {
    if (delta > 0) nextParagraph()
    else prevParagraph()
    return
  }
  // 与 updateWordHighlight 的 +40ms 容差对齐，最后一个已开始的句子即「当前句」；
  // 上一句须跳到当前句之前那一句，不能只把当前句从头再播一遍
  let cur = -1
  for (let i = 0; i < times.length; i++) {
    if (times[i] <= ms + 40) cur = i
    else break
  }
  const target = delta > 0 ? times[cur + 1] : cur > 0 ? times[cur - 1] : null
  if (target != null) {
    audio.currentTime = target / 1000
    updateWordHighlight()
  } else if (delta > 0) nextParagraph()
  else prevParagraph()
}
export function prevSentence() { seekSentence(-1) }
export function nextSentence() { seekSentence(1) }

// 定位按钮：把当前朗读高亮提到正文可视区中间
export function locateReading() {
  const el = readerScrollEl.value
  if (!el) return
  activeTab.value = 'body'
  nextTick(() => {
    const target = el.querySelector('.reading-current') || el.querySelector('.para-playing')
    if (!target) return
    const box = el.getBoundingClientRect()
    const rect = target.getBoundingClientRect()
    const top = el.scrollTop + (rect.top - box.top) - el.clientHeight / 2 + rect.height / 2
    el.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  })
}

// 系统内存紧张（原生 onTrimMemory / onLowMemory 回调）：立即停播并释放预热音频
export function registerLowMemoryHandler() {
  window.__onMobileLowMemory = () => {
    if (!hasAudioPrefetch()) return
    stopReading()
    clearAudioPrefetch()
    showToast('系统内存紧张，已释放音频缓存')
  }
}

export function disposeAudioPlayback() {
  stopReading()
  clearAudioPrefetch()
  delete window.__onMobileLowMemory
}

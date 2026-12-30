import { buildWavUrl, prepareAudioBlocks, isPrepReady } from './useBlockAudio.js'

const REPEAT_DELAY_MS = 2000

// 数字听力题目音频播放：自动起播、播完隔 2 秒循环、暂停/继续与重播清输入
export function useNumberAudio(s) {
  let audio = null
  let audioToken = 0
  let repeatTimer = 0

  function stopAudio() {
  if (repeatTimer) { clearTimeout(repeatTimer); repeatTimer = 0 }
  if (audio) {
    audio.pause()
    audio.onended = null
    audio.onerror = null
    audio = null
  }
  s.playing.value = false
  s.paused.value = false
}
  function clearInputArea() {
  s.fieldInputs.value = (s.current.value?.fields || []).map(() => '')
  s.grade.value = null
}
  function togglePause() {
  if (s.preloading.value || s.roundFinished.value || s.answeredCorrect.value) return
  if (s.paused.value) {
    s.paused.value = false
    const needReplay = !audio || audio.ended || audio.currentTime >= (audio.duration || 0) - 0.05
    if (needReplay) { clearInputArea(); playCurrent(false) }
    else audio.play().then(() => { s.playing.value = true }).catch(() => { s.audioError.value = '音频播放失败' })
    return
  }
  s.paused.value = true
  s.playing.value = false
  if (repeatTimer) { clearTimeout(repeatTimer); repeatTimer = 0 }
  if (audio) audio.pause()
}
  function scheduleRepeat(token) {
  if (token !== audioToken || s.answeredCorrect.value || s.paused.value || repeatTimer) return
  repeatTimer = setTimeout(() => {
    repeatTimer = 0
    if (token === audioToken && !s.answeredCorrect.value && !s.paused.value) {
      clearInputArea()
      playCurrent(true)
    }
  }, REPEAT_DELAY_MS)
}
  async function playCurrent(showAutoBlockHint = false) {
  const q = s.current.value
  if (!q) return
  const token = ++audioToken
  stopAudio()
  s.loadingAudio.value = true
  s.audioError.value = ''
  try {
    if (!isPrepReady()) await prepareAudioBlocks()
    if (token !== audioToken) return
    const url = buildWavUrl(q.blocks)
    if (!url) throw new Error('积木音频缺失')
    // 加载/重播间隙已被主动暂停：不再起播，等用户点「继续」时重新走 playCurrent
    if (s.paused.value) return
    audio = new Audio(url)
    audio.onended = () => {
      if (audioToken === token) { s.playing.value = false; s.paused.value = false; scheduleRepeat(token) }
    }
    audio.onerror = () => { if (audioToken === token) { s.playing.value = false; s.paused.value = false; s.audioError.value = '音频播放失败' } }
    await audio.play()
    if (token !== audioToken) return
    s.playing.value = true
  } catch (err) {
    if (token !== audioToken) return
    s.playing.value = false
    s.audioError.value = showAutoBlockHint ? '浏览器拦截了自动播放，请点击「暂停」按钮' : (err?.message || '音频加载失败')
  } finally {
    if (token === audioToken) s.loadingAudio.value = false
  }
}

  function cancelAudio() { audioToken++; stopAudio() }
  return { stopAudio, clearInputArea, togglePause, playCurrent, cancelAudio }
}

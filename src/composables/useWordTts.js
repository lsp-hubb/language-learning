import { onUnmounted, ref, watch } from 'vue'
import { createWordAudio, disposeWordAudios, playWordAudio } from '@/utils/wordTts'

// 查词后自动发音的统一开关：自动查词卡片与手动查词卡片都走 autoPlayAudio，
// 在这里统一拦截即可同时控制两者；默认关闭，用户开启后记住状态，下次进入恢复。
const AUTO_PRONOUNCE_KEY = 'wordAutoPronounce'
function loadAutoPronounce() {
  try {
    const raw = localStorage.getItem(AUTO_PRONOUNCE_KEY)
    return raw === null ? false : JSON.parse(raw) === true
  } catch {
    return false
  }
}
export const autoPronounce = ref(loadAutoPronounce())
watch(autoPronounce, (v) => {
  try { localStorage.setItem(AUTO_PRONOUNCE_KEY, JSON.stringify(v)) } catch {}
})

// 原型词音标发音：原型词不是当前主词，不能走 useWordTts 的单槽 audioCache（会顶掉主词音标），
// 这里按词即时建一个临时 Audio 播放，播完由浏览器回收；仅用于原型词补充里的点击发音。
export function playWordAudioFor(word, accent) {
  if (!word) return
  playWordAudio(createWordAudio(word, accent))
}

// 统一 TTS 发音逻辑：浏览器 audio 直连有道 dictvoice + HTTP 缓存 + 播放 + 卸载回收。
// 不再请求 /api/tts，发音延迟不再经过 Vite 代理与 Node 后端。
// 注意：缓存按「组件实例」隔离，避免两个卡片同时持有对方会话的音频元素。
export function useWordTts() {
  const audioCache = {}
  let lastCachedWord = ''
  // 预加载代次：快速连续划词时，旧单词不得覆盖新词的音频元素。
  let preloadToken = 0

  function preloadAudio(word) {
    if (!word) return preloadToken
    if (word === lastCachedWord && audioCache.uk && audioCache.us) return preloadToken
    disposeWordAudios(audioCache)
    const token = ++preloadToken
    lastCachedWord = word
    audioCache.uk = createWordAudio(word, 'uk')
    audioCache.us = createWordAudio(word, 'us')
    return token
  }

  function playAudio(accent) {
    playWordAudio(audioCache[accent])
  }

  async function autoPlayAudio(word, shouldPlay = true) {
    if (!word) return
    // 无论开关状态都要预加载：关闭自动发音时若跳过预加载，
    // 缓存里仍是上一个词的音频，手动点音标就会播到旧词（悬停查词卡也依赖此处预载）。
    const token = preloadAudio(word)
    if (token !== preloadToken || word !== lastCachedWord) return
    if (shouldPlay && autoPronounce.value) playAudio('uk')
  }

  onUnmounted(() => {
    preloadToken++
    lastCachedWord = ''
    disposeWordAudios(audioCache)
  })

  return { preloadAudio, playAudio, autoPlayAudio }
}

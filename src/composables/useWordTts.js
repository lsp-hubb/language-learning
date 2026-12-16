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

// 统一 TTS 发音逻辑：浏览器 audio 直连有道 dictvoice + HTTP 缓存 + 播放 + 卸载回收。
// 不再请求 /api/tts，因此公网发音延迟不再经过 Cloudflare Tunnel / nginx / Node 后端。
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

  async function autoPlayAudio(word) {
    if (!word) return
    // 无论开关状态都要预加载：关闭自动发音时若跳过预加载，
    // 缓存里仍是上一个词的音频，手动点音标就会播到旧词。
    const token = preloadAudio(word)
    if (token !== preloadToken || word !== lastCachedWord) return
    if (autoPronounce.value) playAudio('uk')
  }

  onUnmounted(() => {
    preloadToken++
    lastCachedWord = ''
    disposeWordAudios(audioCache)
  })

  return { preloadAudio, playAudio, autoPlayAudio }
}

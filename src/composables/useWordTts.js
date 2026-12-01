import { onUnmounted, ref, watch } from 'vue'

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

// 统一 TTS 发音逻辑：预下载 + Blob 缓存 + 点击/自动播放 + 卸载回收。
// 手动卡片与划词卡片共用，消除两套逐行重复代码。
// 注意：Blob 缓存按「组件实例」隔离，避免两个卡片同时持有对方会话的 URL。
export function useWordTts() {
  const audioCache = {}
  let lastCachedWord = ''
  // 预加载代次：快速连续划词时，旧请求的回包不得写入新词的缓存（否则覆盖 URL 且不 revoke）
  let preloadToken = 0
  let autoPlayAbort = null

  function ttsUrl(word, accent) {
    return `/api/tts?word=${encodeURIComponent(word)}&accent=${accent}`
  }

  async function preloadAudio(word) {
    if (!word) return
    if (word === lastCachedWord && audioCache.uk && audioCache.us) return
    for (const key of Object.keys(audioCache)) {
      URL.revokeObjectURL(audioCache[key])
      delete audioCache[key]
    }
    const token = ++preloadToken
    lastCachedWord = word
    await Promise.all(['uk', 'us'].map(async (accent) => {
      try {
        const resp = await fetch(ttsUrl(word, accent))
        if (!resp.ok || token !== preloadToken || word !== lastCachedWord) return
        const blob = await resp.blob()
        if (token !== preloadToken || word !== lastCachedWord) return
        audioCache[accent] = URL.createObjectURL(blob)
      } catch {
        // 发音失败不影响查词主流程
      }
    }))
  }

  function playAudio(accent) {
    const url = audioCache[accent]
    if (url) {
      // 浏览器可能拦截自动播放；用户主动点击的播放也应给出可感知的失败提示
      new Audio(url).play().catch(() => {})
    }
  }

  async function autoPlayAudio(word) {
    if (!word) return
    // 无论开关状态都要按当前词预加载：关闭自动发音时若跳过预加载，
    // 缓存里仍是上一个词的 URL，手动点音标就会播到旧词。
    await preloadAudio(word)
    if (word !== lastCachedWord) return
    if (autoPronounce.value) playAudio('uk')
  }

  onUnmounted(() => {
    preloadToken++
    lastCachedWord = ''
    if (autoPlayAbort) autoPlayAbort = null
    for (const key of Object.keys(audioCache)) {
      URL.revokeObjectURL(audioCache[key])
      delete audioCache[key]
    }
  })

  return { preloadAudio, playAudio, autoPlayAudio }
}

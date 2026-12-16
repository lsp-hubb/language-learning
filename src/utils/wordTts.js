// 单词发音：浏览器 HTMLAudioElement 直连有道 dictvoice。
// 媒体播放不受普通 fetch 的 CORS 限制，因此无需经过本机 /api/tts 代理；
// 缓存交给浏览器 HTTP 缓存，组件只负责预加载与播放当前词。

const DICTVOICE_URL = 'https://dict.youdao.com/dictvoice'

export function wordTtsUrl(word, accent) {
  const type = accent === 'uk' ? 1 : 2
  return `${DICTVOICE_URL}?audio=${encodeURIComponent(word)}&type=${type}`
}

export function createWordAudio(word, accent) {
  const audio = new Audio(wordTtsUrl(word, accent))
  audio.preload = 'auto'
  try { audio.load() } catch {}
  return audio
}

export function playWordAudio(audio) {
  if (!audio) return
  try { audio.currentTime = 0 } catch {}
  audio.play().catch(() => {})
}

export function disposeWordAudios(cache) {
  for (const key of Object.keys(cache)) {
    const audio = cache[key]
    if (!audio) continue
    try { audio.pause() } catch {}
    try {
      audio.removeAttribute('src')
      audio.load()
    } catch {}
    delete cache[key]
  }
}

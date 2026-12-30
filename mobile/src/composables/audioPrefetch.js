import { readerArticle, paraList, playingPara } from './state.js'
import { readTtsKey, getAudio, normalizeTtsText } from '../data.js'

// ===== 整篇音频内存预热（超 30 MB 自动降级为当前段前后各 1 段滚动窗口）=====
export const PREFETCH_LIMIT_BYTES = 30 * 1024 * 1024
let audioPrefetch = null   // { articleId, rolling, items: Map<idx, {key, blobUrl, words}|null> }
let prefetchSeq = 0        // 换文章时作废旧预热任务

export function hasAudioPrefetch() { return !!audioPrefetch }

export function clearAudioPrefetch() {
  prefetchSeq++
  const old = audioPrefetch
  audioPrefetch = null
  if (!old) return
  for (const item of old.items.values()) {
    if (item?.blobUrl) { try { URL.revokeObjectURL(item.blobUrl) } catch (_) {} }
  }
}

export function getCachedAudio(idx) {
  if (!audioPrefetch || audioPrefetch.articleId !== readerArticle.value?.id) return undefined
  return audioPrefetch.items.get(idx)
}

export function setCachedAudio(idx, item) {
  if (!audioPrefetch || audioPrefetch.articleId !== readerArticle.value?.id) {
    audioPrefetch = { articleId: readerArticle.value?.id, rolling: false, items: new Map() }
  }
  audioPrefetch.items.set(idx, item)
}

export function base64ToBlob(b64, type) {
  const bin = atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type })
}

// 打开文章即预热段落音频为 blob URL 常驻内存，换段随用即读；
// 只留 words 与 blobUrl、不留 base64 原串以省内存；首段优先、每 4 段让出主线程保持界面流畅。
// 估算总量超过 30 MB 时降级为「当前段前后各 1 段」滚动窗口，避免大文章撑爆手机内存。
export async function prefetchArticleAudio() {
  const articleId = readerArticle.value?.id
  const paragraphs = paraList.value
  if (!articleId || !paragraphs.length) return
  const seq = ++prefetchSeq
  const cache = { articleId, rolling: false, items: new Map() }
  audioPrefetch = cache
  // 第一遍只估算总字节，不驻留 base64 字符串
  let totalBytes = 0
  for (let i = 0; i < paragraphs.length; i++) {
    if (seq !== prefetchSeq || audioPrefetch !== cache) return
    const key = await readTtsKey(normalizeTtsText(paragraphs[i]))
    const payload = await getAudio(key)
    if (payload?.audio) totalBytes += Math.round((payload.audio.length * 3) / 4)
  }
  if (seq !== prefetchSeq || audioPrefetch !== cache) return
  cache.rolling = totalBytes > PREFETCH_LIMIT_BYTES
  const center = Math.max(0, playingPara.value)
  const order = cache.rolling
    ? [center - 1, center, center + 1].filter((i) => i >= 0 && i < paragraphs.length)
    : [0, ...Array.from({ length: paragraphs.length - 1 }, (_, i) => i + 1)]
  for (let i = 0; i < order.length; i++) {
    if (seq !== prefetchSeq || audioPrefetch !== cache) return
    const idx = order[i]
    const key = await readTtsKey(normalizeTtsText(paragraphs[idx]))
    const payload = await getAudio(key)
    if (seq !== prefetchSeq || audioPrefetch !== cache) return
    cache.items.set(idx, payload?.audio
      ? { key, blobUrl: URL.createObjectURL(base64ToBlob(payload.audio, 'audio/mpeg')), words: payload.words || [] }
      : null)
    if (!cache.rolling && i > 0 && i % 4 === 0) await new Promise((r) => setTimeout(r, 0))
  }
}

// 滚动窗口模式换段时：释放窗口外 blob URL，补齐窗口内缺失段
export async function syncPrefetchWindow(centerIdx) {
  const cache = audioPrefetch
  if (!cache?.rolling || cache.articleId !== readerArticle.value?.id) return
  const seq = prefetchSeq
  const keep = new Set([centerIdx - 1, centerIdx, centerIdx + 1])
  for (const [idx, item] of cache.items) {
    if (keep.has(idx)) continue
    cache.items.delete(idx)
    if (item?.blobUrl) { try { URL.revokeObjectURL(item.blobUrl) } catch (_) {} }
  }
  const paragraphs = paraList.value
  for (const idx of keep) {
    if (idx < 0 || idx >= paragraphs.length || cache.items.has(idx)) continue
    const key = await readTtsKey(normalizeTtsText(paragraphs[idx]))
    if (seq !== prefetchSeq || audioPrefetch !== cache) return
    const payload = await getAudio(key)
    if (seq !== prefetchSeq || audioPrefetch !== cache) return
    cache.items.set(idx, payload?.audio
      ? { key, blobUrl: URL.createObjectURL(base64ToBlob(payload.audio, 'audio/mpeg')), words: payload.words || [] }
      : null)
  }
}

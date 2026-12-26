// 手机端在线合成音频：按文章逐段调用 Edge TTS（经 APK NativeBridge.synthEdgeTts 代发
// WebSocket），把 {key, audio, words} 落盘到与同步包共用的 IndexedDB audio store。
// token 由 edgeTtsToken.js 生成；文本/key 口径与电脑端 tts_synth.py 一致，故可复用
// readTtsKey / getAudio / locateTtsWords 及逐词高亮、双语字幕、定位按钮。
import { generateSecMsGecV2, EDGE_TTS_GEC_VERSION } from './edgeTtsToken.js'
import { getAudio, putAudio, readTtsKey, normalizeTtsText, MOBILE_VOICE, MOBILE_RATE } from './data.js'

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const WSS_BASE = 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1'

function hexId() {
  const b = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(b)
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

function edgeDate() {
  return new Date().toUTCString().replace('GMT', 'GMT+0000 (Coordinated Universal Time)')
}

function escapeXml(s) {
  return String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function buildMessages(text) {
  const config = 'X-Timestamp:' + edgeDate() + '\r\n' +
    'Content-Type:application/json; charset=utf-8\r\n' +
    'Path:speech.config\r\n\r\n' +
    JSON.stringify({
      context: {
        synthesis: {
          audio: {
            metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'true' },
            outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
          },
        },
      },
    }) + '\r\n'
  const ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>" +
    `<voice name='${MOBILE_VOICE}'>` +
    `<prosody pitch='+0Hz' rate='${MOBILE_RATE}' volume='+0%'>${escapeXml(text)}</prosody>` +
    '</voice></speak>'
  const ssmlMsg = 'X-RequestId:' + hexId() + '\r\n' +
    'Content-Type:application/ssml+xml\r\n' +
    'X-Timestamp:' + edgeDate() + 'Z\r\n' +
    'Path:ssml\r\n\r\n' + ssml
  const url = `${WSS_BASE}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&ConnectionId=${hexId()}` +
    `&Sec-MS-GEC=${generateSecMsGecV2()}` +
    `&Sec-MS-GEC-Version=${EDGE_TTS_GEC_VERSION}`
  return { url, config, ssmlMsg }
}

let cbSeq = 0
const pending = new Map()
window.__ttsSynthCb = (callbackId, payload) => {
  const key = String(callbackId)
  const resolvers = pending.get(key)
  if (!resolvers) return
  pending.delete(key)
  let data = payload
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload) } catch (_) { data = { ok: false, error: payload || 'TTS 合成返回异常' } }
  }
  resolvers(data && typeof data === 'object' ? data : { ok: false, error: 'TTS 回调数据无效' })
}

function synthOnce(text) {
  return new Promise((resolve, reject) => {
    const bridge = window.NativeBridge
    if (!bridge?.synthEdgeTts) return reject(new Error('当前 APP 不支持在线合成，请升级 APK 后再试'))
    const { url, config, ssmlMsg } = buildMessages(text)
    const callbackId = 'tts' + (++cbSeq)
    // 与原生 MainActivity.TTS_TIMEOUT_MS 对齐：20s 主动超时并关闭挂起的 WebSocket
    const timer = setTimeout(() => {
      pending.delete(callbackId)
      reject(new Error('在线合成超时（20s），请检查网络'))
    }, 20000)
    pending.set(callbackId, (res) => {
      clearTimeout(timer)
      resolve(res)
    })
    try {
      bridge.synthEdgeTts(url, config, ssmlMsg, callbackId)
    } catch (e) {
      clearTimeout(timer)
      pending.delete(callbackId)
      reject(e)
    }
  })
}

const TTS_CONCURRENCY = 6 // 手机端并发合成段数

// 检查某篇文章的音频是否已全部缓存
export async function isArticleAudioReady(paragraphs) {
  for (const p of paragraphs || []) {
    const key = await readTtsKey(normalizeTtsText(p))
    const item = await getAudio(key)
    if (!item?.audio) return false
  }
  return (paragraphs || []).length > 0
}

// 查询某篇文章逐段音频就绪状态（单音色 Andrew），供手机端可视化面板展示。
// bytes 为 base64 mp3 近似大小，words 为 WordBoundary 词数。
export async function getArticleAudioStatus(paragraphs) {
  const list = (paragraphs || []).map((p) => normalizeTtsText(p))
  const items = []
  let ready = 0
  for (let i = 0; i < list.length; i++) {
    const text = list[i]
    const key = await readTtsKey(text)
    const item = await getAudio(key)
    const ok = !!item?.audio
    if (ok) ready++
    items.push({
      index: i,
      text,
      preview: text.length > 72 ? text.slice(0, 72) + '…' : text,
      ready: ok,
      words: ok ? (item.words?.length || 0) : 0,
      bytes: ok ? Math.round((item.audio.length * 3) / 4) : 0,
    })
  }
  return { total: list.length, ready, missing: list.length - ready, items }
}

// 按文章并发在线合成并缓存（worker pool，最多 concurrency 路同时在途）；已缓存的段落跳过。
// onProgress(done, total) 回报进度；onActive(indices) 回报当前正在合成的段下标，供面板标橙色；
// shouldCancel() 返回 true 时停止领取新段并丢弃在途结果。
// 单段失败不中断其余段，最后汇总 failed 与首个错误，重试时已成功段自动跳过。
export async function downloadArticleAudio(paragraphs, onProgress, shouldCancel, concurrency = TTS_CONCURRENCY, onActive) {
  const list = (paragraphs || []).map((p) => normalizeTtsText(p))
  const total = list.length
  let cursor = 0
  let done = 0
  let failed = 0
  let firstError = ''
  let cancelled = false
  const active = new Set()
  const emitActive = () => onActive?.([...active].sort((a, b) => a - b))

  const worker = async () => {
    while (cursor < total) {
      if (shouldCancel?.()) { cancelled = true; return }
      const idx = cursor++
      const text = list[idx]
      const key = await readTtsKey(text)
      if (await getAudio(key)) { done++; onProgress?.(done, total); continue }
      if (!text.trim()) { done++; onProgress?.(done, total); continue }
      active.add(idx)
      emitActive()
      try {
        let res
        try {
          res = await synthOnce(text)
        } catch (e) {
          if (!firstError) firstError = e.message || '在线合成失败'
          failed++
          continue
        }
        if (shouldCancel?.()) { cancelled = true; return }
        if (!res?.ok || !res.audio) {
          if (!firstError) firstError = res?.error || '在线合成失败'
          failed++
          continue
        }
        try {
          await putAudio({ key, audio: res.audio, words: res.words || [] })
        } catch (e) {
          if (!firstError) firstError = e.message || '音频写入失败'
          failed++
          continue
        }
        done++
        onProgress?.(done, total)
      } finally {
        active.delete(idx)
        emitActive()
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()))
  if (cancelled) return { done, total, failed, cancelled: true }
  if (failed) return { done, total, failed, error: failed > 1 ? `${failed} 段失败：${firstError}` : firstError }
  return { done, total, failed, cancelled: false }
}

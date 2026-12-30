import { AUDIO_BLOCKS } from '@shared/numberListening.js'
import { downloadArticleAudio } from '../edgeTtsClient.js'
import { getAudio, putAudio, readTtsKey, MOBILE_VOICE } from '../data.js'

// ===== 积木音频（IndexedDB + APK NativeBridge Edge TTS，解码后保调 1.5x 加速 + 裁静音 + PCM 拼接）=====
const BLOCK_SPEED = 1.5
const pcmBlocks = new Map()
let audioCtx = null
let prepReady = false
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
    } catch (_) {}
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
  return { sampleRate: buffer.sampleRate, length: len, numberOfChannels: ch, getChannelData: (c) => channels[c] }
}
function trimSilencePcm(buffer) {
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
      if (Math.abs(v) > peak) peak = Math.abs(v)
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
const wavCache = new Map()
export function buildWavUrl(blocks) {
  const parts = blocks.map((b) => pcmBlocks.get(b))
  if (parts.some((p) => !p || !p.samples.length)) return null
  const key = blocks.join('\u0000')
  if (wavCache.has(key)) return wavCache.get(key)
  const sampleRate = parts[0].sampleRate
  const total = parts.reduce((n, p) => n + p.samples.length, 0)
  const merged = new Int16Array(total)
  let off = 0
  for (const p of parts) { merged.set(p.samples, off); off += p.samples.length }
  const url = encodeWav(merged, sampleRate)
  if (wavCache.size >= 120) {
    const oldest = wavCache.keys().next().value
    URL.revokeObjectURL(wavCache.get(oldest))
    wavCache.delete(oldest)
  }
  wavCache.set(key, url)
  return url
}
async function fetchBlocksFromServer(texts, onProgress) {
  const BATCH = 30
  let done = 0
  for (let i = 0; i < texts.length; i += BATCH) {
    const chunk = texts.slice(i, i + BATCH)
    let data
    try {
      const res = await fetch('/api/tts/blocks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: chunk, voice: MOBILE_VOICE }),
      })
      if (!res.ok) throw new Error(`积木接口请求失败（${res.status}）`)
      data = await res.json()
    } catch (err) {
      if (err?.message?.startsWith('积木接口请求失败')) throw err
      throw new Error('无法连接电脑后端获取积木音频（手机端请用新版 APK 联网合成）')
    }
    for (const text of chunk) {
      const item = data.results?.[text]
      if (item?.error) throw new Error(`积木音频合成失败：${text}（${item.error}）`)
      if (!item?.audio) throw new Error(`积木音频缺失：${text}`)
      await putAudio({ key: await readTtsKey(text), audio: item.audio, words: item.words || [] })
    }
    done += chunk.length
    onProgress?.(done / texts.length)
  }
}
export async function prepareAudioBlocks(onProgress) {
  if (prepReady && pcmBlocks.size === AUDIO_BLOCKS.length) { onProgress?.(1); return }
  const bridge = window.NativeBridge
  if (bridge) {
    if (!bridge.synthEdgeTts) throw new Error('当前 APP 不支持在线合成，请升级 APK 后再试')
    const res = await downloadArticleAudio(AUDIO_BLOCKS, (done, total) => onProgress?.(done / total * 0.6),
      () => false, 6)
    if (res?.failed || res?.cancelled) throw new Error(res?.error || '部分积木音频合成失败')
  } else {
    // 桌面预览 / 浏览器调试无 APK Bridge：改走后端积木接口（MySQL 积木库）
    await fetchBlocksFromServer(AUDIO_BLOCKS, (p) => onProgress?.(p * 0.6))
  }
  let done = 0
  for (const text of AUDIO_BLOCKS) {
    if (!pcmBlocks.has(text)) {
      const key = await readTtsKey(text)
      const item = await getAudio(key)
      if (!item?.audio) throw new Error(`积木音频缺失：${text}`)
      const bytes = base64ToBytes(item.audio)
      const buf = await getAudioCtx().decodeAudioData(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      )
      pcmBlocks.set(text, trimSilencePcm(await speedUpBuffer(buf, BLOCK_SPEED)))
    }
    done++
    onProgress?.(0.6 + done / AUDIO_BLOCKS.length * 0.4)
  }
  prepReady = true
}

export function isPrepReady() { return prepReady }

export function disposeBlockAudio() {
  for (const url of wavCache.values()) { try { URL.revokeObjectURL(url) } catch (_) {} }
  wavCache.clear()
}

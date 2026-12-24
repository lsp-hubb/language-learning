// 手机端查词：有道不给 CORS 头，H5 直连会被 WebView 拦截，
// 故由 APK 的 NativeBridge.fetchYoudao() 用 OkHttp 代发请求并回传 HTML/JSON；
// 解析与原型词候选复用 server/ 的纯函数，保证与桌面端口径一致。
// 桌面预览页（/mobile-preview，无 Bridge）走同源 /api/lookup 与 /api/suggest。
import { parseYoudaoResult } from '@server/youdaoParser.js'
import { buildPrototypeCandidates } from '@server/wordPrototypes.js'
import { normalizeLookupText, isLongQuery, lookupErrorMessage } from '@shared/wordQuery.js'

export { normalizeLookupText, isLongQuery, lookupErrorMessage }

const RESULT_URL = (word) => `https://dict.youdao.com/result?word=${encodeURIComponent(word)}&lang=en`
const SUGGEST_URL = (q) => `https://dict.youdao.com/suggest?num=5&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(q)}`

const cache = new Map()
const inflight = new Map()
const CACHE_MAX = 200
let seq = 0
const pending = new Map()

// APK Bridge 回传入口：window.__youdaoCb(callbackId, payload)
if (typeof window !== 'undefined') {
  window.__youdaoCb = (callbackId, payload) => {
    const entry = pending.get(String(callbackId))
    if (!entry) return
    pending.delete(String(callbackId))
    clearTimeout(entry.timer)
    let data = payload
    if (typeof payload === 'string') {
      try { data = JSON.parse(payload) } catch (_) { /* 非 JSON 回传，原样交给调用方 */ }
    }
    if (data && data.ok) entry.resolve(data.body || '')
    else entry.reject(new Error(data?.error || `词典服务返回 ${data?.status || ''}`))
  }
}

function hasBridge() {
  return typeof window !== 'undefined' && !!window.NativeBridge?.fetchYoudao
}

function youdaoFetch(url, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const callbackId = String(++seq)
    const timer = setTimeout(() => {
      pending.delete(callbackId)
      reject(new Error('查询超时，请稍后重试'))
    }, timeoutMs)
    pending.set(callbackId, { resolve, reject, timer })
    try {
      window.NativeBridge.fetchYoudao(url, callbackId)
    } catch (err) {
      pending.delete(callbackId)
      clearTimeout(timer)
      reject(err)
    }
  })
}

function hasRealDef(result) {
  return !!(result && !result.error &&
    ((result.definitions?.length ?? 0) > 0 || !!result.translation))
}

// 单词查词（含内存缓存 / 请求去重），只解析 HTML，不附原型词。
async function lookupOne(word) {
  const cached = cache.get(word)
  if (cached) return cached
  let p = inflight.get(word)
  if (!p) {
    p = youdaoFetch(RESULT_URL(word)).then(parseYoudaoResult)
    inflight.set(word, p)
    p.finally(() => inflight.delete(word))
  }
  try {
    const result = await p
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value)
    if (hasRealDef(result)) cache.set(word, result)
    return result
  } catch (err) {
    return { error: lookupErrorMessage(err) }
  }
}

async function lookupPrototypes(word) {
  const candidates = buildPrototypeCandidates(word, 10)
  if (!candidates.length) return []
  const results = await Promise.all(candidates.map((c) => lookupOne(c).catch(() => ({}))))
  const seen = new Set([word])
  const out = []
  for (let i = 0; i < candidates.length; i++) {
    const r = results[i]
    if (!hasRealDef(r)) continue
    const c = candidates[i]
    if (seen.has(c)) continue
    seen.add(c)
    out.push({
      word: c,
      phonetic_uk: r.phonetic_uk || '',
      phonetic_us: r.phonetic_us || '',
      definitions: r.definitions || [],
      translation: r.translation || '',
    })
    if (out.length >= 4) break
  }
  return out
}

// 统一查词入口：返回 { word, ...result, prototypes }
export async function lookupWord(raw) {
  const word = normalizeLookupText(raw)
  if (!word) return { error: '查询内容无效' }
  if (!hasBridge()) {
    // 桌面预览页：走同源后端（含原型词与联想词）
    const res = await fetch(`/api/lookup?word=${encodeURIComponent(word)}`)
    const data = await res.json()
    if (!res.ok) throw new Error(data.message || '查询失败')
    return data
  }
  const [result, prototypes] = await Promise.all([
    lookupOne(word),
    isLongQuery(word) ? Promise.resolve([]) : lookupPrototypes(word),
  ])
  if (result.error) return result
  return { word, ...result, prototypes }
}

// 联想词：返回 [{ entry, explain }]
export async function fetchSuggestions(raw) {
  const q = normalizeLookupText(raw)
  if (!q || !/[a-zA-Z]/.test(q)) return []
  if (!hasBridge()) {
    const res = await fetch(`/api/suggest?q=${encodeURIComponent(q)}`)
    const data = await res.json()
    return data.data || []
  }
  try {
    const json = JSON.parse(await youdaoFetch(SUGGEST_URL(q), 6000))
    if (json?.result?.code !== 200) return []
    return (json?.data?.entries || []).map((e) => ({ entry: e.entry, explain: e.explain }))
  } catch (_) {
    return []
  }
}

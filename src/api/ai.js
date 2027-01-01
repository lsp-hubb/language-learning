// 本地 AI（Ollama）接口封装：
// - fetchAiStatus：状态探测（可复用 request，10 秒超时足够）
// - chatStream：SSE 流式对话（必须绕开 request 的默认 10 秒超时，直接 fetch + ReadableStream）
import { request, BASE_URL } from './index'

export function fetchAiStatus() {
  return request('/ai/status')
}

/**
 * 发起流式聊天请求，按 SSE 事件回调。
 * @param {{ mode?: string, text?: string, instruction?: string, context?: { paragraphText?: string, paragraphIndex?: number }, messages?: Array<{role:string,content:string}>, think?: boolean, numCtx?: number }} payload
 * @param {{ signal?: AbortSignal, onThinking?: (text: string) => void, onDelta?: (text: string) => void, onDone?: (info: object) => void }} handlers
 */
export async function chatStream(payload, { signal, onThinking, onDelta, onDone } = {}) {
  const res = await fetch(`${BASE_URL}/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  if (!res.ok) {
    let message = `请求失败（HTTP ${res.status}）`
    try {
      const data = await res.json()
      if (data?.message) message = data.message
    } catch {
      /* 非 JSON 错误体，保留默认提示 */
    }
    throw new Error(message)
  }
  if (!res.body) throw new Error('当前浏览器不支持流式响应')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finished = false

  while (!finished) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let sep
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, sep)
      buffer = buffer.slice(sep + 2)
      for (const line of frame.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const raw = trimmed.slice(5).trim()
        if (!raw) continue
        let evt
        try {
          evt = JSON.parse(raw)
        } catch {
          continue
        }
        if (evt.type === 'thinking') {
          if (evt.text) onThinking?.(evt.text)
        } else if (evt.type === 'delta') {
          if (evt.text) onDelta?.(evt.text)
        } else if (evt.type === 'done') {
          finished = true
          onDone?.(evt)
        } else if (evt.type === 'error') {
          throw new Error(evt.message || '本地模型返回错误')
        }
      }
      if (finished) break
    }
  }
}

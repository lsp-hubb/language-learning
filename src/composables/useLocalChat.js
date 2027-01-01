// 本地模型多轮聊天状态（右侧 AI 面板「本地」站点使用）
// 全局一份会话列表，持久化到 localStorage['localChatConversations']：
// { activeId, conversations: [{ id, title, messages, createdAt, updatedAt }] }
// 刷新 / 重启浏览器后仍保留历史对话；旧数据自动清洗，超配额时丢弃最旧会话。
import { ref, computed } from 'vue'
import { fetchAiStatus, chatStream } from '@/api/ai'

const STORAGE_KEY = 'localChatConversations'
const MAX_CONVERSATIONS = 30
const MAX_MESSAGES_PER_CONV = 200
const DEFAULT_TITLE = '新对话'

function makeId() {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

function newConversationObj() {
  const now = Date.now()
  return { id: makeId(), title: DEFAULT_TITLE, messages: [], createdAt: now, updatedAt: now }
}

function sanitizeMessages(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-MAX_MESSAGES_PER_CONV)
    .map((m, i) => {
      const out = {
        id: typeof m.id === 'number' ? m.id : i + 1,
        role: m.role,
        content: m.content,
      }
      if (m.elapsedMs != null) out.elapsedMs = m.elapsedMs
      return out
    })
}

function sortByUpdatedDesc(list) {
  return [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

function loadState() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    if (raw) {
      const parsed = JSON.parse(raw)
      const list = Array.isArray(parsed?.conversations) ? parsed.conversations : []
      const conversations = list
        .filter((c) => c && typeof c === 'object')
        .map((c) => {
          const base = newConversationObj()
          return {
            id: typeof c.id === 'string' && c.id ? c.id : base.id,
            title:
              typeof c.title === 'string' && c.title.trim()
                ? c.title.trim().slice(0, 60)
                : DEFAULT_TITLE,
            messages: sanitizeMessages(c.messages),
            createdAt: Number(c.createdAt) || base.createdAt,
            updatedAt: Number(c.updatedAt) || base.updatedAt,
          }
        })
        .slice(0, MAX_CONVERSATIONS)
      if (conversations.length) {
        const activeId = conversations.some((c) => c.id === parsed.activeId)
          ? parsed.activeId
          : sortByUpdatedDesc(conversations)[0].id
        return { conversations, activeId }
      }
    }
  } catch {
    /* 损坏或不可用：回退到全新会话 */
  }
  const first = newConversationObj()
  return { conversations: [first], activeId: first.id }
}

function makeTitle(text) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  if (!flat) return DEFAULT_TITLE
  return flat.length > 20 ? `${flat.slice(0, 20)}…` : flat
}

export function useLocalChat() {
  const initial = loadState()
  const conversations = ref(initial.conversations)
  const activeId = ref(initial.activeId)
  const streaming = ref(false)
  const status = ref('idle') // idle | checking | available | unavailable
  const model = ref('')
  // 输出档位（num_ctx 8192 / 16384，对应输出上限 2048/4096 与 4096/8192）：默认取后端 .env 的 OLLAMA_NUM_CTX，界面切换后本轮会话以所选为准
  const numCtx = ref(8192)
  let numCtxTouched = false

  let controller = null
  let saveTimer = null
  let seq = 0
  for (const c of conversations.value) {
    for (const m of c.messages) seq = Math.max(seq, Number(m.id) || 0)
  }

  const activeConv = computed(
    () => conversations.value.find((c) => c.id === activeId.value) || conversations.value[0] || null,
  )
  const messages = computed(() => (activeConv.value ? activeConv.value.messages : []))

  // ===== 持久化 =====
  function cleanForSave() {
    const list = conversations.value
      .filter((c) => c.messages.length > 0 || c.id === activeId.value)
      .map((c) => ({
        id: c.id,
        title: c.title,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        messages: c.messages.slice(-MAX_MESSAGES_PER_CONV).map((m) => {
          const out = { id: m.id, role: m.role, content: m.content }
          if (m.elapsedMs != null) out.elapsedMs = m.elapsedMs
          return out
        }),
      }))
    if (list.length > MAX_CONVERSATIONS) {
      const sorted = sortByUpdatedDesc(list)
      const kept = sorted.slice(0, MAX_CONVERSATIONS)
      if (!kept.some((c) => c.id === activeId.value)) {
        const active = list.find((c) => c.id === activeId.value)
        if (active) kept.push(active)
      }
      return kept
    }
    return list
  }

  function saveNow() {
    clearTimeout(saveTimer)
    saveTimer = null
    if (typeof localStorage === 'undefined') return
    let payload = { activeId: activeId.value, conversations: cleanForSave() }
    // localStorage 配额不足时，逐步丢弃最旧的非当前会话后重试
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
        return
      } catch {
        const keep = payload.conversations
        if (keep.length <= 1) return
        const active = keep.find((c) => c.id === payload.activeId)
        const others = sortByUpdatedDesc(keep.filter((c) => c.id !== payload.activeId))
        payload = {
          activeId: payload.activeId,
          conversations: [...(active ? [active] : []), ...others.slice(0, others.length - 1)],
        }
      }
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveNow, 400)
  }

  // ===== 状态检测 =====
  async function checkStatus() {
    status.value = 'checking'
    try {
      const res = await fetchAiStatus()
      const d = res.data || {}
      model.value = d.model || ''
      if (!numCtxTouched && (d.numCtx === 8192 || d.numCtx === 16384)) numCtx.value = d.numCtx
      status.value = d.available && d.modelExists ? 'available' : 'unavailable'
    } catch {
      status.value = 'unavailable'
    }
  }

  // ===== 生成控制 =====
  function setNumCtx(v) {
    if (v !== 8192 && v !== 16384) return
    numCtx.value = v
    numCtxTouched = true
  }

  function stop() {
    if (controller) {
      controller.abort()
      controller = null
    }
    streaming.value = false
    const conv = activeConv.value
    const last = conv?.messages[conv.messages.length - 1]
    if (last && last.role === 'assistant' && last.streaming) {
      last.streaming = false
      last.stopped = true
    }
    saveNow()
  }

  function clear() {
    if (controller) {
      controller.abort()
      controller = null
    }
    streaming.value = false
    const conv = activeConv.value
    if (conv) {
      conv.messages = []
      conv.title = DEFAULT_TITLE
      conv.updatedAt = Date.now()
    }
    saveNow()
  }

  // 新建对话：当前对话本来就为空时不重复创建
  function newConversation() {
    stop()
    const cur = activeConv.value
    if (cur && cur.messages.length === 0) {
      cur.title = DEFAULT_TITLE
      saveNow()
      return
    }
    const c = newConversationObj()
    conversations.value.unshift(c)
    // 收敛会话数量上限（永远保留新建的当前会话）
    if (conversations.value.length > MAX_CONVERSATIONS) {
      const others = sortByUpdatedDesc(
        conversations.value.filter((x) => x.id !== c.id),
      ).slice(0, MAX_CONVERSATIONS - 1)
      conversations.value = [c, ...others]
    }
    activeId.value = c.id
    saveNow()
  }

  function switchConversation(id) {
    if (id === activeId.value) return
    const target = conversations.value.find((c) => c.id === id)
    if (!target) return
    stop()
    activeId.value = id
    saveNow()
  }

  function deleteConversation(id) {
    const idx = conversations.value.findIndex((c) => c.id === id)
    if (idx < 0) return
    const wasActive = id === activeId.value
    if (wasActive) {
      if (controller) {
        controller.abort()
        controller = null
      }
      streaming.value = false
    }
    conversations.value.splice(idx, 1)
    if (!conversations.value.length) {
      const c = newConversationObj()
      conversations.value.unshift(c)
      activeId.value = c.id
    } else if (wasActive) {
      activeId.value = sortByUpdatedDesc(conversations.value)[0].id
    }
    saveNow()
  }

  async function send(rawText, opts = {}) {
    const content = String(rawText ?? '').trim()
    if (!content || streaming.value) return false
    const useThink = opts.think === true
    const reuseUser = opts.reuseUser === true
    const thinkStartedAt = Date.now()
    let firstContentAt = 0
    let conv = activeConv.value
    if (!conv) {
      const c = newConversationObj()
      conversations.value.unshift(c)
      activeId.value = c.id
      conv = conversations.value[0]
    }
    if (controller) controller.abort()
    controller = new AbortController()
    const signal = controller.signal

    // reuseUser（重新生成）：沿用已存在的最后一条用户消息，不重复追加
    if (!reuseUser) {
      conv.messages.push({ id: ++seq, role: 'user', content })
      if (conv.title === DEFAULT_TITLE) conv.title = makeTitle(content)
      // 会话过长时裁掉最早消息（保留最近 MAX_MESSAGES_PER_CONV 条）
      if (conv.messages.length > MAX_MESSAGES_PER_CONV) {
        conv.messages.splice(0, conv.messages.length - MAX_MESSAGES_PER_CONV)
      }
    }
    conv.updatedAt = Date.now()
    conv.messages.push({
      id: ++seq,
      role: 'assistant',
      content: '',
      streaming: true,
      think: useThink,
      thinking: '',
    })
    // 取数组内响应式代理对象，后续增量修改才能触发视图更新
    const assistantMsg = conv.messages[conv.messages.length - 1]
    // 历史消息：仅纳入有内容的 user / 正常完成的 assistant（失败、已停止、空内容不进入上下文；思考过程不进入历史）
    const history = conv.messages
      .filter(
        (m) =>
          m.role === 'user' ||
          (m.role === 'assistant' && m.content && !m.error && !m.stopped && !m.streaming),
      )
      .map((m) => ({ role: m.role, content: m.content }))

    streaming.value = true
    scheduleSave()
    try {
      await chatStream(
        { mode: 'chat', messages: history, think: useThink, numCtx: numCtx.value },
        {
          signal,
          onThinking: (t) => {
            if (!assistantMsg.streaming) return
            assistantMsg.thinking = (assistantMsg.thinking || '') + t
            conv.updatedAt = Date.now()
          },
          onDelta: (t) => {
            if (!assistantMsg.streaming) return
            if (!firstContentAt) {
              firstContentAt = Date.now()
              assistantMsg.thinkingMs = firstContentAt - thinkStartedAt
            }
            assistantMsg.content += t
            conv.updatedAt = Date.now()
            scheduleSave()
          },
          onDone: (info) => {
            assistantMsg.elapsedMs = info?.elapsedMs ?? null
          },
        },
      )
      assistantMsg.streaming = false
      if (useThink && assistantMsg.thinkingMs == null && assistantMsg.thinking) {
        assistantMsg.thinkingMs = (firstContentAt || Date.now()) - thinkStartedAt
      }
      if (!assistantMsg.content) assistantMsg.error = '模型未返回内容'
    } catch (err) {
      if (err?.name === 'AbortError') {
        assistantMsg.streaming = false
        assistantMsg.stopped = true
      } else {
        assistantMsg.streaming = false
        assistantMsg.error = err?.message || '请求失败'
        checkStatus()
      }
    } finally {
      if (useThink && assistantMsg.thinkingMs == null && assistantMsg.thinking) {
        assistantMsg.thinkingMs = Math.max(0, (firstContentAt || Date.now()) - thinkStartedAt)
      }
      if (controller && controller.signal === signal) {
        controller = null
        streaming.value = false
      }
      saveNow()
    }
    return true
  }

  // 重试最后一个失败的助手回答（复用上一条用户消息，并沿用该次提问的思考开关）
  function retry() {
    if (streaming.value) return
    const conv = activeConv.value
    if (!conv) return
    const list = conv.messages
    const last = list[list.length - 1]
    if (!last || last.role !== 'assistant' || !last.error) return
    let userIdx = -1
    for (let i = list.length - 2; i >= 0; i--) {
      if (list[i].role === 'user') {
        userIdx = i
        break
      }
    }
    if (userIdx < 0) return
    const text = list[userIdx].content
    const useThink = last.think === true
    conv.messages.splice(userIdx) // 移除该 user 及其后的失败 assistant
    send(text, { think: useThink })
  }

  // 重新生成最后一个回答：保留上一条用户提问，移除其后的助手回答后按当前思考开关重新请求
  function regenerate(opts = {}) {
    if (streaming.value) return
    const conv = activeConv.value
    if (!conv) return
    const list = conv.messages
    let userIdx = -1
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === 'user') {
        userIdx = i
        break
      }
    }
    if (userIdx < 0) return
    const text = list[userIdx].content
    list.splice(userIdx + 1) // 移除该提问之后已有的助手回答
    send(text, { think: opts.think === true, reuseUser: true })
  }

  return {
    conversations,
    activeId,
    messages,
    streaming,
    status,
    model,
    numCtx,
    setNumCtx,
    checkStatus,
    send,
    stop,
    clear,
    retry,
    regenerate,
    newConversation,
    switchConversation,
    deleteConversation,
  }
}

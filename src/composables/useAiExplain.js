// AI 释义（选中文本解释 / 整段总结 / 悬停句解释）统一状态：
// 每条释义记录 + 其追问构成一次对话（新的解释 = 新的对话），显示在右侧 AI 面板独立站点「AI 释义」的
// 侧边栏会话列表中（沿用本地聊天的会话栏交互）；会话持久化到 localStorage['aiExplainConversations']，
// 刷新 / 切换文章仍保留；最多保留 30 条，超配额时丢弃最旧会话。
import { ref } from 'vue'
import { chatStream } from '@/api/ai'

const STORAGE_KEY = 'aiExplainConversations'
const MAX_RECORDS = 30
const MAX_FOLLOWUPS = 50

// records 最新创建的在前（侧边栏按 updatedAt 倒序显示）
const records = ref([])
// 当前选中的释义会话 id（侧边栏高亮 + 主区显示）
const activeId = ref('')
// 每次新建记录自增：App 监听后自动切到右侧「AI 释义」站点，面板监听后选中新会话
const activeNonce = ref(0)
// 运行中的请求（AbortController），key = record.id 或 `${record.id}::${followup.id}`
const controllers = new Map()
let saveTimer = null

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function makeRecord({ mode = 'explain', text, paragraphText = '', articleId = '', articleTitle = '', redlineTexts = [] } = {}) {
  const now = Date.now()
  return {
    id: makeId('exp'),
    mode,
    text: String(text || '').trim(),
    paragraphText: String(paragraphText || ''),
    // 所属文章（会话栏按文章分组：一级文章、二级对话）
    articleId: String(articleId || ''),
    articleTitle: String(articleTitle || ''),
    // 「解释本句」时本句中被红线标记的内容（随记录持久化，重试时一并重发）
    redlineTexts: sanitizeRedlineTexts(redlineTexts),
    answer: '',
    error: '',
    stopped: false,
    streaming: false,
    elapsedMs: null,
    token: 0,
    createdAt: now,
    updatedAt: now,
    followups: [],
  }
}

function requestPayload(rec) {
  const payload = {
    mode: rec.mode === 'summarize' ? 'summarize' : rec.mode === 'sentence' ? 'sentence' : 'explain',
    text: rec.text,
    context: { paragraphText: rec.paragraphText || '' },
  }
  if (rec.mode === 'sentence' && Array.isArray(rec.redlineTexts) && rec.redlineTexts.length) {
    payload.redlineTexts = rec.redlineTexts
  }
  return payload
}

// 红线标记文本列表：仅保留非空字符串，最多 20 条、每条 1000 字（与后端上限一致）
function sanitizeRedlineTexts(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    const s = String(item ?? '').trim().slice(0, 1000)
    if (!s || out.includes(s)) continue
    out.push(s)
    if (out.length >= 20) break
  }
  return out
}

// 仅把已正常完成的追问轮次带入上下文（失败、停止、生成中的不参与）
function buildFollowupHistory(followups, nextQuestion) {
  const history = []
  for (const it of followups || []) {
    if (it.question && it.answer && !it.error && !it.stopped && !it.streaming) {
      history.push({ role: 'user', content: it.question }, { role: 'assistant', content: it.answer })
    }
  }
  history.push({ role: 'user', content: nextQuestion })
  return history
}

// ===== 持久化 =====
function sanitizeFollowups(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((f) => f && typeof f === 'object' && typeof f.question === 'string')
    .slice(-MAX_FOLLOWUPS)
    .map((f) => ({
      id: typeof f.id === 'string' && f.id ? f.id : makeId('fu'),
      question: f.question,
      answer: typeof f.answer === 'string' ? f.answer : '',
      error: typeof f.error === 'string' ? f.error : '',
      stopped: !!f.stopped,
      streaming: false,
      elapsedMs: Number.isFinite(f.elapsedMs) ? f.elapsedMs : null,
      collapsed: !!f.collapsed,
    }))
}

function sanitizeRecord(raw) {
  const base = makeRecord({
    mode: raw.mode,
    text: raw.text,
    paragraphText: raw.paragraphText,
    articleId: raw.articleId,
    articleTitle: raw.articleTitle,
  })
  return {
    ...base,
    id: typeof raw.id === 'string' && raw.id ? raw.id : base.id,
    mode: raw.mode === 'summarize' ? 'summarize' : raw.mode === 'sentence' ? 'sentence' : 'explain',
    articleId: typeof raw.articleId === 'string' ? raw.articleId : '',
    articleTitle: typeof raw.articleTitle === 'string' ? raw.articleTitle : '',
    redlineTexts: sanitizeRedlineTexts(raw.redlineTexts),
    answer: typeof raw.answer === 'string' ? raw.answer : '',
    error: typeof raw.error === 'string' ? raw.error : '',
    stopped: !!raw.stopped,
    elapsedMs: Number.isFinite(raw.elapsedMs) ? raw.elapsedMs : null,
    createdAt: Number(raw.createdAt) || base.createdAt,
    updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || base.updatedAt,
    followups: sanitizeFollowups(raw.followups),
  }
}

function sortByUpdatedDesc(list) {
  return [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

function loadState() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    if (raw) {
      const parsed = JSON.parse(raw)
      const list = Array.isArray(parsed?.records) ? parsed.records : []
      const recs = sortByUpdatedDesc(
        list.filter((r) => r && typeof r === 'object' && typeof r.text === 'string' && r.text.trim()),
      )
        .slice(0, MAX_RECORDS)
        .map(sanitizeRecord)
      if (recs.length) {
        const aid = recs.some((r) => r.id === parsed.activeId) ? parsed.activeId : recs[0].id
        return { records: recs, activeId: aid }
      }
    }
  } catch {
    /* 损坏或不可用：从空列表开始 */
  }
  return { records: [], activeId: '' }
}

const initial = loadState()
records.value = initial.records
activeId.value = initial.activeId

function cleanForSave() {
  return sortByUpdatedDesc(
    records.value.slice(0, MAX_RECORDS).map((r) => ({
      id: r.id,
      mode: r.mode,
      text: r.text,
      paragraphText: r.paragraphText || '',
      articleId: r.articleId || '',
      articleTitle: r.articleTitle || '',
      redlineTexts: sanitizeRedlineTexts(r.redlineTexts),
      answer: r.answer || '',
      error: r.error || '',
      stopped: !!r.stopped,
      elapsedMs: Number.isFinite(r.elapsedMs) ? r.elapsedMs : null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt || r.createdAt,
      followups: (r.followups || []).slice(-MAX_FOLLOWUPS).map((f) => ({
        id: f.id,
        question: f.question,
        answer: f.answer || '',
        error: f.error || '',
        stopped: !!f.stopped,
        elapsedMs: Number.isFinite(f.elapsedMs) ? f.elapsedMs : null,
        collapsed: !!f.collapsed,
      })),
    })),
  ).slice(0, MAX_RECORDS)
}

function saveNow() {
  clearTimeout(saveTimer)
  saveTimer = null
  if (typeof localStorage === 'undefined') return
  let payload = { activeId: activeId.value, records: cleanForSave() }
  // localStorage 配额不足时，逐步丢弃最旧的非当前会话后重试
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
      return
    } catch {
      const keep = payload.records
      if (keep.length <= 1) return
      const active = keep.find((r) => r.id === payload.activeId)
      const others = keep.filter((r) => r.id !== payload.activeId)
      payload = {
        activeId: payload.activeId,
        records: [...(active ? [active] : []), ...others.slice(0, others.length - 1)],
      }
    }
  }
}

function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 400)
}

// ===== 主回答请求 =====
async function run(rec) {
  const key = rec.id
  const prev = controllers.get(key)
  if (prev) prev.abort()
  const controller = new AbortController()
  controllers.set(key, controller)
  const token = ++rec.token
  rec.answer = ''
  rec.error = ''
  rec.stopped = false
  rec.elapsedMs = null
  rec.streaming = true
  rec.updatedAt = Date.now()
  scheduleSave()
  try {
    await chatStream(requestPayload(rec), {
      signal: controller.signal,
      onDelta: (t) => {
        if (token !== rec.token) return
        rec.answer += t
        scheduleSave()
      },
      onDone: (info) => {
        if (token !== rec.token) return
        rec.elapsedMs = info?.elapsedMs ?? null
      },
    })
    if (token === rec.token) rec.streaming = false
  } catch (err) {
    if (err?.name === 'AbortError' || token !== rec.token) return
    rec.error = err?.message || '请求失败'
    rec.streaming = false
  } finally {
    if (controllers.get(key) === controller) controllers.delete(key)
    if (token === rec.token) rec.updatedAt = Date.now()
    scheduleSave()
  }
}

// 新建一条释义会话并立即请求；返回该记录的响应式代理
function explain({ mode = 'explain', text, paragraphText = '', articleId = '', articleTitle = '', redlineTexts = [] } = {}) {
  const clean = String(text || '').trim()
  if (!clean) return null
  records.value.unshift(makeRecord({ mode, text: clean, paragraphText, articleId, articleTitle, redlineTexts }))
  activeNonce.value++
  // 取数组内响应式代理对象，后续增量修改才能触发视图更新
  const live = records.value[0]
  activeId.value = live.id
  scheduleSave()
  run(live)
  return live
}

function stopRecord(id) {
  const rec = records.value.find((r) => r.id === id)
  if (!rec) return
  const key = rec.id
  const ctrl = controllers.get(key)
  if (ctrl) {
    rec.token++
    ctrl.abort()
    controllers.delete(key)
  }
  if (rec.streaming) {
    rec.streaming = false
    rec.stopped = true
  }
  rec.updatedAt = Date.now()
  scheduleSave()
}

function retryRecord(id) {
  const rec = records.value.find((r) => r.id === id)
  if (!rec || rec.streaming) return
  run(rec)
}

// ===== 追问（属于当前释义会话）=====
async function runFollowup(rec, item, history) {
  const key = `${rec.id}::${item.id}`
  const controller = new AbortController()
  controllers.set(key, controller)
  item.answer = ''
  item.error = ''
  item.stopped = false
  item.elapsedMs = null
  item.streaming = true
  scheduleSave()
  try {
    await chatStream(
      {
        mode: 'followup',
        text: rec.text,
        context: { paragraphText: rec.paragraphText || '' },
        answer: rec.answer,
        messages: history,
      },
      {
        signal: controller.signal,
        onDelta: (t) => {
          if (controllers.get(key) !== controller) return
          item.answer += t
          scheduleSave()
        },
        onDone: (info) => {
          if (controllers.get(key) !== controller) return
          item.elapsedMs = info?.elapsedMs ?? null
        },
      },
    )
    if (controllers.get(key) === controller) {
      item.streaming = false
      if (!item.answer) item.error = '模型未返回内容'
    }
  } catch (err) {
    if (controllers.get(key) !== controller) return
    item.streaming = false
    if (err?.name === 'AbortError') item.stopped = true
    else item.error = err?.message || '请求失败'
  } finally {
    if (controllers.get(key) === controller) controllers.delete(key)
    rec.updatedAt = Date.now()
    scheduleSave()
  }
}

function askFollowup(recordId, question) {
  const rec = records.value.find((r) => r.id === recordId)
  const q = String(question || '').trim()
  if (!rec || !q || rec.streaming) return
  if (!Array.isArray(rec.followups)) rec.followups = []
  if (rec.followups.some((f) => f.streaming)) return
  const history = buildFollowupHistory(rec.followups, q)
  const now = Date.now()
  rec.followups.push({
    id: makeId('fu'),
    question: q,
    answer: '',
    error: '',
    stopped: false,
    streaming: true,
    elapsedMs: null,
    collapsed: false,
    createdAt: now,
  })
  const item = rec.followups[rec.followups.length - 1]
  rec.updatedAt = now
  scheduleSave()
  runFollowup(rec, item, history)
}

function stopFollowup(recordId, followupId) {
  const rec = records.value.find((r) => r.id === recordId)
  const item = rec?.followups?.find((f) => f.id === followupId)
  if (!rec || !item) return
  const key = `${rec.id}::${item.id}`
  const ctrl = controllers.get(key)
  if (ctrl) {
    ctrl.abort()
    controllers.delete(key)
  }
  if (item.streaming) {
    item.streaming = false
    item.stopped = true
  }
  rec.updatedAt = Date.now()
  scheduleSave()
}

// 中止某条会话的主回答与其全部追问（删除 / 分组删除共用）
function abortRecord(rec) {
  for (const f of rec.followups || []) {
    const key = `${rec.id}::${f.id}`
    const ctrl = controllers.get(key)
    if (ctrl) {
      ctrl.abort()
      controllers.delete(key)
    }
    if (f.streaming) {
      f.streaming = false
      f.stopped = true
    }
  }
  const ctrl = controllers.get(rec.id)
  if (ctrl) {
    rec.token++
    ctrl.abort()
    controllers.delete(rec.id)
  }
  if (rec.streaming) {
    rec.streaming = false
    rec.stopped = true
  }
}

function removeRecord(id) {
  const idx = records.value.findIndex((r) => r.id === id)
  if (idx < 0) return
  const rec = records.value[idx]
  abortRecord(rec)
  records.value.splice(idx, 1)
  if (activeId.value === id) {
    activeId.value = sortByUpdatedDesc(records.value)[0]?.id || ''
  }
  scheduleSave()
}

// 按文章整组删除（会话栏一级文章行上的删除）：articleId 传空串表示「未关联文章」组
function removeByArticle(articleId) {
  const key = String(articleId || '')
  const targets = records.value.filter((r) => (r.articleId || '') === key)
  if (!targets.length) return 0
  for (const rec of targets) abortRecord(rec)
  records.value = records.value.filter((r) => (r.articleId || '') !== key)
  if (!records.value.some((r) => r.id === activeId.value)) {
    activeId.value = sortByUpdatedDesc(records.value)[0]?.id || ''
  }
  scheduleSave()
  return targets.length
}

function clearRecords() {
  for (const ctrl of controllers.values()) ctrl.abort()
  controllers.clear()
  for (const rec of records.value) {
    for (const f of rec.followups || []) {
      if (f.streaming) {
        f.streaming = false
        f.stopped = true
      }
    }
    if (rec.streaming) {
      rec.streaming = false
      rec.stopped = true
    }
  }
  records.value = []
  activeId.value = ''
  scheduleSave()
}

function setActive(id) {
  const next = records.value.some((r) => r.id === id) ? id : ''
  if (activeId.value === next) return
  activeId.value = next
  scheduleSave()
}

export function useAiExplain() {
  return {
    records,
    activeId,
    activeNonce,
    explain,
    stopRecord,
    retryRecord,
    removeRecord,
    removeByArticle,
    clearRecords,
    askFollowup,
    stopFollowup,
    setActive,
  }
}

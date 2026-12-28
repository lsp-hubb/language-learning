import { ref, watch } from 'vue'
import { lookupWord } from '@/api'
import { normalizeLookupText, lookupErrorMessage } from '@/utils/wordQuery'

// 查词开关持久化：记住退出前的状态，下次进入文章页恢复（不再固定为默认）。
// 单个 key 存三个独立开关；读取失败回退默认（自动查词关 / 手动查词开 / 悬停查词关）。
const LOOKUP_SETTINGS_KEY = 'wordLookupSettings'
function loadLookupSettings() {
  try {
    const raw = localStorage.getItem(LOOKUP_SETTINGS_KEY)
    if (!raw) return { auto: false, manual: true, hover: false }
    const o = JSON.parse(raw)
    return {
      auto: typeof o.auto === 'boolean' ? o.auto : false,
      manual: typeof o.manual === 'boolean' ? o.manual : true,
      hover: typeof o.hover === 'boolean' ? o.hover : false,
    }
  } catch {
    return { auto: false, manual: true, hover: false }
  }
}

// 悬停查词：停留阈值与移开卡片宽限期（宽限用于让鼠标从单词移到词卡上）
const HOVER_DELAY_MS = 350
const HOVER_LEAVE_MS = 250

export function useWordLookup() {
  const saved = loadLookupSettings()
  const wordLookupEnabled = ref(saved.auto)
  const selectedWord = ref('')
  const wordResult = ref({})
  const wordCardPos = ref({ x: 0, y: 0 })
  const showManualCard = ref(saved.manual)
  const showWordCard = ref(false)
  // 悬停查词独立开关与独立卡片状态，不覆盖划词查词卡片
  const hoverLookupEnabled = ref(saved.hover)
  const hoverWord = ref('')
  const hoverResult = ref({})
  const hoverCardPos = ref({ x: 0, y: 0 })
  const showHoverCard = ref(false)
  // 任一开关变化即写入 localStorage（覆盖工具栏 / T 键 / Ctrl+Shift+Z / 面板关闭等所有入口）
  watch([wordLookupEnabled, showManualCard, hoverLookupEnabled], ([auto, manual, hover]) => {
    try {
      localStorage.setItem(LOOKUP_SETTINGS_KEY, JSON.stringify({ auto, manual, hover }))
    } catch {}
  })
  let lookupTimer = null
  let lookupAbortController = null
  let lookupToken = 0
  let lastLookupWord = ''
  let hoverTimer = null
  let hoverLeaveTimer = null
  let hoverAbortController = null
  let hoverToken = 0
  const hoverCache = new Map()

  function onTextSelection(mouseX, mouseY) {
    if (!wordLookupEnabled.value) return
    const selection = window.getSelection()
    const text = normalizeLookupText(selection?.toString())
    if (!text) return

    const word = text
    if (word === selectedWord.value) return

    selectedWord.value = word
    lastLookupWord = word
    wordCardPos.value = { x: mouseX ?? 0, y: (mouseY ?? 0) + 8 }

    clearTimeout(lookupTimer)
    wordResult.value = {}
    lookupTimer = setTimeout(() => runLookup(word), 0)
  }

  async function runLookup(word) {
    if (lookupAbortController) lookupAbortController.abort()
    lookupAbortController = new AbortController()
    const token = ++lookupToken
    showWordCard.value = true
    try {
      const res = await lookupWord(word, lookupAbortController.signal)
      if (token !== lookupToken) return
      wordResult.value = res
    } catch (err) {
      if (err.name === 'AbortError' || token !== lookupToken) return
      // 失败写入 error，让 WordCard 显示错误态而非永久 loading
      wordResult.value = { error: lookupErrorMessage(err) }
    }
  }

  // 划词卡片错误态的「重试」入口
  function retryLookup() {
    if (lastLookupWord) runLookup(lastLookupWord)
  }

  function closeWordCard() {
    showWordCard.value = false
    selectedWord.value = ''
    wordResult.value = {}
    clearTimeout(lookupTimer)
    if (lookupAbortController && !lookupAbortController.signal.aborted) {
      lookupAbortController.abort()
    }
    lookupAbortController = null
  }

  // ===== 悬停查词（单个英文单词，350ms 停留后查词，不自动发音）=====
  function closeHoverCard() {
    showHoverCard.value = false
    hoverWord.value = ''
    hoverResult.value = {}
    clearTimeout(hoverTimer)
    clearTimeout(hoverLeaveTimer)
    hoverTimer = null
    hoverLeaveTimer = null
    hoverToken++
    if (hoverAbortController && !hoverAbortController.signal.aborted) hoverAbortController.abort()
    hoverAbortController = null
  }

  // 立即取消悬停查词（按下鼠标开始选词 / 滚动 / 关闭开关等）
  function cancelHoverLookup() {
    clearTimeout(hoverTimer)
    clearTimeout(hoverLeaveTimer)
    hoverTimer = null
    hoverLeaveTimer = null
    closeHoverCard()
  }

  // 离开单词或正文：留宽限期，让鼠标能移到词卡上继续查看
  function scheduleHoverClose() {
    clearTimeout(hoverTimer)
    hoverTimer = null
    clearTimeout(hoverLeaveTimer)
    hoverLeaveTimer = setTimeout(() => closeHoverCard(), HOVER_LEAVE_MS)
  }

  function onHoverCardEnter() {
    clearTimeout(hoverLeaveTimer)
    hoverLeaveTimer = null
  }

  function onHoverCardLeave() {
    scheduleHoverClose()
  }

  function scheduleHoverLookup(word, mouseX, mouseY) {
    if (!hoverLookupEnabled.value) return
    const normalized = normalizeLookupText(word)
    // 仅单个英文单词；normalizeLookupText 会去掉首尾标点并要求至少 2 个英文字母
    if (!normalized || /\s/.test(normalized)) return
    clearTimeout(hoverLeaveTimer)
    hoverLeaveTimer = null
    if (hoverWord.value === normalized && showHoverCard.value) {
      clearTimeout(hoverTimer)
      hoverTimer = null
      return
    }
    clearTimeout(hoverTimer)
    // 与划词查词 onTextSelection 同一定位口径：指针坐标 +8，再交给 WordCard 的 computeFloatingPos
    const pos = { x: mouseX ?? 0, y: (mouseY ?? 0) + 8 }
    hoverTimer = setTimeout(() => runHoverLookup(normalized, pos), HOVER_DELAY_MS)
  }

  async function runHoverLookup(word, pos) {
    hoverTimer = null
    hoverWord.value = word
    hoverCardPos.value = pos
    const cached = hoverCache.get(word)
    hoverResult.value = cached || {}
    showHoverCard.value = true
    if (cached) return
    if (hoverAbortController) hoverAbortController.abort()
    hoverAbortController = new AbortController()
    const token = ++hoverToken
    try {
      const res = await lookupWord(word, hoverAbortController.signal)
      if (token !== hoverToken) return
      if (!res?.error) hoverCache.set(word, res)
      hoverResult.value = res
    } catch (err) {
      if (err.name === 'AbortError' || token !== hoverToken) return
      hoverResult.value = { error: lookupErrorMessage(err) }
    }
  }

  function toggleHoverLookup() {
    hoverLookupEnabled.value = !hoverLookupEnabled.value
    if (!hoverLookupEnabled.value) cancelHoverLookup()
  }

  function cleanupLookup() {
    clearTimeout(lookupTimer)
    if (lookupAbortController) {
      lookupAbortController.abort()
      lookupAbortController = null
    }
    cancelHoverLookup()
  }

  return {
    wordLookupEnabled, selectedWord, wordResult, wordCardPos,
    showManualCard, showWordCard,
    onTextSelection, closeWordCard, cleanupLookup, retryLookup,
    hoverLookupEnabled, hoverWord, hoverResult, hoverCardPos, showHoverCard,
    scheduleHoverLookup, scheduleHoverClose, cancelHoverLookup,
    onHoverCardEnter, onHoverCardLeave, toggleHoverLookup, closeHoverCard,
  }
}

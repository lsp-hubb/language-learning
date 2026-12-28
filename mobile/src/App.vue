<script setup>
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import {
  loadBundle, getAudio, getArticleEdits, saveArticleEdits, getAllArticleEdits, applyUploadedEdits,
  collectFolderArticleIds, resetLocalCache, readTtsKey, normalizeTtsText,
  splitParagraphs, indexAnnotations, indexStrokes, segmentParagraph,
  parseNoteCards, findTextInParagraphs, normKey, normalizeQuery, normalizeQuotes, compareArticlesByTitle, collectMarkedPanel,
  segmentEnglishLine, locateTtsWords, searchSnippetParts,
} from './data.js'
import {
  lookupWord, fetchSuggestions, normalizeLookupText, isLongQuery, lookupErrorMessage,
} from './lookup.js'
import { getExpandedSelectionText } from '@shared/selectionText.js'
import { createWordAudio, playWordAudio } from '@shared/wordTts.js'
import { downloadArticleAudio, isArticleAudioReady, getArticleAudioStatus } from './edgeTtsClient.js'
import appIcon from './assets/app-icon.png'

// 与 style.css 中 .note-en .annot-span.red-line 的波形同款（振幅 2 / 波长 12，x=0 下方起笔先向上）
const RED_WAVE_LAYER =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M-12 6 L-11 5.7 L-10 5 L-9 4 L-8 3 L-7 2.3 L-6 2 L-5 2.3 L-4 3 L-3 4 L-2 5 L-1 5.7 L0 6 L1 5.7 L2 5 L3 4 L4 3 L5 2.3 L6 2 L7 2.3 L8 3 L9 4 L10 5 L11 5.7 L12 6 L13 5.7 L14 5 L15 4 L16 3 L17 2.3 L18 2 L19 2.3 L20 3 L21 4 L22 5 L23 5.7 L24 6' fill='none' stroke='%23e06c75' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") left bottom / 12px 8px repeat-x border-box"

const view = ref('home') // 'home' | 'reader'
const bundle = ref(null)
const error = ref('')
const loading = ref(true)

// 浏览状态
const currentFolder = ref('root')
const searchQuery = ref('')
const readerArticle = ref(null)
// 手机本机增量编辑（收藏 / 重点），与同步包基线叠加显示，供后续单篇 / 单文件夹回传电脑
const articleEdits = ref({ favoriteAdd: [], favoriteDel: [], marks: {} })

// 阅读偏好与阅读位置（本机 localStorage，不随同步包走；字号/字体用独立键，不与桌面网页共用）
const LAST_ARTICLE_KEY = 'lastArticleId'
const MOBILE_FONT_SIZE_KEY = 'mobileFontSize'
const MOBILE_FONT_KEY = 'mobileFontFamily'
const readerScrollKey = (id) => `readerScroll:${id}`
// 可选正文字体（对应 style.css 的 .f1~.f8，设置里选择并记忆）
const FONT_OPTIONS = [
  { key: 'f1', label: '系统默认（SF Pro）' },
  { key: 'f2', label: 'Roboto' },
  { key: 'f3', label: 'Literata' },
  { key: 'f4', label: 'New York' },
  { key: 'f5', label: 'Georgia' },
  { key: 'f6', label: 'Bookerly' },
  { key: 'f7', label: 'Verdana' },
  { key: 'f8', label: 'Atkinson Hyperlegible' },
]
const fontSize = ref(Number(localStorage.getItem(MOBILE_FONT_SIZE_KEY)) || 16)
const fontKey = ref(localStorage.getItem(MOBILE_FONT_KEY))
if (!FONT_OPTIONS.some((f) => f.key === fontKey.value)) fontKey.value = 'f5'
const subtitleEnabled = ref(localStorage.getItem('readSubtitleEnabled') === '1')
// 「笔记」模式开关：开启后点正文句子弹出对应笔记卡片；关闭时点句子不弹笔记（查词始终无条件生效）
const NOTE_MODE_KEY = 'mobileNoteMode'
const noteMode = ref(localStorage.getItem(NOTE_MODE_KEY) === '1')
const showSettings = ref(false)
const activeTab = ref('body') // 'body' | 'marked'（「笔记」已改为正文点句开关，不再有独立笔记页）
// 「重点」页顶部三标签：批注 / 重点 / 收藏句子（对齐网页 NotePanel 收藏面板）
const markedView = ref('vocab') // 'annotations' | 'vocab' | 'favorites'
const activeNote = ref(null) // 点击批注/笔记卡片时弹出的详情
const showFolderDrawer = ref(false) // 点击标题打开的同文件夹目录抽屉（对齐网页书签面板）
const drawerBodyEl = ref(null)
const readerScrollEl = ref(null)
const appEl = ref(null)
const noteSheetEl = ref(null) // 笔记卡片弹层：其英文行同样支持长按选词查词
let scrollTimer = null

// ===== 选中查词（手机联网查有道，经 APK Bridge 代发；顶部卡片，点音标直连有道 dictvoice 发音）=====
const showWordCard = ref(false)
const lookupTool = ref('') // 最近一次有效选中的词（缓存，供点查词按钮时回退；按钮本身常驻显示）
const LOOKUP_TOOL_POS_KEY = 'mobileLookupToolPos'
const LOOKUP_TOOL_W = 84
const LOOKUP_TOOL_H = 34
function clampLookupToolPos(left, top) {
  const w = appEl.value?.clientWidth || window.innerWidth
  const h = appEl.value?.clientHeight || window.innerHeight
  return {
    left: Math.max(8, Math.min(left, Math.max(8, w - LOOKUP_TOOL_W - 8))),
    top: Math.max(8, Math.min(top, Math.max(8, h - LOOKUP_TOOL_H - 8))),
  }
}
function loadLookupToolPos() {
  try {
    const raw = localStorage.getItem(LOOKUP_TOOL_POS_KEY)
    if (raw) {
      const p = JSON.parse(raw)
      if (Number.isFinite(p?.left) && Number.isFinite(p?.top)) return clampLookupToolPos(p.left, p.top)
    }
  } catch (_) { /* 忽略损坏的本地坐标 */ }
  return null
}
const savedLookupToolPos = loadLookupToolPos()
const lookupToolPos = ref(savedLookupToolPos || { left: 0, top: 0 }) // 相对 .mobile-app 的可拖拽坐标
const wordQuery = ref('')
const wordResult = ref({})
const wordLoading = ref(false)
const wordSuggestions = ref([])
const wordInputRef = ref(null)
let wordToken = 0
let wordSuggestTimer = null
let wordSuggestToken = 0

// 常驻「查词」悬浮按钮拖拽：拖动超过 6px 算拖拽，松手保存坐标；未移动则仍按点击查词处理
const LOOKUP_DRAG_THRESHOLD = 6
let lookupDrag = null
let suppressLookupClickUntil = 0
function startLookupDrag(x, y) {
  lookupDrag = { startX: x, startY: y, left: lookupToolPos.value.left, top: lookupToolPos.value.top, moved: false }
}
function moveLookupDrag(x, y) {
  if (!lookupDrag) return false
  const dx = x - lookupDrag.startX
  const dy = y - lookupDrag.startY
  if (!lookupDrag.moved && Math.abs(dx) < LOOKUP_DRAG_THRESHOLD && Math.abs(dy) < LOOKUP_DRAG_THRESHOLD) return false
  lookupDrag.moved = true
  lookupToolPos.value = clampLookupToolPos(lookupDrag.left + dx, lookupDrag.top + dy)
  return true
}
function endLookupDrag() {
  const moved = lookupDrag?.moved
  lookupDrag = null
  if (!moved) return
  suppressLookupClickUntil = Date.now() + 400 // 吞掉拖拽尾随的合成 click
  try { localStorage.setItem(LOOKUP_TOOL_POS_KEY, JSON.stringify(lookupToolPos.value)) } catch (_) {}
}
function onLookupToolTouchStart(e) {
  if (e.touches?.length !== 1) return
  startLookupDrag(e.touches[0].clientX, e.touches[0].clientY)
}
function onLookupToolTouchMove(e) {
  const t = e.touches?.[0]
  if (t && moveLookupDrag(t.clientX, t.clientY)) e.preventDefault()
}
function onLookupToolTouchEnd() { endLookupDrag() }
function onLookupToolMouseDown(e) {
  if (e.button !== 0) return
  startLookupDrag(e.clientX, e.clientY)
}
function onLookupToolMouseMove(e) {
  if (moveLookupDrag(e.clientX, e.clientY)) e.preventDefault()
}
function onLookupToolMouseUp() { endLookupDrag() }

const wordHasMainDef = computed(() =>
  (wordResult.value.definitions?.length ?? 0) > 0 || !!wordResult.value.translation)
const wordVisiblePrototypes = computed(() =>
  (wordResult.value.prototypes || []).filter((p) => (p.definitions?.length ?? 0) > 0 || !!p.translation))

// keepNoteSheet = true 时保留底下的笔记卡片弹层，查词卡直接叠在本页显示（不跳走、不收起笔记卡片）
function openWordCard(text, keepNoteSheet = false) {
  if (!keepNoteSheet) {
    activeMarkedNoteIndex.value = -1 // 查词无条件执行，先收起可能残留的笔记卡片
    activeNote.value = null
  }
  lookupTool.value = ''
  showWordCard.value = true
  wordQuery.value = text
  wordResult.value = {}
  wordSuggestions.value = []
  doWordLookup(text)
}

async function doWordLookup(text = wordQuery.value) {
  const q = normalizeLookupText(text)
  if (!q) return
  wordSuggestions.value = []
  const token = ++wordToken
  wordLoading.value = true
  wordResult.value = {}
  try {
    const res = await lookupWord(q)
    if (token === wordToken) wordResult.value = res
  } catch (err) {
    if (token === wordToken) wordResult.value = { error: lookupErrorMessage(err) }
  } finally {
    if (token === wordToken) wordLoading.value = false
  }
}

function onWordInput() {
  clearTimeout(wordSuggestTimer)
  if (!wordQuery.value.trim()) { wordSuggestions.value = []; return }
  wordSuggestTimer = setTimeout(doWordSuggest, 200)
}

async function doWordSuggest() {
  const q = wordQuery.value.trim()
  const token = ++wordSuggestToken
  try {
    const list = await fetchSuggestions(q)
    if (token === wordSuggestToken) wordSuggestions.value = list
  } catch (_) {
    if (token === wordSuggestToken) wordSuggestions.value = []
  }
}

function pickWordSuggestion(entry) {
  wordQuery.value = entry
  wordSuggestions.value = []
  doWordLookup(entry)
}

// 查词发音：与网页 WordCard.vue 同源，直连有道 dictvoice（uk=1 / us=2），点英 / 美音标即播
let wordAudioEl = null
function stopWordPronunciation() {
  if (!wordAudioEl) return
  try { wordAudioEl.pause(); wordAudioEl.removeAttribute('src'); wordAudioEl.load() } catch (_) {}
  wordAudioEl = null
}
function playWordPronunciation(word, accent) {
  if (!word) return
  stopWordPronunciation()
  wordAudioEl = createWordAudio(word, accent)
  playWordAudio(wordAudioEl)
}

function closeWordCard() {
  showWordCard.value = false
  wordSuggestions.value = []
  wordToken++
  stopWordPronunciation()
  try { window.getSelection()?.removeAllRanges() } catch (_) { /* 清掉系统选中柄 */ }
}

// 长按/划选正文文字 → 松手且选区稳定后缓存选中的词，点常驻「查词」按钮时才打开查词卡片：
// 查词按钮在阅读页常驻、可自由拖拽，不随选区移动也不收起，绝不干扰原生选词与选择柄拖动。
// 取词算法与网页一致（src/utils/selectionText.js 的 expandedSelectionRange / getExpandedSelectionText，
// 仅当边界落在单词内部才按空白或连字符/破折号补全到整词边界，再裁掉首尾标点）；
// 区别只在网页是鼠标 mouseup 触发，手机是手松开屏幕（touchend / mouseup，selectionchange 在已松手时兜底防原生选择柄吞掉事件）。
// 手指仍按着时绝不提交选区缓存，必须等松手离开屏幕（isTouching=false）且选区稳定 SELECTION_SETTLE_MS 后；
// 拖柄期间 selectionchange 会不断重置计时器，避免刚选中还没来得及拖就定下词。
// 另：触屏 touchend 后浏览器会合成 mousedown/mouseup，用 350ms 时间窗忽略紧随的合成鼠标事件；
// 长按选词时部分 WebView 会在手指仍按着时提前派发 touchend（原生选词菜单接管 touch 序列），
// 故以 holdSelectionPending 标记「长按已生成选区但尚未真正松手」，直到松手后的 mouseup /
// 新 selectionchange 才允许排程，避免手按住不动 900ms 就锁死尚未调整好的选区词。
// 若 WebView 吞掉松手后的 mouseup，则用 HOLD_RELEASE_FALLBACK_MS 兜底（从提前 touchend 起算，
// 给用户留出「按住选词→松手」的充足时间），避免长按后缓存始终为空。
const SELECTION_SETTLE_MS = 900
const HOLD_SELECT_MS = 350
const HOLD_RELEASE_FALLBACK_MS = 1600
let selectionTimer = null
let holdReleaseFallbackTimer = null
let isTouching = false
let isMouseDown = false
let suppressSyntheticMouseUntil = 0
let lastTouchStartAt = 0
let lastTouchEndAt = 0
let holdSelectionPending = false
let holdReleaseAt = 0
function clearHoldReleaseFallback() {
  clearTimeout(holdReleaseFallbackTimer)
  holdReleaseFallbackTimer = null
}
function armHoldReleaseFallback() {
  clearHoldReleaseFallback()
  holdReleaseFallbackTimer = setTimeout(() => {
    if (holdSelectionPending && !isTouching && !isMouseDown) {
      holdSelectionPending = false
      holdReleaseAt = Date.now()
      scheduleReaderSelection()
    }
  }, HOLD_RELEASE_FALLBACK_MS)
}
// 允许长按选词查词的两个区域：正文滚动区、笔记卡片弹层（重点词/正文点句弹出的英文行）
function isLookupSelectionAllowed(el) {
  if (view.value !== 'reader' || showWordCard.value || !el) return false
  return !!(readerScrollEl.value?.contains(el) ||
    (activeMarkedNoteIndex.value >= 0 && noteSheetEl.value?.contains(el)))
}
function scheduleReaderSelection() {
  if (view.value !== 'reader' || showWordCard.value) return
  if (isTouching || isMouseDown) return // 手指仍按在屏幕上 / 鼠标未松开：不弹工具，等松手离开屏幕
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return
  clearTimeout(selectionTimer)
  selectionTimer = setTimeout(commitReaderSelection, SELECTION_SETTLE_MS)
}
function commitReaderSelection() {
  if (view.value !== 'reader' || showWordCard.value) { lookupTool.value = ''; return }
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) { lookupTool.value = ''; return }
  // 仅响应正文区或笔记卡片弹层内的选中，避免输入框/其他卡片内的选区误触发
  const node = sel.getRangeAt(0).commonAncestorContainer
  const el = node.nodeType === 1 ? node : node.parentElement
  if (!isLookupSelectionAllowed(el)) { lookupTool.value = ''; return }
  // 按网页算法取词（只读，不改选区），保留原生选择柄供用户继续拖动调整
  lookupTool.value = getExpandedSelectionText() || ''
}
// 选区是否落在笔记卡片弹层内（用于查词时保留该弹层，不关闭当前页面）
function selectionInsideNoteSheet() {
  try {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return false
    const node = sel.getRangeAt(0).commonAncestorContainer
    const el = node.nodeType === 1 ? node : node.parentElement
    return !!(noteSheetEl.value && el && noteSheetEl.value.contains(el))
  } catch (_) {
    return false
  }
}
// 点常驻「查词」按钮 → 有选中则按当前选区重新取词（用户可能刚拖过柄），回退到缓存的选中词；
// 无选中则打开手动查词卡并聚焦输入框，方便直接输入单词
function onLookupToolClick() {
  if (Date.now() < suppressLookupClickUntil) return // 拖拽尾随的 click 不查词
  const inNoteSheet = selectionInsideNoteSheet()
  const text = getExpandedSelectionText() || lookupTool.value
  if (!text) {
    openWordCard('', inNoteSheet)
    nextTick(() => wordInputRef.value?.focus())
    return
  }
  // 从笔记卡片里查词：保留该卡片，查词卡直接叠在本页显示
  openWordCard(text, inNoteSheet)
  try { window.getSelection()?.removeAllRanges() } catch (_) { /* 关闭系统选词菜单，避免遮挡卡片 */ }
}
function hideLookupTool() {
  lookupTool.value = ''
  clearTimeout(selectionTimer)
}
// 是否有浮层打开：有浮层时左右滑动与系统返回都先让给浮层
function anyOverlayOpen() {
  return (
    showWordCard.value || !!activeNote.value || activeMarkedNoteIndex.value >= 0 ||
    showFolderDrawer.value || showSettings.value || showAudioPanel.value
  )
}
// 切换正文 / 重点标签时收起可能残留的弹层与选区，避免跨页留着查词卡
function switchReaderTab(tab) {
  if (activeTab.value === tab) return
  activeTab.value = tab
  if (showWordCard.value) closeWordCard()
  hideLookupTool()
  activeNote.value = null
  activeMarkedNoteIndex.value = -1
}

// 收藏页左右滑动切换子标签（沿用原「右→左滑前进、左→右滑后退」方向，到头停住）：
// 批注 → 重点 → 句子；正文 / 收藏之间只用底部导航点击切换
const MARKED_VIEWS = ['annotations', 'vocab', 'favorites']
function switchMarkedView(delta) {
  const idx = MARKED_VIEWS.indexOf(markedView.value)
  const next = Math.max(0, Math.min(MARKED_VIEWS.length - 1, idx + delta))
  if (next !== idx) markedView.value = MARKED_VIEWS[next]
}
const SWIPE_MIN_DX = 60
let swipeStartX = 0
let swipeStartY = 0
let swipeCandidate = false
let swipeBlocked = false // 选词 / 选区变化期间禁用滑动，避免与长按查词冲突

// 选区变化：只标记「本次触碰在选词」禁用滑动切页并排程查词；
// 拖动过程中不改写选区（与网页一致：只在 mouseup / 手松开后补全一次），避免选区反复跳变。
function onReaderSelection() {
  if (view.value !== 'reader' || showWordCard.value) return
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) { hideLookupTool(); return }
  // 选区发生变化（含原生选择柄拖动，安卓常不派发 touchstart）先收起小工具，稳定后重新定位
  hideLookupTool()
  if (isTouching) {
    swipeBlocked = true
    // 长按（>=350ms）期间选区已生成：标记须等真正松手后再弹
    if (Date.now() - lastTouchStartAt >= HOLD_SELECT_MS) holdSelectionPending = true
    return
  }
  // 长按触发选词、系统先发 touchend 再派发 selectionchange 时手指仍按着，不排程；
  // 已确认松手（holdReleaseAt > 0）后拖柄产生的选区变化不受此限制
  if (!holdReleaseAt && Date.now() - lastTouchStartAt >= HOLD_SELECT_MS && Date.now() - lastTouchEndAt < 400) {
    holdSelectionPending = true
    return
  }
  // 松手后拖动原生选择柄产生的新选区变化：解除长按等待，稳定后弹工具
  holdSelectionPending = false
  scheduleReaderSelection()
}
function onReaderTouchStart(e) {
  isTouching = true
  lastTouchStartAt = Date.now()
  holdSelectionPending = false
  holdReleaseAt = 0
  clearHoldReleaseFallback()
  suppressSyntheticMouseUntil = Date.now() + 350
  hideLookupTool() // 再次触碰（点空白 / 拖柄 / 点小工具前）先收起小工具，松手稳定后再重新浮现
  swipeBlocked = false
  const t = e.touches?.length === 1 ? e.touches[0] : null
  swipeCandidate = !!(
    t && view.value === 'reader' && activeTab.value === 'marked' && !anyOverlayOpen() &&
    e.target?.closest?.('.marked-panel')
  )
  if (swipeCandidate) {
    swipeStartX = t.clientX
    swipeStartY = t.clientY
  }
}
function onReaderTouchEnd(e) {
  isTouching = false
  lastTouchEndAt = Date.now()
  suppressSyntheticMouseUntil = Date.now() + 350
  if (swipeCandidate && !swipeBlocked && !anyOverlayOpen()) {
    const t = e.changedTouches?.[0]
    const sel = window.getSelection()
    if (t && (!sel || sel.isCollapsed || !sel.toString().trim())) {
      const dx = t.clientX - swipeStartX
      const dy = t.clientY - swipeStartY
      if (Math.abs(dx) >= SWIPE_MIN_DX && Math.abs(dx) > Math.abs(dy) * 1.5) {
        switchMarkedView(dx < 0 ? 1 : -1)
      }
    }
  }
  swipeCandidate = false
  swipeBlocked = false
  // 长按选词期间系统提前派发的 touchend 不算真正松手；短按松手才直接排程
  if (Date.now() - lastTouchStartAt >= HOLD_SELECT_MS) {
    holdSelectionPending = true
    armHoldReleaseFallback()
  } else {
    holdSelectionPending = false
    scheduleReaderSelection()
  }
}
function onReaderMouseDown() {
  if (Date.now() < suppressSyntheticMouseUntil) return
  isMouseDown = true
  clearHoldReleaseFallback()
  hideLookupTool()
}
function onReaderMouseUp() {
  // 长按时提前 touchend 后的 mouseup 是确认「手指真正松开」的关键信号，不能被 350ms 合成窗吞掉；
  // 短按的合成 mouseup 仍按时间窗忽略
  const holdRelease = holdSelectionPending && Date.now() - lastTouchStartAt >= HOLD_SELECT_MS
  if (!holdRelease && Date.now() < suppressSyntheticMouseUntil) return
  isMouseDown = false
  clearHoldReleaseFallback()
  if (holdSelectionPending) {
    holdSelectionPending = false
    holdReleaseAt = Date.now()
  }
  scheduleReaderSelection()
}

watch(fontSize, (v) => localStorage.setItem(MOBILE_FONT_SIZE_KEY, String(v)))
watch(fontKey, (v) => localStorage.setItem(MOBILE_FONT_KEY, v))
watch(subtitleEnabled, (v) => localStorage.setItem('readSubtitleEnabled', v ? '1' : '0'))
watch(noteMode, (v) => {
  localStorage.setItem(NOTE_MODE_KEY, v ? '1' : '0')
  if (!v) activeMarkedNoteIndex.value = -1 // 关闭开关时收起已弹出的笔记卡片
})
// 退出阅读页（返回键 / 首页按钮）立即停播、取消在途下载并释放本篇预热音频，列表页不再占内存
watch(view, (v) => {
  if (v !== 'reader') { stopReading(); ttsCancel.value = true; clearAudioPrefetch(); hideLookupTool() }
})

// ===== 朗读状态（单音色 Andrew，本地 audio.json + 手机在线合成）=====
// 对齐网页 useReadAloud.play()：每次播放新建 Audio(blobUrl)，避免安卓 WebView 复用同一元素
// 反复改 src / revokeObjectURL 后媒体播放器卡在旧状态导致「没声音」
const PREFETCH_LIMIT_BYTES = 30 * 1024 * 1024 // 超过 30 MB 自动降级为当前段前后各 1 段滚动窗口
let audio = null
let playToken = 0          // 每次起播 / 停止递增，作废旧的 play 超时回调
let playWatchdog = 0       // audio.play() 挂起兜底计时器
let audioPrefetch = null   // 当前文章内存预热：{ articleId, rolling, items: Map<idx, {key, blobUrl, words}|null> }
let prefetchSeq = 0        // 换文章时作废旧预热任务
function clearPlayWatchdog() {
  if (playWatchdog) { clearTimeout(playWatchdog); playWatchdog = 0 }
}
function clearAudioPrefetch() {
  prefetchSeq++
  const old = audioPrefetch
  audioPrefetch = null
  if (!old) return
  for (const item of old.items.values()) {
    if (item?.blobUrl) { try { URL.revokeObjectURL(item.blobUrl) } catch (_) {} }
  }
}
function getCachedAudio(idx) {
  if (!audioPrefetch || audioPrefetch.articleId !== readerArticle.value?.id) return undefined
  return audioPrefetch.items.get(idx)
}
function setCachedAudio(idx, item) {
  if (!audioPrefetch || audioPrefetch.articleId !== readerArticle.value?.id) {
    audioPrefetch = { articleId: readerArticle.value?.id, rolling: false, items: new Map() }
  }
  audioPrefetch.items.set(idx, item)
}
// 打开文章即预热段落音频为 blob URL 常驻内存，换段随用即读；
// 只留 words 与 blobUrl、不留 base64 原串以省内存；首段优先、每 4 段让出主线程保持界面流畅。
// 估算总量超过 30 MB 时降级为「当前段前后各 1 段」滚动窗口，避免大文章撑爆手机内存。
async function prefetchArticleAudio() {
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
async function syncPrefetchWindow(centerIdx) {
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
// 系统内存紧张（原生 onTrimMemory / onLowMemory 回调）：立即停播并释放预热音频
window.__onMobileLowMemory = () => {
  if (!audioPrefetch) return
  stopReading()
  clearAudioPrefetch()
  showToast('系统内存紧张，已释放音频缓存')
}
function newAudioPlayer(url) {
  const a = new Audio(url)
  a.onended = handleAudioEnded
  a.onerror = () => {
    if (audio !== a) return
    showToast('音频播放失败，请重试或重新下载音频')
    stopReading()
  }
  return a
}
function releaseAudioPlayer() {
  clearPlayWatchdog()
  if (!audio) return
  audio.pause()
  audio.onended = null
  audio.onerror = null
  audio.onloadedmetadata = null
  // blobUrl 统一由 audioPrefetch 持有，换段不能 revoke，否则预热缓存会被破坏
  audio = null
}
const isPlaying = ref(false)
const playingPara = ref(-1)
const currentWord = ref('')
const readingRange = ref(null) // 当前朗读词的段内字符区间 { start, end }，逐词高亮
const subtitleText = ref({ english: '', chinese: '' })
const paraList = ref([])
const audioReady = ref(false)       // 当前文章音频是否已全部缓存（决定朗读按钮/提示）
const ttsDownloading = ref(false)    // 正在按文章并发合成，避免重复点
const ttsCancel = ref(false)         // 停止下载标记：在途段结束后不再领新段
const ttsProgress = ref({ done: 0, total: 0 })
const showAudioPanel = ref(false)    // 音频准备情况可视化面板（单音色 Andrew）
const showAudioDetail = ref(false)
const audioStatus = ref({ total: 0, ready: 0, missing: 0, items: [] })
const activeAudioIndices = ref([])   // 正在并发合成的段下标，用于面板橙色标记
const audioStatusLoading = ref(false)
let audioStatusSeq = 0
let audioStatusTimer = 0
let toastTimer = null
const toastMsg = ref('')
function showToast(msg, ms = 2600) {
  toastMsg.value = msg
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastMsg.value = '' }, ms)
}
async function refreshAudioReady() {
  audioReady.value = await isArticleAudioReady(paraList.value)
}
async function refreshAudioStatus() {
  const seq = ++audioStatusSeq
  audioStatusLoading.value = true
  try {
    const res = await getArticleAudioStatus(paraList.value)
    if (seq !== audioStatusSeq) return
    audioStatus.value = res
    audioReady.value = res.total > 0 && res.ready === res.total
  } finally {
    if (seq === audioStatusSeq) audioStatusLoading.value = false
  }
}
function stopAudioStatusTimer() {
  clearInterval(audioStatusTimer)
  audioStatusTimer = 0
}
function startAudioStatusTimer() {
  stopAudioStatusTimer()
  audioStatusTimer = setInterval(refreshAudioStatus, 800)
}
function openAudioPanel() {
  showAudioPanel.value = true
  refreshAudioStatus()
}
function closeAudioPanel() {
  showAudioPanel.value = false
  showAudioDetail.value = false
  stopAudioStatusTimer()
}
const readyPct = computed(() => audioStatus.value.total
  ? (audioStatus.value.ready / audioStatus.value.total) * 100 + '%' : '0%')
const pendingPct = computed(() => audioStatus.value.total
  ? (activeAudioIndices.value.length / audioStatus.value.total) * 100 + '%' : '0%')
function audioItemStatus(p) {
  if (p.ready) return 'ready'
  if (activeAudioIndices.value.includes(p.index)) return 'pending'
  return 'miss'
}
const downloadPct = computed(() => ttsProgress.value.total
  ? Math.round((ttsProgress.value.done / ttsProgress.value.total) * 100) : 0)
function formatAudioSize(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}
let wordTimerId = 0
// 息屏时 WebView 会暂停 requestAnimationFrame，故逐词高亮 / 单句到点停止改用 setInterval
// （配合原生 PARTIAL_WAKE_LOCK 保活，息屏仍能持续更新并触发段落续播）
function setNativeReadingActive(active) {
  try { window.NativeBridge?.setReadingActive?.(!!active) } catch (_) { /* 桌面预览无 Bridge */ }
}
let lastWordIdx = -1 // 上次已高亮的词下标，与网页 useReadAloud.current.lastIdx 同源
let currentLocatedWords = [] // 当前段词时间戳（逐词高亮 + 逐句 seek 共用）
let currentSentences = []    // 当前段句子起始时间（逐句跳转）

onMounted(async () => {
  window.__onMobileBack = goBack // 供 APK 原生 onBackPressed 调用，返回是否消费本次返回
  window.__onMobilePlaybackTick = onNativePlaybackTick // 供 APK 息屏续播看门狗调用
  window.__mobileUploadReady = handleMobileUploadReady // 供 APK 扫码回传后触发
  try {
    bundle.value = await loadBundle()
    // 对齐网页：打开软件 / 刷新页面直接回到上次阅读的文章与滚动位置
    const lastId = localStorage.getItem(LAST_ARTICLE_KEY)
    if (lastId) {
      const a = (bundle.value?.articles || []).find((x) => x.id === lastId)
      if (a) openArticle(a)
    }
  } catch (e) {
    error.value = e.message || '加载本地数据失败'
  } finally {
    loading.value = false
  }
  await nextTick()
  // 常驻查词按钮：已保存坐标按当前视口钳制，否则默认落在右下角（避开底栏与播放控制条）
  const appW = appEl.value?.clientWidth || window.innerWidth
  const appH = appEl.value?.clientHeight || window.innerHeight
  lookupToolPos.value = savedLookupToolPos
    ? clampLookupToolPos(savedLookupToolPos.left, savedLookupToolPos.top)
    : clampLookupToolPos(appW - LOOKUP_TOOL_W - 12, appH - 58 - 46 - LOOKUP_TOOL_H - 12)
  applyReaderScroll()
  applyFolderScroll()
  refreshRedOverlay()
  bindRedResizeObserver()
  document.addEventListener('selectionchange', onReaderSelection)
  document.addEventListener('touchstart', onReaderTouchStart)
  document.addEventListener('mousedown', onReaderMouseDown)
  document.addEventListener('touchend', onReaderTouchEnd)
  document.addEventListener('touchcancel', onReaderTouchEnd)
  document.addEventListener('mouseup', onReaderMouseUp)
  window.addEventListener('mousemove', onLookupToolMouseMove)
  window.addEventListener('mouseup', onLookupToolMouseUp)
})

onUnmounted(() => {
  stopReading()
  clearAudioPrefetch()
  stopWordPronunciation()
  ttsCancel.value = true
  stopAudioStatusTimer()
  clearTimeout(folderScrollTimer)
  if (redResizeObserver) redResizeObserver.disconnect()
  delete window.__onMobileBack
  delete window.__onMobilePlaybackTick
  delete window.__onMobileLowMemory
  delete window.__mobileUploadReady
  delete window.__mobileUploadCb
  document.removeEventListener('selectionchange', onReaderSelection)
  document.removeEventListener('touchstart', onReaderTouchStart)
  document.removeEventListener('mousedown', onReaderMouseDown)
  document.removeEventListener('touchend', onReaderTouchEnd)
  document.removeEventListener('touchcancel', onReaderTouchEnd)
  document.removeEventListener('mouseup', onReaderMouseUp)
  window.removeEventListener('mousemove', onLookupToolMouseMove)
  window.removeEventListener('mouseup', onLookupToolMouseUp)
  clearTimeout(selectionTimer)
  clearHoldReleaseFallback()
  clearTimeout(wordSuggestTimer)
  clearTimeout(noteAnnotClickTimer)
})

// ===== 文件夹 / 文章列表 =====
// 文件夹按名称排序，与网页端 ContentArea.sortedChildren 一致（文章列表两端均已用 compareArticlesByTitle）
const folders = computed(() =>
  (bundle.value?.folders || [])
    .filter((f) => (f.parentId || 'root') === currentFolder.value)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
)
const articles = computed(() =>
  (bundle.value?.articles || [])
    .filter((a) => (a.folderId || 'root') === currentFolder.value)
    .sort(compareArticlesByTitle)
)
const favoriteIds = computed(() => new Set((bundle.value?.favorites || []).map((f) => f.articleId)))
const breadcrumbs = computed(() => {
  const chain = []
  let cur = currentFolder.value
  const all = bundle.value?.folders || []
  while (cur && cur !== 'root') {
    const f = all.find((x) => x.id === cur)
    if (!f) break
    chain.unshift(f)
    cur = f.parentId || 'root'
  }
  return chain
})

// 查找词清洗与网页 useArticleSearch.normalizeQuery 一致；标题命中优先，与网页 /api/articles/search 对齐
const rawCleanQuery = computed(() => normalizeQuery(searchQuery.value))
const cleanQuery = computed(() => normKey(rawCleanQuery.value))
const searchResults = computed(() => {
  const q = cleanQuery.value
  if (!q) return []
  const rawQ = rawCleanQuery.value
  return (bundle.value?.articles || [])
    .filter((a) => normKey(a.title).includes(q) || normKey(a.content).includes(q))
    .sort((a, b) => {
      const ta = normKey(a.title).includes(q) ? 0 : 1
      const tb = normKey(b.title).includes(q) ? 0 : 1
      return ta - tb || compareArticlesByTitle(a, b)
    })
    .slice(0, 100)
    .map((a) => ({
      ...a,
      matchInTitle: normKey(a.title).includes(q),
      snippetParts: searchSnippetParts(a.content, rawQ),
    }))
})

// 与网页 ArticlePage.wordCount 一致：按空白分词统计正文词数
function articleWordCount(content) {
  if (!content) return 0
  return String(content).split(/\s+/).filter((w) => w.length > 0).length
}

// 笔记英文行 / 弹出笔记卡片：把正文高亮、下划线、红线投影到本行后分段渲染
function englishSegs(text) {
  return segmentEnglishLine(text, paragraphs.value, annIndex.value, redIndex.value)
}

// 文件夹页滚动位置按 folderId 记住（退出文件夹 / 从阅读页返回时直接跳回上次位置）
const folderScrollKey = (id) => `folderScroll:${id || 'root'}`
const homeListEl = ref(null)
let folderScrollTimer = null
function saveFolderScroll() {
  const el = homeListEl.value
  if (!el) return
  localStorage.setItem(folderScrollKey(currentFolder.value), String(Math.round(el.scrollTop || 0)))
}
function onHomeListScroll() {
  clearTimeout(folderScrollTimer)
  folderScrollTimer = setTimeout(saveFolderScroll, 150)
}
function applyFolderScroll() {
  const el = homeListEl.value
  if (!el) return
  el.scrollTop = Number(localStorage.getItem(folderScrollKey(currentFolder.value)) || 0) || 0
}
watch([view, currentFolder, cleanQuery], ([v, , q]) => {
  if (v !== 'home' || q) return
  nextTick(applyFolderScroll)
})

function openFolder(id) {
  saveFolderScroll() // 立即落地当前文件夹位置，避免防抖窗口内切走丢失
  currentFolder.value = id
  searchQuery.value = ''
  localStorage.removeItem(LAST_ARTICLE_KEY)
}

// 同文件夹文章目录（对齐网页 BookmarksPanel：仅当前文章所在那一层文件夹，按标题排序）
const folderArticles = computed(() => {
  const fid = readerArticle.value?.folderId || 'root'
  return (bundle.value?.articles || [])
    .filter((a) => (a.folderId || 'root') === fid)
    .sort(compareArticlesByTitle)
})
const folderName = computed(() => {
  const fid = readerArticle.value?.folderId
  if (!fid || fid === 'root') return '根目录'
  return bundle.value?.folders?.find((f) => f.id === fid)?.name || ''
})

function openFolderDrawer() {
  showFolderDrawer.value = true
  nextTick(() => {
    const body = drawerBodyEl.value
    const active = body?.querySelector('.folder-drawer-item.active')
    if (!body || !active) return
    const bodyRect = body.getBoundingClientRect()
    const itemRect = active.getBoundingClientRect()
    body.scrollTop += itemRect.top - bodyRect.top - (bodyRect.height - itemRect.height) / 2
  })
}

function openArticle(a) {
  readerArticle.value = a
  articleEdits.value = { favoriteAdd: [], favoriteDel: [], marks: {} }
  getArticleEdits(a.id).then((edits) => {
    if (readerArticle.value?.id === a.id) articleEdits.value = edits
  }).catch(() => { /* 本机编辑读取失败时按同步包基线显示 */ })
  paraList.value = splitParagraphs(a.content)
  ttsCancel.value = true // 取消上一篇文章在途的在线合成，避免写回旧文章缓存
  clearAudioPrefetch()
  view.value = 'reader'
  activeTab.value = 'body'
  activeNote.value = null
  showFolderDrawer.value = false
  closeAudioPanel()
  localStorage.setItem(LAST_ARTICLE_KEY, a.id)
  stopReading()
  refreshAudioReady()
  prefetchArticleAudio()
  nextTick(applyReaderScroll)
}

function backHome() {
  stopReading()
  openFolder(readerArticle.value?.folderId || 'root') // 返回文章所在文件夹（清搜索、清上次阅读记录）
  view.value = 'home'
}

// 统一返回入口（手机系统返回键与左上角返回按钮共用）：
// 浮层 → 重点切回正文 → 退出正文回文章所在文件夹 → 逐级回父文件夹 → 到根目录返回 false 交还原生退出 APP
function goBack() {
  if (showAudioPanel.value) { closeAudioPanel(); return true }
  if (showSettings.value) { showSettings.value = false; return true }
  if (showFolderDrawer.value) { showFolderDrawer.value = false; return true }
  if (showWordCard.value) { closeWordCard(); return true } // 查词卡叠在笔记卡片之上时，先关查词卡再回到底下的页面
  if (activeNote.value) { activeNote.value = null; return true }
  if (activeMarkedNoteIndex.value >= 0) { activeMarkedNoteIndex.value = -1; return true }
  if (view.value === 'reader') {
    if (activeTab.value === 'marked') { switchReaderTab('body'); return true }
    backHome()
    return true
  }
  if (currentFolder.value !== 'root') {
    const all = bundle.value?.folders || []
    const cur = all.find((f) => f.id === currentFolder.value)
    openFolder(cur?.parentId || 'root')
    return true
  }
  return false
}

function onReaderScroll() {
  hideLookupTool() // 滚动会让选区位置失效，收起小工具
  const id = readerArticle.value?.id
  if (!id || !readerScrollEl.value) return
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => {
    localStorage.setItem(readerScrollKey(id), String(Math.round(readerScrollEl.value?.scrollTop || 0)))
  }, 200)
}

function applyReaderScroll() {
  const id = readerArticle.value?.id
  const el = readerScrollEl.value
  if (!id || !el) return
  el.scrollTop = Number(localStorage.getItem(readerScrollKey(id)) || 0) || 0
}

// ===== 当前文章的批注 / 红线 / 笔记 =====
const annIndex = computed(() => indexAnnotations(articleAnnotations.value))
const redIndex = computed(() => indexStrokes(articleStrokes.value))
const articleAnnotations = computed(() =>
  readerArticle.value ? (bundle.value?.annotations || []).filter((a) => a.articleId === readerArticle.value.id) : []
)
const articleStrokes = computed(() =>
  readerArticle.value ? (bundle.value?.canvasStrokes || []).filter((s) => s.articleId === readerArticle.value.id) : []
)
const notes = computed(() => readerArticle.value ? parseNoteCards(readerArticle.value.notes) : [])

// ===== 正文红线 SVG 覆盖层（与网页 RedLineOverlay.vue 同款：细密 cos 波浪 + 半透明红底）=====
// 笔迹以文本区间锚点 t={pIdx,start,end} 存储，pIdx 含标题(+1)，故 .para 下标 = pIdx - 1
// （与 data.js indexStrokes 一致）。SVG 绝对定位在滚动容器 .reader-scroll 内 top:0，
// 随内容一起滚动，坐标以 SVG 自身 getBoundingClientRect() 为基准，滚动不影响对齐。
const RED_WAVY_AMP = 2
const RED_WAVY_WAVELEN = 12
const RED_WAVY_COLOR = '#e06c75'
const RED_WAVY_BG = 'rgba(224, 108, 117, 0.15)'
const RED_LINE_GAP = 5
const redOverlayEl = ref(null)
const redOverlayWidth = ref(0)
const redOverlayHeight = ref(0)
const redRenderTick = ref(0)
let redResizeObserver = null

function redTextLineGeoms(t) {
  const c = redOverlayEl.value
  if (!t || !c || t.start == null || t.end == null) return []
  const container = c.parentElement
  const block = container?.querySelectorAll('.para')[t.pIdx - 1]
  if (!block) return []
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false)
  let node, nodeStart = 0, startNode, startOff, endNode, endOff
  while ((node = walker.nextNode())) {
    const len = node.nodeValue.length
    if (!len) continue
    if (!startNode && t.start >= nodeStart && t.start <= nodeStart + len) {
      startNode = node
      startOff = t.start - nodeStart
    }
    if (t.end >= nodeStart && t.end <= nodeStart + len) {
      endNode = node
      endOff = t.end - nodeStart
      break
    }
    nodeStart += len
  }
  if (!startNode || !endNode) return []
  const r = document.createRange()
  try {
    r.setStart(startNode, startOff)
    r.setEnd(endNode, endOff)
  } catch {
    return []
  }
  const rects = Array.from(r.getClientRects()).filter((x) => x.width >= 0.5 && x.height >= 0.5)
  if (!rects.length) return []
  // 批注 / 高亮把同一视觉行切成多个 span，按行 top 归组合并碎片避免红线被切断；
  // 桌面导入的红线区间在手机窄屏会折成多个视觉行，必须逐行返回，不能只取首行，
  // 否则跨行后的红线直接丢失（高亮 / 下划线是内联 span，浏览器自动逐行续画，无此问题）。
  const groups = []
  for (const rect of rects) {
    const g = groups.find((x) => Math.abs(x.top - rect.top) <= 3)
    if (g) {
      g.left = Math.min(g.left, rect.left)
      g.right = Math.max(g.right, rect.right)
      g.bottom = Math.max(g.bottom, rect.bottom)
      g.height = Math.max(g.height, rect.height)
    } else {
      groups.push({ top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom, height: rect.height })
    }
  }
  groups.sort((a, b) => a.top - b.top)
  const cr = c.getBoundingClientRect()
  return groups.map((g) => ({
    x1: g.left - cr.left,
    x2: g.right - cr.left,
    y: g.bottom - cr.top + RED_LINE_GAP,
    h: g.height,
  }))
}

const renderedRedLines = computed(() => {
  redRenderTick.value // 布局变化时强制按当前 DOM 重新量取
  if (!redOverlayEl.value) return []
  const items = []
  for (const rec of articleStrokes.value) {
    for (let i = 0; i < (rec.strokes || []).length; i++) {
      const s = rec.strokes[i]
      const geoms = s.t ? redTextLineGeoms(s.t) : []
      for (let li = 0; li < geoms.length; li++) {
        const g = geoms[li]
        const xFrom = Math.min(g.x1, g.x2)
        const xTo = Math.max(g.x1, g.x2)
        if (xTo - xFrom < 1) continue
        let d = ''
        for (let x = xFrom; x <= xTo; x++) {
          const y = g.y + RED_WAVY_AMP * Math.cos((2 * Math.PI * (x - xFrom)) / RED_WAVY_WAVELEN)
          d += (d ? ' L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1)
        }
        const lineH = g.h || 24
        const bottom = g.y - RED_LINE_GAP
        items.push({
          key: `${rec.articleId}-${i}-${s.t.pIdx}-${s.t.start}-l${li}`,
          d,
          bgX: xFrom - 2,
          bgY: bottom - lineH,
          bgW: xTo - xFrom + 4,
          bgH: lineH,
        })
      }
    }
  }
  return items
})

function refreshRedOverlay() {
  const c = redOverlayEl.value
  const container = c?.parentElement
  if (!c || !container) return
  // 用 clientWidth（不含滚动条）避免覆盖层比内容宽触发横向滚动条
  redOverlayWidth.value = container.clientWidth
  let bottom = 0
  for (const el of container.querySelectorAll('.para')) {
    bottom = Math.max(bottom, el.offsetTop + el.offsetHeight)
  }
  const padBottom = parseFloat(getComputedStyle(container).paddingBottom) || 0
  redOverlayHeight.value = Math.max(container.clientHeight, Math.ceil(bottom + padBottom))
  redRenderTick.value++
}

function bindRedResizeObserver() {
  const container = redOverlayEl.value?.parentElement
  if (!container) return
  if (redResizeObserver) redResizeObserver.disconnect()
  redResizeObserver = new ResizeObserver(() => refreshRedOverlay())
  redResizeObserver.observe(container)
  for (const el of container.querySelectorAll('.para')) redResizeObserver.observe(el)
}

// 与网页 NotePanel.noteSignature 同源：收藏是 {english, chinese, vocabItems} 内容拷贝
function noteSignature(n) {
  return JSON.stringify({ e: n?.english, c: n?.chinese, v: n?.vocabItems || [] })
}
// 同步包基线 + 手机本机增量编辑叠加后的收藏 / 重点
const effectiveFavorites = computed(() => {
  const del = new Set(articleEdits.value.favoriteDel || [])
  const base = (readerArticle.value?.noteFavorites || []).filter((f) => !del.has(noteSignature(f)))
  return [...base, ...(articleEdits.value.favoriteAdd || [])]
})
// 文章 / 字号 / 字体 / 标签 / 批注 / 收藏加粗切换后重算覆盖层尺寸与逐行矩形；
// 批注与收藏加粗会改变折行位置，故同样纳入监听，避免红线跨行后与新行错位
watch([readerArticle, fontSize, fontKey, activeTab, view, articleStrokes, articleAnnotations, effectiveFavorites], async () => {
  await nextTick()
  refreshRedOverlay()
  bindRedResizeObserver()
})
const effectiveMarks = computed(() => ({
  ...(readerArticle.value?.marks || {}),
  ...(articleEdits.value.marks || {}),
}))
const marks = computed(() => effectiveMarks.value)
const readParagraphs = computed(() => new Set(readerArticle.value?.readParagraphs || []))
const paragraphs = computed(() => readerArticle.value ? splitParagraphs(readerArticle.value.content) : [])
// 段号判定与网页 ArticleReader.paragraphIsNumbered 一致：仅段尾（去尾部空白后）为英文句号 . 的行
// 计入「第N段」并显示段号，无句号的标题行不编号、不占计数；仅显示层，不改 paragraphs 下标口径
const paragraphIsNumbered = computed(() => paragraphs.value.map((p) => p.trimEnd().endsWith('.')))
// 网页「收藏」面板里的三类数据（重点词汇 / 收藏句子 / 批注），收藏与重点叠加手机本机编辑
const markedPanel = computed(() =>
  readerArticle.value
    ? collectMarkedPanel({
      ...readerArticle.value,
      noteFavorites: effectiveFavorites.value,
      marks: effectiveMarks.value,
    }, articleAnnotations.value)
    : { markedItems: [], favoriteList: [], annotationItems: [] }
)
// 「批注」标签：对齐网页收藏批注（双栏、每格只放被标注原文、注释藏在悬停卡片里）；
// 手机无悬停，点击即复用正文批注详情弹层（activeNote）弹出注释，不在格内展开
// 双栏列优先切分（对齐网页 NotePanel.annotationColumns，3 栏改 2 栏）：
// 先从上到下填满第一列再第二列，使「从上到下、从左到右」读下来就是原文顺序
const annotationColumns = computed(() => {
  const list = markedPanel.value.annotationItems
  const per = Math.ceil(list.length / 2)
  return [0, 1].map((c) => list.slice(c * per, (c + 1) * per))
})
// 对齐网页 NotePanel.annotClasses / annotStyle：批注样式 class 与黄色高亮底色同源判定
function annotClasses(anns) {
  return [...new Set((anns || []).map((a) => a.type))]
}
function annotStyle(anns, hasRed = false) {
  const h = (anns || []).find((a) => a.type === 'highlight')
  // 黄色高亮用纯色 #fff593（取原荧光笔渐变 #fff9b0→#fff176 中段色，与网页 ArticleReader / NotePanel 一致）；
  // 与红线叠加时先铺半透明红底、再保留黄底（对齐网页 NotePanel.annotStyle），避免 .red-line 背景盖掉高亮
  return h
    ? {
      background: hasRed
        ? `${RED_WAVE_LAYER}, linear-gradient(rgba(224,108,117,0.15), rgba(224,108,117,0.15)) content-box, linear-gradient(#fff593, #fff593) content-box`
        : '#fff593',
    }
    : {}
}

// 正文句子 → 所属笔记卡片：把每张笔记英文行定位到正文段落的字符区间，
// 点击正文对应句子即可像「重点」一样唤起该笔记卡片弹窗（对齐网页 sentenceList 思路）
const noteAnchors = computed(() => {
  const map = new Map()
  notes.value.forEach((n, noteIndex) => {
    if (!n.english) return
    const anchor = findTextInParagraphs(n.english, paragraphs.value)
    if (!anchor) return
    const list = map.get(anchor.paragraphIndex) || []
    list.push({ start: anchor.startOffset, end: anchor.endOffset, noteIndex })
    map.set(anchor.paragraphIndex, list)
  })
  return map
})

// 收藏英文句 → 正文段内字符区间（对齐网页 ArticleReader.favoriteRangeMap）：
// 用 findTextInParagraphs 定位 noteFavorites 的 english，正文对应片段加粗显示
const favoriteAnchors = computed(() => {
  const map = new Map()
  markedPanel.value.favoriteList.forEach((f) => {
    if (!f.english) return
    const anchor = findTextInParagraphs(f.english, paragraphs.value)
    if (!anchor) return
    const list = map.get(anchor.paragraphIndex) || []
    list.push({ start: anchor.startOffset, end: anchor.endOffset })
    map.set(anchor.paragraphIndex, list)
  })
  return map
})

function segsOf(pIdx, text) {
  return segmentParagraph(text, annIndex.value.get(pIdx) || [], redIndex.value.get(pIdx) || [], {
    reading: playingPara.value === pIdx ? readingRange.value : null,
    noteSpans: noteAnchors.value.get(pIdx) || [],
    favoriteSpans: favoriteAnchors.value.get(pIdx) || [],
  })
}

function noteCardsWithVocab() {
  return notes.value.map((n) => ({
    ...n,
    vocabItems: n.vocabRaw ? n.vocabRaw.split('\\').map((s) => s.trim()).filter(Boolean) : [],
  }))
}

function isMarked(noteIdx, vocab) {
  return !!marks.value[`${noteIdx}__${vocab}`]
}

// 点击「重点」里的词汇 → 底部弹出它所属笔记卡片（最多半屏、可滚动）
const markedNoteCards = computed(() => noteCardsWithVocab())
const activeMarkedNoteIndex = ref(-1)
const activeMarkedNote = computed(() =>
  activeMarkedNoteIndex.value >= 0 ? markedNoteCards.value[activeMarkedNoteIndex.value] || null : null
)
function openMarkedCard(noteIndex) {
  activeNote.value = null
  activeMarkedNoteIndex.value = noteIndex
}

async function persistArticleEdits() {
  try { await saveArticleEdits(readerArticle.value?.id, articleEdits.value) }
  catch (err) {
    console.error('[mobile] 保存本机收藏/重点失败', err)
    showToast('本机保存失败：' + (err?.name || err?.message || '请重试'))
  }
}
// 收藏按钮：对齐网页 NotePanel 的 ★ 星标与 {english, chinese, vocabItems} 内容拷贝口径
function isNoteFavorited(noteIdx) {
  const n = markedNoteCards.value[noteIdx]
  if (!n) return false
  const sig = noteSignature(n)
  return effectiveFavorites.value.some((f) => noteSignature(f) === sig)
}
function toggleNoteFavorite() {
  const noteIdx = activeMarkedNoteIndex.value
  const n = markedNoteCards.value[noteIdx]
  if (!n) return
  const sig = noteSignature(n)
  const edits = articleEdits.value
  const add = (edits.favoriteAdd || []).filter((f) => noteSignature(f) !== sig)
  const del = (edits.favoriteDel || []).filter((s) => s !== sig)
  const inBase = (readerArticle.value?.noteFavorites || []).some((f) => noteSignature(f) === sig)
  if (isNoteFavorited(noteIdx)) {
    // 原本属于同步包基线的收藏记一条删除；仅本机新增的直接从增量里移除
    if (inBase) del.push(sig)
  } else if (!inBase) {
    // 基线已有只需撤销删除标记，不再重复 push 造成双份
    add.push({ english: n.english, chinese: n.chinese, vocabItems: (n.vocabItems || []).slice() })
  }
  articleEdits.value = { ...edits, favoriteAdd: add, favoriteDel: del }
  persistArticleEdits()
}
function toggleVocabMark(noteIdx, vocab) {
  const key = `${noteIdx}__${vocab}`
  articleEdits.value = {
    ...articleEdits.value,
    marks: { ...(articleEdits.value.marks || {}), [key]: !effectiveMarks.value[key] },
  }
  persistArticleEdits()
}
// 双击词汇条切换重点标记（单击 / 长按留给选词查词，避免误触）
let lastVocabTap = { key: '', at: 0 }
function onVocabItemTap(noteIdx, vocab) {
  const key = `${noteIdx}__${vocab}`
  const now = Date.now()
  if (lastVocabTap.key === key && now - lastVocabTap.at <= 320) {
    lastVocabTap = { key: '', at: 0 }
    hideLookupTool()
    try { window.getSelection()?.removeAllRanges() } catch (_) {}
    toggleVocabMark(noteIdx, vocab)
    return
  }
  lastVocabTap = { key, at: now }
}
// 笔记卡片弹层左右滑动切换上一篇 / 下一篇（沿用 SWIPE_MIN_DX 阈值，到头停住）
let noteSheetStartX = 0
let noteSheetStartY = 0
let noteSheetTracking = false
let noteSheetSwipedUntil = 0
function switchMarkedNote(delta) {
  const total = markedNoteCards.value.length
  if (total <= 1) return
  const next = Math.max(0, Math.min(total - 1, activeMarkedNoteIndex.value + delta))
  if (next !== activeMarkedNoteIndex.value) activeMarkedNoteIndex.value = next
}
function onNoteSheetTouchStart(e) {
  const t = e.touches?.length === 1 ? e.touches[0] : null
  noteSheetTracking = !!t
  if (t) {
    noteSheetStartX = t.clientX
    noteSheetStartY = t.clientY
  }
}
function onNoteSheetTouchEnd(e) {
  if (!noteSheetTracking) return
  noteSheetTracking = false
  if (swipeBlocked) return // 长按选词 / 拖选择柄期间不切卡片
  const t = e.changedTouches?.[0]
  if (!t) return
  const dx = t.clientX - noteSheetStartX
  const dy = t.clientY - noteSheetStartY
  if (Math.abs(dx) >= SWIPE_MIN_DX && Math.abs(dx) > Math.abs(dy) * 1.5) {
    noteSheetSwipedUntil = Date.now() + 400 // 吞掉滑动尾随的合成 click，避免误开批注详情
    switchMarkedNote(dx < 0 ? 1 : -1)
  }
}
function onNoteSheetTouchCancel() {
  noteSheetTracking = false
}
const NOTE_EN_DOUBLE_TAP_MS = 320
let noteAnnotClickTimer = 0
function onNoteSheetAnnotClick(note) {
  if (Date.now() < noteSheetSwipedUntil || Date.now() < noteEnDoubleTapUntil) return
  try {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim()) return // 正在选中查词，不弹批注详情
  } catch (_) { /* 忽略选区读取异常 */ }
  // 延后到双击窗口之后，让双击带批注的英文行也能直接复制整行
  clearTimeout(noteAnnotClickTimer)
  const target = note || null
  noteAnnotClickTimer = setTimeout(() => { activeNote.value = target }, NOTE_EN_DOUBLE_TAP_MS)
}
watch(activeMarkedNoteIndex, () => { hideLookupTool(); clearTimeout(noteAnnotClickTimer) }) // 关闭或切换笔记卡片时收起查词条

// 笔记卡片英文行双击直接复制整行英文；长按/拖动选词只走查词条，不再弹长按菜单
let lastNoteEnTapAt = 0
let noteEnDoubleTapUntil = 0
function onNoteEnClick() {
  // 正在选中查词时不算双击
  try {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim()) { lastNoteEnTapAt = 0; return }
  } catch (_) { /* 忽略选区读取异常 */ }
  const now = Date.now()
  if (now - lastNoteEnTapAt <= NOTE_EN_DOUBLE_TAP_MS) {
    lastNoteEnTapAt = 0
    noteEnDoubleTapUntil = now + 500 // 吞掉双击尾随的单次点击，避免误开批注详情
    clearTimeout(noteAnnotClickTimer)
    copyMarkedNoteEnglish()
    return
  }
  lastNoteEnTapAt = now
}
async function copyMarkedNoteEnglish() {
  const text = activeMarkedNote.value?.english || ''
  hideLookupTool()
  if (!text) return
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    showToast('已复制英文行')
  } catch (_) {
    showToast('复制失败，请长按选中后手动复制')
  }
  try { window.getSelection()?.removeAllRanges() } catch (_) { /* 清掉系统选中柄 */ }
}

// 正文片段点击：查词由 selectionchange（长按选中）无条件触发，与这里分开；
// 笔记模式开且该句定位到某张笔记卡片（含红线/无批注片段）→ 弹对应笔记卡片；
// 否则有批注内容照旧弹批注详情，无内容则收起。
function toggleNoteMode() {
  noteMode.value = !noteMode.value
  if (noteMode.value) activeTab.value = 'body' // 开启后回到正文即可点句子弹笔记卡片
}

function onSegClick(seg) {
  // 正在长按选词（有非空选区）时不弹笔记卡片，避免与查词卡片干涉
  try {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim()) return
  } catch (_) { /* 忽略选区读取异常 */ }
  if (noteMode.value && seg.noteIndex >= 0) {
    openMarkedCard(seg.noteIndex)
    return
  }
  activeNote.value = seg.note || null
}

// ===== 朗读：按段取本地音频逐段播放，word boundary 驱动逐词高亮 =====
function clearWordTimer() {
  if (wordTimerId) { clearInterval(wordTimerId); wordTimerId = 0 }
}

function stopReading() {
  playToken++
  releaseAudioPlayer()
  isPlaying.value = false
  setNativeReadingActive(false)
  playingPara.value = -1
  currentWord.value = ''
  readingRange.value = null
  subtitleText.value = { english: '', chinese: '' }
  currentLocatedWords = []
  currentSentences = []
  lastWordIdx = -1
  clearWordTimer()
}

// 按句末标点把当前段切成句子及起始时间（供逐句前后跳转 seek）
function sentenceTimes(text, locatedWords) {
  const out = []
  const re = /[.!?。！？]+["'”’]?\s*/g
  let start = 0
  let m
  while ((m = re.exec(text)) !== null) {
    const end = m.index + m[0].length
    if (end < text.length) out.push(start)
    start = end
  }
  if (start < text.length) out.push(start)
  return out.map((s) => {
    const w = locatedWords.find((x) => x.start >= s)
    return w ? w.timeMs : null
  }).filter((t) => t != null)
}

// 与网页 ArticleReader.scrollReadingWord 对齐：当前词已在可视区内（留 24px 边距）不动，
// 滚出视野才把它居中（behavior:auto 瞬时到位，避免逐词滚动造成画面跳动）。
function scrollReadingWord() {
  if (activeTab.value !== 'body') return
  nextTick(() => {
    const scroller = readerScrollEl.value
    const target = scroller?.querySelector('.reading-current')
    if (!scroller || !target) return
    const sr = scroller.getBoundingClientRect()
    const er = target.getBoundingClientRect()
    const margin = 24
    if (er.top >= sr.top + margin && er.bottom <= sr.bottom - margin) return
    const top = scroller.scrollTop + (er.top - sr.top) - scroller.clientHeight / 2 + er.height / 2
    scroller.scrollTo({ top: Math.max(0, top), behavior: 'auto' })
  })
}

// 与网页 useReadAloud.tick 同源：Edge WordBoundary offset 单调不减，
// 找最后一个已开始的词（+40ms 提前点亮，观感更跟音频），高亮持续到下一词，词间不闪断。
function updateWordHighlight() {
  if (!audio) return
  const t = audio.currentTime * 1000
  const words = currentLocatedWords
  let idx = -1
  for (let k = 0; k < words.length; k++) {
    if (words[k].timeMs <= t + 40) idx = k
    else break
  }
  if (idx < 0 || idx === lastWordIdx) return
  lastWordIdx = idx
  const w = words[idx]
  currentWord.value = w.text || ''
  readingRange.value = { start: w.start, end: w.end }
  scrollReadingWord()
  // 双语字幕：与网页 syncReadSubtitle 一致，当前朗读词落在哪条笔记句区间就显示该句英中，否则留空
  if (!subtitleEnabled.value) {
    subtitleText.value = { english: '', chinese: '' }
    return
  }
  const hit = (noteAnchors.value.get(playingPara.value) || []).find(
    (s) => s.start <= w.start && w.start < s.end
  )
  const n = hit ? notes.value[hit.noteIndex] : null
  subtitleText.value = n
    ? { english: n.english || '', chinese: n.chinese || '' }
    : { english: '', chinese: '' }
}

// audio.play() 在 Android WebView 首次播放时偶发 Promise 永久挂起（无 error 回调、界面卡在播放条），
// 这里统一起播：成功后才开原生保活与逐词高亮；超过 4s 未 settle 则重建 Audio 重试一次。
function startAudioPlayback(player, token, fallbackIdx, retryOnStall = true) {
  clearPlayWatchdog()
  // 起播同步栈内即申请原生保活 + 启动续播看门狗，不等待 play() Promise
  // （息屏时 Promise 可能未 resolve，但音频仍在播）
  setNativeReadingActive(true)
  let settled = false
  const onPlaying = () => {
    if (token !== playToken || audio !== player) return
    settled = true
    clearPlayWatchdog()
    isPlaying.value = true
    clearWordTimer()
    lastWordIdx = -1
    wordTimerId = setInterval(updateWordHighlight, 50)
  }
  const onFail = (e) => {
    if (token !== playToken || audio !== player) return
    clearPlayWatchdog()
    showToast('朗读失败：' + (e?.message || '音频无法播放'))
    stopReading()
  }
  let p
  try { p = player.play() } catch (e) { onFail(e); return }
  if (p && typeof p.then === 'function') p.then(onPlaying).catch(onFail)
  else onPlaying()
  playWatchdog = setTimeout(() => {
    if (token !== playToken || audio !== player || settled || isPlaying.value) return
    if (retryOnStall) playParagraph(fallbackIdx, 0, false)
    else { showToast('音频启动超时，请重试或重新下载音频'); stopReading() }
  }, 4000)
}

// 按文章循环朗读：到末段后从第一段重新开始；缺音频段自动跳过，整篇都没有则停下提示下载
async function playParagraph(pIdx, missTries = 0, retryOnStall = true) {
  const len = paraList.value.length
  if (!len) { stopReading(); return }
  const idx = ((pIdx % len) + len) % len
  const cached = getCachedAudio(idx)
  let blobUrl = cached?.blobUrl || ''
  let words = cached?.words || []
  if (!blobUrl) {
    if (cached === null) {
      if (missTries + 1 >= len) {
        stopReading()
        showToast('本文音频未下载，点右上角音频按钮查看并下载')
        return
      }
      return playParagraph(idx + 1, missTries + 1, retryOnStall)
    }
    const key = await readTtsKey(normalizeTtsText(paraList.value[idx]))
    const payload = await getAudio(key)
    if (!payload?.audio) {
      setCachedAudio(idx, null)
      if (missTries + 1 >= len) {
        stopReading()
        showToast('本文音频未下载，点右上角音频按钮查看并下载')
        return
      }
      return playParagraph(idx + 1, missTries + 1, retryOnStall)
    }
    blobUrl = URL.createObjectURL(base64ToBlob(payload.audio, 'audio/mpeg'))
    words = payload.words || []
    setCachedAudio(idx, { key, blobUrl, words })
  }
  playingPara.value = idx
  syncPrefetchWindow(idx) // 滚动窗口模式随播放进度释放窗口外内存、补齐后续段落
  releaseAudioPlayer()
  const token = ++playToken
  audio = newAudioPlayer(blobUrl)

  // 双语字幕由 updateWordHighlight() 逐词按笔记句区间更新（与网页 syncReadSubtitle 一致），换段先清空
  subtitleText.value = { english: '', chinese: '' }

  // 逐词高亮：与网页同源的 WordBoundary 时间戳 → 正文字符区间
  currentLocatedWords = locateTtsWords(words, paraList.value[idx])
  currentSentences = sentenceTimes(paraList.value[idx], currentLocatedWords)
  clearWordTimer()
  lastWordIdx = -1
  readingRange.value = null // 换段先清掉上一段的逐词高亮

  startAudioPlayback(audio, token, idx, retryOnStall)
}

function handleAudioEnded() {
  // releaseAudioPlayer()/stopReading() 已把 onended 置空，能触发即代表当前 audio 仍在播；
  // 不依赖 isPlaying（息屏时 play() Promise 可能未 resolve 导致它为 false）
  if (audio && playingPara.value >= 0) playParagraph(playingPara.value + 1)
}

// APK 原生看门狗定时调用：息屏后 WebView 的 onended / 定时器可能被冻结，
// 由原生 Handler 唤醒本函数补切下一段；playParagraph 取模保证末段后回第一段循环。
function onNativePlaybackTick() {
  const a = audio
  if (!a || playingPara.value < 0) return false
  if (a.ended || (a.duration > 0 && a.currentTime >= a.duration - 0.25)) {
    playParagraph(playingPara.value + 1)
  }
  return true
}

function toggleReading() {
  if (isPlaying.value && audio) {
    audio.pause()
    isPlaying.value = false
    setNativeReadingActive(false)
    clearWordTimer()
  } else if (playingPara.value >= 0 && audio) {
    startAudioPlayback(audio, ++playToken, playingPara.value)
  } else {
    // 先在点击同步栈内让 APK 申请音频焦点，再同步起播（命中首段预取时无 IndexedDB 等待）
    try { window.NativeBridge?.prepareAudioFocus?.() } catch (_) { /* 桌面预览无 Bridge */ }
    playParagraph(0)
  }
}

// 按文章并发在线合成并缓存音频（已缓存段自动跳过），带进度与逐段状态刷新
async function downloadCurrentAudio() {
  if (ttsDownloading.value) return
  if (!paraList.value.length) return
  if (audioReady.value) { showToast('本文音频已缓存，可直接朗读'); return }
  const articleId = readerArticle.value?.id
  const paragraphs = paraList.value
  const stillCurrent = () => readerArticle.value?.id === articleId && view.value === 'reader'
  ttsDownloading.value = true
  ttsCancel.value = false
  activeAudioIndices.value = []
  ttsProgress.value = { done: 0, total: paragraphs.length }
  showToast('开始并发下载音频 0/' + paragraphs.length)
  startAudioStatusTimer()
  const res = await downloadArticleAudio(
    paragraphs,
    (done, total) => {
      if (!stillCurrent()) return
      ttsProgress.value = { done, total }; showToast(`下载音频 ${done}/${total}`, 1200)
    },
    () => ttsCancel.value || !stillCurrent(),
    undefined,
    (indices) => { if (stillCurrent()) activeAudioIndices.value = indices },
  )
  ttsDownloading.value = false
  ttsCancel.value = false
  activeAudioIndices.value = []
  stopAudioStatusTimer()
  if (!stillCurrent()) return // 已切文章 / 退出阅读页：不再刷新面板或重建旧文章预热
  await refreshAudioStatus()
  // 补齐音频后重建内存预热，清掉此前「无音频」占位并纳入新下载段
  clearAudioPrefetch()
  prefetchArticleAudio()
  if (res.error) showToast('音频下载失败：' + res.error, 3500)
  else if (res.cancelled) showToast('已停止音频下载')
  else showToast('音频下载完成，可离线朗读')
}

function stopCurrentAudioDownload() {
  if (!ttsDownloading.value) return
  ttsCancel.value = true
  showToast('正在停止音频下载…')
}

// 逐段跳转（控制条最外层两个按钮）
function prevParagraph() { playParagraph(playingPara.value - 1) }
function nextParagraph() { playParagraph(playingPara.value + 1) }

// 逐句跳转（控制条靠近暂停键的两个按钮）：以当前句为基准跳到前/后一句句首，越界则切段
function seekSentence(delta) {
  const pIdx = playingPara.value
  if (pIdx < 0 || !audio) return
  const ms = audio.currentTime * 1000
  const times = currentSentences
  if (!times.length) {
    if (delta > 0) nextParagraph()
    else prevParagraph()
    return
  }
  // 与 updateWordHighlight 的 +40ms 容差对齐，最后一个已开始的句子即「当前句」；
  // 上一句须跳到当前句之前那一句，不能只把当前句从头再播一遍
  let cur = -1
  for (let i = 0; i < times.length; i++) {
    if (times[i] <= ms + 40) cur = i
    else break
  }
  const target = delta > 0 ? times[cur + 1] : cur > 0 ? times[cur - 1] : null
  if (target != null) {
    audio.currentTime = target / 1000
    updateWordHighlight()
  } else if (delta > 0) nextParagraph()
  else prevParagraph()
}
function prevSentence() { seekSentence(-1) }
function nextSentence() { seekSentence(1) }

// 定位按钮：把当前朗读高亮提到正文可视区中间
function locateReading() {
  const el = readerScrollEl.value
  if (!el) return
  activeTab.value = 'body'
  nextTick(() => {
    const target = el.querySelector('.reading-current') || el.querySelector('.para-playing')
    if (!target) return
    const box = el.getBoundingClientRect()
    const rect = target.getBoundingClientRect()
    const top = el.scrollTop + (rect.top - box.top) - el.clientHeight / 2 + rect.height / 2
    el.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  })
}

function base64ToBlob(b64, type) {
  const bin = atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type })
}

function requestSync() {
  if (window.NativeBridge?.requestSync) window.NativeBridge.requestSync()
}

// ===== 手机 → 电脑回传：扫码拿到电脑端范围地址，上报本机 IndexedDB edits =====
const uploadBusy = ref(false)
let uploadCallbackSeq = 0
function requestUploadScan() {
  if (window.NativeBridge?.requestUploadScan) window.NativeBridge.requestUploadScan()
  else showToast('请在手机 APK 中使用回传功能')
}
async function handleMobileUploadReady(url) {
  if (uploadBusy.value) { showToast('正在回传，请稍候'); return }
  let uploadTimer = 0
  let u
  try { u = new URL(url) } catch (_) { showToast('回传地址无效'); return }
  const scope = u.searchParams.get('scope')
  const articleId = u.searchParams.get('articleId')
  const folderId = u.searchParams.get('folderId')
  if (scope !== 'article' && scope !== 'folder') {
    showToast('回传范围无效，仅支持单篇或单文件夹')
    return
  }
  try {
    const all = await getAllArticleEdits()
    const b = bundle.value || (await loadBundle())
    const allowed = scope === 'article'
      ? new Set(articleId ? [articleId] : [])
      : (folderId ? collectFolderArticleIds(b, folderId) : new Set())
    const edits = all.filter((e) => allowed.has(e.articleId))
    if (!edits.length) {
      showToast('所选范围内没有待回传的收藏 / 重点修改')
      return
    }
    if (!window.NativeBridge?.postJson) {
      showToast('当前 APK 不支持回传，请更新版本')
      return
    }
    const payload = {
      scope,
      articleId: scope === 'article' ? articleId : undefined,
      folderId: scope === 'folder' ? folderId : undefined,
      edits,
    }
    const callbackId = 'u' + (++uploadCallbackSeq)
    uploadBusy.value = true
    showToast('正在回传…')
    // H5 侧 15s 兜底（与原生 postJson 的 15s 总超时一致），防止桥接回调丢失时按钮一直转圈
    uploadTimer = setTimeout(() => {
      delete window.__mobileUploadCb
      uploadBusy.value = false
      showToast('回传超时（15s），请检查同一 WiFi 与 5173 端口')
    }, 15000)
    window.__mobileUploadCb = (id, res) => {
      if (String(id) !== callbackId) return
      clearTimeout(uploadTimer)
      delete window.__mobileUploadCb
      uploadBusy.value = false
      if (res && res.ok) {
        applyUploadedEdits(edits).then((next) => {
          bundle.value = next
          articleEdits.value = { favoriteAdd: [], favoriteDel: [], marks: {} }
          if (readerArticle.value) {
            readerArticle.value = (next.articles || []).find((a) => a.id === readerArticle.value.id) || readerArticle.value
          }
          showToast(`已回传 ${res.data?.count || edits.length} 篇的收藏与重点`)
        }).catch(() => showToast('回传成功，但刷新本机状态失败'))
      } else {
        showToast('回传失败：' + (res?.message || res?.error || '请检查同一 WiFi 与 5173 端口'))
      }
    }
    window.NativeBridge.postJson(url, JSON.stringify(payload), callbackId)
  } catch (e) {
    clearTimeout(uploadTimer)
    uploadBusy.value = false
    delete window.__mobileUploadCb
    showToast('回传失败：' + (e.message || '未知错误'))
  }
}
</script>

<template>
  <div ref="appEl" class="app mobile-app" :class="fontKey">
    <!-- 共用扫码方框：四角取景框不变，内部箭头区分「下载到手机 ↓」与「回传电脑 ↑」 -->
    <svg class="svg-sprite" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <symbol id="mobile-scan-frame" viewBox="0 0 1024 1024">
        <path d="M832.032253 928.016126 639.892491 928.016126c-17.717453 0-31.994625-14.277171-31.994625-31.994625s14.277171-31.994625 31.994625-31.994625l191.967747 0c17.717453 0 31.994625-14.277171 31.994625-31.994625l0-159.973123c0-17.717453 14.277171-31.994625 31.994625-31.994625s31.994625 14.277171 31.994625 31.994625l0 159.973123C928.016126 884.840585 884.840585 928.016126 832.032253 928.016126z" fill="#575B66" p-id="1730"></path>
        <path d="M351.94087 928.016126l-159.973123 0c-52.980346 0-95.983874-43.003528-95.983874-95.983874l0-159.973123c0-17.717453 14.277171-31.994625 31.994625-31.994625S159.973123 654.341676 159.973123 672.05913l0 159.973123c0 17.717453 14.449185 31.994625 31.994625 31.994625l159.973123 0c17.717453 0 31.994625 14.277171 31.994625 31.994625C383.935495 913.738955 369.658324 928.016126 351.94087 928.016126z" fill="#575B66" p-id="1731"></path>
        <path d="M127.978498 383.935495c-17.717453 0-31.994625-14.277171-31.994625-31.994625l0-159.973123c0-52.980346 43.003528-95.983874 95.983874-95.983874l159.973123 0c17.717453 0 31.994625 14.277171 31.994625 31.994625S369.658324 159.973123 351.94087 159.973123l-159.973123 0c-17.545439 0-31.994625 14.449185-31.994625 31.994625l0 159.973123C159.973123 369.658324 145.695952 383.935495 127.978498 383.935495z" fill="#575B66" p-id="1732"></path>
        <path d="M896.021502 383.935495c-17.717453 0-31.994625-14.277171-31.994625-31.994625l0-159.973123c0-17.545439-14.277171-31.994625-31.994625-31.994625L639.892491 159.973123c-17.717453 0-31.994625-14.277171-31.994625-31.994625s14.277171-31.994625 31.994625-31.994625l191.967747 0c52.980346 0 95.983874 43.003528 95.983874 95.983874l0 159.973123C928.016126 369.658324 913.738955 383.935495 896.021502 383.935495z" fill="#575B66" p-id="1733"></path>
      </symbol>
    </svg>
    <!-- ===== 加载 / 未导入引导页 ===== -->
    <div v-if="loading" class="center-state">正在读取本地数据…</div>
    <div v-else-if="error" class="center-state welcome-state">
      <img class="welcome-icon" :src="appIcon" alt="语言学习" />
      <div class="welcome-title">还没有导入学习资料</div>
      <div class="welcome-desc">
        {{ error.includes('不完整') ? error : '扫描电脑端的同步二维码，把文章、批注与笔记导入到本机（勾选同步音频时含朗读音频），之后即可离线阅读。' }}
      </div>
      <button class="primary-btn welcome-btn" @click="requestSync">
        <svg class="welcome-scan-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M3 12h18" /></svg>
        扫码同步
      </button>
      <div class="welcome-tip">需与电脑连接同一 WiFi · 首次请放行 5173 端口</div>
    </div>

    <!-- ===== 首页：文件夹 + 文章列表 ===== -->
    <template v-else-if="view === 'home'">
      <header class="topbar">
        <span class="brand">📚 语言学习</span>
        <button class="icon-btn scan-btn" title="扫码同步" @click="requestSync">
          <svg class="icon" viewBox="0 0 1024 1024"><use href="#mobile-scan-frame" /><path d="M512 320v384M352 560l160 160 160-160" fill="none" stroke="#575B66" stroke-width="72" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button class="icon-btn upload-btn" title="扫码回传收藏与重点到电脑" :disabled="uploadBusy" @click="requestUploadScan"><svg class="icon" viewBox="0 0 1024 1024"><use href="#mobile-scan-frame" /><path d="M512 704V320M352 464l160-160 160 160" fill="none" stroke="#575B66" stroke-width="72" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </header>

      <div class="search-wrap">
        <input v-model="searchQuery" class="search-input" placeholder="全库查找文章（标题 / 正文）" />
        <button v-if="searchQuery" class="clear-btn" @click="searchQuery = ''">✕</button>
      </div>

      <div v-if="cleanQuery" class="list">
        <div class="section-title">找到 {{ searchResults.length }} 篇</div>
        <div v-for="a in searchResults" :key="a.id" class="search-result" @click="openArticle(a)">
          <div class="search-result-title">
            <span class="search-result-name">{{ a.title }}</span>
            <span v-if="a.matchInTitle" class="search-tag">标题</span>
          </div>
          <div v-if="a.snippetParts.length" class="search-result-snippet">
            <span v-for="(part, pi) in a.snippetParts" :key="pi" :class="{ 'search-hit': part.hit }">{{ part.text }}</span>
          </div>
          <div class="article-sub">
            {{ articleWordCount(a.content) }} 词
            <span v-if="favoriteIds.has(a.id)" class="fav-tag">⭐ 已收藏</span>
          </div>
        </div>
      </div>

      <div v-else ref="homeListEl" class="list" @scroll="onHomeListScroll">
        <div class="breadcrumb">
          <span @click="openFolder('root')">根目录</span>
          <template v-for="(b, i) in breadcrumbs" :key="b.id">
            <span class="sep">›</span>
            <span :class="{ cur: i === breadcrumbs.length - 1 }" @click="openFolder(b.id)">{{ b.name }}</span>
          </template>
        </div>

        <div v-if="folders.length" class="folder-grid">
          <div v-for="f in folders" :key="f.id" class="folder-item" @click="openFolder(f.id)">
            <span class="folder-icon">📁</span>
            <span class="folder-name">{{ f.name }}</span>
          </div>
        </div>

        <div v-for="a in articles" :key="a.id" class="article-item" @click="openArticle(a)">
          <div class="article-title">{{ normalizeQuotes(a.title) }}</div>
          <div class="article-sub">
            {{ articleWordCount(a.content) }} 词
            <span v-if="favoriteIds.has(a.id)" class="fav-tag">⭐ 已收藏</span>
          </div>
        </div>
        <div v-if="!folders.length && !articles.length" class="empty">此文件夹为空</div>
      </div>
    </template>

    <!-- ===== 阅读页 ===== -->
    <template v-else>
      <header class="topbar reader-topbar">
        <button class="icon-btn back-btn" title="返回" @click="goBack">
          <svg t="1798041528055" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="5323" width="200" height="200"><path d="M438.4 297.6c12.8 12.8 12.8 28.8 3.2 41.6l-3.2 3.2L300.8 480H800c19.2 0 32 12.8 32 32 0 16-12.8 28.8-28.8 32H300.8l137.6 137.6c12.8 12.8 12.8 28.8 3.2 41.6l-3.2 3.2c-12.8 12.8-28.8 12.8-41.6 3.2l-3.2-3.2-192-192-3.2-3.2-3.2-3.2-3.2-3.2V499.2l3.2-3.2 3.2-3.2 3.2-3.2 192-192c12.8-12.8 32-12.8 44.8 0z" fill="#221814" p-id="5324"></path></svg>
        </button>
        <button class="title-ellipsis title-folder-btn" title="查看本文件夹目录" @click="openFolderDrawer">
          <span class="title-text">{{ readerArticle?.title }}</span>
        </button>
        <div class="reader-actions">
          <button
            class="icon-btn dl-audio-btn"
            :class="{ busy: ttsDownloading, ready: audioReady }"
            :title="ttsDownloading ? `下载音频 ${ttsProgress.done}/${ttsProgress.total}` : (audioReady ? '音频已就绪，查看音频情况' : '查看音频情况 / 在线下载')"
            @click="openAudioPanel"
          >
            <svg class="icon" viewBox="0 0 1024 1024" width="200" height="200"><path d="M512 64a448 448 0 1 0 0 896 448 448 0 0 0 0-896z m0 64a384 384 0 1 1 0 768 384 384 0 0 1 0-768z m0 128a32 32 0 0 1 32 32v256h128a32 32 0 0 1 0 64H480a32 32 0 0 1-32-32V288a32 32 0 0 1 32-32z m-160 384h320a32 32 0 0 1 0 64H352a32 32 0 0 1 0-64z" fill="currentColor"/></svg>
          </button>
          <button class="icon-btn reading-btn" :class="{ playing: isPlaying }" title="朗读" @click="toggleReading">
          <svg t="1798037609346" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="9803" width="200" height="200"><path d="M211.456 317.253818l227.746909-215.831273a68.375273 68.375273 0 0 1 93.509818 21.317819 66.373818 66.373818 0 0 1 10.333091 35.514181v707.723637a67.444364 67.444364 0 0 1-67.863273 67.025454 68.561455 68.561455 0 0 1-35.979636-10.193454l-227.746909-216.110546H133.911273a94.440727 94.440727 0 0 1-94.999273-93.835636V411.089455a94.440727 94.440727 0 0 1 94.999273-93.835637z m33.233455 74.472727a41.146182 41.146182 0 0 1-21.597091 6.097455H133.911273a13.498182 13.498182 0 0 0-13.591273 13.405091v201.774545a13.498182 13.498182 0 0 0 13.591273 13.405091h89.181091a41.146182 41.146182 0 0 1 21.597091 6.097455l216.901818 209.128727V182.411636z m565.154909 524.474182a41.099636 41.099636 0 0 1-57.576728-0.977454 39.842909 39.842909 0 0 1 0.977455-56.878546 473.972364 473.972364 0 0 0 0-692.782545 39.842909 39.842909 0 0 1-0.977455-56.878546 41.099636 41.099636 0 0 1 57.576728-0.977454 553.890909 553.890909 0 0 1 0 808.448m-136.052364-160.581818a41.099636 41.099636 0 0 1-57.716364-1.303273 39.889455 39.889455 0 0 1 1.582546-56.832 249.669818 249.669818 0 0 0 0-370.548364 39.889455 39.889455 0 0 1-1.582546-57.018182 41.099636 41.099636 0 0 1 57.576728-1.536 329.402182 329.402182 0 0 1 0 487.33091z" fill="#707070" p-id="9804"></path></svg>
        </button>
        <button class="icon-btn settings-btn" title="设置" @click="showSettings = true">
          <svg t="1798037936330" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="11242" width="200" height="200"><path d="M463.36 149.211l-21.504 3.146-7.607 1.901a57.417 57.417 0 0 0-39.497 43.667l-8.923 45.348-0.659 0.366a316.312 316.312 0 0 0-52.15 28.599l-1.39 0.95-47.836-16.09a59.465 59.465 0 0 0-57.417 10.97l-6.729 6.803a362.277 362.277 0 0 0-61.806 95.378l-8.045 19.749-2.195 7.607a56.32 56.32 0 0 0 19.749 55.734l37.595 30.428-1.024 11.995a287.525 287.525 0 0 0-0.439 16.238l0.44 16.238 1.023 11.922-37.449 30.354a56.247 56.247 0 0 0-19.822 56.028l2.926 9.289c13.532 35.767 32.476 68.754 56.466 98.523l13.898 16.311 5.558 5.34c15.58 13.165 37.303 17.48 57.052 10.971l48.128-16.238 1.39 1.024c16.457 11.191 33.938 20.773 52.662 28.819l8.997 45.568c4.023 20.845 19.53 37.302 39.497 43.593l9.728 2.194a405.211 405.211 0 0 0 113.591 3.218l24.65-3.584 7.68-1.828a57.417 57.417 0 0 0 39.496-43.667l8.777-45.129 0.732-0.292a313.576 313.576 0 0 0 52.663-28.745l1.243-1.098 47.543 16.092c19.895 6.583 41.765 2.34 57.344-10.972l6.875-6.948c25.82-28.818 46.52-60.855 61.733-95.378l8.046-19.749 2.267-7.534a56.32 56.32 0 0 0-19.748-55.588l-37.01-29.989 1.096-12.507c0.293-5.413 0.44-10.825 0.44-16.238l-0.44-16.238-1.097-12.58 36.864-29.843a56.247 56.247 0 0 0 19.749-55.954l-2.853-9.362a358.107 358.107 0 0 0-56.466-98.45l-13.97-16.311-5.56-5.34a59.538 59.538 0 0 0-57.05-10.971l-47.69 16.018-1.463-1.024a312.832 312.832 0 0 0-34.377-20.26l-18.87-8.778-8.778-45.129a57.71 57.71 0 0 0-47.104-45.495l-2.12-0.365a407.918 407.918 0 0 0-116.737-2.78z m86.674 65.683l15.287 2.194 14.702 75.19 17.847 6.364a246.155 246.155 0 0 1 68.973 37.669l14.044 10.971 76.068-25.6 10.021 11.703c14.994 19.017 27.575 39.497 37.376 61.367l4.827 11.557-60.854 49.298 3.291 19.163a219.721 219.721 0 0 1 0 74.533l-3.291 19.236 60.708 49.152-4.754 11.703a293.157 293.157 0 0 1-37.376 61.22l-9.948 11.63-76.068-25.6-14.117 11.045c-20.626 16.092-43.74 28.745-68.9 37.669l-17.847 6.363-14.702 75.191 3.292-0.439a337.335 337.335 0 0 1-56.54 4.754l-19.017-0.512a339.017 339.017 0 0 1-19.017-1.609l-15.36-2.267-14.629-75.41-17.92-6.364a244.81 244.81 0 0 1-68.315-37.522l-14.117-10.972-76.58 25.747-9.948-11.776a292.498 292.498 0 0 1-37.376-61.294l-4.9-11.703 61.586-49.664-3.365-19.236a212.992 212.992 0 0 1 0-73.363l3.365-19.236-61.586-49.737 4.9-11.703c9.801-21.65 22.382-42.204 37.45-61.22l9.874-11.85 76.58 25.82 14.117-10.972c20.553-15.945 43.593-28.526 68.388-37.522l17.774-6.29 14.775-75.484-3.291 0.512a340.7 340.7 0 0 1 94.573-2.633z" p-id="11243"></path><path d="M512 365.714a146.286 146.286 0 1 1 0 292.572 146.286 146.286 0 0 1 0-292.572z m0 48.787a97.5 97.5 0 1 0 0 194.998 97.5 97.5 0 0 0 0-194.998z" p-id="11244"></path></svg>
        </button>
        </div>
      </header>

      <!-- 正文 -->
      <div ref="readerScrollEl" v-show="activeTab === 'body'" class="reader-scroll" @scroll="onReaderScroll">
        <svg
          v-show="activeTab === 'body'"
          ref="redOverlayEl"
          class="redline-overlay"
          :width="redOverlayWidth"
          :height="redOverlayHeight"
          xmlns="http://www.w3.org/2000/svg"
        >
          <g v-for="item in renderedRedLines" :key="item.key">
            <rect
              :x="item.bgX"
              :y="item.bgY"
              :width="item.bgW"
              :height="item.bgH"
              :fill="RED_WAVY_BG"
              pointer-events="none"
            />
            <path
              :d="item.d"
              fill="none"
              :stroke="RED_WAVY_COLOR"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              pointer-events="none"
            />
          </g>
        </svg>
        <div
          v-for="(p, pIdx) in paragraphs"
          :key="pIdx"
          class="para"
          :class="{ 'para-read': readParagraphs.has(pIdx), 'para-playing': playingPara === pIdx, 'para-numbered': paragraphIsNumbered[pIdx] }"
          :style="{ fontSize: fontSize + 'px' }"
        >
          <template v-for="seg in segsOf(pIdx, p)" :key="seg.key">
            <span
              v-if="seg.anns.length || seg.red"
              class="annot-span"
              :class="{
                'red-line': seg.red,
                'annot-highlight': seg.types.includes('highlight'),
                'annot-underline': seg.types.includes('underline'),
                'reading-current': seg.reading,
                'note-hit': noteMode && seg.noteIndex >= 0,
                'favorite-bold': seg.favorite,
              }"
              :style="annotStyle(seg.anns, seg.red)"
              @click="onSegClick(seg)"
            >{{ seg.text }}</span>
            <span
              v-else-if="seg.noteIndex >= 0"
              class="note-anchor"
              :class="{ 'reading-current': seg.reading, 'note-hit': noteMode, 'favorite-bold': seg.favorite }"
              @click="onSegClick(seg)"
            >{{ seg.text }}</span>
            <span v-else :class="{ 'reading-current': seg.reading, 'favorite-bold': seg.favorite }" @click="onSegClick(seg)">{{ seg.text }}</span>
          </template>
        </div>
      </div>

      <!-- 收藏（网页「收藏」面板：顶部三标签 批注 / 重点 / 句子，只读，左右滑动切换子标签） -->
      <div v-show="activeTab === 'marked'" class="marked-panel">
        <div class="marked-tabs">
          <button :class="{ active: markedView === 'annotations' }" @click="markedView = 'annotations'">
            批注（{{ markedPanel.annotationItems.length }}）
          </button>
          <button :class="{ active: markedView === 'vocab' }" @click="markedView = 'vocab'">
            重点（{{ markedPanel.markedItems.length }}）
          </button>
          <button :class="{ active: markedView === 'favorites' }" @click="markedView = 'favorites'">
            句子（{{ markedPanel.favoriteList.length }}）
          </button>
        </div>
        <div class="notes-scroll">
          <template v-if="markedView === 'annotations'">
            <div v-if="markedPanel.annotationItems.length" class="annot-columns">
              <div v-for="(col, ci) in annotationColumns" :key="ci" class="annot-column">
                <div v-for="a in col" :key="a.id" class="annot-fold">
                  <button
                    class="annot-fold-head"
                    :class="{ 'has-note': !!a.note }"
                    @click="activeNote = a.note || null"
                  >
                    <span class="annot-fold-text">
                      <span class="annot-span" :class="annotClasses([a])" :style="annotStyle([a])">{{ a.text || '' }}</span>
                    </span>
                  </button>
                </div>
              </div>
            </div>
            <div v-if="!markedPanel.annotationItems.length" class="empty">暂无批注</div>
          </template>
          <template v-else-if="markedView === 'vocab'">
            <div v-if="markedPanel.markedItems.length" class="marked-list">
              <div
                v-for="m in markedPanel.markedItems"
                :key="m.key"
                class="marked-item"
                @click="openMarkedCard(m.noteIndex)"
              >
                <span class="marked-badge">{{ m.noteIndex + 1 }}</span>
                <span class="marked-text">{{ m.vocab }}</span>
              </div>
            </div>
            <div v-else class="empty">暂无重点词汇</div>
          </template>
          <template v-else>
            <div v-for="(f, i) in markedPanel.favoriteList" :key="'f' + i" class="note-card">
              <div class="note-en">{{ f.english }}</div>
              <div v-if="f.chinese" class="note-zh">{{ f.chinese }}</div>
            </div>
            <div v-if="!markedPanel.favoriteList.length" class="empty">暂无收藏句子</div>
          </template>
        </div>
      </div>

      <!-- 朗读控制条：最外层逐段跳转，靠近暂停键逐句跳转 -->
      <div v-if="playingPara >= 0" class="player-bar">
        <button class="play-btn" title="上一段" @click="prevParagraph">⏮</button>
        <button class="play-btn" title="上一句" @click="prevSentence">‹</button>
        <button class="play-btn" title="播放/暂停" @click="toggleReading">{{ isPlaying ? '⏸' : '▶' }}</button>
        <button class="play-btn" title="下一句" @click="nextSentence">›</button>
        <button class="play-btn" title="下一段" @click="nextParagraph">⏭</button>
        <button class="play-btn locate-btn" title="定位到朗读位置" @click="locateReading">
          <svg t="1798036327505" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="6918" width="200" height="200"><path d="M512 512m-80 0a80 80 0 1 0 160 0 80 80 0 1 0-160 0Z" p-id="6919"></path><path d="M960 480h-33.632C910.752 276.16 747.84 113.248 544 97.632V64a32 32 0 1 0-64 0v33.632C276.16 113.248 113.248 276.16 97.632 480H64a32 32 0 0 0 0 64h33.632C113.248 747.84 276.16 910.752 480 926.368V960a32 32 0 1 0 64 0v-33.632C747.84 910.752 910.752 747.84 926.368 544H960a32 32 0 1 0 0-64zM544 862.368V800a32 32 0 1 0-64 0v62.368C311.424 847.104 176.896 712.576 161.632 544H224a32 32 0 1 0 0-64H161.632C176.896 311.424 311.424 176.896 480 161.632V224a32 32 0 0 0 64 0V161.632c168.576 15.296 303.104 149.792 318.368 318.368H800a32 32 0 1 0 0 64h62.368c-15.264 168.576-149.792 303.104-318.368 318.368z" p-id="6920"></path></svg>
        </button>
        <span class="player-info">第 {{ playingPara + 1 }} / {{ paraList.length }} 段</span>
        <button class="play-btn" title="停止" @click="stopReading">✕</button>
      </div>

      <!-- 双语字幕：仅在有英/中内容时显示黑底，避免无笔记句区间或加载间隙露出空黑幕 -->
      <div v-if="playingPara >= 0 && subtitleEnabled && (subtitleText.english || subtitleText.chinese)" class="subtitle">
        <div class="sub-en">{{ subtitleText.english }}</div>
        <div v-if="subtitleText.chinese" class="sub-zh">{{ subtitleText.chinese }}</div>
      </div>

      <!-- 底部标签栏 -->
      <nav class="bottom-nav">
        <button :class="{ active: activeTab === 'body' }" @click="activeTab = 'body'">正文</button>
        <button
          class="note-mode-btn"
          :class="{ active: noteMode }"
          :title="noteMode ? '关闭：点句子不再弹笔记卡片' : '开启：点正文句子弹出对应笔记卡片'"
          @click="toggleNoteMode"
        >笔记<span class="toggle-btn" :class="{ on: noteMode }"></span></button>
        <button :class="{ active: activeTab === 'marked' }" @click="activeTab = 'marked'">收藏</button>
      </nav>

      <!-- 阅读页常驻查词悬浮按钮：浮动可拖拽（坐标记忆到 localStorage），层级置于所有弹层之上；
           不干扰正文选词，有选中则查选中、无选中则打开手动查词卡 -->
      <button
        class="lookup-tool"
        :style="{ left: lookupToolPos.left + 'px', top: lookupToolPos.top + 'px' }"
        @touchstart.stop="onLookupToolTouchStart"
        @touchmove.stop="onLookupToolTouchMove"
        @touchend.stop="onLookupToolTouchEnd"
        @touchcancel.stop="onLookupToolTouchEnd"
        @mousedown.stop="onLookupToolMouseDown"
        @mouseup.stop="onLookupToolMouseUp"
        @click.stop="onLookupToolClick"
      >
        <svg class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" width="200" height="200"><path d="M446.112323 177.545051c137.567677 0.219798 252.612525 104.59798 266.162424 241.493333 13.562828 136.895354-78.778182 261.818182-213.617777 289.008485-134.852525 27.203232-268.386263-52.156768-308.945455-183.608889s25.018182-272.252121 151.738182-325.779394A267.235556 267.235556 0 0 1 446.112323 177.545051m0-62.060607c-182.794343 0-330.989899 148.195556-330.989899 330.989899s148.195556 330.989899 330.989899 330.989899 330.989899-148.195556 330.989899-330.989899-148.195556-330.989899-330.989899-330.989899z m431.321212 793.341415a30.849293 30.849293 0 0 1-21.94101-9.102223l-157.220202-157.220202c-11.752727-12.179394-11.584646-31.534545 0.37495-43.50707 11.972525-11.972525 31.327677-12.140606 43.494141-0.37495l157.220202 157.220202a31.036768 31.036768 0 0 1 6.723232 33.810101 31.004444 31.004444 0 0 1-28.651313 19.174142z" fill="currentColor"></path></svg>
        <span>查词</span>
      </button>

      <!-- 批注详情弹层：对齐网页 AnnotationCard 样式，点击卡片以外任意空白关闭 -->
      <div v-if="activeNote" class="note-modal" @click="activeNote = null">
        <div class="note-modal-card annot-modal-card" @click.stop>
          <div class="note-modal-body">{{ activeNote }}</div>
        </div>
      </div>

      <!-- 重点词汇 → 所属笔记卡片（底部弹层，最多占下半屏，超出可滚动；左右滑动切换上下张） -->
      <div v-if="activeMarkedNote" class="sheet-modal" @click.self="activeMarkedNoteIndex = -1">
        <div
          ref="noteSheetEl"
          class="sheet-card"
          @touchstart.passive="onNoteSheetTouchStart"
          @touchend.passive="onNoteSheetTouchEnd"
          @touchcancel.passive="onNoteSheetTouchCancel"
        >
          <div class="note-sheet-bar">
            <span>左右滑动切换笔记卡片</span>
            <div class="note-sheet-bar-right">
              <button
                type="button"
                class="note-fav-btn"
                :class="{ active: isNoteFavorited(activeMarkedNoteIndex) }"
                :title="isNoteFavorited(activeMarkedNoteIndex) ? '取消收藏' : '收藏该句'"
                @touchstart.stop
                @touchend.stop
                @click.stop="toggleNoteFavorite"
              >{{ isNoteFavorited(activeMarkedNoteIndex) ? '★' : '☆' }}</button>
              <span>{{ activeMarkedNoteIndex + 1 }} / {{ markedNoteCards.length }}</span>
            </div>
          </div>
          <div class="note-en" @click.capture="onNoteEnClick" @contextmenu.prevent>
            <template v-for="seg in englishSegs(activeMarkedNote.english)" :key="seg.key">
              <span
                v-if="seg.anns.length || seg.red"
                class="annot-span"
                :class="{
                  'red-line': seg.red,
                  'annot-highlight': seg.types.includes('highlight'),
                  'annot-underline': seg.types.includes('underline'),
                }"
                :style="annotStyle(seg.anns, seg.red)"
                @click="onNoteSheetAnnotClick(seg.note)"
              >{{ seg.text }}</span>
              <span v-else>{{ seg.text }}</span>
            </template>
          </div>
          <div class="note-zh">{{ activeMarkedNote.chinese }}</div>
          <div v-if="activeMarkedNote.vocabItems.length" class="vocab-list">
            <span
              v-for="(v, vi) in activeMarkedNote.vocabItems"
              :key="vi"
              class="vocab-item"
              :class="{ marked: isMarked(activeMarkedNoteIndex, v) }"
              title="双击标记 / 取消重点"
              @click="onVocabItemTap(activeMarkedNoteIndex, v)"
            >{{ v }}</span>
          </div>
        </div>
      </div>

      <!-- 选中查词顶部卡片（从上方滑入，可手动调整/查别的词；点音标发音，含释义/原型词/联想词） -->
      <div v-if="showWordCard" class="sheet-modal word-sheet-modal" @click.self="closeWordCard">
        <div class="sheet-card word-sheet">
          <div class="word-sheet-head">
            <input
              ref="wordInputRef"
              v-model="wordQuery"
              class="word-sheet-input"
              placeholder="输入要查的单词..."
              spellcheck="false"
              @input="onWordInput"
              @keydown.enter.prevent="doWordLookup()"
            />
            <button class="word-sheet-go" :disabled="wordLoading || !wordQuery.trim()" title="查词" @click="doWordLookup()">
              <svg class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="6648" width="200" height="200"><path d="M446.112323 177.545051c137.567677 0.219798 252.612525 104.59798 266.162424 241.493333 13.562828 136.895354-78.778182 261.818182-213.617777 289.008485-134.852525 27.203232-268.386263-52.156768-308.945455-183.608889s25.018182-272.252121 151.738182-325.779394A267.235556 267.235556 0 0 1 446.112323 177.545051m0-62.060607c-182.794343 0-330.989899 148.195556-330.989899 330.989899s148.195556 330.989899 330.989899 330.989899 330.989899-148.195556 330.989899-330.989899-148.195556-330.989899-330.989899-330.989899z m431.321212 793.341415a30.849293 30.849293 0 0 1-21.94101-9.102223l-157.220202-157.220202c-11.752727-12.179394-11.584646-31.534545 0.37495-43.50707 11.972525-11.972525 31.327677-12.140606 43.494141-0.37495l157.220202 157.220202a31.036768 31.036768 0 0 1 6.723232 33.810101 31.004444 31.004444 0 0 1-28.651313 19.174142z m0 0" p-id="6649"></path></svg>
            </button>
            <button class="word-sheet-close" @click="closeWordCard">✕</button>
          </div>

          <!-- 联想词：点选即查该词 -->
          <div v-if="wordSuggestions.length" class="word-suggest">
            <div
              v-for="(s, si) in wordSuggestions"
              :key="si"
              class="word-suggest-item"
              @click="pickWordSuggestion(s.entry)"
            >
              <span class="word-suggest-entry">{{ s.entry }}</span>
              <span class="word-suggest-explain">{{ s.explain }}</span>
            </div>
          </div>

          <!-- 联想词出现时收起下方释义，避免与联想列表互相干扰 -->
          <template v-if="!wordSuggestions.length">
            <div v-if="wordLoading" class="word-sheet-state">查询中...</div>
            <div v-else-if="wordResult.error" class="word-sheet-state word-sheet-error">
              <span>{{ wordResult.error }}</span>
              <button class="word-sheet-retry" @click="doWordLookup()">重试</button>
            </div>
            <div v-else-if="wordResult.word" class="word-sheet-body">
              <div v-if="!isLongQuery(wordQuery) && wordHasMainDef" class="word-entry">
                <div class="word-entry-word">{{ wordResult.word }}</div>
                <div v-if="wordResult.phonetic_uk || wordResult.phonetic_us" class="word-phonetic">
                  <span class="phone"><span v-if="wordResult.phonetic_uk" class="phone-hit" @click.stop="playWordPronunciation(wordResult.word, 'uk')">英 {{ wordResult.phonetic_uk }}</span></span>
                  <span class="phone"><span v-if="wordResult.phonetic_us" class="phone-hit" @click.stop="playWordPronunciation(wordResult.word, 'us')">美 {{ wordResult.phonetic_us }}</span></span>
                </div>
                <div v-if="wordResult.definitions?.length" class="word-defs">
                  <div v-for="(d, di) in wordResult.definitions" :key="di" class="word-def">
                    <span class="word-def-pos">{{ d.part_of_speech }}</span>
                    <span class="word-def-text">{{ d.translation }}</span>
                  </div>
                </div>
                <div v-else-if="wordResult.translation" class="word-translation">{{ wordResult.translation }}</div>
              </div>
              <div v-else-if="wordResult.translation" class="word-translation">{{ wordResult.translation }}</div>

              <div v-if="wordVisiblePrototypes.length" class="word-proto-section">
                <div class="word-proto-heading">原型词补充</div>
                <div v-for="(p, pi) in wordVisiblePrototypes" :key="pi" class="word-proto-item">
                  <div class="word-proto-word">{{ p.word }}</div>
                  <div v-if="p.phonetic_uk || p.phonetic_us" class="word-phonetic">
                    <span class="phone"><span v-if="p.phonetic_uk" class="phone-hit" @click.stop="playWordPronunciation(p.word, 'uk')">英 {{ p.phonetic_uk }}</span></span>
                    <span class="phone"><span v-if="p.phonetic_us" class="phone-hit" @click.stop="playWordPronunciation(p.word, 'us')">美 {{ p.phonetic_us }}</span></span>
                  </div>
                  <div v-if="p.definitions?.length" class="word-defs">
                    <div v-for="(d, di) in p.definitions" :key="di" class="word-def">
                      <span class="word-def-pos">{{ d.part_of_speech }}</span>
                      <span class="word-def-text">{{ d.translation }}</span>
                    </div>
                  </div>
                  <div v-else-if="p.translation" class="word-translation">{{ p.translation }}</div>
                </div>
              </div>
            </div>
          </template>
        </div>
      </div>

      <!-- 同文件夹目录抽屉：点击标题打开，对齐网页 BookmarksPanel（左侧滑出，仅当前文件夹文章） -->
      <div v-if="showFolderDrawer" class="folder-drawer-overlay" @click.self="showFolderDrawer = false">
        <div class="folder-drawer">
          <div class="folder-drawer-header">
            <div class="folder-drawer-heading">
              <span v-if="folderName" class="folder-drawer-folder" :title="folderName">{{ folderName }}</span>
              <span class="folder-drawer-title">目录（{{ folderArticles.length }}）</span>
            </div>
            <button class="folder-drawer-close" title="关闭" @click="showFolderDrawer = false">✕</button>
          </div>
          <div ref="drawerBodyEl" class="folder-drawer-body">
            <div
              v-for="a in folderArticles"
              :key="a.id"
              class="folder-drawer-item"
              :class="{ active: a.id === readerArticle?.id }"
              @click="openArticle(a)"
            >
              <span class="folder-drawer-item-title">{{ a.title }}</span>
            </div>
            <div v-if="!folderArticles.length" class="empty">暂无文章</div>
          </div>
        </div>
      </div>

      <!-- 音频准备情况面板（单音色 Andrew，参考网页 AudioStatusPanel） -->
      <div v-if="showAudioPanel" class="note-modal settings-modal audio-status-modal" @click.self="closeAudioPanel">
        <div class="note-modal-card settings-card audio-status-card">
          <div class="as-head">
            <span class="as-title">音频准备情况</span>
            <button class="as-icon-btn" title="重新检测" :disabled="audioStatusLoading" @click="refreshAudioStatus">↻</button>
            <button class="as-icon-btn" title="关闭" @click="closeAudioPanel">✕</button>
          </div>
          <div class="as-meta">Andrew 单音色 · 共 {{ audioStatus.total }} 段 · 已就绪 {{ audioStatus.ready }} · 未准备 {{ audioStatus.missing }}</div>
          <div class="as-bar" :class="{ downloading: ttsDownloading }">
            <span class="seg ready" :style="{ width: readyPct }"></span>
            <span class="seg pending" :style="{ width: pendingPct }"></span>
          </div>
          <div class="as-legend">
            <span><i class="dot ready"></i>已就绪 {{ audioStatus.ready }}</span>
            <span v-if="ttsDownloading"><i class="dot pending"></i>准备中 {{ activeAudioIndices.length }}</span>
            <span><i class="dot miss"></i>未准备 {{ audioStatus.missing }}</span>
            <span v-if="audioStatus.ready" class="as-size">音频 {{ formatAudioSize(audioStatus.items.reduce((s, it) => s + it.bytes, 0)) }}</span>
          </div>
          <div v-if="ttsDownloading" class="as-downloading">正在并发下载（6 路）… {{ ttsProgress.done }}/{{ ttsProgress.total }}（{{ downloadPct }}%）</div>

          <button class="as-toggle" @click="showAudioDetail = !showAudioDetail">
            {{ showAudioDetail ? '收起' : '展开' }}逐段明细
          </button>
          <div v-if="showAudioDetail" class="as-detail">
            <div v-for="p in audioStatus.items" :key="p.index" class="as-row">
              <span class="as-idx">{{ p.index + 1 }}</span>
              <span class="as-preview" :title="p.text">{{ p.preview }}</span>
              <span class="as-badge" :class="audioItemStatus(p)">{{ { ready: '就绪', pending: '准备中', miss: '未备' }[audioItemStatus(p)] }}</span>
            </div>
            <div v-if="!audioStatus.items.length" class="as-empty">本文章没有可朗读的段落</div>
          </div>

          <button v-if="!ttsDownloading" class="as-warm" :disabled="audioReady || !audioStatus.total || audioStatusLoading" @click="downloadCurrentAudio">
            {{ audioReady ? '音频已全部就绪' : '下载音频' }}
          </button>
          <button v-else class="as-warm stop" @click="stopCurrentAudioDownload">停止下载</button>
          <p class="setting-tip">仅下载 Andrew 一种音色；已缓存段落自动跳过，下载后可离线朗读。</p>
        </div>
      </div>

      <!-- 设置抽屉 -->
      <div v-if="showSettings" class="note-modal settings-modal" @click.self="showSettings = false">
        <div class="note-modal-card settings-card">
          <div class="note-modal-title">本机设置</div>
          <div class="setting-row">
            <span>正文字号</span>
            <div class="font-ctrl">
              <button @click="fontSize = Math.max(12, fontSize - 1)">－</button>
              <span>{{ fontSize }}</span>
              <button @click="fontSize = Math.min(28, fontSize + 1)">＋</button>
            </div>
          </div>
          <div class="setting-row">
            <span>正文字体</span>
            <select v-model="fontKey" class="font-select">
              <option v-for="f in FONT_OPTIONS" :key="f.key" :value="f.key">{{ f.label }}</option>
            </select>
          </div>
          <div class="setting-row">
            <span>双语字幕</span>
            <button class="toggle-btn" :class="{ on: subtitleEnabled }" @click="subtitleEnabled = !subtitleEnabled">
              {{ subtitleEnabled ? '开' : '关' }}
            </button>
          </div>
          <p class="setting-tip">这些偏好仅保存在本机，不随同步包覆盖。</p>
          <button class="primary-btn upload-scan-btn" :disabled="uploadBusy" @click="showSettings = false; requestUploadScan()">
            <svg class="icon" viewBox="0 0 1024 1024"><use href="#mobile-scan-frame" /><path d="M512 704V320M352 464l160-160 160 160" fill="none" stroke="#575B66" stroke-width="72" stroke-linecap="round" stroke-linejoin="round"/></svg> 回传收藏与重点到电脑
          </button>
          <button class="primary-btn" @click="showSettings = false">完成</button>
        </div>
      </div>

      <!-- 轻量提示（音频下载进度 / 失败等） -->
      <div v-if="toastMsg" class="ui-toast">{{ toastMsg }}</div>
    </template>
  </div>
</template>

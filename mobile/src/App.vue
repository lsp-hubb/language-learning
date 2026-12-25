<script setup>
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import {
  loadBundle, getAudio, resetLocalCache, readTtsKey, normalizeTtsText,
  splitParagraphs, indexAnnotations, indexStrokes, segmentParagraph,
  parseNoteCards, findTextInParagraphs, normKey, normalizeQuery, compareArticlesByTitle, collectMarkedPanel,
  segmentEnglishLine, locateTtsWords, searchSnippetParts,
} from './data.js'
import {
  lookupWord, fetchSuggestions, normalizeLookupText, isLongQuery, lookupErrorMessage,
} from './lookup.js'
import { getExpandedSelectionText } from '@shared/selectionText.js'
import { downloadArticleAudio, isArticleAudioReady, getArticleAudioStatus } from './edgeTtsClient.js'
import appIcon from './assets/app-icon.png'

const view = ref('home') // 'home' | 'reader'
const bundle = ref(null)
const error = ref('')
const loading = ref(true)

// 浏览状态
const currentFolder = ref('root')
const searchQuery = ref('')
const readerArticle = ref(null)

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
let scrollTimer = null

// ===== 选中查词（手机联网查有道，经 APK Bridge 代发；底部卡片，无发音）=====
const showWordCard = ref(false)
const lookupTool = ref('') // 选中文字后浮出的查词按钮（贴选区右端），存取到的词，点它才查词
const lookupToolPos = ref({ left: 0, top: 0 }) // 相对 .mobile-app 的查词按钮坐标
const wordQuery = ref('')
const wordResult = ref({})
const wordLoading = ref(false)
const wordSuggestions = ref([])
const wordInputRef = ref(null)
let wordToken = 0
let wordSuggestTimer = null
let wordSuggestToken = 0

const wordHasMainDef = computed(() =>
  (wordResult.value.definitions?.length ?? 0) > 0 || !!wordResult.value.translation)
const wordVisiblePrototypes = computed(() =>
  (wordResult.value.prototypes || []).filter((p) => (p.definitions?.length ?? 0) > 0 || !!p.translation))

function openWordCard(text) {
  activeMarkedNoteIndex.value = -1 // 查词无条件执行，先收起可能残留的笔记卡片
  activeNote.value = null
  lookupTool.value = ''
  showWordCard.value = true
  wordQuery.value = text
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

function closeWordCard() {
  showWordCard.value = false
  wordSuggestions.value = []
  wordToken++
  try { window.getSelection()?.removeAllRanges() } catch (_) { /* 清掉系统选中柄 */ }
}

// 长按/划选正文文字 → 松手且选区稳定后，在选区右端浮出「查词」按钮，点它才打开查词卡片：
// 不自动弹卡，按钮贴选区右端、垂直居中（不放选区上方，避开安卓原生选词工具栏），用户可从容拖动原生选择柄调整选区，调好后再点查词按钮。
// 取词算法与网页一致（src/utils/selectionText.js 的 expandedSelectionRange / getExpandedSelectionText，
// 仅当边界落在单词内部才按空白或连字符/破折号补全到整词边界，再裁掉首尾标点）；
// 区别只在网页是鼠标 mouseup 触发，手机是手松开屏幕（touchend / mouseup，selectionchange 在已松手时兜底防原生选择柄吞掉事件）。
// 手指仍按着时绝不弹小工具，必须等松手离开屏幕（isTouching=false）且选区稳定 SELECTION_SETTLE_MS 后；
// 拖柄期间 selectionchange 会不断重置计时器，避免刚选中还没来得及拖就弹出工具。
// 另：触屏 touchend 后浏览器会合成 mousedown/mouseup，若当成新按压会清掉待弹计时
// 且合成 mouseup 常被系统选词菜单吞掉，导致松手后再也不弹——故用时间窗忽略合成鼠标事件。
const SELECTION_SETTLE_MS = 900
let selectionTimer = null
let isTouching = false
let isMouseDown = false
let suppressSyntheticMouseUntil = 0
function scheduleReaderSelection() {
  if (view.value !== 'reader' || activeTab.value !== 'body' || showWordCard.value) return
  if (isTouching || isMouseDown) return // 手指仍按在屏幕上 / 鼠标未松开：不弹工具，等松手离开屏幕
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return
  clearTimeout(selectionTimer)
  selectionTimer = setTimeout(commitReaderSelection, SELECTION_SETTLE_MS)
}
function commitReaderSelection() {
  if (view.value !== 'reader' || activeTab.value !== 'body' || showWordCard.value) return
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) { lookupTool.value = ''; return }
  // 只响应正文区内的选中，避免输入框/卡片内的选区误触发
  const node = sel.getRangeAt(0).commonAncestorContainer
  const el = node.nodeType === 1 ? node : node.parentElement
  if (!readerScrollEl.value?.contains(el)) { lookupTool.value = ''; return }
  // 按网页算法取词（只读，不改选区），保留原生选择柄供用户继续拖动调整
  const text = getExpandedSelectionText()
  if (!text) { lookupTool.value = ''; return }
  // 查词按钮贴选区右端、垂直居中（不放选区上方，避开安卓原生选词工具栏）
  const appRect = appEl.value?.getBoundingClientRect()
  const range = sel.getRangeAt(0)
  const rects = range.getClientRects()
  const rect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect()
  if (!appRect || !rect || (!rect.width && !rect.height)) { lookupTool.value = ''; return }
  const TOOL_W = 84
  const TOOL_H = 34
  // 选区末行右端 + 6px 间距，垂直居中于该行；再钳制在容器内避开顶栏与底部导航
  const left = Math.max(8, Math.min(rect.right - appRect.left + 6, appRect.width - TOOL_W - 8))
  const top = Math.max(52, Math.min(rect.top - appRect.top + rect.height / 2 - TOOL_H / 2, appRect.height - 52 - TOOL_H - 8))
  lookupToolPos.value = { left, top }
  lookupTool.value = text
}
// 点「查词」条 → 打开查词卡片；优先按当前选区重新取词（用户可能刚拖过柄），回退到记录的词
function onLookupToolClick() {
  const text = getExpandedSelectionText() || lookupTool.value
  hideLookupTool()
  if (!text) return
  openWordCard(text)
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
  if (view.value !== 'reader' || activeTab.value !== 'body' || showWordCard.value) return
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) { hideLookupTool(); return }
  // 选区发生变化（含原生选择柄拖动，安卓常不派发 touchstart）先收起小工具，稳定后重新定位
  hideLookupTool()
  if (isTouching) swipeBlocked = true
  // 手指仍按着（含拖动原生选择柄）时 scheduleReaderSelection 直接返回，不排程；
  // 拖柄产生的 selectionchange 会持续刷新 swipeBlocked，但不会弹卡
  scheduleReaderSelection()
}
function onReaderTouchStart(e) {
  isTouching = true
  suppressSyntheticMouseUntil = Date.now() + 1000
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
  suppressSyntheticMouseUntil = Date.now() + 1000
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
  scheduleReaderSelection()
}
function onReaderMouseDown() {
  if (Date.now() < suppressSyntheticMouseUntil) return
  isMouseDown = true
  hideLookupTool()
}
function onReaderMouseUp() {
  if (Date.now() < suppressSyntheticMouseUntil) return
  isMouseDown = false
  scheduleReaderSelection()
}

watch(fontSize, (v) => localStorage.setItem(MOBILE_FONT_SIZE_KEY, String(v)))
watch(fontKey, (v) => localStorage.setItem(MOBILE_FONT_KEY, v))
watch(subtitleEnabled, (v) => localStorage.setItem('readSubtitleEnabled', v ? '1' : '0'))
watch(noteMode, (v) => {
  localStorage.setItem(NOTE_MODE_KEY, v ? '1' : '0')
  if (!v) activeMarkedNoteIndex.value = -1 // 关闭开关时收起已弹出的笔记卡片
})

// ===== 朗读状态（单音色 Andrew，本地 audio.json + 手机在线合成）=====
const audio = new Audio()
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
let wordRafId = 0
let lastWordIdx = -1 // 上次已高亮的词下标，与网页 useReadAloud.current.lastIdx 同源
let currentLocatedWords = [] // 当前段词时间戳（逐词高亮 + 逐句 seek 共用）
let currentSentences = []    // 当前段句子起始时间（逐句跳转）

onMounted(async () => {
  window.__onMobileBack = goBack // 供 APK 原生 onBackPressed 调用，返回是否消费本次返回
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
  applyReaderScroll()
  refreshRedOverlay()
  bindRedResizeObserver()
  document.addEventListener('selectionchange', onReaderSelection)
  document.addEventListener('touchstart', onReaderTouchStart)
  document.addEventListener('mousedown', onReaderMouseDown)
  document.addEventListener('touchend', onReaderTouchEnd)
  document.addEventListener('touchcancel', onReaderTouchEnd)
  document.addEventListener('mouseup', onReaderMouseUp)
})

onUnmounted(() => {
  stopReading()
  ttsCancel.value = true
  stopAudioStatusTimer()
  if (redResizeObserver) redResizeObserver.disconnect()
  delete window.__onMobileBack
  document.removeEventListener('selectionchange', onReaderSelection)
  document.removeEventListener('touchstart', onReaderTouchStart)
  document.removeEventListener('mousedown', onReaderMouseDown)
  document.removeEventListener('touchend', onReaderTouchEnd)
  document.removeEventListener('touchcancel', onReaderTouchEnd)
  document.removeEventListener('mouseup', onReaderMouseUp)
  clearTimeout(selectionTimer)
  clearTimeout(wordSuggestTimer)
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

function openFolder(id) {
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
  paraList.value = splitParagraphs(a.content)
  view.value = 'reader'
  activeTab.value = 'body'
  activeNote.value = null
  showFolderDrawer.value = false
  closeAudioPanel()
  localStorage.setItem(LAST_ARTICLE_KEY, a.id)
  stopReading()
  refreshAudioReady()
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
  if (lookupTool.value) { hideLookupTool(); return true }
  if (activeNote.value) { activeNote.value = null; return true }
  if (activeMarkedNoteIndex.value >= 0) { activeMarkedNoteIndex.value = -1; return true }
  if (showWordCard.value) { closeWordCard(); return true }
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

function redTextLineGeom(t) {
  const c = redOverlayEl.value
  if (!t || !c || t.start == null || t.end == null) return null
  const container = c.parentElement
  const block = container?.querySelectorAll('.para')[t.pIdx - 1]
  if (!block) return null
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
  if (!startNode || !endNode) return null
  const r = document.createRange()
  try {
    r.setStart(startNode, startOff)
    r.setEnd(endNode, endOff)
  } catch {
    return null
  }
  const rects = Array.from(r.getClientRects()).filter((x) => x.width >= 0.5 && x.height >= 0.5)
  if (!rects.length) return null
  // 批注 / 高亮把同一视觉行切成多个 span，按行 top 归合并取首行，合并碎片避免红线被切断
  const firstTop = rects[0].top
  const lineRects = rects.filter((x) => Math.abs(x.top - firstTop) <= 3)
  const x1 = Math.min(...lineRects.map((x) => x.left))
  const x2 = Math.max(...lineRects.map((x) => x.right))
  const bottom = Math.max(...lineRects.map((x) => x.bottom))
  const lineH = Math.max(...lineRects.map((x) => x.height))
  const cr = c.getBoundingClientRect()
  return { x1: x1 - cr.left, x2: x2 - cr.left, y: bottom - cr.top + RED_LINE_GAP, h: lineH }
}

const renderedRedLines = computed(() => {
  redRenderTick.value // 布局变化时强制按当前 DOM 重新量取
  if (!redOverlayEl.value) return []
  const items = []
  for (const rec of articleStrokes.value) {
    for (let i = 0; i < (rec.strokes || []).length; i++) {
      const s = rec.strokes[i]
      const g = s.t ? redTextLineGeom(s.t) : null
      if (!g) continue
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
        key: `${rec.articleId}-${i}-${s.t.pIdx}-${s.t.start}`,
        d,
        bgX: xFrom - 2,
        bgY: bottom - lineH,
        bgW: xTo - xFrom + 4,
        bgH: lineH,
      })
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

// 文章 / 字号 / 字体 / 标签切换后重算覆盖层尺寸与行矩形；数据变化也触发重绘
watch([readerArticle, fontSize, fontKey, activeTab, view, articleStrokes], async () => {
  await nextTick()
  refreshRedOverlay()
  bindRedResizeObserver()
})
const marks = computed(() => readerArticle.value?.marks || {})
const readParagraphs = computed(() => new Set(readerArticle.value?.readParagraphs || []))
const paragraphs = computed(() => readerArticle.value ? splitParagraphs(readerArticle.value.content) : [])
// 段号判定与网页 ArticleReader.paragraphIsNumbered 一致：仅段尾（去尾部空白后）为英文句号 . 的行
// 计入「第N段」并显示段号，无句号的标题行不编号、不占计数；仅显示层，不改 paragraphs 下标口径
const paragraphIsNumbered = computed(() => paragraphs.value.map((p) => p.trimEnd().endsWith('.')))
// 网页「收藏」面板里的三类只读数据（重点词汇 / 收藏句子 / 批注），数据全来自同步包
const markedPanel = computed(() =>
  readerArticle.value ? collectMarkedPanel(readerArticle.value, articleAnnotations.value)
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
    ? { background: hasRed ? 'linear-gradient(rgba(224,108,117,0.15), rgba(224,108,117,0.15)), #fff593' : '#fff593' }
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
const activeMarkedNoteIndex = ref(-1)
const activeMarkedNote = computed(() =>
  activeMarkedNoteIndex.value >= 0 ? noteCardsWithVocab()[activeMarkedNoteIndex.value] || null : null
)
function openMarkedCard(noteIndex) {
  activeNote.value = null
  activeMarkedNoteIndex.value = noteIndex
}

// 笔记卡片红线波浪相位对齐：同一红线段被批注切成多个 span 时，
// 各 ::after 从自身 left:0 起画会在边界处相位重置，按整行像素偏移写 --wave-shift
function alignNoteRedWavePhase() {
  const row = document.querySelector('.note-modal-card .note-en, .sheet-card .note-en')
  if (!row) return
  const spans = row.querySelectorAll('.annot-span.red-line')
  if (!spans.length) return
  const base = row.getBoundingClientRect().left
  spans.forEach((span) => {
    const shift = Math.max(0, Math.round(span.getBoundingClientRect().left - base))
    span.style.setProperty('--wave-shift', shift + 'px')
  })
}
watch(activeMarkedNote, async () => {
  await nextTick()
  alignNoteRedWavePhase()
})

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
  if (wordRafId) { cancelAnimationFrame(wordRafId); wordRafId = 0 }
}

function stopReading() {
  audio.pause()
  audio.src = ''
  isPlaying.value = false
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

function wordTick() {
  updateWordHighlight()
  if (!audio.paused && !audio.ended) wordRafId = requestAnimationFrame(wordTick)
}

async function playParagraph(pIdx) {
  if (pIdx < 0 || pIdx >= paraList.value.length) { stopReading(); return }
  const key = await readTtsKey(normalizeTtsText(paraList.value[pIdx]))
  const payload = await getAudio(key)
  if (!payload?.audio) {
    // 该段无预缓存音频，跳到下一段
    return playParagraph(pIdx + 1)
  }
  playingPara.value = pIdx
  const blob = base64ToBlob(payload.audio, 'audio/mpeg')
  if (audio.src) URL.revokeObjectURL(audio.src)
  audio.src = URL.createObjectURL(blob)

  // 双语字幕由 updateWordHighlight() 逐词按笔记句区间更新（与网页 syncReadSubtitle 一致），换段先清空
  subtitleText.value = { english: '', chinese: '' }

  // 逐词高亮：与网页同源的 WordBoundary 时间戳 → 正文字符区间
  currentLocatedWords = locateTtsWords(payload.words || [], paraList.value[pIdx])
  currentSentences = sentenceTimes(paraList.value[pIdx], currentLocatedWords)
  clearWordTimer()
  lastWordIdx = -1
  readingRange.value = null // 换段先清掉上一段的逐词高亮

  try {
    await audio.play()
    isPlaying.value = true
    wordRafId = requestAnimationFrame(wordTick)
  } catch (_) {
    stopReading()
  }
}

audio.onended = () => {
  if (isPlaying.value) playParagraph(playingPara.value + 1)
}

function toggleReading() {
  if (isPlaying.value) {
    audio.pause()
    isPlaying.value = false
    clearWordTimer()
  } else if (playingPara.value >= 0) {
    audio.play().then(() => {
      isPlaying.value = true
      clearWordTimer()
      lastWordIdx = -1
      wordRafId = requestAnimationFrame(wordTick)
    })
  } else {
    // 未下载音频时提示按文章在线下载，不静默跳过
    isArticleAudioReady(paraList.value).then((ready) => {
      audioReady.value = ready
      if (!ready) { showToast('本文音频未下载，点右上角音频按钮查看并下载'); return }
      playParagraph(0)
    })
  }
}

// 按文章并发在线合成并缓存音频（已缓存段自动跳过），带进度与逐段状态刷新
async function downloadCurrentAudio() {
  if (ttsDownloading.value) return
  if (!paraList.value.length) return
  if (audioReady.value) { showToast('本文音频已缓存，可直接朗读'); return }
  ttsDownloading.value = true
  ttsCancel.value = false
  activeAudioIndices.value = []
  ttsProgress.value = { done: 0, total: paraList.value.length }
  showToast('开始并发下载音频 0/' + paraList.value.length)
  startAudioStatusTimer()
  const res = await downloadArticleAudio(
    paraList.value,
    (done, total) => { ttsProgress.value = { done, total }; showToast(`下载音频 ${done}/${total}`, 1200) },
    () => ttsCancel.value,
    undefined,
    (indices) => { activeAudioIndices.value = indices },
  )
  ttsDownloading.value = false
  ttsCancel.value = false
  activeAudioIndices.value = []
  stopAudioStatusTimer()
  await refreshAudioStatus()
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
function prevParagraph() { playParagraph(Math.max(0, playingPara.value - 1)) }
function nextParagraph() { playParagraph(playingPara.value + 1) }

// 逐句跳转（控制条靠近暂停键的两个按钮）：在本段句子时间点之间 seek，越界则切段
function seekSentence(delta) {
  const pIdx = playingPara.value
  if (pIdx < 0) return
  const ms = audio.currentTime * 1000
  const times = currentSentences
  if (delta > 0) {
    const next = times.find((t) => t > ms + 60)
    if (next != null) {
      audio.currentTime = next / 1000
      updateWordHighlight()
    } else {
      nextParagraph()
    }
  } else {
    const prev = times.filter((t) => t < ms - 200).pop()
    if (prev != null) {
      audio.currentTime = prev / 1000
      updateWordHighlight()
    } else {
      prevParagraph()
    }
  }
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
</script>

<template>
  <div ref="appEl" class="app mobile-app" :class="fontKey">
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
          <svg t="1798032504261" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="1728" width="200" height="200"><path d="M928.016126 543.908618 95.983874 543.908618c-17.717453 0-31.994625-14.277171-31.994625-31.994625S78.26642 479.919368 95.983874 479.919368l832.032253 0c17.717453 0 31.994625 14.277171 31.994625 31.994625S945.73358 543.908618 928.016126 543.908618z" fill="#575B66" p-id="1729"></path><path d="M832.032253 928.016126 639.892491 928.016126c-17.717453 0-31.994625-14.277171-31.994625-31.994625s14.277171-31.994625 31.994625-31.994625l191.967747 0c17.717453 0 31.994625-14.277171 31.994625-31.994625l0-159.973123c0-17.717453 14.277171-31.994625 31.994625-31.994625s31.994625 14.277171 31.994625 31.994625l0 159.973123C928.016126 884.840585 884.840585 928.016126 832.032253 928.016126z" fill="#575B66" p-id="1730"></path><path d="M351.94087 928.016126l-159.973123 0c-52.980346 0-95.983874-43.003528-95.983874-95.983874l0-159.973123c0-17.717453 14.277171-31.994625 31.994625-31.994625S159.973123 654.341676 159.973123 672.05913l0 159.973123c0 17.717453 14.449185 31.994625 31.994625 31.994625l159.973123 0c17.717453 0 31.994625 14.277171 31.994625 31.994625C383.935495 913.738955 369.658324 928.016126 351.94087 928.016126z" fill="#575B66" p-id="1731"></path><path d="M127.978498 383.935495c-17.717453 0-31.994625-14.277171-31.994625-31.994625l0-159.973123c0-52.980346 43.003528-95.983874 95.983874-95.983874l159.973123 0c17.717453 0 31.994625 14.277171 31.994625 31.994625S369.658324 159.973123 351.94087 159.973123l-159.973123 0c-17.545439 0-31.994625 14.449185-31.994625 31.994625l0 159.973123C159.973123 369.658324 145.695952 383.935495 127.978498 383.935495z" fill="#575B66" p-id="1732"></path><path d="M896.021502 383.935495c-17.717453 0-31.994625-14.277171-31.994625-31.994625l0-159.973123c0-17.545439-14.277171-31.994625-31.994625-31.994625L639.892491 159.973123c-17.717453 0-31.994625-14.277171-31.994625-31.994625s14.277171-31.994625 31.994625-31.994625l191.967747 0c52.980346 0 95.983874 43.003528 95.983874 95.983874l0 159.973123C928.016126 369.658324 913.738955 383.935495 896.021502 383.935495z" fill="#575B66" p-id="1733"></path></svg>
        </button>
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

      <div v-else class="list">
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
          <div class="article-title">{{ a.title }}</div>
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

      <!-- 双语字幕 -->
      <div v-if="playingPara >= 0 && subtitleEnabled" class="subtitle">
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

      <!-- 选中文字后浮出的查词按钮：贴选区右端、垂直居中，避开安卓原生选词工具栏；点它才打开查词卡片 -->
      <button
        v-if="lookupTool"
        class="lookup-tool"
        :style="{ left: lookupToolPos.left + 'px', top: lookupToolPos.top + 'px' }"
        @touchstart.stop
        @mousedown.stop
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

      <!-- 重点词汇 → 所属笔记卡片（底部弹层，最多占下半屏，超出可滚动） -->
      <div v-if="activeMarkedNote" class="sheet-modal" @click.self="activeMarkedNoteIndex = -1">
        <div class="sheet-card">
          <div class="note-en">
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
                @click="activeNote = seg.note || null"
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
            >{{ v }}</span>
          </div>
        </div>
      </div>

      <!-- 选中查词顶部卡片（从上方滑入，可手动调整/查别的词；无发音，含释义/原型词/联想词） -->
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
                  <span v-if="wordResult.phonetic_uk">英 {{ wordResult.phonetic_uk }}</span>
                  <span v-if="wordResult.phonetic_us">美 {{ wordResult.phonetic_us }}</span>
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
                    <span v-if="p.phonetic_uk">英 {{ p.phonetic_uk }}</span>
                    <span v-if="p.phonetic_us">美 {{ p.phonetic_us }}</span>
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
          <button class="primary-btn" @click="showSettings = false">完成</button>
        </div>
      </div>

      <!-- 轻量提示（音频下载进度 / 失败等） -->
      <div v-if="toastMsg" class="ui-toast">{{ toastMsg }}</div>
    </template>
  </div>
</template>

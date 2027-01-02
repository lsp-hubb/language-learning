<script setup>
import { useRoute, useRouter } from 'vue-router'
import { useFileExplorerStore, compareArticlesByTitle } from '@/stores/fileExplorer'
import { ref, computed, inject, provide, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { fetchArticle, fetchArticles, lookupWord, updateAnnotation } from '@/api'
import { normalizeQuotes } from '@/utils/normalizeQuotes'
import { computeFloatingPos } from '@/utils/floatingCardPos'
import {
  normKey as normKeyUtil,
  findTextInParagraphs as findInParagraphs,
} from '@/utils/noteParse'
import { normalizeLookupText } from '@/utils/wordQuery'
import { scrollToReaderHit } from '@/utils/selectionText'
import { useArticleSearch, highlightedSnippet, normalizeQuery } from '@/composables/useArticleSearch'
import { notifyError } from '@/utils/feedback'
import { useTimer } from '@/composables/useTimer'
import { useFontSize } from '@/composables/useFontSize'
import { useRedLine } from '@/composables/useRedLine'
import { useWordLookup } from '@/composables/useWordLookup'
import { autoPronounce } from '@/composables/useWordTts'
import { useAnnotations } from '@/composables/useAnnotations'
import { useAiExplain } from '@/composables/useAiExplain'
import ArticleToolbar from '@/components/ArticleToolbar.vue'
import ArticleReader from '@/components/ArticleReader.vue'
import ArticleEditor from '@/components/ArticleEditor.vue'
import AnnotToolbar from '@/components/AnnotToolbar.vue'
import WordCard from '@/components/WordCard.vue'
import ManualWordCard from '@/components/ManualWordCard.vue'
import AnnotationCard from '@/components/AnnotationCard.vue'
import BookmarksPanel from '@/components/BookmarksPanel.vue'

const route = useRoute()
const router = useRouter()
const store = useFileExplorerStore()

// 查找模式：从文件管理器搜索进入（URL 带 ?q=）时为 true。
// 此刻 Enter 跳正文下一个命中、Esc 只退出高亮不返回列表；无查找时保持原快捷键行为。
const startFind = inject('startFind')
const clearFind = inject('clearFind')
const readerHit = inject('readerHit')
const findMode = ref(false)

// F 浮动查找栏：与文件管理器共用查找状态/防抖/跳转逻辑，结果一律新标签页打开
const {
  searchQuery,
  searchOpen,
  searching,
  searchResults,
  searchSearched,
  closeSearch,
  onSearchInput,
  onSearchFocus,
  openSearchWith,
  openResult,
  onDocClick,
} = useArticleSearch()
const findInputRef = ref(null)

function onFindDocClick(e) {
  onDocClick(e, '.article-find-bar')
}

// F 键唤出浮动查找栏：正文有选中内容则直接注入作为查询词
function openFindBar() {
  const sel = window.getSelection?.()
  const selected = sel && !sel.isCollapsed ? String(sel.toString() || '').trim() : ''
  openSearchWith(selected)
  nextTick(() => findInputRef.value?.focus())
}

// ===== 手动查词卡片选中自动填充 =====
const manualQueryText = ref('')

// ===== 批注自动填充专用查词（与划词卡片 wordResult 隔离，避免互相覆盖）=====
const annotationLookupResult = ref({})
let annotationLookupAbort = null
let annotationLookupToken = 0
async function lookupForAnnotation(text) {
  const word = String(text || '')
    .toLowerCase()
    .replace(/[^a-z\s-]/g, '')
    .trim()
  if (!word) return
  if (annotationLookupAbort) annotationLookupAbort.abort()
  annotationLookupAbort = new AbortController()
  const token = ++annotationLookupToken
  annotationLookupResult.value = {}
  try {
    const r = await lookupWord(word, annotationLookupAbort.signal)
    if (token !== annotationLookupToken) return
    annotationLookupResult.value = r
  } catch (err) {
    if (err.name === 'AbortError' || token !== annotationLookupToken) return
    // 批注自动填充失败不阻断标注本身，仅提示，避免永久静默
    notifyError('批注内容自动查词失败，请手动填写')
  }
}

// ===== 基本信息 =====
const article = computed(() => store.articles[route.params.id])
const loadingArticle = ref(true)
// 正文渲染完成信号：文章数据 / 批注 / 滚动恢复都落地后递增，
// 供 RedLineOverlay 重算覆盖层尺寸与段落锚点（书签跳转时正文会多次重渲染）。
const contentReadyTick = ref(0)
// 编辑保存信号：仅当正文【段落文本】真的变化时才置 1，通知 ArticleReader 停止过期朗读、
// 清空前端旧文本 blob 缓存并刷新状态面板（默认不自动下载，下次用户主动准备时按新文本补缺）。
// 只改标题、或仅换行 / 空白差异不触发。进入编辑时归零——编辑期间阅读器被卸载，
// 取消编辑后重新挂载时会读到最新值，归零可避免把上次保存的标记误用到本次。
const audioForceTick = ref(0)
// 批注章节横版（仅影响 PDF 中「批注」一节）：开关在顶部工具栏，值同时传给 PdfExportButton
const annotationsLandscape = ref(true)

const paragraphs = computed(() => {
  if (!article.value?.content) return []
  // 输出侧清洗：展示前归一弯引号（库里已清洗，此处兜底）
  return normalizeQuotes(article.value.content)
    .split('\n')
    .filter((l) => l.trim())
})

// 已入库数据清洗：旧文章正文若仍含弯引号，清洗后静默回写（不影响编辑态、不弹提示）
watch(
  () => article.value?.content,
  (content) => {
    if (!article.value?.id || typeof content !== 'string') return
    const cleaned = normalizeQuotes(content)
    if (cleaned === content) return
    store.updateArticle(article.value.id, { content: cleaned })
  },
  { immediate: true },
)

const wordCount = computed(() => {
  if (!article.value?.content) return 0
  return article.value.content.split(/\s+/).filter((w) => w.length > 0).length
})

// 正文段落已读统计，由 ArticleReader 上报（分母 = 段尾为 . 的编号段）
const readStats = ref({ unread: 0, total: 0 })

// ===== Composables =====
const {
  wordLookupEnabled,
  selectedWord,
  wordResult,
  wordCardPos,
  showManualCard,
  showWordCard,
  onTextSelection,
  closeWordCard,
  cleanupLookup,
  retryLookup,
  hoverLookupEnabled,
  hoverWord,
  hoverResult,
  hoverCardPos,
  showHoverCard,
  scheduleHoverLookup,
  scheduleHoverClose,
  cancelHoverLookup,
  onHoverCardEnter,
  onHoverCardLeave,
  toggleHoverLookup,
  closeHoverCard,
} = useWordLookup()
const { timerDisplay, toggleTimer } = useTimer()
// 阅读字号：正文工具栏 A− / A+（持久化 localStorage['fontSize']，与 AI 释义卡片共享同一设置）
const { fontSize, changeFontSize } = useFontSize()
// 浮动卡片翻到上方时避让选词/标注所在整行（约 1.6 倍字号）
const cardAnchorPad = computed(() => Math.round(fontSize.value * 1.6))
const {
  annotations,
  annotToolbarVisible,
  annotToolbarPos,
  annotCardVisible,
  annotCardPos,
  activeAnnotation,
  immediateEdit,
  isMouseOnCard,
  isAnnotEditing,
  pendingSelection,
  lastSelection,
  pendingNoteFill,
  annotCardScope,
  recentAnnotId,
  loadAnnotations,
  getSelectionOffsets,
  buildParagraphSegments,
  buildNoteFromLookup,
  createAnnotation,
  onMouseUp,
  hideAnnotToolbar,
  onAnnotMouseEnter,
  onAnnotMouseLeave,
  onAnnotCardMouseEnter,
  onAnnotCardMouseLeave,
  onAnnotClick,
  showAnnotCardForAnnotation,
  closeAnnotationCard,
  saveAnnotationNote,
  deleteAnnotation,
  onGlobalClick,
  lockCard,
  cleanupAnnotTimers,
} = useAnnotations(route, wordResult, closeWordCard, onTextSelection, () => !protoPick.value.visible)
const { drawMode, drawColor } = useRedLine()

// ===== 统一删除仲裁：q 键按 红线 → 高亮 → 下划线 逐个删除 =====
// 红线的 hoveredGroupId 位于 RedLineOverlay 内部，经 inject 注册删除回调；
// 批注由本页按类型优先级选取（高亮优先于下划线），与 AnnotationCard 的卡片显示解耦。
const deleteArbiter = { redline: null }
provide('deleteArbiter', deleteArbiter)
function deleteNextAnnotation() {
  if (!annotCardVisible.value || !activeAnnotation.value) return false
  const cur = activeAnnotation.value
  const overlapping = annotations.value.filter(
    (a) =>
      a.paragraphIndex === cur.paragraphIndex &&
      a.startOffset < cur.endOffset &&
      a.endOffset > cur.startOffset,
  )
  const priority = { highlight: 3, underline: 2 }
  overlapping.sort((a, b) => (priority[b.type] || 0) - (priority[a.type] || 0))
  const target = overlapping[0]
  if (!target) return false
  deleteAnnotation(target.id)
  return true
}

// ===== 批注工具栏开关 =====
const annotToolbarEnabled = ref(false)

// ===== 段落渲染片段 =====
// 用 watch（deep）显式驱动，而非纯 computed：ref 数组的 push 不会触发 ref 自身的 .value 槽，
// 只有 deep 才能捕获数组内部 mutation；否则叠加 / 删除批注后 computed 不重算，
// 需刷新页面正文才显示正常。
const paragraphSegments = ref(buildParagraphSegments(paragraphs))
watch(
  () => [annotations.value, recentAnnotId.value, paragraphs.value],
  () => {
    paragraphSegments.value = buildParagraphSegments(paragraphs)
  },
  { deep: true },
)

// ===== 批注桥：向常驻的笔记面板开放批注能力 =====
// 归一化仅用于「文本匹配」：忽略大小写与弯 / 直角引号差异。
// 只做等长替换（小写转换与 1:1 引号替换），否则偏移量会对不上。
function normKey(s) {
  // 双引号同样归一：正文里可能是 “ ”，笔记里已归一为 "，不归一则匹配不上
  return normKeyUtil(s)
}
// 文本 → 正文位置：在正文各段中找第一处命中，换算成批注所需的段落索引 + 字符偏移
function findTextInParagraphs(text) {
  return findInParagraphs(text, paragraphs.value || [])
}
// 笔记侧标注的统一落点：拿到「正文坐标」后直接复用正文的创建逻辑。
// 笔记英文行只负责给出坐标（该行在正文的落点 + 选区在行内的偏移），
// 标注本身一律发生在正文里 —— 笔记侧不参与匹配，只是正文的镜像。
async function annotateAt(pos, type, color, autoFill = false, note = null, noteAnchor = null) {
  if (!pos) return null
  const para = paragraphs.value[pos.paragraphIndex]
  if (para == null) return null
  // 夹到段落范围内：行内偏移换算出来的坐标有可能越界
  const startOffset = Math.max(0, Math.min(pos.startOffset, para.length))
  const endOffset = Math.max(startOffset, Math.min(pos.endOffset, para.length))
  if (endOffset <= startOffset) return null
  const sel = {
    paragraphIndex: pos.paragraphIndex,
    startOffset,
    endOffset,
    text: para.slice(startOffset, endOffset),
  }
  // 与正文快捷键一致：自动填充前先按选中词查词，
  // 写入批注专用结果（不碰划词卡片的 wordResult），供 buildNoteFromLookup 生成批注内容。
  // 已带 note（剪贴板内容）时无需查词，避免覆盖或多余请求
  if (autoFill && note == null) {
    await lookupForAnnotation(sel.text)
  }
  const before = annotations.value.length
  pendingSelection.value = sel
  // showCard = false：不在这里弹卡片，交由笔记侧定位到刚标注的词旁
  const annId = await createAnnotation(type, color, autoFill, note, false)
  const ok = annotations.value.length > before
  const created = ok ? annotations.value[annotations.value.length - 1] : null
  if (!created || !autoFill || note != null) return created
  // 与正文 E/W 快捷键一致：单词命中且查词有原型词时，弹原型词选择面板代替直接回填。
  // noteAnchor 由笔记侧传入（选区来自笔记英文行），面板定位与注入后的卡片都回到笔记侧。
  const normalized = String(sel.text).toLowerCase().replace(/[^a-z\s-]/g, '').trim()
  if (SINGLE_WORD_RE.test(normalized)) {
    protoPickWait = {
      annId,
      word: normalized,
      baseX: noteAnchor?.baseX ?? 200,
      baseY: noteAnchor?.baseY ?? 120,
      notePos: noteAnchor
        ? { x: noteAnchor.cardX, y: noteAnchor.cardY }
        : null,
    }
    // 查词结果可能早于 createAnnotation 返回：此处主动再判一次
    maybeOpenPrototypePicker()
  }
  return created
}
// 手动批注（顶栏 / 右键浮动工具栏按钮）：点击时读取剪贴板作为注释自动填入。
// 浏览器可能拒绝剪贴板读取权限，失败则留空、仍进入编辑态，由用户手动输入。
async function annotateFromClipboard(type, color) {
  let note = null
  try {
    note = (await navigator.clipboard?.readText?.()) || null
  } catch {
    note = null
  }
  // 有内容时按「已自动填充」处理：note 已在 createAnnotation 落库，卡片直接显示结果、
  // 不再进入编辑态（等效于在编辑框按回车保存）；为空则维持原行为进入编辑态
  createAnnotation(type, color, !!note, note)
  if (note) closeWordCard()
}

// ===== AI 释义（右键浮动栏「AI」/ 无选区工具条「解释本句」「总结该段」）=====
// 结果统一显示在右侧独立「AI 释义」站点的列表中（见 useAiExplain / AiExplainPanel），不再使用浮动卡片
const { explain: explainWithAi } = useAiExplain()
// 释义会话按文章分组（会话栏一级文章、二级对话），带上当前文章 id 与标题快照
function aiArticleRef() {
  return { articleId: String(route.params.id || ''), articleTitle: article.value?.title || '' }
}
function openAiExplain() {
  const sel = pendingSelection.value || lastSelection.value
  if (!sel?.text) return
  const paragraphText = paragraphs.value[sel.paragraphIndex] || ''
  explainWithAi({ mode: 'explain', text: sel.text, paragraphText, ...aiArticleRef() })
  annotToolbarVisible.value = false
  closeWordCard()
  cancelHoverLookup()
}
// 批注栏 🔊「朗读选中内容」：复用 ArticleReader 的 Edge TTS 实例在线合成并播放当前选区；
// 与高亮/下划线/AI 不同，点发音不收起批注栏，方便继续播或点其它按钮
function speakSelectedText() {
  const sel = pendingSelection.value || lastSelection.value
  if (!sel?.text?.trim()) return
  readerRef.value?.speakSelection?.(sel.text)
  closeWordCard()
  cancelHoverLookup()
}
// 无选区右键工具条「总结该段」：以 summarize 模式总结整段（中文）
function openAiSummarize(payload) {
  const text = String(payload?.text || '').trim()
  if (!text) return
  explainWithAi({ mode: 'summarize', text, ...aiArticleRef() })
  annotToolbarVisible.value = false
  closeWordCard()
  cancelHoverLookup()
}
// 无选区右键工具条「解释本句」：发送整段原文作为上下文，以 sentence 模式解释当前悬停句
// （本句中被红线标记的内容由 ArticleReader 收集后随 redlineTexts 一并发送给 AI 解释）
function openAiExplainSentence(payload) {
  const sentence = String(payload?.sentence || '').trim()
  if (!sentence) return
  const paragraphText = String(payload?.paragraphText || '').trim()
  const redlineTexts = Array.isArray(payload?.redlineTexts)
    ? payload.redlineTexts.map((s) => String(s || '').trim()).filter(Boolean)
    : []
  explainWithAi({ mode: 'sentence', text: sentence, paragraphText, redlineTexts, ...aiArticleRef() })
  annotToolbarVisible.value = false
  closeWordCard()
  cancelHoverLookup()
}
const annotationBridge = inject('annotationBridge', null)
const readerRef = ref(null) // 阅读器实例：红线镜像需要读写覆盖层 strokes

// 原阅读区左侧工具条的 6 个按钮已移入顶部工具栏；开关实体仍在 ArticleReader / useWordTts，
// 这里只做状态桥接（computed 读 expose 的 ref，方法转发到 readerRef）
const readSubtitleEnabled = computed(() => !!readerRef.value?.readSubtitleEnabled)
const audioStatusVisible = computed(() => !!readerRef.value?.audioStatusVisible)
const autoRedLine = computed(() => !!readerRef.value?.autoRedLine)
function toggleReadSubtitle() {
  readerRef.value?.toggleReadSubtitle?.()
}
function toggleAudioStatus() {
  readerRef.value?.toggleAudioStatus?.()
}
function toggleAutoRedLine() {
  readerRef.value?.toggleAutoRedLine?.()
}
function toggleAutoPronounce() {
  autoPronounce.value = !autoPronounce.value
}
// 就地更新桥接对象（而非每次重建引用）：HMR 热更新时旧实例卸载不会把新实例的桥接清空，
// NotePanel 的镜像批注与红线也不会因此短暂消失
let bridge = null
if (annotationBridge) {
  bridge = annotationBridge.value || (annotationBridge.value = {})
  Object.assign(bridge, {
    annotations,
    recentAnnotId,
    paragraphs,
    // 导出 ZIP 用文章标题命名（与 PDF 导出同源；NotePanel 读取时兼容 ref / 普通值）
    title: computed(() => article.value?.title || ''),
    findTextInParagraphs,
    // 首选入口：笔记侧已把选区换算成正文坐标，直接在正文标注（无文本匹配）
    annotateRange(pos, type, color, autoFill = false, note = null, noteAnchor = null) {
      return annotateAt(pos, type, color, autoFill, note, noteAnchor)
    },
    // 回退入口：只有英文行在正文中定位不到时才按文本搜（保留 oldId 以缩小范围）
    annotateText(text, type, color, autoFill = false, outerId = '', note = null, noteAnchor = null) {
      let pos = null
      if (outerId) {
        const outer = annotations.value.find((a) => a.id === outerId)
        const para = outer ? paragraphs.value[outer.paragraphIndex] : null
        if (para != null) {
          const k = normKey(text)
          // 在高亮/下划线所在整段里定位，而不是在其小区间内（整句比批注区间长，
          // 在小区间内 indexOf 必为 -1，等于失效）。限定同一段落可与行内坐标同源
          const idx = normKey(para).indexOf(k)
          if (idx !== -1) {
            pos = {
              paragraphIndex: outer.paragraphIndex,
              startOffset: idx,
              endOffset: idx + k.length,
              text: para.slice(idx, idx + k.length),
            }
          }
        }
      }
      if (!pos) pos = findTextInParagraphs(text)
      return annotateAt(pos, type, color, autoFill, note, noteAnchor)
    },
    // 笔记区词汇项右键：先复制词汇，再由 NotePanel 调本方法在鼠标位置打开正文批注工具栏；
    // 仅当正文内有选区（锚点 / 焦点都在 .reader-body 内）且能换算成段落偏移时打开，返回是否成功。
    openBodyAnnotToolbar(x, y) {
      const sel = window.getSelection?.()
      if (!sel || sel.isCollapsed || !sel.rangeCount) return false
      const inReader = (n) => {
        const el = n?.nodeType === 1 ? n : n?.parentElement
        return !!(el?.closest?.('.reader-body'))
      }
      if (!inReader(sel.anchorNode) || !inReader(sel.focusNode)) return false
      const offsets = getSelectionOffsets(paragraphs)
      if (!offsets || !offsets.text || offsets.text.length < 1) return false
      pendingSelection.value = offsets
      lastSelection.value = offsets
      annotToolbarPos.value = { x: Math.round(x), y: Math.round(y) - 24 }
      annotToolbarEnabled.value = true
      annotToolbarVisible.value = true
      return true
    },
    // 供笔记侧在指定坐标弹出批注卡片（笔记面板里那个词的下方）
    showCardAt(annotation, x, y, autoFill = false) {
      // 锁定：否则鼠标停在英文行上会在 200ms 后把卡片切回主批注
      // （「在高亮中标下划线」时主批注仍是高亮，会看不到刚建的下划线的注释框）
      lockCard()
      activeAnnotation.value = annotation
      annotCardPos.value = { x, y }
      annotCardVisible.value = true
      // 与正文工具栏标注一致：autoFill=false（右键 / 工具栏）时立即进入编辑并聚焦输入框；
      // autoFill=true（e / w 快捷键已自动填充内容）时不强制聚焦
      immediateEdit.value = !autoFill
    },
    // 笔记侧标注后据此判断是否要跳过「立即弹卡片」：原型词面板待选择时由面板接管，
    // 点选注入后再按 notePos 把卡片定位回笔记里的词旁（与正文快捷键同一条链路）。
    isProtoPickPending() {
      return protoPick.value.pending
    },
    // 查词（与正文选中一致）与批注卡片交互
    onTextSelection: (x, y) => onTextSelection(x, y),
    onAnnotMouseEnter: (e, a) => onAnnotMouseEnter(e, a),
    onAnnotMouseLeave: () => onAnnotMouseLeave(),
    onAnnotClick: (e, a) => onAnnotClick(e, a),
    // 红线镜像：笔记侧读取同一份 strokes，并复用覆盖层的增 / 删入口（仍走原写入器落库）
    redlines: computed(() => readerRef.value?.redlines || []),
    addRedLineRange: (pos) => readerRef.value?.addRedLineRange?.(pos) || false,
    deleteRedLineGroup: (groupId) => readerRef.value?.deleteRedLineGroup?.(groupId) || false,
  })
}
onUnmounted(() => {
  if (annotationBridge && annotationBridge.value === bridge) annotationBridge.value = null
})

// ===== PDF 导出用的文章视图 =====
// 导出按钮直接使用当前 article；正文归一在 PdfExportButton 里与阅读器对齐。

// ===== 编辑状态 =====
const isEditing = ref(false)
const editTitle = ref('')
const editContent = ref('')
const saving = ref(false)
const canSave = computed(() => !saving.value && editTitle.value.trim())

function normalizeContent(text) {
  const paras = text.split('\n').filter((l) => l.trim())
  return paras.join('\n\n')
}

function startEdit() {
  if (!article.value) return
  closeWordCard()
  closeAnnotationCard()
  // 保存阅读器的滚动位置
  const readerContent = document.querySelector('.reader .reader-content')
  savedScrollPos.value = readerContent ? readerContent.scrollTop : 0
  editTitle.value = article.value.title || ''
  editContent.value = normalizeContent(article.value.content || '')
  // 归零：本次编辑若未改正文（或取消），重新挂载的阅读器不应触发强制重下
  audioForceTick.value = 0
  isEditing.value = true
}

const editorRef = ref(null)
const savedScrollPos = ref(0)

// ===== 正文滚动位置记忆：刷新 / 重进后自动回到上次阅读位置 =====
const readerScrollKey = computed(() => `readerScroll:${route.params.id || ''}`)
function readReaderScroll() {
  try {
    return Number(localStorage.getItem(readerScrollKey.value) || 0) || 0
  } catch (e) {
    return 0
  }
}
function saveReaderScroll(top) {
  try {
    localStorage.setItem(readerScrollKey.value, String(Math.round(top || 0)))
  } catch (e) {
    /* 忽略 */
  }
}
// 恢复：既写入 prop（阅读器挂载时据此恢复），也直接落到 DOM（DOM 已渲染时立即生效）
function applyReaderScroll() {
  const top = readReaderScroll()
  if (!top) return
  savedScrollPos.value = top
  const el = document.querySelector('.reader .reader-content')
  if (el) el.scrollTop = top
}
// 滚动即记忆：scroll 事件不冒泡，故用捕获阶段监听并识别正文滚动容器
let _readerScrollTimer = null
function onReaderScrollPersist(e) {
  const t = e.target
  if (!t || !t.classList || !t.classList.contains('reader-content')) return
  cancelHoverLookup() // 滚动时单词位置改变，立即收起悬停词卡
  clearTimeout(_readerScrollTimer)
  _readerScrollTimer = setTimeout(() => saveReaderScroll(t.scrollTop), 200)
}

async function saveEdit() {
  if (!article.value) return
  saving.value = true
  // 保存前快照当前段落文本：保存后与新正文对比，仅段落文本真的变化才触发音频状态刷新
  const prevParagraphs = paragraphs.value.slice()
  // 保存编辑器的滚动位置（在切回阅读器前读取 DOM）
  const editorContent = document.querySelector('.reader .reader-content')
  savedScrollPos.value = editorContent ? editorContent.scrollTop : 0
  const html = editorRef.value?.getContent?.() || ''
  const div = document.createElement('div')
  div.innerHTML = html
  // 输入侧清洗：落库前归一弯引号（弯单引号 → '，弯双引号 → "）
  const plainText = normalizeQuotes(
    Array.from(div.children)
      .map((el) => el.textContent)
      .filter(Boolean)
      .join('\n\n'),
  )
  const ok = await store.updateArticle(article.value.id, {
    title: editTitle.value,
    content: plainText || html,
  })
  saving.value = false
  if (ok) {
    isEditing.value = false
    // 只有段落文本真的变了才通知阅读器重建音频状态：只改标题 / 仅换行空白差异都跳过
    const nextParagraphs = paragraphs.value
    const contentChanged =
      nextParagraphs.length !== prevParagraphs.length ||
      nextParagraphs.some((p, i) => p !== prevParagraphs[i])
    if (contentChanged) audioForceTick.value = 1
  } else {
    notifyError('保存失败')
  }
}

function cancelEdit() {
  // 保存编辑器的滚动位置
  const editorContent = document.querySelector('.reader .reader-content')
  savedScrollPos.value = editorContent ? editorContent.scrollTop : 0
  isEditing.value = false
}

// ===== 导航 =====
// 笔记面板（左）与 AI 面板（右）由 App 常驻渲染，不再提供开关
// 选区已在正文存在时，按选区位置立即发起一次划词查词（非悬停）
function lookupCurrentSelection() {
  const sel = window.getSelection?.()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false
  if (!normalizeLookupText(sel.toString())) return false
  const rects = Array.from(sel.getRangeAt(0).getClientRects()).filter((r) => r.width > 0 && r.height > 0)
  const r = rects[rects.length - 1] || rects[0]
  onTextSelection(r?.left ?? window.innerWidth / 2, r?.bottom ?? window.innerHeight / 2)
  return true
}
// 工具栏「查词」下拉：与 Ctrl+Shift+Z 等价，切换手动查词卡片
function toggleManualWord() {
  showManualCard.value = !showManualCard.value
  if (showManualCard.value) {
    const text = normalizeLookupText(window.getSelection?.()?.toString())
    if (text) manualQueryText.value = text
  }
}
// 工具栏「查词」下拉：与 T 键等价，切换自动查词；已有选中内容时开启即直接查词
function toggleAutoWord() {
  wordLookupEnabled.value = !wordLookupEnabled.value
  if (!wordLookupEnabled.value) {
    if (showWordCard.value) closeWordCard()
  } else {
    lookupCurrentSelection()
  }
}
// 工具栏「查词」下拉：独立切换悬停查词
function toggleHoverWord() {
  toggleHoverLookup()
}
// 批注卡优先：批注卡片显示或正在编辑注释时不弹悬停词卡
function onWordHover(word, x, y) {
  if (annotCardVisible.value || isAnnotEditing.value) return
  scheduleHoverLookup(word, x, y)
}

async function goBack() {
  cancelHoverLookup()
  if (article.value) await store.navigateTo(article.value.folderId)
  router.push('/')
}

// ===== 填写批注注释（查词结果返回后）=====
// 两个来源：划词卡片查词(wordResult) 与 批注专用查词(annotationLookupResult)，
// 任一返回新词都可回填 pendingNoteFill。
function fillPendingNote(result) {
  if (!result.word || !pendingNoteFill.value) return
  // 只回填与本次标注词一致的查词结果，避免划词卡片残留旧词串入。
  // 归一化忽略大小写 / 撇号 / 连字符：查词 word 会剥掉这些符号（don't→dont）。
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const ann = annotations.value.find((a) => a.id === pendingNoteFill.value)
  if (!ann || norm(result.word) !== norm(ann.text)) return
  const note = buildNoteFromLookup(result)
  if (note) {
    ann.note = note
    updateAnnotation(pendingNoteFill.value, note)
  }
  pendingNoteFill.value = null
}
watch(() => wordResult.value.word, () => { if (!maybeOpenPrototypePicker()) fillPendingNote(wordResult.value) })
watch(() => annotationLookupResult.value.word, () => { if (!maybeOpenPrototypePicker()) fillPendingNote(annotationLookupResult.value) })

// 若批注创建时查词已完成（annotateAt 会先 await），立即回填，不等 watch
watch(pendingNoteFill, (id) => {
  if (id && annotationLookupResult.value.word) {
    nextTick(() => { if (!maybeOpenPrototypePicker()) fillPendingNote(annotationLookupResult.value) })
  }
})

// ===== 原型词选择面板（标注快捷键 E/W 命中单词且有原型词时）=====
// 单个单词才参与：短语 / 多词结果不弹面板，保持原自动填充行为。
// pending：面板处于「等待用户点选释义」状态，此时取消（点面板外 / ✕ / Esc）会删除刚建的空批注
const protoPick = ref({
  visible: false,
  pending: false,
  results: [],
  annId: null,
  x: 0,
  y: 0,
  notePos: null, // 笔记侧标注时记住选区位置，注入后把批注卡片定位回笔记里的词旁
})
const protoPickRef = ref(null)
const SINGLE_WORD_RE = /^[a-z]+(?:-[a-z]+)?$/
// 查词结果返回时若正处于「等待原型词选择」状态，弹面板代替自动填充；返回 true 表示已接管。
function maybeOpenPrototypePicker() {
  if (!protoPickWait || !protoPickWait.annId) return false
  const { annId, word, baseX, baseY, notePos } = protoPickWait
  // 两个查词源都可能残留旧词：只取与本次标注词一致的那个结果。
  const result = [annotationLookupResult.value, wordResult.value]
    .find((r) => r.word && r.word.toLowerCase() === word)
  if (!result) return false
  protoPickWait = null
  if (!result.prototypes?.length || !SINGLE_WORD_RE.test(result.word.toLowerCase())) return false
  // 与自动查词卡片同一套定位：基准点为选词位置（标注时已保存），首帧估算、渲染后按真实尺寸精算
  const pos = computeFloatingPos(baseX, baseY, { maxWidth: 320, anchorPad: cardAnchorPad.value })
  protoPick.value = {
    visible: true,
    pending: true,
    results: [result, ...result.prototypes],
    annId,
    x: pos.x,
    y: pos.y,
    notePos: notePos || null,
  }
  pendingNoteFill.value = null // 面板接管注入，取消普通自动填充
  // 面板出现时立即收起自动查词卡片与批注卡片，避免遮挡选择；注入后由 injectPrototypePick 只恢复批注卡片
  closeWordCard()
  closeAnnotationCard()
  nextTick(() => {
    if (!protoPickRef.value || !protoPick.value.visible) return
    const r = protoPickRef.value.getBoundingClientRect()
    const exact = computeFloatingPos(baseX, baseY, {
      width: r.width,
      height: r.height,
      anchorPad: cardAnchorPad.value,
    })
    protoPick.value = { ...protoPick.value, x: exact.x, y: exact.y }
  })
  return true
}
let protoPickWait = null // { annId, word, baseX, baseY }：E/W 创建批注后等待查词结果，命中单词才置位
function closePrototypePicker() {
  protoPick.value = { ...protoPick.value, visible: false }
  protoPickWait = null
}
// 取消本次标注：面板处于待选择状态时，删除刚建的空批注，当作这次标注没发生
function cancelPrototypePick() {
  const wasPending = protoPick.value.pending
  const annId = protoPick.value.annId
  closePrototypePicker()
  protoPick.value = { ...protoPick.value, pending: false, annId: null }
  if (wasPending && annId) {
    deleteAnnotation(annId).catch(() => {})
    closeAnnotationCard()
  }
}
// 面板处于待选择状态时，点击面板以外区域即取消本次标注（捕获阶段，先于面板内 @click）
function onProtoPickOutside(e) {
  if (!protoPick.value.visible || !protoPick.value.pending) return
  if (e.target.closest?.('.proto-pick-panel')) return
  cancelPrototypePick()
}
// 滚轮：面板有内容时允许原生滚动；滚到边界则阻断，避免穿透到下层文章
function onProtoPickWheel(e) {
  const scroller = protoPickRef.value
  if (!scroller) return
  const atTop = scroller.scrollTop <= 0
  const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1
  const canScroll = (e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom)
  if (canScroll) {
    e.stopPropagation()
  } else {
    e.preventDefault()
    e.stopPropagation()
  }
}
function injectPrototypePick(result) {
  const annId = protoPick.value.annId
  const notePos = protoPick.value.notePos
  // 先清待选择标志：面板一旦点选注入，后续点击面板外不再算「取消本次标注」
  protoPick.value = { ...protoPick.value, pending: false }
  let injected = null
  if (annId && result.word) {
    const note = buildNoteFromLookup(result)
    if (note) {
      injected = annotations.value.find((a) => a.id === annId)
      if (injected) injected.note = note
      updateAnnotation(annId, note).catch(() => {})
    }
  }
  closePrototypePicker()
  // 只恢复批注卡片并显示刚注入的释义；自动查词卡片保持关闭，不重新自动打开。
  // 注入 note 会触发 annotations 深层 watch → paragraphSegments 重算 → .annotated DOM 重渲染，
  // nextTick 太早会按 data-annot-id 找不到目标；与 createAnnotation 弹卡片一致延时到 DOM 就绪。
  if (injected) {
    setTimeout(() => {
      if (notePos) {
        // 笔记侧标注：注入后卡片回到笔记里刚标注的词旁（与 NotePanel.locateCard 同一落点）
        const el = document.querySelector(`.note-root [data-annot-id~="${injected.id}"]`)
        const r = el && el.getBoundingClientRect()
        const card = annotationBridge.value && annotationBridge.value.showCardAt
        if (card) card(injected, r && (r.left || r.top) ? r.left : notePos.x, r && (r.bottom || r.top) ? r.bottom : notePos.y, true)
        return
      }
      showAnnotCardForAnnotation(injected)
      // 重渲染较慢时再兜底一次：仍未显示（找不到 DOM）才重试
      if (!annotCardVisible.value) setTimeout(() => showAnnotCardForAnnotation(injected), 120)
    }, 100)
  }
}

// ===== 书签（同文件夹文章导航）=====
const showBookmarksPanel = ref(false)
const folderArticles = ref([])
const folderName = ref('') // 当前文章所在文件夹名称（书签面板头部显示）

function toggleBookmarks() {
  showBookmarksPanel.value = !showBookmarksPanel.value
}

async function loadFolderArticles() {
  if (!article.value?.folderId) {
    folderArticles.value = []
    folderName.value = ''
    return
  }
  // 文件夹树可能尚未加载（直接打开文章 URL 时 FileExplorer 未挂载），按需补一次；
  // loadFolders 内部已捕获异常，取不到名称时留空，不影响下面的文章列表
  if (!store.initialized) await store.loadFolders()
  folderName.value = store.folders[article.value.folderId]?.name || ''
  try {
    const res = await fetchArticles(article.value.folderId)
    if (res.status === 'ok') {
      // 与文件夹列表共用排序：支持前导数字与 "Page11-..." 页码格式
      folderArticles.value = res.data.sort(compareArticlesByTitle)
    }
  } catch (err) {
    console.error('加载同文件夹文章失败:', err)
  }
}

// 点击书签条目跳转：仅切换文章，不关闭面板，方便连续浏览同文件夹文章。
// 面板关闭统一交给「点击面板以外区域」(BookmarksPanel overlay @click.self) 与 ✕ 按钮。
function goToArticle(articleId) {
  router.push(`/article/${articleId}`)
}

async function loadArticle(id) {
  loadingArticle.value = true
  localStorage.setItem('lastPage', `article:${id}`)
  try {
    const res = await fetchArticle(id)
    if (res.status === 'ok') {
      store.articles[id] = res.data
      store.touchArticle(id) // 刷新文章缓存 LRU，避免常被当作淘汰候选
    } else console.error('获取文章失败:', res)
  } catch (err) {
    console.error('获取文章异常:', err)
  }
  loadingArticle.value = false
  // 等批注落位：它会重算 paragraphSegments 并再改一次正文 DOM
  await loadAnnotations()
  loadFolderArticles()
  // 正文渲染完成后回到上次阅读位置（刷新 / 重进）
  await nextTick()
  applyReaderScroll()
  // 通知画布：此刻正文 DOM 才稳定，可重算 scrollHeight 与段落锚点
  contentReadyTick.value++
  // 从文件管理器搜索进入（?q=）：开启查找模式，高亮所有匹配并滚到第一个命中。
  // 放在正文 DOM 稳定后触发，ArticleReader 的 nonce watch 会 nextTick 后定位。
  const q = normalizeQuery(route.query.q)
  findMode.value = !!q
  if (q) {
    startFind?.(q)
  } else {
    // 无查找词进入（含文章间切换）：清掉上一篇文章可能残留的查找高亮
    clearFind?.()
  }
}

// 立即加载文章（setup 期间执行，不依赖任何生命周期）
const articleId = route.params.id
if (articleId) {
  loadArticle(articleId)
}

// 文章切换时重新加载
watch(
  () => route.params.id,
  async (newId) => {
    if (newId) await loadArticle(newId)
  },
)

// ===== 滚动关闭卡片 =====
function onReaderScrollAway() {
  closeWordCard()
  cancelHoverLookup()
  hideAnnotToolbar()
  closeAnnotationCard()
}

// ===== 快捷键 =====
// 查找模式下回车跳正文下一个命中：与 NotePanel.nextReaderHit 同一套 data-hit-index 口径。
// 这里自行跳转并 stopPropagation，避免 NotePanel 的 window 级回车处理器重复跳两个。
function nextFindHit() {
  const body = document.querySelector('.reader .reader-body')
  if (!body) return false
  const marks = body.querySelectorAll('mark.reader-hit')
  if (!marks.length) return false
  const count = new Set(Array.from(marks).map((m) => Number(m.getAttribute('data-hit-index')))).size
  if (!count) return false
  readerHit.index = (readerHit.index + 1) % count
  scrollToReaderHit(body, readerHit.index, '.reader .reader-content')
  return true
}

function onAnnotShortcut(e) {
  // 分两段：① 控制类（开关查词卡片 / 画布 / 各侧栏）不依赖正文选区，且在侧栏（笔记 / AI 面板）内也要能用，
  //          故统一前置处理，不参与下方的侧栏 / 笔记选区让位；
  //        ② 正文标注类（e / w）依赖正文选区，保留让位逻辑，侧栏与笔记英文行内交给 NotePanel。
  if (isEditing.value) {
    if (e.ctrlKey && (e.key === 'Enter' || e.key === 's' || e.key === 'S')) {
      e.preventDefault()
      saveEdit()
    }
    return
  }
  if (e.key === 'Escape') {
    // 原型词选择面板优先消费 Esc：只关面板，不触发关闭浮层 / 返回上一级
    if (protoPick.value.visible) {
      e.preventDefault()
      cancelPrototypePick()
      return
    }
    // F 浮动查找栏打开时：Esc 先关它，不触发退出高亮 / 返回列表
    if (searchOpen.value) {
      e.preventDefault()
      closeSearch()
      return
    }
    // 查找模式：Esc 只退出查找高亮，不返回上一级；ArticleReader 捕获阶段的朗读 Esc 已各自处理
    if (findMode.value) {
      e.preventDefault()
      e.stopPropagation()
      clearFind?.()
      findMode.value = false
      return
    }
    // 笔记卡片重新录入中（.card-edit 仅在 editingIndex >= 0 时存在）：Esc 由 NotePanel
    // 的 window 级处理器取消本次录入；该处理器晚于本处触发，故这里必须让位，避免退出文章。
    if (document.querySelector('.card-edit')) return
    // 一次 Esc 只做一件事：有卡片 / 工具栏 / 集中面板等浮层时先关浮层，
    // 无浮层才返回上一级（文章页 → 首页所属文件夹），避免一次退多级。
    // 手动查词卡片不在此列：它默认常驻，Esc 只关它的联想层（由 ManualWordCard 自己处理），
    // 这里既不关闭它、也不把它算作需要让位的浮层。
    const hasOverlay =
      showWordCard.value ||
      showHoverCard.value ||
      annotCardVisible.value ||
      annotToolbarVisible.value ||
      !!document.querySelector('.marked-panel')
    window.getSelection()?.removeAllRanges()
    closeWordCard()
    cancelHoverLookup()
    closeAnnotationCard()
    hideAnnotToolbar()
    if (hasOverlay) return
    goBack()
    return
  }

  // 精确匹配 Ctrl+Shift+T：独立开关「悬停查词」（不带 Alt / Meta，且必须是 T 键）
  if (
    e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey &&
    e.code === 'KeyT' && (e.key === 'T' || e.key === 't')
  ) {
    e.preventDefault()
    toggleHoverWord()
    return
  }
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && (e.key === 'Z' || e.key === 'z')) {
    e.preventDefault()
    showManualCard.value = !showManualCard.value
    return
  }
  const tag = document.activeElement?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  // f 键（无修饰键）：唤出浮动查找栏；正文有选中内容则注入查找，结果新标签页打开
  const isFindKey =
    !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'KeyF' || e.key === 'f' || e.key === 'F')
  if (isFindKey) {
    e.preventDefault()
    openFindBar()
    return
  }
  // 查找模式：回车在正文命中间循环跳转，阻止冒泡避免 NotePanel 的 window 级回车重复跳
  if (findMode.value && e.key === 'Enter') {
    if (nextFindHit()) {
      e.preventDefault()
      e.stopPropagation()
    }
    return
  }
  // q 键：统一删除仲裁，按 红线 → 高亮 → 下划线 每次删一个
  const isDeleteKey = !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'KeyQ' || e.key === 'q' || e.key === 'Q')
  if (isDeleteKey) {
    e.preventDefault()
    if (deleteArbiter.redline?.()) return
    if (deleteNextAnnotation()) return
    return
  }
  // i 键：开关书签索引面板（与点击左侧书签按钮等价）。
  // 要求无修饰键：Ctrl+I 已由 vite-plugin-vue-devtools 用作组件检查器开关。
  const isBookmarkKey =
    !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'KeyI' || e.key === 'i' || e.key === 'I')
  if (isBookmarkKey) {
    e.preventDefault()
    toggleBookmarks()
    return
  }

  // t 键（无修饰键）：全局开关自动查词，避免与 Ctrl+Shift+T（悬停查词）混淆
  const isT =
    !e.ctrlKey && !e.metaKey && !e.altKey &&
    (e.code === 'KeyT' || e.key === 't' || e.key === 'T')
  if (isT) {
    e.preventDefault()
    toggleAutoWord()
    return
  }

  // ===== ② 正文标注类（e / w）：依赖正文选区，侧栏 / 笔记选区内让位给 NotePanel =====
  const isE = e.code === 'KeyE' || e.key === 'e' || e.key === 'E'
  const isW = e.code === 'KeyW' || e.key === 'w' || e.key === 'W'
  if (!isE && !isW) return
  // 焦点在侧面板（笔记 / AI）或批注卡片 / 手动查词卡片内时不处理：
  // 侧栏的 e / w 由 NotePanel 处理，卡片内选中是给用户复制 / 编辑用的，不触发正文查词标注。
  if (e.target.closest && e.target.closest('.side-panel, .annot-card, .manual-word-card')) return
  // 选区落在笔记面板（含笔记英文行）或上述卡片内时同样让位。
  // 否则会沿用正文陈旧的 pendingSelection（创建后即被置空），
  // 表现为只能标注一次、且反复标到同一处内容上
  const _sel = window.getSelection && window.getSelection()
  if (_sel && _sel.anchorNode) {
    const _n = _sel.anchorNode
    const _el = _n.nodeType === 1 ? _n : _n.parentElement
    if (_el && _el.closest && _el.closest('.note-root, .annot-card, .manual-word-card')) return
  }

  e.preventDefault()
  const sel = window.getSelection()
  const hasActiveSel = sel && !sel.isCollapsed
  const offsets = getSelectionOffsets(paragraphs) || (hasActiveSel ? lastSelection.value : null)
  if (!offsets) return
  pendingSelection.value = offsets

  // 单个单词（原型词功能只对此生效）：创建批注时挂起等待查词结果，命中原型词则弹选择面板。
  // 归一化与查词侧 lookupForAnnotation 一致：剥掉两端标点（intact. → intact），否则带句点的选区
  // 会被 SINGLE_WORD_RE 判为「非单词」而不弹面板。
  const normalizedSel = String(offsets.text).toLowerCase().replace(/[^a-z\s-]/g, '').trim()
  const isSingleWordSel = SINGLE_WORD_RE.test(normalizedSel)
  // 面板定位基准点：必须在 createAnnotation 清空选区前取好选区矩形（与自动查词卡片同源的选词位置）
  const selRect = window.getSelection()?.rangeCount ? window.getSelection().getRangeAt(0).getBoundingClientRect() : null
  const baseX = selRect?.left ?? 200
  const baseY = selRect?.bottom ?? 120
  // 无论自动查词开关如何，标注都发起「本次标注词」的专属查词：
  // 挂起的批注内容只由 annotationLookupResult 回填，不依赖会残留旧词的划词卡片 wordResult
  lookupForAnnotation(offsets.text)

  const annPromise = createAnnotation(isE ? 'highlight' : 'underline', isE ? '#FFEB3B' : '#e74c3c', true)
  if (isSingleWordSel) {
    Promise.resolve(annPromise).then((annId) => {
      if (!annId) { protoPickWait = null; return }
      protoPickWait = { annId, word: normalizedSel, baseX, baseY }
      // 查词结果可能早于 createAnnotation 返回：此处主动再判一次
      maybeOpenPrototypePicker()
    })
  }
}

// ===== 生命周期 =====
onMounted(() => {
  document.addEventListener('keydown', onAnnotShortcut)
  document.addEventListener('mousedown', onFindDocClick)
  document.addEventListener('mousedown', onProtoPickOutside, true)
  document.addEventListener('mouseup', onMouseUpHandler)
  document.addEventListener('mousedown', onClearSelection)
  document.addEventListener('click', onGlobalClick)
  document.addEventListener('click', onGlobalWordCardClick)
  document.addEventListener('scroll', onReaderScrollPersist, true)
})

function onMouseUpHandler(e) {
  // 划词/正文点击优先收起悬停词卡；点击词卡内部（音标发音、复制等）不能把卡片关掉
  if (!e.target?.closest?.('.word-card')) cancelHoverLookup()
  onMouseUp(e, paragraphs)
  // 批注卡片 / 手动查词卡片内的选中是给用户复制、编辑用的，不自动填充查词
  if (e.target.closest?.('.annot-card, .manual-word-card')) return
  // 手动查词卡片开启时，选中文本自动填充查询
  if (showManualCard.value) {
    const selection = window.getSelection()
    const raw = selection?.toString()
    const text = normalizeLookupText(raw)
    if (text) {
      manualQueryText.value = text
    }
  }
}
function onGlobalWordCardClick(e) {
  if (showWordCard.value && !e.target.closest('.word-card')) closeWordCard()
  if (showHoverCard.value && !e.target.closest('.word-card')) closeHoverCard()
}

// 点击已选中的文本时清除选中（用 mousedown，此时选中来自上次鼠标事件，不是本次刚创建的）
// 仅处理左键：右键用于打开浮动批注栏，不能在此清除选区
function onClearSelection(e) {
  if (e.button !== 0) return
  const curSel = window.getSelection()
  if (curSel && !curSel.isCollapsed && curSel.containsNode(e.target, true)) {
    curSel.removeAllRanges()
    closeWordCard()
    cancelHoverLookup()
    hideAnnotToolbar()
  }
}

// 正文右键选中文本时打开浮动批注栏（启用并定位到光标处的现有工具栏逻辑）
function onReaderContextMenu(e) {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed) return // 无选区：保留系统右键菜单
  e.preventDefault() // 有选区：阻止系统菜单，改用自己的浮动栏
  annotToolbarEnabled.value = true // 打开浮动批注栏
  onMouseUp(e, paragraphs) // 复用现有定位/显示逻辑（同步 pendingSelection 与位置）
}

onUnmounted(() => {
  document.removeEventListener('keydown', onAnnotShortcut)
  document.removeEventListener('mousedown', onFindDocClick)
  document.removeEventListener('mousedown', onProtoPickOutside, true)
  document.removeEventListener('mouseup', onMouseUpHandler)
  document.removeEventListener('mousedown', onClearSelection)
  document.removeEventListener('click', onGlobalClick)
  document.removeEventListener('click', onGlobalWordCardClick)
  document.removeEventListener('scroll', onReaderScrollPersist, true)
  if (_readerScrollTimer) clearTimeout(_readerScrollTimer)
  cleanupLookup()
  cleanupAnnotTimers()
})
</script>

<template>
  <div class="page" :class="{ 'page-fixed': isEditing }">
    <div class="page-inner">
      <ArticleToolbar
        :is-editing="isEditing"
        :saving="saving"
        :can-save="canSave"
        :timer-display="timerDisplay"
        :read-stats="readStats"
        :word-count="wordCount"
        :manual-card-visible="showManualCard"
        :auto-word-enabled="wordLookupEnabled"
        :hover-word-enabled="hoverLookupEnabled"
        :font-size="fontSize"
        :article="article"
        :annotations="annotations"
        :annotations-landscape="annotationsLandscape"
        :draw-mode="drawMode"
        :read-subtitle-enabled="readSubtitleEnabled"
        :audio-status-visible="audioStatusVisible"
        :auto-red-line="autoRedLine"
        :auto-pronounce="autoPronounce"
        @back="goBack"
        @start-edit="startEdit"
        @cancel-edit="cancelEdit"
        @save-edit="saveEdit"
        @toggle-timer="toggleTimer"
        @toggle-manual-word="toggleManualWord"
        @toggle-auto-word="toggleAutoWord"
        @toggle-hover-word="toggleHoverWord"
        @change-font-size="changeFontSize"
        @toggle-bookmarks="toggleBookmarks"
        @toggle-read-subtitle="toggleReadSubtitle"
        @toggle-audio-status="toggleAudioStatus"
        @toggle-auto-red-line="toggleAutoRedLine"
        @toggle-auto-pronounce="toggleAutoPronounce"
        @toggle-annotations-landscape="annotationsLandscape = !annotationsLandscape"
      />
      <template v-if="article">
        <ArticleReader
          v-if="!isEditing"
          ref="readerRef"
          :article="article"
          :paragraph-segments="paragraphSegments"
          :draw-mode="drawMode"
          :draw-color="drawColor"
          :article-id="route.params.id"
          :content-ready-tick="contentReadyTick"
          :audio-force-tick="audioForceTick"
          :font-size="fontSize"
          :scroll-top="savedScrollPos"
          :hover-lookup-enabled="hoverLookupEnabled"
          @word-hover="onWordHover"
          @word-hover-leave="scheduleHoverClose"
          @word-hover-cancel="cancelHoverLookup"
          @annot-mouse-enter="onAnnotMouseEnter"
          @annot-mouse-leave="onAnnotMouseLeave"
          @annot-click="onAnnotClick"
          @scroll-away="onReaderScrollAway"
          @contextmenu="onReaderContextMenu"
          @read-stats="readStats = $event"
          @summarize="openAiSummarize"
          @explain-sentence="openAiExplainSentence"
        />
        <ArticleEditor
          v-else
          ref="editorRef"
          :title="editTitle"
          :content="editContent"
          :saving="saving"
          :scroll-top="savedScrollPos"
          :font-size="fontSize"
          @update:title="editTitle = $event"
          @save="saveEdit"
          @cancel="cancelEdit"
        />
      </template>
      <div v-else-if="loadingArticle" class="not-found">加载中...</div>
      <div v-else class="not-found">Article not found.</div>
    </div>
    <AnnotToolbar
      :visible="annotToolbarVisible && annotToolbarEnabled"
      :position="annotToolbarPos"
      @highlight="annotateFromClipboard('highlight', '#FFEB3B')"
      @underline="annotateFromClipboard('underline', '#e74c3c')"
      @speak="speakSelectedText"
      @ai="openAiExplain"
    />
    <WordCard
      :word="selectedWord"
      :result="wordResult"
      :visible="showWordCard"
      :position="wordCardPos"
      :anchor-pad="cardAnchorPad"
      :retry="retryLookup"
      @close="closeWordCard"
      @retry="retryLookup"
    />
    <!-- 悬停查词卡片：与划词卡片独立，不自动发音，鼠标移到卡片上保留宽限 -->
    <WordCard
      :word="hoverWord"
      :result="hoverResult"
      :visible="showHoverCard"
      :position="hoverCardPos"
      :anchor-pad="cardAnchorPad"
      :auto-play="false"
      @close="closeHoverCard"
      @card-mouse-enter="onHoverCardEnter"
      @card-mouse-leave="onHoverCardLeave"
    />
    <ManualWordCard
      :visible="showManualCard"
      :auto-query-text="manualQueryText"
      @close="showManualCard = false"
      @auto-query-consumed="manualQueryText = ''"
    />
    <AnnotationCard
      :annotation="activeAnnotation || {}"
      :visible="annotCardVisible"
      :position="annotCardPos"
      :anchor-pad="cardAnchorPad"
      :start-editing="immediateEdit"
      @close="closeAnnotationCard"
      @save="saveAnnotationNote"
      @delete="deleteAnnotation"
      @edit-started="immediateEdit = false"
      @mouseenter="onAnnotCardMouseEnter"
      @mouseleave="onAnnotCardMouseLeave"
      @editing-changed="isAnnotEditing = $event"
    />
    <!-- 书签左侧面板 -->
    <BookmarksPanel
      :visible="showBookmarksPanel"
      :articles="folderArticles"
      :folder-name="folderName"
      :current-article-id="route.params.id"
      @close="showBookmarksPanel = false"
      @select="goToArticle"
    />
    <!-- F 浮动查找栏：全库查找文章，结果新标签页打开 -->
    <Teleport to="body">
      <div v-if="searchOpen" class="article-find-bar">
        <div class="article-find-row">
          <input
            ref="findInputRef"
            v-model="searchQuery"
            class="article-find-input"
            type="text"
            placeholder="查找文章（标题 / 正文）..."
            spellcheck="false"
            @input="onSearchInput"
            @focus="onSearchFocus"
          />
          <button class="article-find-close" title="关闭（Esc）" @click="closeSearch">✕</button>
        </div>
        <div v-if="searching" class="article-find-status">查找中...</div>
        <template v-else>
          <div v-if="searchSearched && !searchResults.length" class="article-find-status">未找到匹配文章</div>
          <div v-else-if="searchResults.length" class="article-find-status">找到 {{ searchResults.length }} 篇（新标签页打开）</div>
          <div
            v-for="item in searchResults"
            :key="item.id"
            class="article-find-result"
            @click="openResult(item)"
          >
            <div class="article-find-result-title">
              <span>{{ item.title }}</span>
              <span v-if="item.matchInTitle" class="article-find-tag">标题</span>
            </div>
            <div v-if="item.snippet" class="article-find-result-snippet" v-html="highlightedSnippet(item)"></div>
          </div>
        </template>
      </div>
    </Teleport>
    <!-- 原词 + 原型词选择面板：E/W 标注命中单词且查词有原型词时弹出，点选注入批注 -->
    <Teleport to="body">
      <div
        v-if="protoPick.visible"
        ref="protoPickRef"
        class="proto-pick-panel"
        :style="{ left: protoPick.x + 'px', top: protoPick.y + 'px' }"
        @wheel="onProtoPickWheel"
      >
        <div class="proto-pick-head">
          <span>选择要注入批注的释义</span>
          <button class="proto-pick-close" title="关闭" @click="cancelPrototypePick">✕</button>
        </div>
        <div class="proto-pick-list">
          <div
            v-for="(r, ri) in protoPick.results"
            :key="ri"
            class="proto-pick-item"
            :class="{ 'is-target': ri === 0 }"
            @click="injectPrototypePick(r)"
          >
            <div class="proto-pick-word">
              {{ r.word }}
              <span v-if="ri === 0" class="proto-pick-badge">原词</span>
              <span v-else class="proto-pick-badge proto">原型词</span>
            </div>
            <div class="proto-pick-line">
              <span v-if="r.phonetic_uk">英 {{ r.phonetic_uk }}</span>
              <span v-if="r.phonetic_us">美 {{ r.phonetic_us }}</span>
            </div>
            <div v-if="r.definitions?.length" class="proto-pick-defs">
              <div v-for="(d, di) in r.definitions" :key="di">{{ d.part_of_speech }} {{ d.translation }}</div>
            </div>
            <div v-else-if="r.translation" class="proto-pick-defs">{{ r.translation }}</div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.page {
  height: 100vh;
  overflow: hidden;
  background: #f8f5f0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0;
  position: relative;
}
.page-inner {
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.page-fixed {
  height: 100vh;
  overflow: hidden;
  padding-bottom: 0;
}
.not-found {
  color: #999;
  font-size: 16px;
  margin-top: 60px;
}
/* 原词 + 原型词选择面板（Teleport 到 body，需非 scoped 才能命中：用 :global 包一层） */
:global(.proto-pick-panel) {
  position: fixed;
  z-index: 12000;
  width: 320px;
  max-height: 60vh;
  overflow-y: auto;
  background: #fff;
  border: 1px solid #dbe3ef;
  border-radius: 8px;
  box-shadow: 0 8px 28px rgba(15, 23, 42, 0.18);
  font-size: 13px;
}
/* F 浮动查找栏（Teleport 到 body，需 :global） */
:global(.article-find-bar) {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  width: 440px;
  max-height: 70vh;
  overflow-y: auto;
  background: #fff;
  border: 1px solid #d8dee9;
  border-radius: 10px;
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.18);
  z-index: 11000;
  padding: 8px;
  box-sizing: border-box;
}
:global(.article-find-row) {
  display: flex;
  align-items: center;
  gap: 6px;
}
:global(.article-find-input) {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid #d0d0d0;
  border-radius: 6px;
  font-size: 14px;
  outline: none;
  color: #1a1a1a;
  background: #fff;
  box-sizing: border-box;
  user-select: text;
}
:global(.article-find-input:focus) {
  border-color: #4a90d9;
  box-shadow: 0 0 0 3px rgba(74, 144, 217, 0.12);
}
:global(.article-find-close) {
  flex: none;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #94a3b8;
  font-size: 14px;
  cursor: pointer;
}
:global(.article-find-close:hover) {
  background: #f0f0f0;
  color: #555;
}
:global(.article-find-status) {
  padding: 8px 6px 4px;
  font-size: 12px;
  color: #888;
}
:global(.article-find-result) {
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.12s;
}
:global(.article-find-result:hover) {
  background: #eef5fc;
}
:global(.article-find-result-title) {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #2c5282;
  font-weight: 600;
}
:global(.article-find-tag) {
  flex: none;
  font-size: 11px;
  font-weight: 400;
  color: #c0392b;
  background: #fce4ec;
  border-radius: 4px;
  padding: 1px 5px;
}
:global(.article-find-result-snippet) {
  margin-top: 3px;
  font-size: 12px;
  color: #666;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:global(.article-find-bar .search-hit) {
  background: #ffe58f;
  color: #a15c00;
  border-radius: 2px;
  padding: 0 1px;
  font-weight: 600;
}
:global(.proto-pick-head) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-bottom: 1px solid #eef2f7;
  color: #64748b;
  font-size: 12px;
}
:global(.proto-pick-close) {
  border: none;
  background: transparent;
  cursor: pointer;
  color: #94a3b8;
  font-size: 13px;
}
:global(.proto-pick-item) {
  padding: 8px 12px;
  cursor: pointer;
  border-bottom: 1px solid #f1f5f9;
}
:global(.proto-pick-item:hover) {
  background: #f5f9ff;
}
:global(.proto-pick-item.is-target) {
  background: #f8fafc;
}
:global(.proto-pick-word) {
  font-weight: 600;
  color: #1e293b;
  margin-bottom: 2px;
}
:global(.proto-pick-badge) {
  font-size: 10px;
  font-weight: 400;
  color: #64748b;
  background: #eef2f7;
  border-radius: 8px;
  padding: 1px 6px;
  margin-left: 6px;
}
:global(.proto-pick-badge.proto) {
  color: #4b6cb7;
  background: #e8effc;
}
:global(.proto-pick-line) {
  display: flex;
  gap: 10px;
  color: #94a3b8;
  font-size: 11px;
  margin-bottom: 3px;
}
:global(.proto-pick-defs) {
  color: #475569;
  line-height: 1.5;
  font-size: 12px;
}
</style>

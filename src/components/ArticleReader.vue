<script setup>
import RedLineOverlay from './RedLineOverlay.vue'
import AudioStatusPanel from './AudioStatusPanel.vue'

import { ref, inject, watch, onMounted, onUnmounted, nextTick, computed } from 'vue'
import {
  getExpandedSelectionText,
  buildDisplayParagraphs,
  buildWordRanges,
  applyReadingHighlight,
  applyFavoriteBold,
  scrollToReaderHit,
  findWordAtPoint,
} from '@/utils/selectionText'
import {
  useReadAloud,
  abortReadTts,
  clearReadCache,
  READ_VOICES,
  currentVoice,
  setVoice,
} from '@/composables/useReadAloud'
import { autoPronounce } from '@/composables/useWordTts'
import { notifySuccess, notifyError, notifyWarning, notifyInfo } from '@/utils/feedback'
import { sentenceRangeAt } from '@/utils/sentence'
import { fetchReadParagraphs, saveReadParagraphs } from '@/api'

const props = defineProps({
  article: { type: Object, required: true },
  paragraphSegments: { type: Array, required: true },
  drawMode: Boolean,
  drawColor: String,
  articleId: String,
  // 正文渲染完成计数：文章数据/批注/滚动恢复落地后由 ArticlePage 递增
  contentReadyTick: { type: Number, default: 0 },
  // 编辑保存标记：=1 表示正文段落文本已变，需停止过期朗读、清前端 blob 缓存并刷新状态面板（不自动下载）
  audioForceTick: { type: Number, default: 0 },
  // 批注章节横版（仅影响 PDF 中「批注」一节），开关在本组件左侧工具条
  annotationsLandscape: { type: Boolean, default: true },
  fontSize: { type: Number, default: 16 },
  scrollTop: { type: Number, default: 0 },
  // 悬停查词独立开关（与划词自动查词互不影响）
  hoverLookupEnabled: Boolean,
})

const emit = defineEmits([
  'annotMouseEnter',
  'annotMouseLeave',
  'annotClick',
  'scrollAway',
  'toggleBookmarks',
  'toggleAnnotationsLandscape',
  'readStats',
  'wordHover',
  'wordHoverLeave',
  'wordHoverCancel',
  'summarize',
  'explainSentence',
])

const hoveredPara = ref(-1)
// 最近悬停的正文单词锚点（段落号 + 段内偏移），独立于「悬停查词」开关，供 Z 键定位所在句
let hoveredWordAnchor = null
// 无选区右键时弹出的独立复制工具条（与有选区的批注栏完全分开）
const copyToolbar = ref({ visible: false, x: 0, y: 0, para: -1, anchorStart: null })
const overlayRef = ref(null)
// 划词自动添加红线：开启后正文划词松手即自动加线，无需按 r；开关状态记在 localStorage
const AUTO_RED_LINE_KEY = 'autoRedLineEnabled'
const autoRedLine = ref(loadStoredFlag(AUTO_RED_LINE_KEY, false))
function toggleAutoRedLine() {
  autoRedLine.value = !autoRedLine.value
  try {
    localStorage.setItem(AUTO_RED_LINE_KEY, autoRedLine.value ? '1' : '0')
  } catch {
    /* localStorage 不可用时仅本次会话生效 */
  }
}

// 朗读音色切换：在「音频准备情况」面板点选 Andrew / Emma / Ryan（原工具条循环按钮已移除）。
// 正在朗读时取同段文本的新音色缓存音频，按词偏移对齐后从【下一个词】续播；
// 保留原回调链，全文 / 循环不中断。三音色都已预热，通常直接命中缓存。
function wordIndexAtTime(state) {
  const words = state.timedWords || []
  const t = state.currentTimeMs
  let idx = -1
  for (let k = 0; k < words.length; k++) {
    if (words[k].timeMs <= t + 40) idx = k
    else break
  }
  return idx
}
function nextWordStartMs(state, payload) {
  const oldWords = state.timedWords || []
  const idx = wordIndexAtTime(state)
  if (idx < 0) return 0
  const boundary = Number.isFinite(oldWords[idx].end) ? oldWords[idx].end : oldWords[idx].start
  const next = (payload.timedWords || []).find((w) => w.start >= boundary - 1)
  return next ? next.timeMs : null // 本段已无下一个词时不切音源
}
function rangeEndMs(payload, end) {
  if (!end) return 0
  const w = [...(payload.timedWords || [])].reverse().find((x) => x.start < end)
  return w ? w.timeMs + (w.durMs || 0) : 0
}
let voiceMsg = null
async function selectVoice(id) {
  if (!READ_VOICES.some((v) => v.id === id)) return
  if (id === currentVoice.value) {
    // 点当前音色行：不切播放，只按需准备该音色（用户主动触发，绝不自动下载）
    await warmupAll([id])
    return
  }
  const next = READ_VOICES.find((v) => v.id === id)
  setVoice(id)
  const ctx = activePlayback
  if (!ctx || ctx.epoch !== readEpoch) {
    voiceMsg?.close()
    const isDefault = id === READ_VOICES[0].id
    voiceMsg = notifySuccess(
      `朗读音色已切换为 ${next.name}（${next.desc}），${isDefault ? '下次朗读生效' : '正在准备该音色'}`,
      { duration: 2800 },
    )
    // 切换后重启预热：token++ 会中断此前在跑的其它音色，避免切回 Andrew 时后台仍在准备已放弃的 Emma/Ryan。
    // 缓存命中时 prefetch 很快返回；异常显式捕获，避免 fire-and-forget 变成 unhandled rejection。
    void warmupAll([id]).catch((err) => notifyError('音色准备失败：' + (err?.message || '未知错误')))
    return
  }
  const token = ++voiceSwitchToken
  try {
    const payload = await readAloud.prepare(ctx.fullText, ctx.fullText, 0, id)
    if (token !== voiceSwitchToken || activePlayback !== ctx || ctx.epoch !== readEpoch) return
    const state = readAloud.getPlaybackState()
    if (!state) return
    const startMs = nextWordStartMs(state, payload)
    if (startMs == null) {
      voiceMsg?.close()
      voiceMsg = notifySuccess(`朗读音色已切换为 ${next.name}（${next.desc}），本段已无下一个词`, { duration: 2800 })
      return
    }
    const ok = readAloud.switchPayload(payload, startMs, rangeEndMs(payload, ctx.end), state.paused)
    if (!ok) return
    ctx.voice = id
    voiceMsg?.close()
    voiceMsg = notifySuccess(`朗读音色已切换为 ${next.name}（${next.desc}），从下一个词起生效`, { duration: 2800 })
  } catch (err) {
    if (token !== voiceSwitchToken) return
    notifyError('音色切换失败：' + (err?.message || '未知错误'))
  }
}

// 左侧工具条：悬停半圆钮 / 按钮组即展开，点击工具条以外区域收起
const leftToolsOpen = ref(false)
function onLeftToolsOutsideClick(e) {
  if (!leftToolsOpen.value) return
  if (e.target?.closest?.('.reader-left-tools')) return
  leftToolsOpen.value = false
}

// 音频准备情况查看器：左侧工具条按钮开 / 关面板（按钮高亮表示面板处于打开态）
const audioStatusVisible = ref(false)
const audioStatusPanelRef = ref(null)
function toggleAudioStatus() {
  audioStatusVisible.value = !audioStatusVisible.value
}
function closeAudioStatus() {
  audioStatusVisible.value = false
}
// 面板里点「立即准备」：只准备传入的当前音色；不传则退回默认 Andrew。
// 刷新由 warmupAll 完成分支统一负责，避免重复请求。
async function onAudioRewarm(voiceId) {
  await warmupAll(voiceId ? [voiceId] : null)
}

function onParaEnter(i) {
  hoveredPara.value = i
}
function onParaLeave() {
  hoveredPara.value = -1
}

// ===== 无选区右键：独立复制工具条（复制全文 / 复制当前悬停段原文）=====
function hideCopyToolbar() {
  copyToolbar.value.visible = false
}
function paraOriginalText(i) {
  return (props.paragraphSegments[i] || []).map((s) => s.text || '').join('')
}
function onBodyContextMenu(e) {
  const sel = window.getSelection()
  // 有选区时完全交还给原有批注栏（由 ArticlePage 的 root contextmenu 处理），本工具条不出现
  if (sel && !sel.isCollapsed && String(sel).trim()) {
    hideCopyToolbar()
    return
  }
  e.preventDefault()
  e.stopPropagation()
  const block = e.target?.closest?.('.para-block')
  const blocks = block ? Array.from(document.querySelectorAll('.reader-body .para-block')) : []
  const para = block ? blocks.indexOf(block) : hoveredPara.value
  // 悬停句锚点：右键处直接取词（与悬停查词共用 findWordAtPoint），取不到再回退最近悬停词锚点
  const hit = block && e.currentTarget ? findWordAtPoint(e.currentTarget, e.clientX, e.clientY) : null
  let anchorStart = null
  if (hit && hit.paraIndex === para) anchorStart = hit.start
  else if (hoveredWordAnchor && hoveredWordAnchor.para === para) anchorStart = hoveredWordAnchor.start
  copyToolbar.value = {
    visible: true,
    x: e.clientX,
    y: e.clientY,
    para,
    anchorStart,
  }
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;'
  document.body.appendChild(ta)
  ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  if (!ok) throw new Error('copy failed')
}
async function copyOriginal(scope) {
  const whole = scope === 'all'
  const text = whole
    ? props.paragraphSegments.map((segs) => segs.map((s) => s.text || '').join('')).join('\n')
    : paraOriginalText(copyToolbar.value.para)
  hideCopyToolbar()
  if (!text.trim()) {
    notifyWarning(whole ? '正文为空，无可复制内容' : '当前段落为空，无可复制内容')
    return
  }
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text)
    else fallbackCopy(text)
    notifySuccess(whole ? '已复制全文原文' : '已复制当前段原文')
  } catch (err) {
    notifyError('复制失败，请手动复制')
  }
}
// 总结当前悬停段：把段落原文与工具栏位置交给 ArticlePage，在右侧「本地」站点释义列表以 summarize 模式显示
function summarizePara() {
  const i = copyToolbar.value.para
  const { x, y } = copyToolbar.value
  const text = paraOriginalText(i)
  hideCopyToolbar()
  if (!text.trim()) {
    notifyWarning('当前段落为空，无可总结内容')
    return
  }
  emit('summarize', { text, x, y })
}
// 解释当前悬停句：发送整段原文作为上下文，在右侧「本地」站点释义列表以 sentence 模式解释悬停句
function explainSentence() {
  const i = copyToolbar.value.para
  const { x, y, anchorStart } = copyToolbar.value
  const paragraphText = paraOriginalText(i)
  hideCopyToolbar()
  if (!paragraphText.trim()) {
    notifyWarning('当前段落为空，无可解释内容')
    return
  }
  if (anchorStart == null || anchorStart < 0) {
    notifyWarning('未能定位到悬停句，请将鼠标悬停在句中的单词上再右键')
    return
  }
  const sentence = sentenceRangeAt(paragraphText, anchorStart).text
  if (!sentence) {
    notifyWarning('未能定位到悬停句，请将鼠标悬停在句中的单词上再右键')
    return
  }
  emit('explainSentence', { sentence, paragraphText, x, y })
}
function onCopyToolbarOutsideClick(e) {
  if (!copyToolbar.value.visible) return
  if (e.target?.closest?.('.copy-original-toolbar')) return
  hideCopyToolbar()
}
function onCopyToolbarKeydown(e) {
  if (!copyToolbar.value.visible || e.key !== 'Escape') return
  e.preventDefault()
  e.stopImmediatePropagation()
  hideCopyToolbar()
}

// ===== 正文段落已读标记（存服务端 articles.read_paragraphs，段下标数组）=====
const readParagraphs = ref([])
let readParasToken = 0 // 切文章时作废旧文章的加载 / 保存响应
async function loadReadParagraphs() {
  const id = props.articleId
  if (!id) { readParagraphs.value = []; return }
  const token = ++readParasToken
  try {
    const res = await fetchReadParagraphs(id)
    if (token !== readParasToken) return
    const data = Array.isArray(res?.data) ? res.data : []
    readParagraphs.value = data.filter((n) => Number.isInteger(n) && n >= 0)
  } catch (err) {
    if (token !== readParasToken) return
    readParagraphs.value = []
  }
}
function isParaRead(i) {
  return readParagraphs.value.includes(i)
}
async function setParaRead(read) {
  const i = copyToolbar.value.para
  hideCopyToolbar()
  if (i < 0 || !props.articleId) {
    notifyWarning('未定位到段落，请在正文段落上右键')
    return
  }
  const was = isParaRead(i)
  if (was === read) return
  const next = read
    ? [...readParagraphs.value, i].sort((a, b) => a - b)
    : readParagraphs.value.filter((n) => n !== i)
  readParagraphs.value = next // 乐观更新，失败再回滚
  const token = ++readParasToken
  try {
    await saveReadParagraphs(props.articleId, next)
  } catch (err) {
    if (token !== readParasToken) return
    readParagraphs.value = was ? [...next, i].sort((a, b) => a - b) : next.filter((n) => n !== i)
    notifyError('已读标记保存失败，请重试')
  }
}

// ===== 笔记面板搜索联动：正文选中文本 → 通知笔记面板查找高亮 =====
const noteSearchText = inject('noteSearchText', null)
const noteSearchNonce = inject('noteSearchNonce', null)
// 正向划词的「同一句」锚点：选区起点落在哪条笔记句就只高亮那张卡片
const noteSearchScope = inject('noteSearchScope', null)
const activeSearchMode = inject('activeSearchMode', null)

// ===== 反向联动：笔记面板中选中文字 → 在正文高亮命中词并跳转 =====
const readerSearchText = inject('readerSearchText', null)
const readerSearchNonce = inject('readerSearchNonce', null)
// 笔记划词的「同一句」锚点 { noteIndex }，由 App 统一提供；null 表示全文查找
const readerSearchScope = inject('readerSearchScope', null)
// 当前定位到的命中下标（App 用 provide 共享，NotePanel 回车翻页写入）
const readerHit = inject('readerHit', { index: -1 })

// ===== 逐句朗读数据源 =====
// 批注桥由 ArticlePage 注册（含 findTextInParagraphs：笔记英文行 → 正文落点）；
// noteSentences 由 NotePanel 解析笔记后写入（{text, noteIndex}[]，noteIndex 为原笔记卡片下标）。
// setup 中 inject 的 ref 保持 .value 形态，不会像 Options API 那样自动解包。
const annotationBridge = inject('annotationBridge', null)
const noteSentences = inject('noteSentences', null)
// 收藏英文句由 NotePanel 写入（reactive 对象，直接读 .englishList），用于正文加粗
const favoriteState = inject('favoriteState', { englishList: [] })
// 逐句朗读共享状态：noteIndex 给 NotePanel 定位卡片。
const sentenceState = inject('sentenceState', {
  noteIndex: -1,
  noteJumpNonce: 0,
  cardLoopNoteIndex: -1,
  cardLoopNonce: 0,
  cardParaLoopNoteIndex: -1,
  cardParaLoopNonce: 0,
})

// 数据驱动正文高亮：按关键词把每个段落片段切成 parts（命中 part 带全局 hitIdx），
// 由模板渲染 <mark class="reader-hit">；批注 .annotated 的 class/:style 始终由 Vue 托管，
// 不再有 JS 改写 DOM 造成的批注丢失 / vnode 失配。
// readerSearchRange 由朗读同源的 sentenceList 算出，只在对应笔记句内高亮（见下方定义）。
const displayParagraphs = computed(() =>
  buildDisplayParagraphs(
    props.paragraphSegments,
    readerSearchText ? readerSearchText.value : '',
    readerSearchRange.value,
  ),
)

// ===== 逐段朗读（Edge TTS / Andrew，服务端合成缓存 + 音频播放 + 词级高亮）=====
// 旧实现用浏览器 Web Speech API，音频无法缓存、每次播放/跳转都在线合成，慢；且 charIndex
// 词边界不准（数字与相邻词的分组反复出问题）。改为服务端 edge-tts 合成整段 mp3 并缓存，
// 前端一次下载、本地 <audio> 播放，用 WordBoundary 时间戳（Edge 原生把 "since 2015"
// 当一个词单元）驱动高亮 —— 音色仍是 Andrew，且高亮与音频完全同步。
// 高亮仍走 applyReadingHighlight 数据驱动投影到 renderParts，不改 DOM。
const readingPara = ref(-1) // 当前朗读段下标，-1 为无
const readingRange = ref(null) // 当前词在段全文的 [start, end)
const readingAll = ref(false) // 全文播放中（标题左侧按钮切换）
const readStart = ref(null) // 正文选区起点 { para, offset(段内字符偏移) }，点朗读按钮时消费
const loopPara = ref(-1) // 循环播放当前段的下标（-1 为无）
let loopSelRange = null // 点循环按钮时已有的选区 {para,start,end}（整段全文坐标）；null=循环整段
let loopStartOffset = null // 段循环内 ←/→ 切句后的临时起点（仅当前一遍）；null=从段首 / 选区首开始
let loopSentenceIdx = -1 // 段循环中最近命中的笔记句在 sentenceList 中的下标
let lastNoteJumpIdx = -1 // 最近一次已请求笔记面板跳转的卡片下标（全文循环回卷时重置）
let draggingSelection = false // 正在正文拖拽选词：冻结朗读高亮，避免 DOM 重排打断选区
let readEpoch = 0 // 朗读代次：切段 / 停止 / 重读时自增，使进行中的 async 合成失效
let speakPending = false // 朗读会话进行中（含合成等待 / 暂停），由 speakParagraph 置位、clearReading 复位
const readAloud = useReadAloud()

// ===== 朗读双语字幕 =====
// 数据源为笔记卡片的英文行 + 中文行（noteSentences 的 text / chinese），与视频字幕同源；
// 英文在上、中文在下；只有当前朗读词落在某条笔记句区间内才显示，其余句子留空。开关状态记在 localStorage。
const READ_SUBTITLE_KEY = 'readSubtitleEnabled'
const READ_SUBTITLE_POS_KEY = 'readSubtitlePos'
const readSubtitleEnabled = ref(loadStoredFlag(READ_SUBTITLE_KEY, false))
const readSubtitleEnglish = ref('')
const readSubtitleText = ref('')
// 字幕条位置：null = 网页视口底部居中；拖拽后为 { x, y }（相对整个视口左上角，像素）
// 旧版本保存的 {x,y}（相对 .reader）没有 scope 标记，加载时直接忽略并回到默认位置。
const readSubtitlePos = ref(loadStoredPos())
const subtitleDragging = ref(false)

function loadStoredFlag(key, fallback) {
  try {
    const v = localStorage.getItem(key)
    return v == null ? fallback : v === '1'
  } catch {
    return fallback
  }
}
function loadStoredPos() {
  try {
    const raw = localStorage.getItem(READ_SUBTITLE_POS_KEY)
    if (!raw) return null
    const p = JSON.parse(raw)
    if (p && p.scope === 'viewport' && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      return { x: p.x, y: p.y }
    }
  } catch {
    /* 忽略损坏数据 */
  }
  return null
}
function toggleReadSubtitle() {
  readSubtitleEnabled.value = !readSubtitleEnabled.value
  if (!readSubtitleEnabled.value) {
    readSubtitleEnglish.value = ''
    readSubtitleText.value = ''
  } else if (readingPara.value >= 0 && Array.isArray(readingRange.value)) {
    syncReadSubtitle(readingPara.value, { start: readingRange.value[0] })
  }
  try {
    localStorage.setItem(READ_SUBTITLE_KEY, readSubtitleEnabled.value ? '1' : '0')
  } catch {
    /* localStorage 不可用时仅本次会话生效 */
  }
}
// 字幕条拖拽：范围是整个浏览器视口，不再受正文区尺寸限制
function onSubtitleDragStart(e) {
  if (e.button !== 0) return
  e.preventDefault()
  const bar = e.currentTarget.getBoundingClientRect()
  const start = {
    mx: e.clientX,
    my: e.clientY,
    px: readSubtitlePos.value?.x ?? bar.left,
    py: readSubtitlePos.value?.y ?? bar.top,
    width: bar.width,
    height: bar.height,
  }
  subtitleDragging.value = true
  const move = (ev) => {
    const maxX = Math.max(0, window.innerWidth - start.width)
    const maxY = Math.max(0, window.innerHeight - start.height)
    const x = Math.max(0, Math.min(maxX, start.px + ev.clientX - start.mx))
    const y = Math.max(0, Math.min(maxY, start.py + ev.clientY - start.my))
    readSubtitlePos.value = { x, y }
  }
  const up = () => {
    subtitleDragging.value = false
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    try {
      if (readSubtitlePos.value) {
        localStorage.setItem(
          READ_SUBTITLE_POS_KEY,
          JSON.stringify({ ...readSubtitlePos.value, scope: 'viewport' }),
        )
      }
    } catch {
      /* 忽略 */
    }
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}
function resetSubtitlePos() {
  readSubtitlePos.value = null
  try {
    localStorage.removeItem(READ_SUBTITLE_POS_KEY)
  } catch {
    /* 忽略 */
  }
}
// 收藏英文句 → 正文段内字符区间，复用批注桥的 findTextInParagraphs（与逐句朗读同一规则）
const favoriteRangeMap = computed(() => {
  const map = new Map()
  const bridge = annotationBridge && annotationBridge.value
  const find = bridge && bridge.findTextInParagraphs
  if (!find) return map
  ;(favoriteState.englishList || []).forEach((text) => {
    if (!text) return
    const pos = find(text)
    if (!pos) return
    if (!map.has(pos.paragraphIndex)) map.set(pos.paragraphIndex, [])
    map.get(pos.paragraphIndex).push([pos.startOffset, pos.endOffset])
  })
  return map
})
// 收藏句加粗只改字重，段盒尺寸通常不变，ResizeObserver 不会触发；
// 但字宽变化会让按文本锚点重算的红线像素位置偏移，需主动让覆盖层重绘。
watch(
  () => favoriteState.englishList,
  async () => {
    await nextTick()
    overlayRef.value?.redraw?.()
  },
  { deep: true },
)
// 红线镜像给笔记面板：覆盖层内部 strokes 是响应式 ref，暴露后由 computed 持续跟踪
const redlines = computed(() => overlayRef.value?.strokes || [])

// 红线覆盖的文本区间按段落归集（RedLineOverlay 的 t.pIdx 含标题，故段落下标 = pIdx - 1）
const redlineRangesByPara = computed(() => {
  const map = new Map()
  for (const s of redlines.value || []) {
    const t = s?.t
    if (!t || !Number.isInteger(t.pIdx)) continue
    const p = t.pIdx - 1
    const start = Math.max(0, t.start || 0)
    const end = Math.max(start, t.end || 0)
    if (p < 0 || end <= start) continue
    if (!map.has(p)) map.set(p, [])
    map.get(p).push([start, end])
  }
  return map
})
// 按红线区间再切分渲染片段，仅给被红线覆盖的片段加 note-redline 类：
// ::selection 由浏览器绘制在选区层，能把重叠处压成更深的粉色 #f4c0c8（与笔记侧一致），
// 不受 SVG 覆盖层与选区的绘制先后顺序影响。
function applyRedlineSelection(paragraphs, redByPara) {
  if (!redByPara || !redByPara.size) return paragraphs
  return paragraphs.map((segments, paraIdx) => {
    const ranges = redByPara.get(paraIdx)
    if (!ranges || !ranges.length) return segments
    const sorted = ranges.slice().sort((a, b) => a[0] - b[0])
    const merged = []
    for (const [s, e] of sorted) {
      const last = merged[merged.length - 1]
      if (last && s <= last[1]) last[1] = Math.max(last[1], e)
      else merged.push([s, e])
    }
    const cuts = [...new Set(merged.flat())].sort((a, b) => a - b)
    const isRed = (pos) => merged.some(([s, e]) => s <= pos && pos < e)
    const out = []
    for (const seg of segments) {
      const base = seg.start || 0
      const parts = seg.renderParts || []
      const atoms = []
      let cursor = base
      for (const part of parts) {
        let p = 0
        while (p < part.text.length) {
          const abs = cursor + p
          const partEnd = cursor + part.text.length
          const cut = cuts.find((c) => c > abs && c < partEnd)
          const len = Math.min(part.text.length - p, cut ? cut - abs : part.text.length - p)
          atoms.push({ part: { ...part, text: part.text.slice(p, p + len) }, red: isRed(abs) })
          p += len
        }
        cursor += part.text.length
      }
      const chunks = []
      for (const atom of atoms) {
        const last = chunks[chunks.length - 1]
        if (last && last.red === atom.red) last.parts.push(atom.part)
        else chunks.push({ red: atom.red, parts: [atom.part] })
      }
      if (chunks.length === 1 && !chunks[0].red) {
        out.push(seg)
        continue
      }
      let off = base
      for (const chunk of chunks) {
        const text = chunk.parts.map((p) => p.text).join('')
        out.push({
          ...seg,
          start: off,
          text,
          renderParts: chunk.parts,
          key: seg.key + (chunk.red ? '_r' + off : '_t' + off),
          red: chunk.red,
        })
        off += text.length
      }
    }
    return out
  })
}
const renderParagraphs = computed(() =>
  applyRedlineSelection(
    applyFavoriteBold(
      applyReadingHighlight(displayParagraphs.value, readingPara.value, readingRange.value),
      favoriteRangeMap.value,
    ),
    redlineRangesByPara.value,
  ),
)
// 段号判定：仅段尾（去尾部空白后）为英文句号 . 的行计入「第N段」统计并显示段号，
// 由此决定第一段（首个以 . 结尾的行）的显示起点。标题等无句号行仍渲染 / 可朗读 / 可标记，
// 但不编号、不占段号计数。只影响显示层，不改 paragraphs 数组下标——
// 批注 paragraph_index / TTS 缓存 key / 已读段 / 笔记定位口径全部保持不变。
const paragraphIsNumbered = computed(() =>
  props.paragraphSegments.map((_, i) => paraOriginalText(i).trimEnd().endsWith('.')),
)
// 段落已读统计（分母 = 参与编号的段，即段尾为 . 的行）：{ unread, total }。
// 只读手动标记造成变化时上报给文章页，供工具栏显示「未读 3/12」。
const readStats = computed(() => {
  const numbered = paragraphIsNumbered.value
  const total = numbered.reduce((n, yes) => n + (yes ? 1 : 0), 0)
  const readCount = numbered.reduce((n, yes, i) => n + (yes && readParagraphs.value.includes(i) ? 1 : 0), 0)
  return { unread: total - readCount, total }
})
watch(readStats, (stats) => emit('readStats', stats), { immediate: true })

// ===== 逐句朗读（笔记英文行 → 正文句子）=====
// 把 NotePanel 共享的笔记英文行用批注桥的 findTextInParagraphs 定位到正文：
// { text, noteIdx, para, start, end }。定位不到正文的（笔记改写过 / 正文改过）保留 text 但
// para=-1，排到末尾，左右切句时不参与（无法朗读）。
const sentenceList = computed(() => {
  const bridge = annotationBridge && annotationBridge.value
  const find = bridge && bridge.findTextInParagraphs
  const texts = (noteSentences && noteSentences.value) || []
  const list = []
  texts.forEach((entry, i) => {
    // noteSentences 现为 {text, chinese, noteIndex}[]，noteIndex 保留原笔记卡片下标；
    // 兼容旧 string[] 形态时退回数组下标。chinese 供朗读字幕使用。
    const text = typeof entry === 'string' ? entry : entry && entry.text
    const noteIdx = typeof entry === 'string' ? i : entry && entry.noteIndex
    const chinese = typeof entry === 'string' ? '' : entry && entry.chinese
    if (!text) return
    const pos = find ? find(text) : null
    list.push({
      text,
      chinese: typeof chinese === 'string' ? chinese : '',
      noteIdx,
      para: pos ? pos.paragraphIndex : -1,
      start: pos ? pos.startOffset : 0,
      end: pos ? pos.endOffset : 0,
    })
  })
  // 按正文出现顺序（段 → 段内偏移）排序；定位不到的按笔记原始序号排在末尾
  list.sort((a, b) => {
    if (a.para < 0 || b.para < 0) {
      if (a.para < 0 && b.para < 0) return a.noteIdx - b.noteIdx
      return a.para < 0 ? 1 : -1
    }
    return a.para - b.para || a.start - b.start
  })
  return list
})
// 笔记划词 → 正文的「同一句」范围：与逐句朗读共用 sentenceList（笔记英文行 → 正文段内区间），
// 按 noteIdx 找到该卡片对应句的 [start,end)。找不到 / 定位不到正文时返回 null，
// buildDisplayParagraphs 退回全文查找（兼容改写过的笔记句与 ?q= 全文查找）。
const readerSearchRange = computed(() => {
  const scope = readerSearchScope && readerSearchScope.value
  if (!scope || !Number.isInteger(scope.noteIndex)) return null
  const s = sentenceList.value.find(
    (x) => x.noteIdx === scope.noteIndex && x.para >= 0 && x.end > x.start,
  )
  return s ? { paragraphIndex: s.para, startOffset: s.start, endOffset: s.end } : null
})
// 当前逐句模式下的句子下标（-1 为未在逐句朗读）。复用 readingPara/readingRange 做高亮，
// 句子区间用 loopSelRange 承载，供 speakParagraph 的子段播放路径使用。
const sentenceIdx = ref(-1)
// 「从当前句循环该段」当前句下标（-1 为未在从句循环整段），与 sentenceIdx 同属段内播放但范围不同：
// 从句循环从该句起点一直读到段尾再回卷，逐句循环只读该句区间。同一时刻二者互斥。
const paraLoopFromIdx = ref(-1)
// 当前在播段落的上下文：音色切换时据此重新取同段音频，在下一个词边界续播。
// 每次 speakParagraph / stopReading 都会重置，过期回调不得再切音源。
let activePlayback = null
let voiceSwitchToken = 0

function clearReading() {
  readingPara.value = -1
  readingRange.value = null
  readingAll.value = false
  speakPending = false
  readSubtitleEnglish.value = '' // 停止朗读清空双语字幕
  readSubtitleText.value = ''
}

function stopReading() {
  readEpoch++ // 使进行中的 async 合成失效，完成后不会覆盖停止后的状态
  voiceSwitchToken++ // 作废在途的音色切换
  activePlayback = null
  readAloud.stop()
  loopPara.value = -1
  loopSelRange = null
  loopStartOffset = null
  loopSentenceIdx = -1
  sentenceIdx.value = -1
  paraLoopFromIdx.value = -1
  sentenceState.noteIndex = -1 // 停止朗读：撤销笔记卡片的高亮定位
  lastNoteJumpIdx = -1 // 下一次朗读允许同一卡片再次跳转
  sentenceState.cardLoopNoteIndex = -1 // 互斥：停止正文朗读时熄灭卡片循环按钮
  sentenceState.cardParaLoopNoteIndex = -1 // 互斥：熄灭卡片「从句循环该段」状态
  clearReading()
}

// 仅当朗读词不在滚动容器可视区内才滚动（瞬时，不用 smooth 连续动画导致页面持续漂移）。
// 视口内则完全不动，用户可稳定地拖拽选区。
function scrollReadingWord() {
  nextTick(() => {
    const el = document.querySelector('.reader .reading-current')
    if (!el || !el.scrollIntoView) return
    const scroller = document.querySelector('.reader .reader-content')
    if (!scroller) return
    const er = el.getBoundingClientRect()
    const sr = scroller.getBoundingClientRect()
    const margin = 24
    if (er.top >= sr.top + margin && er.bottom <= sr.bottom - margin) return
    el.scrollIntoView({ block: 'center', behavior: 'auto' })
  })
}

// 选区是否落在正文内：朗读期间用户选词时冻结高亮，避免 <mark> 重建打断选区
function selectionInReader() {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false
  const node = (n) => (n && n.nodeType === 3 ? n.parentElement : n)
  const a = node(sel.anchorNode)
  return !!(a && a.closest && a.closest('.reader-body'))
}

// 记录选区起点（段索引 + 段内词首偏移），供点朗读按钮时从选中处开始。
// 用 Range 从段首量到选区起点得字符偏移，再对齐到 \S+ 词区间的词首（避免从半个词开始读）。
function captureReadStart() {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount || !selectionInReader()) {
    readStart.value = null
    return
  }
  const range = sel.getRangeAt(0)
  const node = (n) => (n && n.nodeType === 3 ? n.parentElement : n)
  const paraEl = node(range.startContainer)?.closest?.('.para-block')
  const blocks = document.querySelectorAll('.reader .reader-body .para-block')
  const i = paraEl ? Array.prototype.indexOf.call(blocks, paraEl) : -1
  if (i < 0) {
    readStart.value = null
    return
  }
  // 以 <p> 为基准量偏移（.para-block 还含朗读按钮，无文本但避免歧义）
  const pEl = paraEl.querySelector('.article-para') || paraEl
  const pre = document.createRange()
  pre.selectNodeContents(pEl)
  try {
    pre.setEnd(range.startContainer, range.startOffset)
  } catch {
    readStart.value = null
    return
  }
  const charOffset = pre.toString().length
  // 对齐到词首，避免从半个词开始朗读（Edge TTS 按切片文本合成）
  const segs = props.paragraphSegments[i] || []
  const ranges = buildWordRanges(segs.map((s) => s.text || '').join(''))
  const word = ranges.find(([s, e]) => s <= charOffset && charOffset < e) || ranges.find(([s]) => s >= charOffset)
  readStart.value = { para: i, offset: word ? word[0] : charOffset }
}

// 选区起点在指定段落纯文本中的字符偏移（不做词对齐）：用于逐句朗读定位「选中内容所在句」。
// 选区不在该段 / 无效时返回 null。跨句选区只取文档序起点，因此只影响首句。
function selectionStartOffsetInParagraph(i) {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount || !selectionInReader()) return null
  const range = sel.getRangeAt(0)
  const node = (n) => (n && n.nodeType === 3 ? n.parentElement : n)
  const paraEl = node(range.startContainer)?.closest?.('.para-block')
  const blocks = document.querySelectorAll('.reader .reader-body .para-block')
  if (!paraEl || Array.prototype.indexOf.call(blocks, paraEl) !== i) return null
  const pEl = paraEl.querySelector('.article-para') || paraEl
  const pre = document.createRange()
  pre.selectNodeContents(pEl)
  try {
    pre.setEnd(range.startContainer, range.startOffset)
  } catch {
    return null
  }
  return pre.toString().length
}
// 选区起点落在哪条笔记句 → noteIdx。与逐句朗读同一映射：段落号 + 段内偏移落在 [start,end)。
// 不在任何笔记句内返回 null，NotePanel 退回全文查找（如标题 / 未纳入笔记的段落）。
function selectionNoteIndex() {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount || !selectionInReader()) return null
  const node = (n) => (n && n.nodeType === 3 ? n.parentElement : n)
  const paraEl = node(sel.getRangeAt(0).startContainer)?.closest?.('.para-block')
  const blocks = document.querySelectorAll('.reader .reader-body .para-block')
  const i = paraEl ? Array.prototype.indexOf.call(blocks, paraEl) : -1
  if (i < 0) return null
  const offset = selectionStartOffsetInParagraph(i)
  if (offset == null) return null
  const hit = sentenceList.value.find((s) => s.para === i && s.start <= offset && offset < s.end)
  return hit ? hit.noteIdx : null
}

// 循环播放时读取当前选区（必须仍在正被循环的段落里），对齐到词首 / 词尾，
// 返回整段全文坐标 {para,start,end}；无有效选区返回 null。
function captureLoopSelection(i) {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount || !selectionInReader()) return null
  const range = sel.getRangeAt(0)
  const node = (n) => (n && n.nodeType === 3 ? n.parentElement : n)
  const paraEl = node(range.startContainer)?.closest?.('.para-block')
  const blocks = document.querySelectorAll('.reader .reader-body .para-block')
  if (!paraEl || Array.prototype.indexOf.call(blocks, paraEl) !== i) return null
  const pEl = paraEl.querySelector('.article-para') || paraEl
  const offsetAt = (container, offset) => {
    const r = document.createRange()
    r.selectNodeContents(pEl)
    try { r.setEnd(container, offset) } catch { return -1 }
    return r.toString().length
  }
  let start = offsetAt(range.startContainer, range.startOffset)
  let end = offsetAt(range.endContainer, range.endOffset)
  if (start < 0 || end < 0 || end <= start) return null
  const segs = props.paragraphSegments[i] || []
  const fullText = segs.map((s) => s.text || '').join('')
  // 选区可能跨出本段（结束容器在后一段），夹到本段全文范围内再对齐词边界
  start = Math.max(0, Math.min(start, fullText.length))
  end = Math.max(0, Math.min(end, fullText.length))
  if (end <= start) return null
  const words = buildWordRanges(fullText)
  const sw = words.find(([s, e]) => s <= start && start < e) || words.find(([s]) => s >= start)
  // 词尾对齐取「起点在 end 之前」的最后一个词：选区尾部常带空格 / 标点，
  // 若改用「起点 >= end 的第一个词」会把紧随其后的那个词也算进选中范围，多念一词。
  const ew = [...words].reverse().find(([s]) => s < end) || words[0]
  start = sw ? sw[0] : start
  end = ew ? ew[1] : end
  if (end <= start) end = Math.min(start + 1, fullText.length)
  return { para: i, start, end }
}

// 计算第 i 段送合成的朗读参数。start = 段内起始偏移（选区重读时 > 0）。
// 返回 null 表示空段。预取与 prepare 共用，保证两者 text 完全一致、能命中同一缓存 key。
function paraSpeechInfo(i, start = 0) {
  const segments = props.paragraphSegments[i]
  if (!segments || !segments.length) return null
  const fullText = segments.map((s) => s.text || '').join('')
  if (!fullText.trim()) return null
  const text = start > 0 ? fullText.slice(start) : fullText
  return { text, fullText, startOffset: start }
}

// 查看器查询用的段落文本：与预热 / 预取完全相同的送合成文本，保证缓存 key 一致。
const audioStatusTexts = computed(() => {
  const texts = []
  for (let i = 0; i < props.paragraphSegments.length; i++) {
    const info = paraSpeechInfo(i, 0)
    if (info && info.text.trim()) texts.push(info.text)
  }
  return texts
})
// 切文章 / 正文变化后面板若开着，自动重新查询（否则会显示上一篇文章的统计）
watch(audioStatusTexts, () => {
  if (audioStatusVisible.value) nextTick(() => audioStatusPanelRef.value?.refresh())
})

// 全文朗读的并发预取窗口：播放当前段时，提前把后面若干段一次并发合成进缓存，
// 切到下一段时 prepare 直接命中、消除段落间的在线合成等待。（窗口过大反而拖慢首段，
// 取 4 段：覆盖一次连续朗读的提前量，又不至于首次请求太重。）
const PREFETCH_WINDOW = 4
function prefetchAhead(currentIndex) {
  const items = []
  const total = props.paragraphSegments.length
  for (let i = currentIndex + 1; i < total && items.length < PREFETCH_WINDOW; i++) {
    const info = paraSpeechInfo(i, 0)
    if (info && info.text.trim()) items.push(info)
  }
  if (items.length) readAloud.prefetch(items, currentVoice.value)
}

// 朗读音频默认不自动下载：进入文章 / 编辑保存 / 打开状态面板都只查询状态，不再后台预热。
// 仅用户主动点「音频准备情况」面板里的音色行（或在面板点「立即准备当前音色」）才合成下载。
// 每批 ≤20 段（对齐后端 /api/tts/read/batch 上限）串行推进，不阻塞任何交互；
// 缓存 key 含文本，所以预热天然只下载「未缓存 / 失败」的段：成功段直接命中缓存，不重复下载。
// 切文章 / 重新就绪时 warmupToken 自增，中断旧文章的预热循环。
// 预热提示只作短暂告知：延迟 600ms 弹一条自动关闭的消息（全命中缓存时转瞬完成、不闪提示），
// 逐段进度 / 缓存来源等详情一律到左侧「音频准备情况」面板查看，消息不再常驻。
let warmupToken = 0
const warmupActive = ref(false)
let warmupActiveToken = 0
let warmupStartTimer = 0

function cancelWarmupStartMsg() {
  if (warmupStartTimer) { clearTimeout(warmupStartTimer); warmupStartTimer = 0 }
}
function showWarmupStartMsg() {
  warmupStartTimer = 0
  notifyInfo('正在后台准备朗读音频，进度可在左侧「音频准备情况」面板查看', { duration: 3000 })
}

// 统一预热入口：只由用户主动触发（面板点音色 / 立即准备）。记录进行中标记供面板轮询展示，
// 新预热仍可自增 token 中断旧循环。
async function warmupAll(voiceIds = null) {
  const token = ++warmupToken
  warmupActive.value = true
  warmupActiveToken = token
  try {
    await doWarmupAll(token, voiceIds)
  } finally {
    if (warmupActiveToken === token) {
      warmupActive.value = false
      warmupActiveToken = 0
    }
  }
}

async function doWarmupAll(token, voiceIds = null) {
  cancelWarmupStartMsg() // 先清掉上一次可能还在等待的「正在准备」提示
  // 只准备用户点选的音色；传入 voiceIds 时按 ID 过滤，ID 无效时回退默认 Andrew，
  // 避免空 targets 弹空汇总。默认不预下载任何音色。
  let targets = voiceIds
    ? READ_VOICES.filter((v) => voiceIds.includes(v.id))
    : READ_VOICES.filter((v) => v.id === currentVoice.value)
  if (!targets.length) targets = [READ_VOICES[0]]
  const total = props.paragraphSegments.length
  const BATCH = 20
  // 先收集所有段文本（每个音色复用），避免重复遍历
  const allItems = []
  for (let i = 0; i < total; i++) {
    const info = paraSpeechInfo(i, 0)
    if (info && info.text.trim()) allItems.push(info)
  }
  const planned = allItems.length
  if (!planned) return

  // 统计三类结果（跨所有音色汇总）：cache 来自后端（MISS=本次下载；HIT/DISK/DEDUP=已有缓存命中）
  let downloaded = 0
  let cached = 0
  let failed = 0

  // 开始提示：延迟 600ms 弹一条自动关闭的短消息（详情去面板看，不常驻进度）。
  warmupStartTimer = setTimeout(showWarmupStartMsg, 600)

  // 音色串行预热：默认只 Andrew；可选音色按需加入，仍串行避免打断当前朗读的音频获取。
  for (const voice of targets) {
    if (token !== warmupToken) { cancelWarmupStartMsg(); return }
    for (let start = 0; start < planned; start += BATCH) {
      if (token !== warmupToken) { cancelWarmupStartMsg(); return }
      const items = allItems.slice(start, start + BATCH)
      let results = []
      try {
        results = (await readAloud.prefetch(items, voice.id)) || []
      } catch {
        failed += items.length
      }
      if (token !== warmupToken) { cancelWarmupStartMsg(); return }
      results.forEach((r) => {
        if (!r) failed++ // 失败段：下次预热仍会重试（缓存未写入）
        else if (r.cache === 'MISS') downloaded++ // 本次真正合成下载的段
        else cached++ // HIT / DISK / DEDUP：已成功的段直接复用，不再重复下载
      })
    }
  }
  cancelWarmupStartMsg()
  if (token !== warmupToken) return

  // 只弹一条自动关闭的汇总（不再常驻）；详细统计 / 逐段来源到「音频准备情况」面板查看。
  const parts = []
  if (downloaded) parts.push(`新下载 ${downloaded} 段`)
  if (cached) parts.push(`${downloaded || failed ? '已缓存' : '全部命中缓存'} ${cached} 段`)
  if (failed) parts.push(`失败 ${failed} 段`)
  const detail = parts.length ? `（${parts.join('，')}）` : ''
  if (failed) {
    notifyWarning(`朗读音频准备完成${detail} · 详情见面板，面板开启时会自动重试失败段`, { duration: 3200 })
  } else {
    const voiceLabel = targets.map((v) => v.name).join(' / ')
    notifySuccess(`朗读音频已就绪 · ${voiceLabel}${detail} · 详情见面板`, { duration: 2800 })
  }
  // 用户主动准备期间面板可能开着，此时看到的是那一刻的静态快照；
  // 预热完成后若面板仍开着，自动刷新一次，让统计跟上真实缓存状态。
  if (audioStatusVisible.value) nextTick(() => audioStatusPanelRef.value?.refresh())
}

// 朗读第 i 段的底层实现。start = 段内起始偏移；onDone = 本段读完的回调（全文模式串下一段）。
// Edge TTS：先 prepare（服务端合成 + 缓存，首次在线、之后本地），再本地 <audio> 播放；
// onWord 用 Edge 词单元已定位好的段全文 [start,end) 直接写 readingRange，高亮与音频同步。
async function speakParagraph(i, start, onDone, opts = {}) {
  const { end = 0, range = null, preserveSelection = false, onWordExtra = null } = opts
  const segs = props.paragraphSegments[i]
  if (!segs || !segs.length) {
    if (onDone) onDone()
    return
  }
  const fullText = segs.map((s) => s.text || '').join('')
  if (!fullText.trim()) {
    if (onDone) onDone()
    return
  }
  // 整段用【同一个 key = fullText】合成/取缓存：与预热/预取完全一致，跳转选中位置秒命中，
  // 不再用 fullText.slice(start)（那会生成新 key、必然 miss、在线等 ~6s）。
  // start 只决定播放起点：定位到覆盖该偏移的词，取其 timeMs 交给 play 做时间戳 seek。
  let startMs = 0
  let endMs = 0
  const epoch = ++readEpoch
  speakPending = true // 会话开始（含合成等待期），供 Esc 快速退出判断
  voiceSwitchToken++ // 新段开始：作废上一段的在途切换
  activePlayback = null
  readAloud.stop()
  // 段首不立刻改 readingPara：正文有选区时重建 <mark> 会抢走选区。
  // 自动续播的换段 / 回卷若用户正在选词，高亮留到 onWord 确认无选区后再切。

  let payload
  try {
    const voiceAtPrepare = currentVoice.value
    payload = await readAloud.prepare(fullText, fullText, 0, voiceAtPrepare)
    // 合成 / 取缓存期间用户切了音色：本段改用新音色，避免播出来仍是旧声
    if (currentVoice.value !== voiceAtPrepare) {
      payload = await readAloud.prepare(fullText, fullText, 0, currentVoice.value)
    }
  } catch (err) {
    if (epoch !== readEpoch) return // 已被新请求取代
    notifyError('朗读音频生成失败：' + (err?.message || '未知错误'))
    if (onDone) onDone(err)
    else clearReading()
    return
  }
  if (epoch !== readEpoch) return // 合成期间用户点了别处 / 停止，丢弃这次结果

  if (start > 0) {
    const words = payload.timedWords || []
    // 找第一个覆盖 start 的词（start 已由 captureReadStart 对齐到词首）；
    // 找不到（如选区在非词字符）则取起点 >= start 的最近词。
    const w = words.find((x) => x.start <= start && start < x.end) || words.find((x) => x.start >= start)
    if (w) startMs = w.timeMs
  }
  if (end > start) {
    const words = payload.timedWords || []
    // 选区子段：播到选区内最后一个词结束即回调（复用整段音频，不另合成）
    const w = [...words].reverse().find((x) => x.start < end)
    if (w) endMs = w.timeMs + (w.durMs || 0)
  }

  activePlayback = { epoch, i, fullText, start, end, range, onDone, voice: currentVoice.value }
  readAloud.play(payload, {
    startMs,
    endMs,
    // 用户主动发起的朗读在真正开播后清原生选区；自动续播（含末尾回卷）不清，
    // 否则用户正在选词时会被新一轮开播抢走选区。合成/加载等待期间也保留选中背景。
    onStart: () => {
      if (!preserveSelection) window.getSelection()?.removeAllRanges()
    },
    onWord: (w) => {
      // 字幕与高亮独立：即使正文有选区 / 冻结高亮，字幕仍随朗读词更新
      syncReadSubtitle(i, w)
      // 选中子段只高亮选区内的词
      if (range && (w.start < range.start || w.start >= range.end)) return
      // 正文有选区 / 正在拖选时冻结高亮：<mark> 重建或滚动都会打断选区，导致选不中文字。
      // 循环播放也一样——无选区时正常跟随高亮；一旦用户开始选词就让位给选区。
      if (draggingSelection || selectionInReader()) return
      // 换段 / 回卷后的首次无选区词才切高亮段，避免在此之前重建 DOM 抢走选区
      if (readingPara.value !== i) readingPara.value = i
      readingRange.value = [w.start, w.end]
      scrollReadingWord()
      if (onWordExtra) onWordExtra(w)
    },
    onEnd: (err) => {
      if (epoch !== readEpoch) return
      if (activePlayback?.epoch === epoch) activePlayback = null
      if (err) {
        notifyError('朗读播放失败：' + (err?.message || '未知错误'))
      }
      if (onDone) onDone(err)
      else clearReading()
    },
  })
}

// 全文串行循环朗读：从第 i 段（段内 start 偏移）起，每段读完自动读下一段；
// 读到末尾后若仍在全文模式（readingAll），回到第 0 段继续循环；用户停止才收尾。
function readFullFrom(i, start = 0, auto = false) {
  const total = props.paragraphSegments.length
  if (i >= total) {
    // 末尾回卷也是自动续播：不清选区，高亮等首个无选区的词再切回第 0 段。
    // 重置跳转记忆，让第二遍遇到同一张卡片时仍请求笔记面板重新定位。
    if (readingAll.value) {
      lastNoteJumpIdx = -1
      readFullFrom(0, 0, true)
    }
    else clearReading()
    return
  }
  // 空段直接跳到下一段
  if (!paraSpeechInfo(i, start)) {
    readFullFrom(i + 1, 0, true)
    return
  }
  // 播放当前段的同时，并发预取后续窗口内的段（提前量，切段时零等待）
  prefetchAhead(i)
  // 与段循环共用同一套笔记联动：读到落在某条笔记句内的词就跳到对应卡片，
  // 没匹配则保持现状、继续往下读（syncNoteCardByReadingWord 内部找不到 hit 即返回）。
  speakParagraph(i, start, () => readFullFrom(i + 1, 0, true), {
    preserveSelection: auto,
    onWordExtra: (w) => syncNoteCardByReadingWord(i, w),
  })
}

// 单段朗读按钮：再点当前段 = 停止；选区起点仅在同段时生效、消费后清空。
function onReadParagraph(i, fromSelection = false) {
  // 逐句模式下点「朗读本段」= 退出逐句；点的是当前句所在段也视为停止
  if (sentenceIdx.value >= 0) {
    stopReading()
    return
  }
  // 循环模式下点本段 = 退出循环；点其它段 = 先退出循环再朗读目标段
  if (loopPara.value === i) {
    stopReading()
    return
  }
  if (loopPara.value >= 0) stopReading()
  if (!fromSelection && readingPara.value === i && !readingAll.value) {
    stopReading()
    return
  }
  const start = readStart.value && readStart.value.para === i ? readStart.value.offset : 0
  readStart.value = null
  // 全文播放中选词重读：保持全文模式，从选处继续往后读；否则退出全文、只读本段。
  if (fromSelection && readingAll.value) {
    readFullFrom(i, start)
    return
  }
  readingAll.value = false
  if (!fromSelection) clearReading()
  speakParagraph(i, start, null)
}

// 朗读双语字幕：当前词落在哪条笔记句区间就显示该句英文原句 + 中文译文，没落在任何句子区间则清空。
// 与 syncNoteCardByReadingWord 用同一匹配规则（段号 + 段内偏移），因此全文 / 段循环 /
// 逐句 / 从句循环 / 卡片循环全部朗读模式都统一覆盖；只在开关开启时计算。
function syncReadSubtitle(i, w) {
  if (!readSubtitleEnabled.value || !w || typeof w.start !== 'number') return
  const hit = sentenceList.value.find(
    (s) => s.para === i && s.start <= w.start && w.start < s.end,
  )
  const english = hit ? hit.text : ''
  const chinese = hit ? hit.chinese : ''
  if (readSubtitleEnglish.value !== english) readSubtitleEnglish.value = english
  if (readSubtitleText.value !== chinese) readSubtitleText.value = chinese
}

// 请求笔记面板定位到指定卡片：noteIndex 驱动高亮，noteJumpNonce 保证同一张卡片
// 在全文循环下一遍再次命中时仍会重新滚动（Vue 只观察计数变化，不被相同下标吞掉）。
function requestNoteJump(idx, force = false) {
  if (!force && lastNoteJumpIdx === idx) return
  lastNoteJumpIdx = idx
  sentenceState.noteIndex = idx
  sentenceState.noteJumpNonce = (sentenceState.noteJumpNonce || 0) + 1
}

// 全文 / 段循环读到某句时联动笔记卡片：与逐句朗读共用 sentenceState.noteIndex，
// 只在该词落入某条笔记句的 [start,end) 且卡片下标变化时请求跳转；没匹配就保持现状，不强跳。
function syncNoteCardByReadingWord(i, w) {
  const hit = sentenceList.value.find(
    (s) => s.para === i && s.start <= w.start && w.start < s.end,
  )
  if (!hit) return
  requestNoteJump(hit.noteIdx)
}

// 单段循环播放（带词级高亮）：点按钮时若正文已有选区，则循环该选中的子段；否则循环整段。
// 选区在启动时就清掉，避免高亮重建 / 滚动抢占选区。
function playLoop(i) {
  if (loopPara.value !== i) return
  const sel = loopSelRange
  const start = loopStartOffset == null ? (sel ? sel.start : 0) : loopStartOffset
  const onDone = (err) => {
    if (err || loopPara.value !== i) {
      stopReading()
      return
    }
    // ↑/↓ 的句首起点只作用于当前这一遍；读完回卷时回到原范围起点（整段=段首，选区=选区首）。
    loopStartOffset = null
    playLoop(i)
  }
  const onWordExtra = (w) => {
    syncLoopSentenceByWord(i, w)
    syncNoteCardByReadingWord(i, w)
  }
  if (sel) {
    speakParagraph(i, start, onDone, {
      end: sel.end, range: sel, preserveSelection: true, onWordExtra,
    })
  } else {
    speakParagraph(i, start, onDone, { preserveSelection: true, onWordExtra })
  }
}

function onLoopParagraph(i) {
  // 先记录选区：点按钮本身会让浏览器收起选区，stopReading 也会清状态
  const sel = captureLoopSelection(i)
  // 同一段且没有新选区 = 再点一次停止；有选区则（重新）启动为「循环选中的子段」
  if (loopPara.value === i && !sel) {
    stopReading()
    return
  }
  stopReading()
  if (!paraSpeechInfo(i, 0)) return
  loopPara.value = i
  loopSelRange = sel
  loopStartOffset = null
  loopSentenceIdx = -1
  readingAll.value = false
  readStart.value = null
  // 选区已转成子段范围：立即清掉原生选区，高亮正常更新且不再抢选中
  window.getSelection()?.removeAllRanges()
  playLoop(i)
}

// ===== 逐句循环朗读 =====
// 循环播放当前句：复用 speakParagraph 的子区间播放（整段音频不重复合成），
// 读完自动重播同一句，直到用户按 ← / → 切句或点按钮 / 其它朗读操作停止。
function playSentence(idx) {
  const s = sentenceList.value[idx]
  if (!s || s.para < 0 || s.end <= s.start) return
  // 首次启动 / ← → 切句才通知笔记面板定位到对应卡片；同一句的循环重播不重复滚动，
  // 避免打断用户在笔记面板里的手动浏览。
  if (sentenceIdx.value !== idx) requestNoteJump(s.noteIdx, true)
  sentenceIdx.value = idx
  // 注意：speakParagraph 每次调用都会 ++readEpoch，故外层不能用自己的 epoch 比对——
  // 它的 onEnd 已用内部 epoch 挡掉被打断 / 切句后的过期回调，能走到这里就是本句正常读完。
  // 只需再确认仍是当前句（极端竞态下旧句回调不会重播），然后重播同一句形成循环。
  const onDone = (err) => {
    if (sentenceIdx.value !== idx) return
    if (err) {
      stopReading() // 错误提示已由 speakParagraph 发出，避免残留高亮
      return
    }
    playSentence(idx)
  }
  speakParagraph(s.para, s.start, onDone, {
    end: s.end,
    range: { para: s.para, start: s.start, end: s.end },
    preserveSelection: true,
  })
}

// 「逐句朗读本段」按钮 / 悬停段按 Z：优先从「悬停单词所在句」→「选区起点所在句」的句首开始循环。
// 跨句选区只按文档序起点取第一句；都不落在笔记句内时退回该段第一句。
// 已在逐句模式且目标句就是当前句 = 停止。
function onSentenceLoop(i, anchor = null) {
  const inPara = sentenceList.value
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => s.para === i)
  const sentenceAt = (offset) =>
    inPara.find(({ s }) => s.start <= offset && offset < s.end) ||
    inPara.find(({ s }) => s.start >= offset)
  let first = -1
  if (anchor && anchor.para === i) {
    const hit = sentenceAt(anchor.start)
    if (hit) first = hit.idx
  }
  if (first < 0) {
    const offset = selectionStartOffsetInParagraph(i)
    if (offset != null) {
      const hit = sentenceAt(offset)
      if (hit) first = hit.idx
    }
  }
  if (first < 0) first = sentenceList.value.findIndex((s) => s.para === i)
  if (first < 0) {
    notifyInfo('本段没有可朗读的笔记句子')
    return
  }
  if (sentenceIdx.value === first) {
    stopReading()
    return
  }
  stopReading()
  loopSelRange = null
  readingAll.value = false
  readStart.value = null
  window.getSelection()?.removeAllRanges()
  playSentence(first)
}

// 从当前句起点朗读其所在整段：首遍 seek 到当前句句首切入，读到段尾后回到所在段段首
// 循环整段（后续每遍都从段首起）。音频始终复用整段缓存、不设 end，靠完整段回调续播；
// 与逐句循环（只读该句区间）不同，读到后面落在别的笔记句时同样联动高亮对应卡片。
function playParagraphFromSentence(idx, fromParaStart = false) {
  const s = sentenceList.value[idx]
  if (!s || s.para < 0 || s.end <= s.start) return
  // 启动 / 换目标时定位到对应笔记卡片；同一段循环的重播不重复滚动
  if (paraLoopFromIdx.value !== idx) requestNoteJump(s.noteIdx, true)
  paraLoopFromIdx.value = idx
  const onDone = (err) => {
    if (paraLoopFromIdx.value !== idx) return
    if (err) {
      stopReading()
      return
    }
    // 回卷到所在段段首（offset 0）重播整段，而非回到当前句句首
    playParagraphFromSentence(idx, true)
  }
  speakParagraph(s.para, fromParaStart ? 0 : s.start, onDone, {
    preserveSelection: true,
    onWordExtra: (w) => syncNoteCardByReadingWord(s.para, w),
  })
}

// 左右方向键切句：在当前全局句子序列里跨段移动，到头/到尾循环回绕；
// 切完立即循环朗读新句（stopReading 清掉旧状态与在途合成，再启动新句）。
function switchSentence(delta) {
  const list = sentenceList.value
  if (!list.length) return
  let idx = sentenceIdx.value
  if (idx < 0) idx = delta > 0 ? -1 : 0
  let next = idx + delta
  if (next < 0) next = list.length - 1
  if (next >= list.length) next = 0
  // 定位不到正文的句子无法朗读，跳过（最多找一圈）
  for (let n = 0; n < list.length && list[next].para < 0; n++) {
    next = (next + delta + list.length) % list.length
  }
  if (list[next].para < 0) return
  stopReading()
  playSentence(next)
}

// 段循环内 ← / → 切句：句子边界复用笔记卡片定位出的 sentenceList，仍循环整段 / 原选区，
// 只是把每轮循环的起点跳到目标句；↑ / ↓ 按切段逻辑处理。
function loopSentenceCandidates() {
  return sentenceList.value
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => {
      if (s.para !== loopPara.value || s.end <= s.start) return false
      if (loopSelRange && !(s.start < loopSelRange.end && s.end > loopSelRange.start)) return false
      return true
    })
}
function syncLoopSentenceByWord(para, w) {
  if (loopPara.value !== para || !w || typeof w.start !== 'number') return
  const found = loopSentenceCandidates().find(({ s }) => w.start >= s.start && w.start < s.end)
  if (found) loopSentenceIdx = found.idx
}
function switchLoopSentence(delta) {
  if (loopPara.value < 0) return
  const candidates = loopSentenceCandidates()
  if (!candidates.length) return
  let pos = candidates.findIndex((c) => c.idx === loopSentenceIdx)
  if (pos < 0) {
    const off =
      loopStartOffset != null
        ? loopStartOffset
        : Array.isArray(readingRange.value)
          ? readingRange.value[0]
          : loopSelRange
            ? loopSelRange.start
            : 0
    pos = candidates.findIndex(({ s }) => off >= s.start && off < s.end)
    if (pos < 0) pos = delta > 0 ? -1 : 0
  }
  let next = pos + delta
  if (next < 0) next = candidates.length - 1
  if (next >= candidates.length) next = 0
  const target = candidates[next]
  const savedPara = loopPara.value
  const savedSel = loopSelRange
  stopReading()
  loopPara.value = savedPara
  loopSelRange = savedSel
  readingAll.value = false
  readStart.value = null
  loopSentenceIdx = target.idx
  const lo = savedSel ? savedSel.start : 0
  const hi = savedSel ? savedSel.end : Number.MAX_SAFE_INTEGER
  loopStartOffset = Math.max(lo, Math.min(target.s.start, hi - 1))
  requestNoteJump(target.s.noteIdx, true)
  window.getSelection()?.removeAllRanges()
  playLoop(savedPara)
}

// 段循环模式下 ↑ / ↓ 切段：在正文段落序列里前后移动，首段的上一段接末段、末段的下一段接首段；
// 跳过空段（无音频），切完立即循环新段。stopReading 清掉旧状态与在途合成，再启动新段。
function switchLoopParagraph(delta) {
  const total = props.paragraphSegments.length
  if (total <= 0) return
  let next = loopPara.value + delta
  // 回绕后跳过空段（最多找一圈）
  for (let n = 0; n < total && !paraSpeechInfo((next % total + total) % total); n++) {
    next = (next + delta + total) % total
  }
  const idx = (next % total + total) % total
  if (!paraSpeechInfo(idx)) return
  stopReading()
  loopPara.value = idx
  loopSelRange = null // 切段不继承上一段的选区子段
  readingAll.value = false
  readStart.value = null
  window.getSelection()?.removeAllRanges()
  playLoop(idx)
}

// 逐句朗读 ↑ / ↓ 切段：在「有可朗读句」的段之间移动，首尾回绕；
// 切完立即循环朗读目标段的第一句（不继承原段的句子位置）。
function switchSentenceParagraph(delta) {
  const list = sentenceList.value
  const paras = [...new Set(list.filter((s) => s.para >= 0 && s.end > s.start).map((s) => s.para))]
  if (!paras.length) return
  const cur = sentenceIdx.value >= 0 && list[sentenceIdx.value] ? list[sentenceIdx.value].para : -1
  let pos = paras.indexOf(cur)
  if (pos < 0) pos = delta > 0 ? -1 : 0
  let next = pos + delta
  if (next < 0) next = paras.length - 1
  if (next >= paras.length) next = 0
  const idx = list.findIndex((s) => s.para === paras[next] && s.end > s.start)
  if (idx < 0) return
  stopReading()
  playSentence(idx)
}

// 全文朗读当前词落在哪句（句子序列已过滤掉定位不到的句）；不在任何句内时取当前位置之前最近的一句。
function fullSentenceCursor(list, para, off) {
  for (let i = 0; i < list.length; i++) {
    const s = list[i]
    if (s.para === para && s.start <= off && off < s.end) return i
  }
  let last = -1
  for (let i = 0; i < list.length; i++) {
    const s = list[i]
    if (s.para < para || (s.para === para && s.start <= off)) last = i
    else break
  }
  return last
}

// 全文朗读方向键跳转：作废旧会话（在途合成 / 音频），但保留 readingAll，
// 让续读继续顺序播到末尾并回卷；清掉选区与跳转记忆，目标卡片可重新定位。
function restartFullFrom(para, start) {
  readEpoch++
  voiceSwitchToken++
  activePlayback = null
  readAloud.stop()
  readStart.value = null
  lastNoteJumpIdx = -1
  window.getSelection()?.removeAllRanges()
  readFullFrom(para, start)
}

// 全文朗读 ← / → 切句：只把续读起点跳到目标句句首，保持全文模式顺序朗读。
function switchFullSentence(delta) {
  const list = sentenceList.value.filter((s) => s.para >= 0 && s.end > s.start)
  if (!list.length) return
  const para = readingPara.value >= 0 ? readingPara.value : (readStart.value?.para ?? -1)
  const off = Array.isArray(readingRange.value) ? readingRange.value[0] : 0
  const cur = fullSentenceCursor(list, para, off)
  let next = cur + delta
  if (next < 0) next = list.length - 1
  if (next >= list.length) next = 0
  const target = list[next]
  restartFullFrom(target.para, target.start)
}

// 全文朗读 ↑ / ↓ 切段：在正文非空段之间移动、首尾回绕；从目标段段首继续全文顺序朗读。
function switchFullParagraph(delta) {
  const total = props.paragraphSegments.length
  if (total <= 0) return
  const cur = readingPara.value >= 0 ? readingPara.value : -1
  let next = cur < 0 ? (delta > 0 ? 0 : total - 1) : cur + delta
  for (let n = 0; n < total && !paraSpeechInfo((next % total + total) % total); n++) {
    next = (next + delta + total) % total
  }
  const idx = (next % total + total) % total
  if (!paraSpeechInfo(idx)) return
  restartFullFrom(idx, 0)
}

// 卡片「循环播放该句」请求：NotePanel 写 cardLoopNoteIndex + 自增 cardLoopNonce。
// 在正文句子序列里找该笔记卡片对应的可朗读句（定位不到正文的笔记行无法播），
// 先停掉正文正在进行的朗读（互斥：任何时刻只一处出声），再循环播放该句。
watch(
  () => sentenceState.cardLoopNonce,
  (nonce) => {
    if (!nonce) return
    const target = sentenceState.cardLoopNoteIndex
    if (target < 0) {
      stopReading() // 卡片按钮再次点击 = 停止（NotePanel 把 index 置 -1 并发请求）
      return
    }
    const idx = sentenceList.value.findIndex((s) => s.noteIdx === target && s.para >= 0)
    if (idx < 0) {
      sentenceState.cardLoopNoteIndex = -1
      notifyInfo('该笔记句子在正文中未找到对应位置，无法循环朗读')
      return
    }
    stopReading() // 互斥：停段循环 / 全文 / 逐句
    sentenceState.cardLoopNoteIndex = target // stopReading 清了它，这里恢复作为按钮高亮态
    playSentence(idx)
  },
)

// 卡片「从当前句循环该段」请求（快捷键 C）：NotePanel 写 cardParaLoopNoteIndex + nonce。
// 定位到正文句子后先停掉其它朗读，再从该句起点循环整段到段尾；再按 C = 停止。
watch(
  () => sentenceState.cardParaLoopNonce,
  (nonce) => {
    if (!nonce) return
    const target = sentenceState.cardParaLoopNoteIndex
    if (target < 0) {
      stopReading()
      return
    }
    const idx = sentenceList.value.findIndex((s) => s.noteIdx === target && s.para >= 0)
    if (idx < 0) {
      sentenceState.cardParaLoopNoteIndex = -1
      notifyInfo('该笔记句子在正文中未找到对应位置，无法从该句循环朗读本段')
      return
    }
    stopReading() // 互斥：停段循环 / 全文 / 逐句 / 卡片句循环
    sentenceState.cardParaLoopNoteIndex = target // stopReading 清了它，这里恢复请求态
    playParagraphFromSentence(idx)
  },
)

// 阅读区快捷键：
// - A：启动 / 停止循环朗读全文（等价标题左侧按钮），未朗读时也能启动
// - 悬停某段时按 C：启动该段循环朗读（有选中内容则循环选中内容，否则循环整段），再按停止
// - 悬停某段时按 Z：优先从悬停单词所在的笔记句句首开始逐句朗读（独立于悬停查词开关），再按同一句停止
// - 方向键三种朗读模式共用一套：← / → 上一句 / 下一句，↑ / ↓ 上一段 / 下一段
//   · 段循环：← / → 段内切句（仍循环整段 / 原选区，只跳起点），↑ / ↓ 切段（首尾回绕、跳过空段）
//   · 逐句朗读：← / → 全局切句（可跨段），↑ / ↓ 切到相邻的有可朗读句的段
//   · 全文朗读：只把续读起点跳到目标句 / 段，保持全文顺序朗读与末尾回卷，不退出全文模式
// - 朗读中空格：暂停 / 继续；朗读中（含暂停 / 合成等待）Esc：立即停止朗读，不触发文章页的关浮层 / 退出文章
// 均要求无修饰键、焦点不在输入框内。
function onReadingKeydown(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const t = e.target
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return

  // A：启动 / 停止循环朗读全文。放在 readingPara 守卫之前，未开始朗读时也能启动。
  if (e.code === 'KeyA' || e.key === 'a' || e.key === 'A') {
    e.preventDefault()
    onReadFull()
    return
  }

  // 悬停段落的段落级快捷键（C / Z）：与段首「循环」「逐句」按钮等价
  if (hoveredPara.value >= 0 && (e.code === 'KeyC' || e.key === 'c' || e.key === 'C' || e.code === 'KeyZ' || e.key === 'z' || e.key === 'Z')) {
    e.preventDefault()
    if (e.code === 'KeyC' || e.key === 'c' || e.key === 'C') onLoopParagraph(hoveredPara.value)
    else onSentenceLoop(hoveredPara.value, hoveredWordAnchor)
    return
  }

  // 方向键：三种朗读模式共用——左右切句、上下切段。只在确有朗读模式时才吞掉，
  // 否则让位页面滚动 / 其它处理器。放在 readingPara 守卫之前，刚启动尚未出词时也能跳。
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    const sentenceKey = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1
    if (loopPara.value >= 0 || sentenceIdx.value >= 0 || readingAll.value) {
      e.preventDefault()
      if (loopPara.value >= 0) {
        if (sentenceKey) switchLoopSentence(delta)
        else switchLoopParagraph(delta)
      } else if (sentenceIdx.value >= 0) {
        if (sentenceKey) switchSentence(delta)
        else switchSentenceParagraph(delta)
      } else {
        if (sentenceKey) switchFullSentence(delta)
        else switchFullParagraph(delta)
      }
      return
    }
  }

  if (readingPara.value < 0) return
  if (e.code !== 'Space' && e.key !== ' ') return
  e.preventDefault()
  readAloud.togglePause()
}

// 是否处于朗读会话（含合成等待 / 暂停态）：speakPending 覆盖从点朗读到真正出词的全程，
// 暂停只停 <audio> 不改它，故仍为真；stopReading / clearReading 会把它清零。
function isReadingSession() {
  return (
    speakPending ||
    readingAll.value ||
    loopPara.value >= 0 ||
    sentenceIdx.value >= 0 ||
    paraLoopFromIdx.value >= 0 ||
    readingPara.value >= 0 ||
    sentenceState.cardLoopNoteIndex >= 0 ||
    sentenceState.cardParaLoopNoteIndex >= 0 ||
    !!activePlayback
  )
}
// Esc 快速退出朗读：捕获阶段抢先于文章页的 Esc（关浮层 / 退出文章），但只在确有朗读会话时消费。
// 让位情形（一律 return，交回原有 Esc 链路）：卡片重新录入中（NotePanel 取消录入）、
// 复制工具条可见（它的捕获处理器已先处理）、焦点在输入框 / 可编辑区。
function onReadingEscape(e) {
  if (e.key !== 'Escape' && e.code !== 'Escape') return
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
  if (document.querySelector('.card-edit')) return
  if (copyToolbar.value.visible) return
  const t = e.target
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
  if (!isReadingSession()) return
  e.preventDefault()
  e.stopImmediatePropagation() // 朗读中 Esc 只停朗读，不再关浮层 / 退出文章
  stopReading()
}

// 标题左侧「循环朗读全文」按钮：从第 0 段开始连续循环朗读，读到末尾自动回到第 0 段；
// 再点则停止（含中途停止）。与段循环 / 逐句 / 卡片循环互斥。
function onReadFull() {
  if (loopPara.value >= 0 || sentenceIdx.value >= 0) stopReading()
  if (readingAll.value) {
    stopReading()
    return
  }
  readingAll.value = true
  readStart.value = null
  lastNoteJumpIdx = -1
  readFullFrom(0)
}

// 命中期间临时隐藏批注的视觉样式（黄色高亮底色 / 红色下划线），避免与命中蓝底叠加
// 产生割裂感；只影响视觉，data-annot-id 与悬停/点击卡片交互保留，批注数据不变。
// 选区消失 → readerSearchText 清空 → hasHit 变 false → 批注样式随 Vue 渲染自动恢复。
function annotSegClass(seg) {
  if (seg.hasHit) return []
  return [...new Set([seg.annotation.type, ...(seg.annotations || []).map((a) => a.type)])]
}
function annotSegStyle(seg) {
  if (seg.hasHit) return {}
  const h = seg.annotations?.find((a) => a.type === 'highlight')
  // 黄色高亮用纯色（取原荧光笔渐变 #fff9b0→#fff176 的中段色，观感基本一致）。
  // 高亮 span 绝不能有左右 padding / 圆角：::selection 只覆盖字形区，
  // padding 区既不会被粉色选区覆盖，又可能露出底色，把连续选区切成一段段。
  return h ? { background: '#fff593' } : {}
}

// readerSearchText 变化后，<mark> 由 Vue 渲染完成；这里只负责滚动定位到当前命中
watch(readerSearchNonce, () => {
  const keyword = readerSearchText ? readerSearchText.value : ''
  if (!keyword) return
  nextTick(() => {
    const body = document.querySelector('.reader .reader-body')
    if (!body) return
    scrollToReaderHit(body, Math.max(0, readerHit.index), '.reader .reader-content')
  })
})

function onReaderMouseDown(e) {
  // 右键交给 contextmenu 处理，不进入选词冻结 / 朗读起点记录链路
  if (e && e.button !== 0) return
  // 点击朗读 / 循环按钮不算选词（且不能清空刚记录的选区起点）
  if (e.target && e.target.closest && e.target.closest('.para-read-btn, .para-loop-btn, .para-sentence-btn')) return
  // 正文内按下即视为开始选词：冻结朗读高亮，避免选区被 <mark> 重建打断
  if (e.target && e.target.closest && e.target.closest('.reader-body')) {
    draggingSelection = true
    resetWordHover() // 开始选词 / 点击正文时立即收起悬停词卡
  }
}

function onReaderMouseUp(e) {
  draggingSelection = false
  // 右键只用于弹批注栏，不触发正文 → 笔记联动；否则重建笔记 <mark> 会连带扰动正文标记布局
  if (e && e.button !== 0) return
  // 点朗读 / 循环按钮时保留此前记录的选区起点（mouseup 早于 click，不能被清空）
  if (e && e.target && e.target.closest && e.target.closest('.para-read-btn, .para-loop-btn, .para-sentence-btn')) return
  // 循环模式下不在 mouseup 时改子段：只在点循环按钮那一刻取选区（见 onLoopParagraph）。
  // 这里只清掉 readStart，避免停止循环后误用过期选区；非循环时照常记录朗读起点。
  if (loopPara.value >= 0) readStart.value = null
  else captureReadStart()
  // 朗读中选中文字 → 立即从选中位置重新朗读（而非冻结高亮干等）；循环 / 逐句模式不打断。
  // 选区无效时 captureReadStart 已把 readStart 清空，故这里只在有有效选区时重读。
  if (loopPara.value < 0 && sentenceIdx.value < 0 && readingPara.value >= 0 && readStart.value) {
    onReadParagraph(readStart.value.para, true)
    return
  }
  // 笔记面板常驻展开，直接联动
  if (!noteSearchText || !noteSearchNonce) return
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return
  // 仅处理落在正文 DOM 内的选区，避免与笔记侧（反向联动）互相干扰
  const inReader = (node) => {
    const el = node && node.nodeType === 3 ? node.parentElement : node
    return !!(el && el.closest && el.closest('.reader-body'))
  }
  if (!inReader(sel.anchorNode) || !inReader(sel.focusNode)) return
  // 用单词边界补全后的完整文本作为查找关键词（而非未完全选中的划取内容）
  const text = getExpandedSelectionText()
  if (!text) return
  // 标记当前激活的是正向联动（正文选中 → 笔记高亮），选区消失时按此清除
  if (activeSearchMode) activeSearchMode.value = 'forward'
  // 逐句精确：选区起点落在哪条笔记句就只高亮那张卡片；落在句子外时 null 走全文回退
  const noteIndex = selectionNoteIndex()
  if (noteSearchScope) noteSearchScope.value = Number.isInteger(noteIndex) ? { noteIndex } : null
  noteSearchText.value = text
  noteSearchNonce.value++
}

onMounted(() => {
  // 恢复至编辑前的滚动位置
  if (props.scrollTop) {
    nextTick(() => {
      const el = document.querySelector('.reader .reader-content')
      if (el) el.scrollTop = props.scrollTop
    })
  }
  // 正文按下即冻结朗读高亮（赶在选区形成前），松手后再恢复；同时用于选中 → 笔记高亮联动
  document.addEventListener('mousedown', onReaderMouseDown)
  document.addEventListener('mouseup', onReaderMouseUp)
  // 左侧工具条：点击工具条以外区域收起
  document.addEventListener('mousedown', onLeftToolsOutsideClick)
  // 复制工具条：点外部 / Esc 收起（捕获阶段先于文章页的 Esc 返回列表处理）
  document.addEventListener('mousedown', onCopyToolbarOutsideClick)
  document.addEventListener('keydown', onCopyToolbarKeydown, true)
  // 朗读中 Esc 退出（含暂停）：捕获阶段先于文章页 Esc，且复制工具条可见时已由上面处理器 stopImmediatePropagation
  document.addEventListener('keydown', onReadingEscape, true)
  // 朗读状态下空格暂停 / 继续
  document.addEventListener('keydown', onReadingKeydown)
  // 正文段落已读标记：本组件随文章挂载，加载服务端保存的已读段
  loadReadParagraphs()
})
// 中断后台预热：代次自增让循环在下一个检查点退出，取消在途 fetch 避免离开文章后仍写缓存。
// 切文章 / 卸载都调用——卸载时尤其关键，否则预热会继续合成完并弹「已就绪」提示。
function abortWarmup() {
  warmupToken++
  cancelWarmupStartMsg()
  abortReadTts()
}
// 切换文章 / 卸载时停止朗读，避免残留朗读与旧词高亮；同时中断旧文章的后台预热与其提示消息
watch(() => props.articleId, () => {
  abortWarmup()
  stopReading()
  loadReadParagraphs() // 重新加载新文章的已读段
})
// 正文数据 / 批注 / 滚动恢复落地后只刷新已打开的状态面板，不触发任何下载。
watch(() => props.contentReadyTick, () => {
  if (audioStatusVisible.value) nextTick(() => audioStatusPanelRef.value?.refresh())
})
// 编辑保存后正文变了：停止可能过期的朗读、清空前端旧文本 blob 缓存（避免残留无引用 objectURL），
// 并刷新状态面板，但默认不重新下载音频。缓存按文本寻址不会误播，清 blob 只是及时释放内存。
// 编辑期间本组件被 v-if 卸载、保存后重新挂载，故用 immediate 在挂载时读取最新值；
// 值 <= 0 表示文本未变（含「进入编辑又取消」时被归零的场景）。
watch(() => props.audioForceTick, (v) => {
  if (v <= 0) return
  stopReading()
  clearReadCache()
  if (audioStatusVisible.value) nextTick(() => audioStatusPanelRef.value?.refresh())
}, { immediate: true })
onUnmounted(() => {
  cancelWordHoverFrame()
  document.removeEventListener('mousedown', onReaderMouseDown)
  document.removeEventListener('mouseup', onReaderMouseUp)
  document.removeEventListener('mousedown', onLeftToolsOutsideClick)
  document.removeEventListener('mousedown', onCopyToolbarOutsideClick)
  document.removeEventListener('keydown', onCopyToolbarKeydown, true)
  document.removeEventListener('keydown', onReadingEscape, true)
  document.removeEventListener('keydown', onReadingKeydown)
  abortWarmup()
  stopReading()
})

function onAnnotEnter(e, annotation) {
  emit('annotMouseEnter', e, annotation)
}
function onAnnotLeave() {
  emit('annotMouseLeave')
}
function onAnnotClick(e, annotation) {
  emit('annotClick', e, annotation)
}
function onWheel() {
  hideCopyToolbar()
  resetWordHover()
  emit('scrollAway')
}

// ===== 正文单词悬停：事件委托 + rAF 节流，纯读取不改正文 DOM =====
// 悬停词锚点独立于「悬停查词」开关，供 Z 键定位所在句；wordHover* 事件只控制悬停词卡。
let hoverRaf = 0
let hoverPending = null
let lastHoverKey = ''
function cancelWordHoverFrame() {
  if (hoverRaf) cancelAnimationFrame(hoverRaf)
  hoverRaf = 0
  hoverPending = null
}
function cancelHoverLookupEmit() {
  if (lastHoverKey) {
    lastHoverKey = ''
    emit('wordHoverCancel')
  }
}
function clearHoverWordAnchor() {
  hoveredWordAnchor = null
}
function resetWordHover() {
  cancelWordHoverFrame()
  clearHoverWordAnchor()
  cancelHoverLookupEmit()
}
function onBodyMouseMove(e) {
  const inAnnot = !!e.target?.closest?.('.annotated')
  // 批注卡优先：悬停批注 span 时不弹悬停词卡，但仍取词锚点供 Z 键朗读所在句
  if (inAnnot) cancelHoverLookupEmit()
  // 正在选词 / 按住鼠标 / 存在非空选区时，全部让位给选词与标注
  if (draggingSelection || e.buttons) {
    resetWordHover()
    return
  }
  const sel = window.getSelection()
  if (sel && !sel.isCollapsed && sel.toString().trim()) {
    resetWordHover()
    return
  }
  const body = e.currentTarget
  hoverPending = { body, x: e.clientX, y: e.clientY, inAnnot }
  if (hoverRaf) return
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0
    const cur = hoverPending
    hoverPending = null
    if (!cur) return
    const hit = findWordAtPoint(cur.body, cur.x, cur.y)
    if (!hit) {
      clearHoverWordAnchor()
      if (lastHoverKey) {
        lastHoverKey = ''
        emit('wordHoverLeave')
      }
      return
    }
    hoveredWordAnchor = { para: hit.paraIndex, start: hit.start, end: hit.end }
    if (!props.hoverLookupEnabled || cur.inAnnot) return
    if (hit.key === lastHoverKey) return
    lastHoverKey = hit.key
    emit('wordHover', hit.word, cur.x, cur.y)
  })
}
function onBodyMouseLeave() {
  cancelWordHoverFrame()
  clearHoverWordAnchor()
  if (lastHoverKey) {
    lastHoverKey = ''
    emit('wordHoverLeave')
  }
}
watch(() => props.hoverLookupEnabled, (enabled) => {
  if (!enabled) cancelHoverLookupEmit()
})

function addRedLineRange(pos) {
  return overlayRef.value?.addRedLineRange?.(pos) || false
}
function deleteRedLineGroup(groupId) {
  return overlayRef.value?.deleteGroup?.(groupId) || false
}
defineExpose({ redlines, addRedLineRange, deleteRedLineGroup })

</script>

<template>
  <div class="reader">
    <div class="reader-top-bar"></div>
    <div class="reader-content" @wheel="onWheel">
      <div
        class="reader-left-tools"
        :class="{ open: leftToolsOpen }"
        @mouseenter="leftToolsOpen = true"
      >
        <div
          class="lt-handle"
          :title="leftToolsOpen ? '左侧工具已展开（点击其他位置收起）' : '悬停展开左侧工具'"
          :aria-expanded="leftToolsOpen"
        >{{ leftToolsOpen ? '◀' : '▶' }}</div>
        <div class="lt-buttons">
          <button class="lt-btn" title="书签" @click="emit('toggleBookmarks')">
            <img class="lt-icon" src="/list.png" alt="书签" width="20" height="20" />
          </button>
          <button
            class="lt-btn"
            :class="{ active: readSubtitleEnabled }"
            :title="`朗读双语字幕：当前${readSubtitleEnabled ? '开启' : '关闭'}，点击切换（仅笔记卡片覆盖的句子显示英文原句 + 中文译文，英文在上，可拖到网页任意位置）`"
            @click="toggleReadSubtitle"
          >
            <svg class="lt-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="2" y="5" width="20" height="14" rx="2" />
              <path d="M6 10h8M6 14h5" />
              <path d="M17 14h1" />
            </svg>
          </button>
          <button
            class="lt-btn"
            :class="{ active: audioStatusVisible }"
            :title="audioStatusVisible ? '关闭音频准备情况面板' : '查看音频准备情况'"
            @click="toggleAudioStatus"
          >
            <svg class="lt-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 20V10" />
              <path d="M10 20V4" />
              <path d="M16 20v-7" />
              <path d="M22 20H2" />
            </svg>
          </button>
          <button
            v-if="drawMode"
            class="lt-btn"
            :class="{ active: autoRedLine }"
            :title="`划词自动添加红线：当前${autoRedLine ? '开启' : '关闭'}，点击切换（开启后正文划词松手即自动加线，再次划同一处取消；状态重启后保持）`"
            @click="toggleAutoRedLine"
          >
            <svg class="lt-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 17c1.5-2 3-2 4.5 0s3 2 4.5 0 3-2 4.5 0 3 2 4.5 0" />
              <path d="M8 3v6M6 4h4M6 8h4" />
            </svg>
          </button>
          <button
            class="lt-btn"
            :class="{ active: autoPronounce }"
            :title="`查词后自动发音：当前${autoPronounce ? '开启' : '关闭'}，点击切换（自动/手动查词通用）`"
            @click="autoPronounce = !autoPronounce"
          >
            <svg class="lt-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M11 5 6 9H2v6h4l5 4V5Z" />
              <path v-if="autoPronounce" d="M15.5 8.5a5 5 0 0 1 0 7" />
              <path v-if="autoPronounce" d="M18.5 5.5a9 9 0 0 1 0 13" />
              <path v-if="!autoPronounce" d="m17 9 5 6m0-6-5 6" />
            </svg>
          </button>
          <button
            class="lt-btn"
            :class="{ active: annotationsLandscape }"
            :title="`批注章节横版排版（PDF）：当前${annotationsLandscape ? '开启' : '关闭'}，点击切换`"
            @click="emit('toggleAnnotationsLandscape')"
          >
            <svg class="lt-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="2" y="6" width="20" height="12" rx="2" />
              <path d="M6 10h8M6 14h5" />
            </svg>
          </button>
        </div>
      </div>
      <div class="reader-title-row">
        <button
          class="para-read-btn title-read-btn"
          :class="{ 'is-reading': readingAll }"
          :title="readingAll ? '停止循环朗读全文（快捷键 A）' : '循环朗读全文（快捷键 A）'"
          @click.stop="onReadFull"
        >
          <svg v-if="readingAll" viewBox="0 0 1024 1024" width="16" height="16" fill="currentColor">
            <rect x="240" y="240" width="544" height="544" rx="60" />
          </svg>
          <svg v-else viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M17 2l4 4-4 4" />
            <path d="M3 11V9a4 4 0 0 1 4-4h14" />
            <path d="M7 22l-4-4 4-4" />
            <path d="M21 13v2a4 4 0 0 1-4 4H3" />
          </svg>
        </button>
        <h1 class="reader-title">{{ article.title }}</h1>
      </div>
      <div
        class="reader-body"
        :style="{ fontSize: props.fontSize + 'px' }"
        @contextmenu="onBodyContextMenu"
        @mousemove="onBodyMouseMove"
        @mouseleave="onBodyMouseLeave"
      >
        <div
          v-for="(segments, i) in renderParagraphs"
          :key="i"
          class="para-block"
          :class="{ 'para-hovered': hoveredPara === i, 'para-read': isParaRead(i), 'para-numbered': paragraphIsNumbered[i] }"
          @mouseenter="onParaEnter(i)"
          @mouseleave="onParaLeave"
        >
          <button
            class="para-loop-btn"
            :class="{ 'is-looping': loopPara === i }"
            :title="loopPara === i ? '停止循环播放（有选中内容时点击则改为循环选中内容；快捷键 C；↑ 上一句 / ↓ 下一句仍循环整段或原选区；← 上一段 / → 下一段，首尾回绕）' : '循环播放本段（先选中文字则循环选中内容；悬停本段按 C；循环中 ↑ 上一句 / ↓ 下一句，← 上一段 / → 下一段）'"
            @mousedown.prevent.stop="() => {}"
            @click.stop="onLoopParagraph(i)"
          >
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M17 2l4 4-4 4" />
              <path d="M3 11V9a4 4 0 0 1 4-4h14" />
              <path d="M7 22l-4-4 4-4" />
              <path d="M21 13v2a4 4 0 0 1-4 4H3" />
            </svg>
          </button>
          <button
            class="para-sentence-btn"
            :class="{ 'is-looping': sentenceIdx >= 0 && sentenceList[sentenceIdx]?.para === i }"
            :title="sentenceIdx >= 0 && sentenceList[sentenceIdx]?.para === i ? '停止逐句朗读（← 上一句 / → 下一句；快捷键 Z）' : '逐句朗读本段的笔记句子（有选中内容则从选中句句首开始；悬停本段按 Z；← 上一句 / → 下一句）'"
            @mousedown.prevent.stop="() => {}"
            @click.stop="onSentenceLoop(i)"
          >
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 6h16M4 12h12M4 18h8" />
            </svg>
          </button>
          <p class="article-para">
            <!-- key 用片段起点偏移而非数组索引：新增/删除批注会改变片段划分，
                 索引 key 会让 Vue 按位置复用旧节点，导致高亮样式不刷新（刷新页面才显示）。 -->
            <!-- 命中高亮由 buildDisplayParagraphs 计算、Vue 渲染 <mark>，纯数据驱动；
                 .annotated 批注的 class/:style 始终由 Vue 托管，不会被 JS 改写 DOM 破坏。 -->
            <template v-for="seg in segments" :key="seg.key">
              <span v-if="seg.type === 'text'" :class="{ 'note-redline': seg.red }"><template v-for="(part, pi) in seg.renderParts" :key="pi"><mark v-if="part.hitIdx >= 0" class="reader-hit" :class="{ 'reader-hit-current': part.hitIdx === readerHit.index, 'reading-current': part.reading, 'favorite-bold': part.favorite }" :data-hit-index="part.hitIdx">{{ part.text }}</mark><mark v-else-if="part.reading" class="reading-current" :class="{ 'favorite-bold': part.favorite }">{{ part.text }}</mark><span v-else-if="part.favorite" class="favorite-bold">{{ part.text }}</span><template v-else>{{ part.text }}</template></template></span>
              <span
                v-else
                class="annotated"
                :class="[...annotSegClass(seg), ...(seg.red ? ['note-redline'] : [])]"
                :style="annotSegStyle(seg)"
                :data-annot-id="
                  [
                    ...new Set([seg.annotation.id, ...(seg.annotations || []).map((a) => a.id)]),
                  ].join(' ')
                "
                @mouseenter="onAnnotEnter($event, seg.annotation)"
                @mouseleave="onAnnotLeave()"
                @click.stop="onAnnotClick($event, seg.annotation)"
                ><template v-for="(part, pi) in seg.renderParts" :key="pi"><mark v-if="part.hitIdx >= 0" class="reader-hit" :class="{ 'reader-hit-current': part.hitIdx === readerHit.index, 'reading-current': part.reading, 'favorite-bold': part.favorite }" :data-hit-index="part.hitIdx">{{ part.text }}</mark><mark v-else-if="part.reading" class="reading-current" :class="{ 'favorite-bold': part.favorite }">{{ part.text }}</mark><span v-else-if="part.favorite" class="favorite-bold">{{ part.text }}</span><template v-else>{{ part.text }}</template></template></span>
            </template>
          </p>
        </div>
      </div>
      <RedLineOverlay
        ref="overlayRef"
        :draw-mode="drawMode"
        :auto-add-line="autoRedLine"
        :color="drawColor"
        :article-id="articleId"
        :content-ready-tick="contentReadyTick"
      />
      <AudioStatusPanel
        ref="audioStatusPanelRef"
        :visible="audioStatusVisible"
        :texts="audioStatusTexts"
        :current-voice-id="currentVoice"
        :warming="warmupActive"
        @close="closeAudioStatus"
        @rewarm="onAudioRewarm"
        @select-voice="selectVoice"
      />
      <Teleport to="body">
        <div
          v-if="copyToolbar.visible"
          class="copy-original-toolbar"
          :style="{ left: copyToolbar.x + 'px', top: copyToolbar.y + 'px' }"
          @mousedown.prevent.stop
          @click.stop
          @contextmenu.prevent.stop
          @wheel.prevent.stop
        >
          <button class="copy-tb-btn" title="复制当前悬停段原文" @click="copyOriginal('para')">复制当前段原文</button>
          <button class="copy-tb-btn" title="复制全文原文" @click="copyOriginal('all')">复制全文原文</button>
          <div class="copy-tb-divider"></div>
          <button class="copy-tb-btn" title="将当前段标记为已读（正文加橙黄色线框）" @click="setParaRead(true)">已读</button>
          <button class="copy-tb-btn" title="将当前段标记为未读（移除线框）" @click="setParaRead(false)">未读</button>
          <div class="copy-tb-divider"></div>
          <button class="copy-tb-btn copy-tb-ai" title="用本地 AI 解释当前悬停句（发送整段上下文）" @click="explainSentence">✦ 解释本句</button>
          <button class="copy-tb-btn copy-tb-ai" title="用本地 AI 总结当前悬停段（中文）" @click="summarizePara">✦ 总结该段</button>
        </div>
      </Teleport>
    </div>
    <!-- 朗读双语字幕：Teleport 到 body + 固定定位，可在整个网页视口拖动；英文在上、中文在下，双击复位到底部。 -->
    <Teleport to="body">
      <div
        v-if="readSubtitleEnabled && (readSubtitleEnglish || readSubtitleText)"
        class="read-subtitle-bar"
        :class="{ dragging: subtitleDragging, positioned: !!readSubtitlePos }"
        :style="readSubtitlePos ? { left: readSubtitlePos.x + 'px', top: readSubtitlePos.y + 'px' } : {}"
        @mousedown.prevent="onSubtitleDragStart"
        @dblclick.stop.prevent="resetSubtitlePos"
      >
        <div v-if="readSubtitleEnglish" class="read-subtitle-en">{{ readSubtitleEnglish }}</div>
        <div v-if="readSubtitleText" class="read-subtitle-zh">{{ readSubtitleText }}</div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.reader {
  flex: 1;
  min-height: 0;
  width: 100%;
  max-width: 960px;
  background: #fff;
  border-radius: 0 0 12px 12px;
  border: 1px solid #ebeef5;
  border-top: none;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.06);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
}
/* 朗读双语字幕：Teleport 到 body 的固定定位浮层，默认视口底部居中，可拖到网页任意位置，双击复位 */
.read-subtitle-bar {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  /* 高于正文红线(900)、左侧工具条(1000)与右侧面板(9000)；低于批注/查词交互层 */
  z-index: 9500;
  max-width: min(680px, calc(100vw - 48px));
  padding: 8px 20px;
  background: rgba(17, 17, 17, 0.78);
  color: #fff;
  font-size: 17px;
  line-height: 1.5;
  text-align: justify;
  border-radius: 10px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
  cursor: grab;
  user-select: none;
  white-space: pre-wrap;
  word-break: break-word;
  pointer-events: auto;
}
.read-subtitle-en {
  color: #fff;
  font-size: 17px;
}
.read-subtitle-zh {
  margin-top: 2px;
  color: #fde68a;
  font-size: 15px;
}
.read-subtitle-bar.positioned {
  left: auto;
  bottom: auto;
  transform: none;
}
.read-subtitle-bar.dragging {
  cursor: grabbing;
  opacity: 0.88;
}
.reader-top-bar {
  display: none;
}
.reader-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 20px 32px 40px;
}
.reader-title,
.reader-body {
  width: 100%;
  max-width: 720px;
  padding: 0;
  box-sizing: border-box;
}
/* 标题行：左侧「朗读全文」按钮 + 标题同行。
   .reader-content 是 align-items:center，必须显式给宽度，否则整行按内容收缩被居中。 */
.reader-title-row {
  position: relative;
  width: 100%;
  max-width: 720px;
  box-sizing: border-box;
  margin-bottom: 8px;
}
.reader-title {
  font-size: 28px;
  font-weight: 700;
  color: #1a1a2e;
  line-height: 1.3;
  margin: 0;
  letter-spacing: -0.5px;
}
.reader-body {
  counter-reset: para;
  font-family:
    -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 16px;
  color: #333;
  line-height: 1.8;
  text-align: justify;
  user-select: text;
  cursor: text;
}
.reader-body ::selection {
  background: #fce4ec;
  color: #333;
}
/* 高亮 span 内被选中的文字同样用粉色覆盖，避免黄色渐变从字形区透出 */
.reader-body .annotated.highlight::selection {
  background: #fce4ec;
  color: #333;
}
/* 红线覆盖区与选区重叠时用更深的粉色 #f4c0c8（普通选区 #fce4ec），与笔记侧一致，
   便于判断选中内容；由浏览器选区层直接绘制，不受 SVG 覆盖层绘制顺序影响 */
.reader-body .note-redline::selection,
.reader-body .note-redline.annotated::selection,
.reader-body .note-redline.annotated.highlight::selection {
  background: #f4c0c8;
  color: #333;
}
.article-para {
  margin: 0 0 16px;
  white-space: pre-wrap;
}
/* 收藏的笔记句子在正文中加粗；可与批注色 / 下划线 / 朗读高亮叠加。
   字重变化不改变段盒尺寸，RedLineOverlay 的 ResizeObserver 不触发，故 watch favoriteState 后主动 redraw。 */
.favorite-bold {
  font-weight: 700;
}
/* 批注悬停不虚化：与笔记红线一致，避免选区开始 / 结束时深浅不一致 */
.annotated {
  cursor: pointer;
}
/* 黄色高亮紧贴文字，不占用任何额外盒空间：
   一旦有左右 padding / 圆角，::selection 只画在字形区，padding 区
   既盖不上粉色又可能露出底色，连续选区会被切成一段段。 */
.annotated.highlight {
  padding: 0;
  border-radius: 0;
}
.annotated.underline {
  text-decoration: underline;
  text-decoration-color: #e74c3c;
  text-decoration-thickness: 2px;
  text-underline-offset: 5px;
  text-decoration-skip-ink: none;
}
.annotated.underline:hover {
  text-decoration-color: #c0392b;
}
/* 笔记面板选中文字 → 正文命中词高亮：<mark> 由本组件模板（Vue）渲染，
   命中片段由 buildDisplayParagraphs 计算；保留 :deep() 写法即可命中。 */
:deep(.reader-hit) {
  /* 半透明蓝底（不用实心，避免盖住正文；批注底色在命中期间已临时隐藏）。
     命中短语常跨多个 seg/Vue span，会被渲染成多个相邻 <mark>；四周描边与圆角会在
     接缝处画出竖线、把连续命中切成多块（割裂感），故只保留底色、不描边、不圆角，
     相邻 mark 自然融成一整条连续高亮，也不会撑宽内联盒导致重排。 */
  background: rgba(64, 158, 255, 0.4);
  color: inherit;
  border-radius: 0;
  box-shadow: none;
  /* 跨行命中时各行的背景片段保持完整 */
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
/* 回车定位到的当前命中：更深蓝，区别于其他浅蓝命中（同样不描边，避免接缝竖线） */
:deep(.reader-hit.reader-hit-current) {
  background: rgba(13, 71, 161, 0.55);
  color: inherit;
  box-shadow: none;
}
/* 逐段朗读：当前词高亮（参考 read.html 的黄底深字）。
   放在命中样式之后且选择器更具体 —— 朗读词若正好落在命中段上，朗读色覆盖命中蓝底。
   圆角 / box-decoration-break 仅在单词词间出现，跨行时各片段保持完整。 */
:deep(.reading-current),
:deep(.reader-hit.reading-current),
:deep(.reader-hit.reader-hit-current.reading-current) {
  background: #fde047;
  color: #111;
  border-radius: 3px;
  box-shadow: none;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}

.para-block {
  margin-bottom: 4px;
  position: relative;
}
/* 「第N段」与「已读」常态显示（不再依赖悬停）：左上角段号 + 右上角已读标记，
   两者同款 10px 微软雅黑，已读用绿色 #3cbf1b。均为绝对定位、不占文档流、不吃鼠标事件。
   段号只统计段尾为英文句号 . 的行（.para-numbered）：无句号的标题行不递增计数、不显示段号，
   第一个以 . 结尾的行即「第1段」。仅显示层，不改 paragraphs 数组下标口径。 */
.para-block.para-numbered {
  counter-increment: para;
}
.para-block.para-numbered::before {
  content: '第' counter(para) '段';
  position: absolute;
  left: 8px;
  top: -4px;
  font-size: 10px;
  color: #bbb;
  white-space: nowrap;
  font-family: 'Microsoft YaHei', '微软雅黑', sans-serif;
  line-height: inherit;
  user-select: none;
  pointer-events: none;
}
.para-block.para-read::after {
  content: '已读';
  position: absolute;
  right: 8px;
  top: -4px;
  font-size: 10px;
  color: #3cbf1b;
  white-space: nowrap;
  font-family: 'Microsoft YaHei', '微软雅黑', sans-serif;
  line-height: inherit;
  user-select: none;
  pointer-events: none;
}
.para-hovered {
  position: relative;
  background: #fafafa;
  border-radius: 6px;
  box-shadow: 0 0 0 8px #fafafa;
  margin: 0;
  padding: 0;
}
.para-block {
  position: relative;
}
/* 每段朗读按钮：默认隐藏，悬停该段显现；朗读中的段常驻显示。
   放在段首左侧（与「第N段」提示同侧），不随正文选区高亮，避免干扰选取文本。 */
.para-read-btn {
  position: absolute;
  left: -22px;
  top: 2px;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: #b36b5e;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s, color 0.15s, transform 0.15s;
  line-height: 1;
}
.para-block:hover .para-read-btn,
.para-read-btn.is-reading {
  opacity: 1;
}
.para-read-btn:hover {
  color: #8c4a3f;
  transform: scale(1.15);
}
/* 单段循环播放按钮：位于段首顶端（与正文首行对齐），默认隐藏、悬停该段或循环中常驻 */
.para-loop-btn {
  position: absolute;
  left: -22px;
  top: 2px;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: #8aa0b0;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s, color 0.15s, transform 0.15s;
  line-height: 1;
}
.para-block:hover .para-loop-btn,
.para-loop-btn.is-looping {
  opacity: 1;
}
.para-loop-btn.is-looping {
  color: #409eff;
}
.para-loop-btn:hover {
  color: #3C78AA;
  transform: scale(1.15);
}
/* 逐句朗读按钮：位于段循环按钮下方，默认隐藏、悬停该段或逐句朗读该段时常驻 */
.para-sentence-btn {
  position: absolute;
  left: -22px;
  top: 22px;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: #b08a5e;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s, color 0.15s, transform 0.15s;
  line-height: 1;
}
.para-block:hover .para-sentence-btn,
.para-sentence-btn.is-looping {
  opacity: 1;
}
.para-sentence-btn.is-looping {
  color: #409eff;
}
.para-sentence-btn:hover {
  color: #8c6a3f;
  transform: scale(1.15);
}
/* 标题左侧朗读全文按钮：复用 .para-read-btn 图标样式，覆盖为常驻显示。
   绝对定位到标题左侧空白区（不占布局空间，避免把标题挤右）；垂直居中于标题行。
   必须定义在 .para-read-btn 之后，否则 opacity:0 / left / top 会被后者覆盖。 */
.title-read-btn {
  /* 与 .para-read-btn 用相同的 left 和尺寸，使全文/单段朗读按钮水平对齐
     （两者定位基准 .reader-title-row 与 .para-block 左边界一致，都是 720px 正文区）。 */
  left: -22px;
  top: 50%;
  transform: translateY(-50%);
  opacity: 1;
  width: 18px;
  height: 18px;
}
.title-read-btn:hover {
  transform: translateY(-50%) scale(1.15);
}
.reader-left-tools {
  position: fixed;
  /* 贴中间正文区左缘（= 左侧笔记面板右边界）；原来贴视口左缘会被左侧笔记面板挡住。
     --side-panel-w 由 App.vue 的 .article-layout 定义，无该变量时回退 0。 */
  left: var(--side-panel-w, 0px);
  top: 50%;
  transform: translateY(-50%);
  /* 必须高于画布 canvas 的 900：橡皮激活时 canvas 变为 pointer-events:auto，
     层级低会被它盖住，导致按钮点不到（尤其开启橡皮后无法再点按钮关闭） */
  z-index: 1000;
  display: flex;
  flex-direction: row;
  align-items: center;
}
/* 悬停展开：鼠标进入 .reader-left-tools 即显示，点击工具条以外区域收起 */
.reader-left-tools.open .lt-buttons {
  visibility: visible;
  opacity: 1;
}
/* 自动添加线开关：开=绿、关=红，清晰显示右键状态 */
.lt-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid #d4c5b0;
  border-radius: 8px;
  background: #fff;
  cursor: pointer;
  font-size: 11px;
  line-height: 1.1;
  flex-direction: column;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
  transition: all 0.15s;
}
.lt-status b {
  font-size: 13px;
}
/* 开关图标：开启时旋转 180°，拨钮从左侧移到右侧，直观表示开/关 */
.lt-switch {
  transition: transform 0.15s;
}
.lt-status.on .lt-switch {
  transform: rotate(180deg);
}
.lt-status.on {
  background: #e6f7e6;
  border-color: #52c41a;
  color: #389e0d;
}
.lt-status.off {
  background: #fff1f0;
  border-color: #ffa39e;
  color: #cf1322;
}
/* 小半圆钮：贴左缘，悬停即展开按钮组（箭头与 title 同步状态） */
.lt-handle {
  position: relative;
  flex: 0 0 auto;
  width: 14px;
  height: 64px;
  background: #fff;
  border: 1px solid #ebeef5;
  border-left: none;
  border-radius: 0 10px 10px 0;
  box-shadow: 2px 0 8px rgba(0, 0, 0, 0.06);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 9px;
  color: #909399;
  cursor: pointer;
  user-select: none;
}
/* 纵向悬停判定范围扩大两倍（64px → 128px）：视觉高度不变，命中区上下各外扩 32px */
.lt-handle::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: -32px;
  bottom: -32px;
}
/* 按钮组：绝对定位脱离流，不占宽；默认隐藏，半圆钮点击后展开 */
.lt-buttons {
  position: absolute;
  left: 100%;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px 8px 8px;
  background: #fff;
  border: 1px solid #ebeef5;
  border-left: none;
  border-radius: 0 10px 10px 0;
  box-shadow: 2px 0 8px rgba(0, 0, 0, 0.06);
  margin-left: -1px;
  visibility: hidden;
  opacity: 0;
  transition: opacity 0.3s ease;
}
.lt-btn {
  width: 36px;
  height: 36px;
  border: 1px solid #d4c5b0;
  border-radius: 8px;
  background: #fff;
  cursor: pointer;
  font-size: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  align-self: center;
  transition: all 0.15s;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
}
.lt-btn:hover {
  background: #f0e8d8;
  border-color: #8b3a2a;
  transform: scale(1.08);
}
.lt-btn.active {
  background: #e6f0ff;
  color: #409eff;
  border-color: #409eff;
}
/* 无选区右键的独立复制工具条（与批注栏互斥） */
.copy-original-toolbar {
  position: fixed;
  z-index: 9997;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15);
  transform: translate(-50%, -100%);
  user-select: none;
}
.copy-tb-btn {
  border: none;
  background: none;
  cursor: pointer;
  padding: 6px 10px;
  border-radius: 6px;
  font-size: 13px;
  color: #334155;
  white-space: nowrap;
  transition: background 0.15s, color 0.15s;
}
.copy-tb-btn:hover {
  background: #f1f5f9;
  color: #2563eb;
}
/* AI 总结按钮：淡紫蓝底色 + 强调色文字，与普通操作区分 */
.copy-tb-ai {
  background: #eef3ff;
  color: #3f5ca0;
  font-weight: 600;
}
.copy-tb-ai:hover {
  background: #dfe8ff;
  color: #2f4b93;
}
.copy-tb-divider {
  width: 1px;
  height: 18px;
  background: #e2e8f0;
  margin: 0 2px;
}
</style>

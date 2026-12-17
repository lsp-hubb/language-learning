import {
  Output,
  Mp4OutputFormat,
  BufferTarget,
  CanvasSource,
  AudioBufferSource,
  Quality,
  TextSubtitleSource,
} from 'mediabunny'
import { useReadAloud } from '@/composables/useReadAloud'
import { normalizeQuotes } from '@/utils/normalizeQuotes'
import { parseNoteCards, findTextInParagraphs } from '@/utils/noteParse'
import { buildSubtitleFile } from '@/utils/subtitleFormats'

// 全文朗读视频样片原型：纯前端生成 MP4。
// 链路：useReadAloud.prepare 拿每段 mp3 blob + 词时间戳 → AudioContext 解码并按采样拼接音轨
// → 由词边界推算全文句/词时间轴 → Canvas 逐帧绘制（正文样式：白底深字、两端对齐、当前词黄底）
// → Mediabunny（WebCodecs）编码 H.264 + AAC → MP4 Blob。
// 不依赖 DOM 高亮 / 滚动位置，也不依赖后端 FFmpeg。
// 视觉样式对齐 ArticleReader.vue：.reader-body（字体/行高1.8/两端对齐/段间距）与
// .reading-current（#fde047 黄底 + #111 深字，3px 圆角）；Canvas 用像素绘制模拟，无法直接挂 CSS 类。

export const DEMO_WIDTH = 1920
export const DEMO_HEIGHT = 1080
export const DEMO_FPS = 30
export const DEMO_GAP_SEC = 0.3 // 段间静音
const GAP_SCROLL_UNITS = 0.6 // 段间空行占 0.6 行高，模拟 .article-para 的 margin-bottom:16px
const BODY_COLOR = '#333333'
const CURRENT_BG = '#fde047'
const CURRENT_COLOR = '#111111'
const TITLE_COLOR = '#1a1a2e'
const FONT_FAMILY = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
// 标注样式：黄色高亮批注 → 红色粗体；下划线批注 → 下划线；
// 红线：单单词 → 红色粗体；多词 → 下划线。红色用 #dc2626（正文红线同色系）。
// 收藏句 → 粗体 + 浅蓝底 #dbeafe / 深蓝字 #1e3a5f，可与其他标注叠加。
const MARK_COLOR = '#dc2626'
const FAVORITE_BG = '#dbeafe' // 收藏句：浅蓝底
const FAVORITE_COLOR = '#1e3a5f' // 收藏句：深蓝字
// 正文右侧烧录词汇栏：右 / 上 / 下贴满视频边缘，正文压缩宽度互不遮挡。
const BODY_LEFT = 96
const VOCAB_PANEL_W = 420
const VOCAB_PANEL_GAP = 48
const VOCAB_PANEL_X = DEMO_WIDTH - VOCAB_PANEL_W
const BODY_MAX_WIDTH = VOCAB_PANEL_X - VOCAB_PANEL_GAP - BODY_LEFT
const VOCAB_FONT_SIZE = 30
// 右栏词汇：只有英文字母用粗体，中文等非英文字符用常规字重
const VOCAB_FONT_BOLD = `700 ${VOCAB_FONT_SIZE}px ${FONT_FAMILY}`
const VOCAB_FONT_REGULAR = `400 ${VOCAB_FONT_SIZE}px ${FONT_FAMILY}`
const VOCAB_MARK_COLOR = '#ff1f1f'
// 右侧词汇栏与左侧正文同为白底，仅用浅灰分隔线与卡片边框区分层级
const VOCAB_PANEL_BG = '#ffffff'
const VOCAB_BORDER = '#e5e7eb'
const VOCAB_CARD_BG = '#ffffff'
// 标注卡片：高亮用黄色系、下划线用红色系，和正文批注色一致
// 被标注原文用更大字号 + 800 加粗，批注用略小字号 + 400 常规，二者拉开粗细层级
const ANNOT_TEXT_FONT = 32
const ANNOT_NOTE_FONT = 28
const ANNOT_HIGHLIGHT_BORDER = '#e6b800'
const ANNOT_HIGHLIGHT_BG = 'rgba(255, 245, 147, 0.10)'
const ANNOT_UNDERLINE_BORDER = '#e74c3c'
const ANNOT_UNDERLINE_BG = 'rgba(231, 76, 60, 0.05)'
const STYLE_BOLD_RED = 'boldRed'
const STYLE_UNDERLINE = 'underline'
const STYLE_FAVORITE = 'favorite' // 收藏句：粗体 + 蓝底深蓝字

// 句末标点：优先看词文本（若 TTS 把标点带在词里），否则看正文里该词结束后的字符。
// Edge TTS 的 WordBoundary.text 通常只有词、不含标点，单看词文本会导致整段被当成一句。
function isSentenceEnd(word, paraText) {
  const t = String(word.text || '').trim()
  if (/[.!?]["')\]]?$/.test(t) && !/\d\.\d*$/.test(t)) return true
  // 词不在正文里（text 被过滤）时无法判断，交给段末兜底切句
  if (!paraText || word.end == null) return false
  const after = String(paraText).slice(word.end, word.end + 4)
  // 词后常先有右括号 / 引号再有句末标点，如 "(the world's biggest collection)."；
  // 只认「词后直接是 .!?」会把这种句子和下一句并成一句，导致后句字幕被前句顶掉。
  // 句点后紧跟数字则视为小数，不切。
  return /^["')\]]*[.!?](?!\d)/.test(after)
}

// 段尾标点（下划线不覆盖）：英文 , . ! ? ; : 及引号 / 括号收尾
function trimTrailingPunct(text, start, end) {
  let e = Math.min(end, text.length)
  while (e > start && /[\s,.;:!?"')\]]$/.test(text[e - 1] || '')) e--
  return e > start ? e : end
}

// 把批注 / 红线转成按段的样式区间 [{start, end, boldRed, underline}]。
// - 批注：highlight → 红色粗体，underline → 下划线。
// - 红线：按 groupId 聚合成一个区间（同组多条 stroke 取 min/max 覆盖），
//   区间内词数 =1 → 红色粗体，>1 → 下划线。
// - 末尾标点从区间 end 收缩掉，避免下划线画到逗号 / 句号。
// - 同段区间按「样式维度」合并：重叠 / 相邻区间合成一条，保证同组下划线连续。
// 坐标系：批注 paragraphIndex + start/end、红线 t.{pIdx,start,end}（pIdx 含标题需 -1）、
// timedWords 的 start/end，都是段内字符偏移。
function buildMarkRanges(annotations, redLines, words, paragraphs, favoriteRanges = []) {
  // 先收集原始区间，带 style 维度（bold 含红粗与收藏粗体）
  const raw = new Map() // paraIndex -> [{start, end, boldRed, underline, bold}]
  const add = (para, start, end, style) => {
    if (para < 0 || end <= start) return
    if (!raw.has(para)) raw.set(para, [])
    const text = paragraphs[para] || ''
    const rawEnd = Math.min(end, text.length)
    const isBoldRed = style === STYLE_BOLD_RED
    const isFavorite = style === STYLE_FAVORITE
    raw.get(para).push({
      start,
      end: rawEnd, // 收藏蓝底含句末标点
      underlineEnd: trimTrailingPunct(text, start, rawEnd), // 下划线仍不画到标点
      boldRed: isBoldRed,
      underline: style === STYLE_UNDERLINE,
      favorite: isFavorite,
      bold: isBoldRed || isFavorite,
    })
  }
  ;(annotations || []).forEach((a) => {
    add(
      Number(a.paragraphIndex),
      Number(a.startOffset),
      Number(a.endOffset),
      a.type === 'underline' ? STYLE_UNDERLINE : STYLE_BOLD_RED,
    )
  })
  // 红线按 groupId 聚合：同组取 min(start)/max(end)，形成一个连续区间
  const groups = new Map()
  ;(redLines || []).forEach((s) => {
    const t = s.t || s.textRange
    if (!t || t.start == null || t.end == null) return
    const gid = s.groupId || `g_${t.pIdx}_${t.start}_${t.end}`
    const para = Number(t.pIdx) - 1 // 红线 pIdx 含标题（正文第 0 段 = pIdx 1）
    const g = groups.get(gid) || { para, start: t.start, end: t.end }
    g.start = Math.min(g.start, t.start)
    g.end = Math.max(g.end, t.end)
    groups.set(gid, g)
  })
  groups.forEach((g) => {
    const wordCount = words.filter(
      (w) => w.paraIndex === g.para && w.start < g.end && w.end > g.start,
    ).length
    add(g.para, g.start, g.end, wordCount <= 1 ? STYLE_BOLD_RED : STYLE_UNDERLINE)
  })
  // 收藏句：加粗 + 浅蓝底深蓝字（与红粗 / 下划线可叠加）
  favoriteRanges.forEach((r) => {
    add(r.paragraphIndex, r.startOffset, r.endOffset, STYLE_FAVORITE)
  })

  // 合并：同段内所有区间，按三个样式维度各自取并集，最终得到连续区间。
  // 用一个「扫描线」按字符位置切点，在每个原子段内聚合覆盖它的所有区间样式。
  const result = new Map()
  raw.forEach((list, para) => {
    const points = new Set()
    list.forEach((r) => {
      points.add(r.start)
      points.add(r.end)
    })
    const sorted = [...points].sort((a, b) => a - b)
    const merged = []
    for (let i = 0; i < sorted.length - 1; i++) {
      const s = sorted[i]
      const e = sorted[i + 1]
      if (e <= s) continue
      const covering = list.filter((r) => r.start <= s && r.end >= e)
      if (!covering.length) continue
      const boldRed = covering.some((r) => r.boldRed)
      const underline = covering.some((r) => r.underline)
      const favorite = covering.some((r) => r.favorite)
      const bold = covering.some((r) => r.bold)
      // 只取真正画下划线的区间的终点：add() 给所有样式都算了 underlineEnd，
      // 收藏句覆盖整句（终点在末尾标点前），若一并 Math.max 会把本段短下划线的
      // 终点拉到收藏句末尾，表现为红线画过头（超出原批注 / 红线覆盖范围）。
      const underlineEnd = Math.max(
        s,
        ...covering.filter((r) => r.underline).map((r) => r.underlineEnd),
      )
      const last = merged[merged.length - 1]
      if (
        last &&
        last.end === s &&
        last.boldRed === boldRed &&
        last.underline === underline &&
        last.favorite === favorite &&
        last.bold === bold
      ) {
        last.end = e // 同样式相邻 → 合并，保证下划线 / 蓝底连续
        last.underlineEnd = Math.max(last.underlineEnd, underlineEnd)
      } else {
        merged.push({ start: s, end: e, underlineEnd, boldRed, underline, favorite, bold })
      }
    }
    result.set(para, merged)
  })
  return result
}

// 把每段的 payload（已定位的 timedWords）按段全局偏移拼成全文词轴：
// 全局 ms = 段起点(ms) + 段内 timeMs。段起点要累计「前几段音频真实时长 + 段间静音」，
// 与 AudioBuffer 拼接的采样偏移完全一致，否则段间静音会让后面的词整体提前。
function buildTimeline(segments, gapMs) {
  const words = []
  let cursorMs = 0
  segments.forEach((seg, paraIndex) => {
    const startMs = cursorMs
    seg.timedWords.forEach((w) => {
      words.push({
        paraIndex,
        start: w.start,
        end: w.end,
        text: w.text,
        startMs: startMs + w.timeMs,
        endMs: startMs + w.timeMs + (w.durMs || 0),
      })
    })
    cursorMs = startMs + seg.durationMs + (paraIndex < segments.length - 1 ? gapMs : 0)
  })
  // 句子：连续词累积到句末标点（或段末 / 词轴末尾），句子区间取首词起、末词止。
  const sentences = []
  let cur = null
  words.forEach((w, i) => {
    if (!cur) cur = { startMs: w.startMs, endMs: w.endMs, wordStart: i, wordEnd: i, paraIndex: w.paraIndex }
    else {
      cur.endMs = w.endMs
      cur.wordEnd = i
    }
    const last = i === words.length - 1
    const paraText = segments[w.paraIndex]?.text || ''
    if (isSentenceEnd(w, paraText) || last || (words[i + 1] && words[i + 1].paraIndex !== w.paraIndex)) {
      if (cur.endMs > cur.startMs) sentences.push(cur)
      cur = null
    }
  })
  return { words, sentences, totalMs: cursorMs }
}

// 字幕的句子边界以笔记卡片为准：笔记导入时已校验每张卡片的英文行能在正文定位，
// 所以直接用卡片区间映射到词时间轴，不再依赖 TTS 标点切句（括号 / 缩写容易误切或合并）。
function buildSubtitleCues(notes, timeline, paragraphs) {
  const cues = []
  const cards = parseNoteCards(notes)
  cards.forEach((card, noteIndex) => {
    const english = String(card.english == null ? '' : card.english).trim()
    const chinese = String(card.chinese == null ? '' : card.chinese).trim()
    if (!english || !chinese) return
    const text = `${english}\n${chinese}`
    const pos = findTextInParagraphs(english, paragraphs)
    if (!pos || pos.paragraphIndex >= paragraphs.length) return
    // 覆盖卡片区间的词：首词起点 → 末词终点，即这句朗读的起止时间
    const covered = timeline.words.filter(
      (w) =>
        w.paraIndex === pos.paragraphIndex &&
        w.start < pos.endOffset &&
        w.end > pos.startOffset,
    )
    if (!covered.length) return
    const startMs = Math.max(0, covered[0].startMs)
    const endMs = Math.min(timeline.totalMs, covered[covered.length - 1].endMs)
    if (endMs - startMs < 40) return
    // noteIndex 用于词汇栏；段内区间用于在右栏提前投影当前句的高亮 / 下划线标注。
    // text 供外挂字幕文件（两行）；english / chinese 供烧录时分别上色绘制。
    cues.push({
      startMs,
      endMs,
      text,
      english,
      chinese,
      noteIndex,
      paragraphIndex: pos.paragraphIndex,
      startOffset: pos.startOffset,
      endOffset: pos.endOffset,
    })
  })
  return cues
}

// 右栏展示用格式化：只处理 `"英文"意为"中文"` 这一种形式 → `英文：中文`。
// 其它说明句（「是固定表达」「是让步倒装结构」「did not 省略了…」等）保持原样。
function formatVocabText(text) {
  const s = String(text == null ? '' : text).trim()
  const m = s.match(/^"([^"]+)"意为"([^"]+)"$/)
  return m ? m[1] + '：' + m[2] : s
}

// 烧录词汇栏：沿用字幕 cue 的 noteIndex 找同一张笔记卡片的 vocabItems，
// 并直接用 articles.marks 的 `noteIndex__词汇` 键恢复重点态（只读，不改库、不改原文）。
function buildVocabCues(notes, subtitleCues, marks = {}) {
  const cards = parseNoteCards(notes)
  return subtitleCues
    .map((cue) => {
      const card = cards[cue.noteIndex]
      const items = card?.vocabRaw
        ? card.vocabRaw
            .split('\\')
            .map((s) => normalizeQuotes(s.trim()))
            .filter(Boolean)
        : []
      if (!items.length) return null
      return {
        startMs: cue.startMs,
        endMs: cue.endMs,
        items: items.map((text) => ({
          // marks 键按笔记原文匹配；格式化只影响画面文字，不回写 notes/marks
          text: formatVocabText(text),
          marked: !!marks[`${cue.noteIndex}__${text}`],
        })),
      }
    })
    .filter(Boolean)
}

// 当前句标注投影：只取高亮 / 下划线，按句内字符区间重叠匹配；
// 同一区间的两种类型合并成一张卡片，避免重复展示同一段原文。
function buildAnnotationCues(annotations, subtitleCues) {
  const list = Array.isArray(annotations) ? annotations : []
  return subtitleCues
    .map((cue) => {
      const map = new Map()
      list.forEach((a) => {
        if (a?.type !== 'highlight' && a?.type !== 'underline') return
        if (Number(a.paragraphIndex) !== cue.paragraphIndex) return
        const start = Number(a.startOffset)
        const end = Number(a.endOffset)
        if (!(start < cue.endOffset && end > cue.startOffset)) return
        const text = String(a.text == null ? '' : a.text).trim()
        const note = String(a.note == null ? '' : a.note).trim()
        if (!text && !note) return
        const key = `${cue.paragraphIndex}|${start}|${end}|${text}`
        if (!map.has(key)) {
          map.set(key, { text, note, types: [], startOffset: start })
        }
        const item = map.get(key)
        if (!item.types.includes(a.type)) item.types.push(a.type)
        if (!item.note && note) item.note = note
      })
      const items = Array.from(map.values()).sort((a, b) => a.startOffset - b.startOffset)
      if (!items.length) return null
      return { startMs: cue.startMs, endMs: cue.endMs, items }
    })
    .filter(Boolean)
}

// Canvas 排版：把一段文字按词切成「词片段 + 原文间隙片段」，两种片段都保留原文，
// 标点与空格不会丢失。返回的行不绑定绝对 y —— 绘制时按「当前行」动态计算 y，形成滚动。
function layoutParagraph(ctx, text, words, maxWidth, fontSize, ranges = []) {
  // 测量必须按实际绘制字重：红粗标注用 700，其余 600。
  // 统一按 600 测量会让粗体实际宽度吃掉后面的空格，看起来两个词粘在一起。
  const measure = (s, bold) => {
    ctx.font = `${bold ? '700' : '600'} ${fontSize}px ${FONT_FAMILY}`
    return ctx.measureText(s).width
  }
  const lines = []
  let items = []
  let pos = 0
  const curWidth = () => items.reduce((s, it) => s + it.w, 0)
  const flush = (isLast) => {
    if (items.length) lines.push(normalizeLine(items, isLast ? 0 : maxWidth))
    items = []
  }
  // 开括号不能留在行末：推迟到换行判断后与后面的词一起落到下一行；
  // 闭括号 / 逗号 / 句号等仍悬挂在前词行末。
  const isOpening = (s) => /^[([{（【「『《‘“]+$/.test(s)
  let pendingOpens = []
  const pushPlain = (s, start, end) => {
    if (!s) return
    items.push({
      kind: 'plain',
      text: s,
      w: measure(s, false),
      charStart: start,
      charEnd: end,
    })
  }
  const addSpaces = (s, start) => {
    if (!s) return
    const sw = measure(s, false)
    if (curWidth() + sw > maxWidth && items.length) flush(false)
    pushPlain(s, start, start + s.length)
  }
  words.forEach((w) => {
    // 词前原文间隙拆成「前空白 + 标点 + 后空白」：英文 " (" 里的开括号
    // 之前会被当成 spaces 留在上一行，这里改为与后面的词绑定。
    const gap = text.slice(pos, w.start)
    if (gap) {
      const m = gap.match(/^(\s*)(\S*)(\s*)$/)
      const lead = m?.[1] || ''
      const punct = m?.[2] || ''
      const trail = m?.[3] || ''
      const pStart = pos + lead.length
      addSpaces(lead, pos)
      if (punct) {
        if (isOpening(punct)) {
          pendingOpens.push({
            text: punct,
            w: measure(punct, false),
            charStart: pStart,
            charEnd: pStart + punct.length,
          })
        } else {
          pushPlain(punct, pStart, pStart + punct.length)
        }
      }
      addSpaces(trail, pStart + punct.length)
    }
    const wordText = text.slice(w.start, w.end) || w.text
    const bold = ranges.some((r) => r.bold && w.start < r.end && w.end > r.start)
    const wW = measure(wordText, bold)
    // TTS 有时把 "(" 单独切成词，同样按开括号处理
    if (isOpening(wordText)) {
      pendingOpens.push({ text: wordText, w: wW, charStart: w.start, charEnd: w.end })
      pos = w.end
      return
    }
    const openW = pendingOpens.reduce((s, it) => s + it.w, 0)
    if (curWidth() + openW + wW > maxWidth && items.length) flush(false)
    pendingOpens.forEach((it) => items.push({ kind: 'plain', ...it }))
    pendingOpens = []
    items.push({ kind: 'word', text: wordText, w: wW, ref: w, charStart: w.start, charEnd: w.end })
    pos = w.end
  })
  pendingOpens.forEach((it) => items.push({ kind: 'plain', ...it }))
  const tail = text.slice(pos)
  if (tail) {
    items.push({
      kind: 'plain',
      text: tail,
      w: measure(tail, false),
      charStart: pos,
      charEnd: text.length,
    })
  }
  flush(true) // 末行自然左对齐，不强行拉满
  return lines
}

// 两端对齐：只把多余宽度加到视觉词间距，不改任何原文片段。
// 每个词片段后面追加一份 extra（plain 片段照常绘制其空格 / 标点）。
function normalizeLine(items, maxWidth) {
  const natural = items.reduce((s, it) => s + it.w, 0)
  const wordCount = items.filter((it) => it.kind === 'word').length
  const gaps = Math.max(0, wordCount - 1)
  const extra = maxWidth > 0 && gaps > 0 ? Math.max(0, maxWidth - natural) / gaps : 0
  let x = 0
  items.forEach((it, i) => {
    it.x = x
    x += it.w
    // 词后面补两端对齐的额外间距；行末不加（包括 plain 收尾的情况）
    if (it.kind === 'word' && gaps > 0 && i < items.length - 1) x += extra
  })
  return { items, width: Math.min(maxWidth, natural + extra * gaps) }
}

// 把每段的行拼成全文连续行序列，段与段之间插一个空行（占 0.6 行高，对应正文 .article-para 的段间距）。
// 每行带 scrollPos（累计滚动单位），绘制时按 (line.scrollPos - 当前行.scrollPos) 算 y，空行自然形成间隔。
function flattenLines(layouts) {
  const all = []
  let scrollPos = 0
  layouts.forEach((lines, pi) => {
    if (pi > 0) {
      const prev = all[all.length - 1]
      all.push({
        gap: true,
        items: [],
        paraIndex: pi - 1,
        startMs: prev ? prev.endMs : 0,
        endMs: prev ? prev.endMs : 0,
        scrollPos,
      })
      scrollPos += GAP_SCROLL_UNITS
    }
    lines.forEach((line, li) => {
      const wordRefs = line.items.filter((it) => it.ref).map((it) => it.ref)
      all.push({
        items: line.items,
        width: line.width,
        paraIndex: pi,
        startMs: wordRefs.length ? wordRefs[0].startMs : Infinity,
        endMs: wordRefs.length ? wordRefs[wordRefs.length - 1].endMs : -Infinity,
        lastInPara: li === lines.length - 1,
        scrollPos,
      })
      scrollPos += 1
    })
  })
  return all
}

// 把行内字符偏移映射到像素 x（用于按标注区间画连续下划线）。
// 命中词片段用线性插值，落在词间隙则用间隙片段的起点。
function charToX(items, charPos) {
  for (const it of items) {
    if (charPos >= it.charStart && charPos < it.charEnd) {
      const ratio = it.charEnd > it.charStart ? (charPos - it.charStart) / (it.charEnd - it.charStart) : 0
      return it.x + ratio * it.w
    }
  }
  const last = items[items.length - 1]
  return last ? last.x + last.w : 0
}

// 字幕换行：中文按单字、英文按整词切分，避免长句被 Canvas 的 maxWidth 压扁。
function wrapSubtitle(ctx, text, maxWidth) {
  const tokens = String(text || '').match(/[\u4e00-\u9fff]|[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|\s+|[^\s]/g) || []
  const lines = []
  let line = ''
  tokens.forEach((tk) => {
    const test = line + tk
    if (ctx.measureText(test).width > maxWidth && line.trim()) {
      lines.push(line.trimEnd())
      line = /^\s+$/.test(tk) ? '' : tk
    } else {
      line = test
    }
  })
  if (line.trim()) lines.push(line.trimEnd())
  return lines.length ? lines : ['']
}

// 字幕两端对齐：非末行按可用宽度拉开词距 / 字距，末行自然左对齐（对齐 CSS text-align: justify）。
function drawJustifiedLine(ctx, line, left, maxW, y, justify) {
  const text = String(line || '')
  if (!justify || ctx.measureText(text).width >= maxW - 1) {
    ctx.fillText(text, left, y)
    return
  }
  const tokens = text.match(/[\u4e00-\u9fff]|[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|\s+|[^\s]/g) || []
  if (tokens.length < 2) {
    ctx.fillText(text, left, y)
    return
  }
  const naturalW = tokens.reduce((sum, tk) => sum + ctx.measureText(tk).width, 0)
  const gapW = Math.max(0, maxW - naturalW) / (tokens.some((tk) => /^\s+$/.test(tk)) ? tokens.filter((tk) => /^\s+$/.test(tk)).length : tokens.length - 1)
  const hasSpace = tokens.some((tk) => /^\s+$/.test(tk))
  let x = left
  tokens.forEach((tk, i) => {
    if (!/^\s+$/.test(tk)) ctx.fillText(tk, x, y)
    x += ctx.measureText(tk).width
    if (hasSpace ? /^\s+$/.test(tk) : i < tokens.length - 1) x += gapW
  })
}

function drawJustifiedLines(ctx, lines, left, maxW, topY, lineH) {
  lines.forEach((ln, i) => {
    drawJustifiedLine(ctx, ln, left, maxW, topY + i * lineH + lineH / 2, i < lines.length - 1)
  })
}

// 批注内容里的 \n 要保留为独立行；每段内部再按宽度自动换行。
function wrapTextPreserveBreaks(ctx, text, maxWidth) {
  return String(text == null ? '' : text)
    .split(/\r?\n/)
    .flatMap((part) => wrapSubtitle(ctx, part, maxWidth))
}

function cueAtTime(cues, tMs) {
  let lo = 0
  let hi = cues.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].endMs <= tMs) lo = mid + 1
    else if (cues[mid].startMs > tMs) hi = mid - 1
    else return cues[mid]
  }
  return null
}

function annotationColors(types) {
  return types.includes('highlight')
    ? { border: ANNOT_HIGHLIGHT_BORDER, bg: ANNOT_HIGHLIGHT_BG }
    : { border: ANNOT_UNDERLINE_BORDER, bg: ANNOT_UNDERLINE_BG }
}

function layoutAnnotationItem(ctx, item, maxW) {
  ctx.font = `800 ${ANNOT_TEXT_FONT}px ${FONT_FAMILY}`
  const textLines = wrapTextPreserveBreaks(ctx, item.text, maxW)
  ctx.font = `400 ${ANNOT_NOTE_FONT}px ${FONT_FAMILY}`
  const noteLines = item.note ? wrapTextPreserveBreaks(ctx, item.note, maxW) : []
  const textLineH = Math.round(ANNOT_TEXT_FONT * 1.35)
  const noteLineH = Math.round(ANNOT_NOTE_FONT * 1.35)
  const cardH =
    12 +
    textLines.length * textLineH +
    (noteLines.length ? 8 + noteLines.length * noteLineH : 0) +
    12
  return { item, textLines, noteLines, textLineH, noteLineH, cardH }
}

// 右侧烧录词汇栏：不用滚动，按内容高度分页；每页显示时间 = 当前句时长 / 页数。
function drawVocabPanel(ctx, vocabCues, annotationCues, tMs) {
  const vocabCue = cueAtTime(vocabCues, tMs)
  const annotCue = cueAtTime(annotationCues, tMs)
  if (!vocabCue && !annotCue) return
  ctx.save()
  ctx.fillStyle = VOCAB_PANEL_BG
  ctx.fillRect(VOCAB_PANEL_X, 0, VOCAB_PANEL_W, DEMO_HEIGHT)
  ctx.fillStyle = VOCAB_BORDER
  ctx.fillRect(VOCAB_PANEL_X, 0, 2, DEMO_HEIGHT)
  ctx.beginPath()
  ctx.rect(VOCAB_PANEL_X, 0, VOCAB_PANEL_W, DEMO_HEIGHT)
  ctx.clip()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'

  const cardX = VOCAB_PANEL_X
  const cardW = VOCAB_PANEL_W
  const innerW = cardW - 32
  const topPad = 32
  const bottomPad = 32
  const gap = 16
  const activeCue = vocabCue || annotCue
  const cueDuration = Math.max(1, activeCue.endMs - activeCue.startMs)
  const elapsed = Math.max(0, Math.min(cueDuration, tMs - activeCue.startMs))

  const annLayouts = (annotCue ? annotCue.items : []).map((item) =>
    layoutAnnotationItem(ctx, item, innerW),
  )
  // 换行仍按粗体测量：英文字母以最宽状态排布，绘制时非英文改用常规字重不会溢出
  const vocabLineH = Math.round(VOCAB_FONT_SIZE * 1.55)
  const vocabLayouts = (vocabCue ? vocabCue.items : []).map((item) => {
    ctx.font = VOCAB_FONT_BOLD
    const lines = wrapSubtitle(ctx, item.text, innerW)
    return { item, lines, cardH: lines.length * vocabLineH + 24 }
  })

  // 按卡片边界分页，单张卡片不跨页；标注区标题与留白也作为块参与分页。
  const blocks = []
  if (annLayouts.length) {
    blocks.push({ kind: 'annotHeader', h: 34 })
    annLayouts.forEach((l) => blocks.push({ kind: 'annot', layout: l, h: l.cardH + gap }))
    blocks.push({ kind: 'spacer', h: 20 + gap })
  }
  vocabLayouts.forEach((l) => blocks.push({ kind: 'vocab', layout: l, h: l.cardH + gap }))
  if (!blocks.length) {
    ctx.restore()
    return
  }

  const usableH = DEMO_HEIGHT - topPad - bottomPad
  const pages = [[]]
  let pageH = 0
  blocks.forEach((block) => {
    const current = pages[pages.length - 1]
    if (pageH + block.h > usableH && current.length) {
      pages.push([])
      pageH = 0
    }
    pages[pages.length - 1].push(block)
    pageH += block.h
  })
  const pageCount = pages.length
  const pageMs = cueDuration / pageCount
  const pageIndex = Math.min(pageCount - 1, Math.floor(elapsed / pageMs))
  const page = pages[pageIndex] || []

  const drawAnnotation = (l, top) => {
    const colors = annotationColors(l.item.types)
    ctx.fillStyle = colors.bg
    ctx.strokeStyle = colors.border
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(cardX, top, cardW, l.cardH, 8)
    ctx.fill()
    ctx.stroke()
    ctx.font = `800 ${ANNOT_TEXT_FONT}px ${FONT_FAMILY}`
    ctx.fillStyle = BODY_COLOR
    l.textLines.forEach((line, i) => {
      ctx.fillText(line, cardX + 16, top + 12 + i * l.textLineH)
    })
    if (l.noteLines.length) {
      ctx.font = `400 ${ANNOT_NOTE_FONT}px ${FONT_FAMILY}`
      ctx.fillStyle = '#4b5563'
      const noteY = top + 12 + l.textLines.length * l.textLineH + 8
      l.noteLines.forEach((line, i) => {
        ctx.fillText(line, cardX + 16, noteY + i * l.noteLineH)
      })
    }
  }
  const drawVocab = ({ item, lines, cardH }, top) => {
    ctx.fillStyle = VOCAB_CARD_BG
    ctx.strokeStyle = VOCAB_BORDER
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(cardX, top, cardW, cardH, 8)
    ctx.fill()
    ctx.stroke()
    lines.forEach((line, li) => {
      const y = top + 12 + li * vocabLineH
      let x = cardX + 16
      // 按「连续英文字母 / 非英文字母」分段切换字重；
      // 重点词只把英文字母画成红色加粗，中文、标点等非英文字符保持常规深灰。
      const segments = line.match(/[A-Za-z]+|[^A-Za-z]+/g) || []
      segments.forEach((seg) => {
        const isEnglish = /^[A-Za-z]/.test(seg)
        ctx.font = isEnglish ? VOCAB_FONT_BOLD : VOCAB_FONT_REGULAR
        ctx.fillStyle = item.marked && isEnglish ? VOCAB_MARK_COLOR : BODY_COLOR
        ctx.fillText(seg, x, y)
        x += ctx.measureText(seg).width
      })
    })
  }

  let y = topPad
  page.forEach((block) => {
    if (block.kind === 'annotHeader') {
      ctx.font = `600 22px ${FONT_FAMILY}`
      ctx.fillStyle = '#6b7280'
      ctx.fillText('标注', cardX + 16, y)
    } else if (block.kind === 'spacer') {
      // 标注与词汇之间只留空白，不画分割线
    } else if (block.kind === 'annot') {
      drawAnnotation(block.layout, y)
    } else if (block.kind === 'vocab') {
      drawVocab(block.layout, y)
    }
    y += block.h
  })
  ctx.restore()
}

function drawFrame(ctx, state, timeline, allLines, markRanges, tMs, fontSize, lineHeight, subtitleCues = [], vocabCues = [], annotationCues = [], bodyMaxWidth = BODY_MAX_WIDTH, burnVocabPanel = true) {
  // 对齐正文 .reader 的白底与 .reader-body 深字
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT)

  // 标题栏（对齐 .reader-title 色值）
  ctx.fillStyle = TITLE_COLOR
  ctx.font = `700 ${Math.round(fontSize * 0.6)}px ${FONT_FAMILY}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(state.title || '全文朗读样片', BODY_LEFT, 54)

  // 当前词
  const words = timeline.words
  let wi = -1
  for (let i = 0; i < words.length; i++) {
    if (words[i].startMs <= tMs + 40) wi = i
    else break
  }
  const curWord = wi >= 0 ? words[wi] : null

  // 当前行：最后一个 startMs <= t 的非空行；空行没有 startMs，会被跳过
  let curLine = 0
  for (let i = 0; i < allLines.length; i++) {
    if (allLines[i].gap) continue
    if (allLines[i].startMs <= tMs + 40) curLine = i
    else break
  }
  const curScrollPos = allLines[curLine].scrollPos

  // 当前行固定在画面约 42% 高度，其余行按累计滚动单位（含段间空行）上下排布
  const anchorY = Math.round(DEMO_HEIGHT * 0.42)
  ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`
  allLines.forEach((line) => {
    if (line.gap) return // 空行只占高度，不绘制文字
    const y = anchorY + (line.scrollPos - curScrollPos) * lineHeight
    if (y < 90 || y > DEMO_HEIGHT - 40) return // 视口裁剪
    const ranges = markRanges.get(line.paraIndex) || []
    // 收藏句蓝底：整行连续绘制（覆盖词间两端对齐间隙与句末标点），避免逐词底纹断裂。
    // 先画蓝底再画文字，当前词黄底随后逐词覆盖其上。
    ranges.forEach((r) => {
      if (!r.favorite) return
      const lineStart = line.items[0]?.charStart ?? 0
      const lineEnd = line.items[line.items.length - 1]?.charEnd ?? 0
      if (r.end <= lineStart || r.start >= lineEnd) return
      const from = Math.max(r.start, lineStart)
      const to = Math.min(r.end, lineEnd)
      if (to <= from) return
      const bx1 = BODY_LEFT + charToX(line.items, from)
      const bx2 = BODY_LEFT + charToX(line.items, to)
      if (bx2 <= bx1) return
      ctx.fillStyle = FAVORITE_BG
      ctx.beginPath()
      ctx.roundRect(bx1 - 4, y - 3, bx2 - bx1 + 8, fontSize + 10, 3)
      ctx.fill()
    })
    // 文字：聚合所有覆盖该片段的区间样式（红粗 + 下划线可叠加）
    line.items.forEach((item) => {
      const x = BODY_LEFT + item.x
      const isCurrent = item.ref && curWord && item.ref.startMs === curWord.startMs
      const covering = ranges.filter((r) => item.charStart < r.end && item.charEnd > r.start)
      const boldRed = covering.some((r) => r.boldRed)
      const underline = covering.some((r) => r.underline)
      const favorite = covering.some((r) => r.favorite)
      const bold = covering.some((r) => r.bold) // 红粗 + 收藏粗体

      // 底色优先级：当前词黄底 > 收藏句浅蓝底（都只作底色，不覆盖字色 / 下划线）
      // 当前词黄底单独画在整行蓝底之上；收藏蓝底已在行级连续绘制，不再逐词画
      if (isCurrent) {
        ctx.fillStyle = CURRENT_BG
        ctx.beginPath()
        ctx.roundRect(x - 4, y - 3, item.w + 8, fontSize + 10, 3)
        ctx.fill()
      }
      // 字色优先级：红粗 > 收藏深蓝 > 当前词深色 > 正文色
      ctx.font = `${bold ? '700' : '600'} ${fontSize}px ${FONT_FAMILY}`
      ctx.fillStyle = boldRed
        ? MARK_COLOR
        : favorite
          ? FAVORITE_COLOR
          : isCurrent
            ? CURRENT_COLOR
            : BODY_COLOR
      ctx.fillText(item.text, x, y)
    })
    // 下划线：按标注区间在该行画一条连续线（跨词、跨词间隙都连成一条），当前词也保留
    ranges.forEach((r) => {
      if (!r.underline) return
      const lineStart = line.items[0]?.charStart ?? 0
      const lineEnd = line.items[line.items.length - 1]?.charEnd ?? 0
      const to0 = Math.min(r.underlineEnd, lineEnd)
      if (to0 <= lineStart || r.start >= lineEnd) return
      const from = Math.max(r.start, lineStart)
      const to = to0
      if (to <= from) return
      const x1 = BODY_LEFT + charToX(line.items, from)
      const x2 = BODY_LEFT + charToX(line.items, to)
      if (x2 > x1) {
        ctx.fillStyle = MARK_COLOR
        // 红线画在收藏蓝底之外（蓝底底边 y-3+fontSize+10 = y+fontSize+7），
        // 与图片导出一致：蓝底整条不被红线横切打断；仍在行间空白内不碰下一行。
        // 距蓝底底边由 4px 减半到 2px，红线更贴近文字底部。
        ctx.fillRect(x1, y + fontSize + 9, x2 - x1, 3)
      }
    })
  })

  // 烧录字幕（可选）：画在画面底部，不占用正文区域；独立字幕轨仍照常写入
  if (subtitleCues.length) {
    let lo = 0
    let hi = subtitleCues.length - 1
    let cue = null
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (subtitleCues[mid].endMs <= tMs) lo = mid + 1
      else if (subtitleCues[mid].startMs > tMs) hi = mid - 1
      else {
        cue = subtitleCues[mid]
        break
      }
    }
    if (cue) {
      // 双语字幕：英文原句在上（白色，与正文字号一致），中文译文在下（浅黄，略小字号）
      const textParts = String(cue.text || '').split('\n')
      const enText = String(cue.english || '').trim() || textParts[0] || ''
      const zhText = String(cue.chinese || '').trim() || textParts.slice(1).join('\n')
      const enFont = fontSize
      const zhFont = Math.max(24, Math.round(fontSize * 0.86))
      const enLineH = Math.round(enFont * 1.35)
      const zhLineH = Math.round(zhFont * 1.35)
      const blockGap = enText && zhText ? Math.round(enFont * 0.12) : 0
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      // 字幕在正文区内居中；关闭右栏时正文区铺满全宽
      const bodyCenterX = BODY_LEFT + bodyMaxWidth / 2
      const maxTextW = bodyMaxWidth - 96
      ctx.font = `600 ${enFont}px ${FONT_FAMILY}`
      const enLines = enText ? wrapSubtitle(ctx, enText, maxTextW) : []
      ctx.font = `600 ${zhFont}px ${FONT_FAMILY}`
      const zhLines = zhText ? wrapSubtitle(ctx, zhText, maxTextW) : []
      const boxW = Math.min(bodyMaxWidth, maxTextW + 48)
      const boxH = enLines.length * enLineH + blockGap + zhLines.length * zhLineH + 24
      const boxTop = DEMO_HEIGHT - 60 - boxH
      const boxX = bodyCenterX - boxW / 2
      const drawLeft = boxX + 24
      const drawW = boxW - 48
      ctx.fillStyle = 'rgba(0,0,0,0.62)'
      ctx.beginPath()
      ctx.roundRect(boxX, boxTop, boxW, boxH, 8)
      ctx.fill()
      let y = boxTop + 12
      ctx.font = `600 ${enFont}px ${FONT_FAMILY}`
      ctx.fillStyle = '#ffffff'
      drawJustifiedLines(ctx, enLines, drawLeft, drawW, y, enLineH)
      y += enLines.length * enLineH + blockGap
      ctx.font = `600 ${zhFont}px ${FONT_FAMILY}`
      ctx.fillStyle = '#fde68a'
      drawJustifiedLines(ctx, zhLines, drawLeft, drawW, y, zhLineH)
      ctx.textBaseline = 'top'
    }
  }

  // 右侧栏：可选烧录进像素，词汇 + 当前句全部高亮 / 下划线标注，按内容高度分页显示
  if (burnVocabPanel) drawVocabPanel(ctx, vocabCues, annotationCues, tMs)

  // 进度条
  const p = Math.min(1, tMs / (timeline.totalMs || 1))
  ctx.fillStyle = 'rgba(148,163,184,0.25)'
  ctx.fillRect(0, DEMO_HEIGHT - 8, DEMO_WIDTH, 8)
  ctx.fillStyle = '#38bdf8'
  ctx.fillRect(0, DEMO_HEIGHT - 8, DEMO_WIDTH * p, 8)
}

export function useVideoDemo() {
  const { prepare } = useReadAloud()

  // onStage(stage, pct, detail) 用于 UI 展示进度
  async function generate({
    article,
    annotations = [],
    redLines = [],
    favorites = [],
    marks = {},
    notes = '',
    voice,
    maxParagraphs = 3,
    fontSize = 69,
    burnSubtitles = false,
    burnVocabPanel = true,
    onStage = () => {},
  }) {
    // 段落切分必须与 ArticlePage 完全一致（normalizeQuotes + 不 trim），
    // 否则批注 / 红线的段内字符偏移会和视频词轴错位
    const paragraphs = normalizeQuotes(String(article.content || ''))
      .split('\n')
      .filter((l) => l.trim())
      .slice(0, maxParagraphs)
    if (!paragraphs.length) throw new Error('文章没有正文')
    // 关闭右侧栏时正文铺满全宽（左右各留 96px 页边距）
    const bodyMaxWidth = burnVocabPanel
      ? BODY_MAX_WIDTH
      : DEMO_WIDTH - BODY_LEFT * 2

    // 阶段权重：准备 0~15% → 渲染 15~95% → 封装 95~100%，避免阶段切换时进度回退到 0
    onStage('prepare', 0, `准备 ${paragraphs.length} 段音频…`)

    // 1) 复用现有朗读缓存 / TTS 拿每段音频和词边界
    const payloads = []
    for (let i = 0; i < paragraphs.length; i++) {
      const text = paragraphs[i]
      const payload = await prepare(text, text, 0, voice)
      payloads.push(payload)
      onStage('prepare', 0.15 * ((i + 1) / paragraphs.length), `第 ${i + 1}/${paragraphs.length} 段音频就绪`)
    }

    // 2) 解码 mp3 → AudioBuffer，取得真实时长（不用最后词时间推算）
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)()
    const buffers = []
    for (let i = 0; i < payloads.length; i++) {
      const arr = await fetch(payloads[i].url).then((r) => r.arrayBuffer())
      buffers.push(await audioCtx.decodeAudioData(arr))
    }

    // 3) 按采样拼接：段间插静音，记录段起点用于词轴全局化。
    // 拼接完成后把各段 AudioBuffer 引用清掉，让 GC 回收逐段 PCM（只保留 joined 一份）。
    const rate = buffers[0].sampleRate
    const gapSamples = Math.round(DEMO_GAP_SEC * rate)
    const totalSamples =
      buffers.reduce((s, b) => s + b.length, 0) + gapSamples * Math.max(0, buffers.length - 1)
    const joined = audioCtx.createBuffer(1, totalSamples, rate)
    const channel = joined.getChannelData(0)
    let offset = 0
    const paraStartMs = []
    buffers.forEach((b, i) => {
      paraStartMs.push((offset / rate) * 1000)
      channel.set(b.getChannelData(0), offset)
      offset += b.length
      if (i < buffers.length - 1) offset += gapSamples
    })
    const bufferDurationsMs = buffers.map((b) => (b.length / rate) * 1000)
    buffers.length = 0 // 释放逐段 AudioBuffer

    // 段 payload + 真实时长 → 时间轴
    const segs = payloads.map((p, i) => ({
      timedWords: p.timedWords,
      durationMs: bufferDurationsMs[i],
      text: paragraphs[i], // 切句时读词后标点（TTS 词文本通常不含标点）
    }))
    const timeline = buildTimeline(segs, DEMO_GAP_SEC * 1000)
    // 句区间绑定词对象引用，绘制时判断当前词是否落在句内
    timeline.sentences.forEach((s) => {
      s.startRef = timeline.words[s.wordStart]
      s.endRef = timeline.words[s.wordEnd]
    })

    // 4) Canvas 排版：每段独立成行，再拼成全文连续行序列（绘制时按当前行滚动）
    const canvas = document.createElement('canvas')
    canvas.width = DEMO_WIDTH
    canvas.height = DEMO_HEIGHT
    const ctx = canvas.getContext('2d', { alpha: false })
    const lineHeight = Math.round(fontSize * 1.8) // 对齐 .reader-body 的 line-height:1.8
    // 标注区间（段内字符偏移 → 样式），红线的单/多词判断基于同一份词轴。
    // 必须先于排版：红粗词按 700 字重测量，否则会吃掉后面的空格。
    // 收藏英文句 → 正文段内区间（与逐句朗读同一规则），视频正文中同样加粗
    const favoriteRanges = []
    ;(favorites || []).forEach((f) => {
      const text = typeof f === 'string' ? f : f && f.english
      if (!text) return
      const pos = findTextInParagraphs(text, paragraphs)
      if (pos && pos.paragraphIndex < paragraphs.length) favoriteRanges.push(pos)
    })
    const markRanges = buildMarkRanges(
      annotations,
      redLines,
      timeline.words,
      paragraphs,
      favoriteRanges,
    )
    const layouts = paragraphs.map((text, i) =>
      layoutParagraph(
        ctx,
        text,
        timeline.words.filter((w) => w.paraIndex === i),
        bodyMaxWidth,
        fontSize,
        markRanges.get(i) || [],
      ),
    )
    const allLines = flattenLines(layouts)

    // 5) Mediabunny 编码：Canvas 视频轨 + AudioBuffer 音轨
    onStage('render', 0.15, '初始化编码器…')
    const output = new Output({
      format: new Mp4OutputFormat(),
      target: new BufferTarget(),
    })
    // 去掉 transform.frameRate：外层按固定 1/FPS 时间戳喂帧，Mediabunny 的 CFR 重采样
    // 会 clone 帧补齐，白白多占内存。手动等间隔喂帧本身就是恒定帧率。
    const videoSource = new CanvasSource(canvas, {
      codec: 'avc',
      quality: new Quality('high'),
      latencyMode: 'realtime',
    })
    output.addVideoTrack(videoSource)
    const audioSource = new AudioBufferSource({ codec: 'aac', quality: new Quality('medium') })
    output.addAudioTrack(audioSource)
    // 双语字幕（英文上、中文下）走独立 WebVTT 轨（MP4 内为 wvtt），不烧录进 Canvas 像素。
    // 只有匹配到完整双语卡片才建轨，避免生成空字幕轨。
    const subtitleCues = buildSubtitleCues(notes, timeline, paragraphs)
    // 右侧词汇栏（可选）烧进 Canvas；marks 只用于恢复重点红粗，不写回数据库。
    const vocabCues = buildVocabCues(notes, subtitleCues, marks)
    // 当前句高亮 / 下划线标注独立投影到右栏，按句内字符区间匹配。
    const annotationCues = buildAnnotationCues(annotations, subtitleCues)
    const subtitleTotal = parseNoteCards(notes).filter((c) =>
      String(c.english == null ? '' : c.english).trim() &&
      String(c.chinese == null ? '' : c.chinese).trim(),
    ).length
    const subtitleVtt = subtitleCues.length ? buildSubtitleFile(subtitleCues, 'vtt') : ''
    const subtitleSource = subtitleVtt ? new TextSubtitleSource('webvtt') : null
    if (subtitleSource) {
      output.addSubtitleTrack(subtitleSource, { languageCode: 'zho', name: '双语字幕（英上中下）' })
    }
    await output.start()

    const totalMs = timeline.totalMs
    const frameCount = Math.ceil((totalMs / 1000) * DEMO_FPS)
    // 长视频不再硬拒绝：核心内存保护靠下面的 await 背压（队列稳定在 ≤4 帧）+ 逐段 PCM 释放。
    // 仅通过进度给出软提示，让用户自行决定是否继续。
    if (frameCount > 1800) {
      onStage('render', 0.15, `长视频（${(totalMs / 1000).toFixed(0)} 秒），内存占用会较高`)
    }
    const frameDuration = 1 / DEMO_FPS
    let lastStagePct = -1
    for (let f = 0; f < frameCount; f++) {
      const tSec = f * frameDuration
      drawFrame(
        ctx,
        { title: article.title },
        timeline,
        allLines,
        markRanges,
        tSec * 1000,
        fontSize,
        lineHeight,
        burnSubtitles ? subtitleCues : [],
        vocabCues,
        annotationCues,
        bodyMaxWidth,
        burnVocabPanel,
      )
      // 关键：必须 await。add() 返回 Promise，在编码器 dequeue / muxer 背压解除后才 resolve。
      // 不 await 会让 1800 帧的 VideoSample + 编码任务全部排队，直接导致内存暴涨。
      await videoSource.add(tSec, frameDuration)
      const pct = Math.floor(((f + 1) / frameCount) * 100)
      if (pct !== lastStagePct && pct % 5 === 0) {
        lastStagePct = pct
        onStage('render', 0.15 + (pct / 100) * 0.8, `渲染 ${pct}%`)
      }
    }

    onStage('mux', 0.95, '写入音轨与字幕…')
    if (subtitleSource) await subtitleSource.add(subtitleVtt)
    await audioSource.add(joined)
    await output.finalize()
    await audioCtx.close()

    const buffer = output.target.buffer
    const blob = new Blob([buffer], { type: 'video/mp4' })
    // Blob 已持有独立拷贝，释放 BufferTarget 的引用，避免同一份 MP4 双份驻留
    output.target.buffer = null
    onStage('done', 1, '样片生成完成')
    return {
      blob,
      durationSec: totalMs / 1000,
      wordCount: timeline.words.length,
      sentenceCount: timeline.sentences.length,
      paragraphCount: paragraphs.length,
      subtitleCount: subtitleCues.length,
      subtitleTotal,
      vocabCount: burnVocabPanel ? vocabCues.length : 0,
      annotationCount: burnVocabPanel ? annotationCues.length : 0,
      vocabPanelBurnedIn: burnVocabPanel,
      subtitleCues,
      subtitleVtt,
      burnedIn: burnSubtitles,
    }
  }

  return { generate }
}

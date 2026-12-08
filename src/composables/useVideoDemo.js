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
import { parseNoteCards, findTextInParagraphs, normKey } from '@/utils/noteParse'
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
const FONT_FAMILY = "'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
// 标注样式：黄色高亮批注 → 红色粗体；下划线批注 → 下划线；
// 红线：单单词 → 红色粗体；多词 → 下划线。红色用 #dc2626（正文红线同色系）。
const MARK_COLOR = '#dc2626'
const STYLE_BOLD_RED = 'boldRed'
const STYLE_UNDERLINE = 'underline'

// 句末标点：优先看词文本（若 TTS 把标点带在词里），否则看正文里该词结束后的字符。
// Edge TTS 的 WordBoundary.text 通常只有词、不含标点，单看词文本会导致整段被当成一句。
function isSentenceEnd(word, paraText) {
  const t = String(word.text || '').trim()
  if (/[.!?]["')\]]?$/.test(t) && !/\d\.\d*$/.test(t)) return true
  // 词不在正文里（text 被过滤）时无法判断，交给段末兜底切句
  if (!paraText || word.end == null) return false
  const after = String(paraText).slice(word.end, word.end + 2)
  return /^[.!?]["')\]]?/.test(after)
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
function buildMarkRanges(annotations, redLines, words, paragraphs) {
  // 先收集原始区间，带 style 维度
  const raw = new Map() // paraIndex -> [{start, end, boldRed, underline}]
  const add = (para, start, end, style) => {
    if (para < 0 || end <= start) return
    if (!raw.has(para)) raw.set(para, [])
    const text = paragraphs[para] || ''
    const cleanEnd = trimTrailingPunct(text, start, end)
    raw.get(para).push({
      start,
      end: cleanEnd,
      boldRed: style === STYLE_BOLD_RED,
      underline: style === STYLE_UNDERLINE,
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

  // 合并：同段内所有区间，按两个样式维度各自取并集，最终得到连续区间。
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
      const last = merged[merged.length - 1]
      if (last && last.end === s && last.boldRed === boldRed && last.underline === underline) {
        last.end = e // 同样式相邻 → 合并，保证下划线连续
      } else {
        merged.push({ start: s, end: e, boldRed, underline })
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

// 去掉标点与多余空白、只留字母数字，用于跨格式文本匹配（笔记英文 vs 朗读句）
function looseKey(s) {
  return normKey(s)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// 当前朗读句 → 笔记卡片中文。
// 关键：视频句区间来自 TTS 词偏移，卡片落点来自正文字符偏移，两套坐标可能错位，
// 因此以「句子文本匹配」为主、「同段区间重叠」为辅，确保一段多句时逐句都能配上翻译。
function buildSubtitleCues(notes, timeline, paragraphs) {
  const cues = []
  const cards = parseNoteCards(notes)
  if (!cards.length || !timeline.sentences.length) return cues
  const items = []
  cards.forEach((card, i) => {
    const chinese = String(card.chinese || '').trim()
    if (!chinese || !card.english) return
    const pos = findTextInParagraphs(card.english, paragraphs)
    items.push({
      chinese,
      noteIdx: i,
      loose: looseKey(card.english),
      para: pos ? pos.paragraphIndex : -1,
      start: pos ? pos.startOffset : 0,
      end: pos ? pos.endOffset : 0,
    })
  })
  if (!items.length) return cues

  timeline.sentences.forEach((s, si) => {
    const from = s.startRef ? s.startRef.start : 0
    const to = s.endRef ? s.endRef.end : 0
    let text = ''

    // 1) 句子文本匹配：朗读词重建的句文本 + 正文切片，与笔记英文做宽松比对。
    //    词偏移与正文偏移即使错位，词文本本身仍与笔记英文同源。
    const wordText = timeline.words
      .slice(s.wordStart, s.wordEnd + 1)
      .map((w) => w.text || '')
      .join(' ')
    const paraSlice = paragraphs[s.paraIndex] ? paragraphs[s.paraIndex].slice(from, to) : ''
    const sentKeys = [looseKey(wordText), looseKey(paraSlice)].filter((k) => k.length >= 6)
    let bestLen = 0
    items.forEach((it) => {
      if (it.loose.length < 6) return
      sentKeys.forEach((k) => {
        if (it.loose !== k && !it.loose.includes(k) && !k.includes(it.loose)) return
        if (it.loose.length > bestLen) {
          bestLen = it.loose.length
          text = it.chinese
        }
      })
    })

    // 2) 文本没命中时退回同段字符区间重叠最大者（坐标一致时最精确）
    if (!text) {
      let best = null
      let bestOverlap = 0
      items.forEach((it) => {
        if (it.para !== s.paraIndex) return
        const overlap = Math.min(to, it.end) - Math.max(from, it.start)
        if (overlap > bestOverlap) {
          bestOverlap = overlap
          best = it
        }
      })
      if (best) text = best.chinese
    }

    // 3) 顺序兜底：笔记卡片数与朗读句数一致时（每句都有卡片），按序号对齐
    if (!text && items.length === timeline.sentences.length && items[si]) {
      text = items[si].chinese
    }
    if (!text) return
    const startMs = Math.max(0, s.startMs)
    const endMs = Math.min(timeline.totalMs, s.endMs)
    if (endMs - startMs < 40) return
    cues.push({ startMs, endMs, text })
  })
  return cues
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
  words.forEach((w) => {
    // 词前原文间隙：标点紧跟前一个词留在行末（悬挂标点），只有空白参与换行判断，
    // 否则逗号 / 句号会被单独挤到下一行开头。
    const gap = text.slice(pos, w.start)
    if (gap) {
      const punct = gap.match(/^\S+/)?.[0] || ''
      const spaces = punct ? gap.slice(punct.length) : gap
      if (punct) {
        items.push({
          kind: 'plain',
          text: punct,
          w: measure(punct, false),
          charStart: pos,
          charEnd: pos + punct.length,
        })
      }
      const spaceW = measure(spaces, false)
      if (curWidth() + spaceW > maxWidth && items.length) flush(false)
      if (spaces) {
        items.push({
          kind: 'plain',
          text: spaces,
          w: spaceW,
          charStart: pos + punct.length,
          charEnd: w.start,
        })
      }
    }
    const wordText = text.slice(w.start, w.end) || w.text
    const boldRed = ranges.some((r) => r.boldRed && w.start < r.end && w.end > r.start)
    const wW = measure(wordText, boldRed)
    if (curWidth() + wW > maxWidth && items.length) flush(false)
    items.push({ kind: 'word', text: wordText, w: wW, ref: w, charStart: w.start, charEnd: w.end })
    pos = w.end
  })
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

function drawFrame(ctx, state, timeline, allLines, markRanges, tMs, fontSize, lineHeight, subtitleCues = []) {
  // 对齐正文 .reader 的白底与 .reader-body 深字
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT)

  // 标题栏（对齐 .reader-title 色值）
  ctx.fillStyle = TITLE_COLOR
  ctx.font = `700 ${Math.round(fontSize * 0.6)}px ${FONT_FAMILY}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(state.title || '全文朗读样片', 96, 54)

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
    // 文字：聚合所有覆盖该片段的区间样式（红粗 + 下划线可叠加）
    line.items.forEach((item) => {
      const x = 96 + item.x
      const isCurrent = item.ref && curWord && item.ref.startMs === curWord.startMs
      const covering = ranges.filter((r) => item.charStart < r.end && item.charEnd > r.start)
      const boldRed = covering.some((r) => r.boldRed)
      const underline = covering.some((r) => r.underline)

      if (isCurrent) {
        // 对齐 .reading-current：#fde047 黄底 + 3px 圆角（黄底只作底色，不覆盖标注字色 / 下划线）
        ctx.fillStyle = CURRENT_BG
        ctx.beginPath()
        ctx.roundRect(x - 4, y - 3, item.w + 8, fontSize + 10, 3)
        ctx.fill()
      }
      // 红粗标注优先于当前词的深色：黄底上仍显示红色粗体
      ctx.font = `${boldRed ? '700' : '600'} ${fontSize}px ${FONT_FAMILY}`
      ctx.fillStyle = boldRed ? MARK_COLOR : isCurrent ? CURRENT_COLOR : BODY_COLOR
      ctx.fillText(item.text, x, y)
    })
    // 下划线：按标注区间在该行画一条连续线（跨词、跨词间隙都连成一条），当前词也保留
    ranges.forEach((r) => {
      if (!r.underline) return
      const lineStart = line.items[0]?.charStart ?? 0
      const lineEnd = line.items[line.items.length - 1]?.charEnd ?? 0
      if (r.end <= lineStart || r.start >= lineEnd) return
      const from = Math.max(r.start, lineStart)
      const to = Math.min(r.end, lineEnd)
      if (to <= from) return
      const x1 = 96 + charToX(line.items, from)
      const x2 = 96 + charToX(line.items, to)
      if (x2 > x1) {
        ctx.fillStyle = MARK_COLOR
        ctx.fillRect(x1, y + fontSize + 2, x2 - x1, 3)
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
      // 中文字幕与英文正文同字号；长句换行绘制，不用 maxWidth 压缩字形
      const subFont = fontSize
      ctx.font = `600 ${subFont}px ${FONT_FAMILY}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const maxTextW = DEMO_WIDTH - 320
      const lines = wrapSubtitle(ctx, cue.text, maxTextW)
      const lineH = Math.round(subFont * 1.35)
      const textW = Math.max(...lines.map((ln) => ctx.measureText(ln).width))
      const boxW = Math.min(DEMO_WIDTH - 192, textW + 48)
      const boxH = lines.length * lineH + 24
      const boxTop = DEMO_HEIGHT - 60 - boxH
      ctx.fillStyle = 'rgba(0,0,0,0.62)'
      ctx.beginPath()
      ctx.roundRect((DEMO_WIDTH - boxW) / 2, boxTop, boxW, boxH, 8)
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      lines.forEach((ln, li) => {
        ctx.fillText(ln, DEMO_WIDTH / 2, boxTop + 12 + lineH / 2 + li * lineH)
      })
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
    }
  }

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
    notes = '',
    voice,
    maxParagraphs = 3,
    fontSize = 69,
    burnSubtitles = false,
    onStage = () => {},
  }) {
    // 段落切分必须与 ArticlePage 完全一致（normalizeQuotes + 不 trim），
    // 否则批注 / 红线的段内字符偏移会和视频词轴错位
    const paragraphs = normalizeQuotes(String(article.content || ''))
      .split('\n')
      .filter((l) => l.trim())
      .slice(0, maxParagraphs)
    if (!paragraphs.length) throw new Error('文章没有正文')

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
    const markRanges = buildMarkRanges(annotations, redLines, timeline.words, paragraphs)
    const layouts = paragraphs.map((text, i) =>
      layoutParagraph(
        ctx,
        text,
        timeline.words.filter((w) => w.paraIndex === i),
        DEMO_WIDTH - 192,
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
    // 中文字幕走独立 WebVTT 轨（MP4 内为 wvtt），不烧录进 Canvas 像素。
    // 只有匹配到中文才建轨，避免生成空字幕轨。
    const subtitleCues = buildSubtitleCues(notes, timeline, paragraphs)
    const subtitleVtt = subtitleCues.length ? buildSubtitleFile(subtitleCues, 'vtt') : ''
    const subtitleSource = subtitleVtt ? new TextSubtitleSource('webvtt') : null
    if (subtitleSource) {
      output.addSubtitleTrack(subtitleSource, { languageCode: 'zho', name: '中文翻译' })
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
      subtitleCues,
      subtitleVtt,
      burnedIn: burnSubtitles,
    }
  }

  return { generate }
}

import { computed } from 'vue'
import { bundle, readerArticle, articleEdits, playingPara, readingRange } from './state.js'
import {
  splitParagraphs, indexAnnotations, indexStrokes, parseNoteCards,
  findTextInParagraphs, collectMarkedPanel, segmentParagraph, segmentEnglishLine,
} from '../data.js'

// ===== 当前文章的批注 / 红线 / 笔记 =====
export const annIndex = computed(() => indexAnnotations(articleAnnotations.value))
export const redIndex = computed(() => indexStrokes(articleStrokes.value))
export const articleAnnotations = computed(() =>
  readerArticle.value ? (bundle.value?.annotations || []).filter((a) => a.articleId === readerArticle.value.id) : []
)
export const articleStrokes = computed(() =>
  readerArticle.value ? (bundle.value?.canvasStrokes || []).filter((s) => s.articleId === readerArticle.value.id) : []
)
export const notes = computed(() => readerArticle.value ? parseNoteCards(readerArticle.value.notes) : [])

// 笔记英文行 / 弹出笔记卡片：把正文高亮、下划线、红线投影到本行后分段渲染
export function englishSegs(text) {
  return segmentEnglishLine(text, paragraphs.value, annIndex.value, redIndex.value)
}

// 与网页 NotePanel.noteSignature 同源：收藏是 {english, chinese, vocabItems} 内容拷贝
export function noteSignature(n) {
  return JSON.stringify({ e: n?.english, c: n?.chinese, v: n?.vocabItems || [] })
}
// 同步包基线 + 手机本机增量编辑叠加后的收藏 / 重点
export const effectiveFavorites = computed(() => {
  const del = new Set(articleEdits.value.favoriteDel || [])
  const base = (readerArticle.value?.noteFavorites || []).filter((f) => !del.has(noteSignature(f)))
  return [...base, ...(articleEdits.value.favoriteAdd || [])]
})
export const effectiveMarks = computed(() => ({
  ...(readerArticle.value?.marks || {}),
  ...(articleEdits.value.marks || {}),
}))
export const marks = computed(() => effectiveMarks.value)
export const readParagraphs = computed(() => new Set(readerArticle.value?.readParagraphs || []))
export const paragraphs = computed(() => readerArticle.value ? splitParagraphs(readerArticle.value.content) : [])
// 段号判定与网页 ArticleReader.paragraphIsNumbered 一致：仅段尾（去尾部空白后）为英文句号 . 的行
// 计入「第N段」并显示段号，无句号的标题行不编号、不占计数；仅显示层，不改 paragraphs 下标口径
export const paragraphIsNumbered = computed(() => paragraphs.value.map((p) => p.trimEnd().endsWith('.')))
// 网页「收藏」面板里的三类数据（重点词汇 / 收藏句子 / 批注），收藏与重点叠加手机本机编辑
export const markedPanel = computed(() =>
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
export const annotationColumns = computed(() => {
  const list = markedPanel.value.annotationItems
  const per = Math.ceil(list.length / 2)
  return [0, 1].map((c) => list.slice(c * per, (c + 1) * per))
})
// 对齐网页 NotePanel.annotClasses / annotStyle：批注样式 class 与黄色高亮底色同源判定
export function annotClasses(anns) {
  return [...new Set((anns || []).map((a) => a.type))]
}
// 正文高亮样式（对齐网页 ArticleReader.annotSegStyle）：只铺纯黄底，
// 红色半透明底与波浪统一由 .redline-overlay SVG 覆盖层绘制，避免双重波浪压字
export function bodyAnnotStyle(anns) {
  const h = (anns || []).find((a) => a.type === 'highlight')
  return h ? { background: '#fff593' } : {}
}
// 笔记卡片 / 批注双栏样式（对齐网页 NotePanel.annotStyle）：
// 与红线叠加时红色半透明底铺在黄色之上，波浪由外层 .note-en .annot-span.red-line 统一绘制
export function annotStyle(anns, hasRed = false) {
  const h = (anns || []).find((a) => a.type === 'highlight')
  return h
    ? {
      background: hasRed
        ? 'linear-gradient(rgba(224,108,117,0.15), rgba(224,108,117,0.15)) content-box, linear-gradient(#fff593, #fff593) content-box'
        : '#fff593',
    }
    : {}
}

// 正文句子 → 所属笔记卡片：把每张笔记英文行定位到正文段落的字符区间，
// 点击正文对应句子即可像「重点」一样唤起该笔记卡片弹窗（对齐网页 sentenceList 思路）
export const noteAnchors = computed(() => {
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
export const favoriteAnchors = computed(() => {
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

export function segsOf(pIdx, text) {
  return segmentParagraph(text, annIndex.value.get(pIdx) || [], redIndex.value.get(pIdx) || [], {
    reading: playingPara.value === pIdx ? readingRange.value : null,
    noteSpans: noteAnchors.value.get(pIdx) || [],
    favoriteSpans: favoriteAnchors.value.get(pIdx) || [],
  })
}

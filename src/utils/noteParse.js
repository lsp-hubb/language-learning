// 笔记生文本解析与「英文行 → 正文位置」定位的公共逻辑。
// 抽自 NotePanel.parseRaw 与 ArticlePage.findTextInParagraphs，供笔记面板、
// 逐句朗读联动和视频样片的独立中文字幕共用，保证三处映射规则一致。
import { normalizeQuotes } from './normalizeQuotes'

// 兼容两种输入格式：
// ① 编号格式「1. 英文 / 中文 /（词汇）」（serializeNotes 的输出）
// ② 空行分隔的「英文行 + 中文行 [+（词汇）]」
export function splitRawBlocks(text) {
  const src = String(text || '')
  if (/\n\d+\.\s?/.test(src)) return src.split(/\n(?=\d+\.\s?)/).filter((b) => b.trim())
  return src.split(/\n\s*\n/).filter((b) => b.trim())
}

// 解析为 { english, chinese, vocabRaw }；副标题与词汇数组属于 UI 展示层，由调用方补齐。
export function parseNoteCards(text) {
  const notes = []
  splitRawBlocks(text).forEach((block) => {
    const lines = block
      .trim()
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l)
    if (lines.length === 0) return
    const english = normalizeQuotes(lines[0].replace(/^\d+\.\s*/, ''))
    const chinese = normalizeQuotes(lines[1] || '')
    const vocabLines = lines.slice(2).filter((l) => l.startsWith('（') || l.startsWith('('))
    let vocabRaw = ''
    if (vocabLines.length) {
      vocabRaw = normalizeQuotes(vocabLines.join(' ').replace(/^[（(]|[）)]$/g, '').trim())
    }
    notes.push({ english, chinese, vocabRaw })
  })
  return notes
}

// 等长归一化（小写 + 弯/直角引号），仅用于文本匹配，保证偏移量不漂移。
export function normKey(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
}

// 笔记英文行 → 正文段内位置：取第一处命中。paragraphs 由调用方传入，
// 视频端只传实际导出的段落，避免字幕映射到未导出的段。
export function findTextInParagraphs(text, paragraphs) {
  const key = normKey(text)
  if (!key) return null
  const list = paragraphs || []
  for (let i = 0; i < list.length; i++) {
    const idx = normKey(list[i]).indexOf(key)
    if (idx !== -1) {
      return {
        paragraphIndex: i,
        startOffset: idx,
        endOffset: idx + key.length,
        text: list[i].slice(idx, idx + key.length),
      }
    }
  }
  return null
}

// 段内句子定位：给定段落原文与段内字符偏移，返回该偏移所在句子的区间与文本。
// 句末判定：. ! ? … 后跟可选的闭合引号 / 括号，且其后为空白或文本结尾（避免误切 3.14 等数字）。
const TERMINATOR_RE = /[.!?…]+["'”’)\]]*/g
// 常见缩写 / 单个大写首字母后的句点不视为句末（如 Mr. Smith / U.S. economy / J. K.）
const ABBREV_RE = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|Inc|Ltd|Co|No|Fig|e\.g|i\.e|U\.S|U\.K|a\.m|p\.m)\.$/i
const INITIAL_RE = /(?:^|[\s(])[A-Z]\.$/

export function sentenceRangeAt(text, offset) {
  const s = String(text ?? '')
  if (!s) return { start: 0, end: 0, text: '' }
  const at = Math.max(0, Math.min(Number.isFinite(offset) ? Math.floor(offset) : 0, s.length))
  let start = 0
  let end = s.length
  TERMINATOR_RE.lastIndex = 0
  let m
  while ((m = TERMINATOR_RE.exec(s))) {
    const segEnd = m.index + m[0].length
    if (segEnd < s.length && !/\s/.test(s[segEnd])) continue
    if (m[0][0] === '.' && (ABBREV_RE.test(s.slice(0, m.index + 1)) || INITIAL_RE.test(s.slice(0, m.index + 1)))) continue
    if (segEnd <= at) {
      start = segEnd
      continue
    }
    end = segEnd
    break
  }
  while (start < end && /\s/.test(s[start])) start++
  while (end > start && /\s/.test(s[end - 1])) end--
  return { start, end, text: s.slice(start, end) }
}

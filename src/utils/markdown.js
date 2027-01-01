// 轻量 Markdown → 安全 HTML（用于渲染本地 AI 回答）。
// 仅输出白名单标签（h1-h6 / p / br / strong / em / del / code / pre / ul / ol / li /
// blockquote / hr / table / thead / tbody / tr / th / td / a），所有文本先 HTML 转义再按
// 块级与行内规则替换，避免 AI 输出注入脚本。支持流式中间态（未闭合的代码块 / 列表）。
// 数学公式（$...$、$$...$$、\(...\)、\[...\]）先抽取为占位符再交 KaTeX 渲染（见 math.js），
// 公式内容不会经过 Markdown 转义 / 强调 / 下划线等规则。
import { renderTex } from './math'

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]))
}

function sanitizeUrl(url) {
  const u = String(url || '').trim()
  if (/^(https?:\/\/|mailto:)/i.test(u)) return u.replace(/"/g, '%22')
  return '#'
}

function isEscaped(s, i) {
  let n = 0
  for (let k = i - 1; k >= 0 && s[k] === '\\'; k--) n++
  return n % 2 === 1
}

// 行内 $...$ 的货币误判防护："$5 and $10" 不当公式；含 TeX 特征或简单变量（如 "$2x$"）才按公式处理
function looksLikeInlineMath(tex) {
  const t = String(tex ?? '').trim()
  if (!t) return false
  if (/^[+-]?\d[\d,.]*$/.test(t)) return false
  if (
    /^\d/.test(t) &&
    !/[\\^_{}=+\-*/<>|[\]()]/.test(t) &&
    !/^\d+[a-zA-Z][a-zA-Z0-9]*$/.test(t)
  ) {
    return false
  }
  return true
}

// 把公式替换为占位符 \u0000M{kind}{idx}\u0000（kind: B=块级 $$ / \[，I=行内 $ / \(）
// 跳过围栏代码块与行内代码，避免把代码里的 $ 当成公式
function tokenizeMath(raw) {
  const lines = String(raw ?? '').split('\n')
  const tokens = []
  const outLines = []
  const add = (kind, tex) => {
    const idx = tokens.length
    tokens.push({ kind, html: renderTex(tex, kind === 'B') })
    return `\u0000M${kind}${idx}\u0000`
  }
  let inFence = false
  let i = 0
  while (i < lines.length) {
    let line = lines[i]
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      outLines.push(line)
      i++
      continue
    }
    if (inFence) {
      outLines.push(line)
      i++
      continue
    }
    let out = ''
    let pos = 0
    let consumedTo = i
    while (pos < line.length) {
      // 行内代码：原样保留
      if (line[pos] === '`') {
        const m = line.slice(pos).match(/^`[^`]+`/)
        if (m) {
          out += m[0]
          pos += m[0].length
          continue
        }
      }
      // 反斜杠开头的转义 / 定界符
      if (line[pos] === '\\') {
        const next = line[pos + 1]
        if (next === '$' || next === '\\') {
          out += line.slice(pos, pos + 2)
          pos += 2
          continue
        }
        // \[ ... \] 块级公式（可跨行）
        if (next === '[') {
          const closeIdx = line.indexOf('\\]', pos + 2)
          if (closeIdx >= 0) {
            const tex = line.slice(pos + 2, closeIdx)
            if (tex.trim()) {
              out += add('B', tex)
              pos = closeIdx + 2
              continue
            }
          } else {
            const parts = [line.slice(pos + 2)]
            let j = i + 1
            let done = false
            while (j < lines.length) {
              const c = lines[j].indexOf('\\]')
              if (c >= 0) {
                parts.push(lines[j].slice(0, c))
                out += add('B', parts.join('\n'))
                line = lines[j].slice(c + 2)
                pos = 0
                consumedTo = j
                done = true
                break
              }
              parts.push(lines[j])
              j++
            }
            if (!done) {
              const tex = parts.join('\n')
              if (tex.trim()) out += add('B', tex)
              else out += '\\['
              consumedTo = lines.length - 1
              line = ''
              pos = 0
              break
            }
            continue
          }
          out += '\\['
          pos += 2
          continue
        }
        // \( ... \) 行内公式
        if (next === '(') {
          const closeIdx = line.indexOf('\\)', pos + 2)
          if (closeIdx > pos + 2) {
            const tex = line.slice(pos + 2, closeIdx)
            if (tex.trim()) {
              out += add('I', tex)
              pos = closeIdx + 2
              continue
            }
          }
          out += '\\('
          pos += 2
          continue
        }
        out += line[pos]
        pos++
        continue
      }
      // $$ ... $$ 块级公式（可跨行）
      if (line[pos] === '$' && line[pos + 1] === '$') {
        const rest = line.slice(pos + 2)
        const closeIdx = rest.indexOf('$$')
        if (closeIdx >= 0) {
          const tex = rest.slice(0, closeIdx)
          if (tex.trim()) {
            out += add('B', tex)
            pos += 2 + closeIdx + 2
            continue
          }
          out += '$$'
          pos += 2
          continue
        }
        const parts = [rest]
        let j = i + 1
        let done = false
        while (j < lines.length) {
          const c = lines[j].indexOf('$$')
          if (c >= 0) {
            parts.push(lines[j].slice(0, c))
            out += add('B', parts.join('\n'))
            line = lines[j].slice(c + 2)
            pos = 0
            consumedTo = j
            done = true
            break
          }
          parts.push(lines[j])
          j++
        }
        if (!done) {
          // 流式未闭合：剩余内容整体按公式尝试渲染
          const tex = parts.join('\n')
          if (tex.trim()) out += add('B', tex)
          else out += '$$'
          consumedTo = lines.length - 1
          line = ''
          pos = 0
          break
        }
        continue
      }
      // $ ... $ 行内公式（单行）
      if (line[pos] === '$') {
        let end = -1
        for (let k = pos + 1; k < line.length; k++) {
          if (line[k] === '$' && !isEscaped(line, k)) {
            end = k
            break
          }
        }
        if (end > pos + 1) {
          const tex = line.slice(pos + 1, end)
          if (looksLikeInlineMath(tex)) {
            out += add('I', tex)
            pos = end + 1
            continue
          }
        }
        out += '$'
        pos++
        continue
      }
      out += line[pos]
      pos++
    }
    outLines.push(out)
    i = consumedTo + 1
  }
  return { text: outLines.join('\n'), tokens }
}

function renderMathToken(tokens, kind, idx, className) {
  const t = tokens && tokens[Number(idx)]
  if (!t) return ''
  return `<span class="${className}">${t.html}</span>`
}

function renderInline(raw, tokens) {
  const codeSpans = []
  let s = String(raw ?? '').replace(/`([^`]+)`/g, (_, code) => {
    codeSpans.push(`<code>${code}</code>`)
    return `\u0000${codeSpans.length - 1}\u0000`
  })
  s = s.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_, label, url) =>
      `<a href="${sanitizeUrl(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`,
  )
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>')
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>')
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  s = s.replace(/(^|[^_\w])_([^_\n]+)_/g, '$1<em>$2</em>')
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  s = s.replace(/\u0000(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)])
  s = s.replace(/\u0000M([BI])(\d+)\u0000/g, (_, kind, idx) =>
    renderMathToken(
      tokens,
      kind,
      idx,
      kind === 'B' ? 'md-math md-math-block-inline' : 'md-math md-math-inline',
    ),
  )
  return s
}

function splitTableRow(line) {
  return String(line)
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(String(line || ''))
}

const BLOCK_MATH_LINE_RE = /^\s*\u0000MB(\d+)\u0000\s*$/

export function renderMarkdown(md) {
  const text = String(md ?? '').replace(/\r\n?/g, '\n')
  const { text: tokenized, tokens } = tokenizeMath(text)
  const lines = escapeHtml(tokenized).split('\n')
  const out = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // 代码块（支持未闭合的流式中间态）
    const fence = line.match(/^\s*```(\S*)\s*$/)
    if (fence) {
      const lang = fence[1].replace(/[^a-zA-Z0-9_-]/g, '')
      const code = []
      i++
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      const cls = lang ? ` class="lang-${lang}"` : ''
      out.push(`<pre><code${cls}>${code.join('\n')}</code></pre>`)
      continue
    }

    // 独占一行的块级公式 $$...$$ / \[...\]
    const blockMath = line.match(BLOCK_MATH_LINE_RE)
    if (blockMath) {
      const t = tokens[Number(blockMath[1])]
      if (t) out.push(`<div class="md-math md-math-block">${t.html}</div>`)
      i++
      continue
    }

    // 空行
    if (!line.trim()) {
      i++
      continue
    }

    // 标题
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      out.push(
        `<h${level}>${renderInline(heading[2].replace(/\s+#+\s*$/, ''), tokens)}</h${level}>`,
      )
      i++
      continue
    }

    // 分隔线
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>')
      i++
      continue
    }

    // 引用
    if (/^\s{0,3}&gt;\s?/.test(line)) {
      const buf = []
      while (i < lines.length && /^\s{0,3}&gt;\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s{0,3}&gt;\s?/, ''))
        i++
      }
      out.push(`<blockquote>${buf.map((l) => renderInline(l, tokens)).join('<br>')}</blockquote>`)
      continue
    }

    // 表格：当前行含 | 且下一行是分隔行
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const head = splitTableRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]))
        i++
      }
      const th = head.map((c) => `<th>${renderInline(c, tokens)}</th>`).join('')
      const trs = rows
        .map(
          (cells) =>
            `<tr>${cells.map((c) => `<td>${renderInline(c, tokens)}</td>`).join('')}</tr>`,
        )
        .join('')
      out.push(`<table><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`)
      continue
    }

    // 列表（无序 / 有序）
    const ordered = /^\s{0,3}\d+[.)]\s+/.test(line)
    if (ordered || /^\s{0,3}[-*+]\s+/.test(line)) {
      const itemRe = ordered ? /^\s{0,3}\d+[.)]\s+(.*)$/ : /^\s{0,3}[-*+]\s+(.*)$/
      const items = []
      while (i < lines.length) {
        const m = lines[i].match(itemRe)
        if (m) {
          items.push(m[1])
          i++
          continue
        }
        if (!lines[i].trim()) break
        if (/^\s{0,3}([-*+]|\d+[.)])\s+/.test(lines[i])) break
        if (/^\s{0,3}```/.test(lines[i])) break
        if (BLOCK_MATH_LINE_RE.test(lines[i])) break
        if (items.length) {
          items[items.length - 1] += `<br>${lines[i].trim()}`
          i++
          continue
        }
        break
      }
      const tag = ordered ? 'ol' : 'ul'
      out.push(
        `<${tag}>${items.map((t) => `<li>${renderInline(t, tokens)}</li>`).join('')}</${tag}>`,
      )
      continue
    }

    // 普通段落：连续非空、非块级起始行合并
    const para = []
    while (i < lines.length) {
      const cur = lines[i]
      if (!cur.trim()) break
      if (/^\s{0,3}(#{1,6})\s+/.test(cur)) break
      if (/^\s{0,3}```/.test(cur)) break
      if (/^\s{0,3}([-*+]|\d+[.)])\s+/.test(cur)) break
      if (/^\s{0,3}&gt;\s?/.test(cur)) break
      if (BLOCK_MATH_LINE_RE.test(cur)) break
      if (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) break
      para.push(cur.trim())
      i++
    }
    if (para.length) {
      out.push(`<p>${para.map((l) => renderInline(l, tokens)).join('<br>')}</p>`)
    } else {
      out.push(`<p>${renderInline(line.trim(), tokens)}</p>`)
      i++
    }
  }

  return out.join('\n')
}

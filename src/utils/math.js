// LaTeX 数学公式 → HTML（KaTeX 渲染）。
// 解析失败（如流式输出尚未闭合 / 非法命令）时回退为转义后的原始 TeX，不抛异常、不注入 HTML。
import katex from 'katex'
import 'katex/dist/katex.min.css'

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]))
}

export function renderTex(tex, displayMode = false) {
  const src = String(tex ?? '').trim()
  if (!src) return ''
  try {
    return katex.renderToString(src, {
      displayMode: !!displayMode,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      output: 'htmlAndMathml',
    })
  } catch {
    return `<code class="md-math-fallback">${escapeHtml(src)}</code>`
  }
}

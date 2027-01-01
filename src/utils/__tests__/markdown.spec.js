import { describe, it, expect } from 'vitest'
import { renderMarkdown } from '../markdown'

const EXAMPLE = `求极限

\\[\\lim_{x\\to 0}\\frac{\\displaystyle\\int_0^x \\left(e^{t^2}-1-t^2\\right)dt}{x^5}\\]

第一步：利用泰勒展开
我们对被积函数 $ e^{t^2} - 1 - t^2 $ 进行泰勒展开。

$$
e^{t^2} - 1 - t^2 = \\frac{t^4}{2} + \\frac{t^6}{6} + \\cdots
$$

最终答案：
$$
\\boxed{\\frac{1}{10}}
$$`

describe('renderMarkdown 数学公式', () => {
  it('渲染 $$...$$、\\[...\\] 块级公式与 $...$ 行内公式', () => {
    const html = renderMarkdown(EXAMPLE)
    expect(html).toContain('class="md-math md-math-block"')
    expect(html).toContain('class="md-math md-math-inline"')
    expect(html).toContain('katex')
    expect(html).not.toContain('$$')
    expect(html).toContain('menclose')
    // 公式内下划线 / 上标不被 Markdown 强调规则破坏
    const inline = renderMarkdown('对 $ e^{t^2} - 1 - t^2 $ 展开')
    expect(inline).not.toContain('<em>')
  })

  it('支持 \\(...\\) 行内公式', () => {
    const html = renderMarkdown('答案是 \\(\\frac{1}{10}\\) 。')
    expect(html).toContain('class="md-math md-math-inline"')
    expect(html).toContain('katex')
  })

  it('货币符号不被误判为行内公式', () => {
    const html = renderMarkdown('花费 $5 and $10 共 $15。')
    expect(html).not.toContain('md-math')
    expect(html).toContain('$5 and $10')
  })

  it('代码块与行内代码中的 $ 保持原样', () => {
    const html = renderMarkdown('```\n$\\frac{1}{2}$\n```\n\n行内 `$x^2$` 示例')
    expect(html).not.toContain('md-math')
    expect(html).toContain('$\\frac{1}{2}$')
    expect(html).toContain('$x^2$')
  })

  it('非法公式回退为转义文本，不注入 HTML', () => {
    const html = renderMarkdown('$\\notacommand{x}$')
    expect(html).toContain('md-math-fallback')
    expect(html).toContain('notacommand')
    const script = renderMarkdown('$<script>alert(1)</script>$')
    expect(script).not.toContain('<script>')
    expect(script).toContain('md-math')
    expect(renderMarkdown('$$\\frac{1}{')).toContain('md-math-fallback')
    expect(renderMarkdown('化简 $2x$ 即可')).toContain('md-math-inline')
  })
})

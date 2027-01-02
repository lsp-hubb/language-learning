// 浮动卡片定位：自动查词卡片与「原词 + 原型词」选择面板共用同一套贴边 / 翻上 / 贴顶逻辑。
// 基准点 (baseX, baseY) 是选词或批注的左上角 / 底角；返回相对视口的固定定位坐标。
const GAP = 8
const MARGIN = 16
const DEFAULT_MAX_WIDTH = 360
const DEFAULT_EST_HEIGHT = 200

// 估算高度用于首帧（元素尚未渲染，拿不到真实尺寸）；传 height 时用真实高度精算。
export function computeFloatingPos(
  baseX,
  baseY,
  {
    width = 0,
    height = 0,
    maxWidth = DEFAULT_MAX_WIDTH,
    estHeight = DEFAULT_EST_HEIGHT,
    // 翻到上方时额外让出的锚点行高度：基准点通常是鼠标位置或标注元素底边，
    // 只留 GAP 会让卡片底边压住被标注单词所在的那一行
    anchorPad = 0,
  } = {},
) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = width > 0 ? Math.min(width, vw - MARGIN * 2) : Math.min(maxWidth, vw - MARGIN * 2)
  const h = height > 0 ? height : estHeight

  // 水平：尽量让卡片左边缘对齐基准点，右溢出则贴右，再保证不贴左越界
  let x = baseX
  if (x + w > vw - MARGIN) x = vw - MARGIN - w
  if (x < MARGIN) x = MARGIN

  // 垂直：下方放得下就放下方；否则一律翻到上方（贴底选词时绝不留在下方被裁切）。
  // 上方也放不下时贴顶显示，并保持「在选区上方」的箭头方向，不再回退到下方。
  const spaceBelow = vh - MARGIN - (baseY + GAP)
  let y
  let placeAbove
  if (h <= spaceBelow) {
    y = baseY + GAP
    placeAbove = false
  } else {
    placeAbove = true
    y = Math.max(MARGIN, baseY - anchorPad - h - GAP)
    // 仅当卡片连「贴顶」都放不下（h > vh - MARGIN*2）时，才受视口高度限制
    if (y + h > vh - MARGIN) y = Math.max(MARGIN, vh - MARGIN - h)
  }

  return { x, y, placeAbove }
}

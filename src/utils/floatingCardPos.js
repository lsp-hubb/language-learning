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
  { width = 0, height = 0, maxWidth = DEFAULT_MAX_WIDTH, estHeight = DEFAULT_EST_HEIGHT } = {},
) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = width > 0 ? Math.min(width, vw - MARGIN * 2) : Math.min(maxWidth, vw - MARGIN * 2)
  const h = height > 0 ? height : estHeight

  // 水平：尽量让卡片左边缘对齐基准点，右溢出则贴右，再保证不贴左越界
  let x = baseX
  if (x + w > vw - MARGIN) x = vw - MARGIN - w
  if (x < MARGIN) x = MARGIN

  // 垂直：优先放下方；下方放不下则翻到上方；上下都放不下则强制贴顶
  let y = baseY + GAP
  let placeAbove = false
  if (y + h > vh - MARGIN) {
    placeAbove = true
    y = baseY - h - GAP
  }
  if (y < MARGIN) {
    placeAbove = false
    y = MARGIN
  }

  return { x, y, placeAbove }
}

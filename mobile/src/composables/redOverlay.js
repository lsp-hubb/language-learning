import { computed, watch, nextTick } from 'vue'
import {
  redOverlayEl, redOverlayWidth, redOverlayHeight, redRenderTick,
  readerArticle, fontSize, fontKey, activeTab, view,
} from './state.js'
import { articleStrokes, articleAnnotations, effectiveFavorites } from './readerAnnotations.js'

// ===== 正文红线 SVG 覆盖层（与网页 RedLineOverlay.vue 同款：细密 cos 波浪 + 半透明红底）=====
// 笔迹以文本区间锚点 t={pIdx,start,end} 存储，pIdx 含标题(+1)，故 .para 下标 = pIdx - 1
// （与 data.js indexStrokes 一致）。SVG 绝对定位在滚动容器 .reader-scroll 内 top:0，
// 随内容一起滚动，坐标以 SVG 自身 getBoundingClientRect() 为基准，滚动不影响对齐。
export const RED_WAVY_AMP = 2
export const RED_WAVY_WAVELEN = 12
export const RED_WAVY_COLOR = '#e06c75'
export const RED_WAVY_BG = 'rgba(224, 108, 117, 0.15)'
const RED_LINE_GAP = 5
let redResizeObserver = null

function redTextLineGeoms(t) {
  const c = redOverlayEl.value
  if (!t || !c || t.start == null || t.end == null) return []
  const container = c.parentElement
  const block = container?.querySelectorAll('.para')[t.pIdx - 1]
  if (!block) return []
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false)
  let node, nodeStart = 0, startNode, startOff, endNode, endOff
  while ((node = walker.nextNode())) {
    const len = node.nodeValue.length
    if (!len) continue
    if (!startNode && t.start >= nodeStart && t.start <= nodeStart + len) {
      startNode = node
      startOff = t.start - nodeStart
    }
    if (t.end >= nodeStart && t.end <= nodeStart + len) {
      endNode = node
      endOff = t.end - nodeStart
      break
    }
    nodeStart += len
  }
  if (!startNode || !endNode) return []
  const r = document.createRange()
  try {
    r.setStart(startNode, startOff)
    r.setEnd(endNode, endOff)
  } catch {
    return []
  }
  const rects = Array.from(r.getClientRects()).filter((x) => x.width >= 0.5 && x.height >= 0.5)
  if (!rects.length) return []
  // 批注 / 高亮把同一视觉行切成多个 span，按行 top 归组合并碎片避免红线被切断；
  // 桌面导入的红线区间在手机窄屏会折成多个视觉行，必须逐行返回，不能只取首行，
  // 否则跨行后的红线直接丢失（高亮 / 下划线是内联 span，浏览器自动逐行续画，无此问题）。
  const groups = []
  for (const rect of rects) {
    const g = groups.find((x) => Math.abs(x.top - rect.top) <= 3)
    if (g) {
      g.left = Math.min(g.left, rect.left)
      g.right = Math.max(g.right, rect.right)
      g.bottom = Math.max(g.bottom, rect.bottom)
      g.height = Math.max(g.height, rect.height)
    } else {
      groups.push({ top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom, height: rect.height })
    }
  }
  groups.sort((a, b) => a.top - b.top)
  const cr = c.getBoundingClientRect()
  return groups.map((g) => ({
    x1: g.left - cr.left,
    x2: g.right - cr.left,
    y: g.bottom - cr.top + RED_LINE_GAP,
    h: g.height,
  }))
}

export const renderedRedLines = computed(() => {
  redRenderTick.value // 布局变化时强制按当前 DOM 重新量取
  if (!redOverlayEl.value) return []
  const items = []
  for (const rec of articleStrokes.value) {
    for (let i = 0; i < (rec.strokes || []).length; i++) {
      const s = rec.strokes[i]
      const geoms = s.t ? redTextLineGeoms(s.t) : []
      for (let li = 0; li < geoms.length; li++) {
        const g = geoms[li]
        const xFrom = Math.min(g.x1, g.x2)
        const xTo = Math.max(g.x1, g.x2)
        if (xTo - xFrom < 1) continue
        let d = ''
        for (let x = xFrom; x <= xTo; x++) {
          const y = g.y + RED_WAVY_AMP * Math.cos((2 * Math.PI * (x - xFrom)) / RED_WAVY_WAVELEN)
          d += (d ? ' L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1)
        }
        const lineH = g.h || 24
        const bottom = g.y - RED_LINE_GAP
        items.push({
          key: `${rec.articleId}-${i}-${s.t.pIdx}-${s.t.start}-l${li}`,
          d,
          bgX: xFrom - 2,
          bgY: bottom - lineH,
          bgW: xTo - xFrom + 4,
          bgH: lineH,
        })
      }
    }
  }
  return items
})

export function refreshRedOverlay() {
  const c = redOverlayEl.value
  const container = c?.parentElement
  if (!c || !container) return
  // 用 clientWidth（不含滚动条）避免覆盖层比内容宽触发横向滚动条
  redOverlayWidth.value = container.clientWidth
  let bottom = 0
  for (const el of container.querySelectorAll('.para')) {
    bottom = Math.max(bottom, el.offsetTop + el.offsetHeight)
  }
  const padBottom = parseFloat(getComputedStyle(container).paddingBottom) || 0
  redOverlayHeight.value = Math.max(container.clientHeight, Math.ceil(bottom + padBottom))
  redRenderTick.value++
}

export function bindRedResizeObserver() {
  const container = redOverlayEl.value?.parentElement
  if (!container) return
  if (redResizeObserver) redResizeObserver.disconnect()
  redResizeObserver = new ResizeObserver(() => refreshRedOverlay())
  redResizeObserver.observe(container)
  for (const el of container.querySelectorAll('.para')) redResizeObserver.observe(el)
}

export function disposeRedOverlay() {
  if (redResizeObserver) redResizeObserver.disconnect()
  redResizeObserver = null
}

// 文章 / 字号 / 字体 / 标签 / 批注 / 收藏加粗切换后重算覆盖层尺寸与逐行矩形；
// 批注与收藏加粗会改变折行位置，故同样纳入监听，避免红线跨行后与新行错位
watch([readerArticle, fontSize, fontKey, activeTab, view, articleStrokes, articleAnnotations, effectiveFavorites], async () => {
  await nextTick()
  refreshRedOverlay()
  bindRedResizeObserver()
})

<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted, inject } from 'vue'
import { fetchCanvasStrokes, saveCanvasStrokes, sendCanvasStrokesBeacon } from '@/api'
import { createStrokeWriter, mergeLoadedStrokes } from '@/utils/strokePersist'
import { notifyError } from '@/utils/feedback'

// 红色标记覆盖层：不再使用 <canvas> 位图，改为 SVG 覆盖层渲染。
// 笔迹数据（strokes）、文本锚点 t、即时入库与加载清洗全部沿用原逻辑；
// 删除方式由「拖拽框选」改为：鼠标悬停波浪线后按 1 直接整组删除。
const props = defineProps({
  drawMode: Boolean,
  // 划词自动加线：开启后正文划词松手即调用 applySelectionLines，无需按 r
  autoAddLine: Boolean,
  // 兼容上层传参；样式固定 RED_WAVY_COLOR，不再读取该颜色
  color: { type: String, default: '#f08200' },
  articleId: { type: String, default: '' },
  // ArticlePage 正文/批注/滚动恢复全部落地后递增，用于重算覆盖层尺寸与段落锚点
  contentReadyTick: { type: Number, default: 0 },
})

// 统一删除仲裁（ArticlePage provide）：数字 1/2 与 Delete/Backspace 已移除，删红线改用 q 键
const deleteArbiter = inject('deleteArbiter', null)

const overlayEl = ref(null) // SVG 覆盖层，坐标量取与命中都以它为基准
const overlayWidth = ref(0)
const overlayHeight = ref(0)
const hoveredGroupId = ref(null) // 当前鼠标悬停的红线组，按 1 直接删除
const renderTick = ref(0) // 布局变化后强制按当前 DOM 重新量取笔迹几何
const strokes = ref([])

const WAVY_AMP = 2 // 细密波浪，接近 CSS `underline wavy`
const WAVY_WAVELEN = 12
const RED_WAVY_COLOR = '#e06c75'
const RED_WAVY_BG = 'rgba(224, 108, 117, 0.15)'
const LINE_GAP = 5 // 波浪中心相对文字行盒底部的距离（px）
const TOL_X = 4 // 完全重合的横向容差（px）
const TOL_Y = 5 // 同一行的纵向容差（px）

let _resizeObserver = null
let _observedBody = null // 当前被观察的 .reader-body，切换文章后 DOM 会换新
let _saveErrorShown = false // 保存失败提示去重，避免重试期间反复弹窗
let _loadToken = 0 // 加载序号：丢弃过期的异步加载结果
let _switchSeq = 0 // 切换序号：连续跳转时只有最新一轮能收尾
let _switching = false
let _loading = false // 笔迹加载在途：期间不整幅覆盖写库，避免抹掉服务端已有笔迹
let _suppressedCommit = false // 切换 / 加载窗口内发生的笔迹变更，收尾时补一次入库
let _loadFailed = false // 加载失败时不写库，避免整幅覆盖抹掉服务端已有笔迹
let _loadFailureNotified = false // 加载失败提示去重
let _disposed = false // 组件已卸载：所有在途异步回调立即退出

// 即时入库（无防抖）：每加一组 / 删一组 / 清空都立刻写库。
// 后端是整幅快照覆盖，写入器负责串行化，避免旧请求后到把新笔迹抹掉；
// commit 时冻结 articleId，文章切换后在途请求不会串写到新文章。
const strokeWriter = createStrokeWriter({
  save: async (articleId, data) => {
    await saveCanvasStrokes(articleId, data)
    _saveErrorShown = false
  },
  onError: (err) => {
    console.error('保存画布笔迹失败:', err)
    if (!_saveErrorShown) {
      _saveErrorShown = true
      notifyError('画布笔迹保存失败，请检查网络后重试（笔迹仍保留在当前页面）')
    }
  },
})

// 当前只保留「选中加线」：必须有 origin:'selection' 与文本区间锚点 t。
// 历史手绘 / 像素锚点笔迹加载时直接丢弃，不再渲染、不再兼容。
function isCurrentStroke(s) {
  return !!(
    s &&
    s.origin === 'selection' &&
    s.groupId &&
    s.type === 'double' &&
    s.style === 'redWavyBg' &&
    s.t &&
    Number.isInteger(s.t.pIdx) &&
    Number.isFinite(s.t.start) &&
    Number.isFinite(s.t.end)
  )
}

function _commitStrokes() {
  if (_disposed) return
  // 切文章（正文替换中）或笔迹加载在途时不整幅覆盖写库：
  // 记一个标记，等窗口结束、加载结果与本地新笔迹合并后按最终状态补一次入库。
  if (_switching || _loading) {
    _suppressedCommit = true
    return
  }
  if (_loadFailed) {
    // 加载失败时本页笔迹不完整，整幅覆盖会抹掉服务端已有笔迹，只提示不写库
    if (!_loadFailureNotified) {
      _loadFailureNotified = true
      notifyError('画布加载未成功，暂不写入以免覆盖已有笔迹，请刷新页面后重试')
    }
    return
  }
  strokeWriter.commit(props.articleId, strokes.value)
}

// 窗口结束后的补偿提交：只提交「已合并加载结果」的最终快照
function _flushSuppressedCommit() {
  if (_disposed || _switching || _loading || _loadFailed || !_suppressedCommit) return
  _suppressedCommit = false
  strokeWriter.commit(props.articleId, strokes.value)
}

// 加载恢复成功后解除写入保护（例如用户切到别篇文章再切回来）
function _clearLoadFailure() {
  _loadFailed = false
  _loadFailureNotified = false
}

// 页面隐藏 / 关闭兜底：把尚未确认落库的最新快照交给浏览器投递
function _beaconPendingStrokes() {
  const pending = strokeWriter.pending()
  if (pending) sendCanvasStrokesBeacon(pending.articleId, pending.strokes)
}

// 观察容器和正文内容：.reader-content 是固定视口，文章变长只改 .reader-body 的高度，
// 只观察容器会漏掉「切文章 / 批注渲染 / 字号变化」导致的尺寸与锚点变化。
function _bindResizeObserver() {
  const c = overlayEl.value
  if (!c || _disposed) return
  const container = c.closest('.reader-content')
  if (!container) return
  const body = container.querySelector('.reader-body')
  if (_resizeObserver && _observedBody === body) return
  if (_resizeObserver) _resizeObserver.disconnect()
  _resizeObserver = new ResizeObserver(() => {
    if (props.drawMode && !_disposed) { _initOverlay(); _redrawAll() }
  })
  _resizeObserver.observe(container)
  if (body) _resizeObserver.observe(body)
  _observedBody = body || null
}

// 正文稳定后重算覆盖层尺寸并按新文章段落锚点重绘
function _relayout() {
  if (_disposed || !props.drawMode || !overlayEl.value) return
  _initOverlay()
  _redrawAll()
  _bindResizeObserver()
}

watch(
  () => props.drawMode,
  async (val) => {
    await nextTick()
    if (_disposed) return
    if (val) {
      // 组件可能是随 v-if="article" 重建的新实例（书签跳到未缓存文章），
      // 走 immediate 分支，需自己初始化并加载该文章笔迹。
      // 重新初始化时内存里可能还留着上次开启的同一批笔迹：先清空再以服务端为准，
      // 否则 _loadStrokes() 合并旧 + 新会得到重复线，半透明红底逐次叠加越来越深。
      strokes.value = []
      _initOverlay()
      await _loadStrokes()
      _bindResizeObserver()
    } else {
      // 每笔已即时入库，只需等待在途写入结束
      await strokeWriter.flush()
      _beaconPendingStrokes()
      if (_resizeObserver) {
        _resizeObserver.disconnect()
        _resizeObserver = null
        _observedBody = null
      }
    }
  },
  { immediate: true },
)

// ArticlePage 正文 / 批注 / 滚动恢复都落地后递增：此刻 _initOverlay 才能拿到
// 正确的 scrollHeight 与 .para-block，笔迹锚点才不会串段或错位。
watch(() => props.contentReadyTick, async () => {
  if (!props.drawMode || _disposed) return
  await nextTick()
  if (!props.drawMode || _disposed || !overlayEl.value) return
  _relayout()
}, { immediate: true })

function _initOverlay() {
  const c = overlayEl.value
  if (!c) return
  const container = c.closest('.reader-content')
  if (!container) return
  // 用 clientWidth（不含滚动条）而非 getBoundingClientRect().width（含滚动条），
  // 否则正文出现纵向滚动条后覆盖层比内容宽约 15px，触发横向滚动条
  overlayWidth.value = container.clientWidth
  // 不能用 container.scrollHeight 当自身高度：本 SVG 绝对定位在容器内，
  // scrollHeight 会把它自己算进去，每次重算都比真实内容高一截（padding-bottom），
  // 反复重排后正文底部堆积出大片空白。改量流式内容的真实底边（相对容器 padding box，
  // 与 SVG top:0 同基准），再加回 padding-bottom，与覆盖层自身无关。
  let bottom = 0
  for (const el of container.querySelectorAll('.reader-title-row, .reader-body')) {
    bottom = Math.max(bottom, el.offsetTop + el.offsetHeight)
  }
  const padBottom = parseFloat(getComputedStyle(container).paddingBottom) || 0
  overlayHeight.value = Math.max(container.clientHeight, Math.ceil(bottom + padBottom))
}

// 切换文章（含书签跳转）：用序号串行化，连续跳转 A→B→C 时只有 C 能重置状态并收尾。
// 旧文章笔迹已逐笔入库，写入器又冻结了旧 articleId，不会串写。
watch(() => props.articleId, async () => {
  const seq = ++_switchSeq
  _switching = true
  _suppressedCommit = false
  _loadFailed = false
  _loadToken++
  try {
    // 旧文章的在途写入必须真正结束，再清空内存
    await strokeWriter.flush()
    if (_disposed || seq !== _switchSeq) return
    strokes.value = []
    if (!props.drawMode) return
    // SVG 带 :key="articleId"，切文章会重建 DOM，需等下一帧
    await nextTick()
    if (_disposed || seq !== _switchSeq || !props.drawMode) return
    _initOverlay()
    await _loadStrokes()
    if (_disposed || seq !== _switchSeq) return
    _relayout()
  } finally {
    // 只有最新一轮能复位并补提交，避免旧回调把 _switching 提前放开
    if (seq === _switchSeq) {
      _switching = false
      _flushSuppressedCommit()
    }
  }
})

async function _loadStrokes() {
  const articleId = props.articleId
  const token = ++_loadToken
  _loading = true
  let loaded = []
  let ok = false
  try {
    // 一次自动重试：书签跳转时后端偶发抖动不该让用户丢标记
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      try {
        const res = await fetchCanvasStrokes(articleId)
        loaded = Array.isArray(res.data) ? res.data : []
        ok = true
      } catch (e) {
        if (attempt === 1) console.error('加载画布笔迹失败，回退 localStorage:', e)
      }
    }
    if (!ok) {
      try {
        const saved = localStorage.getItem(`_canvas_strokes_${articleId}`)
        if (saved) loaded = JSON.parse(saved)
      } catch {}
    }
    // 期间又切了文章 / 组件已卸载：丢弃过期结果，避免把旧文章笔迹画到新文章上
    if (_disposed || token !== _loadToken || articleId !== props.articleId) return
    if (!ok && !loaded.length) {
      // 加载失败时不能用空数组整幅覆盖服务端已有笔迹
      _loadFailed = true
      _loadFailureNotified = false
      notifyError('画布笔迹加载失败，已暂停写入以免覆盖已有笔迹，请刷新重试')
      return
    }
    _clearLoadFailure()
    // 旧格式笔迹直接丢弃；同组同文本区间的历史重复线也去重，避免半透明红底叠加变深。
    // 有丢弃 / 去重时标记补偿提交，finally 里把清理后的快照覆盖入库。
    const seen = new Set()
    const cleaned = []
    for (const s of loaded) {
      if (!isCurrentStroke(s)) continue
      const key = `${s.groupId}|${s.t.pIdx}|${s.t.start}|${s.t.end}`
      if (seen.has(key)) continue
      seen.add(key)
      cleaned.push(s)
    }
    if (cleaned.length !== loaded.length) _suppressedCommit = true
    // 加载在途期间用户可能已加出新笔迹，合并而不是覆盖，避免丢失
    strokes.value = mergeLoadedStrokes(cleaned, strokes.value)
    _redrawAll()
  } finally {
    // 只解除「本次加载」标志：连续加载时旧回调不得提前放开窗口
    if (token === _loadToken) _loading = false
    _flushSuppressedCommit()
  }
}

// ===== 段落列表：文本区间锚点按段落序号 + 段内字符起止定位 =====
function _blocks() {
  const container = overlayEl.value?.closest('.reader-content')
  if (!container) return []
  return Array.from(container.querySelectorAll('.reader-title, .para-block'))
}
// 文本测量根：.para-block 只取正文段落 .article-para，排除段下中文翻译区 .para-translation
// （翻译区仅阅读、不参与红线锚点 / 选区加线）；.reader-title 等无 .article-para 的块取块自身。
function _textRoot(block) {
  return block?.querySelector?.('.article-para') || block
}
// ===== 文本区间锚点：像批注一样按「段落 + 字符起止」记忆位置 =====
// 每次渲染用 Range 重新量出该行矩形，字号 / 换行 / 侧栏变化都能跟随；不再保留像素锚点。
function _offsetInBlock(block, node, offset) {
  const root = _textRoot(block)
  if (!root || (!root.contains(node) && root !== node)) return null
  const pre = document.createRange()
  pre.selectNodeContents(root)
  try {
    pre.setEnd(node, offset)
    return pre.toString().length
  } catch {
    return null
  }
}
// 选区逐字符量矩形，得到每字符在段落纯文本中的起止与屏幕位置
function _selectionCharRects(range, blocks, cr) {
  const chars = []
  // 超长选区跳过逐字符测量，避免卡顿
  if (range.toString().length > 2000) return chars
  for (let pIdx = 0; pIdx < blocks.length; pIdx++) {
    const block = blocks[pIdx]
    const root = _textRoot(block)
    if (!root || !range.intersectsNode(root)) continue
    const total = root.textContent.length
    let s = 0
    let e = total
    if (root === range.startContainer || root.contains(range.startContainer)) {
      const v = _offsetInBlock(block, range.startContainer, range.startOffset)
      if (v != null) s = v
    }
    if (root === range.endContainer || root.contains(range.endContainer)) {
      const v = _offsetInBlock(block, range.endContainer, range.endOffset)
      if (v != null) e = v
    }
    if (e <= s) continue
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false)
    const charRange = document.createRange()
    let node
    let nodeStart = 0
    while ((node = walker.nextNode())) {
      const len = node.nodeValue.length
      const from = Math.max(0, s - nodeStart)
      const to = Math.min(len, e - nodeStart)
      if (to > from) {
        for (let i = from; i < to; i++) {
          charRange.setStart(node, i)
          charRange.setEnd(node, i + 1)
          const r = charRange.getBoundingClientRect()
          if (r.width < 0.5 || r.height < 0.5) continue
          chars.push({
            pIdx, start: nodeStart + i, end: nodeStart + i + 1,
            top: r.top - cr.top, bottom: r.bottom - cr.top,
            left: r.left - cr.left, right: r.right - cr.left,
          })
        }
      }
      nodeStart += len
    }
  }
  return chars
}
// 按视觉行聚合字符（top 3px 内视为同一行），与 collectSelectionLines 的行拆分保持一致
function _groupCharRects(chars) {
  const groups = []
  for (const c of chars) {
    let g = groups.find((x) => x.pIdx === c.pIdx && Math.abs(x.top - c.top) <= 3)
    if (!g) {
      g = { pIdx: c.pIdx, top: c.top, start: c.start, end: c.end, x1: c.left, x2: c.right, y: c.bottom }
      groups.push(g)
    } else {
      g.start = Math.min(g.start, c.start)
      g.end = Math.max(g.end, c.end)
      g.x1 = Math.min(g.x1, c.left)
      g.x2 = Math.max(g.x2, c.right)
      g.y = Math.max(g.y, c.bottom)
    }
  }
  return groups
}
// 文本区间 → 当前布局下的行矩形；字号变大折行时取文本顺序的首行
function _textLineGeom(t) {
  const c = overlayEl.value
  if (!t || !c || t.start == null || t.end == null) return null
  const block = _blocks()[t.pIdx]
  if (!block) return null
  const walker = document.createTreeWalker(_textRoot(block), NodeFilter.SHOW_TEXT, null, false)
  let node
  let nodeStart = 0
  let startNode
  let startOff
  let endNode
  let endOff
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
  if (!startNode || !endNode) return null
  const r = document.createRange()
  try {
    r.setStart(startNode, startOff)
    r.setEnd(endNode, endOff)
  } catch {
    return null
  }
  const rects = Array.from(r.getClientRects()).filter((x) => x.width >= 0.5 && x.height >= 0.5)
  if (!rects.length) return null
  // 高亮 / 批注会把同一视觉行切成多个 span，Range 会返回多个碎片矩形。
  // 按行 top 归组，只取文本顺序首行（保持字号变化折行时的旧行为），
  // 再把该行所有碎片合并成一条连续区间，避免红线画到高亮处就被切断。
  const firstTop = rects[0].top
  const lineRects = rects.filter((x) => Math.abs(x.top - firstTop) <= 3)
  const x1 = Math.min(...lineRects.map((x) => x.left))
  const x2 = Math.max(...lineRects.map((x) => x.right))
  const bottom = Math.max(...lineRects.map((x) => x.bottom))
  const lineH = Math.max(...lineRects.map((x) => x.height))
  const cr = c.getBoundingClientRect()
  return {
    x1: x1 - cr.left,
    x2: x2 - cr.left,
    y: bottom - cr.top + LINE_GAP,
    h: lineH,
  }
}
// 笔迹显示坐标只按文本区间锚点重算；无 t 的旧格式笔迹已在加载时丢弃，这里直接跳过。
function _strokeGeom(s) {
  const tg = s.t ? _textLineGeom(s.t) : null
  if (!tg) return null
  return { x1: tg.x1, y1: tg.y, x2: tg.x2, y2: tg.y, h: tg.h }
}

// 波浪线用 SVG path 复刻原 canvas 的 cos 采样（振幅 2、波长 12、步长 1px），
// 红底 rect 覆盖整行文字行盒并左右各外扩 2px，与原 fillRect 视觉一致。
const renderedStrokes = computed(() => {
  renderTick.value // 布局变化时强制按当前 DOM 重新量取
  if (!overlayEl.value) return []
  const items = []
  for (let i = 0; i < strokes.value.length; i++) {
    const s = strokes.value[i]
    const g = _strokeGeom(s)
    if (!g) continue
    const xFrom = Math.min(g.x1, g.x2)
    const xTo = Math.max(g.x1, g.x2)
    if (xTo - xFrom < 1) continue
    let d = ''
    for (let x = xFrom; x <= xTo; x++) {
      const y = g.y1 + WAVY_AMP * Math.cos((2 * Math.PI * (x - xFrom)) / WAVY_WAVELEN)
      d += (d ? ' L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1)
    }
    const lineH = g.h || 24
    const bottom = g.y1 - LINE_GAP
    items.push({
      key: `${s.groupId || 'g'}-${i}-${s.t?.pIdx ?? ''}-${s.t?.start ?? ''}`,
      groupId: s.groupId,
      d,
      bgX: xFrom - 2,
      bgY: bottom - lineH,
      bgW: xTo - xFrom + 4,
      bgH: lineH,
    })
  }
  return items
})

// 同一视觉行的半透明红底先取并集再画：历史数据里若已有重合红线组，
// 也不会把 rgba(224,108,117,0.15) 叠成深色；波浪线仍逐组绘制以保留悬停删除命中。
const mergedBgRects = computed(() => {
  const bands = []
  for (const item of renderedStrokes.value) {
    let band = bands.find((b) => Math.abs(b.y - item.bgY) <= 3)
    if (!band) {
      band = { y: item.bgY, bottom: item.bgY + item.bgH, spans: [] }
      bands.push(band)
    }
    band.y = Math.min(band.y, item.bgY)
    band.bottom = Math.max(band.bottom, item.bgY + item.bgH)
    band.spans.push([item.bgX, item.bgX + item.bgW])
  }
  const out = []
  for (const band of bands) {
    const spans = band.spans.sort((a, b) => a[0] - b[0])
    let [x1, x2] = spans[0]
    for (let i = 1; i < spans.length; i++) {
      const [s, e] = spans[i]
      if (s <= x2 + 1) x2 = Math.max(x2, e)
      else {
        out.push({ key: `bg-${out.length}`, x: x1, y: band.y, width: x2 - x1, height: band.bottom - band.y })
        x1 = s
        x2 = e
      }
    }
    out.push({ key: `bg-${out.length}`, x: x1, y: band.y, width: x2 - x1, height: band.bottom - band.y })
  }
  return out
})

// 布局 / 笔迹变化后触发重新量取；strokes 本身是响应式，computed 会自动追踪其变化
function _redrawAll() {
  renderTick.value++
}

// ===== 删除当前悬停的红线组（不动批注数据），由 ArticlePage 的 q 键仲裁调用 =====
function deleteGroup(groupId) {
  if (_switching || _disposed || !groupId) return
  const before = strokes.value.length
  strokes.value = strokes.value.filter((s) => s.groupId !== groupId)
  if (strokes.value.length === before) return
  hoveredGroupId.value = null // 该组已消失，避免连按误删别组
  _redrawAll()
  _commitStrokes() // 删一组立即入库
}

// ===== 选中文本 → 按数字键 2 在该行文字下方加线 =====
// 选中本身不产生任何副作用；按 2 后才按选区矩形逐行生成
// 红色细密波浪线 + 红色半透明背景（参考 下划线.html 的 .wavy-bg）；每笔只记
// 文本区间锚点 t={pIdx,start,end}，不再保留像素 / 手绘锚点，也不兼容旧格式。
// 正文被 .annotated / <mark> 切成多个 span，getClientRects() 会返回碎片，
// 需按所在段落 + 行 top 合并后逐行处理；选区允许跨段落。
// 返回 { lines, cr, blockRects }，供 applySelectionLines() 做重合判断与落库。
function collectSelectionLines() {
  const c = overlayEl.value
  if (!props.drawMode || !c) return null
  const sel = window.getSelection?.()
  if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) return null
  const range = sel.getRangeAt(0)
  const root = range.commonAncestorContainer
  const rootEl = root?.nodeType === 1 ? root : root?.parentElement
  if (!rootEl?.closest('.reader-content') || rootEl.closest('.side-panel, .note-root')) return
  // 段下中文翻译区仅阅读：选区起止 / 公共祖先落在翻译区内时不参与红线加线（r 键 / 自动加线）
  const inTranslation = (n) => {
    const el = n?.nodeType === 1 ? n : n?.parentElement
    return !!(el?.closest?.('.para-translation'))
  }
  if (inTranslation(range.startContainer) || inTranslation(range.endContainer)) return

  const cr = c.getBoundingClientRect()
  const blocks = _blocks()
  if (!blocks.length) return
  const blockRects = blocks.map((b) => b.getBoundingClientRect())
  // 行矩形 → 所属段落：优先取纵向覆盖该行的块，否则取 top 最近的块
  const blockIndexFor = (rect) => {
    let idx = blockRects.findIndex((r) => rect.top >= r.top - 2 && rect.bottom <= r.bottom + 2)
    if (idx < 0) {
      let best = Infinity
      blockRects.forEach((r, i) => {
        const d = Math.abs(rect.top - r.top)
        if (d < best) {
          best = d
          idx = i
        }
      })
    }
    return idx
  }

  // 先逐字符量出选区覆盖的文本区间（与批注同款锚点），再与视觉行对齐
  const textGroups = _groupCharRects(_selectionCharRects(range, blocks, cr))
  // 按段落收集、按行 top 排序，3px 内视为同一行合并（跨行选区生成多条水平线）
  const rowsByBlock = new Map()
  for (const rect of Array.from(range.getClientRects())) {
    if (rect.width < 1 || rect.height < 1) continue
    const pIdx = blockIndexFor(rect)
    if (pIdx < 0 || !blockRects[pIdx]) continue
    const top = rect.top - cr.top
    const tg = textGroups.find((g) => g.pIdx === pIdx && Math.abs(g.top - top) <= 3)
    rowsByBlock.get(pIdx) || rowsByBlock.set(pIdx, [])
    rowsByBlock.get(pIdx).push({
      pIdx,
      top,
      x1: rect.left - cr.left,
      x2: rect.right - cr.left,
      y: rect.bottom - cr.top,
      textStart: tg ? tg.start : null,
      textEnd: tg ? tg.end : null,
    })
  }
  const lines = []
  for (const rows of rowsByBlock.values()) {
    rows.sort((a, b) => a.top - b.top)
    for (const row of rows) {
      const cur = lines[lines.length - 1]
      if (cur && cur.pIdx === row.pIdx && Math.abs(row.top - cur.top) <= 3) {
        cur.x1 = Math.min(cur.x1, row.x1)
        cur.x2 = Math.max(cur.x2, row.x2)
        cur.y = Math.max(cur.y, row.y)
        if (row.textStart != null) {
          cur.textStart = cur.textStart == null ? row.textStart : Math.min(cur.textStart, row.textStart)
          cur.textEnd = cur.textEnd == null ? row.textEnd : Math.max(cur.textEnd, row.textEnd)
        }
      } else {
        lines.push({ ...row })
      }
    }
  }
  if (!lines.length) return null
  return { lines, cr, blockRects }
}

// 与已有的「选中加线」（origin:'selection'）按「组」比较：
// 同一次选区跨行产生的多条线共用一个 groupId，是一个整体，不能各自为营：
//   · 组内任意一行被重新画 / 部分重合 → 整组一起删除，再按本次选区整组重画
//   · 本次选区与某个组完全重合 → 整组删除、不添加（再次按 2 选中同一处即取消整组）；
//     完全重合优先按文本区间（pIdx + 段内起止）精确比对，跨行线条不受像素容差影响
//   · 不重合 → 直接添加一个新组
// 旧格式笔迹（无 origin / groupId / t）加载时已丢弃，不参与任何判断。
let _selectionGroupSeq = 0
function _newSelectionGroupId() {
  return `sel-${Date.now().toString(36)}-${++_selectionGroupSeq}`
}
function _groupKey(s) {
  return s.groupId
}
function applySelectionLines() {
  // 切文章窗口内正文正在替换，锚点会算错；按 2 时也必须在这里再挡一次
  if (_switching || _disposed) return
  const data = collectSelectionLines()
  if (!data) return
  const { lines, cr, blockRects } = data

  // 1) 逐行计算几何，并找出与该行重合的已有选中线
  const rows = []
  for (const line of lines) {
    const br = blockRects[line.pIdx]
    if (!br || line.textStart == null) continue // 无文本锚点不再回退像素定位，直接跳过该行
    const left = br.left - cr.left
    const top = br.top - cr.top
    const width = br.width || 1
    const x1 = line.x1
    const x2 = line.x2
    if (x2 - x1 < 1) continue
    const y = line.y + LINE_GAP

    const geomOf = (s) => {
      const tg = s.t ? _textLineGeom(s.t) : null
      return tg ? { x1: tg.x1, x2: tg.x2, y: tg.y } : null
    }
    const overlapping = strokes.value.filter((s) => {
      if (s.origin !== 'selection' || !s.t || s.t.pIdx !== line.pIdx) return false
      const g = geomOf(s)
      if (!g || Math.abs(g.y - y) > TOL_Y) return false
      return Math.max(g.x1, x1) < Math.min(g.x2, x2) - 1
    })
    const exact = overlapping.find((s) => {
      const g = geomOf(s)
      return g && Math.abs(g.x1 - x1) <= TOL_X && Math.abs(g.x2 - x2) <= TOL_X
    })
    rows.push({ line, left, top, width, x1, x2, y, overlapping, exact })
  }
  if (!rows.length) return

  // 2) 触及的组整组删除：组内未被本次选区直接重合的行也一起变动
  const touched = new Set()
  for (const r of rows) for (const s of r.overlapping) touched.add(_groupKey(s))
  const toRemove = new Set()
  for (const key of touched) {
    for (const s of strokes.value) if (_groupKey(s) === key) toRemove.add(s)
  }

  // 3) 整组完全重合 → 取消。优先按文本区间精确比对：跨行选区每行都有 t 锚点，
  //    几何 x/y 容差会因逐字符矩形与行盒的微小差异漏判，导致「再次按 2 却重画」。
  const intervalKey = (t) =>
    t && t.start != null && t.end != null ? `${t.pIdx}:${t.start}:${t.end}` : null
  const selectedKeys = rows.map((r) =>
    r.line.textStart != null
      ? intervalKey({ pIdx: r.line.pIdx, start: r.line.textStart, end: r.line.textEnd })
      : null,
  )
  let cancelKey = null
  if (selectedKeys.every(Boolean)) {
    const groups = new Map()
    for (const s of strokes.value) {
      if (s.origin !== 'selection') continue
      const key = _groupKey(s)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(s)
    }
    for (const [key, group] of groups) {
      if (group.length !== selectedKeys.length) continue
      const keys = group.map((s) => intervalKey(s.t))
      if (keys.some((k) => !k)) continue
      if ([...keys].sort().join('|') === [...selectedKeys].sort().join('|')) {
        cancelKey = key
        break
      }
    }
  }
  let cancel = cancelKey != null
  if (!cancel) {
    // 几何兜底（当前格式下不会触发）：每行都命中同一组对应线，且组内线数与本次行数一致
    const exactList = rows.map((r) => r.exact)
    if (exactList.every(Boolean) && touched.size === 1) {
      const key = [...touched][0]
      const group = strokes.value.filter((s) => _groupKey(s) === key)
      if (group.length === rows.length) cancel = true
    }
  }
  if (cancelKey != null) {
    for (const s of strokes.value) if (_groupKey(s) === cancelKey) toRemove.add(s)
  }

  if (toRemove.size) strokes.value = strokes.value.filter((s) => !toRemove.has(s))
  if (!cancel) {
    // 4) 按本次选区整组重画，全部行共用同一个 groupId
    const groupId = _newSelectionGroupId()
    for (const r of rows) {
      strokes.value.push({
        type: 'double', origin: 'selection', groupId,
        style: 'redWavyBg',
        color: RED_WAVY_COLOR,
        h: r.line.y - r.line.top, // 文字行盒高度，红底背景块用
        x1: r.x1, y1: r.y, x2: r.x2, y2: r.y,
        t: { pIdx: r.line.pIdx, start: r.line.textStart, end: r.line.textEnd },
      })
    }
  }
  _redrawAll()
  _commitStrokes() // 画一组（或取消一组）立即入库
  // 清除选区：::selection 的粉色只覆盖字形区，与红底（整行盒）几何不一致，
  // 两者叠加会视觉割裂。线已记下文本锚点，选区只是触发动作，无需保留。
  window.getSelection?.()?.removeAllRanges()
}

// 划词自动加线：开关开启后，正文内左键划词松手即自动加线，无需按 r。
// 延后一个宏任务，让 ArticleReader 的 onReaderMouseUp（正文 → 笔记高亮联动）先读完选区；
// 真正的范围过滤交给 collectSelectionLines（只认 .reader-content，排除侧栏 / 笔记面板）。
let _autoLineTimer = null
function onAutoLineMouseUp(e) {
  if (!props.autoAddLine || !props.drawMode || _disposed || _switching) return
  if (e && e.button !== 0) return
  if (e?.target?.closest?.('.para-read-btn, .para-loop-btn, .para-sentence-btn')) return
  const sel = window.getSelection?.()
  if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) return
  clearTimeout(_autoLineTimer)
  _autoLineTimer = setTimeout(() => {
    _autoLineTimer = null
    applySelectionLines()
  }, 0)
}

// ===== 供笔记英文行镜像调用：按正文坐标加 / 删红线 =====
// 笔记侧选区已换算成正文段落坐标；这里只取其第一视觉行（跨行选区截断），
// 生成与正文选中加线同格式的 stroke，仍走同一份 strokes 与写入器。
function _rangeForTextAnchor(t) {
  const block = _blocks()[t.pIdx]
  if (!block) return null
  const walker = document.createTreeWalker(_textRoot(block), NodeFilter.SHOW_TEXT, null, false)
  let node
  let nodeStart = 0
  let startNode
  let startOff
  let endNode
  let endOff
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
  if (!startNode || !endNode) return null
  const r = document.createRange()
  try {
    r.setStart(startNode, startOff)
    r.setEnd(endNode, endOff)
  } catch {
    return null
  }
  return r
}
// 文本区间 → 当前布局下的视觉行区间（top 3px 内同一行）。
// 笔记侧选区可能跨正文多个视觉行，按行拆分后整组加线，不能再只取首行。
function _textRangesByLine(t) {
  const blocks = _blocks()
  if (!blocks[t.pIdx]) return []
  const range = _rangeForTextAnchor(t)
  const cr = overlayEl.value?.getBoundingClientRect()
  if (!range || !cr) return []
  return _groupCharRects(_selectionCharRects(range, blocks, cr))
    .filter((g) => g.pIdx === t.pIdx && g.end > g.start)
    .map((g) => ({ pIdx: g.pIdx, start: g.start, end: g.end }))
}
function addRedLineRange(pos) {
  if (_switching || _disposed || !pos) return false
  const pIdx = Number(pos.paragraphIndex) + 1 // ArticlePage.paragraphs 无标题，overlay blocks 含标题
  const start = Number(pos.startOffset)
  const end = Number(pos.endOffset)
  if (!Number.isInteger(pIdx) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return false
  const lines = _textRangesByLine({ pIdx, start, end })
  if (!lines.length) return false
  const sameAnchor = (s, t) => s.t && s.t.pIdx === t.pIdx && s.t.start === t.start && s.t.end === t.end
  // 同一区间再次按 r：同组所有视觉行锚点完全一致才整组取消
  const existing = strokes.value.find((s) => {
    if (s.origin !== 'selection' || !s.groupId) return false
    const group = strokes.value.filter((x) => x.groupId === s.groupId)
    return group.length === lines.length && lines.every((t) => group.some((x) => sameAnchor(x, t)))
  })
  if (existing) {
    deleteGroup(existing.groupId)
    return true
  }
  // 与正文 applySelectionLines 一致：新选区触及已有红线组时整组删除，
  // 避免两组半透明红底在重合段叠加变深（笔记侧按 groupId 去重只铺一层，两侧会不一致）
  const hitGroups = new Set()
  for (const s of strokes.value) {
    if (!s.groupId || !s.t) continue
    if (lines.some((t) => s.t.pIdx === t.pIdx && Math.max(s.t.start, t.start) < Math.min(s.t.end, t.end))) {
      hitGroups.add(s.groupId)
    }
  }
  if (hitGroups.size) {
    strokes.value = strokes.value.filter((s) => !hitGroups.has(s.groupId))
    if (hitGroups.has(hoveredGroupId.value)) hoveredGroupId.value = null
  }
  const groupId = _newSelectionGroupId()
  for (const t of lines) {
    const geom = _textLineGeom(t)
    strokes.value.push({
      type: 'double',
      origin: 'selection',
      groupId,
      style: 'redWavyBg',
      color: RED_WAVY_COLOR,
      h: geom?.h || 24,
      x1: geom?.x1 || 0,
      y1: geom?.y || 0,
      x2: geom?.x2 || 0,
      y2: geom?.y || 0,
      t,
    })
  }
  _redrawAll()
  _commitStrokes()
  return true
}

// ===== 悬停命中 =====
// document 级 mousemove 做几何命中：不依赖 SVG 子元素 pointer-events
// （根元素 pointer-events:none 时子路径事件不可靠），也不吞正文选区 / 批注 hover。
// 命中整块红底区域（用户视觉上的标记范围），而不是只有 10px 的波浪线。
function onMouseMove(e) {
  if (!props.drawMode || _disposed || _switching) return
  const c = overlayEl.value
  if (!c) {
    if (hoveredGroupId.value) hoveredGroupId.value = null
    return
  }
  const cr = c.getBoundingClientRect()
  const x = e.clientX - cr.left
  const y = e.clientY - cr.top
  const hit = renderedStrokes.value.find(
    (item) =>
      x >= item.bgX && x <= item.bgX + item.bgW &&
      y >= item.bgY && y <= item.bgY + item.bgH,
  )
  const next = hit ? hit.groupId : null
  if (hoveredGroupId.value !== next) hoveredGroupId.value = next
}

// ===== 快捷键 =====
function onKeydown(e) {
  if (!props.drawMode) return
  const t = e.target
  if (t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA' || t?.isContentEditable) return
  // 数字键 1 / 2 已移除：删除统一走 q 键（由 ArticlePage 仲裁），
  // 加线改为 r 键；无选区时 collectSelectionLines() 直接返回。
  const key = e.key.toLowerCase()
  if (key === 'r') { applySelectionLines(); e.preventDefault() }
}
function onVisibilityHidden() {
  if (document.visibilityState === 'hidden') _beaconPendingStrokes()
}
onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('mousemove', onMouseMove, { passive: true })
  document.addEventListener('mouseup', onAutoLineMouseUp)
  window.addEventListener('pagehide', _beaconPendingStrokes)
  document.addEventListener('visibilitychange', onVisibilityHidden)
  // 注册红线删除回调：悬停命中红线时返回 true 表示本轮 q 键已消费
  if (deleteArbiter) {
    deleteArbiter.redline = () => {
      if (!props.drawMode || !hoveredGroupId.value) return false
      deleteGroup(hoveredGroupId.value)
      return true
    }
  }
})
onUnmounted(() => {
  // 先标记卸载：切文章（v-if="article"）时旧实例仍在途的 flush / 加载回调必须立即退出
  _disposed = true
  if (deleteArbiter) deleteArbiter.redline = null
  document.removeEventListener('keydown', onKeydown)
  document.removeEventListener('mousemove', onMouseMove)
  document.removeEventListener('mouseup', onAutoLineMouseUp)
  clearTimeout(_autoLineTimer)
  window.removeEventListener('pagehide', _beaconPendingStrokes)
  document.removeEventListener('visibilitychange', onVisibilityHidden)
  // 每笔已即时入库；卸载时把在途/未确认的快照交给浏览器兜底投递
  _beaconPendingStrokes()
  if (_resizeObserver) {
    _resizeObserver.disconnect()
    _resizeObserver = null
    _observedBody = null
  }
})
// 暴露给 ArticleReader：主动重绘，以及笔记侧镜像所需的红线数据与增删入口
defineExpose({ strokes, redraw: _redrawAll, addRedLineRange, deleteGroup })
</script>

<template>
  <div class="redline-container">
    <svg
      :key="articleId"
      ref="overlayEl"
      v-show="drawMode"
      class="redline-overlay"
      :width="overlayWidth"
      :height="overlayHeight"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g v-for="bg in mergedBgRects" :key="bg.key">
        <rect
          :x="bg.x"
          :y="bg.y"
          :width="bg.width"
          :height="bg.height"
          :fill="RED_WAVY_BG"
          pointer-events="none"
        />
      </g>
      <g v-for="item in renderedStrokes" :key="item.key">
        <path
          :d="item.d"
          fill="none"
          :stroke="RED_WAVY_COLOR"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          pointer-events="none"
        />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.redline-container {
  display: contents;
}
.redline-overlay {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
  z-index: 900;
  overflow: visible;
}
</style>

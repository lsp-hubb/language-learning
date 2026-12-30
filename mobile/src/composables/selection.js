import {
  view, readerScrollEl, noteSheetEl, activeTab, markedView, activeNote,
  showWordCard, showFolderDrawer, showSettings, showAudioPanel, activeMarkedNoteIndex,
  lookupTool,
} from './state.js'
import { getExpandedSelectionText } from '@shared/selectionText.js'
import { closeWordCard } from './wordCard.js'
import { onLookupToolMouseMove, onLookupToolMouseUp } from './lookupTool.js'

// ===== 长按/划选正文取词与收藏页左右滑动切换 =====
const SELECTION_SETTLE_MS = 900
const HOLD_SELECT_MS = 350
const HOLD_RELEASE_FALLBACK_MS = 1600
const SWIPE_MIN_DX = 60
const MARKED_VIEWS = ['annotations', 'vocab', 'favorites']

let selectionTimer = null
let holdReleaseFallbackTimer = null
let isTouching = false
let isMouseDown = false
let suppressSyntheticMouseUntil = 0
let lastTouchStartAt = 0
let lastTouchEndAt = 0
let holdSelectionPending = false
let holdReleaseAt = 0
let swipeStartX = 0
let swipeStartY = 0
let swipeCandidate = false
export let swipeBlocked = false // 选词 / 选区变化期间禁用滑动，避免与长按查词冲突

function clearHoldReleaseFallback() {
  clearTimeout(holdReleaseFallbackTimer)
  holdReleaseFallbackTimer = null
}
function armHoldReleaseFallback() {
  clearHoldReleaseFallback()
  holdReleaseFallbackTimer = setTimeout(() => {
    if (holdSelectionPending && !isTouching && !isMouseDown) {
      holdSelectionPending = false
      holdReleaseAt = Date.now()
      scheduleReaderSelection()
    }
  }, HOLD_RELEASE_FALLBACK_MS)
}
// 允许长按选词查词的两个区域：正文滚动区、笔记卡片弹层（重点词/正文点句弹出的英文行）
function isLookupSelectionAllowed(el) {
  if (view.value !== 'reader' || showWordCard.value || !el) return false
  return !!(readerScrollEl.value?.contains(el) ||
    (activeMarkedNoteIndex.value >= 0 && noteSheetEl.value?.contains(el)))
}
function scheduleReaderSelection() {
  if (view.value !== 'reader' || showWordCard.value) return
  if (isTouching || isMouseDown) return // 手指仍按在屏幕上 / 鼠标未松开：不弹工具，等松手离开屏幕
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return
  clearTimeout(selectionTimer)
  selectionTimer = setTimeout(commitReaderSelection, SELECTION_SETTLE_MS)
}
function commitReaderSelection() {
  if (view.value !== 'reader' || showWordCard.value) { lookupTool.value = ''; return }
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) { lookupTool.value = ''; return }
  // 仅响应正文区或笔记卡片弹层内的选中，避免输入框/其他卡片内的选区误触发
  const node = sel.getRangeAt(0).commonAncestorContainer
  const el = node.nodeType === 1 ? node : node.parentElement
  if (!isLookupSelectionAllowed(el)) { lookupTool.value = ''; return }
  // 按网页算法取词（只读，不改选区），保留原生选择柄供用户继续拖动调整
  lookupTool.value = getExpandedSelectionText() || ''
}

export function hideLookupTool() {
  lookupTool.value = ''
  clearTimeout(selectionTimer)
}
// 是否有浮层打开：有浮层时左右滑动与系统返回都先让给浮层
export function anyOverlayOpen() {
  return (
    showWordCard.value || !!activeNote.value || activeMarkedNoteIndex.value >= 0 ||
    showFolderDrawer.value || showSettings.value || showAudioPanel.value
  )
}
// 切换正文 / 重点标签时收起可能残留的弹层与选区，避免跨页留着查词卡
export function switchReaderTab(tab) {
  if (activeTab.value === tab) return
  activeTab.value = tab
  if (showWordCard.value) closeWordCard()
  hideLookupTool()
  activeNote.value = null
  activeMarkedNoteIndex.value = -1
}
function switchMarkedView(delta) {
  const idx = MARKED_VIEWS.indexOf(markedView.value)
  const next = Math.max(0, Math.min(MARKED_VIEWS.length - 1, idx + delta))
  if (next !== idx) markedView.value = MARKED_VIEWS[next]
}

// 选区变化：只标记「本次触碰在选词」禁用滑动切页并排程查词；
// 拖动过程中不改写选区（与网页一致：只在 mouseup / 手松开后补全一次），避免选区反复跳变。
export function onReaderSelection() {
  if (view.value !== 'reader' || showWordCard.value) return
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) { hideLookupTool(); return }
  // 选区发生变化（含原生选择柄拖动，安卓常不派发 touchstart）先收起小工具，稳定后重新定位
  hideLookupTool()
  if (isTouching) {
    swipeBlocked = true
    // 长按（>=350ms）期间选区已生成：标记须等真正松手后再弹
    if (Date.now() - lastTouchStartAt >= HOLD_SELECT_MS) holdSelectionPending = true
    return
  }
  // 长按触发选词、系统先发 touchend 再派发 selectionchange 时手指仍按着，不排程；
  // 已确认松手（holdReleaseAt > 0）后拖柄产生的选区变化不受此限制
  if (!holdReleaseAt && Date.now() - lastTouchStartAt >= HOLD_SELECT_MS && Date.now() - lastTouchEndAt < 400) {
    holdSelectionPending = true
    return
  }
  // 松手后拖动原生选择柄产生的新选区变化：解除长按等待，稳定后弹工具
  holdSelectionPending = false
  scheduleReaderSelection()
}
export function onReaderTouchStart(e) {
  isTouching = true
  lastTouchStartAt = Date.now()
  holdSelectionPending = false
  holdReleaseAt = 0
  clearHoldReleaseFallback()
  suppressSyntheticMouseUntil = Date.now() + 350
  hideLookupTool() // 再次触碰（点空白 / 拖柄 / 点小工具前）先收起小工具，松手稳定后再重新浮现
  swipeBlocked = false
  const t = e.touches?.length === 1 ? e.touches[0] : null
  swipeCandidate = !!(
    t && view.value === 'reader' && activeTab.value === 'marked' && !anyOverlayOpen() &&
    e.target?.closest?.('.marked-panel')
  )
  if (swipeCandidate) {
    swipeStartX = t.clientX
    swipeStartY = t.clientY
  }
}
export function onReaderTouchEnd(e) {
  isTouching = false
  lastTouchEndAt = Date.now()
  suppressSyntheticMouseUntil = Date.now() + 350
  if (swipeCandidate && !swipeBlocked && !anyOverlayOpen()) {
    const t = e.changedTouches?.[0]
    const sel = window.getSelection()
    if (t && (!sel || sel.isCollapsed || !sel.toString().trim())) {
      const dx = t.clientX - swipeStartX
      const dy = t.clientY - swipeStartY
      if (Math.abs(dx) >= SWIPE_MIN_DX && Math.abs(dx) > Math.abs(dy) * 1.5) {
        switchMarkedView(dx < 0 ? 1 : -1)
      }
    }
  }
  swipeCandidate = false
  swipeBlocked = false
  // 长按选词期间系统提前派发的 touchend 不算真正松手；短按松手才直接排程
  if (Date.now() - lastTouchStartAt >= HOLD_SELECT_MS) {
    holdSelectionPending = true
    armHoldReleaseFallback()
  } else {
    holdSelectionPending = false
    scheduleReaderSelection()
  }
}
export function onReaderMouseDown() {
  if (Date.now() < suppressSyntheticMouseUntil) return
  isMouseDown = true
  clearHoldReleaseFallback()
  hideLookupTool()
}
export function onReaderMouseUp() {
  // 长按时提前 touchend 后的 mouseup 是确认「手指真正松开」的关键信号，不能被 350ms 合成窗吞掉；
  // 短按的合成 mouseup 仍按时间窗忽略
  const holdRelease = holdSelectionPending && Date.now() - lastTouchStartAt >= HOLD_SELECT_MS
  if (!holdRelease && Date.now() < suppressSyntheticMouseUntil) return
  isMouseDown = false
  clearHoldReleaseFallback()
  if (holdSelectionPending) {
    holdSelectionPending = false
    holdReleaseAt = Date.now()
  }
  scheduleReaderSelection()
}

export function bindSelectionListeners() {
  document.addEventListener('selectionchange', onReaderSelection)
  document.addEventListener('touchstart', onReaderTouchStart)
  document.addEventListener('mousedown', onReaderMouseDown)
  document.addEventListener('touchend', onReaderTouchEnd)
  document.addEventListener('touchcancel', onReaderTouchEnd)
  document.addEventListener('mouseup', onReaderMouseUp)
  window.addEventListener('mousemove', onLookupToolMouseMove)
  window.addEventListener('mouseup', onLookupToolMouseUp)
}

export function unbindSelectionListeners() {
  document.removeEventListener('selectionchange', onReaderSelection)
  document.removeEventListener('touchstart', onReaderTouchStart)
  document.removeEventListener('mousedown', onReaderMouseDown)
  document.removeEventListener('touchend', onReaderTouchEnd)
  document.removeEventListener('touchcancel', onReaderTouchEnd)
  document.removeEventListener('mouseup', onReaderMouseUp)
  window.removeEventListener('mousemove', onLookupToolMouseMove)
  window.removeEventListener('mouseup', onLookupToolMouseUp)
  clearTimeout(selectionTimer)
  clearHoldReleaseFallback()
}

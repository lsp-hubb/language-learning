import { nextTick } from 'vue'
import {
  appEl, noteSheetEl, wordInputRef, lookupTool, lookupToolPos, savedLookupToolPos,
  clampLookupToolPos, LOOKUP_TOOL_W, LOOKUP_TOOL_H, LOOKUP_TOOL_POS_KEY,
} from './state.js'
import { getExpandedSelectionText } from '@shared/selectionText.js'
import { openWordCard } from './wordCard.js'

// ===== 常驻「查词」悬浮按钮：拖拽（坐标持久化）与点击查词 =====
const LOOKUP_DRAG_THRESHOLD = 6
let lookupDrag = null
let suppressLookupClickUntil = 0

function startLookupDrag(x, y) {
  lookupDrag = { startX: x, startY: y, left: lookupToolPos.value.left, top: lookupToolPos.value.top, moved: false }
}
function moveLookupDrag(x, y) {
  if (!lookupDrag) return false
  const dx = x - lookupDrag.startX
  const dy = y - lookupDrag.startY
  if (!lookupDrag.moved && Math.abs(dx) < LOOKUP_DRAG_THRESHOLD && Math.abs(dy) < LOOKUP_DRAG_THRESHOLD) return false
  lookupDrag.moved = true
  lookupToolPos.value = clampLookupToolPos(lookupDrag.left + dx, lookupDrag.top + dy)
  return true
}
function endLookupDrag() {
  const moved = lookupDrag?.moved
  lookupDrag = null
  if (!moved) return
  suppressLookupClickUntil = Date.now() + 400 // 吞掉拖拽尾随的合成 click
  try { localStorage.setItem(LOOKUP_TOOL_POS_KEY, JSON.stringify(lookupToolPos.value)) } catch (_) {}
}
export function onLookupToolTouchStart(e) {
  if (e.touches?.length !== 1) return
  startLookupDrag(e.touches[0].clientX, e.touches[0].clientY)
}
export function onLookupToolTouchMove(e) {
  const t = e.touches?.[0]
  if (t && moveLookupDrag(t.clientX, t.clientY)) e.preventDefault()
}
export function onLookupToolTouchEnd() { endLookupDrag() }
export function onLookupToolMouseDown(e) {
  if (e.button !== 0) return
  startLookupDrag(e.clientX, e.clientY)
}
export function onLookupToolMouseMove(e) {
  if (moveLookupDrag(e.clientX, e.clientY)) e.preventDefault()
}
export function onLookupToolMouseUp() { endLookupDrag() }

function selectionInsideNoteSheet() {
  try {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return false
    const node = sel.getRangeAt(0).commonAncestorContainer
    const el = node.nodeType === 1 ? node : node.parentElement
    return !!(noteSheetEl.value && el && noteSheetEl.value.contains(el))
  } catch (_) {
    return false
  }
}
// 点常驻「查词」按钮 → 有选中则按当前选区重新取词（用户可能刚拖过柄），回退到缓存的选中词；
// 无选中则打开手动查词卡并聚焦输入框，方便直接输入单词
export function onLookupToolClick() {
  if (Date.now() < suppressLookupClickUntil) return // 拖拽尾随的 click 不查词
  const inNoteSheet = selectionInsideNoteSheet()
  const text = getExpandedSelectionText() || lookupTool.value
  if (!text) {
    openWordCard('', inNoteSheet)
    nextTick(() => wordInputRef.value?.focus())
    return
  }
  // 从笔记卡片里查词：保留该卡片，查词卡直接叠在本页显示
  openWordCard(text, inNoteSheet)
  try { window.getSelection()?.removeAllRanges() } catch (_) { /* 关闭系统选词菜单，避免遮挡卡片 */ }
}

export function resetLookupToolPos() {
  const appW = appEl.value?.clientWidth || window.innerWidth
  const appH = appEl.value?.clientHeight || window.innerHeight
  lookupToolPos.value = savedLookupToolPos
    ? clampLookupToolPos(savedLookupToolPos.left, savedLookupToolPos.top)
    : clampLookupToolPos(appW - LOOKUP_TOOL_W - 12, appH - 58 - 46 - LOOKUP_TOOL_H - 12)
}

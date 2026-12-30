import { computed, watch } from 'vue'
import {
  readerArticle, articleEdits, activeTab, noteMode, activeNote, activeMarkedNoteIndex,
} from './state.js'
import { saveArticleEdits } from '../data.js'
import { showToast } from './toast.js'
import { hideLookupTool, swipeBlocked } from './selection.js'
import { notes, noteSignature, effectiveFavorites, effectiveMarks, marks, markedPanel, annIndex, redIndex } from './readerAnnotations.js'

export function noteCardsWithVocab() {
  return notes.value.map((n) => ({
    ...n,
    vocabItems: n.vocabRaw ? n.vocabRaw.split('\\').map((s) => s.trim()).filter(Boolean) : [],
  }))
}

export function isMarked(noteIdx, vocab) {
  return !!marks.value[`${noteIdx}__${vocab}`]
}

// 点击「重点」里的词汇 → 底部弹出它所属笔记卡片（最多半屏、可滚动）
export const markedNoteCards = computed(() => noteCardsWithVocab())
export const activeMarkedNote = computed(() =>
  activeMarkedNoteIndex.value >= 0 ? markedNoteCards.value[activeMarkedNoteIndex.value] || null : null
)
export function openMarkedCard(noteIndex) {
  activeNote.value = null
  activeMarkedNoteIndex.value = noteIndex
}

export async function persistArticleEdits() {
  try { await saveArticleEdits(readerArticle.value?.id, articleEdits.value) }
  catch (err) {
    console.error('[mobile] 保存本机收藏/重点失败', err)
    showToast('本机保存失败：' + (err?.name || err?.message || '请重试'))
  }
}
// 收藏按钮：对齐网页 NotePanel 的 ★ 星标与 {english, chinese, vocabItems} 内容拷贝口径
export function isNoteFavorited(noteIdx) {
  const n = markedNoteCards.value[noteIdx]
  if (!n) return false
  const sig = noteSignature(n)
  return effectiveFavorites.value.some((f) => noteSignature(f) === sig)
}
export function toggleNoteFavorite() {
  const noteIdx = activeMarkedNoteIndex.value
  const n = markedNoteCards.value[noteIdx]
  if (!n) return
  const sig = noteSignature(n)
  const edits = articleEdits.value
  const add = (edits.favoriteAdd || []).filter((f) => noteSignature(f) !== sig)
  const del = (edits.favoriteDel || []).filter((s) => s !== sig)
  const inBase = (readerArticle.value?.noteFavorites || []).some((f) => noteSignature(f) === sig)
  if (isNoteFavorited(noteIdx)) {
    // 原本属于同步包基线的收藏记一条删除；仅本机新增的直接从增量里移除
    if (inBase) del.push(sig)
  } else if (!inBase) {
    // 基线已有只需撤销删除标记，不再重复 push 造成双份
    add.push({ english: n.english, chinese: n.chinese, vocabItems: (n.vocabItems || []).slice() })
  }
  articleEdits.value = { ...edits, favoriteAdd: add, favoriteDel: del }
  persistArticleEdits()
}
export function toggleVocabMark(noteIdx, vocab) {
  const key = `${noteIdx}__${vocab}`
  articleEdits.value = {
    ...articleEdits.value,
    marks: { ...(articleEdits.value.marks || {}), [key]: !effectiveMarks.value[key] },
  }
  persistArticleEdits()
}
// 双击词汇条切换重点标记（单击 / 长按留给选词查词，避免误触）
let lastVocabTap = { key: '', at: 0 }
export function onVocabItemTap(noteIdx, vocab) {
  const key = `${noteIdx}__${vocab}`
  const now = Date.now()
  if (lastVocabTap.key === key && now - lastVocabTap.at <= 320) {
    lastVocabTap = { key: '', at: 0 }
    hideLookupTool()
    try { window.getSelection()?.removeAllRanges() } catch (_) {}
    toggleVocabMark(noteIdx, vocab)
    return
  }
  lastVocabTap = { key, at: now }
}

// 笔记卡片弹层左右滑动切换上一篇 / 下一篇（沿用 SWIPE_MIN_DX 阈值，到头停住）
let noteSheetStartX = 0
let noteSheetStartY = 0
let noteSheetTracking = false
let noteSheetSwipedUntil = 0
function switchMarkedNote(delta) {
  const total = markedNoteCards.value.length
  if (total <= 1) return
  const next = Math.max(0, Math.min(total - 1, activeMarkedNoteIndex.value + delta))
  if (next !== activeMarkedNoteIndex.value) activeMarkedNoteIndex.value = next
}
export function onNoteSheetTouchStart(e) {
  const t = e.touches?.length === 1 ? e.touches[0] : null
  noteSheetTracking = !!t
  if (t) {
    noteSheetStartX = t.clientX
    noteSheetStartY = t.clientY
  }
}
export function onNoteSheetTouchEnd(e) {
  if (!noteSheetTracking) return
  noteSheetTracking = false
  if (swipeBlocked) return // 长按选词 / 拖选择柄期间不切卡片
  const t = e.changedTouches?.[0]
  if (!t) return
  const dx = t.clientX - noteSheetStartX
  const dy = t.clientY - noteSheetStartY
  if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    noteSheetSwipedUntil = Date.now() + 400 // 吞掉滑动尾随的合成 click，避免误开批注详情
    switchMarkedNote(dx < 0 ? 1 : -1)
  }
}
export function onNoteSheetTouchCancel() { noteSheetTracking = false }

const NOTE_EN_DOUBLE_TAP_MS = 320
let noteAnnotClickTimer = 0
export function onNoteSheetAnnotClick(note) {
  if (Date.now() < noteSheetSwipedUntil || Date.now() < noteEnDoubleTapUntil) return
  try {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim()) return // 正在选中查词，不弹批注详情
  } catch (_) { /* 忽略选区读取异常 */ }
  // 延后到双击窗口之后，让双击带批注的英文行也能直接复制整行
  clearTimeout(noteAnnotClickTimer)
  const target = note || null
  noteAnnotClickTimer = setTimeout(() => { activeNote.value = target }, NOTE_EN_DOUBLE_TAP_MS)
}
watch(activeMarkedNoteIndex, () => { hideLookupTool(); clearTimeout(noteAnnotClickTimer) }) // 关闭或切换笔记卡片时收起查词条

// 笔记卡片英文行双击直接复制整行英文；长按/拖动选词只走查词条，不再弹长按菜单
let lastNoteEnTapAt = 0
let noteEnDoubleTapUntil = 0
export function onNoteEnClick() {
  // 正在选中查词时不算双击
  try {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim()) { lastNoteEnTapAt = 0; return }
  } catch (_) { /* 忽略选区读取异常 */ }
  const now = Date.now()
  if (now - lastNoteEnTapAt <= NOTE_EN_DOUBLE_TAP_MS) {
    lastNoteEnTapAt = 0
    noteEnDoubleTapUntil = now + 500 // 吞掉双击尾随的单次点击，避免误开批注详情
    clearTimeout(noteAnnotClickTimer)
    copyMarkedNoteEnglish()
    return
  }
  lastNoteEnTapAt = now
}
export async function copyMarkedNoteEnglish() {
  const text = activeMarkedNote.value?.english || ''
  hideLookupTool()
  if (!text) return
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    showToast('已复制英文行')
  } catch (_) {
    showToast('复制失败，请长按选中后手动复制')
  }
  try { window.getSelection()?.removeAllRanges() } catch (_) { /* 清掉系统选中柄 */ }
}

// 正文片段点击：查词由 selectionchange（长按选中）无条件触发，与这里分开；
// 笔记模式开且该句定位到某张笔记卡片（含红线/无批注片段）→ 弹对应笔记卡片；
// 否则有批注内容照旧弹批注详情，无内容则收起。
export function toggleNoteMode() {
  noteMode.value = !noteMode.value
  if (noteMode.value) activeTab.value = 'body' // 开启后回到正文即可点句子弹笔记卡片
}
export function onSegClick(seg) {
  // 正在长按选词（有非空选区）时不弹笔记卡片，避免与查词卡片干涉
  try {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim()) return
  } catch (_) { /* 忽略选区读取异常 */ }
  if (noteMode.value && seg.noteIndex >= 0) {
    openMarkedCard(seg.noteIndex)
    return
  }
  activeNote.value = seg.note || null
}

export function disposeReaderContent() { clearTimeout(noteAnnotClickTimer) }

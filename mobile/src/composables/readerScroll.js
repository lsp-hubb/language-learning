import { readerArticle, readerScrollEl } from './state.js'
import { hideLookupTool } from './selection.js'

export const readerScrollKey = (id) => `readerScroll:${id}`
let scrollTimer = null

export function onReaderScroll() {
  hideLookupTool() // 滚动会让选区位置失效，收起小工具
  const id = readerArticle.value?.id
  if (!id || !readerScrollEl.value) return
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => {
    localStorage.setItem(readerScrollKey(id), String(Math.round(readerScrollEl.value?.scrollTop || 0)))
  }, 200)
}

export function applyReaderScroll() {
  const id = readerArticle.value?.id
  const el = readerScrollEl.value
  if (!id || !el) return
  el.scrollTop = Number(localStorage.getItem(readerScrollKey(id)) || 0) || 0
}

export function disposeReaderScroll() { clearTimeout(scrollTimer) }

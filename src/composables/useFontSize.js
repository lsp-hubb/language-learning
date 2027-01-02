// 阅读字号设置（正文工具栏 A− / A+）：范围 12~32、默认 16，持久化到 localStorage['fontSize']。
// 模块级单例：ArticlePage 的工具栏修改后，同屏的 AI 释义卡片等按同一字号实时同步渲染。
import { ref } from 'vue'

export const MIN_FONT_SIZE = 12
export const MAX_FONT_SIZE = 32
export const DEFAULT_FONT_SIZE = 16

const STORAGE_KEY = 'fontSize'

function clampSize(value) {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return DEFAULT_FONT_SIZE
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, n))
}

function readSaved() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    if (raw != null && raw !== '') return clampSize(raw)
  } catch {
    /* 读取失败：使用默认字号 */
  }
  return DEFAULT_FONT_SIZE
}

const fontSize = ref(readSaved())

function persist() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, String(fontSize.value))
  } catch {
    /* 写入失败只影响下次进入的恢复 */
  }
}

function changeFontSize(delta) {
  const next = clampSize(fontSize.value + Number(delta))
  if (next === fontSize.value) return
  fontSize.value = next
  persist()
}

export function useFontSize() {
  return { fontSize, changeFontSize }
}

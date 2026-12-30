import { watch } from 'vue'
import {
  fontSize, fontKey, subtitleEnabled, noteMode, activeMarkedNoteIndex,
  MOBILE_FONT_SIZE_KEY, MOBILE_FONT_KEY, NOTE_MODE_KEY,
} from './state.js'

export function bindPrefPersistence() {
  watch(fontSize, (v) => localStorage.setItem(MOBILE_FONT_SIZE_KEY, String(v)))
  watch(fontKey, (v) => localStorage.setItem(MOBILE_FONT_KEY, v))
  watch(subtitleEnabled, (v) => localStorage.setItem('readSubtitleEnabled', v ? '1' : '0'))
  watch(noteMode, (v) => {
    localStorage.setItem(NOTE_MODE_KEY, v ? '1' : '0')
    if (!v) activeMarkedNoteIndex.value = -1 // 关闭开关时收起已弹出的笔记卡片
  })
}

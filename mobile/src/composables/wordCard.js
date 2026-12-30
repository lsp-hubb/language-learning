import { computed } from 'vue'
import {
  showWordCard, lookupTool, wordQuery, wordResult, wordLoading, wordSuggestions,
  activeNote, activeMarkedNoteIndex,
} from './state.js'
import { lookupWord, fetchSuggestions, normalizeLookupText, lookupErrorMessage } from '../lookup.js'
import { createWordAudio, playWordAudio } from '@shared/wordTts.js'

// ===== 选中查词（手机联网查有道，经 APK Bridge 代发；顶部卡片，点音标直连有道 dictvoice 发音）=====
let wordToken = 0
let wordSuggestTimer = null
let wordSuggestToken = 0
let wordAudioEl = null

export const wordHasMainDef = computed(() =>
  (wordResult.value.definitions?.length ?? 0) > 0 || !!wordResult.value.translation)
export const wordVisiblePrototypes = computed(() =>
  (wordResult.value.prototypes || []).filter((p) => (p.definitions?.length ?? 0) > 0 || !!p.translation))

// keepNoteSheet = true 时保留底下的笔记卡片弹层，查词卡直接叠在本页显示（不跳走、不收起笔记卡片）
export function openWordCard(text, keepNoteSheet = false) {
  if (!keepNoteSheet) {
    activeMarkedNoteIndex.value = -1 // 查词无条件执行，先收起可能残留的笔记卡片
    activeNote.value = null
  }
  lookupTool.value = ''
  showWordCard.value = true
  wordQuery.value = text
  wordResult.value = {}
  wordSuggestions.value = []
  doWordLookup(text)
}

export async function doWordLookup(text = wordQuery.value) {
  const q = normalizeLookupText(text)
  if (!q) return
  wordSuggestions.value = []
  const token = ++wordToken
  wordLoading.value = true
  wordResult.value = {}
  try {
    const res = await lookupWord(q)
    if (token === wordToken) wordResult.value = res
  } catch (err) {
    if (token === wordToken) wordResult.value = { error: lookupErrorMessage(err) }
  } finally {
    if (token === wordToken) wordLoading.value = false
  }
}

export function onWordInput() {
  clearTimeout(wordSuggestTimer)
  if (!wordQuery.value.trim()) { wordSuggestions.value = []; return }
  wordSuggestTimer = setTimeout(doWordSuggest, 200)
}

export async function doWordSuggest() {
  const q = wordQuery.value.trim()
  const token = ++wordSuggestToken
  try {
    const list = await fetchSuggestions(q)
    if (token === wordSuggestToken) wordSuggestions.value = list
  } catch (_) {
    if (token === wordSuggestToken) wordSuggestions.value = []
  }
}

export function pickWordSuggestion(entry) {
  wordQuery.value = entry
  wordSuggestions.value = []
  doWordLookup(entry)
}

// 查词发音：与网页 WordCard.vue 同源，直连有道 dictvoice（uk=1 / us=2），点英 / 美音标即播
export function stopWordPronunciation() {
  if (!wordAudioEl) return
  try { wordAudioEl.pause(); wordAudioEl.removeAttribute('src'); wordAudioEl.load() } catch (_) {}
  wordAudioEl = null
}

export function playWordPronunciation(word, accent) {
  if (!word) return
  stopWordPronunciation()
  wordAudioEl = createWordAudio(word, accent)
  playWordAudio(wordAudioEl)
}

export function closeWordCard() {
  showWordCard.value = false
  wordSuggestions.value = []
  wordToken++
  stopWordPronunciation()
  try { window.getSelection()?.removeAllRanges() } catch (_) { /* 清掉系统选中柄 */ }
}

export function disposeWordCard() {
  clearTimeout(wordSuggestTimer)
  wordSuggestToken++
  stopWordPronunciation()
}

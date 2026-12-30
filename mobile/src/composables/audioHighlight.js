import { nextTick } from 'vue'
import { activeTab, readerScrollEl, subtitleEnabled, subtitleText, playingPara, currentWord, readingRange } from './state.js'
import { playbackState } from './audioState.js'
import { noteAnchors, notes } from './readerAnnotations.js'
import { locateTtsWords } from '../data.js'

export function stopWordHighlight() {
  if (playbackState.wordTimerId) { clearInterval(playbackState.wordTimerId); playbackState.wordTimerId = 0 }
  playbackState.lastWordIdx = -1
  playbackState.currentLocatedWords = []
  playbackState.currentSentences = []
  currentWord.value = ''
  readingRange.value = null
  subtitleText.value = { english: '', chinese: '' }
}

export function startWordHighlight() {
  stopWordHighlight()
  playbackState.wordTimerId = setInterval(updateWordHighlight, 50)
}

export function setLocatedWords(text, words) {
  playbackState.currentLocatedWords = locateTtsWords(words, text)
  playbackState.currentSentences = sentenceTimes(text, playbackState.currentLocatedWords)
  stopWordHighlight()
}

// 按句末标点把当前段切成句子及起始时间（供逐句前后跳转 seek）
function sentenceTimes(text, locatedWords) {
  const out = []
  const re = /[.!?。！？]+["'”’]?\s*/g
  let start = 0
  let m
  while ((m = re.exec(text)) !== null) {
    const end = m.index + m[0].length
    if (end < text.length) out.push(start)
    start = end
  }
  if (start < text.length) out.push(start)
  return out.map((s) => {
    const w = locatedWords.find((x) => x.start >= s)
    return w ? w.timeMs : null
  }).filter((t) => t != null)
}

// 与网页 ArticleReader.scrollReadingWord 对齐：当前词已在可视区内（留 24px 边距）不动，
// 滚出视野才把它居中（behavior:auto 瞬时到位，避免逐词滚动造成画面跳动）。
function scrollReadingWord() {
  if (activeTab.value !== 'body') return
  nextTick(() => {
    const scroller = readerScrollEl.value
    const target = scroller?.querySelector('.reading-current')
    if (!scroller || !target) return
    const sr = scroller.getBoundingClientRect()
    const er = target.getBoundingClientRect()
    const margin = 24
    if (er.top >= sr.top + margin && er.bottom <= sr.bottom - margin) return
    const top = scroller.scrollTop + (er.top - sr.top) - scroller.clientHeight / 2 + er.height / 2
    scroller.scrollTo({ top: Math.max(0, top), behavior: 'auto' })
  })
}

// 与网页 useReadAloud.tick 同源：Edge WordBoundary offset 单调不减，
// 找最后一个已开始的词（+40ms 提前点亮，观感更跟音频），高亮持续到下一词，词间不闪断。
export function updateWordHighlight() {
  if (!audioForHighlight) return
  const t = audioForHighlight.currentTime * 1000
  const words = playbackState.currentLocatedWords
  let idx = -1
  for (let k = 0; k < words.length; k++) {
    if (words[k].timeMs <= t + 40) idx = k
    else break
  }
  if (idx < 0 || idx === playbackState.lastWordIdx) return
  playbackState.lastWordIdx = idx
  const w = words[idx]
  currentWord.value = w.text || ''
  readingRange.value = { start: w.start, end: w.end }
  scrollReadingWord()
  // 双语字幕：与网页 syncReadSubtitle 一致，当前朗读词落在哪条笔记句区间就显示该句英中，否则留空
  if (!subtitleEnabled.value) {
    subtitleText.value = { english: '', chinese: '' }
    return
  }
  const hit = (noteAnchors.value.get(playingPara.value) || []).find(
    (s) => s.start <= w.start && w.start < s.end
  )
  const n = hit ? notes.value[hit.noteIndex] : null
  subtitleText.value = n
    ? { english: n.english || '', chinese: n.chinese || '' }
    : { english: '', chinese: '' }
}

let audioForHighlight = null
export function setHighlightAudio(a) { audioForHighlight = a }

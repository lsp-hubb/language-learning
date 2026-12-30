import { computed } from 'vue'
import {
  view, readerArticle, paraList, audioReady, ttsDownloading, ttsCancel, ttsProgress,
  showAudioPanel, showAudioDetail, audioStatus, activeAudioIndices, audioStatusLoading,
} from './state.js'
import { downloadArticleAudio, isArticleAudioReady, getArticleAudioStatus } from '../edgeTtsClient.js'
import { showToast } from './toast.js'
import { clearAudioPrefetch, prefetchArticleAudio } from './audioPrefetch.js'

// ===== 音频准备情况面板与按文章在线并发合成 =====
let audioStatusSeq = 0
let audioStatusTimer = 0

export async function refreshAudioReady() {
  audioReady.value = await isArticleAudioReady(paraList.value)
}
export async function refreshAudioStatus() {
  const seq = ++audioStatusSeq
  audioStatusLoading.value = true
  try {
    const res = await getArticleAudioStatus(paraList.value)
    if (seq !== audioStatusSeq) return
    audioStatus.value = res
    audioReady.value = res.total > 0 && res.ready === res.total
  } finally {
    if (seq === audioStatusSeq) audioStatusLoading.value = false
  }
}
export function stopAudioStatusTimer() {
  clearInterval(audioStatusTimer)
  audioStatusTimer = 0
}
export function startAudioStatusTimer() {
  stopAudioStatusTimer()
  audioStatusTimer = setInterval(refreshAudioStatus, 800)
}
export function openAudioPanel() {
  showAudioPanel.value = true
  refreshAudioStatus()
}
export function closeAudioPanel() {
  showAudioPanel.value = false
  showAudioDetail.value = false
  stopAudioStatusTimer()
}
export const readyPct = computed(() => audioStatus.value.total
  ? (audioStatus.value.ready / audioStatus.value.total) * 100 + '%' : '0%')
export const pendingPct = computed(() => audioStatus.value.total
  ? (activeAudioIndices.value.length / audioStatus.value.total) * 100 + '%' : '0%')
export function audioItemStatus(p) {
  if (p.ready) return 'ready'
  if (activeAudioIndices.value.includes(p.index)) return 'pending'
  return 'miss'
}
export const downloadPct = computed(() => ttsProgress.value.total
  ? Math.round((ttsProgress.value.done / ttsProgress.value.total) * 100) : 0)
export function formatAudioSize(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

// 按文章并发在线合成并缓存音频（已缓存段自动跳过），带进度与逐段状态刷新
export async function downloadCurrentAudio() {
  if (ttsDownloading.value) return
  if (!paraList.value.length) return
  if (audioReady.value) { showToast('本文音频已缓存，可直接朗读'); return }
  const articleId = readerArticle.value?.id
  const paragraphs = paraList.value
  const stillCurrent = () => readerArticle.value?.id === articleId && view.value === 'reader'
  ttsDownloading.value = true
  ttsCancel.value = false
  activeAudioIndices.value = []
  ttsProgress.value = { done: 0, total: paragraphs.length }
  showToast('开始并发下载音频 0/' + paragraphs.length)
  startAudioStatusTimer()
  const res = await downloadArticleAudio(
    paragraphs,
    (done, total) => {
      if (!stillCurrent()) return
      ttsProgress.value = { done, total }; showToast(`下载音频 ${done}/${total}`, 1200)
    },
    () => ttsCancel.value || !stillCurrent(),
    undefined,
    (indices) => { if (stillCurrent()) activeAudioIndices.value = indices },
  )
  ttsDownloading.value = false
  ttsCancel.value = false
  activeAudioIndices.value = []
  stopAudioStatusTimer()
  if (!stillCurrent()) return // 已切文章 / 退出阅读页：不再刷新面板或重建旧文章预热
  await refreshAudioStatus()
  // 补齐音频后重建内存预热，清掉此前「无音频」占位并纳入新下载段
  clearAudioPrefetch()
  prefetchArticleAudio()
  if (res.error) showToast('音频下载失败：' + res.error, 3500)
  else if (res.cancelled) showToast('已停止音频下载')
  else showToast('音频下载完成，可离线朗读')
}

export function stopCurrentAudioDownload() {
  if (!ttsDownloading.value) return
  ttsCancel.value = true
  showToast('正在停止音频下载…')
}

import { computed, nextTick } from 'vue'
import {
  view, bundle, currentFolder, searchQuery, readerArticle, articleEdits, paraList,
  drawerBodyEl, showAudioPanel, showSettings, showFolderDrawer, showWordCard, activeNote,
  activeMarkedNoteIndex, activeTab, numberListeningRef, ttsCancel, LAST_ARTICLE_KEY,
} from './state.js'
import { getArticleEdits, compareArticlesByTitle, splitParagraphs } from '../data.js'
import { saveFolderScroll } from './home.js'
import { applyReaderScroll } from './readerScroll.js'
import { stopReading } from './audioPlayback.js'
import { clearAudioPrefetch, prefetchArticleAudio } from './audioPrefetch.js'
import { closeAudioPanel, refreshAudioReady } from './audioDownload.js'
import { closeWordCard } from './wordCard.js'
import { hideLookupTool, switchReaderTab } from './selection.js'

// ===== 文件夹 / 文章导航与统一返回 =====
export function openFolder(id) {
  saveFolderScroll() // 立即落地当前文件夹位置，避免防抖窗口内切走丢失
  currentFolder.value = id
  searchQuery.value = ''
  localStorage.removeItem(LAST_ARTICLE_KEY)
}

// 同文件夹文章目录（对齐网页 BookmarksPanel：仅当前文章所在那一层文件夹，按标题排序）
export const folderArticles = computed(() => {
  const fid = readerArticle.value?.folderId || 'root'
  return (bundle.value?.articles || [])
    .filter((a) => (a.folderId || 'root') === fid)
    .sort(compareArticlesByTitle)
})
export const folderName = computed(() => {
  const fid = readerArticle.value?.folderId
  if (!fid || fid === 'root') return '根目录'
  return bundle.value?.folders?.find((f) => f.id === fid)?.name || ''
})
export function openFolderDrawer() {
  showFolderDrawer.value = true
  nextTick(() => {
    const body = drawerBodyEl.value
    const active = body?.querySelector('.folder-drawer-item.active')
    if (!body || !active) return
    const bodyRect = body.getBoundingClientRect()
    const itemRect = active.getBoundingClientRect()
    body.scrollTop += itemRect.top - bodyRect.top - (bodyRect.height - itemRect.height) / 2
  })
}

export function openArticle(a) {
  readerArticle.value = a
  articleEdits.value = { favoriteAdd: [], favoriteDel: [], marks: {} }
  getArticleEdits(a.id).then((edits) => {
    if (readerArticle.value?.id === a.id) articleEdits.value = edits
  }).catch(() => { /* 本机编辑读取失败时按同步包基线显示 */ })
  paraList.value = splitParagraphs(a.content)
  ttsCancel.value = true // 取消上一篇文章在途的在线合成，避免写回旧文章缓存
  clearAudioPrefetch()
  view.value = 'reader'
  activeTab.value = 'body'
  activeNote.value = null
  showFolderDrawer.value = false
  closeAudioPanel()
  localStorage.setItem(LAST_ARTICLE_KEY, a.id)
  stopReading()
  refreshAudioReady()
  prefetchArticleAudio()
  nextTick(applyReaderScroll)
}

export function backHome() {
  stopReading()
  openFolder(readerArticle.value?.folderId || 'root') // 返回文章所在文件夹（清搜索、清上次阅读记录）
  view.value = 'home'
}

// 统一返回入口（手机系统返回键与左上角返回按钮共用）：
// 浮层 → 重点切回正文 → 退出正文回文章所在文件夹 → 逐级回父文件夹 → 到根目录返回 false 交还原生退出 APP
export function goBack() {
  if (showAudioPanel.value) { closeAudioPanel(); return true }
  if (showSettings.value) { showSettings.value = false; return true }
  if (showFolderDrawer.value) { showFolderDrawer.value = false; return true }
  if (showWordCard.value) { closeWordCard(); return true } // 查词卡叠在笔记卡片之上时，先关查词卡再回到底下的页面
  if (activeNote.value) { activeNote.value = null; return true }
  if (activeMarkedNoteIndex.value >= 0) { activeMarkedNoteIndex.value = -1; return true }
  // 数字听力页：先由组件内部逐级返回（答题/准备/结算页 → 数字听力主页面），已在主页面则回到软件主界面
  if (view.value === 'number') {
    if (!numberListeningRef.value?.handleBack?.()) view.value = 'home'
    return true
  }
  if (view.value === 'reader') {
    if (activeTab.value === 'marked') { switchReaderTab('body'); return true }
    backHome()
    return true
  }
  if (currentFolder.value !== 'root') {
    const all = bundle.value?.folders || []
    const cur = all.find((f) => f.id === currentFolder.value)
    openFolder(cur?.parentId || 'root')
    return true
  }
  return false
}

export function requestSync() {
  if (window.NativeBridge?.requestSync) window.NativeBridge.requestSync()
}

export function disposeNavigation() { hideLookupTool() }

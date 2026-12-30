import { computed, watch, nextTick } from 'vue'
import {
  bundle, view, currentFolder, searchQuery, homeListEl,
} from './state.js'
import {
  compareArticlesByTitle, normKey, normalizeQuery, searchSnippetParts,
} from '../data.js'

// ===== 文件夹 / 文章列表与全库查找 =====
export const folders = computed(() =>
  (bundle.value?.folders || [])
    .filter((f) => (f.parentId || 'root') === currentFolder.value)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
)
export const articles = computed(() =>
  (bundle.value?.articles || [])
    .filter((a) => (a.folderId || 'root') === currentFolder.value)
    .sort(compareArticlesByTitle)
)
export const favoriteIds = computed(() => new Set((bundle.value?.favorites || []).map((f) => f.articleId)))
export const breadcrumbs = computed(() => {
  const chain = []
  let cur = currentFolder.value
  const all = bundle.value?.folders || []
  while (cur && cur !== 'root') {
    const f = all.find((x) => x.id === cur)
    if (!f) break
    chain.unshift(f)
    cur = f.parentId || 'root'
  }
  return chain
})

// 查找词清洗与网页 useArticleSearch.normalizeQuery 一致；标题命中优先，与网页 /api/articles/search 对齐
export const rawCleanQuery = computed(() => normalizeQuery(searchQuery.value))
export const cleanQuery = computed(() => normKey(rawCleanQuery.value))
export const searchResults = computed(() => {
  const q = cleanQuery.value
  if (!q) return []
  const rawQ = rawCleanQuery.value
  return (bundle.value?.articles || [])
    .filter((a) => normKey(a.title).includes(q) || normKey(a.content).includes(q))
    .sort((a, b) => {
      const ta = normKey(a.title).includes(q) ? 0 : 1
      const tb = normKey(b.title).includes(q) ? 0 : 1
      return ta - tb || compareArticlesByTitle(a, b)
    })
    .slice(0, 100)
    .map((a) => ({
      ...a,
      matchInTitle: normKey(a.title).includes(q),
      snippetParts: searchSnippetParts(a.content, rawQ),
    }))
})

// 与网页 ArticlePage.wordCount 一致：按空白分词统计正文词数
export function articleWordCount(content) {
  if (!content) return 0
  return String(content).split(/\s+/).filter((w) => w.length > 0).length
}

// 文件夹页滚动位置按 folderId 记住（退出文件夹 / 从阅读页返回时直接跳回上次位置）
const folderScrollKey = (id) => `folderScroll:${id || 'root'}`
let folderScrollTimer = null

export function saveFolderScroll() {
  const el = homeListEl.value
  if (!el) return
  localStorage.setItem(folderScrollKey(currentFolder.value), String(Math.round(el.scrollTop || 0)))
}
export function onHomeListScroll() {
  clearTimeout(folderScrollTimer)
  folderScrollTimer = setTimeout(saveFolderScroll, 150)
}
export function applyFolderScroll() {
  const el = homeListEl.value
  if (!el) return
  el.scrollTop = Number(localStorage.getItem(folderScrollKey(currentFolder.value)) || 0) || 0
}
export function disposeHomeScroll() { clearTimeout(folderScrollTimer) }

watch([view, currentFolder, cleanQuery], ([v, , q]) => {
  if (v !== 'home' || q) return
  nextTick(applyFolderScroll)
})

import { ref, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { searchArticles } from '@/api'
import { notifyError } from '@/utils/feedback'

// 查找词清洗：去除首尾连续的中英文标点与空白（多个符号一并去除）。
// 输入框保留用户原输入，仅「实际查找」与「进入文章后的高亮」使用清洗后的词。
export function normalizeQuery(q) {
  return String(q ?? '').trim().replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '')
}

// 浮层 snippet 高亮：先转义 HTML，再用 <mark> 包住后端返回的命中区间
export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

export function highlightedSnippet(item) {
  const text = item.snippet || ''
  const a = item.snippetHitStart
  const b = item.snippetHitEnd
  if (!text || a == null || a < 0 || b == null || b <= a) return escapeHtml(text)
  return escapeHtml(text.slice(0, a)) +
    '<mark class="search-hit">' + escapeHtml(text.slice(a, b)) + '</mark>' +
    escapeHtml(text.slice(b))
}

// 文章查找的共享状态与逻辑：搜索框输入防抖、请求去重、结果浮层、跳转新标签页。
// FileExplorer 工具栏搜索框与 ArticlePage 的 F 浮动查找栏共用，避免两处重复实现。
export function useArticleSearch() {
  const router = useRouter()
  const searchQuery = ref('')
  const searchOpen = ref(false)
  const searching = ref(false)
  const searchResults = ref([])
  const searchSearched = ref(false)
  let searchTimer = null
  let searchAbort = null
  let searchToken = 0

  function closeSearch() {
    searchOpen.value = false
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = null }
  }

  function onSearchInput() {
    if (searchTimer) clearTimeout(searchTimer)
    if (searchAbort) { searchAbort.abort(); searchAbort = null }
    const q = normalizeQuery(searchQuery.value)
    searchOpen.value = true
    if (!q) {
      searchResults.value = []
      searchSearched.value = false
      searching.value = false
      return
    }
    searchTimer = setTimeout(() => doSearch(q), 250)
  }

  async function doSearch(q) {
    const token = ++searchToken
    if (searchAbort) searchAbort.abort()
    searchAbort = new AbortController()
    searching.value = true
    searchSearched.value = false
    try {
      const res = await searchArticles(q, searchAbort.signal)
      if (token !== searchToken) return
      searchResults.value = res.data || []
      searchSearched.value = true
    } catch (err) {
      if (err.name === 'AbortError' || token !== searchToken) return
      searchResults.value = []
      searchSearched.value = true
      notifyError('查找失败：' + (err.message || '请检查后端服务'))
    } finally {
      if (token === searchToken) searching.value = false
    }
  }

  function onSearchFocus() {
    if (normalizeQuery(searchQuery.value)) searchOpen.value = true
  }

  // 用给定词直接打开查找栏（文章页 F 快捷键注入选中内容用），立即发起查找
  function openSearchWith(query) {
    searchQuery.value = query || ''
    if (searchAbort) { searchAbort.abort(); searchAbort = null }
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = null }
    searchOpen.value = true
    const q = normalizeQuery(searchQuery.value)
    if (!q) {
      searchResults.value = []
      searchSearched.value = false
      searching.value = false
      return
    }
    doSearch(q)
  }

  // 查找结果跳转：一律新标签页打开，保留 ?q= 让目标文章进入查找模式高亮；
  // 点击后不关闭查找栏、不清空查询词，方便连续点开多个结果（Esc / 点外部仍可关闭）。
  function openResult(item) {
    const q = normalizeQuery(searchQuery.value)
    const location = router.resolve({ name: 'article', params: { id: item.id }, query: q ? { q } : {} })
    window.open(location.href, '_blank', 'noopener')
  }

  // 点击搜索框以外区域关闭浮层（rootSelector 为查找栏根元素的 CSS 选择器）
  function onDocClick(e, rootSelector) {
    if (searchOpen.value && !e.target.closest(rootSelector)) closeSearch()
  }

  onUnmounted(() => {
    if (searchTimer) clearTimeout(searchTimer)
    if (searchAbort) searchAbort.abort()
  })

  return {
    searchQuery,
    searchOpen,
    searching,
    searchResults,
    searchSearched,
    closeSearch,
    onSearchInput,
    onSearchFocus,
    openSearchWith,
    openResult,
    onDocClick,
  }
}

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useFileExplorerStore } from '@/stores/fileExplorer'
import { useArticleSearch, highlightedSnippet } from '@/composables/useArticleSearch'
import FolderTree from './FolderTree.vue'
import ContentArea from './ContentArea.vue'
import FolderDialog from './FolderDialog.vue'
import ArticleDialog from './ArticleDialog.vue'
import ContextMenu from './ContextMenu.vue'
import FolderImportDialog from './FolderImportDialog.vue'
import MobileSyncDialog from './MobileSyncDialog.vue'
import { exportBundleZip, formatBytes } from '@/utils/folderBundle'
import { showResult, notifySuccess, notifyError, askConfirm } from '@/utils/feedback'

const router = useRouter()
const store = useFileExplorerStore()

// 数字听力训练在新标签页打开，方便与文章/查词并排使用
function openNumberListening() {
  window.open('/number-listening', '_blank')
}

const folderDialog = ref(null)
const articleDialog = ref(null)
const contextMenu = ref(null)
const importDialog = ref(null)
const mobileSyncDialog = ref(null)
const currentFolderName = computed(
  () => store.folders[store.currentFolderId]?.name || '根目录'
)

// 新建文章入口
function openArticleDialog() {
  articleDialog.value?.open()
}

// ===== 事件处理 =====
function onFolderTreeContextMenu(e, folderId) {
  contextMenu.value?.show(e, folderId)
}

function onContentAreaContextMenu(e, folderId) {
  contextMenu.value?.show(e, folderId)
}

function onContentAreaMainContextMenu(e) {
  contextMenu.value?.showMain(e)
}

function onViewArticle(articleId, query = '') {
  router.push({
    name: 'article',
    params: { id: articleId },
    query: query ? { q: query } : {},
  })
}

// ===== 全库文章查找（标题 / 正文模糊匹配）=====
// 状态与逻辑抽到 composable，供文章页 F 浮动查找栏复用；结果跳转一律新标签页打开。
const {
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
} = useArticleSearch()

function onDocClickSearch(e) {
  onDocClick(e, '.article-search')
}

// 从剪贴板读取内容直接检索：读入后交给 openSearchWith 触发查找（自动清洗首尾标点）
async function pasteAndSearch() {
  try {
    if (!navigator.clipboard?.readText) throw new Error('浏览器不支持读取剪贴板')
    const text = await navigator.clipboard.readText()
    if (!text || !text.trim()) {
      notifyError('剪贴板为空或不是文本')
      return
    }
    openSearchWith(text.trim())
  } catch (err) {
    notifyError('读取剪贴板失败：' + (err.message || '请检查浏览器权限'))
  }
}

// ===== 文件夹数据导入 / 导出（P0 + P1 + P3 + P4，单文件 ZIP）=====
async function onExportFolder(folderId, withAudio = false) {
  const name = store.folders[folderId]?.name || '文件夹'
  try {
    const { bundle, sidecar, audioError, entries, bytes, fileName } = await exportBundleZip(folderId, name, withAudio)
    const notes = []
    if (bundle.skippedOrphans) notes.push(`跳过 ${bundle.skippedOrphans} 篇孤儿文章（所属文件夹不存在或已删除）`)
    if (bundle.skippedInvalidAnnotations) notes.push(`跳过 ${bundle.skippedInvalidAnnotations} 条异常批注`)
    if (bundle.skippedInvalidCanvasStrokes) notes.push(`跳过 ${bundle.skippedInvalidCanvasStrokes} 条异常笔迹记录`)
    const c = bundle.counts || {}
    if (withAudio) {
      if (audioError) {
        notes.push(`音频打包失败：${audioError}；ZIP 内仅含主包`)
      } else {
        notes.push(
          sidecar
            ? `音频已随 ZIP 打包：${sidecar.audio.length} 段（三音色）`
            : '本文件夹没有可导出的音频缓存（未准备过朗读）'
        )
      }
    } else {
      notes.push('本次为纯文本 ZIP；如需音频请选「含音频 ZIP」的导出项')
    }
    notes.push(`ZIP 内含：${entries.join('、')}`)
    showResult({
      title: '导出完成',
      subtitle: fileName,
      stats: [
        { label: '文件夹', value: c.folders || 0 },
        { label: '文章', value: c.articles || 0 },
        { label: '批注', value: c.annotations || 0 },
        { label: '收藏', value: c.favorites || 0 },
        { label: '画布笔迹', value: c.canvasStrokes || 0 },
        { label: '笔记收藏', value: c.noteFavorites || 0 },
        { label: '就绪音频', value: `${c.audioFiles || 0} 段` },
        { label: '音频体积', value: formatBytes(c.audioBytes || 0) },
        { label: '未缓存音频', value: `${bundle.audioManifest?.missing || 0} 段` },
        { label: '压缩包大小', value: formatBytes(bytes) },
      ],
      notes,
    }).catch(() => {})
  } catch (err) {
    notifyError('导出失败：' + (err.message || '未知错误'))
  }
}

function onExportRoot(withAudio = false) {
  return onExportFolder('root', withAudio)
}

function onImportFolder() {
  importDialog.value?.open()
}

async function onImported(result) {
  await store.loadFolders()
  await store.loadArticles(store.currentFolderId)
  const names = (result.roots || []).map((r) => r.name).join('、')
  const stats = [
    { label: '文件夹', value: result.folderCount },
    { label: '文章', value: result.articleCount },
    { label: '批注', value: result.annotationCount || 0 },
    { label: '收藏', value: result.favoriteCount || 0 },
    { label: '画布笔迹', value: result.canvasStrokeCount || 0 },
    { label: '笔记收藏', value: result.noteFavoriteCount || 0 },
  ]
  if (result.audioWritten != null) {
    stats.push({ label: '音频写入', value: result.audioWritten })
    stats.push({ label: '音频失败', value: result.audioFailed || 0 })
  }
  showResult({
    title: '导入完成',
    subtitle: `新位置：${names || '根目录'}`,
    stats,
    notes: [],
  }).catch(() => {})
}

// ===== 删除确认 =====
async function onPermanentDelete(f) {
  const ok = await askConfirm({
    title: '永久删除文件夹',
    message: `确定永久删除「${f.name}」？`,
    detail: '其下文章也将被永久删除，此操作不可恢复。',
    confirmText: '永久删除',
    danger: true,
  })
  if (!ok) return
  try {
    await store.permanentDelete(f.id)
    await store.loadTrash() // 后端递归删整棵子树，刷新列表避免子目录残留显示
    notifySuccess(`已永久删除「${f.name}」及其子目录`)
  } catch (err) {
    notifyError('永久删除失败：' + (err.message || '请检查后端服务是否已启动'))
  }
}

async function onRestoreFolder(f) {
  try {
    await store.restoreFromTrash(f.id)
    await store.loadTrash() // 后端递归恢复整棵子树，刷新列表避免子目录残留显示
    notifySuccess(`已恢复「${f.name}」及其子目录`)
  } catch (err) {
    notifyError('恢复失败：' + (err.message || '请检查后端服务是否已启动'))
  }
}

async function onDeleteFolder(id) {
  const folder = store.folders[id]
  if (!folder) { console.error('文件夹未找到:', id); return }
  const ok = await askConfirm({
    title: '移入回收站',
    message: `确定删除「${folder.name}」吗？`,
    detail: '其下所有子文件夹与文章将一并移入回收站。',
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  try {
    await store.deleteFolder(id)
    notifySuccess('文件夹已移入回收站')
  } catch (err) {
    notifyError('删除失败：' + (err.message || '请检查后端服务是否已启动'))
  }
}

// Esc 逐级返回：一次只回上一级文件夹，直到根目录（与文章页 Esc 串成「一路返回到根」）
let escNavigating = false
function onEscapeUp(e) {
  if (e.key !== 'Escape' || escNavigating) return
  // 查找浮层优先：Esc 先关它，不触发返回上一级文件夹
  if (searchOpen.value) { closeSearch(); return }
  // 有右键菜单 / 删除确认 / 弹窗时让位给它们（这些浮层各自的 Esc 处理先关闭自己）
  if (
    document.querySelector('.context-menu') ||
    document.querySelector('.ctx-menu') ||
    document.querySelector('.top-notice') ||
    document.querySelector('.el-overlay')
  )
    return
  const cur = store.currentFolder
  if (!cur || !cur.parentId) return // 已在根目录
  escNavigating = true
  store.navigateTo(cur.parentId).finally(() => {
    escNavigating = false
  })
}

// ===== 生命周期 =====
onMounted(async () => {
  if (!store.initialized) {
    await store.initDB()
    await store.loadFolders()
  }
  await store.restoreFolder()
  store.loadFavorites()
  document.addEventListener('keydown', onEscapeUp)
  document.addEventListener('mousedown', onDocClickSearch)
})

onUnmounted(() => {
  document.removeEventListener('keydown', onEscapeUp)
  document.removeEventListener('mousedown', onDocClickSearch)
})
</script>

<template>
  <div class="explorer">
    <!-- ===== 加载状态 ===== -->
    <div v-if="store.loading || store.loadingArticles" class="loading-overlay">
      <div class="loading-spinner"></div>
      <div class="loading-text">加载中...</div>
    </div>

    <!-- ===== 顶部工具栏 ===== -->
    <div class="toolbar">
      <button class="btn btn-primary" @click="folderDialog?.open('create')">
        ＋ 新建文件夹
      </button>
      <button
        v-if="store.currentFolderId !== 'root'"
        class="btn btn-accent"
        @click="openArticleDialog()"
      >📰 新建外刊</button>
      <div class="breadcrumb">
        <span
          v-for="(item, idx) in store.breadcrumb"
          :key="item.id"
          class="crumb"
          :class="{ active: idx === store.breadcrumb.length - 1 }"
          @click="store.navigateTo(item.id)"
        >
          {{ item.name }}
          <span v-if="idx < store.breadcrumb.length - 1" class="sep">›</span>
        </span>
      </div>
      <div class="article-search">
        <input
          v-model="searchQuery"
          class="search-input"
          type="text"
          placeholder="查找文章（标题 / 正文）..."
          spellcheck="false"
          @input="onSearchInput"
          @focus="onSearchFocus"
          @keydown.esc.stop="closeSearch"
        />
        <button class="search-paste" title="从剪贴板读取并检索" @click="pasteAndSearch">
          <svg viewBox="0 0 24 24" fill="none" stroke="#1f2430" stroke-width="1.6" stroke-linecap="round">
            <rect x="6" y="5" width="12" height="15" rx="2"/>
            <path d="M9 4h6v2H9z"/>
            <path d="M9 11h6M9 14.5h4"/>
          </svg>
        </button>
        <button v-if="searchQuery" class="search-clear" title="清空查找" @click="closeSearch(); searchQuery = ''">✕</button>
        <div v-if="searchOpen" class="search-panel">
          <div v-if="searching" class="search-status">查找中...</div>
          <template v-else>
            <div v-if="searchSearched && !searchResults.length" class="search-status">未找到匹配文章</div>
            <div v-else-if="searchResults.length" class="search-status search-count">找到 {{ searchResults.length }} 篇</div>
            <div
              v-for="item in searchResults"
              :key="item.id"
              class="search-result"
              @click="openResult(item)"
            >
              <div class="search-result-title">
                <span class="search-result-name">{{ item.title }}</span>
                <span v-if="item.matchInTitle" class="search-tag">标题</span>
              </div>
              <div v-if="item.snippet" class="search-result-snippet" v-html="highlightedSnippet(item)"></div>
            </div>
          </template>
        </div>
      </div>
      <button class="btn btn-mobile btn-preview" @click="router.push('/mobile-preview')">📱 手机预览</button>
      <button class="btn btn-mobile" @click="mobileSyncDialog?.open()">📱 同步到手机</button>
      <button class="btn btn-mobile btn-number" @click="openNumberListening">🔢 数字听力</button>
      <button
        class="btn btn-trash"
        :class="{ active: store.showTrash }"
        @click="store.showTrash ? (store.showTrash = false) : (store.showTrash = true, store.loadTrash())"
      >🗑️ 回收站</button>
    </div>

    <div class="explorer-body">
      <FolderTree @contextmenu="onFolderTreeContextMenu" @trash-click="store.showTrash = true; store.loadTrash()" />
      <ContentArea
        v-if="!store.showTrash"
        @contextmenu-folder="onContentAreaContextMenu"
        @contextmenu-main="onContentAreaMainContextMenu"
        @view-article="onViewArticle"
      />
      <div v-else class="trash-view">
        <div class="trash-header">🗑️ 回收站</div>
        <div class="trash-section" v-if="store.trashedFolders.length">
          <div class="trash-section-title">文件夹</div>
          <div v-for="f in store.trashedFolders" :key="f.id" class="trash-item">
            <span class="trash-name">📁 {{ f.name }}</span>
            <span class="trash-time">{{ new Date(f.deletedAt).toLocaleString() }}</span>
            <span class="trash-actions">
              <button class="trash-btn restore" @click="onRestoreFolder(f)">♻️ 恢复</button>
              <button class="trash-btn delete" @click="onPermanentDelete(f)">🗑️ 永久删除</button>
            </span>
          </div>
        </div>
        <div class="trash-section" v-if="store.trashedArticles.length">
          <div class="trash-section-title">文章</div>
          <div v-for="a in store.trashedArticles" :key="a.id" class="trash-item">
            <span class="trash-name">📄 {{ a.title }}</span>
            <span class="trash-time">{{ new Date(a.deletedAt).toLocaleString() }}</span>
            <span class="trash-actions">
              <span class="trash-hint">恢复文件夹即可恢复文章</span>
            </span>
          </div>
        </div>
        <div v-if="!store.trashedFolders.length && !store.trashedArticles.length" class="trash-empty">回收站为空</div>
      </div>
    </div>

    <!-- ===== 弹层组件 ===== -->
    <ContextMenu
      ref="contextMenu"
      @export-folder="onExportFolder"
      @export-root="onExportRoot"
      @import-folder="onImportFolder"
      @create-folder="folderDialog?.open('create')"
      @create-article="openArticleDialog()"
      @rename="(id) => {
        const folder = store.folders[id]
        if (folder) folderDialog?.open('rename', id, folder.name)
      }"
      @delete="onDeleteFolder"
    />
    <FolderDialog ref="folderDialog" />
    <ArticleDialog ref="articleDialog" />
    <FolderImportDialog
      ref="importDialog"
      :current-folder-id="store.currentFolderId"
      :current-folder-name="currentFolderName"
      @imported="onImported"
    />
    <MobileSyncDialog ref="mobileSyncDialog" />
  </div>
</template>

<style scoped>
/* ===== 全局布局 ===== */
.explorer {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: #f8f5f0;
  color: #1a1a1a;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial,
    sans-serif;
  user-select: none;
}

/* ===== 顶部工具栏 ===== */
.toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 20px;
  background: #f5f5f5;
  border-bottom: 1px solid #e0e0e0;
  flex-shrink: 0;
}
.btn {
  border: none;
  border-radius: 6px;
  padding: 8px 16px;
  font-size: 14px;
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
}
.btn-primary {
  background: #4a90d9;
  color: #fff;
}
.btn-primary:hover {
  background: #357abd;
}
.btn-accent {
  background: #2c5282;
  color: #fff;
}
.btn-accent:hover {
  background: #1a365d;
}

/* ===== 面包屑 ===== */
.breadcrumb {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
  font-size: 14px;
}
.crumb {
  cursor: pointer;
  padding: 4px 6px;
  border-radius: 4px;
  color: #555;
  transition: background 0.15s;
  display: flex;
  align-items: center;
}
.crumb:hover {
  background: #e0e0e0;
  color: #1a1a1a;
}
.crumb.active {
  color: #1a1a1a;
  font-weight: 600;
  cursor: default;
}
.sep {
  margin-left: 6px;
  color: #aaa;
  font-size: 18px;
  line-height: 1;
}

/* ===== 文章查找 ===== */
.article-search {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 0 auto;
}
.search-input {
  width: 220px;
  padding: 6px 52px 6px 10px;
  border: 1px solid #d0d0d0;
  border-radius: 6px;
  font-size: 13px;
  outline: none;
  color: #1a1a1a;
  background: #fff;
  box-sizing: border-box;
  user-select: text;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.search-input:focus {
  border-color: #4a90d9;
  box-shadow: 0 0 0 3px rgba(74, 144, 217, 0.12);
}
.search-paste {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  line-height: 1;
}
.search-paste svg {
  width: 16px;
  height: 16px;
  display: block;
}
.search-paste:hover {
  background: #f0f0f0;
}
.search-clear {
  position: absolute;
  right: 28px;
  top: 50%;
  transform: translateY(-50%);
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #999;
  font-size: 13px;
  cursor: pointer;
  line-height: 1;
}
.search-clear:hover {
  background: #f0f0f0;
  color: #555;
}
.search-panel {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  width: 420px;
  max-height: 460px;
  overflow-y: auto;
  background: #fff;
  border: 1px solid #e0e0e0;
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
  z-index: 500;
  padding: 4px 0;
}
.search-status {
  padding: 10px 14px;
  font-size: 13px;
  color: #999;
}
.search-count {
  color: #666;
  border-bottom: 1px solid #f0f0f0;
  padding-bottom: 8px;
}
.search-result {
  padding: 8px 14px;
  cursor: pointer;
  border-bottom: 1px solid #f5f5f5;
  transition: background 0.12s;
}
.search-result:last-child {
  border-bottom: none;
}
.search-result:hover {
  background: #eef5fc;
}
.search-result-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #2c5282;
  font-weight: 600;
}
.search-result-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 700;
}
.search-tag {
  flex: none;
  font-size: 11px;
  font-weight: 400;
  color: #c0392b;
  background: #fce4ec;
  border-radius: 4px;
  padding: 1px 5px;
}
.search-result-snippet {
  margin-top: 3px;
  font-size: 12px;
  color: #666;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.search-hit {
  background: #ffe58f;
  color: #a15c00;
  border-radius: 2px;
  padding: 0 1px;
  font-weight: 600;
}

/* ===== 主体区域 ===== */
.explorer-body {
  display: flex;
  flex: 1;
  overflow: hidden;
}

/* ===== 手机同步 / 回收站按钮 ===== */
.btn-mobile {
  background: #ebf8ff;
  border: 1px solid #90cdf4;
  border-radius: 6px;
  padding: 6px 12px;
  font-size: 12px;
  color: #2b6cb0;
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
}
.btn-preview { margin-left: auto; }
.btn-mobile:hover { background: #bee3f8; border-color: #63b3ed; }
.btn-number {
  background: #f6efe2;
  border-color: #d4c5b0;
  color: #8b3a2a;
}
.btn-number:hover { background: #ebdcc5; border-color: #8b3a2a; }
.btn-trash {
  background: transparent;
  border: 1px solid #d0d0d0;
  border-radius: 6px;
  padding: 6px 12px;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
}
.btn-trash:hover {
  background: #f0f0f0;
  border-color: #b0b0b0;
}
.btn-trash.active {
  background: #fce4ec;
  border-color: #e74c3c;
  color: #c0392b;
}

/* ===== 回收站视图 ===== */
.trash-view {
  flex: 1;
  overflow-y: auto;
  padding: 20px;
}
.trash-header {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 16px;
  color: #555;
}
.trash-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.trash-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  background: #fff;
  border: 1px solid #e8e0d4;
  border-radius: 8px;
  font-size: 13px;
}
.trash-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.trash-time {
  color: #999;
  font-size: 12px;
  white-space: nowrap;
}
.trash-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.trash-btn {
  border: none;
  border-radius: 5px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}
.trash-btn.restore {
  background: #e3f2fd;
  color: #1565c0;
}
.trash-btn.restore:hover {
  background: #bbdefb;
}
.trash-btn.delete {
  background: #fce4ec;
  color: #c62828;
}
.trash-btn.delete:hover {
  background: #f8bbd0;
}
.trash-section {
  margin-bottom: 16px;
}
.trash-section-title {
  font-size: 13px;
  font-weight: 600;
  color: #888;
  margin-bottom: 8px;
  padding-left: 2px;
}
.trash-hint {
  font-size: 11px;
  color: #aaa;
  font-style: italic;
}
.trash-empty {
  color: #bbb;
  text-align: center;
  padding: 40px;
  font-size: 14px;
}

/* ===== 加载动画 ===== */
.loading-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: rgba(255, 255, 255, 0.85);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
}
.loading-spinner {
  width: 36px;
  height: 36px;
  border: 3px solid #e0e0e0;
  border-top-color: #4a90d9;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
.loading-text {
  font-size: 14px;
  color: #888;
}
</style>

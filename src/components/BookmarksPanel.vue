<script setup>
import { ref, watch, nextTick } from 'vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  articles: { type: Array, default: () => [] },
  currentArticleId: { type: String, default: '' },
  folderName: { type: String, default: '' }, // 当前文章所在文件夹名称（由 ArticlePage 传入）
})

const emit = defineEmits(['close', 'select'])
const bodyRef = ref(null)

// 打开面板 / 切换当前文章时，把当前文章那一项滚到列表垂直中央，便于快速定位
function centerActiveItem() {
  const body = bodyRef.value
  const active = body?.querySelector('.bookmark-item.active')
  if (!body || !active) return
  const bodyRect = body.getBoundingClientRect()
  const itemRect = active.getBoundingClientRect()
  body.scrollTop += itemRect.top - bodyRect.top - (bodyRect.height - itemRect.height) / 2
}
watch([() => props.visible, () => props.currentArticleId, () => props.articles], ([visible]) => {
  if (visible) nextTick(centerActiveItem)
})

function onSelect(id) {
  emit('select', id)
}
</script>

<template>
  <Teleport to="body">
    <div class="bookmarks-overlay" :class="{ visible }" @click.self="emit('close')">
      <div class="bookmarks-panel">
        <div class="bookmarks-header">
          <div class="bookmarks-heading">
            <!-- 第一行：当前文章所在文件夹名称（长名称省略，悬停 title 看全名；取不到时不占位） -->
            <span v-if="folderName" class="bookmarks-folder" :title="folderName">{{ folderName }}</span>
            <span class="bookmarks-title">书签 ({{ articles.length }})</span>
          </div>
          <button class="bookmarks-close" @click="emit('close')">✕</button>
        </div>
        <div ref="bodyRef" class="bookmarks-body">
          <div
            v-for="art in articles"
            :key="art.id"
            class="bookmark-item"
            :class="{ active: art.id === currentArticleId }"
            @click="onSelect(art.id)"
          >
            <span class="bookmark-title">{{ art.title }}</span>
          </div>
          <div v-if="!articles.length" class="bookmarks-empty">暂无其他文章</div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.bookmarks-overlay {
  position: fixed;
  left: 0;
  top: 0;
  width: 100vw;
  height: 100vh;
  /* 必须高于两侧常驻侧栏（App.vue .side-panel z-index:9000）：面板从视口左缘滑出，
     层级过低会被左侧笔记面板整块盖住（看起来像书签按钮 / i 快捷键失效） */
  z-index: 9600;
  pointer-events: none;
}
.bookmarks-overlay.visible {
  pointer-events: auto;
}
.bookmarks-panel {
  position: absolute;
  left: -320px;
  top: 0;
  width: 300px;
  height: 100vh;
  background: #fff;
  border-right: 1px solid #e8e0d4;
  box-shadow: 2px 0 12px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  transition: left 0.35s ease;
  z-index: 9601;
}
.bookmarks-overlay.visible .bookmarks-panel {
  left: 0;
}
.bookmarks-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  font-size: 15px;
  font-weight: 600;
  color: #1a1a2e;
  border-bottom: 1px solid #eee;
}
/* 两行：上面当前文件夹名称，下面书签标题；长名称省略，关闭按钮保持固定宽度 */
.bookmarks-heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}
.bookmarks-title {
  flex: none;
}
/* 与下方「书签 (N)」标题完全一致的字号 / 字重 / 颜色：两行纯文字风格统一 */
.bookmarks-folder {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
  color: #1a1a2e;
}
.bookmarks-close {
  flex: none;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: #f0f0f0;
  cursor: pointer;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s;
}
.bookmarks-close:hover {
  background: #e0e0e0;
}
.bookmarks-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 0;
}
.bookmark-item {
  padding: 10px 20px;
  cursor: pointer;
  transition: background 0.15s;
  border-left: 3px solid transparent;
  display: flex;
  align-items: center;
}
.bookmark-item:hover {
  background: #f5f0e8;
}
.bookmark-item.active {
  background: #f0e8d8;
  border-left-color: #8b3a2a;
}
.bookmark-item.active .bookmark-title {
  color: #8b3a2a;
  font-weight: 600;
}
.bookmark-title {
  font-size: 14px;
  color: #333;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bookmarks-empty {
  padding: 40px 20px;
  text-align: center;
  color: #bbb;
  font-size: 14px;
}
@media (min-width: 1600px) {
  .bookmarks-panel {
    left: -340px;
    width: 320px;
  }
}
</style>

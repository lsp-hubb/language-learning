<script setup>
// 右侧 AI 面板「AI 释义」站点：每次释义（解释 / 总结 / 句解）及其追问构成一次对话。
// 会话列表不占用固定列：顶部栏左侧按钮切换抽屉式会话栏（按文章分组的二级表：一级文章 / 二级对话），
// 右侧显示当前选中会话的释义卡片。
import { ref, computed, watch } from 'vue'
import { useAiExplain } from '@/composables/useAiExplain'
import LocalChatSidebar from '@/components/LocalChatSidebar.vue'
import LocalExplainCard from '@/components/LocalExplainCard.vue'
import { askConfirm } from '@/utils/feedback'

const {
  records: explainRecords,
  activeId,
  activeNonce: explainNonce,
  setActive,
  stopRecord,
  retryRecord,
  removeRecord,
  removeByArticle,
  clearRecords,
  askFollowup,
  stopFollowup,
} = useAiExplain()

const sidebarOpen = ref(false)
const rootRef = ref(null)
const MODE_LABEL = { summarize: '总结', sentence: '句解', explain: '解释' }

// 确认框限制在右侧 AI 面板（.side-panel）内部：遮罩只盖住右侧面板，不覆盖正文与左侧面板
async function confirmInPanel(options) {
  const panelEl = rootRef.value?.closest?.('.side-panel') || null
  return askConfirm({
    ...options,
    appendTo: panelEl || undefined,
    modalClass: panelEl ? 'ep-confirm-overlay' : '',
    customClass: panelEl ? 'ep-confirm-box' : '',
  })
}

// 二级表：一级 = 文章（标题 + 对话数），二级 = 该文章下的释义对话
const articleGroups = computed(() => {
  const map = new Map()
  for (const rec of explainRecords.value) {
    const key = rec.articleId || '__none__'
    if (!map.has(key)) {
      map.set(key, {
        id: key,
        title: rec.articleTitle || (rec.articleId ? `文章 ${rec.articleId}` : '未关联文章'),
        updatedAt: 0,
        items: [],
      })
    }
    const group = map.get(key)
    const updatedAt = rec.updatedAt || rec.createdAt || 0
    group.updatedAt = Math.max(group.updatedAt, updatedAt)
    group.items.push({
      id: rec.id,
      title: `${MODE_LABEL[rec.mode] || '解释'}：${rec.text}`,
      updatedAt,
      count: 1 + (rec.followups?.length || 0),
    })
  }
  return [...map.values()]
})

const current = computed(
  () => explainRecords.value.find((r) => r.id === activeId.value) || explainRecords.value[0] || null,
)

// 正文触发新的释义 = 新对话：自动选中它并收起会话栏
watch(explainNonce, () => {
  if (explainRecords.value[0]) setActive(explainRecords.value[0].id)
  sidebarOpen.value = false
})
// 当前会话被删除 / 清空后回退到最新会话或空态
watch(
  () => explainRecords.value.length,
  (len) => {
    if (!len) {
      setActive('')
      sidebarOpen.value = false
    } else if (!explainRecords.value.some((r) => r.id === activeId.value)) {
      setActive(explainRecords.value[0].id)
    }
  },
)

function onSelect(id) {
  setActive(id)
  sidebarOpen.value = false
}

// 删除单条释义对话（含其全部追问）：先二次确认
async function onDeleteRecord(id) {
  const rec = explainRecords.value.find((r) => r.id === id)
  if (!rec) return
  const text = rec.text.length > 24 ? `${rec.text.slice(0, 24)}…` : rec.text
  const ok = await confirmInPanel({
    title: '删除该释义对话',
    message: `确定删除「${text}」这次释义及其全部追问吗？`,
    detail: '此操作不可撤销。',
    confirmText: '删除',
    cancelText: '取消',
    danger: true,
  })
  if (!ok) return
  removeRecord(id)
}

// 删除一级文章分组下的全部释义对话：先二次确认
async function onDeleteGroup(groupId) {
  const group = articleGroups.value.find((g) => g.id === groupId)
  if (!group || !group.items.length) return
  const ok = await confirmInPanel({
    title: '删除该文章的全部释义对话',
    message: `确定删除「${group.title}」下的全部 ${group.items.length} 个释义对话吗？`,
    detail: '这些对话中的追问也会一并删除，此操作不可撤销。',
    confirmText: '全部删除',
    cancelText: '取消',
    danger: true,
  })
  if (!ok) return
  removeByArticle(groupId === '__none__' ? '' : groupId)
}

// 清空全部释义对话：同样先二次确认
async function onClearAll() {
  const count = explainRecords.value.length
  if (!count) return
  const ok = await confirmInPanel({
    title: '清空全部 AI 释义对话',
    message: `确定清空全部 ${count} 个释义对话吗？`,
    detail: '所有对话及其追问都会被删除，此操作不可撤销。',
    confirmText: '全部清空',
    cancelText: '取消',
    danger: true,
  })
  if (!ok) return
  clearRecords()
}

function onAsk(question) {
  if (current.value) askFollowup(current.value.id, question)
}

function onStopFollowup(followupId) {
  if (current.value) stopFollowup(current.value.id, followupId)
}
</script>

<template>
  <div ref="rootRef" class="explain-panel">
    <div class="ep-main">
      <div class="ep-top">
        <button
          class="ep-icon"
          :class="{ on: sidebarOpen }"
          :title="sidebarOpen ? '收起会话列表' : '展开会话列表'"
          :aria-expanded="sidebarOpen"
          @click="sidebarOpen = !sidebarOpen"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
          </svg>
        </button>
        <span class="ep-title">AI 释义</span>
        <span v-if="explainRecords.length" class="ep-count">{{ explainRecords.length }} 个对话</span>
        <span class="ep-spacer"></span>
        <button
          class="ep-tool"
          title="清空全部 AI 释义对话"
          :disabled="!explainRecords.length"
          @click="onClearAll"
        >清空</button>
      </div>

      <div v-if="!current" class="ep-empty">
        在正文中右键选中文本「AI 解释 / 总结该段」，或悬停句子触发「解释本句」，每次释义会作为一次新对话记录在会话列表中。
      </div>

      <div v-else class="ep-list">
        <div class="ep-stream">
          <LocalExplainCard
            :key="current.id"
            :record="current"
            @stop="stopRecord(current.id)"
            @retry="retryRecord(current.id)"
            @remove="onDeleteRecord(current.id)"
            @followup="onAsk"
            @stop-followup="onStopFollowup"
          />
        </div>
      </div>
    </div>

    <template v-if="sidebarOpen">
      <div class="ep-mask" @click="sidebarOpen = false"></div>
      <LocalChatSidebar
        class="ep-drawer"
        :grouped="true"
        :groups="articleGroups"
        :active-id="activeId"
        :brand="'AI 释义'"
        :show-new="false"
        :show-help="false"
        :show-toggle="false"
        :empty-text="'暂无释义对话'"
        :count-unit="'轮问答'"
        :delete-title="'删除该释义对话'"
        :group-delete-title="'删除该文章下的全部对话'"
        @select="onSelect"
        @delete="onDeleteRecord"
        @delete-group="onDeleteGroup"
        @toggle="sidebarOpen = false"
      />
    </template>
  </div>
</template>

<style scoped>
.explain-panel {
  position: relative;
  display: flex;
  height: 100%;
  min-height: 0;
  background: #fff;
  color: #1e293b;
  font-size: 13px;
  overflow: hidden;
}
.ep-main {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #fff;
}
.ep-top {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  padding: 8px clamp(12px, 4%, 16px);
  border-bottom: 1px solid #f0f2f6;
  background: #fff;
}
.ep-icon {
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: #6b7280;
  border-radius: 6px;
  cursor: pointer;
  padding: 0;
}
.ep-icon:hover { background: #e9edf3; color: #1f2937; }
.ep-icon.on { background: #e4ebfb; color: #3f5ca0; }
.ep-title {
  font-size: 12px;
  font-weight: 700;
  color: #3f5ca0;
}
.ep-count {
  font-size: 11px;
  color: #64748b;
  background: #e8f0fe;
  border-radius: 999px;
  padding: 1px 7px;
}
.ep-spacer { flex: 1; }
.ep-tool {
  border: 1px solid #cbd5e1;
  background: #fff;
  color: #475569;
  font-size: 12px;
  padding: 2px 9px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
}
.ep-tool:hover:not(:disabled) { background: #f1f5f9; }
.ep-tool:disabled { opacity: 0.5; cursor: default; }
.ep-empty {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px clamp(16px, 8%, 32px);
  text-align: center;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.7;
}
.ep-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px clamp(12px, 4%, 24px);
  background: #fcfcfd;
}
.ep-stream {
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
/* 抽屉式会话栏：覆盖在主区左侧，不占固定列 */
.ep-mask {
  position: absolute;
  inset: 0;
  z-index: 10;
  background: rgba(15, 23, 42, 0.08);
}
.ep-drawer {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  z-index: 20;
  height: 100%;
  box-shadow: 2px 0 12px rgba(15, 23, 42, 0.12);
}
</style>

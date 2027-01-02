<script setup>
// 聊天式左侧会话栏（参考元宝侧边栏）：可折叠 + 「最近」会话列表
// 通用组件：本地聊天（LocalChatPanel，扁平列表）与 AI 释义（AiExplainPanel，二级表：一级文章 / 二级对话）共用
import { ref, computed } from 'vue'
import LocalChatHelpTip from '@/components/LocalChatHelpTip.vue'

const props = defineProps({
  items: { type: Array, default: () => [] },
  // 二级表：groups = [{ id, title, updatedAt, items: [{ id, title, updatedAt, count }] }]
  grouped: { type: Boolean, default: false },
  groups: { type: Array, default: () => [] },
  activeId: { type: String, default: '' },
  collapsed: { type: Boolean, default: false },
  brand: { type: String, default: '本地对话' },
  showNew: { type: Boolean, default: true },
  newLabel: { type: String, default: '新建对话' },
  showHelp: { type: Boolean, default: true },
  showToggle: { type: Boolean, default: true },
  sectionLabel: { type: String, default: '最近' },
  emptyText: { type: String, default: '暂无对话' },
  foot: { type: String, default: '会话保存在浏览器本地' },
  countUnit: { type: String, default: '条消息' },
  deleteTitle: { type: String, default: '删除该对话' },
  groupDeleteTitle: { type: String, default: '删除该分组下的全部对话' },
})
const emit = defineEmits(['new-chat', 'select', 'delete', 'delete-group', 'toggle'])

const collapsedGroups = ref({})

function sortByUpdated(list) {
  return [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

const list = computed(() => sortByUpdated(props.items))

const sortedGroups = computed(() =>
  [...props.groups]
    .map((g) => ({
      ...g,
      items: sortByUpdated(g.items || []),
      updatedAt: g.updatedAt || Math.max(0, ...(g.items || []).map((it) => it.updatedAt || 0)),
    }))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
)

// 实际渲染的行序列：分组模式下「文章标题行 + 其对话行」交替，折叠的文章只留标题行
const rows = computed(() => {
  if (!props.grouped) {
    return list.value.map((it) => ({ type: 'item', item: it, sub: false }))
  }
  const out = []
  for (const g of sortedGroups.value) {
    out.push({ type: 'group', group: g })
    if (!collapsedGroups.value[g.id]) {
      for (const it of g.items) out.push({ type: 'item', item: it, sub: true })
    }
  }
  return out
})

const totalCount = computed(() =>
  props.grouped
    ? props.groups.reduce((n, g) => n + (g.items?.length || 0), 0)
    : list.value.length,
)

function toggleGroup(id) {
  collapsedGroups.value = { ...collapsedGroups.value, [id]: !collapsedGroups.value[id] }
}

function tip(c) {
  const d = new Date(c.updatedAt || 0)
  const pad = (n) => String(n).padStart(2, '0')
  const time = c.updatedAt
    ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    : ''
  const count = Array.isArray(c.messages) ? c.messages.length : Number(c.count) || 0
  return [c.title, time, count ? `${count} ${props.countUnit}` : ''].filter(Boolean).join(' · ')
}
</script>

<template>
  <aside class="lcs" :class="{ 'lcs-collapsed': collapsed }">
    <template v-if="collapsed">
      <button class="lcs-icon" title="展开历史对话" @click="emit('toggle')">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M9 4v16" />
        </svg>
      </button>
      <button v-if="showNew" class="lcs-icon lcs-icon-new" :title="newLabel" @click="emit('new-chat')">＋</button>
    </template>

    <template v-else>
      <div class="lcs-head">
        <span class="lcs-brand">{{ brand }}</span>
        <div class="lcs-head-actions">
          <LocalChatHelpTip v-if="showHelp" />
          <button v-if="showToggle" class="lcs-icon" title="收起侧栏" @click="emit('toggle')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
            </svg>
          </button>
        </div>
      </div>

      <button v-if="showNew" class="lcs-new" @click="emit('new-chat')">
        <span class="lcs-plus">＋</span>
        <span>{{ newLabel }}</span>
      </button>

      <div class="lcs-section">{{ sectionLabel }}</div>
      <div class="lcs-list">
        <div v-if="!totalCount" class="lcs-empty">{{ emptyText }}</div>
        <template v-for="r in rows" :key="r.type === 'group' ? 'g:' + r.group.id : 'i:' + r.item.id">
          <div
            v-if="r.type === 'group'"
            class="lcs-group"
            :class="{ collapsed: collapsedGroups[r.group.id] }"
            :title="r.group.title"
            role="button"
            tabindex="0"
            :aria-expanded="!collapsedGroups[r.group.id]"
            @click="toggleGroup(r.group.id)"
            @keydown.enter.prevent="toggleGroup(r.group.id)"
            @keydown.space.prevent="toggleGroup(r.group.id)"
          >
            <span class="lcs-group-arrow">▾</span>
            <span class="lcs-group-title">{{ r.group.title }}</span>
            <span class="lcs-group-count">{{ r.group.items.length }}</span>
            <button
              class="lcs-del lcs-group-del"
              :title="groupDeleteTitle"
              @click.stop="emit('delete-group', r.group.id)"
            >✕</button>
          </div>
          <div
            v-else
            class="lcs-item"
            :class="{ active: r.item.id === activeId, 'lcs-sub': r.sub }"
            :title="tip(r.item)"
            @click="emit('select', r.item.id)"
          >
            <span class="lcs-title">{{ r.item.title }}</span>
            <button class="lcs-del" :title="deleteTitle" @click.stop="emit('delete', r.item.id)">✕</button>
          </div>
        </template>
      </div>
      <div v-if="foot" class="lcs-foot">{{ foot }}</div>
    </template>
  </aside>
</template>

<style scoped>
.lcs {
  flex: 0 0 200px;
  width: 200px;
  min-height: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  padding: 12px 10px 10px;
  background: #f7f8fa;
  border-right: 1px solid #eef1f5;
  transition: flex-basis 0.16s ease, width 0.16s ease, padding 0.16s ease;
}
.lcs-collapsed {
  flex-basis: 44px;
  width: 44px;
  padding: 12px 6px;
  align-items: center;
  gap: 6px;
}
.lcs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px 10px;
}
.lcs-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.lcs-brand {
  font-size: 15px;
  font-weight: 700;
  color: #1f2937;
  letter-spacing: 0.5px;
}
.lcs-icon {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: #6b7280;
  font-size: 15px;
  line-height: 1;
  border-radius: 6px;
  cursor: pointer;
}
.lcs-icon:hover { background: #e9edf3; color: #1f2937; }
.lcs-icon-new { font-size: 18px; color: #4b6cb7; }
.lcs-icon-new:hover { background: #e4ebfb; color: #3f5ca0; }
.lcs-new {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  color: #1f2937;
  font-size: 13px;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  transition: background 0.12s, border-color 0.12s;
}
.lcs-new:hover { background: #f2f5fb; border-color: #cbd5e1; }
.lcs-plus { font-size: 15px; line-height: 1; color: #4b6cb7; }
.lcs-section {
  margin: 14px 6px 6px;
  font-size: 11px;
  color: #9ca3af;
}
.lcs-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.lcs-empty {
  font-size: 12px;
  color: #9ca3af;
  padding: 6px 8px;
}
/* 二级表的一级行（文章）：可折叠，右侧显示该文章下的对话数 */
.lcs-group {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  box-sizing: border-box;
  padding: 5px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #475569;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.45;
  text-align: left;
  cursor: pointer;
}
.lcs-group:hover { background: #e9edf3; }
.lcs-group:focus-visible { outline: 2px solid #9fb4e3; outline-offset: -1px; }
.lcs-group:hover .lcs-del { opacity: 1; }
.lcs-group-arrow {
  flex: 0 0 auto;
  font-size: 10px;
  color: #94a3b8;
  transition: transform 0.15s;
}
.lcs-group.collapsed .lcs-group-arrow { transform: rotate(-90deg); }
.lcs-group-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lcs-group-count {
  flex: 0 0 auto;
  font-size: 10px;
  font-weight: 400;
  color: #64748b;
  background: #e2e8f0;
  border-radius: 999px;
  padding: 0 5px;
  line-height: 15px;
}
.lcs-item {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 7px 8px;
  border-radius: 8px;
  color: #334155;
  font-size: 13px;
  line-height: 1.45;
  cursor: pointer;
  transition: background 0.12s;
}
.lcs-item:hover { background: #eceff4; }
/* 二级表的一级文章行子项：缩进显示从属关系 */
.lcs-sub { padding-left: 16px; }
.lcs-item.active {
  background: #e4e9f2;
  color: #1e293b;
  font-weight: 600;
}
.lcs-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lcs-del {
  flex: 0 0 auto;
  opacity: 0;
  border: none;
  background: none;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1;
  padding: 2px 4px;
  border-radius: 4px;
  cursor: pointer;
  transition: opacity 0.12s, background 0.12s;
}
.lcs-item:hover .lcs-del,
.lcs-item.active .lcs-del { opacity: 1; }
.lcs-del:hover { color: #dc2626; background: #fee2e2; opacity: 1; }
.lcs-foot {
  padding: 8px 6px 2px;
  font-size: 10px;
  color: #b0b7c3;
}
</style>

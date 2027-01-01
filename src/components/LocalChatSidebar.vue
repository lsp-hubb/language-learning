<script setup>
// 聊天式左侧会话栏（参考元宝侧边栏）：可折叠 + 「最近」会话列表
// 通用组件：本地聊天（LocalChatPanel）与 AI 释义（AiExplainPanel，以释义记录作为会话）共用
import { computed } from 'vue'
import LocalChatHelpTip from '@/components/LocalChatHelpTip.vue'

const props = defineProps({
  items: { type: Array, default: () => [] },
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
})
const emit = defineEmits(['new-chat', 'select', 'delete', 'toggle'])

const list = computed(() =>
  [...props.items].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
)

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
        <div v-if="!list.length" class="lcs-empty">{{ emptyText }}</div>
        <div
          v-for="c in list"
          :key="c.id"
          class="lcs-item"
          :class="{ active: c.id === activeId }"
          :title="tip(c)"
          @click="emit('select', c.id)"
        >
          <span class="lcs-title">{{ c.title }}</span>
          <button class="lcs-del" :title="deleteTitle" @click.stop="emit('delete', c.id)">✕</button>
        </div>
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

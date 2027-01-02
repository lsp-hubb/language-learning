<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useLocalChat } from '@/composables/useLocalChat'
import { renderMarkdown } from '@/utils/markdown'
import LocalChatSidebar from '@/components/LocalChatSidebar.vue'
import LocalChatThinking from '@/components/LocalChatThinking.vue'
import LocalChatActions from '@/components/LocalChatActions.vue'
import LocalChatCtxSwitch from '@/components/LocalChatCtxSwitch.vue'

const {
  conversations,
  activeId,
  messages,
  streaming,
  status,
  model,
  numCtx,
  setNumCtx,
  checkStatus,
  send,
  stop,
  clear,
  retry,
  regenerate,
  newConversation,
  switchConversation,
  deleteConversation,
} = useLocalChat()

// 本地模型聊天面板（AI 释义已拆为右侧独立站点 AiExplainPanel）
const draft = ref('')
const showPreview = ref(false)
const sidebarCollapsed = ref(false)
const thinkEnabled = ref(false)
const listRef = ref(null)
const inputRef = ref(null)

const statusText = computed(() => {
  if (status.value === 'checking') return '检测中...'
  if (status.value === 'available') return '可用'
  if (status.value === 'unavailable') return '未连接'
  return '未检测'
})

const previewHtml = computed(() => renderMarkdown(draft.value || ''))

// 仅在新增消息 / 切换会话时自动滚到底部；模型生成（streaming）期间不追踪最新输出，
// 用户可自由滚动消息区查看任意位置（内容继续追加但不回弹到底部）
const messageIdsKey = computed(() => `${activeId.value}|${messages.value.map((m) => m.id).join(',')}`)
function scrollToBottom() {
  nextTick(() => {
    const el = listRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}
watch(messageIdsKey, () => {
  scrollToBottom()
})

function onSend() {
  const text = draft.value
  if (!text.trim() || streaming.value) return
  draft.value = ''
  send(text, { think: thinkEnabled.value })
}

function onRegenerate() {
  regenerate({ think: thinkEnabled.value })
}

function onKeydown(e) {
  if (e.key !== 'Enter') return
  if (e.isComposing || e.keyCode === 229) return
  if (e.shiftKey) return // Shift+Enter 换行
  e.preventDefault()
  onSend()
}

onMounted(() => {
  checkStatus()
})

onUnmounted(() => {
  stop()
})
</script>

<template>
  <div class="local-chat">
    <LocalChatSidebar
      :items="conversations"
      :active-id="activeId"
      :collapsed="sidebarCollapsed"
      @toggle="sidebarCollapsed = !sidebarCollapsed"
      @new-chat="newConversation"
      @select="switchConversation"
      @delete="deleteConversation"
    />

    <div class="lc-main">
      <div class="lc-top">
        <span class="lc-status" :class="status">
          <i class="lc-dot"></i>{{ statusText }}
        </span>
        <span v-if="model" class="lc-model" :title="model">{{ model }}</span>
        <span class="lc-spacer"></span>
        <button class="lc-tool" title="重新检测本地模型连接" @click="checkStatus">重试</button>
        <button
          class="lc-tool"
          title="清空当前对话"
          :disabled="!messages.length || streaming"
          @click="clear"
        >清空</button>
      </div>

      <div v-if="status === 'unavailable'" class="lc-banner">
        本地模型服务未连接，请确认 Ollama 已启动后点「重试」
      </div>

      <div ref="listRef" class="lc-list">
        <div class="lc-stream">
          <div v-for="m in messages" :key="m.id" class="lc-msg" :class="m.role">
            <div class="lc-role">{{ m.role === 'user' ? '我' : '本地模型' }}</div>
            <div class="lc-bubble">
              <LocalChatThinking
                v-if="m.role === 'assistant' && m.think && (m.thinking || m.streaming)"
                :thinking="m.thinking || ''"
                :streaming="!!m.streaming"
                :has-content="!!m.content"
                :thinking-ms="m.thinkingMs || 0"
              />
              <div v-if="m.content" class="lc-md" v-html="renderMarkdown(m.content)"></div>
              <div v-else-if="m.streaming && !m.think" class="lc-typing"><span></span><span></span><span></span></div>
              <div v-if="m.error" class="lc-err">
                <span>{{ m.error }}</span>
                <button class="lc-retry" @click="retry">重试</button>
              </div>
              <div v-if="m.stopped" class="lc-meta">已停止</div>
              <div v-else-if="m.elapsedMs != null" class="lc-meta">耗时 {{ (m.elapsedMs / 1000).toFixed(1) }}s</div>
            </div>
            <LocalChatActions
              v-if="m.role === 'assistant' && !m.streaming && m.content && !m.error"
              :content="m.content"
              :disabled="streaming"
              @regenerate="onRegenerate"
            />
          </div>
        </div>
      </div>

      <div class="lc-input-area">
        <div class="lc-input-inner">
          <div v-if="showPreview" class="lc-preview">
            <div class="lc-preview-label">Markdown 预览</div>
            <div v-if="draft.trim()" class="lc-md" v-html="previewHtml"></div>
            <div v-else class="lc-preview-empty">输入内容后在此预览渲染效果</div>
          </div>
          <textarea
            ref="inputRef"
            v-model="draft"
            class="lc-input"
            rows="3"
            spellcheck="false"
            @keydown="onKeydown"
            @keydown.esc.stop
          ></textarea>
          <div class="lc-actions">
            <div class="lc-actions-left">
              <button
                type="button"
                class="lc-think-toggle"
                :class="{ on: thinkEnabled }"
                role="switch"
                :aria-checked="thinkEnabled"
                :disabled="streaming"
                :title="thinkEnabled ? '思考模式已开启：先输出思考过程再回答，更慢、更占显存；对后续提问生效' : '开启思考模式：先推理再回答，数学 / 逻辑题更有用，但明显更慢；对后续提问生效'"
                @click="thinkEnabled = !thinkEnabled"
              >
                <span class="lc-switch"><span class="lc-switch-knob"></span></span>
                <span>思考</span>
              </button>
              <LocalChatCtxSwitch
                :model-value="numCtx"
                :disabled="streaming"
                @update:model-value="setNumCtx"
              />
            </div>
            <button v-if="streaming" class="lc-btn lc-stop" @click="stop">停止</button>
            <button v-else class="lc-btn" :disabled="!draft.trim()" @click="onSend">发送</button>
          </div>
          <div class="lc-actions-sub">
            <button
              class="lc-tool lc-preview-toggle"
              :class="{ on: showPreview }"
              @click="showPreview = !showPreview"
            >
              {{ showPreview ? '隐藏预览' : '预览 Markdown' }}
            </button>
            <span class="lc-hint">Enter 发送 / Shift+Enter 换行</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.local-chat {
  display: flex;
  flex-direction: row;
  height: 100%;
  min-height: 0;
  background: #fff;
  color: #1e293b;
  font-size: 13px;
  overflow: hidden;
}
.lc-main {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #fff;
}
.lc-top {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  padding: 8px clamp(12px, 4%, 16px);
  border-bottom: 1px solid #f0f2f6;
  background: #fff;
}
.lc-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: #64748b;
}
.lc-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #cbd5e1;
}
.lc-status.available { color: #15803d; }
.lc-status.available .lc-dot { background: #22c55e; }
.lc-status.unavailable { color: #b45309; }
.lc-status.unavailable .lc-dot { background: #f59e0b; }
.lc-status.checking .lc-dot { background: #60a5fa; }
.lc-model {
  font-size: 11px;
  color: #64748b;
  background: #e8f0fe;
  border-radius: 6px;
  padding: 1px 6px;
  max-width: 170px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 思考模式开关（仅本地聊天，默认关闭；开启后思考增量走独立事件） */
.lc-think-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid #dbe2ee;
  background: #fff;
  color: #64748b;
  font-size: 12px;
  padding: 2px 8px 2px 5px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s, border-color 0.12s, color 0.12s;
}
.lc-think-toggle:hover:not(:disabled) { background: #f4f7fd; }
.lc-think-toggle:disabled { opacity: 0.55; cursor: default; }
.lc-think-toggle.on {
  background: #eef3ff;
  border-color: #9fb4e3;
  color: #3f5ca0;
  font-weight: 600;
}
.lc-switch {
  position: relative;
  flex: 0 0 auto;
  width: 26px;
  height: 15px;
  border-radius: 999px;
  background: #cbd5e1;
  transition: background 0.15s;
}
.lc-switch-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.2);
  transition: transform 0.15s;
}
.lc-think-toggle.on .lc-switch { background: #4b6cb7; }
.lc-think-toggle.on .lc-switch-knob { transform: translateX(11px); }
.lc-spacer { flex: 1; }
.lc-tool {
  border: 1px solid #cbd5e1;
  background: #fff;
  color: #475569;
  font-size: 12px;
  padding: 2px 9px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
}
.lc-tool:hover:not(:disabled) { background: #f1f5f9; }
.lc-tool:disabled { opacity: 0.5; cursor: default; }
.lc-banner {
  flex: 0 0 auto;
  padding: 6px 12px;
  background: #fffbeb;
  border-bottom: 1px solid #fde68a;
  color: #92400e;
  font-size: 12px;
}

.lc-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 20px clamp(12px, 4%, 24px);
  background: #fcfcfd;
}
/* 居中定宽消息列：提问靠右气泡、回答靠左通栏，避免两边隔太远 */
.lc-stream {
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.lc-msg { display: flex; flex-direction: column; gap: 4px; min-width: 0; max-width: 100%; }
.lc-msg.user { align-self: flex-end; align-items: flex-end; max-width: 82%; }
.lc-msg.assistant { align-self: stretch; align-items: stretch; }
.lc-role { font-size: 11px; color: #94a3b8; padding: 0 2px; }
.lc-bubble {
  border-radius: 12px;
  padding: 8px 13px;
  line-height: 1.65;
  max-width: 100%;
  min-width: 0;
  overflow-wrap: break-word;
  word-break: break-word;
}
.lc-msg.user .lc-bubble {
  background: #e8f0fe;
  border: 1px solid #d4e2fc;
  border-radius: 14px 14px 4px 14px;
}
.lc-msg.assistant .lc-bubble {
  padding: 12px 16px;
  background: #fff;
  border: 1px solid #e6eaf2;
  border-radius: 12px;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
}
.lc-typing { display: inline-flex; gap: 4px; padding: 4px 2px; }
.lc-typing span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #94a3b8;
  animation: lc-bounce 1s infinite ease-in-out;
}
.lc-typing span:nth-child(2) { animation-delay: 0.15s; }
.lc-typing span:nth-child(3) { animation-delay: 0.3s; }
@keyframes lc-bounce {
  0%, 80%, 100% { opacity: 0.3; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-3px); }
}
.lc-err {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #dc2626;
  font-size: 12px;
  margin-top: 4px;
}
.lc-retry {
  border: 1px solid #fecaca;
  background: #fef2f2;
  color: #dc2626;
  font-size: 12px;
  padding: 1px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.lc-retry:hover { background: #fee2e2; }
.lc-meta { font-size: 11px; color: #94a3b8; margin-top: 4px; }

.lc-input-area {
  flex: 0 0 auto;
  border-top: 1px solid #f0f2f6;
  background: #fff;
  padding: 10px clamp(12px, 4%, 24px) 14px;
}
.lc-input-inner {
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.lc-preview {
  border: 1px dashed #cbd5e1;
  border-radius: 8px;
  padding: 6px 10px;
  max-height: 160px;
  overflow-y: auto;
  background: #f8fafc;
}
.lc-preview-label { font-size: 11px; color: #94a3b8; margin-bottom: 4px; }
.lc-preview-empty { font-size: 12px; color: #94a3b8; }
.lc-input {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  min-height: 64px;
  max-height: 220px;
  padding: 9px 12px;
  border: 1.5px solid #e2e8f0;
  border-radius: 12px;
  font-size: 13px;
  line-height: 1.5;
  color: #1e293b;
  background: #fff;
  outline: none;
  font-family: inherit;
  transition: border-color 0.12s, box-shadow 0.12s;
}
.lc-input:focus {
  border-color: #4b6cb7;
  box-shadow: 0 0 0 3px rgba(75, 108, 183, 0.1);
}
.lc-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.lc-actions-left {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}
.lc-actions-left > * {
  height: 26px;
  box-sizing: border-box;
}
.lc-actions .lc-btn,
.lc-actions .lc-stop {
  flex: 0 0 auto;
  margin-left: auto;
  height: 26px;
  padding: 0 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}
.lc-actions-sub {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-top: -2px;
}
.lc-preview-toggle { flex: 0 0 auto; }
.lc-preview-toggle.on {
  background: #eef3ff;
  border-color: #9fb4e3;
  color: #3f5ca0;
}
.lc-hint {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
}
.lc-btn {
  border: none;
  background: #4b6cb7;
  color: #fff;
  font-size: 12px;
  padding: 6px 16px;
  border-radius: 8px;
  cursor: pointer;
}
.lc-btn:hover:not(:disabled) { background: #3f5ca0; }
.lc-btn:disabled { opacity: 0.5; cursor: default; }
.lc-stop { background: #64748b; }
.lc-stop:hover { background: #475569; }

/* ===== Markdown 渲染样式（v-html 内容）===== */
.lc-md { overflow-wrap: break-word; word-break: break-word; }
.lc-md :deep(p) { margin: 0 0 8px; }
.lc-md :deep(p:last-child) { margin-bottom: 0; }
.lc-md :deep(h1),
.lc-md :deep(h2),
.lc-md :deep(h3),
.lc-md :deep(h4),
.lc-md :deep(h5),
.lc-md :deep(h6) {
  margin: 10px 0 6px;
  font-weight: 700;
  line-height: 1.4;
  color: #0f172a;
}
.lc-md :deep(h1) { font-size: 17px; }
.lc-md :deep(h2) { font-size: 15px; }
.lc-md :deep(h3) { font-size: 14px; }
.lc-md :deep(h4),
.lc-md :deep(h5),
.lc-md :deep(h6) { font-size: 13px; }
.lc-md :deep(strong) { font-weight: 700; color: #0f172a; }
.lc-md :deep(em) { font-style: italic; }
.lc-md :deep(del) { text-decoration: line-through; color: #94a3b8; }
.lc-md :deep(ul),
.lc-md :deep(ol) { margin: 4px 0 8px; padding-left: 20px; }
.lc-md :deep(li) { margin: 2px 0; }
.lc-md :deep(code) {
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
  background: #f1f5f9;
  color: #b91c1c;
  padding: 1px 4px;
  border-radius: 4px;
}
.lc-md :deep(pre) {
  margin: 6px 0 8px;
  padding: 8px 10px;
  background: #0f172a;
  color: #e2e8f0;
  border-radius: 8px;
  overflow-x: auto;
  line-height: 1.5;
  text-align: left;
}
.lc-md :deep(pre code) {
  background: transparent;
  color: inherit;
  padding: 0;
  font-size: 12px;
}
.lc-md :deep(blockquote) {
  margin: 6px 0;
  padding: 4px 10px;
  border-left: 3px solid #cbd5e1;
  background: #f8fafc;
  color: #475569;
  text-align: left;
}
.lc-md :deep(hr) { border: none; border-top: 1px solid #e2e8f0; margin: 10px 0; }
.lc-md :deep(table) {
  border-collapse: collapse;
  width: 100%;
  margin: 6px 0 8px;
  font-size: 12px;
  text-align: left;
}
.lc-md :deep(th),
.lc-md :deep(td) {
  border: 1px solid #e2e8f0;
  padding: 4px 8px;
  text-align: left;
  vertical-align: top;
}
.lc-md :deep(th) { background: #f8fafc; font-weight: 600; }
.lc-md :deep(a) { color: #2563eb; text-decoration: underline; }

/* ===== 数学公式（KaTeX，见 src/utils/math.js）===== */
.lc-md :deep(.md-math-block) {
  margin: 8px 0;
  overflow-x: auto;
  overflow-y: hidden;
  text-align: center;
}
.lc-md :deep(.md-math-block-inline) {
  display: block;
  margin: 6px 0;
  overflow-x: auto;
  overflow-y: hidden;
  text-align: center;
}
.lc-md :deep(.md-math-inline) {
  display: inline-block;
  max-width: 100%;
  vertical-align: middle;
}
.lc-md :deep(.md-math .katex-display) { margin: 0; }
.lc-md :deep(.md-math-fallback) {
  white-space: pre-wrap;
  word-break: break-word;
}
</style>

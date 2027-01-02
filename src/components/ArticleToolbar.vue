<script setup>
import { computed, ref } from 'vue'
import PdfExportButton from './PdfExportButton.vue'
import pdfIcon from './icons/pdf文件.svg'

const props = defineProps({
  isEditing: Boolean,
  saving: Boolean,
  canSave: Boolean,
  timerDisplay: String,
  // 正文段落已读统计：{ unread, total }，分母为段尾是 . 的编号段
  readStats: { type: Object, default: () => ({ unread: 0, total: 0 }) },
  wordCount: Number,
  manualCardVisible: { type: Boolean, default: false },
  autoWordEnabled: { type: Boolean, default: false },
  hoverWordEnabled: { type: Boolean, default: false },
  fontSize: { type: Number, default: 16 },
  article: { type: Object, default: null },
  annotations: { type: Array, default: () => [] },
  // 批注章节横版开关（由 ArticlePage 持有，开关按钮在顶部工具栏）
  annotationsLandscape: { type: Boolean, default: true },
  // 原左侧浮动工具条的 6 个开关状态（状态实体仍由 ArticleReader / useWordTts 持有）
  drawMode: { type: Boolean, default: false },
  readSubtitleEnabled: { type: Boolean, default: false },
  audioStatusVisible: { type: Boolean, default: false },
  autoRedLine: { type: Boolean, default: false },
  autoPronounce: { type: Boolean, default: false },
})

const emit = defineEmits([
  'back',
  'startEdit',
  'cancelEdit',
  'saveEdit',
  'toggleTimer',
  'toggleManualWord',
  'toggleAutoWord',
  'toggleHoverWord',
  'changeFontSize',
  'toggleBookmarks',
  'toggleReadSubtitle',
  'toggleAudioStatus',
  'toggleAutoRedLine',
  'toggleAutoPronounce',
  'toggleAnnotationsLandscape',
])

function onLookupCommand(command) {
  if (command === 'manual') emit('toggleManualWord')
  else if (command === 'auto') emit('toggleAutoWord')
  else if (command === 'hover') emit('toggleHoverWord')
}

const pdfExportRef = ref(null)
// 抽屉按钮高亮：任一阅读工具开关处于开启态即点亮（批注横版默认开启，不计入）
const toolsActive = computed(
  () => props.readSubtitleEnabled || props.audioStatusVisible || props.autoRedLine || props.autoPronounce,
)
function onExportCommand(command) {
  if (command === 'pdf') pdfExportRef.value?.handleExport()
  else if (command === 'video') {
    const id = props.article?.id
    if (!id) return
    window.open(`/video-demo?article=${encodeURIComponent(id)}`, '_blank')
  }
}
</script>

<template>
  <div class="reader-toolbar">
    <div class="toolbar-left">
      <el-button text size="small" @click="emit('back')">
        <span class="back-arrow">←</span>&nbsp;返回列表
      </el-button>
      <template v-if="!isEditing">
        <el-button
          class="act-edit"
          text
          size="small"
          title="编辑文章"
          @click="emit('startEdit')"
        >
          <svg viewBox="0 0 1024 1024" width="14" height="14" fill="currentColor" style="margin-right:4px;vertical-align:-1px">
            <path d="M469.333333 128a42.666667 42.666667 0 0 1 0 85.333333H213.333333v597.333334h597.333334v-256l0.298666-4.992A42.666667 42.666667 0 0 1 896 554.666667v256a85.333333 85.333333 0 0 1-85.333333 85.333333H213.333333a85.333333 85.333333 0 0 1-85.333333-85.333333V213.333333a85.333333 85.333333 0 0 1 85.333333-85.333333z m414.72 12.501333a42.666667 42.666667 0 0 1 0 60.330667L491.861333 593.066667a42.666667 42.666667 0 0 1-60.330666-60.330667l392.192-392.192a42.666667 42.666667 0 0 1 60.330666 0z"/>
          </svg>
          编辑
        </el-button>
        <span class="font-size-group">
          <el-button size="small" title="缩小字号" @click="emit('changeFontSize', -1)">A−</el-button>
          <span class="fs-value">{{ fontSize }}</span>
          <el-button size="small" title="增大字号" @click="emit('changeFontSize', 1)">A+</el-button>
        </span>
        <span class="toolbar-divider" aria-hidden="true"></span>
        <!-- 抽屉按钮：点击展开 / 收起阅读工具组（6 个开关按钮），点外部或 Esc 关闭 -->
        <el-dropdown
          trigger="click"
          placement="bottom-start"
          :hide-on-click="false"
          :popper-style="{ zIndex: 9600 }"
        >
          <el-button
            size="small"
            class="tools-trigger"
            title="阅读工具（书签 / 朗读双语字幕 / 音频准备情况 / 划词自动加线 / 查词后自动发音 / 批注章节横版）"
            :type="toolsActive ? 'primary' : ''"
          >
            <svg class="tools-trigger-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 6h16M4 12h16M4 18h16" />
              <circle cx="9" cy="6" r="2" fill="#fff" />
              <circle cx="15" cy="12" r="2" fill="#fff" />
              <circle cx="8" cy="18" r="2" fill="#fff" />
            </svg>
            工具
            <svg class="lookup-caret" viewBox="0 0 10 6" width="9" height="6" aria-hidden="true">
              <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </el-button>
          <template #dropdown>
            <div class="tools-panel">
              <button class="tb-tool" title="书签" @click="emit('toggleBookmarks')">
                <img class="tb-tool-icon" src="/list.png" alt="" width="16" height="16" />
                <span class="tb-tool-label">书签</span>
              </button>
              <button
                class="tb-tool"
                :class="{ active: readSubtitleEnabled }"
                :title="`朗读双语字幕：当前${readSubtitleEnabled ? '开启' : '关闭'}，点击切换（仅笔记卡片覆盖的句子显示英文原句 + 中文译文，英文在上，可拖到网页任意位置）`"
                @click="emit('toggleReadSubtitle')"
              >
                <svg class="tb-tool-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="2" y="5" width="20" height="14" rx="2" />
                  <path d="M6 10h8M6 14h5" />
                  <path d="M17 14h1" />
                </svg>
                <span class="tb-tool-label">字幕</span>
              </button>
              <button
                class="tb-tool"
                :class="{ active: audioStatusVisible }"
                :title="audioStatusVisible ? '关闭音频准备情况面板' : '查看音频准备情况'"
                @click="emit('toggleAudioStatus')"
              >
                <svg class="tb-tool-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 20V10" />
                  <path d="M10 20V4" />
                  <path d="M16 20v-7" />
                  <path d="M22 20H2" />
                </svg>
                <span class="tb-tool-label">音频</span>
              </button>
              <button
                v-if="drawMode"
                class="tb-tool"
                :class="{ active: autoRedLine }"
                :title="`划词自动添加红线：当前${autoRedLine ? '开启' : '关闭'}，点击切换（开启后正文划词松手即自动加线，再次划同一处取消；状态重启后保持）`"
                @click="emit('toggleAutoRedLine')"
              >
                <svg class="tb-tool-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M3 17c1.5-2 3-2 4.5 0s3 2 4.5 0 3-2 4.5 0 3 2 4.5 0" />
                  <path d="M8 3v6M6 4h4M6 8h4" />
                </svg>
                <span class="tb-tool-label">自动加线</span>
              </button>
              <button
                class="tb-tool"
                :class="{ active: autoPronounce }"
                :title="`查词后自动发音：当前${autoPronounce ? '开启' : '关闭'}，点击切换（自动/手动查词通用）`"
                @click="emit('toggleAutoPronounce')"
              >
                <svg class="tb-tool-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                  <path v-if="autoPronounce" d="M15.5 8.5a5 5 0 0 1 0 7" />
                  <path v-if="autoPronounce" d="M18.5 5.5a9 9 0 0 1 0 13" />
                  <path v-if="!autoPronounce" d="m17 9 5 6m0-6-5 6" />
                </svg>
                <span class="tb-tool-label">自动发音</span>
              </button>
              <button
                class="tb-tool"
                :class="{ active: annotationsLandscape }"
                :title="`批注章节横版排版（PDF）：当前${annotationsLandscape ? '开启' : '关闭'}，点击切换`"
                @click="emit('toggleAnnotationsLandscape')"
              >
                <svg class="tb-tool-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="2" y="6" width="20" height="12" rx="2" />
                  <path d="M6 10h8M6 14h5" />
                </svg>
                <span class="tb-tool-label">批注横版</span>
              </button>
            </div>
          </template>
        </el-dropdown>
      </template>
      <template v-else>
        <el-button size="small" @click="emit('cancelEdit')">Cancel</el-button>
        <el-button
          size="small"
          type="primary"
          :disabled="!canSave"
          :loading="saving"
          @click="emit('saveEdit')"
        >✓ Save</el-button>
      </template>
    </div>

    <div class="toolbar-right">
      <template v-if="!isEditing">
        <button
          class="timer-badge"
          type="button"
          title="点击开始 / 停止计时"
          @click="emit('toggleTimer')"
        ><span class="timer-badge-label">计时</span><span class="timer-badge-time">{{ timerDisplay }}</span></button>
        <span class="read-progress" title="未读段落数 / 参与编号的段落总数">未读 {{ readStats.unread }}/{{ readStats.total }}</span>
        <span class="word-count">{{ wordCount }} words</span>
        <el-dropdown trigger="click" @command="onLookupCommand">
          <el-button
            size="small"
            title="查词设置：手动查词 / 划词自动查词 / 悬停查词"
            :type="manualCardVisible || autoWordEnabled || hoverWordEnabled ? 'primary' : ''"
          >
            查词
            <svg class="lookup-caret" viewBox="0 0 10 6" width="9" height="6" aria-hidden="true">
              <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="manual">
                <span class="lookup-menu-item">
                  <span>手动查词 <span class="lookup-key">Ctrl+Shift+Z</span></span>
                  <span :class="manualCardVisible ? 'lookup-on' : 'lookup-off'">{{ manualCardVisible ? '开' : '关' }}</span>
                </span>
              </el-dropdown-item>
              <el-dropdown-item command="auto" divided>
                <span class="lookup-menu-item">
                  <span>自动查词 <span class="lookup-key">T</span></span>
                  <span :class="autoWordEnabled ? 'lookup-on' : 'lookup-off'">{{ autoWordEnabled ? '开' : '关' }}</span>
                </span>
              </el-dropdown-item>
              <el-dropdown-item command="hover" divided>
                <span class="lookup-menu-item">
                  <span>悬停查词 <span class="lookup-key">Ctrl+Shift+T</span></span>
                  <span :class="hoverWordEnabled ? 'lookup-on' : 'lookup-off'">{{ hoverWordEnabled ? '开' : '关' }}</span>
                </span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-dropdown
          trigger="click"
          placement="bottom-end"
          :popper-style="{ zIndex: 9600 }"
          @command="onExportCommand"
        >
          <el-button size="small" class="export-dropdown-btn" title="导出：PDF / 视频">
            <span class="export-label">导出</span>
            <svg class="export-caret" viewBox="0 0 10 6" width="9" height="6" aria-hidden="true">
              <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="pdf">
                <span class="export-menu-item">
                  <img :src="pdfIcon" class="export-menu-icon" alt="" aria-hidden="true" />
                  <span>导出 PDF</span>
                </span>
              </el-dropdown-item>
              <el-dropdown-item command="video" divided>
                <span class="export-menu-item">
                  <svg class="export-menu-icon" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                    <path d="M3 5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v3l5-3v12l-5-3v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5z"/>
                  </svg>
                  <span>生成视频</span>
                </span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <!-- PDF 导出逻辑仍由此组件持有，隐藏复用其 handleExport（状态灯与提示一并保留） -->
        <PdfExportButton
          ref="pdfExportRef"
          class="pdf-export-hidden"
          :article="article"
          :annotations="annotations"
          :annotations-landscape="annotationsLandscape"
        />
      </template>
      <template v-else>
        <span class="edit-indicator">编辑中…</span>
      </template>
    </div>
  </div>
</template>

<style scoped>
.reader-toolbar {
  width: 100%;
  max-width: 960px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 16px;
  margin-bottom: 0;
  min-height: 40px;
  background: #fff;
  border: 1px solid #ebeef5;
  border-bottom: none;
  border-radius: 12px 12px 0 0;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.06);
  box-sizing: border-box;
}
.toolbar-left,
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  /* 关闭换行：禁止工具栏换行导致高度/布局扰动 */
  flex-wrap: nowrap;
  min-width: 0;
  white-space: nowrap;
}
.back-arrow {
  font-size: 15px;
  transition: transform 0.2s ease;
}
.toolbar-left .el-button:hover .back-arrow {
  transform: translateX(-3px);
}
.font-size-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 4px;
  user-select: none;
}
.fs-value {
  font-size: 15px;
  color: #8a7a66;
  min-width: 16px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
/* 顶部栏「阅读工具」抽屉按钮 + 展开面板（原左侧浮动工具条的 6 个开关按钮移入） */
.toolbar-divider {
  width: 1px;
  height: 18px;
  margin: 0 4px;
  background: #ebeef5;
  flex: none;
}
.tools-trigger {
  display: inline-flex;
  align-items: center;
}
.tools-trigger-icon {
  margin-right: 4px;
  flex: none;
}
.tools-panel {
  display: grid;
  grid-template-columns: repeat(3, 68px);
  gap: 6px;
  padding: 8px;
}
.tb-tool {
  padding: 5px 2px;
  border: 1px solid #d4c5b0;
  border-radius: 8px;
  background: #fff;
  color: #606266;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.tb-tool:hover {
  background: #f0e8d8;
  border-color: #8b3a2a;
}
.tb-tool.active {
  background: #e6f0ff;
  color: #409eff;
  border-color: #409eff;
}
.tb-tool-icon {
  display: block;
  width: 16px;
  height: 16px;
  object-fit: contain;
}
.tb-tool-label {
  font-size: 11px;
  line-height: 1.2;
  white-space: nowrap;
}
.word-count {
  font-size: 12px;
  color: #909399;
  white-space: nowrap;
  user-select: none;
  margin: 0 4px;
}
/* 计时徽章：标签 + 时间合并为一个圆角小块，减少工具栏占用；运行中变红底以示区分。 */
.timer-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border: 1px solid #dcdfe6;
  border-radius: 12px;
  background: #f5f7fa;
  cursor: pointer;
  font-size: 12px;
  line-height: 18px;
  color: #606266;
  white-space: nowrap;
  user-select: none;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.timer-badge:hover {
  background: #eef1f5;
}
.timer-badge-label {
  opacity: 0.85;
}
.timer-badge-time {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
/* 未读段落统计：紧跟计时徽章的纯文字，不可点击 */
.read-progress {
  font-size: 12px;
  color: #606266;
  white-space: nowrap;
  user-select: none;
  font-variant-numeric: tabular-nums;
}
.export-dropdown-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.export-caret {
  display: block;
}
.export-menu-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.export-menu-icon {
  width: 16px;
  height: 16px;
  flex: none;
}
/* PDF 导出组件仅复用其 handleExport / 状态检测，按钮本体不显示 */
.pdf-export-hidden {
  display: none;
}
.edit-indicator {
  font-size: 12px;
  color: #e6a23c;
  font-weight: 500;
  user-select: none;
}
.lookup-caret {
  margin-left: 4px;
  vertical-align: 1px;
}
.lookup-menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  min-width: 180px;
}
.lookup-key {
  font-size: 11px;
  color: #909399;
  margin-left: 6px;
}
.lookup-on {
  color: #67c23a;
  font-weight: 600;
}
.lookup-off {
  color: #909399;
}
</style>

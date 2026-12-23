<script setup>
import { ref, watch, nextTick } from 'vue'

const props = defineProps({
  annotation: { type: Object, default: () => ({}) },
  visible: { type: Boolean, default: false },
  position: { type: Object, default: () => ({ x: 0, y: 0 }) },
  startEditing: { type: Boolean, default: false },
  // 只读：集中卡片三栏列表用，仅查看注释，禁止编辑与删除
  readonly: { type: Boolean, default: false },
})

const emit = defineEmits(['close', 'save', 'delete', 'editStarted', 'editing-changed'])

const cardRef = ref(null)
const textareaRef = ref(null)
const adjustedPos = ref({ x: 0, y: 0, placeAbove: false })
const isEditing = ref(false)
const editNote = ref('')

// 卡片显示/隐藏
watch(() => props.visible, async (val) => {
  if (val) {
    isEditing.value = false
    editNote.value = props.annotation.note || ''
    await nextTick()
    adjustPosition()
    // 工具栏创建批注时，直接进入编辑模式（只读卡片不进入）
    if (props.startEditing && !props.readonly) {
      await nextTick()
      startEdit()
      emit('editStarted')
    }
  } else {
    // 关闭时如果在编辑中，自动保存
    if (isEditing.value && props.annotation.id) {
      emit('save', props.annotation.id, editNote.value)
      isEditing.value = false
    }
  }
})

watch(() => props.position, () => {
  if (props.visible) nextTick(() => adjustPosition())
}, { deep: true })

// 进入编辑模式时自动聚焦，通知父组件编辑状态
watch(isEditing, async (val) => {
  emit('editing-changed', val)
  if (val) {
    await nextTick()
    textareaRef.value?.focus()
  }
})

function adjustPosition() {
  if (!cardRef.value) return
  const vw = window.innerWidth
  const vh = window.innerHeight
  const gap = 8
  const margin = 16
  const maxW = Math.min(360, vw - margin * 2)

  let x = props.position.x
  if (x + maxW > vw - margin) x = vw - margin - maxW
  if (x < margin) x = margin

  let y = props.position.y + gap
  let placeAbove = false
  if (y + 200 > vh - margin) {
    placeAbove = true
    y = props.position.y - gap
  }
  if (y < margin) { placeAbove = false; y = margin }

  adjustedPos.value = { x, y, placeAbove }

  nextTick(() => {
    if (!cardRef.value) return
    // 用不受 transform 影响的布局尺寸：入场动画带 scale(0.95)，
    // getBoundingClientRect() 会读到缩放后的宽高，导致边界修正偏差、整卡文字漂移
    const w = cardRef.value.offsetWidth
    const h = cardRef.value.offsetHeight
    const r = { left: adjustedPos.value.x, top: adjustedPos.value.y, width: w, height: h, bottom: adjustedPos.value.y + h }

    if (!adjustedPos.value.placeAbove && r.bottom > vh - margin) {
      adjustedPos.value = { x: adjustedPos.value.x, y: props.position.y - r.height - gap, placeAbove: true }
      if (adjustedPos.value.y < margin) adjustedPos.value = { ...adjustedPos.value, y: margin, placeAbove: false }
    }
    if (adjustedPos.value.placeAbove && r.bottom > vh - margin) {
      adjustedPos.value = { ...adjustedPos.value, y: vh - margin - r.height }
    }
    if (adjustedPos.value.y < margin) adjustedPos.value = { ...adjustedPos.value, y: margin }
    if (adjustedPos.value.x + r.width > vw - margin) adjustedPos.value = { ...adjustedPos.value, x: vw - margin - r.width }
    if (adjustedPos.value.x < margin) adjustedPos.value = { ...adjustedPos.value, x: margin }
  })
}

function startEdit() {
  if (props.readonly) return
  editNote.value = props.annotation.note || ''
  // 锁定当前尺寸避免编辑模式卡片变形
  if (cardRef.value) {
    // 用 offsetWidth/offsetHeight 取布局尺寸，避免入场动画 transform: scale() 污染锁定值
    cardRef.value.style.width = cardRef.value.offsetWidth + 'px'
    cardRef.value.style.minHeight = cardRef.value.offsetHeight + 'px'
  }
  isEditing.value = true
}

function saveNote() {
  emit('save', props.annotation.id, editNote.value)
  // 解锁尺寸
  if (cardRef.value) {
    cardRef.value.style.width = ''
    cardRef.value.style.minHeight = ''
  }
  isEditing.value = false
}

// 编辑框键盘：Enter 保存，Shift+Enter 换行
function onTextareaKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    saveNote()
  }
}

// q 键删除批注已上移到 ArticlePage.onAnnotShortcut 统一仲裁：
// 红线优先（inject 回调），其次按高亮 → 下划线逐条删；此处不再单独监听，避免一次按键删两条。
// 编辑 textarea 时 ArticlePage 的输入框守卫会让 q 正常输入文字。
</script>

<template>
  <Transition :name="adjustedPos.placeAbove ? 'card-up' : 'card-down'">
    <div
      v-if="visible"
      ref="cardRef"
      class="annot-card"
      :class="{ 'place-above': adjustedPos.placeAbove, 'is-editing': isEditing }"
      :style="{ left: adjustedPos.x + 'px', top: adjustedPos.y + 'px' }"
      @wheel.prevent.stop
      @click.stop
      @mouseenter="$emit('mouseenter')"
      @mouseleave="$emit('mouseleave')"
    >
      <div class="card-arrow"></div>

      <!-- 查看模式：显示注释内容；非只读时点击可进入编辑 -->
      <template v-if="!isEditing">
        <div
          v-if="annotation.note"
          class="card-note"
          :class="{ 'is-readonly': readonly }"
          @click="!readonly && startEdit()"
        >
          {{ annotation.note }}
        </div>
        <div
          v-else
          class="card-note-empty"
          :class="{ 'is-readonly': readonly }"
          @click="!readonly && startEdit()"
        >
          {{ readonly ? '暂无注释' : '暂无注释，点击编辑' }}
        </div>
      </template>

      <!-- 编辑模式 -->
      <template v-else>
        <textarea
          ref="textareaRef"
          v-model="editNote"
          class="card-textarea"
          placeholder="输入注释内容..."
          rows="3"
        @blur="saveNote"
        @keydown="onTextareaKeydown"
        ></textarea>
      </template>
    </div>
  </Transition>
</template>

<style scoped>
.annot-card {
  position: fixed;
  z-index: 9998;
  min-width: 300px;
  max-width: 440px;
  max-height: 85vh;
  overflow-y: auto;
  background: linear-gradient(145deg, #fefefe 0%, #f9f7f4 100%);
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 14px;
  box-shadow:
    0 4px 6px rgba(0, 0, 0, 0.04),
    0 10px 30px rgba(0, 0, 0, 0.08),
    0 20px 60px rgba(0, 0, 0, 0.06);
  padding: 14px 16px 12px;
  font-size: 13px;
  color: #2d3748;
  box-sizing: border-box;
  overflow-wrap: break-word;
  word-break: break-word;
}

.card-arrow {
  position: absolute;
  left: 24px;
  width: 0;
  height: 0;
  border-left: 9px solid transparent;
  border-right: 9px solid transparent;
}
.annot-card:not(.place-above) .card-arrow {
  top: -9px;
  border-bottom: 9px solid #fefefe;
  filter: drop-shadow(0 -2px 2px rgba(0, 0, 0, 0.03));
}
.annot-card.place-above .card-arrow {
  bottom: -9px;
  border-top: 9px solid #f9f7f4;
  filter: drop-shadow(0 2px 2px rgba(0, 0, 0, 0.03));
}

.card-note {
  font-family: 'Georgia', 'Times New Roman', serif;
  font-size: 0.9rem;
  color: #2d3748;
  line-height: 1.7;
  padding: 6px 4px;
  white-space: pre-wrap;
  cursor: pointer;
  border-radius: 8px;
  transition: background 0.2s, box-shadow 0.2s;
}
.card-note:hover {
  background: rgba(139, 58, 42, 0.04);
  box-shadow: inset 0 0 0 1px rgba(139, 58, 42, 0.08);
}

.card-note-empty {
  font-family: 'Georgia', 'Times New Roman', serif;
  font-size: 0.9rem;
  color: #a0aec0;
  font-style: italic;
  padding: 6px 4px;
  cursor: pointer;
  border-radius: 8px;
  transition: all 0.2s;
}
.card-note-empty:hover {
  background: rgba(0, 0, 0, 0.03);
  color: #718096;
}
/* 只读卡片（集中卡片三栏列表）：去掉「可点击编辑」的视觉暗示 */
.card-note.is-readonly,
.card-note-empty.is-readonly {
  cursor: default;
}
.card-note.is-readonly:hover,
.card-note-empty.is-readonly:hover {
  background: transparent;
  box-shadow: none;
}
.card-note-empty.is-readonly:hover {
  color: #a0aec0;
}

.annot-card.is-editing {
  display: flex;
  flex-direction: column;
}
/* 编辑模式沿用阅读模式的 .card-note 样式：同一套字体 / 字号 / 行高 / 内边距 /
   透明底色，避免出现白底输入框破坏卡片观感；聚焦提示与阅读态 hover 一致 */
.card-textarea {
  flex: 1;
  width: 100%;
  padding: 6px 4px;
  border: none;
  border-radius: 8px;
  font-family: 'Georgia', 'Times New Roman', serif;
  font-size: 0.9rem;
  line-height: 1.7;
  color: #2d3748;
  background: transparent;
  outline: none;
  resize: none;
  box-sizing: border-box;
  min-height: 0;
  max-height: 60vh;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: break-word;
  transition: background 0.2s, box-shadow 0.2s;
}
.card-textarea:focus {
  background: rgba(139, 58, 42, 0.04);
  box-shadow: inset 0 0 0 1px rgba(139, 58, 42, 0.08);
}
.card-textarea::placeholder {
  color: #a0aec0;
  font-style: italic;
}

/* 过渡动画 — 向下展开：只过渡 opacity/transform，
   避免 left/top/width/min-height 被一起动画化造成内容文字漂移 */
.card-down-enter-active { transition: opacity 0.25s cubic-bezier(0.16, 1, 0.3, 1), transform 0.25s cubic-bezier(0.16, 1, 0.3, 1); }
.card-down-leave-active { transition: opacity 0.15s ease-in, transform 0.15s ease-in; }
.card-down-enter-from { opacity: 0; transform: translateY(10px) scale(0.95); }
.card-down-leave-to { opacity: 0; transform: translateY(-6px) scale(0.95); }

/* 过渡动画 — 向上展开 */
.card-up-enter-active { transition: opacity 0.25s cubic-bezier(0.16, 1, 0.3, 1), transform 0.25s cubic-bezier(0.16, 1, 0.3, 1); }
.card-up-leave-active { transition: opacity 0.15s ease-in, transform 0.15s ease-in; }
.card-up-enter-from { opacity: 0; transform: translateY(-10px) scale(0.95); }
.card-up-leave-to { opacity: 0; transform: translateY(6px) scale(0.95); }

</style>

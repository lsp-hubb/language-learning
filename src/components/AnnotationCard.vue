<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { computeFloatingPos } from '@/utils/floatingCardPos'

const props = defineProps({
  annotation: { type: Object, default: () => ({}) },
  visible: { type: Boolean, default: false },
  position: { type: Object, default: () => ({ x: 0, y: 0 }) },
  startEditing: { type: Boolean, default: false },
  // 只读：集中卡片三栏列表用，仅查看注释，禁止编辑与删除
  readonly: { type: Boolean, default: false },
  // 翻到上方时避让锚点整行的高度（随正文字号调整）
  anchorPad: { type: Number, default: 24 },
})

const emit = defineEmits(['close', 'save', 'delete', 'editStarted', 'editing-changed'])

const cardRef = ref(null)
const textareaRef = ref(null)
const adjustedPos = ref({ x: 0, y: 0, placeAbove: false })
const isEditing = ref(false)
const editNote = ref('')

// 查看 / 编辑共用一个 textarea：空态提示随状态切换
const placeholderText = computed(() => {
  if (isEditing.value) return '输入注释内容...'
  return props.readonly ? '暂无注释' : '暂无注释，点击编辑'
})

// 卡片显示/隐藏
watch(() => props.visible, async (val) => {
  if (val) {
    isEditing.value = false
    editNote.value = props.annotation.note || ''
    await nextTick()
    autoSizeTextarea()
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

// 外部回填 note（如查词结果注入）时同步查看态显示；编辑态不覆盖用户输入
watch(() => props.annotation?.note, (val) => {
  if (!isEditing.value) {
    editNote.value = val || ''
    nextTick(() => { autoSizeTextarea(); adjustPosition() })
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

// 内容变化即自适应高度，且自身不出现滚动条：
// 否则 Windows 垂直滚动条会占掉约 15px 宽度，把行尾字符挤到下一行
watch(editNote, () => nextTick(() => { autoSizeTextarea(); adjustPosition() }))

function autoSizeTextarea() {
  const el = textareaRef.value
  if (!el) return
  // 先压到 0 再读 scrollHeight，让高度严格贴合内容、不产生空白行
  el.style.height = '0px'
  el.style.height = el.scrollHeight + 'px'
}

// 与查词卡片 / 原型词面板共用同一套贴边 / 翻上 / 贴顶逻辑：底部放不下就翻到选区上方
function adjustPosition() {
  if (!cardRef.value) return
  adjustedPos.value = computeFloatingPos(props.position.x, props.position.y, {
    estHeight: 80,
    anchorPad: props.anchorPad,
  })
  nextTick(() => {
    if (!cardRef.value) return
    // 用布局尺寸 offsetWidth/offsetHeight 做边界修正，避免受临时 transform 影响
    adjustedPos.value = computeFloatingPos(props.position.x, props.position.y, {
      width: cardRef.value.offsetWidth,
      height: cardRef.value.offsetHeight,
      anchorPad: props.anchorPad,
    })
  })
}

function startEdit() {
  if (props.readonly || isEditing.value) return
  editNote.value = props.annotation.note || ''
  isEditing.value = true
}

function saveNote() {
  // 仅在编辑态失焦时保存；查看态 readonly 的失焦不触发保存
  if (!isEditing.value) return
  emit('save', props.annotation.id, editNote.value)
  isEditing.value = false
}

// 编辑框键盘：Enter 保存，Shift+Enter 换行
function onTextareaKeydown(e) {
  if (!isEditing.value) return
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

      <!-- 查看 / 编辑共用同一个 textarea：同一套样式，彻底消除两态渲染差异 -->
      <textarea
        ref="textareaRef"
        v-model="editNote"
        class="card-note"
        :class="{ 'is-readonly': readonly, 'is-editing': isEditing }"
        :readonly="readonly || !isEditing"
        :placeholder="placeholderText"
        rows="1"
        @click="!readonly && !isEditing && startEdit()"
        @blur="saveNote"
        @keydown="onTextareaKeydown"
      ></textarea>
    </div>
  </Transition>
</template>

<style scoped>
.annot-card {
  position: fixed;
  z-index: 9998;
  min-width: 300px;
  max-width: 440px;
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

/* 查看 / 编辑共用一个 textarea，字体 / 行高 / 内边距 / 盒模型只有这一套，
   彻底消除 div↔textarea 切换带来的字距偏移、滚动条与多一行问题。
   textarea 作为表单控件默认不继承 body 的字体平滑 / text-rendering，需显式补齐 */
.card-note {
  display: block;
  width: 100%;
  font-family: 'Georgia', 'Times New Roman', serif;
  font-size: 0.9rem;
  font-weight: normal;
  line-height: 1.7;
  color: #2d3748;
  padding: 6px 4px;
  border: none;
  border-radius: 8px;
  box-sizing: border-box;
  margin: 0;
  text-indent: 0;
  letter-spacing: normal;
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: break-word;
  background: transparent;
  outline: none;
  resize: none;
  overflow: hidden;
  cursor: pointer;
}
.card-note.is-editing {
  cursor: text;
}
.card-note::placeholder {
  color: #a0aec0;
  font-style: italic;
}
/* 只读卡片（集中卡片三栏列表）：去掉「可点击编辑」的视觉暗示 */
.card-note.is-readonly {
  cursor: default;
}
.card-note.is-readonly::placeholder {
  color: #a0aec0;
}

/* 过渡动画：仅淡入淡出，不做 scale / 位移，
   彻底消除缩放以卡片中心放大时每行文字向右下扩散的抖动，与正文静态文本一致 */
.card-down-enter-active,
.card-up-enter-active { transition: opacity 0.2s ease-out; }
.card-down-leave-active,
.card-up-leave-active { transition: opacity 0.12s ease-in; }
.card-down-enter-from,
.card-up-enter-from,
.card-down-leave-to,
.card-up-leave-to { opacity: 0; }

</style>

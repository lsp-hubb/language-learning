<script setup>
import { ref, watch, nextTick, computed, onUnmounted } from 'vue'
import { lookupWord, fetchSuggestions } from '@/api'
import { useWordTts, playWordAudioFor } from '@/composables/useWordTts'
import { isLongQuery, lookupErrorMessage } from '@/utils/wordQuery'
import { copyText, showCopyTip } from '@/utils/clipboard'
import searchIcon from './icons/搜索.svg'

const props = defineProps({
  visible: { type: Boolean, default: false },
  autoQueryText: { type: String, default: '' },
})

const emit = defineEmits(['close', 'auto-query-consumed'])

// 统一 TTS 逻辑（浏览器直连有道预加载 / 播放 / 卸载回收）
const { playAudio, autoPlayAudio } = useWordTts()

const cardRef = ref(null)
const inputRef = ref(null)
const query = ref('')
const result = ref({})
const loading = ref(false)
const dragging = ref(false)
const cardPos = ref(calcPosition())
// 联想词
const suggestions = ref([])
const sugIndex = ref(-1)  // -1 表示无选中
const sugPos = ref({ x: 0, y: 0, w: 0 })
const sugListRef = ref(null)  // 联想词浮层容器，用于键盘上下键时滚动高亮项
let sugTimer = null

let dragStartX = 0, dragStartY = 0, dragOrigX = 0, dragOrigY = 0
let abortController = null
let lookupToken = 0          // 请求序号守卫：只有最新请求的回包能写入 result/loading
let suggestController = null // 联想词请求 abort + 竞态控制
let suggestToken = 0

watch(() => props.visible, async (val) => {
  if (val) {
    query.value = ''
    result.value = {}
    loading.value = false
    suggestions.value = []
    sugIndex.value = -1
    cardPos.value = calcPosition()
    await nextTick()
    clampCardPos()
    inputRef.value?.focus()
  } else {
    if (cardRef.value) {
      const r = cardRef.value.getBoundingClientRect()
      savePos(r.left, r.top)
    }
  }
})

// 选中文本自动填充查询
watch(() => props.autoQueryText, (text) => {
  if (!props.visible || !text) return
  // 相同单词重复选中：不再重复查词（避免 mouseup 重复清空 result），
  // 但必须通知父级消费掉该文本，否则 manualQueryText 残留、下次选中同词不触发 watch。
  if (text === query.value && result.value.word) {
    emit('auto-query-consumed')
    return
  }
  query.value = text
  hideSuggestions()
  doLookup().finally(() => {
    emit('auto-query-consumed')
  })
})

const POS_KEY = '_manual_word_card_pos'

function loadSavedPos() {
  try {
    const saved = localStorage.getItem(POS_KEY)
    if (saved) return JSON.parse(saved)
  } catch {}
  return null
}
function savePos(x, y) {
  try { localStorage.setItem(POS_KEY, JSON.stringify({ x, y })) } catch {}
}

function calcPosition() {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const margin = 16
  const saved = loadSavedPos()
  let x, y
  if (saved) {
    x = saved.x
    y = saved.y
  } else {
    x = (vw - 360) / 2
    y = Math.max(margin, (vh - 300) / 2)
  }
  if (x < margin) x = margin
  if (x + 360 > vw - margin) x = vw - margin - 360
  if (y < margin) y = margin
  if (y + 200 > vh - margin) y = vh - margin - 200
  return { x, y }
}

// 卡片内容高度随查词结果变化：按真实尺寸做底部防裁切，超出视口就整体上移（不压到底部）
function clampCardPos() {
  if (!cardRef.value || !props.visible) return
  const margin = 16
  const vw = window.innerWidth
  const vh = window.innerHeight
  const { offsetWidth: w, offsetHeight: h } = cardRef.value
  let { x, y } = cardPos.value
  if (y + h > vh - margin) y = Math.max(margin, vh - margin - h)
  if (y < margin) y = margin
  if (x + w > vw - margin) x = Math.max(margin, vw - margin - w)
  if (x < margin) x = margin
  cardPos.value = { x, y }
}
watch([result, loading], () => nextTick(clampCardPos), { deep: true })

async function doLookup() {
  const word = query.value.trim()
  if (!word) return
  hideSuggestions()
  if (abortController) abortController.abort()
  abortController = new AbortController()
  const token = ++lookupToken
  loading.value = true
  result.value = {}
  try {
    const res = await lookupWord(word, abortController.signal)
    if (token !== lookupToken) return // 旧请求回包，丢弃
    result.value = res
    if (res.word) nextTick(() => autoPlayAudio(res.word))
  } catch (err) {
    if (err.name === 'AbortError') return
    if (token !== lookupToken) return
    result.value = { error: lookupErrorMessage(err) }
  } finally {
    // 无论成功、失败还是被 abort，都只关闭「当前请求」的 loading，
    // 且不影响更新的请求（token 守卫），避免永久「查询中...」
    if (token === lookupToken) loading.value = false
  }
}

// 错误态点击重试：复用当前输入框内容重新查词
function retryLookup() {
  doLookup()
}

const errorText = computed(() => (result.value.error ? lookupErrorMessage({ message: result.value.error }) : ''))
// 目标词是否有有效释义（仅人名意思被服务端过滤后 definitions/translation 均为空）：
// 无有效释义时不显示目标词条目，但若存在原型词补充仍保留其分区。
const hasMainDef = computed(() => (result.value.definitions?.length ?? 0) > 0 || !!result.value.translation)
// 原型词补充：过滤掉无释义的原型词（仅人名意思被服务端过滤后只剩音标）
const visiblePrototypes = computed(() =>
  (result.value.prototypes || []).filter((p) => (p.definitions?.length ?? 0) > 0 || !!p.translation),
)

// 右键复制单个词条（由大容器 div 触发，含原型词补充块）
async function copyEntry(e, entry) {
  e.preventDefault()
  e.stopPropagation()
  const x = e.clientX
  const y = e.clientY
  const parts = []
  if (entry.word) parts.push(entry.word)
  if (entry.phonetic_uk || entry.phonetic_us) {
    const p = []
    if (entry.phonetic_uk) p.push('英 ' + entry.phonetic_uk)
    if (entry.phonetic_us) p.push('美 ' + entry.phonetic_us)
    parts.push(p.join('  '))
  }
  if (entry.definitions?.length) {
    entry.definitions.forEach((d) => parts.push(d.part_of_speech + ' ' + d.translation))
  } else if (entry.translation) {
    parts.push(entry.translation)
  }
  if (await copyText(parts.join('\n'))) showCopyTip(x, y)
}

// 清空输入内容与查询结果：中断进行中的请求、清联想词与复制态，并把焦点交还输入框
function clearAll() {
  if (abortController) {
    abortController.abort()
    abortController = null
  }
  if (sugTimer) clearTimeout(sugTimer)
  query.value = ''
  result.value = {}
  loading.value = false
  hideSuggestions()
  // 通知父组件消费掉自动填充文本，避免清空后又被旧文本回填
  emit('auto-query-consumed')
  nextTick(() => inputRef.value?.focus())
}

// ===== 联想词 =====
async function doSuggest() {
  const q = query.value.trim()
  if (!q || !/[a-zA-Z]/.test(q)) {
    if (suggestController) suggestController.abort()
    suggestions.value = []
    sugIndex.value = -1
    return
  }
  // 新请求先中止旧请求，并用序号守卫防止旧回包覆盖新关键词的建议
  if (suggestController) suggestController.abort()
  suggestController = new AbortController()
  const token = ++suggestToken
  try {
    const res = await fetchSuggestions(q, suggestController.signal)
    if (token !== suggestToken) return
    suggestions.value = res.data || []
  } catch (e) {
    if (e.name === 'AbortError' || token !== suggestToken) return
    suggestions.value = []
  }
  // 默认不高亮任何一项（-1），高亮由悬停或方向键显式产生，鼠标移出浮层即熄灭
  sugIndex.value = -1
  if (suggestions.value.length > 0 && inputRef.value) {
    const r = inputRef.value.getBoundingClientRect()
    const c = cardRef.value?.getBoundingClientRect()
    // 浮层左对齐输入框，右缘扩展到卡片内容区（+约 80px），给释义更多横向空间
    const w = c ? Math.max(r.width, c.right - 14 - r.left) : r.width
    sugPos.value = { x: r.left, y: r.bottom, w }
    // 新一轮联想词：列表滚回顶部（此时无高亮项，sugIndex 的 watch 不会触发）
    nextTick(() => { if (sugListRef.value) sugListRef.value.scrollTop = 0 })
  }
}

// 方向键切换选中项时，把高亮项自动滚入可视区（只改浮层自身 scrollTop，不触发页面滚动）
watch(sugIndex, async (idx) => {
  if (idx < 0) return
  await nextTick()
  const box = sugListRef.value
  const el = box?.querySelector('.suggest-item.active')
  if (!box || !el) return
  const top = el.offsetTop
  const bottom = top + el.offsetHeight
  if (top < box.scrollTop) {
    box.scrollTop = top
  } else if (bottom > box.scrollTop + box.clientHeight) {
    box.scrollTop = bottom - box.clientHeight
  }
})

function onInput() {
  if (sugTimer) clearTimeout(sugTimer)
  if (!query.value.trim()) {
    suggestions.value = []
    sugIndex.value = -1
    return
  }
  sugTimer = setTimeout(doSuggest, 200)
}

function onInputKeydown(e) {
  if (suggestions.value.length === 0) {
    if (e.key === 'Enter') doLookup()
    return
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (sugTimer) clearTimeout(sugTimer)
    sugIndex.value = Math.min(sugIndex.value + 1, suggestions.value.length - 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (sugTimer) clearTimeout(sugTimer)
    sugIndex.value = Math.max(sugIndex.value - 1, 0)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    // 未高亮时保持原有行为：回车取首条联想词
    selectSuggestion(sugIndex.value >= 0 ? sugIndex.value : 0)
  }
  // 联想层不响应 Esc：Esc 由文章页全局处理（关其它浮层 / 返回），不碰联想层
}

function selectSuggestion(idx) {
  if (idx < 0 || idx >= suggestions.value.length) return
  const word = suggestions.value[idx].entry
  query.value = word
  hideSuggestions()
  doLookup()
}

function hideSuggestions() {
  if (suggestController) suggestController.abort()
  suggestions.value = []
  sugIndex.value = -1
}

// 滚轮：只让光标下真正可滚动的容器滚动（联想词优先，其次卡片本体），
// 容器滚到边界或不可滚时再阻断，避免滚动穿透到下层文章页面
function onCardWheel(e) {
  const scroller = e.target?.closest?.('.suggest-fixed') || cardRef.value
  if (scroller && scroller.scrollHeight > scroller.clientHeight) {
    const atTop = scroller.scrollTop <= 0
    const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1
    const canScrollFurther = (e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom)
    if (canScrollFurther) {
      e.stopPropagation()  // 不 preventDefault，保留原生滚动
      return
    }
  }
  e.preventDefault()
  e.stopPropagation()
}

// 拖动
function onDragStart(e) {
  dragging.value = true
  dragStartX = e.clientX
  dragStartY = e.clientY
  dragOrigX = cardPos.value.x
  dragOrigY = cardPos.value.y
  document.addEventListener('mousemove', onDragMove)
  document.addEventListener('mouseup', onDragEnd)
}
function onDragMove(e) {
  if (!dragging.value) return
  cardPos.value = {
    x: dragOrigX + e.clientX - dragStartX,
    y: dragOrigY + e.clientY - dragStartY,
  }
}
function onDragEnd() {
  dragging.value = false
  document.removeEventListener('mousemove', onDragMove)
  document.removeEventListener('mouseup', onDragEnd)
  savePos(cardPos.value.x, cardPos.value.y)
}
onUnmounted(() => {
  // 拖拽中关闭卡片 / 切页时，document 监听不会随 DOM 一起释放
  document.removeEventListener('mousemove', onDragMove)
  document.removeEventListener('mouseup', onDragEnd)
})
</script>

<template>
  <div
    v-show="visible"
    ref="cardRef"
    class="manual-word-card"
    :style="{ left: cardPos.x + 'px', top: cardPos.y + 'px' }"
    tabindex="-1"
    @wheel="onCardWheel"
  >
    <div class="card-drag" @mousedown="onDragStart" :class="{ dragging }">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 4a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm8 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM8 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm8 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM8 16a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm8 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/></svg>
      <span class="drag-spacer"></span>
      <button class="card-close" @mousedown.stop @click="emit('close')">✕</button>
    </div>

    <div class="card-input-row">
      <div class="card-input-wrap">
        <input
          ref="inputRef"
          v-model="query"
          class="card-input"
          placeholder="输入要查的单词..."
          spellcheck="false"
          @input="onInput"
          @keydown="onInputKeydown"
        />
        <button
          class="card-clear-x"
          title="清空输入内容和查询结果"
          @click="clearAll"
        >✕</button>
      </div>
      <button class="card-go" @click="doLookup" :disabled="loading || !query.trim()">
        <span v-if="loading">...</span>
        <img v-else :src="searchIcon" class="card-go-icon" alt="" aria-hidden="true" />
      </button>
    </div>

    <!-- 联想词浮层（fixed 定位，脱离卡片裁剪） -->
    <div
      v-if="suggestions.length > 0"
      ref="sugListRef"
      class="suggest-fixed"
      :style="{ left: sugPos.x + 'px', top: sugPos.y + 'px', width: sugPos.w + 'px' }"
      @mouseleave="sugIndex = -1"
    >
      <div
        v-for="(s, i) in suggestions"
        :key="i"
        class="suggest-item"
        :class="{ active: i === sugIndex }"
        @mouseenter="sugIndex = i"
        @mousedown.prevent="selectSuggestion(i)"
      >
        <span class="sug-entry">{{ s.entry }}</span>
        <span class="sug-explain">{{ s.explain }}</span>
      </div>
    </div>

    <div v-if="loading" class="card-loading">
      <div class="spinner"></div>
      <span>查询中...</span>
    </div>

    <div v-else-if="result.error" class="card-error">
      <span>{{ errorText }}</span>
      <button class="card-retry" @click="retryLookup">重试</button>
    </div>

    <div v-else-if="result.word" class="card-body">
      <div v-if="!isLongQuery(query) && hasMainDef" class="entry-block" @contextmenu.prevent="copyEntry($event, result)">
        <div class="card-word">{{ result.word }}</div>
        <div v-if="result.phonetic_uk || result.phonetic_us" class="card-phonetic">
          <span class="phone"><span v-if="result.phonetic_uk" class="phone-hit" @mouseenter="playAudio('uk')" @click="playAudio('uk')">🔊 英 {{ result.phonetic_uk }}</span></span>
          <span class="phone"><span v-if="result.phonetic_us" class="phone-hit" @mouseenter="playAudio('us')" @click="playAudio('us')">🔊 美 {{ result.phonetic_us }}</span></span>
        </div>
        <div v-if="result.definitions?.length" class="card-defs">
          <div v-for="(def, i) in result.definitions" :key="i" class="card-def">
            <span class="def-pos">{{ def.part_of_speech }}</span>
            <span class="def-text">{{ def.translation }}</span>
          </div>
        </div>
        <div v-else-if="result.translation" class="card-translation">
          {{ result.translation }}
        </div>
      </div>
      <div v-else-if="result.translation" class="entry-block" @contextmenu.prevent="copyEntry($event, result)">
        <div class="card-translation">{{ result.translation }}</div>
      </div>

      <div v-if="visiblePrototypes.length" class="proto-section">
        <div class="proto-heading">原型词补充</div>
        <div
          v-for="(p, pi) in visiblePrototypes"
          :key="pi"
          class="proto-item entry-block"
          @contextmenu.prevent="copyEntry($event, p)"
        >
          <div class="proto-word">{{ p.word }}</div>
          <div v-if="p.phonetic_uk || p.phonetic_us" class="card-phonetic">
            <span class="phone"><span v-if="p.phonetic_uk" class="phone-hit" @mouseenter="playWordAudioFor(p.word, 'uk')" @click="playWordAudioFor(p.word, 'uk')">🔊 英 {{ p.phonetic_uk }}</span></span>
            <span class="phone"><span v-if="p.phonetic_us" class="phone-hit" @mouseenter="playWordAudioFor(p.word, 'us')" @click="playWordAudioFor(p.word, 'us')">🔊 美 {{ p.phonetic_us }}</span></span>
          </div>
          <div v-if="p.definitions?.length" class="card-defs">
            <div v-for="(d, di) in p.definitions" :key="di" class="card-def">
              <span class="def-pos">{{ d.part_of_speech }}</span>
              <span class="def-text">{{ d.translation }}</span>
            </div>
          </div>
          <div v-else-if="p.translation" class="card-translation">{{ p.translation }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.manual-word-card {
  position: fixed;
  z-index: 9999;
  width: 360px;
  max-height: 70vh;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.18);
  padding: 14px;
  font-size: 13px;
  color: #1e293b;
  box-sizing: border-box;
  outline: none;
  animation: card-fade-in 0.15s ease-out;
}
@keyframes card-fade-in {
  from { opacity: 0; transform: translateY(4px) scale(0.98); }
  to   { opacity: 1; transform: translateY(0) scale(1); }
}
.card-drag {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  padding: 6px 20px 6px 8px;
  color: #cbd5e1;
  user-select: none;
  transition: color 0.15s, background 0.15s;
}
.drag-spacer {
  flex: 1;
}
.card-close {
  border: none;
  background: none;
  font-size: 16px;
  color: #94a3b8;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 4px;
  transition: all 0.15s;
  line-height: 1;
}
.card-close:hover {
  color: #475569;
  background: #f1f5f9;
}
.card-drag:hover,
.card-drag.dragging {
  color: #475569;
  background: #f1f5f9;
}
.card-input-row {
  display: flex;
  gap: 8px;
  margin-top: 24px;
  margin-bottom: 10px;
  padding-right: 24px;
}
.card-input-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
}
.card-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 30px 8px 10px;
  border: 1.5px solid #e2e8f0;
  border-radius: 8px;
  font-size: 14px;
  outline: none;
  color: #1e293b;
  background: #fff;
}
.card-clear-x {
  position: absolute;
  top: 50%;
  right: 8px;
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
  color: #94a3b8;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  transition: all 0.15s;
}
.card-clear-x:hover {
  background: #fef2f2;
  color: #dc2626;
}
.card-input:focus {
  border-color: #4b6cb7;
  box-shadow: 0 0 0 3px rgba(75, 108, 183, 0.1);
}
.card-go {
  padding: 8px 14px;
  border: none;
  border-radius: 8px;
  background: #90caf9;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s;
  align-self: flex-start;
  white-space: nowrap;
}
.card-go:hover { background: #7eb8e0; }
.card-go:disabled { opacity: 0.5; cursor: default; }

/* 联想词浮层（fixed，脱离卡片裁剪） */
.suggest-fixed {
  position: fixed;
  z-index: 10000;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  box-shadow: 0 6px 16px rgba(0,0,0,0.12);
  max-height: 260px;  /* 条目改为两行后同步调高，保证一屏可见约 5 条 */
  overflow-y: auto;
  overscroll-behavior: contain;
}
.suggest-item {
  /* 两行堆叠：单词一行、释义一行，释义超长时换行展示，不做任何截断 */
  display: block;
  padding: 7px 10px;
  cursor: pointer;
  transition: background 0.1s;
  font-size: 13px;
}
/* 高亮只由 .active（sugIndex）驱动，不再叠加 :hover，避免出现两条同时点亮 */
.suggest-item.active {
  background: #e8f0fe;
}
.sug-entry {
  display: block;
  font-weight: 600;
  color: #1e293b;
  overflow-wrap: break-word;  /* 极端长单词也完整折行，不截断 */
}
.sug-explain {
  display: block;
  color: #64748b;
  font-size: 12px;
  margin-top: 2px;
  line-height: 1.45;
  white-space: normal;        /* 释义完整展示 */
  overflow-wrap: break-word;
}

.card-word {
  font-size: 1.2rem;
  font-weight: 700;
  color: #1e293b;
  margin-bottom: 4px;
}
.card-phonetic {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}
.phone {
  font-size: 0.8rem;
  color: #64748b;
  font-family: 'Segoe UI', Arial, sans-serif;
}
.phone-hit {
  cursor: pointer;
  transition: color 0.15s;
}
.phone-hit:hover {
  color: #1a73e8;
}
/* 词条大容器：右键复制整块内容 */
.entry-block {
  border-radius: 6px;
}
.entry-block:hover {
  background: #f8fafc;
}
.card-defs {
  display: grid;
  grid-template-columns: max-content 1fr;
  column-gap: 0;
  row-gap: 0;
}
/* 原型词补充：同一卡片内用分隔线分区，逐条列出原型词 */
.proto-section {
  margin-top: 12px;
  border-top: 1px solid #e2e8f0;
  padding-top: 10px;
}
.proto-heading {
  font-size: 0.75rem;
  color: #94a3b8;
  margin-bottom: 8px;
}
.proto-item {
  padding: 6px 0;
}
.proto-item + .proto-item {
  border-top: 1px dashed #eef2f7;
}
.proto-word {
  font-size: 0.95rem;
  font-weight: 600;
  color: #4b6cb7;
  margin-bottom: 4px;
}
.card-def {
  display: contents;
  font-size: 0.85rem;
  line-height: 1.5;
}
.def-pos {
  color: #4b6cb7;
  font-weight: 600;
  font-size: 0.75rem;
  line-height: 1.7;
}
.def-text {
  min-width: 0;
  padding-left: 0.5em;
  color: #334155;
  text-align: justify;
}
/* 不同词性间用虚线分隔（首条不画） */
.card-def:not(:first-child) > .def-pos,
.card-def:not(:first-child) > .def-text {
  border-top: 1px dashed #e2e8f0;
  padding-top: 6px;
}
.card-translation {
  font-size: 0.85rem;
  line-height: 1.6;
  color: #334155;
  margin-top: 6px;
}
.card-loading {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #64748b;
  font-size: 0.9rem;
  padding: 8px 0;
}
.spinner {
  width: 18px;
  height: 18px;
  border: 2px solid #e2e8f0;
  border-top-color: #4b6cb7;
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
.card-error {
  color: #e74c3c;
  font-size: 0.9rem;
  padding: 8px 0;
  display: flex;
  align-items: center;
  gap: 10px;
}
.card-retry {
  border: 1px solid #fecaca;
  background: #fef2f2;
  color: #dc2626;
  font-size: 12px;
  padding: 3px 10px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s;
}
.card-retry:hover {
  background: #fee2e2;
  border-color: #fca5a5;
}
/* 搜索按钮为蓝底白字：搜索.svg 无 fill（默认黑），反相成白色 */
.card-go-icon {
  display: block;
  width: 16px;
  height: 16px;
  filter: brightness(0) invert(1);
}
</style>

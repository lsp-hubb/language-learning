<script setup>
import { ref, watch, nextTick, computed } from 'vue'
import { useWordTts, playWordAudioFor } from '@/composables/useWordTts'
import { isLongQuery as isLongQueryText, lookupErrorMessage } from '@/utils/wordQuery'
import { copyText, showCopyTip } from '@/utils/clipboard'
import { computeFloatingPos } from '@/utils/floatingCardPos'

const props = defineProps({
  word: { type: String, default: '' },
  result: { type: Object, default: () => ({}) },
  visible: { type: Boolean, default: false },
  position: { type: Object, default: () => ({ x: 0, y: 0 }) },
  retry: { type: Function, default: null },
  // 悬停查词复用本卡片但禁止自动发音，避免鼠标扫过时频繁出声
  autoPlay: { type: Boolean, default: true },
  // 翻到上方时避让锚点整行的高度（随正文字号调整）
  anchorPad: { type: Number, default: 24 },
})

const emit = defineEmits(['close', 'retry', 'cardMouseEnter', 'cardMouseLeave'])

// 统一 TTS 逻辑
const { playAudio, autoPlayAudio } = useWordTts()

const cardRef = ref(null)
const adjustedPos = ref({ x: 0, y: 0, placeAbove: false })

watch(() => props.visible, async (val) => {
  if (val) {
    await nextTick()
    adjustPosition()
  }
})

watch(() => props.position, () => {
  if (props.visible) nextTick(() => adjustPosition())
}, { deep: true })

// 结果返回后卡片尺寸变化，重新定位 + 自动发音
watch(() => props.result, () => {
  if (props.visible && props.result.word) {
    nextTick(() => adjustPosition())
    // 始终预载音标音频以保证悬停/点击音标可发音，仅自动播放受 autoPlay 与全局开关控制
    nextTick(() => autoPlayAudio(props.result.word, props.autoPlay))
  }
}, { deep: true })

function adjustPosition() {
  if (!cardRef.value) return
  // 首帧用估算高度定位
  adjustedPos.value = computeFloatingPos(props.position.x, props.position.y, { anchorPad: props.anchorPad })
  // 二次校正：拿到卡片真实宽高后精算（贴边 / 翻上 / 贴顶）
  nextTick(() => {
    if (!cardRef.value) return
    const r = cardRef.value.getBoundingClientRect()
    adjustedPos.value = computeFloatingPos(props.position.x, props.position.y, {
      width: r.width,
      height: r.height,
      anchorPad: props.anchorPad,
    })
  })
}

const isLoaded = computed(() => props.result.word !== undefined)
const hasDefs = computed(() => props.result.definitions?.length > 0)
const hasError = computed(() => !!props.result.error)
// 失败时 result={error} 没有 word：若不排除 hasError，卡片会永久「查询中...」
const isLoading = computed(() => props.visible && !!props.word && !isLoaded.value && !hasError.value)
const isLongQuery = computed(() => isLongQueryText(props.word))
const errorText = computed(() => (hasError.value ? lookupErrorMessage({ message: props.result.error }) : ''))
// 原型词补充：过滤掉无释义的原型词（仅人名意思被服务端过滤后只剩音标），
// 目标词无释义但有有效原型词时也不能落「未找到释义」空态。
const visiblePrototypes = computed(() =>
  (props.result.prototypes || []).filter((p) => (p.definitions?.length ?? 0) > 0 || !!p.translation),
)
const hasPrototypes = computed(() => visiblePrototypes.value.length > 0)
// 目标词是否有有效释义（仅人名意思被服务端过滤后 definitions/translation 均为空）：
// 无有效释义时不显示目标词条目，但若存在原型词补充仍保留其分区。
const hasMainDef = computed(() => hasDefs.value || !!props.result.translation)

// 滚轮：卡片有内容时允许原生滚动；滚到边界则阻断，避免穿透到下层文章
function onCardWheel(e) {
  const scroller = cardRef.value
  if (!scroller) return
  const atTop = scroller.scrollTop <= 0
  const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1
  const canScroll = (e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom)
  if (canScroll) {
    e.stopPropagation()
  } else {
    e.preventDefault()
    e.stopPropagation()
  }
}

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
</script>

<template>
  <Transition :name="adjustedPos.placeAbove ? 'card-up' : 'card-down'">
    <div
      v-if="visible"
      ref="cardRef"
      class="word-card"
      :class="{ 'place-above': adjustedPos.placeAbove }"
      :style="{ left: adjustedPos.x + 'px', top: adjustedPos.y + 'px' }"
      @wheel="onCardWheel"
      @mouseenter="emit('cardMouseEnter')"
      @mouseleave="emit('cardMouseLeave')"
    >
      <div class="card-arrow"></div>
      <button class="card-close" @click="emit('close')">✕</button>

      <div v-if="isLoading" class="card-loading">
        <div class="spinner"></div>
        <span>查询中...</span>
      </div>

      <div v-else-if="hasError" class="card-error">
        <span>{{ errorText }}</span>
        <button v-if="retry" class="card-retry" @click="emit('retry')">重试</button>
      </div>

      <div v-else-if="!hasDefs && !result.translation && !hasPrototypes" class="card-empty">未找到释义</div>

      <div v-else class="card-body">
        <div v-if="!isLongQuery && hasMainDef" class="entry-block" @contextmenu.prevent="copyEntry($event, result)">
          <div class="card-word">{{ result.word }}</div>
          <div v-if="result.phonetic_uk || result.phonetic_us" class="card-phonetic">
            <span class="phone"><span v-if="result.phonetic_uk" class="phone-hit" @mouseenter="playAudio('uk')" @click="playAudio('uk')">🔊 英 {{ result.phonetic_uk }}</span></span>
            <span class="phone"><span v-if="result.phonetic_us" class="phone-hit" @mouseenter="playAudio('us')" @click="playAudio('us')">🔊 美 {{ result.phonetic_us }}</span></span>
          </div>
          <div v-if="hasDefs" class="card-defs">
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

        <div v-if="hasPrototypes" class="proto-section">
          <div class="proto-heading">原型词补充</div>
          <template v-for="(p, pi) in visiblePrototypes" :key="pi">
          <div v-if="pi > 0" class="proto-divider"></div>
          <div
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
          </template>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.word-card {
  position: fixed;
  z-index: 9999;
  min-width: 200px;
  max-width: 380px;
  max-height: 60vh;
  overflow-y: auto;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.18);
  padding: 12px 14px;
  font-size: 13px;
  color: #1e293b;
  box-sizing: border-box;
  overflow-wrap: break-word;
  word-break: break-word;
}

/* 指向选中词的小三角 */
.card-arrow {
  position: absolute;
  left: 24px;
  width: 0;
  height: 0;
  border-left: 8px solid transparent;
  border-right: 8px solid transparent;
}
.word-card:not(.place-above) .card-arrow {
  top: -8px;
  border-bottom: 8px solid #fff;
}
.word-card.place-above .card-arrow {
  bottom: -8px;
  border-top: 8px solid #fff;
}
.card-close {
  position: absolute;
  top: 6px;
  right: 10px;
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
.card-word {
  font-size: 1.2rem;
  font-weight: 700;
  color: #1e293b;
  margin-bottom: 4px;
  padding-right: 20px;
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
  border-top: 3px solid #1f2430;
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
/* 原型词之间的分割线：独立 div 容器，粗实线、横贯整宽，不受条目圆角影响 */
.proto-divider {
  height: 3px;
  background: #1f2430;
  margin: 8px 0;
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
}
/* 不同词性间用虚线分隔（首条不画） */
.card-def:not(:first-child) > .def-pos,
.card-def:not(:first-child) > .def-text {
  border-top: 1px dashed #e2e8f0;
  padding-top: 6px;
}
.card-loading {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #64748b;
  font-size: 0.9rem;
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
.card-empty {
  color: #94a3b8;
  font-size: 0.9rem;
}
.card-translation {
  font-size: 0.85rem;
  line-height: 1.6;
  color: #334155;
  margin-top: 6px;
}

/* 过渡 — 向下展开 */
.card-down-enter-active {
  transition: all 0.2s ease-out;
}
.card-down-leave-active {
  transition: all 0.15s ease-in;
}
.card-down-enter-from {
  opacity: 0;
  transform: translateY(8px) scale(0.96);
}
.card-down-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.96);
}

/* 过渡 — 向上展开 */
.card-up-enter-active {
  transition: all 0.2s ease-out;
}
.card-up-leave-active {
  transition: all 0.15s ease-in;
}
.card-up-enter-from {
  opacity: 0;
  transform: translateY(-8px) scale(0.96);
}
.card-up-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.96);
}
</style>

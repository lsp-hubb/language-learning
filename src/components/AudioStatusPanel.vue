<script setup>
import { ref, watch, onUnmounted } from 'vue'
import { fetchReadTtsStatus } from '@/api'

// 音频准备情况查看器：只读查询当前文章各段在「三音色 × 三级缓存」中的就绪状态。
// 默认不自动下载音频：打开面板只查询状态，未就绪也不触发合成；只有用户点音色行 /「立即准备」
// 父组件才预热，预热期间按 1 秒间隔检测展示进度，就绪后停止。
const props = defineProps({
  visible: { type: Boolean, default: false },
  texts: { type: Array, default: () => [] },
  currentVoiceId: { type: String, default: '' },
  warming: { type: Boolean, default: false },
})
const emit = defineEmits(['close', 'rewarm', 'select-voice'])

// loading 仅用于首次查询（骨架 / 刷新按钮），轮询期间不翻转，避免按钮闪烁。
const loading = ref(false)
const error = ref('')
const data = ref(null)
const showDetail = ref(false)
let reqId = 0
let disposed = false
const CHECK_INTERVAL_MS = 1000
let checkTimer = 0
const panelEl = ref(null)

function stopDetection() {
  clearTimeout(checkTimer)
  checkTimer = 0
}
function scheduleNext() {
  stopDetection()
  if (disposed || !props.visible) return
  checkTimer = setTimeout(refresh, CHECK_INTERVAL_MS)
}

// 返回 true 表示无需继续轮询：已全部就绪，或当前没有在途下载（预热未启动 / 已结束）时
// 未就绪属预期状态，不再自动触发合成。只有 warming / pending 时才继续按秒查询展示进度。
function handleStatus(res) {
  const voices = Array.isArray(res?.voices) ? res.voices : []
  const matched = props.currentVoiceId
    ? voices.filter((v) => v.id === props.currentVoiceId)
    : voices
  // 音色 ID 不匹配时回退到全部，避免误判「已就绪」而停止轮询
  const watched = matched.length ? matched : voices
  if (!watched.length) return true
  if (watched.every((v) => v.miss === 0 && v.pending === 0)) return true
  const hasPending = watched.some((v) => v.pending > 0)
  return hasPending || props.warming ? false : true
}

async function refresh() {
  if (disposed || !props.visible) return
  const id = ++reqId
  const firstLoad = !data.value
  if (firstLoad) loading.value = true
  error.value = ''
  let allReady = false
  try {
    const res = await fetchReadTtsStatus(props.texts)
    if (disposed || id !== reqId) return
    data.value = res
    allReady = handleStatus(res)
  } catch (e) {
    if (disposed || id !== reqId) return
    error.value = e?.message || '查询失败'
    data.value = null
  } finally {
    if (!disposed && id === reqId && firstLoad) loading.value = false
  }
  if (disposed) return
  if (allReady) {
    stopDetection()
    return
  }
  scheduleNext()
}

// 点击面板以外区域关闭面板：用 document 级 click 监听，而非全屏 overlay——
// 这样面板外的那次点击（如朗读按钮、正文选区）照常生效，不被遮罩吞掉。
// 延迟到下一个宏任务再注册，避免「打开面板」那次点击冒泡到 document 后又立刻把面板关掉。
let docListenTimer = 0
function onDocClick(e) {
  if (!props.visible) return
  if (panelEl.value?.contains(e.target)) return // 面板内部点击不关闭
  emit('close')
}
watch(() => props.visible, (v) => {
  if (v) {
    refresh() // 首次检测；未全部就绪时由 refresh 自行排下一次
    clearTimeout(docListenTimer)
    docListenTimer = setTimeout(() => document.addEventListener('click', onDocClick), 0)
  } else {
    stopDetection()
    clearTimeout(docListenTimer)
    document.removeEventListener('click', onDocClick)
  }
})
// 切换音色后轮询目标随之变化：立即重查并重排定时器，避免沿用旧音色的「已就绪」结论
watch(() => props.currentVoiceId, () => {
  if (props.visible) refresh()
})
// 用户主动开始准备音频时重新启动轮询：此前因「未就绪但无在途任务」已停止检测，
// 预热开始后要继续按秒刷新，让用户看到进度（只查询状态，不触发任何合成）。
watch(() => props.warming, (v) => {
  if (v && props.visible) refresh()
})
onUnmounted(() => {
  disposed = true
  reqId++ // 作废在途请求，回包后不再写状态 / 不再排下一次轮询
  stopDetection()
  clearTimeout(docListenTimer)
  document.removeEventListener('click', onDocClick)
})
defineExpose({ refresh })

function pct(n) {
  const total = data.value?.total || 0
  return total ? `${((n / total) * 100).toFixed(1)}%` : '0%'
}
function statusLabel(s) {
  return { memory: '内存命中', disk: '磁盘命中', pending: '正在生成', miss: '未准备' }[s] || s
}
function formatSize(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}
</script>

<template>
  <div v-if="visible" ref="panelEl" class="audio-status-panel">
    <div class="as-header">
      <span class="as-title">音频准备情况</span>
      <button class="as-icon-btn" title="重新检测（未全部就绪时每秒自动）" :disabled="loading" @click="refresh">↻</button>
      <button class="as-icon-btn" title="关闭" @click="emit('close')">✕</button>
    </div>

    <div class="as-meta">共 {{ data?.total ?? texts.length }} 段 · Andrew 与当前音色默认准备，其余可选</div>

    <div v-if="error" class="as-error">{{ error }}<button class="as-retry" @click="refresh">重试</button></div>
    <div v-else-if="loading && !data" class="as-loading">正在查询缓存状态…</div>

    <template v-else>
      <div
        v-for="v in data?.voices || []"
        :key="v.id"
        class="as-voice as-voice-pick"
        :class="{ current: v.id === currentVoiceId }"
        :title="v.id === currentVoiceId ? '当前朗读音色，点击按需准备音频' : `点击切换为 ${v.name} 并按需准备音频`"
        @click="emit('select-voice', v.id)"
      >
        <div class="as-voice-head">
          <b>{{ v.name }}</b>
          <span v-if="v.id === currentVoiceId" class="as-current-tag">当前</span>
          <span v-else class="as-optional-tag">可选</span>
          <span class="as-count">{{ v.ready }}/{{ v.total }} 已就绪</span>
        </div>
        <div class="as-bar">
          <span class="seg mem" :style="{ width: pct(v.memory) }" :title="`内存 ${v.memory} 段`"></span>
          <span class="seg disk" :style="{ width: pct(v.disk) }" :title="`磁盘 ${v.disk} 段`"></span>
          <span class="seg pending" :style="{ width: pct(v.pending) }" :title="`生成中 ${v.pending} 段`"></span>
        </div>
        <div class="as-legend">
          <span><i class="dot mem"></i>内存 {{ v.memory }}</span>
          <span><i class="dot disk"></i>磁盘 {{ v.disk }}</span>
          <span><i class="dot pending"></i>生成中 {{ v.pending }}</span>
          <span><i class="dot miss"></i>未准备 {{ v.miss }}</span>
          <span
            class="as-size"
            :title="`当前文章 ${v.name} 已缓存音频文件大小（磁盘 .json，含词边界）`"
          >音频 {{ formatSize(v.audioBytes) }}</span>
        </div>
      </div>

      <button class="as-toggle" @click="showDetail = !showDetail">
        {{ showDetail ? '收起' : '展开' }}逐段明细
      </button>
      <div v-if="showDetail" class="as-detail">
        <div v-for="p in data?.paragraphs || []" :key="p.index" class="as-row">
          <span class="as-idx">{{ p.index + 1 }}</span>
          <span class="as-preview" :title="p.preview">{{ p.preview }}</span>
          <span class="as-badges">
            <i
              v-for="v in data?.voices || []"
              :key="v.id"
              class="as-badge"
              :class="p.status[v.id]"
              :title="`${v.name}：${statusLabel(p.status[v.id])}`"
            >{{ v.name.charAt(0) }}</i>
          </span>
        </div>
        <div v-if="!data?.paragraphs?.length" class="as-empty">本文章没有可朗读的段落</div>
      </div>

      <button class="as-warm" :disabled="warming" @click="emit('rewarm', currentVoiceId)">立即准备当前音色</button>
      <div class="as-hint">朗读音频默认不自动下载；点选上方音色行或「立即准备当前音色」才按需合成。仅查询状态不会生成音频，无在途准备时停止检测。</div>
    </template>
  </div>
</template>

<style scoped>
.audio-status-panel {
  position: fixed;
  /* 贴左侧笔记面板右缘（--side-panel-w 由 App.vue .article-layout 定义）；原来固定 left:72px，
     三栏常驻布局下会被左侧笔记面板整块盖住。z-index 同时提到侧栏(9000)之上，窄屏也不被遮挡 */
  left: calc(var(--side-panel-w, 0px) + 72px);
  top: 50%;
  transform: translateY(-50%);
  width: 360px;
  max-height: 80vh;
  overflow-y: auto;
  z-index: 9600;
  padding: 14px 16px 16px;
  background: #fffdf8;
  border: 1px solid #d4c5b0;
  border-radius: 10px;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.16);
  font-size: 13px;
  color: #4a3f33;
}
.as-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid #ebe1d2;
}
.as-title {
  flex: 1;
  font-size: 15px;
  font-weight: 700;
  color: #8b3a2a;
}
.as-icon-btn {
  width: 26px;
  height: 26px;
  border: 1px solid #d4c5b0;
  border-radius: 6px;
  background: #fff;
  cursor: pointer;
  font-size: 14px;
  line-height: 1;
  color: #6b5b46;
}
.as-icon-btn:hover:not(:disabled) { background: #f0e8d8; border-color: #8b3a2a; }
.as-icon-btn:disabled { opacity: 0.5; cursor: default; }
.as-meta {
  margin: 10px 0 8px;
  color: #8a7a63;
  font-size: 12px;
}
.as-error {
  padding: 10px;
  color: #cf1322;
  background: #fff1f0;
  border: 1px solid #ffa39e;
  border-radius: 6px;
}
.as-retry {
  margin-left: 8px;
  border: none;
  background: none;
  color: #8b3a2a;
  cursor: pointer;
  text-decoration: underline;
}
.as-loading { padding: 16px 0; color: #8a7a63; text-align: center; }
.as-voice {
  padding: 10px 0;
  border-bottom: 1px dashed #ebe1d2;
}
.as-voice-pick { cursor: pointer; }
.as-voice-pick:hover { background: #f0e8d8; border-radius: 6px; }
.as-voice.current {
  background: #f6efe2;
  border-radius: 6px;
  padding: 10px 8px;
}
.as-voice-head { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.as-voice-head b { font-size: 14px; }
.as-current-tag {
  padding: 0 5px;
  border-radius: 8px;
  background: #8b3a2a;
  color: #fff;
  font-size: 10px;
  line-height: 16px;
}
.as-optional-tag {
  padding: 0 5px;
  border-radius: 8px;
  background: #e6dccb;
  color: #8a7355;
  font-size: 10px;
  line-height: 16px;
}
.as-count { margin-left: auto; color: #6b5b46; font-size: 12px; }
.as-bar {
  display: flex;
  height: 8px;
  border-radius: 4px;
  overflow: hidden;
  background: #e8e2d7;
}
.seg { display: block; height: 100%; }
.seg.mem { background: #52c41a; }
.seg.disk { background: #409eff; }
.seg.pending { background: #faad14; }
.as-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 6px;
  font-size: 11px;
  color: #7a6a53;
}
.as-legend span { display: inline-flex; align-items: center; gap: 3px; }
.as-size { margin-left: auto; color: #8b3a2a; font-weight: 600; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 2px; }
.dot.mem { background: #52c41a; }
.dot.disk { background: #409eff; }
.dot.pending { background: #faad14; }
.dot.miss { background: #cfc7ba; }
.as-toggle {
  margin: 12px 0 8px;
  padding: 0;
  border: none;
  background: none;
  color: #8b3a2a;
  font-size: 12px;
  cursor: pointer;
  text-decoration: underline;
}
.as-detail {
  max-height: 260px;
  overflow-y: auto;
  border: 1px solid #ebe1d2;
  border-radius: 6px;
  background: #fff;
}
.as-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-bottom: 1px solid #f2ece2;
  font-size: 12px;
}
.as-row:last-child { border-bottom: none; }
.as-idx { flex: 0 0 24px; color: #a08f76; text-align: right; }
.as-preview {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #4a3f33;
}
.as-badges { display: flex; gap: 3px; flex: 0 0 auto; }
.as-badge {
  display: inline-block;
  width: 16px;
  height: 16px;
  border-radius: 3px;
  font-size: 10px;
  font-style: normal;
  line-height: 16px;
  text-align: center;
  color: #fff;
}
.as-badge.memory { background: #52c41a; }
.as-badge.disk { background: #409eff; }
.as-badge.pending { background: #faad14; }
.as-badge.miss { background: #cfc7ba; color: #6b5b46; }
.as-empty { padding: 12px; text-align: center; color: #a08f76; }
.as-warm {
  width: 100%;
  margin-top: 12px;
  padding: 7px 0;
  border: 1px solid #8b3a2a;
  border-radius: 6px;
  background: #8b3a2a;
  color: #fff;
  cursor: pointer;
  font-size: 13px;
}
.as-warm:hover:not(:disabled) { background: #6f2c20; }
.as-warm:disabled { opacity: 0.5; cursor: default; }
.as-hint { margin-top: 6px; color: #a08f76; font-size: 11px; line-height: 1.5; }
</style>

<script setup>
import { ref, computed, onMounted } from 'vue'
import JSZip from 'jszip'
import { useFileExplorerStore } from '@/stores/fileExplorer'
import MobileApp from '../../mobile/src/App.vue'
import { setPreviewSource } from '../../mobile/src/data.js'
import '../../mobile/src/style.css'

const store = useFileExplorerStore()
const loading = ref(true)
const error = ref('')
const syncCounts = ref(null)
const building = ref(false)
const buildMsg = ref('')
const buildOk = ref(false)
// 预览同步范围：'root' 全量，或单个文件夹 id（默认 2026-11-28，避免每次拉全量）
const selectedFolderId = ref('root')
const reloadKey = ref(0)
// 与网页 ContentArea.sortedChildren 一致：同级按名称 localeCompare 排序，按层级缩进
const folderOptions = computed(() => {
  const out = []
  function walk(id, depth) {
    const node = store.folders[id]
    if (!node) return
    if (id !== 'root') out.push({ id, label: `${'　'.repeat(depth - 1)}${node.name}`, name: node.name })
    const children = [...(node.children || [])].sort((a, b) =>
      String(store.folders[a]?.name || '').localeCompare(String(store.folders[b]?.name || ''))
    )
    for (const childId of children) walk(childId, depth + 1)
  }
  walk('root', 0)
  return out
})
const selectedFolderLabel = computed(() =>
  folderOptions.value.find((o) => o.id === selectedFolderId.value)?.name || '全量'
)
// 手机外框尺寸，可切换机型
const sizes = [
  { label: 'iPhone 14 (390×844)', w: 390, h: 844 },
  { label: '小屏 (360×740)', w: 360, h: 740 },
  { label: '大屏 (430×932)', w: 430, h: 932 },
]
const sizeIdx = ref(0)
const phone = () => sizes[sizeIdx.value]

async function loadPreview() {
  loading.value = true
  error.value = ''
  try {
    // 预览页显式带 audio=1，保证与网页朗读一致（同步弹窗默认不含音频）；
    // 同步接口要求二维码令牌，先从 lan-info 获取
    const infoResp = await fetch('/api/mobile/lan-info')
    if (!infoResp.ok) throw new Error('HTTP ' + infoResp.status)
    const info = await infoResp.json()
    const token = encodeURIComponent(info.data?.token || '')
    const url = (selectedFolderId.value && selectedFolderId.value !== 'root'
      ? '/api/mobile/sync?folderId=' + encodeURIComponent(selectedFolderId.value) + '&audio=1'
      : '/api/mobile/sync?audio=1') + '&token=' + token
    const resp = await fetch(url)
    if (!resp.ok) throw new Error('HTTP ' + resp.status)
    const zip = await JSZip.loadAsync(await resp.arrayBuffer())
    const bundle = JSON.parse(await zip.file('bundle.json').async('string'))
    const audioEntry = zip.file('audio.json')
    const sidecar = audioEntry ? JSON.parse(await audioEntry.async('string')) : { audio: [] }
    setPreviewSource(bundle, sidecar.audio || [])
    syncCounts.value = {
      articles: bundle.counts?.articles ?? (bundle.articles || []).length,
      audio: (sidecar.audio || []).length,
      exportedAt: bundle.exportedAt,
    }
    reloadKey.value++
  } catch (e) {
    error.value = '加载同步包失败：' + (e.message || '未知错误') + '（请确认后端已启动）'
  } finally {
    loading.value = false
  }
}

async function buildApk() {
  if (building.value) return
  building.value = true
  buildMsg.value = '正在构建手机 H5 并重编译 APK（约 30 秒）…'
  buildOk.value = false
  try {
    const resp = await fetch('/api/mobile/build-apk', { method: 'POST' })
    const data = await resp.json()
    if (!resp.ok || data.status !== 'ok') throw new Error(data.message || '构建失败')
    buildOk.value = true
    buildMsg.value = '✅ ' + (data.message || 'APK 已更新') + (data.versionName ? ' · v' + data.versionName : '') + ' · ' + (data.apk || '')
  } catch (e) {
    buildMsg.value = '❌ ' + (e.message || '构建失败')
  } finally {
    building.value = false
  }
}

onMounted(async () => {
  if (!store.initialized) await store.loadFolders()
  // 默认选中 2026-11-28（若存在），否则全量
  const target = folderOptions.value.find((o) => o.name === '2026-11-28')
  selectedFolderId.value = target ? target.id : 'root'
  await loadPreview()
})
</script>

<template>
  <div class="mp-page">
    <header class="mp-bar">
      <div class="mp-title">
        <b>📱 手机页面预览</b>
        <span class="mp-hint">此处直接加载手机 APK 内的同一份 <code>mobile/src/App.vue</code>；改它即改手机页，Ctrl+I 可定位源码，改完点「同步到 APK」</span>
      </div>
      <div class="mp-actions">
        <select
          v-model="selectedFolderId"
          class="mp-select mp-folder-select"
          title="选择预览同步范围（切换即重新同步）"
          @change="loadPreview"
        >
          <option value="root">全量（所有文件夹）</option>
          <option v-for="opt in folderOptions" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
        </select>
        <select v-model="sizeIdx" class="mp-select" title="切换手机尺寸">
          <option v-for="(s, i) in sizes" :key="i" :value="i">{{ s.label }}</option>
        </select>
        <button class="mp-btn" :disabled="loading" @click="loadPreview">刷新数据</button>
        <button class="mp-btn mp-btn-primary" :disabled="building" @click="buildApk">
          {{ building ? '构建中…' : '同步到 APK' }}
        </button>
      </div>
    </header>

    <div v-if="syncCounts" class="mp-status">
      同步包（{{ selectedFolderLabel }}）：{{ syncCounts.articles }} 篇文章 · {{ syncCounts.audio }} 段 Andrew 音频 · 导出于 {{ syncCounts.exportedAt }}
      <span v-if="buildMsg" :class="buildOk ? 'mp-ok' : 'mp-err'"> ｜ {{ buildMsg }}</span>
    </div>

    <div class="mp-stage">
      <div class="mp-phone" :style="{ width: phone().w + 'px', height: phone().h + 'px' }">
        <div class="mp-notch"></div>
        <div v-if="loading" class="mp-loading">正在解包同步数据…</div>
        <div v-else-if="error" class="mp-error">
          <p>{{ error }}</p>
          <button class="mp-btn" @click="loadPreview">重试</button>
        </div>
        <MobileApp v-else :key="sizeIdx + '|' + reloadKey" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.mp-page { height: 100%; display: flex; flex-direction: column; background: #eef1f5; overflow: hidden; }
.mp-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
  padding: 10px 18px; background: #fff; border-bottom: 1px solid #dbe2ec; flex-shrink: 0;
}
.mp-title { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.mp-title b { font-size: 15px; }
.mp-hint { font-size: 12px; color: #718096; }
.mp-hint code { background: #f0f4f8; padding: 1px 5px; border-radius: 4px; color: #2b6cb0; }
.mp-actions { display: flex; align-items: center; gap: 8px; }
.mp-select, .mp-btn { border: 1px solid #cbd5e0; border-radius: 6px; padding: 6px 10px; font-size: 12px; background: #fff; cursor: pointer; }
.mp-folder-select { max-width: 220px; }
.mp-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.mp-btn-primary { background: #3182ce; color: #fff; border-color: #3182ce; }
.mp-status { padding: 6px 18px; font-size: 12px; color: #4a5568; background: #f7fafc; border-bottom: 1px solid #e6ebf2; flex-shrink: 0; }
.mp-ok { color: #2f855a; }
.mp-err { color: #c53030; }
.mp-stage { flex: 1; display: flex; align-items: flex-start; justify-content: center; padding: 24px; overflow: auto; }
.mp-phone {
  position: relative; border: 10px solid #1a202c; border-radius: 40px; overflow: hidden;
  background: #f8f5f0; box-shadow: 0 14px 40px rgba(0, 0, 0, 0.22); flex-shrink: 0;
}
.mp-notch {
  position: absolute; top: 0; left: 50%; transform: translateX(-50%);
  width: 120px; height: 22px; background: #1a202c; border-radius: 0 0 14px 14px; z-index: 200;
}
.mp-loading, .mp-error { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; color: #718096; font-size: 14px; padding: 24px; text-align: center; }
</style>

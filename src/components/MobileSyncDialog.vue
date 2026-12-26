<script setup>
import { ref, computed, watch, onUnmounted } from 'vue'
import QRCode from 'qrcode'
import { useFileExplorerStore } from '@/stores/fileExplorer'
import { compareArticlesByTitle } from '@/utils/articleSort'

const store = useFileExplorerStore()
const show = ref(false)
const ips = ref([])
const selectedIp = ref('')
const syncToken = ref('') // 后端进程级随机令牌，需随二维码下发给手机
const loading = ref(false)
const error = ref('')
const qrDataUrl = ref('')
const direction = ref('download') // 'download' 电脑→手机 | 'upload' 手机→电脑（仅单篇 / 单文件夹）
const scope = ref('root') // 'root' 全量 | 'folder' 当前文件夹 | 'article' 当前文件夹内某篇文章
const selectedArticleId = ref('')
const allArticles = ref([]) // { id, title, folderId }
const includeAudio = ref(false) // 是否同步 Andrew 朗读音频，默认关闭（仅文字数据，包更小更快）
const uploadSuccess = ref(null) // 手机回传成功后电脑端显示的提示 { updated, scope, count, at }
let uploadPollTimer = 0
let uploadSeenAt = 0

// 当前所在文件夹（与网页面包屑 / 内容区一致），'root' 为根目录；导出直接以此为准，不再挑文件夹
const currentFolderId = computed(() => store.currentFolderId || 'root')
const currentFolderPath = computed(() => {
  const names = (store.breadcrumb || []).map((b) => b.name).filter((n) => n !== '根目录')
  return ['根目录', ...names].join(' › ')
})
// 当前文件夹内的文章（与网页文件区一致，一个文件夹不会文件夹与文章混排），按网页 compareArticlesByTitle 排序
const currentFolderArticles = computed(() =>
  allArticles.value
    .filter((a) => (a.folderId || 'root') === currentFolderId.value)
    .sort(compareArticlesByTitle)
)

const port = typeof window !== 'undefined' ? (window.location.port || '5173') : '5173'
const syncUrl = computed(() => {
  if (!selectedIp.value || !syncToken.value) return ''
  const params = [`token=${encodeURIComponent(syncToken.value)}`]
  if (direction.value === 'upload') {
    // 手机 → 电脑回传：二维码只指定范围（单篇 / 单文件夹），具体编辑内容由手机本机上报
    if (scope.value === 'article' && selectedArticleId.value) {
      params.push('scope=article', `articleId=${encodeURIComponent(selectedArticleId.value)}`)
    } else if (scope.value === 'folder' && currentFolderId.value && currentFolderId.value !== 'root') {
      params.push('scope=folder', `folderId=${encodeURIComponent(currentFolderId.value)}`)
    }
    return `http://${selectedIp.value}:${port}/api/mobile/upload-edits?` + params.join('&')
  }
  let url = `http://${selectedIp.value}:${port}/api/mobile/sync`
  if (scope.value === 'folder' && currentFolderId.value && currentFolderId.value !== 'root') {
    params.push(`folderId=${encodeURIComponent(currentFolderId.value)}`)
  } else if (scope.value === 'article' && selectedArticleId.value) {
    params.push(`articleId=${encodeURIComponent(selectedArticleId.value)}`)
  }
  if (includeAudio.value) params.push('audio=1')
  if (params.length) url += '?' + params.join('&')
  return url
})

// 切到「手机回传」时禁止全量范围，自动落到单篇或当前文件夹
function normalizeUploadScope() {
  if (direction.value !== 'upload') return
  if (scope.value === 'root' || (scope.value === 'folder' && currentFolderId.value === 'root')) {
    scope.value = currentFolderArticles.value.length ? 'article' : 'folder'
  }
  if (!currentFolderArticles.value.some((a) => a.id === selectedArticleId.value)) {
    selectedArticleId.value = currentFolderArticles.value[0]?.id || ''
  }
}
watch([direction, currentFolderArticles], normalizeUploadScope)

let qrSeq = 0
async function renderQr() {
  const seq = ++qrSeq
  if (!syncUrl.value) {
    qrDataUrl.value = ''
    return
  }
  try {
    const url = await QRCode.toDataURL(syncUrl.value, {
      width: 240,
      margin: 2,
      color: { dark: '#1a1a1a', light: '#ffffff' },
      errorCorrectionLevel: 'M',
    })
    if (seq === qrSeq) qrDataUrl.value = url
  } catch (err) {
    if (seq === qrSeq) error.value = '二维码生成失败：' + (err.message || '未知错误')
  }
}

watch([selectedIp, syncUrl], renderQr)

async function open() {
  show.value = true
  loading.value = true
  error.value = ''
  qrDataUrl.value = ''
  direction.value = 'download'
  // 默认按当前所在文件夹导出（根目录即全量），无需在弹窗里挑文件夹
  scope.value = currentFolderId.value === 'root' ? 'root' : 'folder'
  try {
    const [ipRes, artRes] = await Promise.all([
      fetch('/api/mobile/lan-info'),
      fetch('/api/mobile/articles'),
    ])
    const data = await ipRes.json()
    if (!ipRes.ok || data.status !== 'ok') throw new Error(data.message || `HTTP ${ipRes.status}`)
    ips.value = data.data?.ips || []
    syncToken.value = data.data?.token || ''
    selectedIp.value = ips.value[0] || ''
    if (!ips.value.length) {
      error.value = '未检测到局域网 IPv4 地址，请确认电脑已连接 WiFi/路由器'
    }
    if (artRes.ok) {
      const ad = await artRes.json()
      allArticles.value = (ad.data || []).slice().sort(compareArticlesByTitle)
      if (!currentFolderArticles.value.some((a) => a.id === selectedArticleId.value)) {
        selectedArticleId.value = currentFolderArticles.value[0]?.id || ''
      }
    }
  } catch (err) {
    error.value = '获取本机地址失败：' + (err.message || '请确认后端服务已启动')
  } finally {
    loading.value = false
  }
}

function close() {
  stopUploadPoll()
  show.value = false
}

// ===== 手机回传成功后电脑端轮询显示 =====
function stopUploadPoll() {
  if (uploadPollTimer) { clearInterval(uploadPollTimer); uploadPollTimer = 0 }
}

async function pollUploadStatus() {
  if (!syncToken.value) return
  try {
    const resp = await fetch(`/api/mobile/upload-status?token=${encodeURIComponent(syncToken.value)}`)
    if (!resp.ok) return
    const data = await resp.json()
    const last = data?.data
    if (last?.at && last.at > uploadSeenAt) {
      uploadSeenAt = last.at
      uploadSuccess.value = last
      // 刷新电脑端当前文件夹文章缓存，让回传的收藏与重点立即呈现
      await store.loadArticles(currentFolderId.value)
    }
  } catch (_) { /* 轮询失败不打扰用户 */ }
}

function startUploadPoll() {
  stopUploadPoll()
  if (!show.value || direction.value !== 'upload') return
  uploadSeenAt = Date.now() // 只提示本次打开「手机回传」后新发生的成功回传
  uploadSuccess.value = null
  pollUploadStatus()
  uploadPollTimer = setInterval(pollUploadStatus, 2000)
}

watch([show, direction], () => {
  if (show.value && direction.value === 'upload') startUploadPoll()
  else { stopUploadPoll(); uploadSuccess.value = null }
})

onUnmounted(stopUploadPoll)

function formatUploadTime(ts) {
  if (!ts) return ''
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

async function copyUrl() {
  if (!syncUrl.value) return
  try {
    await navigator.clipboard.writeText(syncUrl.value)
  } catch (_) {
    /* 剪贴板不可用时忽略，用户可手动选择文本 */
  }
}

defineExpose({ open, close })
</script>

<template>
  <Teleport to="body">
    <div v-if="show" class="dialog-overlay" @click.self="close">
      <div class="dialog">
        <div class="dialog-head">
          <div class="head-title">
            <svg v-if="direction === 'upload'" class="head-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" /><path d="M12 8v8M9 13l3 3 3-3" /></svg>
            {{ direction === 'upload' ? '手机回传到电脑' : '📱 同步到手机' }}
          </div>
          <button class="head-close" title="关闭" @click="close">✕</button>
        </div>
        <div class="dialog-body">
          <div class="dir-row">
            <button class="dir-chip" :class="{ active: direction === 'download' }" @click="direction = 'download'">
              <!-- 电脑 → 手机：方框内向上箭头 -->
              <svg class="dir-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" /><path d="M12 16V8M9 11l3-3 3 3" /></svg>
              同步到手机
            </button>
            <button class="dir-chip" :class="{ active: direction === 'upload' }" @click="direction = 'upload'">
              <!-- 手机 → 电脑：方框内向下箭头（电脑下载手机增量） -->
              <svg class="dir-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" /><path d="M12 8v8M9 13l3 3 3-3" /></svg>
              手机回传
            </button>
          </div>
          <p class="hint">
            <template v-if="direction === 'upload'">
              用手机 APK 扫描下方二维码，把手机上新增的<b>收藏句子</b>与<b>重点词汇标记</b>按内容增量合并回电脑；
              仅支持「单篇」或「单文件夹」，不会覆盖电脑上其他编辑。
            </template>
            <template v-else>
              用手机 APK 扫描下方二维码，即可把电脑上的文章、批注、红线、笔记同步到手机本地；
              需要朗读音频时可勾选「同步音频」。之后手机可离线阅读，无需电脑在线。
            </template>
          </p>

          <div v-if="direction === 'upload' && uploadSuccess" class="upload-success">
            <div class="upload-success-title">✓ 已收到手机回传</div>
            <div class="upload-success-desc">
              成功合并 {{ uploadSuccess.count }} 篇文章的收藏与重点（{{ formatUploadTime(uploadSuccess.at) }}），电脑端数据已刷新。
            </div>
          </div>

          <div v-if="loading" class="state">正在获取本机局域网地址…</div>
          <div v-else-if="error" class="state state-error">{{ error }}</div>
          <template v-else>
            <div v-if="direction === 'upload' && currentFolderId === 'root' && !currentFolderArticles.length" class="state state-error">
              当前根目录没有文章，无法生成单篇回传二维码；请先进入具体文件夹。
            </div>
            <template v-else>
            <div class="current-folder-row">
              <span class="scope-label">当前文件夹：</span>
              <span class="current-folder-path" :title="currentFolderPath">{{ currentFolderPath }}</span>
            </div>
            <div class="scope-row">
              <span class="scope-label">{{ direction === 'upload' ? '回传范围：' : '同步范围：' }}</span>
              <button
                v-if="direction === 'download'"
                class="scope-chip"
                :class="{ active: scope === 'root' }"
                @click="scope = 'root'"
              >全量同步</button>
              <button
                class="scope-chip"
                :class="{ active: scope === 'folder' }"
                :disabled="direction === 'upload' && currentFolderId === 'root'"
                @click="scope = 'folder'"
              >当前文件夹</button>
              <button
                class="scope-chip"
                :class="{ active: scope === 'article' }"
                :disabled="!currentFolderArticles.length"
                @click="scope = 'article'"
              >文件夹内文章</button>
            </div>
            <!-- 始终占位（仅切换可见性），避免切到「文件夹内文章」时增删行导致二维码与卡片上下跳动 -->
            <div class="folder-row" :style="{ visibility: scope === 'article' ? 'visible' : 'hidden' }">
              <span class="scope-label">选择文章：</span>
              <select v-model="selectedArticleId" class="folder-select" :tabindex="scope === 'article' ? 0 : -1">
                <option v-for="a in currentFolderArticles" :key="a.id" :value="a.id">{{ a.title }}</option>
              </select>
              <span class="folder-hint">含笔记/批注</span>
            </div>

            <div v-if="direction === 'download'" class="audio-row">
              <span class="scope-label">是否同步音频：</span>
              <label class="audio-toggle">
                <input v-model="includeAudio" type="checkbox" />
              </label>
            </div>

            <div class="qr-box">
              <img v-if="qrDataUrl" :src="qrDataUrl" :alt="direction === 'upload' ? '回传二维码' : '同步二维码'" class="qr-img" />
              <div v-else class="qr-placeholder">生成中…</div>
            </div>

            <div class="url-row">
              <input class="url-input" :value="syncUrl" readonly @focus="$event.target.select()" />
              <button class="copy-btn" @click="copyUrl">复制</button>
            </div>

            <div v-if="ips.length > 1" class="ip-picker">
              <span class="ip-label">本机地址：</span>
              <button
                v-for="ip in ips"
                :key="ip"
                class="ip-chip"
                :class="{ active: ip === selectedIp }"
                @click="selectedIp = ip"
              >{{ ip }}</button>
            </div>

            <div class="tips">
              <div>• 手机需与电脑连接<b>同一 WiFi</b>，且首次需放行 5173 端口入站</div>
              <template v-if="direction === 'upload'">
                <div>• 只回传手机本机新增/取消的<b>收藏句子</b>与<b>重点词汇标记</b>，按内容签名增量合并，不动正文与笔记</div>
                <div class="tips-scope">
                  <template v-if="scope === 'folder'">• 单文件夹回传<b>包含其下所有子文件夹</b>内已编辑的文章；不支持全量回传</template>
                  <template v-else>• 单篇回传仅合并<b>所选这一篇</b>的收藏与重点，电脑上同篇的其他编辑保留不变</template>
                </div>
              </template>
              <template v-else>
                <div>• 同步包含所选范围的文字数据 {{ includeAudio ? '及已缓存的 Andrew 音频' : '（不含音频，可勾选「同步音频」一并导出）' }}，库大时耗时稍长</div>
                <div class="tips-scope">
                  <template v-if="scope === 'root'">• 全量同步为<b>整包覆盖</b>，手机端只读，不会改动电脑数据</template>
                  <template v-else-if="scope === 'folder'">• 当前文件夹同步<b>包含其下所有子文件夹</b>，仅新增/更新这部分数据，手机其他文件夹保留不变</template>
                  <template v-else>• 单篇同步仅<b>新增/更新这一篇</b>（含正文、笔记、批注{{ includeAudio ? '与已缓存音频' : '' }}），手机其他文章保留不变；不包含删除</template>
                </div>
              </template>
            </div>
            </template>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgba(24, 38, 60, 0.42);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.dialog {
  width: 440px;
  max-width: 100%;
  background: #fff;
  border: 1px solid #e6ebf2;
  border-radius: 16px;
  box-shadow: 0 24px 64px rgba(20, 35, 60, 0.24);
  overflow: hidden;
}
.dialog-head {
  display: flex;
  align-items: center;
  padding: 16px 20px;
  border-bottom: 1px solid #eef1f6;
  background: linear-gradient(180deg, #fbfcfe 0%, #fff 100%);
}
.head-title { flex: 1; font-size: 16px; font-weight: 600; color: #1a2433; }
.head-close {
  border: none; background: none; font-size: 16px; color: #8892a4;
  cursor: pointer; padding: 4px 8px; border-radius: 6px;
}
.head-close:hover { background: #f0f3f8; color: #1a2433; }
.dialog-body { padding: 18px 20px 22px; }
.dir-row { display: flex; gap: 8px; margin-bottom: 14px; }
.head-icon { width: 18px; height: 18px; vertical-align: -3px; margin-right: 4px; }
.dir-chip {
  flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid #dbe2ec; border-radius: 10px; padding: 8px 10px;
  font-size: 13px; font-weight: 600; background: #fff; color: #4a5568; cursor: pointer;
}
.dir-chip.active { border-color: #3182ce; background: #ebf8ff; color: #2b6cb0; }
.dir-icon { width: 16px; height: 16px; flex-shrink: 0; }
.hint { margin: 0 0 16px; font-size: 13px; line-height: 1.7; color: #4a5568; }
.state { padding: 24px 0; text-align: center; font-size: 13px; color: #718096; }
.state-error { color: #c53030; }
.upload-success {
  margin: 0 0 14px; padding: 10px 12px; border-radius: 10px;
  border: 1px solid #b7f0c8; background: #f0fdf4; color: #1b7a3d;
}
.upload-success-title { font-size: 13px; font-weight: 700; margin-bottom: 3px; }
.upload-success-desc { font-size: 12px; line-height: 1.6; }
.current-folder-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.current-folder-path {
  font-size: 12px; font-weight: 600; color: #2d3748;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.scope-row { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.scope-label { font-size: 12px; color: #718096; }
.scope-chip {
  border: 1px solid #dbe2ec; border-radius: 8px; padding: 5px 12px;
  font-size: 12px; font-weight: 600; background: #fff; color: #4a5568; cursor: pointer;
}
.scope-chip.active { border-color: #3182ce; background: #ebf8ff; color: #2b6cb0; }
.scope-chip:disabled { opacity: 0.5; cursor: not-allowed; }
.folder-row { display: flex; align-items: center; gap: 8px; height: 32px; box-sizing: border-box; margin-bottom: 12px; }
.folder-select {
  flex: 1; min-width: 0; padding: 6px 8px; font-size: 12px;
  border: 1px solid #dbe2ec; border-radius: 8px; background: #fff; color: #2d3748;
}
.folder-hint { font-size: 11px; color: #a0aec0; white-space: nowrap; }
.audio-row { display: flex; align-items: center; gap: 8px; height: 30px; box-sizing: border-box; margin-bottom: 12px; }
.audio-toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #4a5568; cursor: pointer; }
.audio-toggle input { accent-color: #3182ce; cursor: pointer; margin: 0; }
.qr-box {
  width: 248px; height: 248px; margin: 0 auto 16px;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid #e6ebf2; border-radius: 12px; background: #fafbfc;
}
.qr-img { display: block; width: 240px; height: 240px; }
.qr-placeholder { font-size: 13px; color: #a0aec0; }
.url-row { display: flex; gap: 8px; }
.url-input {
  flex: 1; min-width: 0; padding: 8px 10px; font-size: 12px; font-family: monospace;
  border: 1px solid #dbe2ec; border-radius: 8px; background: #f8fafc; color: #2d3748;
}
.copy-btn {
  border: none; border-radius: 8px; padding: 8px 14px; font-size: 13px;
  background: #3182ce; color: #fff; cursor: pointer;
}
.copy-btn:hover { background: #2b6cb0; }
.ip-picker { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.ip-label { font-size: 12px; color: #718096; }
.ip-chip {
  border: 1px solid #dbe2ec; border-radius: 999px; padding: 4px 10px;
  font-size: 12px; font-family: monospace; background: #fff; color: #4a5568; cursor: pointer;
}
.ip-chip.active { border-color: #3182ce; background: #ebf8ff; color: #2b6cb0; }
.tips {
  margin-top: 16px; padding: 12px 14px; border-radius: 10px;
  background: #f7fafc; font-size: 12px; line-height: 1.8; color: #718096;
}
/* 三条范围说明长度不同，固定两行高度，避免切换时卡片高度变化 */
.tips-scope { min-height: 44px; }
</style>

import { ref } from 'vue'

// 手机 H5 单一共享状态实例：避免在组件树之间层层透传 props，保持与原单文件一致的行为
export const LAST_ARTICLE_KEY = 'lastArticleId'
export const MOBILE_FONT_SIZE_KEY = 'mobileFontSize'
export const MOBILE_FONT_KEY = 'mobileFontFamily'
export const NOTE_MODE_KEY = 'mobileNoteMode'
export const LOOKUP_TOOL_POS_KEY = 'mobileLookupToolPos'
export const LOOKUP_TOOL_W = 84
export const LOOKUP_TOOL_H = 34

export const FONT_OPTIONS = [
  { key: 'f1', label: '系统默认（SF Pro）' },
  { key: 'f2', label: 'Roboto' },
  { key: 'f3', label: 'Literata' },
  { key: 'f4', label: 'New York' },
  { key: 'f5', label: 'Georgia' },
  { key: 'f6', label: 'Bookerly' },
  { key: 'f7', label: 'Verdana' },
  { key: 'f8', label: 'Atkinson Hyperlegible' },
]

export const view = ref('home') // 'home' | 'reader' | 'number'
export const bundle = ref(null)
export const error = ref('')
export const loading = ref(true)

// 浏览状态
export const currentFolder = ref('root')
export const searchQuery = ref('')
export const readerArticle = ref(null)
// 手机本机增量编辑（收藏 / 重点），与同步包基线叠加显示，供后续单篇 / 单文件夹回传电脑
export const articleEdits = ref({ favoriteAdd: [], favoriteDel: [], marks: {} })

// 阅读偏好与阅读位置（本机 localStorage，不随同步包走；字号/字体用独立键，不与桌面网页共用）
export const fontSize = ref(Number(localStorage.getItem(MOBILE_FONT_SIZE_KEY)) || 16)
export const fontKey = ref(localStorage.getItem(MOBILE_FONT_KEY))
if (!FONT_OPTIONS.some((f) => f.key === fontKey.value)) fontKey.value = 'f5'
export const subtitleEnabled = ref(localStorage.getItem('readSubtitleEnabled') === '1')
export const noteMode = ref(localStorage.getItem(NOTE_MODE_KEY) === '1')
export const showSettings = ref(false)
export const activeTab = ref('body') // 'body' | 'marked'
export const markedView = ref('vocab') // 'annotations' | 'vocab' | 'favorites'
export const activeNote = ref(null)
export const showFolderDrawer = ref(false)
export const activeMarkedNoteIndex = ref(-1)

// 查词卡与常驻悬浮查词按钮
export const showWordCard = ref(false)
export const lookupTool = ref('')
export const wordQuery = ref('')
export const wordResult = ref({})
export const wordLoading = ref(false)
export const wordSuggestions = ref([])

// 朗读与音频状态
export const isPlaying = ref(false)
export const playingPara = ref(-1)
export const currentWord = ref('')
export const readingRange = ref(null)
export const subtitleText = ref({ english: '', chinese: '' })
export const paraList = ref([])
export const audioReady = ref(false)
export const ttsDownloading = ref(false)
export const ttsCancel = ref(false)
export const ttsProgress = ref({ done: 0, total: 0 })
export const showAudioPanel = ref(false)
export const showAudioDetail = ref(false)
export const audioStatus = ref({ total: 0, ready: 0, missing: 0, items: [] })
export const activeAudioIndices = ref([])
export const audioStatusLoading = ref(false)

// 回传与提示
export const uploadBusy = ref(false)
export const toastMsg = ref('')

// DOM 引用
export const appEl = ref(null)
export const drawerBodyEl = ref(null)
export const readerScrollEl = ref(null)
export const homeListEl = ref(null)
export const noteSheetEl = ref(null)
export const wordInputRef = ref(null)
export const redOverlayEl = ref(null)
export const numberListeningRef = ref(null)
export const redOverlayWidth = ref(0)
export const redOverlayHeight = ref(0)
export const redRenderTick = ref(0)

export function clampLookupToolPos(left, top) {
  const w = appEl.value?.clientWidth || window.innerWidth
  const h = appEl.value?.clientHeight || window.innerHeight
  return {
    left: Math.max(8, Math.min(left, Math.max(8, w - LOOKUP_TOOL_W - 8))),
    top: Math.max(8, Math.min(top, Math.max(8, h - LOOKUP_TOOL_H - 8))),
  }
}

function loadLookupToolPos() {
  try {
    const raw = localStorage.getItem(LOOKUP_TOOL_POS_KEY)
    if (raw) {
      const p = JSON.parse(raw)
      if (Number.isFinite(p?.left) && Number.isFinite(p?.top)) return clampLookupToolPos(p.left, p.top)
    }
  } catch (_) { /* 忽略损坏的本地坐标 */ }
  return null
}

export const savedLookupToolPos = loadLookupToolPos()
export const lookupToolPos = ref(savedLookupToolPos || { left: 0, top: 0 })

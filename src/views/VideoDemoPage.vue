<template>
  <div class="demo-root">
    <div class="demo-head">
      <button class="back-btn" @click="goBack">← 返回</button>
      <h1>全文朗读视频 · 样片原型</h1>
      <span class="badge">纯前端生成 · 无 FFmpeg</span>
    </div>

    <div class="demo-body">
      <section class="panel">
        <h2>1. 选择文章</h2>
        <div v-if="!article" class="picker">
          <label>文章 ID（可从文章页地址栏 /article/ 后取得）</label>
          <div class="row">
            <input v-model.trim="articleId" placeholder="例如 123" @keyup.enter="loadArticle" />
            <button :disabled="loadingArticle || !articleId" @click="loadArticle">
              {{ loadingArticle ? '加载中…' : '加载' }}
            </button>
          </div>
          <p v-if="loadError" class="error">{{ loadError }}</p>
          <p class="hint">
            也可从文章页打开：地址后加 <code>?demo=1</code> 不会跳转；直接用本页输入 ID 最快。
          </p>
        </div>
        <div v-else class="article-info">
          <div class="article-title">{{ article.title }}</div>
          <div class="meta">段落 {{ paragraphCount }} 段 · 样片取前 {{ maxParagraphs }} 段</div>
          <button class="link-btn" @click="article = null">换一篇</button>
        </div>

        <h2>2. 样片设置</h2>
        <div class="settings">
          <label>
            音色
            <select v-model="voice">
              <option v-for="v in voices" :key="v.id" :value="v.id">{{ v.name }} · {{ v.desc }}</option>
            </select>
          </label>
          <label>
            段数（默认全部 {{ paragraphCount || '—' }} 段，可减少）
            <input
              v-model.number="maxParagraphs"
              type="number"
              min="1"
              :max="paragraphCount || 10"
            />
          </label>
          <label>
            字幕字号 {{ fontSize }}px（行高自动联动）
            <input v-model.number="fontSize" type="range" min="42" max="108" step="3" />
          </label>
          <label class="check-label">
            <input type="checkbox" v-model="burnSubtitles" />
            烧录双语字幕到画面（英文上中文下，默认只写独立字幕轨）
          </label>
          <label class="check-label">
            <input type="checkbox" v-model="burnVocabPanel" />
            烧录右侧词汇栏到画面（取消后正文铺满全宽）
          </label>
        </div>

        <button
          class="generate-btn"
          :disabled="!article || generating || !supported"
          @click="startGenerate"
        >
          {{ generating ? '生成中…' : '生成样片 MP4' }}
        </button>
        <p v-if="!supported" class="error">当前浏览器不支持 WebCodecs / Mediabunny，请用 Chrome 或 Edge。</p>
        <p v-if="genError" class="error">{{ genError }}</p>

        <div v-if="stage" class="progress">
          <div class="progress-label">{{ stageText }} · {{ Math.round(progress * 100) }}%</div>
          <div class="progress-track"><div class="progress-fill" :style="{ width: progress * 100 + '%' }"></div></div>
        </div>

        <div v-if="result" class="result">
          <h3>样片完成</h3>
          <p class="result-info">
            <strong>时长 {{ durationText }}</strong>
            <strong>大小 {{ fileSizeText }}</strong>
            <span>{{ result.wordCount }} 词 · {{ result.sentenceCount }} 句 · {{ result.paragraphCount }} 段</span>
            <span>双语字幕 {{ result.subtitleCount }}/{{ result.subtitleTotal }} 条（{{ result.burnedIn ? '已烧录进画面 + 独立轨' : '独立字幕轨' }}）</span>
            <span>右侧词汇栏 {{ result.vocabPanelBurnedIn ? '已烧录' : '未烧录' }}</span>
            <span v-if="result.vocabCount">烧录词汇 {{ result.vocabCount }} 句</span>
            <span v-if="result.annotationCount">标注 {{ result.annotationCount }} 句</span>
          </p>
          <video :src="videoUrl" controls class="preview"></video>
          <div class="download-row">
            <button class="download-btn" :disabled="savingFile" @click="saveVideo">
              {{ savingFile ? '保存中…' : '保存到文件夹' }}
            </button>
            <span v-if="result.subtitleCount" class="subtitle-downloads">
              <span class="download-label">字幕：</span>
              <button
                v-for="fmt in subtitleFormats"
                :key="fmt"
                class="download-btn"
                :disabled="savingFile"
                @click="saveSubtitle(fmt)"
              >{{ fmt.toUpperCase() }}</button>
            </span>
          </div>
          <p class="hint">
            文件由后端直接写入 <code>{{ exportDir }}</code>，不走浏览器下载；同名文件覆盖。
            <span v-if="savedFiles.length">已保存：{{ savedFiles.join('、') }}</span>
          </p>
        </div>
      </section>

      <section class="panel notes">
        <h2>验证要点</h2>
        <ul>
          <li>正文同款样式：白底、深灰字、行高 1.8；仅当前词 #fde047 黄底 + 深色字</li>
          <li>行内两端对齐（末行自然左对齐）；全文跨段显示，段间空行；读到哪行哪行固定在画面约 42% 高度，从下往上滚动</li>
          <li>字幕字号可在 42–108px 调整（行高按 1.8 联动）</li>
          <li>高亮与音频逐词同步（Edge TTS WordBoundary）</li>
          <li>段间静音 300ms，音画不错位</li>
          <li>双语字幕（英文原句在上、中文译文在下）按当前朗读句匹配笔记卡片，默认写入 MP4 独立 WebVTT 字幕轨（浏览器预览不显示内嵌轨，可保存 SRT / ASS / LRC / VTT 外挂到同一文件夹）；勾选「烧录」后额外画进画面，英文白字 / 中文浅黄字，任何播放器都可见</li>
          <li>右侧词汇栏可勾选烧录到画面（默认开启）；取消后不画右栏，正文铺满全宽</li>
          <li>纯前端：不依赖 FFmpeg、不依赖页面 DOM</li>
        </ul>
        <p class="hint">这是样片原型，默认取文章全部段落（可下调），参数固定（1920×1080 / 30fps / H.264 + AAC）。字幕字号与两个烧录开关记忆在本机，段数上限自动跟随当前文章。</p>
      </section>
    </div>
  </div>
</template>

<script>
import { fetchArticle, fetchAnnotations, fetchCanvasStrokes, fetchNoteFavorites, fetchNoteMarks } from '@/api'
import { useVideoDemo } from '@/composables/useVideoDemo'
import { READ_VOICES, currentVoice } from '@/composables/useReadAloud'
import { buildSubtitleFile, SUBTITLE_FORMATS } from '@/utils/subtitleFormats'
import { normalizeQuotes } from '@/utils/normalizeQuotes'
import { saveExportFile } from '@/utils/pdfService'
import { notifyError, notifySuccess } from '@/utils/feedback'

// 本机记忆键：字幕字号 + 两个烧录开关。localStorage 不可用时静默回退默认值。
const FONT_SIZE_KEY = 'videoDemoFontSize'
const BURN_SUBTITLES_KEY = 'videoDemoBurnSubtitles'
const BURN_VOCAB_PANEL_KEY = 'videoDemoBurnVocabPanel'

function readStorage(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, String(value))
  } catch {
    // 隐私模式 / 存储配额不足：忽略，不影响生成
  }
}

export default {
  name: 'VideoDemoPage',
  data() {
    const savedSize = Number(readStorage(FONT_SIZE_KEY, 69))
    const savedBurn = readStorage(BURN_SUBTITLES_KEY, 'false')
    const savedBurnPanel = readStorage(BURN_VOCAB_PANEL_KEY, 'true')
    return {
      articleId: new URLSearchParams(window.location.search).get('article') || '',
      article: null,
      annotations: [],
      redLines: [],
      favorites: [],
      noteMarks: {},
      loadingArticle: false,
      loadError: '',
      voice: currentVoice.value,
      voices: READ_VOICES,
      maxParagraphs: 3,
      fontSize: savedSize >= 42 && savedSize <= 108 ? savedSize : 69,
      burnSubtitles: savedBurn === 'true',
      burnVocabPanel: savedBurnPanel === 'true',
      generating: false,
      stage: '',
      progress: 0,
      stageText: '',
      genError: '',
      result: null,
      videoUrl: '',
      subtitleCues: [],
      subtitleFormats: SUBTITLE_FORMATS,
      savingFile: false,
      savedFiles: [],
      exportDir: 'D:\\EdgeDownload\\外刊内容导出',
      supported:
        typeof window !== 'undefined' &&
        typeof VideoEncoder !== 'undefined' &&
        typeof AudioEncoder !== 'undefined',
    }
  },
  computed: {
    paragraphCount() {
      if (!this.article) return 0
      return String(this.article.content || '')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean).length
    },
    fileName() {
      const title = String(this.article?.title || 'sample').replace(/[\\/:*?"<>|]/g, '_')
      return `${title}-朗读样片.mp4`
    },
    fileSizeText() {
      const size = this.result?.blob?.size || 0
      if (!size) return '0 KB'
      return size >= 1024 * 1024
        ? `${(size / 1024 / 1024).toFixed(2)} MB`
        : `${(size / 1024).toFixed(0)} KB`
    },
    durationText() {
      const sec = Math.round(this.result?.durationSec || 0)
      const m = Math.floor(sec / 60)
      const s = String(sec % 60).padStart(2, '0')
      return `${m}:${s}`
    },
  },
  watch: {
    fontSize(v) {
      writeStorage(FONT_SIZE_KEY, v)
    },
    burnSubtitles(v) {
      writeStorage(BURN_SUBTITLES_KEY, v ? 'true' : 'false')
    },
    burnVocabPanel(v) {
      writeStorage(BURN_VOCAB_PANEL_KEY, v ? 'true' : 'false')
    },
    maxParagraphs(v) {
      const cap = this.paragraphCount || 10
      if (!Number.isFinite(v) || v < 1) this.maxParagraphs = 1
      else if (v > cap) this.maxParagraphs = cap
    },
  },
  mounted() {
    // 仅在从文章页带 article 参数跳转进来时自动加载；不再从 localStorage 恢复上次文章
    if (new URLSearchParams(window.location.search).get('article')) this.loadArticle()
  },
  beforeUnmount() {
    if (this.videoUrl) URL.revokeObjectURL(this.videoUrl)
  },
  methods: {
    goBack() {
      this.$router.push('/')
    },
    exportBaseName() {
      return String(this.article?.title || 'sample').replace(/[\\/:*?"<>|]/g, '_')
    },
    // 文件统一交给后端写盘，前端不再 createObjectURL + <a download> 走 Edge 下载
    async saveToDir(name, blob) {
      if (this.savingFile) return null
      this.savingFile = true
      try {
        const saved = await saveExportFile(name, blob)
        if (!this.savedFiles.includes(saved.file)) this.savedFiles.push(saved.file)
        notifySuccess(`已保存到 ${saved.dir}：${saved.file}`)
        return saved
      } catch (e) {
        notifyError('保存文件失败：' + ((e && e.message) || e))
        return null
      } finally {
        this.savingFile = false
      }
    },
    async saveVideo() {
      if (!this.result?.blob) return
      await this.saveToDir(this.fileName, this.result.blob)
    },
    async saveSubtitle(format) {
      const text = buildSubtitleFile(this.subtitleCues, format)
      if (!text) return
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
      await this.saveToDir(`${this.exportBaseName()}-双语字幕.${format}`, blob)
    },
    async loadArticle() {
      this.loadingArticle = true
      this.loadError = ''
      this.article = null
      this.result = null
      this.noteMarks = {}
      try {
        const [res, annRes, strokeRes, favRes, marksRes] = await Promise.all([
          fetchArticle(this.articleId),
          fetchAnnotations(this.articleId),
          fetchCanvasStrokes(this.articleId),
          // 收藏接口失败不应阻断文章加载（视频页收藏只影响粗体）
          fetchNoteFavorites(this.articleId).catch(() => ({ data: [] })),
          // 重点标记只读；失败时退化为无标记，不影响视频生成
          fetchNoteMarks(this.articleId).catch(() => ({ data: {} })),
        ])
        if (res?.status !== 'ok' || !res.data) throw new Error('文章不存在或接口异常')
        this.article = res.data
        this.annotations = annRes?.data || []
        this.redLines = strokeRes?.data || []
        this.favorites = favRes?.data || []
        const rawMarks = marksRes?.data && typeof marksRes.data === 'object' ? marksRes.data : {}
        this.noteMarks = Object.keys(rawMarks).reduce((acc, k) => {
          acc[normalizeQuotes(k)] = rawMarks[k]
          return acc
        }, {})
        // 默认全量导出：段数直接取当前文章的实际段落数（用户仍可在输入框下调）
        this.maxParagraphs = Math.max(1, this.paragraphCount)
      } catch (e) {
        this.loadError = e.message || '加载失败'
      } finally {
        this.loadingArticle = false
      }
    },
    async startGenerate() {
      this.generating = true
      this.genError = ''
      this.result = null
      this.stage = ''
      this.subtitleCues = []
      if (this.videoUrl) {
        URL.revokeObjectURL(this.videoUrl)
        this.videoUrl = ''
      }
      try {
        const { generate } = useVideoDemo()
        const out = await generate({
          article: this.article,
          annotations: this.annotations,
          redLines: this.redLines,
          favorites: this.favorites,
          marks: this.noteMarks,
          notes: this.article.notes || '',
          voice: this.voice,
          maxParagraphs: this.maxParagraphs,
          fontSize: this.fontSize,
          burnSubtitles: this.burnSubtitles,
          burnVocabPanel: this.burnVocabPanel,
          onStage: (stage, pct, detail) => {
            this.stage = stage
            this.progress = pct
            this.stageText = detail
          },
        })
        this.videoUrl = URL.createObjectURL(out.blob)
        this.subtitleCues = out.subtitleCues || []
        this.result = out
        // 生成完成即由后端落盘；失败只提示，不清除预览结果，可点「保存到文件夹」重试
        this.savedFiles = []
        await this.saveToDir(this.fileName, out.blob)
      } catch (e) {
        this.genError = e.message || '生成失败'
        console.error('[VideoDemo] 生成失败', e)
      } finally {
        this.generating = false
        this.stage = ''
      }
    },
  },
}
</script>

<style scoped>
.demo-root {
  min-height: 100vh;
  background: #f5f7fa;
  padding: 24px;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}
.demo-head {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 20px;
}
.demo-head h1 {
  font-size: 1.4rem;
  margin: 0;
  color: #1f2937;
}
.back-btn,
.download-btn {
  border: 1px solid #d1d5db;
  background: #fff;
  border-radius: 6px;
  padding: 6px 12px;
  cursor: pointer;
  color: #374151;
  text-decoration: none;
  font-size: 0.9rem;
}
.download-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
.subtitle-downloads {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.download-label {
  font-size: 0.85rem;
  color: #6b7280;
}
.badge {
  font-size: 0.75rem;
  color: #0ea5e9;
  border: 1px solid #bae6fd;
  background: #f0f9ff;
  padding: 2px 8px;
  border-radius: 10px;
}
.demo-body {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr);
  gap: 20px;
  max-width: 1200px;
}
.panel {
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  padding: 20px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
}
.panel h2 {
  font-size: 1.05rem;
  margin: 0 0 12px;
  color: #111827;
}
.panel h2:not(:first-child) {
  margin-top: 24px;
}
.row {
  display: flex;
  gap: 8px;
}
.row input,
.settings input:not([type='range']):not([type='checkbox']),
.settings select,
.picker input {
  border: 1px solid #d1d5db;
  border-radius: 6px;
  padding: 7px 10px;
  font-size: 0.9rem;
}
.row button,
.generate-btn {
  border: 0;
  border-radius: 6px;
  padding: 7px 18px;
  cursor: pointer;
  background: #2563eb;
  color: #fff;
  font-size: 0.9rem;
}
button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.settings {
  display: flex;
  gap: 24px;
  flex-wrap: wrap;
}
.settings label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.85rem;
  color: #4b5563;
}
.settings label.check-label {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
.settings input[type='checkbox'] {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: #2563eb;
  cursor: pointer;
}
.settings input[type='range'] {
  -webkit-appearance: none;
  appearance: none;
  width: 220px;
  height: 18px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.settings input[type='range']:focus {
  outline: none;
}
.settings input[type='range']::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: 999px;
  background: linear-gradient(90deg, #2563eb, #60a5fa);
}
.settings input[type='range']::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 16px;
  height: 16px;
  margin-top: -5px;
  border: 2px solid #2563eb;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.25);
  transition: box-shadow 0.15s ease, transform 0.15s ease;
}
.settings input[type='range']:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.2);
}
.settings input[type='range']:active::-webkit-slider-thumb {
  transform: scale(1.1);
}
.settings input[type='range']::-moz-range-track {
  height: 6px;
  border-radius: 999px;
  background: linear-gradient(90deg, #2563eb, #60a5fa);
}
.settings input[type='range']::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border: 2px solid #2563eb;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.25);
}
.settings input[type='range']:focus-visible::-moz-range-thumb {
  box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.2);
}
.generate-btn {
  margin-top: 20px;
  padding: 10px 24px;
  font-size: 1rem;
}
.error {
  color: #dc2626;
  font-size: 0.85rem;
}
.hint,
.meta {
  color: #6b7280;
  font-size: 0.82rem;
}
.article-title {
  font-weight: 600;
  color: #1f2937;
}
.link-btn {
  border: 0;
  background: none;
  color: #2563eb;
  cursor: pointer;
  font-size: 0.82rem;
  padding: 0;
  margin-top: 6px;
}
.notes ul {
  padding-left: 18px;
  color: #4b5563;
  font-size: 0.88rem;
  line-height: 1.9;
}
.progress {
  margin-top: 18px;
}
.progress-label {
  font-size: 0.82rem;
  color: #4b5563;
  margin-bottom: 6px;
}
.progress-track {
  height: 8px;
  background: #e5e7eb;
  border-radius: 4px;
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  background: #38bdf8;
  transition: width 0.15s;
}
.result {
  margin-top: 24px;
  border-top: 1px solid #e5e7eb;
  padding-top: 16px;
}
.result h3 {
  margin: 0 0 8px;
  font-size: 1rem;
}
.result-info {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin: 8px 0;
  font-size: 0.9rem;
}
.result-info strong {
  color: #1f2937;
}
.result-info span {
  color: #6b7280;
  font-size: 0.82rem;
}
.preview {
  width: 100%;
  max-width: 640px;
  border-radius: 6px;
  background: #111827;
  display: block;
  margin: 12px 0;
}
</style>

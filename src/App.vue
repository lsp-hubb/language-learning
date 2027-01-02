<script setup>
import { ref, provide, watch, computed, reactive, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import CodeGate from '@/components/CodeGate.vue'
import NotePanel from '@/components/NotePanel.vue'
import LocalChatPanel from '@/components/LocalChatPanel.vue'
import AiExplainPanel from '@/components/AiExplainPanel.vue'
import { useAiExplain } from '@/composables/useAiExplain'

const router = useRouter()
const route = useRoute()
const ready = ref(false)

// 文章页三栏布局只在该路由渲染：左笔记 / 中间正文 / 右 AI（面板常驻，无开关）
const isArticlePage = computed(() => route.name === 'article')

// 当前文章 ID（供笔记面板读取/保存），从路由参数获取
const currentArticleId = computed(() => route.params.id || '')
provide('currentArticleId', currentArticleId)

// AI 释义（正文右键 AI 解释 / 总结该段 / 解释本句）结果在右侧独立的「AI 释义」站点显示
// 释义会话（含追问）由 useAiExplain 持久化到 localStorage['aiExplainConversations']，切换文章不清空
const { activeNonce: aiExplainNonce } = useAiExplain()

// 笔记面板跨组件搜索：正文选中文本 → 笔记面板查找匹配并高亮滚动
// noteSearchNonce 每次选中都递增，即使文本相同也触发 NotePanel 重新查找
const noteSearchText = ref('')
const noteSearchNonce = ref(0)
// 正向划词的「同一句」锚点：{ noteIndex }，由 ArticleReader 用朗读同源的 sentenceList
// 把选区起点映射到笔记卡片；null 表示选区不在任何笔记句内，退回全文查找
const noteSearchScope = ref(null)
provide('noteSearchText', noteSearchText)
provide('noteSearchNonce', noteSearchNonce)
provide('noteSearchScope', noteSearchScope)

// 反向联动：笔记面板中选中文字 → 正文高亮匹配词并跳转
// NotePanel 写入 readerSearchText（补全后的完整词）与 readerSearchScope（所在笔记卡片下标，
// 用于把命中限定在同一句），并递增 readerSearchNonce
// ArticleReader watch readerSearchNonce 后在正文 DOM 中高亮同一句内的命中并滚动到第一个
const readerSearchText = ref('')
const readerSearchNonce = ref(0)
// 笔记划词的「同一句」锚点：{ noteIndex }；null 表示全文查找（如 ?q= 进入 / 文件管理器查找）
const readerSearchScope = ref(null)
provide('readerSearchText', readerSearchText)
provide('readerSearchNonce', readerSearchNonce)
provide('readerSearchScope', readerSearchScope)

// 反向联动当前定位到的正文命中下标（-1 表示无）。由 App 统一持有：
// ArticleReader 用它渲染 .reader-hit-current，NotePanel 回车翻页写入。
// 用 reactive 对象而非 ref：NotePanel 是 Options API，避免 inject ref 解包歧义。
const readerHit = reactive({ index: -1 })
provide('readerHit', readerHit)

// 记录最后一次触发的联动方向：'forward' = 正文选中→笔记高亮；'reverse' = 笔记选中→正文高亮
// 供"点击空白清除选区时"只清除当前激活的那一侧高亮
const activeSearchMode = ref('')
provide('activeSearchMode', activeSearchMode)

// 批注桥：文章页（ArticlePage）注册批注能力，常驻的笔记面板（NotePanel）复用。
// 二者不是父子关系，故用 provide/inject 共享同一份批注数据与卡片交互，
// 使笔记英文行与正文互为镜像：正文有的批注在笔记里同样高亮 / 下划线，
// 在笔记里做的批注也会落到正文对应位置。
const annotationBridge = ref(null)
provide('annotationBridge', annotationBridge)

// 笔记英文行（供正文逐句朗读）：NotePanel 解析笔记后写入，ArticleReader inject 后
// 用 annotationBridge.findTextInParagraphs 定位到正文段落。用 ref 便于 Options API 写入。
// 条目为 { text, noteIndex }，noteIndex 是原笔记卡片下标（空英文行会被过滤，索引会错位）。
const noteSentences = ref([])
provide('noteSentences', noteSentences)

// 笔记卡片收藏的英文句（供正文加粗）：NotePanel 收藏变化时写入，ArticleReader inject 后
// 用 annotationBridge.findTextInParagraphs 定位到正文。用 reactive 对象便于 Options API 写入。
const favoriteState = reactive({ englishList: [] })
provide('favoriteState', favoriteState)

// 逐句朗读当前句对应的笔记卡片下标（-1 表示未在逐句朗读 / 已停止）。
// ArticleReader 启动 / 切句 / 停止时写入，NotePanel watch 后滚动定位并高亮对应卡片。
// cardLoopNoteIndex / cardLoopNonce：笔记卡片「循环播放该句」按钮的请求信号——
// NotePanel 写入目标卡片下标并自增 nonce，ArticleReader watch nonce 后在正文句子序列里
// 找对应 noteIdx 的句子循环播放；与正文朗读互斥（同一时刻只一处出声）。
// cardParaLoopNoteIndex / cardParaLoopNonce：笔记卡片「从当前句循环该段」快捷键 C 的请求信号，
// 同上由 ArticleReader watch 后从该句起点循环整段；两套 nonce 各自独立，启动对方时互相熄灭。
// 用 reactive 对象而非 ref：NotePanel 是 Options API，避免 inject ref 解包歧义。
const sentenceState = reactive({
  noteIndex: -1,
  noteJumpNonce: 0, // 同一张卡片在下一遍循环里再次命中时也要重新滚动定位
  cardLoopNoteIndex: -1,
  cardLoopNonce: 0,
  cardParaLoopNoteIndex: -1,
  cardParaLoopNonce: 0,
})
provide('sentenceState', sentenceState)

// NotePanel 笔记中选中文字时回调：写入 readerSearch* 并自增，
// 触发 ArticleReader 在正文高亮「同一句内」的命中词并滚动到第一个。
// payload 兼容旧的字符串形态；带 noteIndex 时按该笔记卡片对应的正文句限定范围。
function onReverseSelect(payload) {
  const data = typeof payload === 'string' ? { text: payload } : (payload || {})
  activeSearchMode.value = 'reverse'
  readerHit.index = 0 // 新一次反向选中：定位到第一个命中
  readerSearchText.value = data.text || ''
  readerSearchScope.value = Number.isInteger(data.noteIndex) ? { noteIndex: data.noteIndex } : null
  readerSearchNonce.value++
}

// 从文件管理器搜索进入文章时由 ArticlePage 调用：写入正文查找词并触发高亮 + 滚到第一个命中。
// 复用 NotePanel → 正文 的同一条反向联动链路，无需另建高亮机制；此处是全文查找，不按句限定。
function startFind(text) {
  activeSearchMode.value = 'reverse'
  readerHit.index = 0
  readerSearchText.value = text
  readerSearchScope.value = null
  readerSearchNonce.value++
}
provide('startFind', startFind)
provide('clearFind', clearActiveSearch)

// 清除联动高亮（选区消失时调用）：两侧都清，避免只清"最后激活的一侧"时
// 另一侧残留旧高亮（表现为正文/笔记留下已无对应的命中标记）
function clearActiveSearch() {
  if (readerSearchText.value) {
    readerSearchText.value = ''
    readerSearchScope.value = null
    readerSearchNonce.value++ // 触发 ArticleReader 清除正文 reader-hit
  }
  if (noteSearchText.value) {
    noteSearchText.value = ''
    noteSearchScope.value = null
    noteSearchNonce.value++ // 触发 NotePanel 清空匹配卡片高亮
  }
  readerHit.index = -1
  // 清除后重置激活方向，避免选区再次为空时重复触发
  activeSearchMode.value = ''
}

// 监听选区变化：当选区变为空（点击空白/按 Esc 等清空选区）时，清除当前激活的高亮
function onSelectionChange() {
  const sel = window.getSelection?.()
  const isEmpty = !sel || sel.isCollapsed || !sel.toString()
  if (isEmpty) clearActiveSearch()
}
if (typeof document !== 'undefined') {
  document.addEventListener('selectionchange', onSelectionChange)
  onUnmounted(() => {
    document.removeEventListener('selectionchange', onSelectionChange)
  })
}

// ===== 侧边栏 AI 站点定义 =====
// 外部站点为 iframe 常驻 DOM，切换只显隐不重建；local 为本地模型聊天，explain 为 AI 释义
const SIDE_SITE_DEFS = {
  yuanbao: { name: '元宝', url: 'https://yuanbao.tencent.com/chat/naQivTmsDa' },
  doubao:  { name: '豆包', url: 'https://www.doubao.com/chat/' },
  local:   { name: '本地', url: '' },
  explain: { name: 'AI 释义', url: '' },
}
// 仅外部站点需要 iframe（本地方案与 AI 释义由本地组件渲染）
const iframeSites = computed(() =>
  Object.fromEntries(Object.entries(SIDE_SITE_DEFS).filter(([, s]) => s.url)),
)
const SIDE_STATE_KEY = 'sidePanelState'

function loadSideState() {
  try {
    const raw = localStorage.getItem(SIDE_STATE_KEY)
    if (raw) {
      const s = JSON.parse(raw)
      if (s && SIDE_SITE_DEFS[s.site]) return s.site
    }
  } catch (_) {}
  return 'yuanbao'
}

const sideSite = ref(loadSideState())
watch(sideSite, (v) => {
  try { localStorage.setItem(SIDE_STATE_KEY, JSON.stringify({ site: v })) } catch (_) {}
})
// 正文触发 AI 释义后自动切到右侧「AI 释义」站点（站点选择同步写入 sidePanelState）
watch(aiExplainNonce, () => {
  sideSite.value = 'explain'
})

function onVerified() {
  if (window.location.pathname === '/' || window.location.pathname === '') {
    const last = localStorage.getItem('lastPage')
    if (last && last.startsWith('article:')) {
      const articleId = last.slice(8)
      router.replace({ name: 'article', params: { id: articleId } })
    }
  }
  ready.value = true
}
</script>

<template>
  <CodeGate @verified="onVerified" />
  <div v-if="ready">
    <!-- 文章页三栏：左侧笔记面板、中间正文（在剩余空间居中）、右侧 AI 面板；两块面板常驻展开，无开关 -->
    <div v-if="isArticlePage" class="article-layout">
      <aside class="side-panel side-panel-left">
        <NotePanel
          class="panel-note"
          :article-id="currentArticleId"
          :note-search="noteSearchText"
          :note-search-nonce="noteSearchNonce"
          :note-search-scope="noteSearchScope"
          :visible="true"
          @reverse-select="onReverseSelect"
        />
      </aside>
      <div class="article-center">
        <router-view />
      </div>
      <!-- AI 面板：四个站点（元宝 / 豆包 / 本地 / AI 释义）常驻 DOM，切换只显隐不重建；站点选择记忆在 localStorage.sidePanelState -->
      <aside class="side-panel side-panel-right">
        <div class="panel-outer">
          <div class="panel-toolbar">
            <el-button-group>
              <el-button
                v-for="(s, key) in SIDE_SITE_DEFS"
                :key="key"
                size="small"
                :type="sideSite === key ? 'primary' : ''"
                :class="{ 'is-current-site': sideSite === key }"
                @click="sideSite = key"
              >{{ s.name }}</el-button>
            </el-button-group>
          </div>
          <iframe
            v-for="(s, key) in iframeSites"
            v-show="sideSite === key"
            :key="'frame-' + key"
            class="panel-iframe"
            :src="s.url"
            :title="s.name"
            allow="clipboard-read; clipboard-write"
          ></iframe>
          <!-- 本地模型聊天：常驻组件，切走只隐藏，保留本次会话 -->
          <LocalChatPanel v-show="sideSite === 'local'" class="panel-local" />
          <!-- AI 释义：独立站点，正文触发时自动切到这里 -->
          <AiExplainPanel v-show="sideSite === 'explain'" class="panel-explain" />
        </div>
      </aside>
    </div>
    <router-view v-else />
  </div>
</template>

<style scoped>
.article-layout {
  --side-panel-w: clamp(280px, 28vw, 520px);
  display: flex;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
}
.side-panel {
  position: relative;
  flex: 0 0 var(--side-panel-w);
  width: var(--side-panel-w);
  height: 100vh;
  overflow: hidden;
  background: #fff;
  border: 1px solid #d4c5b0;
  display: flex;
  flex-direction: column;
  z-index: 9000;
  box-sizing: border-box;
}
.side-panel-left {
  border-left: none;
  border-radius: 0 12px 12px 0;
  box-shadow: 2px 0 12px rgba(0, 0, 0, 0.08);
}
.side-panel-right {
  border-right: none;
  border-radius: 12px 0 0 12px;
  box-shadow: -2px 0 12px rgba(0, 0, 0, 0.08);
}
.article-center {
  flex: 1;
  min-width: 0;
  height: 100vh;
  overflow: hidden;
}
/* AI 外链区域 */
.panel-outer { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.panel-toolbar { flex: 0 0 auto; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 8px 10px; border-bottom: 1px solid #ebeef5; }
.panel-toolbar .el-button.is-current-site { font-weight: 700; }
.panel-iframe { flex: 1; width: 100%; border: none; }
.panel-local { flex: 1; width: 100%; min-height: 0; overflow: hidden; }
.panel-explain { flex: 1; width: 100%; min-height: 0; overflow: hidden; }

/* 笔记区域 */
.panel-note { flex: 1; width: 100%; min-height: 0; overflow: hidden; }
</style>

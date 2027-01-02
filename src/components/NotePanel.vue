<template>
  <div class="note-root" :class="{ 'review-mode': reviewMode }">
    <!-- 顶部常驻操作栏：位于滚动区域之外，固定不随滚动 -->
    <div v-if="!reviewMode" class="top-actions">
      <el-button size="small" type="primary" @click="onTopAction">解析并渲染</el-button>
      <el-button size="small" type="warning" @click="showEdit">修改</el-button>
      <el-button size="small" type="warning" @click="toggleMarkedPanel">收藏</el-button>
      <el-button
        size="small"
        plain
        :loading="markedExporting"
        :disabled="!annotationItems.length && !markedItems.length && !favoriteList.length"
        title="按批注 / 重点 / 句子 / 原文顺序下载多张 PNG 到 D:\EdgeDownload\外刊内容导出（每次覆盖）"
        @click="exportMarkedImages"
      >下载图片</el-button>
      <el-button size="small" @click="hideInput">关闭</el-button>
    </div>

    <!-- 可滚动内容区 -->
    <div v-if="!reviewMode" class="scroll-area" ref="scrollArea">
      <div class="container">
        <!-- 输入区：默认隐藏，点击顶部按钮才显示 -->
        <div class="input-section" :class="{ fullscreen: mode === 'edit' }" v-show="inputVisible">
          <div class="input-header">
            <h3 class="section-title">
              {{ mode === 'edit' ? '修改全部笔记（可编辑整篇）' : '粘贴结构化笔记' }}
            </h3>
            <span v-if="mode === 'edit'" class="mode-tag">修改模式</span>
            <span v-if="saving" class="save-hint">保存中…</span>
          </div>
          <textarea
            ref="rawInput"
            v-model="rawText"
            class="raw-input"
            :class="{ 'raw-input-full': mode === 'edit' }"
            :placeholder="
              mode === 'edit'
                ? '修改后按 Enter 保存修改，Shift+Enter 换行（或点「保存修改」）'
                : '输入后按 Enter 解析渲染，Shift+Enter 换行（或点「解析并渲染」）'
            "
            @keydown.enter="onEnterKey"
          ></textarea>
          <p class="size-hint" :class="{ 'size-over': sizeOver }">{{ sizeHint }}</p>
          <div class="btn-row">
            <button class="btn btn-primary" :disabled="saving" @click="onParseClick">
              {{ mode === 'edit' ? '保存修改' : '解析并渲染' }}
            </button>
            <button
              class="btn btn-danger"
              :disabled="saving || !notes.length || !articleId"
              title="删除当前文章的全部笔记卡片及其重点标记（已收藏的句子副本保留）"
              @click="deleteAllNotes"
            >
              全部删除
            </button>
            <button class="btn btn-secondary" @click="hideInput">关闭</button>
          </div>
          <div v-if="mismatchItems.length" class="mismatch-list">
            <div class="mismatch-title">与原文不匹配（{{ mismatchItems.length }} 句），点击条目定位到输入框改句</div>
            <div class="mismatch-items">
              <button
                v-for="m in mismatchItems"
                :key="m.index"
                type="button"
                class="mismatch-item"
                @mousedown.prevent
                @click="jumpToRawSentence(m.index)"
              >
                <span class="mismatch-idx">第 {{ m.index + 1 }} 句</span>
                <span class="mismatch-text">{{ m.english || '（英文为空）' }}</span>
                <span class="mismatch-go">修改 →</span>
              </button>
            </div>
          </div>
        </div>

        <!-- 笔记列表 -->
        <div v-if="notes.length" class="notes-container">
          <!-- 悬停卡片按 Enter 或卡片内右键 = 进入「重新录入」；词汇项上的右键（复制）用 .stop 阻止冒泡，二者互不干扰 -->
          <div
            v-for="(n, i) in notes"
            :key="i"
            class="note-card"
            :class="{
              'note-match': isMatch(i),
              'note-current': i === currentCardIndex,
              'note-sentence-current': i === sentenceCardIndex,
              'note-editing': editingIndex === i,
            }"
            :id="'note-' + i"
            @mouseenter="hoveredCardIndex = i"
            @mouseleave="hoveredCardIndex = -1"
            @contextmenu.prevent="onCardRightClick(i, $event)"
          >
            <!-- 收藏标记：已收藏的卡片左上角显示星标；点击星标也可切换收藏 -->
            <span
              v-if="isFavorited(i)"
              class="fav-star"
              title="已收藏（点按取消收藏）"
              @click.stop="onCardFavorite(i, $event)"
              >★</span
            >
            <!-- 循环播放该句英文：悬停卡片显现；复用正文逐句循环（该句须能在正文定位到） -->
            <button
              class="note-loop-btn"
              :class="{ 'is-looping': sentenceState.cardLoopNoteIndex === i }"
              :title="sentenceState.cardLoopNoteIndex === i ? '停止循环播放该句' : '循环播放该句英文（在正文中定位）'"
              @click.stop="toggleCardLoop(i)"
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M17 2l4 4-4 4" />
                <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                <path d="M7 22l-4-4 4-4" />
                <path d="M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
            </button>
            <!-- 操作条只在编辑态出现：平时卡片保持干净，进入编辑靠右键 -->
            <div v-if="editingIndex === i" class="card-actions">
              <button class="card-btn card-btn-primary" :disabled="saving" @click="saveCardEdit">
                {{ saving ? '保存中…' : '保存' }}
              </button>
              <button class="card-btn" @click="cancelEdit">取消</button>
            </div>

            <!-- 编辑态：整块录入，交给 parseRaw 重新解析成卡片 -->
            <div v-if="editingIndex === i" class="card-edit">
              <textarea
                ref="editArea"
                v-model="editText"
                class="raw-input"
                rows="9"
                placeholder="整块录入本卡片内容，格式：&#10;1. 英文&#10;中文&#10;（词汇1\词汇2\…）"
                @keydown.enter="onEditEnterKey"
              ></textarea>

              <!-- 编辑态词汇区：紧贴 textarea 下方；前导点变叉，点整行删除并同步 editText -->
              <div v-if="editVocabItems.length" class="vocab-section edit-vocab-section">
                <ul class="vocab-list edit-vocab-list">
                  <li
                    v-for="(v, vi) in editVocabItems"
                    :key="vi"
                    :class="{ 'vocab-marked': isMarked(i, v) }"
                    :aria-label="'删除：' + v"
                    @click.stop="removeEditVocab(vi)"
                  ><span v-html="highlight(v, i)"></span></li>
                </ul>
              </div>

              <p class="edit-tip">
                一次录入一张：第 1 行英文、第 2 行中文、第 3
                行（词汇1\词汇2）。保存前自动做格式检测，异常不会写入。Enter 保存，Shift+Enter
                换行，Esc 取消。
              </p>
            </div>

            <!-- 只读态：与原有展示一致 -->
            <template v-else>
              <!-- 英文行：按正文批注切分渲染（高亮 / 下划线），并与正文共用卡片交互 -->
              <div
                class="english-text"
                @mouseup="onEnglishMouseUp($event, i)"
                @contextmenu="onEnglishContextMenu($event)"
              >
                <template v-for="run in englishRuns(n, i)" :key="run.key"
                  ><span
                    :class="{ 'note-redline': !!run.redKey }"
                    :data-red-group-id="run.redKey || undefined"
                    @mouseenter="run.redKey && onNoteRedEnter(run.redGroups)"
                    @mouseleave="run.redKey && onNoteRedLeave()"
                  ><template v-for="seg in run.segs" :key="seg.key"
                      ><span v-if="!seg.anns.length" v-html="pieceHtml(seg)"></span
                      ><span
                        v-else
                        class="annotated"
                        :class="seg.match ? [] : annotClasses(seg.anns)"
                        :style="seg.match ? {} : annotStyle(seg.anns, !!run.redKey)"
                        :data-annot-id="annotIds(seg.anns)"
                        @mouseenter="onAnnotEnter($event, annotPrimary(seg.anns))"
                        @mouseleave="onAnnotLeave()"
                        @click.stop="onAnnotClick($event, annotPrimary(seg.anns))"
                        ><span v-html="pieceHtml(seg)"></span></span
                    ></template></span
                ></template>
              </div>
              <div
                class="chinese-text"
                v-html="highlight(n.chinese, i)"
                @mouseup="onReverseSelect($event, i)"
                @contextmenu.prevent.stop="onCardFavorite(i, $event)"
              ></div>
              <div v-if="n.vocabItems.length" class="vocab-section">
                <ul class="vocab-list">
                  <li
                    v-for="(v, vi) in n.vocabItems"
                    :key="vi"
                    :class="{
                      'vocab-marked': isMarked(i, v),
                      'vocab-hover': hoveredVocabCardIndex === i && hoveredVocabIndex === vi,
                    }"
                    :title="'按 Backspace 删除该词条'"
                    @mouseenter="hoveredVocabCardIndex = i; hoveredVocabIndex = vi"
                    @mouseleave="clearHoveredVocab(i, vi)"
                    @click="toggleMark(i, v)"
                    @mousedown="onVocabMouseDown"
                    @contextmenu.prevent.stop="copyVocab(v, $event)"
                  >
                    <span v-html="highlight(v, i)"></span>
                  </li>
                </ul>
              </div>
            </template>
          </div>
        </div>

        <!-- 空状态 -->
        <div v-else class="empty-state">
          <p>点击上方「解析并渲染」粘贴并保存你的结构化笔记</p>
        </div>
      </div>
    </div>

    <!-- 集中卡片：顶部「收藏」按钮弹出的全屏卡片（fixed，不随滚动）。三个视图均为只读：
         打开时恢复上次退出前的视图（localStorage.noteMarkedView），首次默认三栏批注集中
         （正文中黄色高亮 / 红色下划线的文本，悬停即弹出只读注释卡片）；
         头部「批注 / 重点 / 句子」按钮切换视图，切换即记住偏好。 -->
    <!-- 全屏集中卡片需脱离左侧面板的层叠上下文（.side-panel 为 z-index:9000 的独立层叠上下文），
         否则会被常驻的右侧 AI 面板盖住；Teleport 到 body 后 z-index 才能与两侧面板同级比较 -->
    <Teleport to="body">
    <div v-if="markedPanelVisible" class="marked-panel">
      <div class="marked-header">
        <div class="marked-header-left">
          <h3 v-show="markedView === 'annotations'" class="section-title annot-view-title">
            批注（<span class="fav-count">{{ annotationItems.length }}</span
            >）<span class="readonly-tag">只读</span>
          </h3>
          <h3 v-show="markedView === 'vocab'" class="section-title">
            重点（<span class="fav-count">{{ markedItems.length }}</span
            >）<span class="readonly-tag">只读</span>
          </h3>
          <h3 v-show="markedView === 'favorites'" class="section-title">
            收藏（<span class="fav-count">{{ favoriteList.length }}</span
            >）<span class="readonly-tag">只读</span>
          </h3>
          <div class="marked-switch">
            <el-button
              size="small"
              :type="markedView === 'annotations' ? 'primary' : ''"
              @click="switchMarkedView('annotations')"
              >批注 <span class="switch-count">{{ annotationItems.length }}</span></el-button
            >
            <el-button
              size="small"
              :type="markedView === 'vocab' ? 'primary' : ''"
              @click="switchMarkedView('vocab')"
              >重点 <span class="switch-count">{{ markedItems.length }}</span></el-button
            >
            <el-button
              size="small"
              :type="markedView === 'favorites' ? 'primary' : ''"
              @click="switchMarkedView('favorites')"
              >句子 <span class="switch-count">{{ favoriteList.length }}</span></el-button
            >
          </div>
        </div>
        <div class="marked-header-actions">
          <!-- 复习页没有顶部操作栏，下载入口保留在集中视图头部；普通笔记页走「收藏」右侧的按钮 -->
          <el-button
            v-if="reviewMode"
            size="small"
            plain
            :loading="markedExporting"
            :disabled="
              !annotationItems.length && !markedItems.length && !favoriteList.length
            "
            title="按批注 / 重点 / 句子 / 原文顺序下载多张 PNG 到 D:\EdgeDownload\外刊内容导出（每次覆盖）"
            @click="exportMarkedImages"
          >下载图片</el-button>
          <el-button v-if="reviewMode" size="small" @click="openOriginalArticle">查看原文</el-button>
          <el-button size="small" @click="closeMarkedPanel">{{
            reviewMode ? '返回' : '关闭'
          }}</el-button>
        </div>
      </div>

      <!-- 首次打开时的默认视图：三栏（三列）批注集中，只读。按正文出现顺序「从上到下、从左到右」铺开，
           每格只放被标注的原文；悬停整行即在下方弹出只读注释卡片（无需点击）。 -->
      <div v-show="markedView === 'annotations'" class="annot-grid">
        <div v-if="annotationItems.length" class="annot-columns">
          <ul v-for="(col, ci) in annotationColumns" :key="ci" class="annot-column">
            <li
              v-for="a in col"
              :key="a.id"
              class="annot-cell"
              @mouseenter="onAnnotCellEnter($event, a)"
              @mouseleave="onAnnotCellLeave()"
            >
              <span class="annotated" :class="annotClasses([a])" :style="annotStyle([a])">{{
                a.text
              }}</span>
            </li>
          </ul>
        </div>
        <p v-else class="annot-empty">
          暂无批注：在正文中选中文字按 e（黄色高亮）/ w（下划线）标注后，会集中显示在这里
        </p>
      </div>

      <!-- 切换按钮切回的原重点集中视图：左侧重点词汇 + 右侧对应笔记卡片（只读） -->
      <div v-show="markedView === 'vocab'" class="marked-body">
        <!-- 左侧：重点词汇列表，点击某项即在右侧显示它所属的笔记卡片 -->
        <ul v-if="markedItems.length" class="marked-list">
          <li
            v-for="m in markedItems"
            :key="m.key"
            class="marked-item"
            :class="{ 'is-active': m.noteIndex === activeNoteIndex }"
            title="单击在右侧显示所属笔记卡片"
            @click="selectNote(m.noteIndex)"
          >
            <span class="marked-badge">{{ m.noteIndex + 1 }}</span>
            <span class="marked-text" v-html="highlight(m.vocab)"></span>
          </li>
        </ul>
        <p v-else class="marked-empty">暂无重点，单击笔记卡片中的词汇项即可标记为重点</p>

        <!-- 右侧边栏：直接显示对应的原笔记卡片（与笔记列表一致：英文 / 中文 / Vocabulary，无编号与副标题头部），只读 -->
        <aside v-if="activeNote" class="marked-sidebar">
          <div class="sidebar-title">对应笔记</div>
          <div class="note-card sidebar-card">
            <button
              class="note-loop-btn"
              :class="{ 'is-looping': sentenceState.cardLoopNoteIndex === activeNoteIndex }"
              :title="sentenceState.cardLoopNoteIndex === activeNoteIndex ? '停止循环播放该句（Z）' : '循环播放该句英文（Z）'"
              @click.stop="toggleCardLoop(activeNoteIndex)"
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M17 2l4 4-4 4" />
                <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                <path d="M7 22l-4-4 4-4" />
                <path d="M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
            </button>
            <div class="english-text">
              <template v-for="seg in englishSegments(activeNote, -1)" :key="seg.key"
                ><span v-if="!seg.anns.length" v-html="pieceHtml(seg)"></span
                ><span
                  v-else
                  class="annotated"
                  :class="annotClasses(seg.anns)"
                  :style="annotStyle(seg.anns)"
                  @mouseenter="onAnnotCellEnter($event, annotPrimary(seg.anns))"
                  @mouseleave="onAnnotCellLeave()"
                  ><span v-html="pieceHtml(seg)"></span></span
              ></template>
            </div>
            <div class="chinese-text">{{ activeNote.chinese }}</div>
            <div v-if="activeNote.vocabItems.length" class="vocab-section">
              <div class="vocab-title">Vocabulary &amp; Expressions</div>
              <ul class="vocab-list">
                <li
                  v-for="(v, vi) in activeNote.vocabItems"
                  :key="vi"
                  :class="{ 'vocab-marked': isMarked(activeNoteIndex, v) }"
                >
                  <span v-html="highlight(v)"></span>
                </li>
              </ul>
            </div>
          </div>
        </aside>
      </div>

      <!-- 收藏集中视图：列出被收藏的笔记卡片内容拷贝，只读展示英文 + 中文（不渲染词汇列表，与 PDF「句子」片段一致），可在此编辑 / 删除 -->
      <div v-show="markedView === 'favorites'" class="favorites-body">
        <div v-if="favoriteList.length" class="favorites-list">
          <div v-for="(f, fi) in favoriteList" :key="fi" class="note-card sidebar-card fav-card">
            <div class="fav-card-head">
              <button v-if="favEditIndex !== fi" class="fav-edit-btn" @click="toggleFavEdit(fi)">
                编辑
              </button>
              <template v-else>
                <button class="fav-cancel-btn" @click="toggleFavEdit(fi)">取消</button>
                <button class="fav-delete-btn" @click="removeFavorite(fi)">删除</button>
              </template>
            </div>
            <div class="english-text">{{ f.english }}</div>
            <div class="chinese-text">{{ f.chinese }}</div>
          </div>
        </div>
        <p v-else class="marked-empty">暂无收藏：在笔记卡片中文区右键即可收藏该卡片</p>
      </div>
    </div>
    </Teleport>
    <!-- 笔记英文行右键 → 批注工具栏（与正文同款：黄色高亮 / 红色下划线） -->
    <AnnotToolbar
      :visible="noteAnnotToolbarVisible"
      :position="noteAnnotToolbarPos"
      @highlight="doAnnotateFromClipboard('highlight', '#FFEB3B')"
      @underline="doAnnotateFromClipboard('underline', '#e74c3c')"
    />
    <!-- 三栏批注集中：悬停条目时展示的只读注释框。
         复用 AnnotationCard 组件但传 readonly，禁止编辑 / 删除（与正文可编辑卡片互不干扰）。 -->
    <AnnotationCard
      :annotation="annotTipAnnotation"
      :visible="annotTipVisible"
      :position="annotTipPos"
      :readonly="true"
      @mouseenter="onAnnotTipEnter"
      @mouseleave="onAnnotTipLeave"
    />
  </div>
</template>

<script>
import { inject } from 'vue'
import {
  getExpandedSelectionText,
  scrollToReaderHit,
  applyExpandedSelection,
  findWholeWordMatches,
} from '@/utils/selectionText'
import { normalizeQuotes } from '@/utils/normalizeQuotes'
import { splitRawBlocks as splitRawBlocksUtil, parseNoteCards } from '@/utils/noteParse'
import { useWordTts } from '@/composables/useWordTts'
import AnnotToolbar from '@/components/AnnotToolbar.vue'
import AnnotationCard from '@/components/AnnotationCard.vue'
import { notify, notifySuccess, notifyError, notifyWarning, askConfirm } from '@/utils/feedback'
import { PDF_SERVICE_URL } from '@/utils/pdfService'
import { useFileExplorerStore } from '@/stores/fileExplorer'
import { fetchCanvasStrokes } from '@/api'

// 笔记体积上限：服务端 express.json({ limit: '2mb' }) 先于数据库生效；
// articles.notes 已升级为 MEDIUMTEXT（16MB - 1 字节），仅作第二道兜底校验
const BODY_LIMIT_BYTES = 2 * 1024 * 1024
const NOTES_LIMIT_BYTES = 16 * 1024 * 1024 - 1
const formatKB = (n) => (n / 1024).toFixed(1) + ' KB'
// 集中卡片视图记忆：顶部「收藏」打开时恢复到上次退出前的视图（批注 / 重点 / 句子），
// 不再每次强制跳到「句子」。首次使用无记录时默认三栏批注集中。
// 用白名单校验，避免旧值 / 脏数据让三个 v-show 全部不显示。
const MARKED_VIEW_KEY = 'noteMarkedView'
const MARKED_VIEWS = ['annotations', 'vocab', 'favorites']
function readMarkedView() {
  try {
    const v = localStorage.getItem(MARKED_VIEW_KEY)
    return MARKED_VIEWS.includes(v) ? v : 'annotations'
  } catch {
    return 'annotations'
  }
}
function saveMarkedView(v) {
  try {
    localStorage.setItem(MARKED_VIEW_KEY, v)
  } catch {}
}

// 英文行 → 正文落点的缓存。以 paragraphs 数组本身为键：
// 正文不变时 computed 引用稳定 → 命中缓存（避免每行每次渲染都去正文里搜一遍）；
// 正文一改 computed 重算、引用变化 → 自动失效。WeakMap 随正文数组一并回收。
const anchorCacheByParagraphs = new WeakMap()

export default {
  name: 'NotePanel',
  components: { AnnotToolbar, AnnotationCard },
  setup() {
    // 与正文批注悬停共用同一套 TTS（浏览器直连有道英/美音 + HTTP 缓存 + 卸载回收）。
    // Options API 中 setup 的返回值挂到实例上，methods 里用 this.xxx 调用。
    const { preloadAudio, playAudio } = useWordTts()
    // 笔记英文行共享给正文逐句朗读：inject 的 ref 经 setup 返回后在实例上自动解包为数组，
    // 直接给 this.noteSentences 赋值即写回同一个 ref，ArticleReader inject 后同步读到。
    // 条目为 { text, noteIndex }：noteIndex 保留原笔记卡片下标（空英文行会被过滤）。
    const noteSentences = inject('noteSentences', null)
    return {
      preloadAnnotAudio: preloadAudio,
      playAnnotAudio: playAudio,
      noteSentences,
    }
  },
  // 批注桥：由文章页（ArticlePage）注册，笔记英文行据此渲染正文已有的高亮 / 下划线，
  // 并复用同一套批注卡片交互；在笔记里做的批注也会落到正文对应位置
  inject: {
    annotationBridge: { default: null },
    // 反向联动当前定位到的正文命中下标，由 App 用 reactive 对象共享：
    // ArticleReader 依据它渲染 .reader-hit-current，这里回车翻页写入。
    // 用对象而非 ref，避免 Options API 的 inject 自动解包 ref 造成歧义。
    readerHit: { from: 'readerHit', default: () => ({ index: -1 }) },
    // 逐句朗读当前句对应的笔记卡片下标，由 App 用 reactive 对象共享：
    // ArticleReader 切句 / 停止时写入，这里滚动定位并高亮当前卡片。
    sentenceState: {
      from: 'sentenceState',
      default: () => ({
        noteIndex: -1,
        noteJumpNonce: 0,
        cardLoopNoteIndex: -1,
        cardLoopNonce: 0,
        cardParaLoopNoteIndex: -1,
        cardParaLoopNonce: 0,
      }),
    },
    // 收藏英文句共享给正文加粗（App 用 reactive 对象提供，收藏变化即时同步）
    favoriteState: {
      from: 'favoriteState',
      default: () => ({ englishList: [] }),
    },
  },
  props: {
    articleId: { type: String, default: '' },
    noteSearch: { type: String, default: '' },
    noteSearchNonce: { type: Number, default: 0 },
    // 正向划词的同一句锚点：{ noteIndex } 时只在该卡片内查找 / 高亮；null 为全文匹配
    noteSearchScope: { type: Object, default: null },
    // 面板是否可见（由 App 的 v-show 同步传入）：隐藏态下 scrollTop 无法写入，
    // 需在变为可见时再恢复一次滚动位置
    visible: { type: Boolean, default: false },
    // 复习页模式：只显示「收藏」全屏面板（批注 / 重点 / 句子），不显示笔记编辑区
    reviewMode: { type: Boolean, default: false },
  },
  // 反向联动：笔记中选中文字 → emit('reverse-select', { text, noteIndex }) 让 App 更新正文高亮，
  // noteIndex 用于把命中限定在该卡片英文行对应的同一句；
  // reviewMode 下面板关闭即通知外层（复习页返回）；「查看原文」通知外层跳回文章页
  emits: ['reverse-select', 'review-close', 'review-open-original'],
  data() {
    return {
      rawText: '',
      notes: [], // 解析后用于展示的笔记数组（不入库）
      savedRaw: '', // 数据库中保存的生文本（修改时原样载入）
      inputVisible: false, // 文本输入区默认隐藏
      mode: 'add', // 'add' = 只追加；'edit' = 修改全部
      saving: false,
      saveError: '',
      mismatchItems: [], // 导入校验未命中的句子 [{ index, english }]，点击列表项定位到输入框改句
      marked: {}, // 重点标记状态（持久化在数据库 articles.marks），键为 `noteIndex__词汇文本`，值为 true
      matchIndices: [], // 匹配选中文本的卡片索引（用于高亮）
      currentMatch: -1, // 当前滚动定位到的匹配项位置（在 matchIndices 中的下标）
      // 集中卡片当前视图：'annotations' 三栏批注集中 / 'vocab' 重点集中 / 'favorites' 句子（收藏）集中。
      // 初值从 localStorage 恢复（上次退出前的视图），关闭面板不重置；首次为 'annotations'。
      markedView: readMarkedView(),
      // 三栏批注集中：悬停条目时弹出的只读注释框（复用 AnnotationCard，禁止编辑 / 删除）
      annotTipVisible: false,
      annotTipPos: { x: 0, y: 0 },
      annotTipAnnotation: {},
      activeNoteIndex: -1, // 重点卡片右侧边栏当前跳转到的笔记索引（-1 表示无）
      // 复习页模式：进入即展开「收藏」全屏面板，无需再点顶部按钮（该按钮已隐藏）
      markedPanelVisible: this.reviewMode === true,
      editingIndex: -1, // 当前正在重新录入的卡片索引（-1 表示无）
      editText: '', // 单卡片重新录入时的整块原文草稿（英文 / 中文 / 词汇）
      editVocabItems: [], // 编辑态单独展示的词汇列表草稿；点项删除并同步 editText，取消即恢复
      // 普通卡片词汇项悬停定位（配合霓虹效果 + Backspace 直接删词条，无需进入编辑态）
      hoveredVocabCardIndex: -1,
      hoveredVocabIndex: -1,
      // ===== 笔记英文行批注（与正文互为镜像）=====
      noteAnnotToolbarVisible: false,
      noteAnnotToolbarPos: { x: 0, y: 0 },
      pendingAnnotateText: '', // 右击弹出工具栏时记录的待标注文本
      favoriteList: [], // 已收藏的笔记卡片内容拷贝（{english, chinese, vocabItems} 数组，服务端持久化）
      favEditIndex: -1, // 收藏集中视图中处于「编辑」态（显出删除按钮）的卡片下标，-1 表示无
      markedExporting: false, // 批注 / 重点 / 句子图片导出进行中
      hoveredCardIndex: -1, // 当前鼠标悬停的笔记卡片下标（供 Z 逐句循环该句 / C 从句循环该段，-1 表示无）
      hoveredRedGroupId: null, // 当前悬停的笔记红线组（q 整组删除，与正文红线共用同一份 strokes）
    }
  },
  computed: {
    // 本次提交将落库的整篇生文本 / 实际请求体的 UTF-8 字节数（与 saveNotes 用同一份内容）
    pendingSize() {
      const enc = new TextEncoder()
      const text = this.normalizeQuotes(this.buildToSave())
      const body = JSON.stringify({ notes: text })
      return { textBytes: enc.encode(text).length, bodyBytes: enc.encode(body).length }
    },
    sizeOver() {
      return this.pendingSize.bodyBytes > BODY_LIMIT_BYTES
    },
    sizeHint() {
      const left = BODY_LIMIT_BYTES - this.pendingSize.bodyBytes
      const head = `整篇 ${formatKB(this.pendingSize.textBytes)}，请求体 ${formatKB(this.pendingSize.bodyBytes)} / ${formatKB(BODY_LIMIT_BYTES)}`
      return left >= 0
        ? `${head}，还可追加约 ${formatKB(left)}`
        : `${head} 已超限，请分批保存或减少 ${formatKB(-left)}`
    },
    // 笔记面板滚动位置的存储键（按文章区分）
    noteScrollKey() {
      return `noteScroll:${this.articleId || ''}`
    },
    // 正向划词限定到的卡片下标；-1 表示未限定（全文匹配）
    scopedNoteIndex() {
      const i = this.noteSearchScope && this.noteSearchScope.noteIndex
      return Number.isInteger(i) && i >= 0 ? i : -1
    },
    // 当前定位到的匹配卡片实际索引（-1 表示无）
    currentCardIndex() {
      if (this.currentMatch < 0 || this.currentMatch >= this.matchIndices.length) return -1
      return this.matchIndices[this.currentMatch]
    },
    // 逐句朗读当前句对应的笔记卡片下标（-1 表示无），供卡片高亮与面板重新显示时定位
    sentenceCardIndex() {
      const i = this.sentenceState && this.sentenceState.noteIndex
      return Number.isInteger(i) && i >= 0 && i < this.notes.length ? i : -1
    },
    // 三栏批注集中的全部条目：直接复用 annotationBridge 的同一份批注数据
    //（正文与笔记英文行的标注都落到正文坐标，故两处标注天然都在这里）。
    // 按正文出现顺序排序，保证「从上到下、从左到右」读下来就是原文先后顺序。
    annotationItems() {
      const list = this.bridgeAnns().filter(
        (a) =>
          a &&
          a.text &&
          // 切换文章瞬间批注可能仍是上一篇的：按 articleId 兜底过滤（旧数据无该字段时不过滤）
          (!a.articleId || !this.articleId || a.articleId === this.articleId),
      )
      return list.slice().sort((a, b) => {
        const p = (a.paragraphIndex || 0) - (b.paragraphIndex || 0)
        if (p) return p
        const s = (a.startOffset || 0) - (b.startOffset || 0)
        if (s) return s
        return String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      })
    },
    // 三列分段（列优先）：先从上到下填满第一列，再第二列、第三列。
    // 用 JS 切段而非 CSS 多列，顺序稳定，列高也不受浏览器平衡算法影响。
    annotationColumns() {
      const list = this.annotationItems
      const per = Math.ceil(list.length / 3)
      return [0, 1, 2].map((c) => list.slice(c * per, (c + 1) * per))
    },
    // 所有被标记为重点的词汇项（按笔记顺序、词汇顺序汇总），供重点集中卡片展示
    markedItems() {
      const items = []
      this.notes.forEach((n, i) => {
        const list = n.vocabItems || []
        list.forEach((v) => {
          if (this.marked[i + '__' + v]) {
            items.push({ key: i + '__' + v, noteIndex: i, vocab: v, subtitle: n.subtitle })
          }
        })
      })
      return items
    },
    // 右侧边栏当前显示的笔记对象（无选中时为 null）
    activeNote() {
      if (this.activeNoteIndex < 0) return null
      return this.notes[this.activeNoteIndex] || null
    },
  },
  watch: {
    articleId() {
      this.reloadAll()
    },
    // 收藏增删 / 加载完成都即时同步给正文加粗（deep 覆盖 push/splice 与整块替换）
    favoriteList: {
      deep: true,
      handler() {
        this.syncFavoriteState()
      },
    },
    // 笔记英文行 → 正文逐句朗读数据源（解析 / 修改 / 追加 / 保存后都自动同步）
    notes: {
      handler() {
        this.syncNoteSentences()
      },
      deep: true,
    },
    // 正文选中文本变化时：查找匹配项 → 高亮 → 滚动到第一个
    noteSearchNonce() {
      this.findMatches()
    },
    // 逐句 / 全文循环切到新句：把对应笔记卡片滚到视野中央。
    // 用 nonce 而不是 noteIndex 变化：全文循环第二遍再次命中同一张卡片时也要重新定位。
    'sentenceState.noteJumpNonce'() {
      const idx = this.sentenceCardIndex
      if (idx >= 0) this.scrollCardToCenter(idx)
    },
    // 刷新后首次点「笔记」打开面板时补一次恢复：隐藏态下 scrollTop 写不进去，
    // loadNotes 里的那次恢复在面板仍隐藏时会失效
    visible(v) {
      if (v) {
        this.restoreNoteScroll()
        // 面板隐藏期间可能已切到别的句子，重新显示时对准当前句卡片
        if (this.sentenceCardIndex >= 0) this.scrollCardToCenter(this.sentenceCardIndex)
      }
    },
  },
  mounted() {
    this.syncNoteSentences()
    this.reloadAll()
    this.bindEnterNav()
    this.bindEscClose()
    this.bindTabSwitch()
    this.bindBackspaceDelete()
    // 点击别处收起笔记侧批注工具栏（与正文 onGlobalClick 同效）
    this._noteAnnotOutsideHandler = (e) => {
      if (!this.noteAnnotToolbarVisible) return
      const t = e.target
      if (t && t.closest && t.closest('.annot-toolbar')) return
      this.noteAnnotToolbarVisible = false
    }
    document.addEventListener('mousedown', this._noteAnnotOutsideHandler)
    // 窗口缩放会改变英文行折行，重新判定哪些红线段跨了视觉行
    this._waveResizeHandler = () => {
      if (this._waveRaf) cancelAnimationFrame(this._waveRaf)
      this._waveRaf = requestAnimationFrame(() => this.markWrappedRedRuns())
    }
    window.addEventListener('resize', this._waveResizeHandler)
    // 笔记面板滚动位置记忆：滚动停止 200ms 后写入（节流，避免频繁写 localStorage）
    this._noteScrollHandler = () => {
      clearTimeout(this._noteScrollTimer)
      this._noteScrollTimer = setTimeout(() => this.persistNoteScroll(), 200)
    }
    if (this.$refs.scrollArea) {
      this.$refs.scrollArea.addEventListener('scroll', this._noteScrollHandler)
    }
    // 笔记英文行内的 e / w 快捷键：与正文同款（e = 黄色高亮、w = 红色下划线）。
    // 每次都以当前选区为准，故可连续对多处标注，不会重复标到同一处
    this._noteAnnotKeyHandler = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target
      const tag = ((t && t.tagName) || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || (t && t.isContentEditable)) return
      const k = (e.key || '').toLowerCase()
      // 重点视图（vocab）内 ↑ / ↓：在重点词汇列表里移动选中项，右侧卡片随之切换。
      const inMarkedView = this.markedPanelVisible && this.markedView === 'vocab'
      if (inMarkedView && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        e.stopPropagation()
        this.moveMarkedSelection(e.key === 'ArrowDown' ? 1 : -1)
        return
      }
      // Z：① 重点视图侧栏卡片 → 循环朗读当前选中笔记的句子（等价点侧栏朗读按钮）；
      // ② 普通笔记列表 → 悬停某张卡片时循环朗读该句。两者都再按停止。
      // 与正文悬停段落的 Z 互斥：鼠标离开正文段落时 ArticleReader 的 hoveredPara 已置 -1，
      // 这里再 stopPropagation 双保险，避免同时触发正文的段循环。
      if (k === 'z') {
        if (inMarkedView) {
          if (this.activeNoteIndex < 0) return
          e.preventDefault()
          e.stopPropagation()
          this.toggleCardLoop(this.activeNoteIndex)
          return
        }
        if (this.hoveredCardIndex < 0) return
        e.preventDefault()
        e.stopPropagation()
        this.toggleCardLoop(this.hoveredCardIndex)
        return
      }
      // C：① 重点视图侧栏当前卡片 → 从当前句循环该段；② 普通笔记列表 → 悬停卡片对应句起循环整段。
      // 与 Z 一样再按停止；与正文悬停段落的 C 互斥（hoveredCardIndex 与 hoveredPara 不会同时有效）。
      if (k === 'c') {
        if (inMarkedView) {
          if (this.activeNoteIndex < 0) return
          e.preventDefault()
          e.stopPropagation()
          this.toggleCardParaLoop(this.activeNoteIndex)
          return
        }
        if (this.hoveredCardIndex < 0) return
        e.preventDefault()
        e.stopPropagation()
        this.toggleCardParaLoop(this.hoveredCardIndex)
        return
      }
      // r：笔记英文行选区 → 正文坐标加红线（跨行截断只画第一行），与正文 r 同源落库
      if (k === 'r') {
        if (!this.selectionInEnglishRow()) return
        e.preventDefault()
        if (e.stopImmediatePropagation) e.stopImmediatePropagation()
        else e.stopPropagation()
        const pos = this.selectionRangeInEnglishRow()
        const b = this.bridge()
        if (pos && b && b.addRedLineRange) {
          b.addRedLineRange(pos)
          window.getSelection?.()?.removeAllRanges()
        }
        return
      }
      // q：悬停笔记红线时整组删除，优先消费，避免文章页再按批注删一条
      if (k === 'q') {
        if (!this.hoveredRedGroupId) return
        const b = this.bridge()
        if (!b || !b.deleteRedLineGroup) return
        e.preventDefault()
        if (e.stopImmediatePropagation) e.stopImmediatePropagation()
        else e.stopPropagation()
        b.deleteRedLineGroup(this.hoveredRedGroupId)
        this.hoveredRedGroupId = null
        return
      }
      if (k !== 'e' && k !== 'w') return
      if (!this.selectionInEnglishRow()) return
      e.preventDefault()
      e.stopPropagation()
      // 快捷键走自动填充：标注前查词，用释义自动填批注内容（与正文 e / w 一致）
      this.doAnnotate(
        k === 'e' ? 'highlight' : 'underline',
        k === 'e' ? '#FFEB3B' : '#e74c3c',
        true,
      )
    }
    // 捕获阶段注册：ArticlePage 的 q 仲裁在冒泡阶段执行且先于本组件挂载，
    // 若让批注先删会再让 NotePanel 删红线，一次 q 删掉两个；捕获阶段先判笔记红线
    // 并 stopImmediatePropagation，保证 q 键严格「红线 → 高亮 → 下划线」逐个删除。
    document.addEventListener('keydown', this._noteAnnotKeyHandler, true)
  },
  updated() {
    // 绝对定位 ::after 只能画在一个行片段上，折行的红线段改用原生 wavy 逐片段绘制。
    // 用 rAF 合并连续渲染抖动。
    if (this._waveRaf) cancelAnimationFrame(this._waveRaf)
    this._waveRaf = requestAnimationFrame(() => this.markWrappedRedRuns())
  },
  beforeUnmount() {
    if (this._waveRaf) cancelAnimationFrame(this._waveRaf)
    if (this._waveResizeHandler) window.removeEventListener('resize', this._waveResizeHandler)
    window.removeEventListener('keydown', this._enterNavHandler)
    window.removeEventListener('keydown', this._escCloseHandler)
    if (this._backspaceHandler) {
      window.removeEventListener('keydown', this._backspaceHandler)
    }
    if (this._tabSwitchHandler) {
      window.removeEventListener('keydown', this._tabSwitchHandler)
    }
    if (this._noteAnnotOutsideHandler) {
      document.removeEventListener('mousedown', this._noteAnnotOutsideHandler)
    }
    if (this._noteAnnotKeyHandler) {
      document.removeEventListener('keydown', this._noteAnnotKeyHandler, true)
    }
    if (this._noteScrollHandler && this.$refs.scrollArea) {
      this.$refs.scrollArea.removeEventListener('scroll', this._noteScrollHandler)
    }
    if (this._noteScrollTimer) clearTimeout(this._noteScrollTimer)
    clearTimeout(this._annotTipTimer)
    clearTimeout(this._annotSpeechTimer)
    if (this._tipTimers) {
      for (const entry of this._tipTimers) {
        clearTimeout(entry.timer)
        if (entry.el && entry.el.parentNode === document.body) document.body.removeChild(entry.el)
      }
      this._tipTimers = []
    }
  },
  methods: {
    // 把当前笔记的全部英文行同步给正文逐句朗读（定位交给 ArticleReader）。
    // 同时带上 noteIndex：空英文行会被过滤，数组下标不再等于笔记卡片下标；
    // ArticleReader 按正文落点重排句子后仍能用它通知笔记面板跳回原卡片。
    // text / chinese 供朗读双语字幕使用（与视频字幕同源：英文行在上、中文行在下）。
    syncNoteSentences() {
      if (!this.noteSentences) return
      this.noteSentences = (this.notes || [])
        .map((n, noteIndex) => ({
          text: n && typeof n.english === 'string' ? n.english.trim() : '',
          chinese: n && typeof n.chinese === 'string' ? n.chinese.trim() : '',
          noteIndex,
        }))
        .filter((s) => s.text)
    },
    // ===== 笔记面板滚动位置记忆 =====
    // 恢复：笔记渲染完成后回到上次位置（刷新 / 重进）
    restoreNoteScroll() {
      this.$nextTick(() => {
        const area = this.$refs.scrollArea
        if (!area) return
        let v = 0
        try {
          v = Number(localStorage.getItem(this.noteScrollKey) || 0) || 0
        } catch (e) {
          v = 0
        }
        if (!v) return
        area.scrollTop = v
        // 卡片尚未渲染完（内容高度不足）时写不进去，稍后补一次
        if (area.scrollTop === 0 && area.scrollHeight <= area.clientHeight) {
          setTimeout(() => {
            const a = this.$refs.scrollArea
            if (a) a.scrollTop = v
          }, 150)
        }
      })
    },
    // 保存：由滚动监听节流后调用
    persistNoteScroll() {
      const area = this.$refs.scrollArea
      if (!area) return
      try {
        localStorage.setItem(this.noteScrollKey, String(Math.round(area.scrollTop || 0)))
      } catch (e) {
        /* 忽略 */
      }
    },
    // 顶部「解析并渲染」单一入口：输入区未打开则打开，已打开则解析并渲染
    onTopAction() {
      if (!this.inputVisible) {
        this.showAdd()
      } else {
        this.onParseClick()
      }
    },
    // textarea 内快捷键：普通 Enter = 点击「解析并渲染 / 保存修改」按钮；Shift+Enter 仅换行
    onEnterKey(e) {
      if (e.shiftKey) return // 允许 Shift+Enter 换行
      e.preventDefault() // 普通 Enter 不插入换行
      this.onParseClick() // 等价于点击对应按钮
    },
    // 显示输入区（添加模式）
    showAdd() {
      this.mode = 'add'
      this.inputVisible = true
      this.rawText = ''
      this.saveError = ''
      this.mismatchItems = []
    },
    // 显示输入区（修改模式），载入数据库中的原始生文本（含 \ 分隔符）
    showEdit() {
      this.mode = 'edit'
      this.inputVisible = true
      this.rawText = this.savedRaw
      this.saveError = ''
      this.mismatchItems = []
    },
    // 隐藏输入区
    hideInput() {
      this.inputVisible = false
      this.rawText = ''
      this.saveError = ''
      this.mismatchItems = []
    },
    // 输入区「全部删除」：清空当前文章的全部笔记及其重点标记。
    // 收藏的句子是独立的内容拷贝，按既有设计保留；不可撤销，故先二次确认。
    async deleteAllNotes() {
      if (!this.articleId || !this.notes.length || this.saving) return
      const count = this.notes.length
      // 确认框挂到笔记面板内部：遮罩只盖住笔记面板，正文不受影响
      const panelEl = this.$el && this.$el.closest ? this.$el.closest('.side-panel') : null
      const ok = await askConfirm({
        title: '全部删除笔记',
        message: `确定删除当前文章的全部 ${count} 张笔记卡片吗？`,
        detail: '对应的重点标记也会清除；已收藏的句子副本保留。此操作不可撤销。',
        confirmText: '全部删除',
        cancelText: '取消',
        danger: true,
        appendTo: panelEl || undefined,
        modalClass: panelEl ? 'note-confirm-overlay' : '',
        customClass: panelEl ? 'note-confirm-box' : '',
      })
      if (!ok) return
      this.saving = true
      this.saveError = ''
      try {
        const saved = await this.saveNotes('')
        if (!saved) {
          notifyError(`删除失败：${this.saveError || '保存失败'}，笔记未删除`)
          return
        }
        // 重点标记的键含笔记下标，笔记清空后旧标记无意义，一并落库清除
        const marksCleared = await this.saveMarked({})
        this.notes = []
        this.savedRaw = ''
        this.rawText = ''
        this.mode = 'add'
        this.editingIndex = -1
        this.editText = ''
        this.activeNoteIndex = -1
        this.matchIndices = []
        this.currentMatch = -1
        this.markedPanelVisible = false
        this.hideAnnotTip()
        if (marksCleared) {
          this.marked = {}
          notifySuccess(`已删除全部 ${count} 张笔记卡片及其重点标记`)
        } else {
          notifyError('笔记已清空，但重点标记清除失败，请重试')
        }
      } finally {
        this.saving = false
      }
    },
    // 右键词汇前阻止默认 mousedown，保留正文里已有的选区（否则右键点击会清空正文选区）
    onVocabMouseDown(e) {
      if (e && e.button === 2) e.preventDefault()
    },
    // 右键单击复制词汇内容到剪贴板（兼容无 Clipboard API 的降级方案）；
    // 若正文中已有选中内容，复制后在鼠标位置打开正文批注工具栏（对正文选区高亮 / 下划线 / 朗读 / AI）
    async copyVocab(v, e) {
      const text = this.normalizeQuotes(String(v || '').trim())
      if (!text) return
      let ok = false
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text)
          ok = true
        }
      } catch (err) {
        ok = false
      }
      if (!ok) {
        try {
          const ta = document.createElement('textarea')
          ta.value = text
          ta.style.position = 'fixed'
          ta.style.opacity = '0'
          document.body.appendChild(ta)
          ta.select()
          document.execCommand('copy')
          document.body.removeChild(ta)
          ok = true
        } catch (err) {
          ok = false
        }
      }
      // 在右键位置附近轻提示结果
      if (ok) this.showTip('已复制：' + text, e.clientX, e.clientY, 1200)
      const b = this.bridge()
      if (b && b.openBodyAnnotToolbar && e) b.openBodyAnnotToolbar(e.clientX, e.clientY)
    },
    // 判断某个词汇项是否被标记为重点
    isMarked(noteIndex, v) {
      return !!this.marked[noteIndex + '__' + v]
    },
    // 词汇项鼠标离开时清理悬停定位（只清匹配的那个，避免快速移动时误清新项）
    clearHoveredVocab(i, vi) {
      if (this.hoveredVocabCardIndex === i && this.hoveredVocabIndex === vi) {
        this.hoveredVocabCardIndex = -1
        this.hoveredVocabIndex = -1
      }
    },
    // 单击切换词汇项重点标记（变红加粗），并持久化到数据库
    toggleMark(noteIndex, v) {
      const key = noteIndex + '__' + v
      // 整体替换 marked 对象，确保 Vue2 响应式更新（直接加 key 或 $set 在个别打包下不触发）
      const next = Object.assign({}, this.marked)
      next[key] = !this.marked[key]
      this.marked = next
      this.saveMarked(next)
    },
    // 展开/收起顶部「收藏」按钮对应的全屏集中卡片（弹出式，不随滚动）。
    // 打开时停在「上次退出前的视图」：markedView 由 data 从 localStorage 恢复、切换视图时写入，
    // 关闭面板不重置；不再每次强制跳到「句子」。首次使用无记录时为三栏批注集中。
    toggleMarkedPanel() {
      this.markedPanelVisible = !this.markedPanelVisible
      if (!this.markedPanelVisible) {
        this.hideAnnotTip()
        return
      }
      // 头部「句子 N」计数依赖收藏列表，三个视图都需要，故每次打开都加载
      this.loadFavorites()
      // 打开时默认选中第一张含重点的笔记，右侧边栏直接显示；与 switchMarkedView('vocab') 保持一致
      if (this.activeNoteIndex < 0 && this.markedItems.length) {
        this.activeNoteIndex = this.markedItems[0].noteIndex
      }
      this.hideAnnotTip()
    },
    // 关闭集中卡片（关闭按钮 / Esc）：只收起面板与悬浮注释框，保留当前视图以便下次恢复
    closeMarkedPanel() {
      this.markedPanelVisible = false
      this.hideAnnotTip()
      // 复习页只有这一个面板，关闭即返回
      if (this.reviewMode) this.$emit('review-close')
    },
    // 复习页「查看原文」：通知外层跳回对应文章页（导航交给 ReviewPage 处理）
    openOriginalArticle() {
      if (this.reviewMode) this.$emit('review-open-original')
    },
    // 头部切换按钮：批注集中 ↔ 重点集中 ↔ 收藏集中（三个视图都用 v-show 保留 DOM，滚动位置与选中态不丢）
    // 切换即记住偏好，刷新 / 重进文章后仍停在这个视图（Tab 循环切换也走这里）。
    switchMarkedView(view) {
      this.markedView = view === 'favorites' || view === 'vocab' ? view : 'annotations'
      saveMarkedView(this.markedView)
      this.hideAnnotTip()
      if (this.markedView === 'vocab' && this.activeNoteIndex < 0 && this.markedItems.length) {
        this.activeNoteIndex = this.markedItems[0].noteIndex
      }
    },
    // 在收藏集中视图内取消收藏（按 favorites 数组下标移除并回写服务端）
    async removeFavorite(idx) {
      if (idx < 0 || idx >= this.favoriteList.length) return
      this.favoriteList.splice(idx, 1)
      if (this.favEditIndex === idx) this.favEditIndex = -1
      await this.persistFavorites()
    },
    // 切换某张卡片的「编辑」态：编辑态下才显出删除按钮（同一时刻仅一张进入编辑态）
    toggleFavEdit(idx) {
      this.favEditIndex = this.favEditIndex === idx ? -1 : idx
    },
    // 集中视图图片导出 / 预览共用同一份 payload：按界面顺序「批注 → 重点 → 句子 → 原文」，
    // 走 PDF 分页再栅格化，滚动区外内容不会漏；批注卡片同时画出注释内容（note）。
    async prepareMarkedImagesExport() {
      // 正文原文经批注桥拿到（ArticlePage 已按 \n 切段并完成引号归一）
      const bridge = this.bridge()
      // 文件名 / 预览标题用文章标题；桥里是 computed/普通值两种形态，统一在这里取字符串
      const title = this.bridgeTitle() || `集中卡片_${this.articleId || '当前文章'}`
      const rawParas = bridge ? bridge.paragraphs : null
      const paragraphs = Array.isArray(rawParas) ? rawParas : (rawParas && rawParas.value) || []
      const content = paragraphs.join('\n')
      if (
        !this.annotationItems.length &&
        !this.markedItems.length &&
        !this.favoriteList.length &&
        !content.trim()
      ) {
        notifyWarning('批注 / 重点 / 句子 / 原文均为空，无法生成图片')
        return null
      }
      // 红线按视频同一口径投影到原文：t.pIdx 含标题，转成 0-based paragraphIndex；
      // 获取失败不影响其余三块导出。
      const strokeRes = await fetchCanvasStrokes(this.articleId).catch(() => ({ data: [] }))
      const strokes = (strokeRes && strokeRes.data) || []
      const redLines = strokes
        .filter((s) => s && s.t && Number.isFinite(s.t.pIdx) && Number.isFinite(s.t.start))
        .map((s) => ({
          groupId: s.groupId || `${s.id || ''}_${s.t.pIdx}_${s.t.start}_${s.t.end}`,
          paragraphIndex: Number(s.t.pIdx) - 1,
          startOffset: Number(s.t.start),
          endOffset: Number(s.t.end || s.t.start),
          type: 'redLine',
        }))
      return {
        title,
        payload: {
          title,
          annotations: this.annotationItems.map((a) => ({
            paragraphIndex: a.paragraphIndex,
            startOffset: a.startOffset,
            endOffset: a.endOffset,
            type: a.type,
            text: a.text || '',
            note: a.note || '',
            createdAt: a.createdAt || '',
          })),
          marks: this.marked || {},
          favorites: this.favoriteList.map((f) => ({
            english: (f && f.english) || '',
            chinese: (f && f.chinese) || '',
            vocabItems: (f && f.vocabItems) || [],
          })),
          content,
          redLines,
          options: { imageScale: 2 },
        },
      }
    },
    async exportMarkedImages() {
      if (this.markedExporting) return
      this.markedExporting = true
      const loadingMsg = notify('正在导出集中卡片图片…', 'info', { duration: 0 })
      try {
        const prepared = await this.prepareMarkedImagesExport()
        if (!prepared) return
        const { payload } = prepared
        const res = await fetch(`${PDF_SERVICE_URL}/api/export-marked-images`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // save=true：由后端 Python 直接写 PNG 到固定目录，不再走浏览器下载 ZIP
          body: JSON.stringify({ ...payload, save: true }),
        })
        if (!res.ok) {
          const d = await res.json().catch(() => ({}))
          throw new Error((d && d.error) || `服务返回 ${res.status}`)
        }
        const data = await res.json()
        const count = (data && data.files && data.files.length) || 0
        notifySuccess(`已导出 ${count} 张图片到 ${(data && data.dir) || '指定目录'}（覆盖旧图）`)
      } catch (e) {
        notifyError('导出集中图片失败：' + ((e && e.message) || e))
      } finally {
        loadingMsg.close()
        this.markedExporting = false
      }
    },
    // ===== 三栏批注集中：悬停查看只读注释（含单单词自动发音）=====
    // 悬停整行即在该行下方立即弹出只读注释卡片，无需点击；
    // 不走批注桥的 onAnnotMouseEnter（那条链路弹出的是可编辑卡片，与「只读」冲突）。
    onAnnotCellEnter(e, a) {
      clearTimeout(this._annotTipTimer)
      clearTimeout(this._annotSpeechTimer)
      const el = e && e.currentTarget
      const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, bottom: 0 }
      this.annotTipPos = { x: r.left, y: r.bottom }
      this.annotTipAnnotation = a || {}
      this.annotTipVisible = true
      // 与正文 onAnnotMouseEnter 一致：单个英文单词才发音，先去首尾标点。
      // 延迟 200ms 避免快速划过连续单元格时噪声；seq 守卫让旧请求回头也播不到当前词。
      const word = this.speakableAnnotWord(a && a.text)
      if (!word) return
      const seq = (this._annotSpeechSeq || 0) + 1
      this._annotSpeechSeq = seq
      this._annotSpeechTimer = setTimeout(async () => {
        await this.preloadAnnotAudio(word)
        if (this._annotSpeechSeq !== seq) return
        this.playAnnotAudio('uk')
      }, 200)
    },
    // 与正文一致的「可发音单词」判定：去首尾标点后只剩单个英文单词（可带连字符，≤30 字符）。
    speakableAnnotWord(text) {
      let word = String(text || '')
        .trim()
        .toLowerCase()
      const punc = '.,;:!?"\'，。！？；：、·…`'
      while (word && punc.includes(word[0])) word = word.slice(1).trim()
      while (word && punc.includes(word[word.length - 1])) word = word.slice(0, -1).trim()
      return /^[a-zA-Z]+(?:-[a-zA-Z]+)?$/.test(word) && word.length <= 30 ? word : ''
    },
    // 移出条目留 150ms：让鼠标能移到卡片上，长注释可在卡片内滚动查看
    onAnnotCellLeave() {
      clearTimeout(this._annotTipTimer)
      clearTimeout(this._annotSpeechTimer)
      this._annotTipTimer = setTimeout(() => {
        this.annotTipVisible = false
      }, 150)
    },
    onAnnotTipEnter() {
      clearTimeout(this._annotTipTimer)
    },
    onAnnotTipLeave() {
      this.hideAnnotTip()
    },
    hideAnnotTip() {
      clearTimeout(this._annotTipTimer)
      clearTimeout(this._annotSpeechTimer)
      // 关闭 / 切视图 / 切文章时，在途的预加载即使完成也不再播放
      this._annotSpeechSeq = (this._annotSpeechSeq || 0) + 1
      this.annotTipVisible = false
    },
    // 单击左侧重点项：在右侧边栏直接显示它所属的笔记卡片（与笔记列表结构一致，只读）
    selectNote(noteIndex) {
      this.activeNoteIndex = noteIndex
    },
    // 重点视图内 ↑ / ↓：按「笔记卡片」跳转（同一卡片的多条重点算一个），右侧卡片随之切换。
    // 先把 markedItems 按 noteIndex 去重成笔记序列，在该序列上移动，避免同一笔记内多条重点
    // 导致按键卡住；到头 / 尾停住不回绕。
    moveMarkedSelection(delta) {
      const noteSeq = []
      const seen = new Set()
      for (const m of this.markedItems) {
        if (!seen.has(m.noteIndex)) {
          seen.add(m.noteIndex)
          noteSeq.push(m.noteIndex)
        }
      }
      if (!noteSeq.length) return
      let idx = noteSeq.indexOf(this.activeNoteIndex)
      if (idx < 0) idx = delta > 0 ? -1 : 0
      const next = Math.max(0, Math.min(noteSeq.length - 1, idx + delta))
      if (next === idx) return
      this.activeNoteIndex = noteSeq[next]
      this.$nextTick(() => {
        const list = this.$el.querySelector('.marked-list')
        // 滚到该笔记在列表中的第一条重点
        const itemIdx = this.markedItems.findIndex((m) => m.noteIndex === noteSeq[next])
        const el = list && list.children[itemIdx]
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' })
      })
    },
    // 切换文章 / 题型（节）时统一重载：复位编辑态，按当前节重载笔记与重点标记
    reloadAll() {
      if (!this.articleId) return
      // 复位残留的编辑 / 选中态，避免串到另一个节
      this.inputVisible = false
      this.mode = 'add'
      this.rawText = ''
      this.editingIndex = -1
      this.editText = ''
      this.activeNoteIndex = -1
      // 复习页模式下面板常驻，reloadAll 不收起（普通笔记页仍复位为收起）
      if (!this.reviewMode) this.markedPanelVisible = false
      // 视图偏好是全局 UI 状态，不随文章 / 节切换复位（仍由 localStorage 记忆）
      this.hideAnnotTip()
      this.matchIndices = []
      this.currentMatch = -1
      this.loadMarked()
      this.loadNotes()
      this.loadFavorites()
    },
    // 从数据库加载当前文章已保存的重点标记
    async loadMarked() {
      if (!this.articleId) return
      try {
        const res = await fetch(`/api/articles/${this.articleId}/marks`)
        if (!res.ok) return
        const data = await res.json()
        const marks = data && data.data ? data.data : {}
        const rawMarks = marks && typeof marks === 'object' ? marks : {}
        // 重点标记的键含词汇文本：旧数据里的 ’ 也要清洗，否则词汇归一后标记会失配丢失
        const cleanedMarks = {}
        let changed = false
        Object.keys(rawMarks).forEach((k) => {
          const ck = this.normalizeQuotes(k)
          if (ck !== k) changed = true
          cleanedMarks[ck] = rawMarks[k]
        })
        this.marked = cleanedMarks
        if (changed) this.saveMarked(cleanedMarks)
      } catch (e) {
        this.marked = {}
        console.warn('[NotePanel] 加载重点标记失败', e)
      }
    },
    // 将当前重点标记持久化到数据库（按 articleId 区分），marks 为要保存的对象
    async saveMarked(marks) {
      if (!this.articleId) return false
      const payload = marks || this.marked
      try {
        const res = await fetch(`/api/articles/${this.articleId}/marks`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ marks: payload }),
        })
        return res.ok
      } catch (e) {
        console.warn('[NotePanel] 保存重点标记失败', e)
        return false
      }
    },
    // 从数据库加载已保存的生文本，并解析为展示用笔记数组
    async loadNotes() {
      if (!this.articleId) return
      try {
        const res = await fetch(`/api/articles/${this.articleId}/notes`)
        if (!res.ok) return
        const data = await res.json()
        const raw = data && data.data
        this.savedRaw = typeof raw === 'string' ? raw : ''
        // 已入库数据清洗：旧数据若含 ’，清洗后静默回写（不进入 saving 态、不弹保存错误）
        const cleaned = this.normalizeQuotes(this.savedRaw)
        if (cleaned !== this.savedRaw) {
          this.savedRaw = cleaned
          try {
            await fetch(`/api/articles/${this.articleId}/notes${q}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ notes: cleaned }),
            })
          } catch (err) {
            console.warn('[NotePanel] 回写清洗后的笔记失败', err)
          }
        }
        this.notes = this.parseRaw(this.savedRaw)
        // 笔记渲染完成后回到上次滚动位置（刷新 / 重进）
        this.restoreNoteScroll()
      } catch (e) {
        console.warn('[NotePanel] 加载笔记失败', e)
      }
    },
    // 绑定全局回车：有匹配项时回车滚动到下一个匹配卡片至中央；
    // 若正文有反向高亮命中（笔记选中 → 正文），回车改在正文命中间循环跳转
    bindEnterNav() {
      if (this._enterNavHandler) return
      this._enterNavHandler = (e) => {
        // 避免与输入区/文本编辑冲突（在输入框、textarea 内不拦截回车）
        const tag = ((e.target && e.target.tagName) || '').toLowerCase()
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return
        if (e.key !== 'Enter') return
        const onButton = !!(
          e.target && e.target.closest && e.target.closest('button, a, [role="button"]')
        )
        // 编辑态：悬停正在编辑的卡片范围时 Enter 即保存，无需把焦点移回 textarea。
        // e.repeat 防止长按 Enter 保存后立刻又进入编辑；按钮上的 Enter 交给按钮自身。
        if (
          !e.repeat &&
          !onButton &&
          this.editingIndex >= 0 &&
          this.hoveredCardIndex === this.editingIndex
        ) {
          e.preventDefault()
          this.saveCardEdit()
          return
        }
        // 编辑态下其它位置的 Enter 不做匹配跳转，避免误操作
        if (this.editingIndex >= 0) return
        // 悬停普通笔记卡片时：Enter 直接进入该卡片的重新录入（编辑区里的 Enter 由 onEditEnterKey 保存）。
        // 优先于匹配跳转；集中卡片为只读视图，不在此触发。
        if (
          !e.repeat &&
          !onButton &&
          !this.markedPanelVisible &&
          this.hoveredCardIndex >= 0 &&
          this.hoveredCardIndex < this.notes.length
        ) {
          e.preventDefault()
          this.startEdit(this.hoveredCardIndex)
          return
        }
        // 优先处理反向联动：正文存在高亮命中 → 回车在正文命中间循环跳转
        if (this.nextReaderHit()) {
          e.preventDefault()
          return
        }
        // 否则走正向：笔记面板有匹配卡片 → 回车滚动到下一个匹配卡片
        if (this.matchIndices.length) {
          e.preventDefault()
          this.nextMatch()
        }
      }
      window.addEventListener('keydown', this._enterNavHandler)
    },
    // Backspace：普通卡片词汇项悬停时按删除键直接删除该词条并立即落库（无需进入编辑态）。
    // 排除输入区 / 编辑态 / 集中卡片视图，避免抢占输入法的退格与只读视图。
    bindBackspaceDelete() {
      if (this._backspaceHandler) return
      this._backspaceHandler = (e) => {
        if (e.key !== 'Backspace' && e.code !== 'Backspace') return
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
        const tag = ((e.target && e.target.tagName) || '').toLowerCase()
        if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return
        if (this.editingIndex >= 0 || this.markedPanelVisible) return
        if (this.hoveredVocabCardIndex < 0 || this.hoveredVocabIndex < 0) return
        e.preventDefault()
        if (this._deletingVocab) return // 上一次落库未完成时吞掉按键，避免连按删错词条
        this.deleteHoveredVocab()
      }
      window.addEventListener('keydown', this._backspaceHandler)
    },
    // 删除当前悬停词条：整篇笔记重新序列化落库，保留其余卡片与标记，收藏副本不动
    async deleteHoveredVocab() {
      if (this._deletingVocab) return
      const i = this.hoveredVocabCardIndex
      const vi = this.hoveredVocabIndex
      const n = this.notes[i]
      if (!n || vi < 0 || vi >= (n.vocabItems || []).length) return
      const removed = n.vocabItems[vi]
      const next = this.notes.map((card, ci) =>
        ci === i
          ? Object.assign({}, card, { vocabItems: card.vocabItems.filter((_, k) => k !== vi) })
          : card,
      )
      this._deletingVocab = true
      let ok = false
      try {
        ok = await this.saveNotes(this.serializeNotes(next))
        if (!ok) return // 落库失败保持原状，保留悬停便于重试
        // 重点标记：仅移除被删词条那一项，其余词条标记原样保留（键为 noteIndex__词汇）
        const key = i + '__' + removed
        if (this.marked[key]) {
          const marks = Object.assign({}, this.marked)
          delete marks[key]
          this.marked = marks
          await this.saveMarked(marks)
        }
        // 收藏副本不动：按约定「仅删词汇项不改变收藏状态」，只有修改模式重新录入才改收藏
        this.notes = this.parseRaw(this.savedRaw)
      } finally {
        this._deletingVocab = false
      }
      // 悬停无缝衔接：删中间项后下一项上移到同一索引 vi，删末项后指向新的末项。
      // <li> 按索引 key 复用 DOM、鼠标未动不会再触发 mouseenter，故手动把霓虹移到接替项，
      // 可连续按 Backspace 逐条删除；本卡删空则退回 -1。
      // 放到 nextTick：等列表 DOM 更新完再设，避免重渲染途中 mouseleave 把新悬停清掉。
      this.$nextTick(() => {
        const left = (this.notes[i] && this.notes[i].vocabItems || []).length
        if (left > 0) {
          this.hoveredVocabCardIndex = i
          this.hoveredVocabIndex = Math.min(vi, left - 1)
        } else {
          this.hoveredVocabCardIndex = -1
          this.hoveredVocabIndex = -1
        }
      })
    },
    // ESC 键：正在重新录入时先取消编辑，否则退出重点集中卡片
    bindEscClose() {
      if (this._escCloseHandler) return
      this._escCloseHandler = (e) => {
        if (e.key !== 'Escape') return
        // 编辑态优先：Esc 取消本次重新录入
        if (this.editingIndex >= 0) {
          this.cancelEdit()
          return
        }
        if (this.markedPanelVisible) {
          this.closeMarkedPanel()
        }
      }
      window.addEventListener('keydown', this._escCloseHandler)
    },
    // Tab / Shift+Tab：原文界面面板未打开时快速打开收藏集中卡片；打开后在「批注 / 重点 / 收藏」三个视图间循环切换
    bindTabSwitch() {
      if (this._tabSwitchHandler) return
      const order = ['annotations', 'vocab', 'favorites']
      this._tabSwitchHandler = (e) => {
        if (e.key !== 'Tab') return
        // 面板内输入框（编辑态等）不拦截，保留正常 Tab 焦点移动
        const tag = ((e.target && e.target.tagName) || '').toLowerCase()
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return
        // 原文界面（非复习页、笔记侧栏可见）面板未打开时：Tab 快速打开收藏集中卡片
        if (!this.markedPanelVisible && this.visible && !this.reviewMode) {
          e.preventDefault()
          this.toggleMarkedPanel()
          return
        }
        if (!this.markedPanelVisible) return
        e.preventDefault()
        let idx = order.indexOf(this.markedView)
        if (idx < 0) idx = 0
        idx = (idx + (e.shiftKey ? -1 : 1) + order.length) % order.length
        this.switchMarkedView(order[idx])
      }
      window.addEventListener('keydown', this._tabSwitchHandler)
    },
    // 当前卡片是否命中正文选中文本（用于高亮）
    isMatch(i) {
      return this.matchIndices.includes(i)
    },
    // 统一清洗：委托 src/utils/normalizeQuotes —— 弯单引号 ‘ ’ → '、弯双引号 “ ” → "（含 HTML 实体）。
    // 输入（落库前）、输出（展示 / 复制）、已入库数据三处都调用，保证库里库外一致。
    // 必须委托统一实现：本地若只处理 ’ 会漏掉 “ ”，导致笔记里的中文双引号不被归一。
    normalizeQuotes(s) {
      return normalizeQuotes(s)
    },
    // 转义 HTML，防止原始文本被当作标签
    escapeHtml(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    },
    // 在文本中高亮命中的搜索片段（返回 v-html 用的 HTML），仅高亮匹配文字段
    highlight(text, cardIndex) {
      // 搜索词同样清洗：正文选中可能带 ’，与已归一为 ' 的笔记才能匹配上
      const q = this.normalizeQuotes((this.noteSearch || '').trim().toLowerCase())
      // 输出侧清洗：展示前把 ’ 归一为 '（库里已清洗，此处兜底）
      text = this.normalizeQuotes(text)
      if (!text) return ''
      if (!q) return this.escapeHtml(text)
      // 逐句精确：只高亮选区所在笔记卡片（中文行 / 词汇项）里的命中
      if (this.scopedNoteIndex >= 0 && cardIndex !== this.scopedNoteIndex) {
        return this.escapeHtml(text)
      }
      const lower = String(text).toLowerCase()
      const out = []
      let i = 0
      while (i < lower.length) {
        const idx = lower.indexOf(q, i)
        if (idx === -1) {
          out.push(this.escapeHtml(text.slice(i)))
          break
        }
        if (idx > i) out.push(this.escapeHtml(text.slice(i, idx)))
        const cls = cardIndex === this.currentCardIndex ? 'note-hit note-hit-current' : 'note-hit'
        out.push(
          '<mark class="' +
            cls +
            '">' +
            this.escapeHtml(text.slice(idx, idx + q.length)) +
            '</mark>',
        )
        i = idx + q.length
      }
      return out.join('')
    },
    // 反向联动：在笔记英文/中文区域用鼠标选中文字时，通知 App 在正文高亮命中词并跳转。
    // 带上 noteIndex：ArticleReader 复用朗读的 sentenceList（笔记行 → 正文段内区间）把命中
    // 限定在同一句内，不再全文搜索导致同一单词在别的句子里一起亮。
    // （复用单词边界自动补全逻辑；由 App 更新 readerSearch* 供 ArticleReader 消费）
    onReverseSelect(e, noteIndex) {
      // 右键中文区是「收藏」，不应顺带触发反向选中（否则正文高亮 / 跳转会错位）
      if (e && e.button !== 0) return
      const text = getExpandedSelectionText()
      if (!text) return
      // 新一次反向选中：ArticleReader 会高亮正文并定位到第一个命中，
      // 故把当前定位置为 0（第一个），回车即从第二个开始向后翻
      this.readerHit.index = 0
      const payload = { text }
      if (Number.isInteger(noteIndex)) payload.noteIndex = noteIndex
      this.$emit('reverse-select', payload)
    },
    // 回车：在正文高亮命中间循环向后跳转（反向联动）
    nextReaderHit() {
      const body = document.querySelector('.reader .reader-body')
      if (!body) return false
      // 命中总数按"完整命中"计：跨节点的短语会被拆成多个 mark，但它们共享 data-hit-index
      const marks = body.querySelectorAll('mark.reader-hit')
      if (!marks.length) return false
      const count = new Set(Array.from(marks).map((m) => Number(m.getAttribute('data-hit-index'))))
        .size
      if (!count) return false
      // 从 -1 起首次回车跳到第一个，之后循环向后
      this.readerHit.index = (this.readerHit.index + 1) % count
      scrollToReaderHit(body, this.readerHit.index, '.reader .reader-content')
      return true
    },
    // 查找所有匹配选中文本的卡片
    findMatches() {
      const text = this.normalizeQuotes((this.noteSearch || '').trim().toLowerCase())
      this.matchIndices = []
      this.currentMatch = -1
      if (!text || !this.notes.length) return
      const indices = []
      this.notes.forEach((n, i) => {
        // 逐句精确：选区已映射到某张笔记卡片时，只在该卡片内查找，避免同词在别处一起亮
        if (this.scopedNoteIndex >= 0 && i !== this.scopedNoteIndex) return
        const english = (n.english || '').toLowerCase()
        const chinese = (n.chinese || '').toLowerCase()
        const vocab = (n.vocabItems || []).map((v) => v.toLowerCase()).join(' ')
        if (english.includes(text) || chinese.includes(text) || vocab.includes(text)) {
          indices.push(i)
        }
      })
      this.matchIndices = indices
      if (indices.length) {
        this.scrollToMatch(0)
      }
    },
    // 滚动到第 k 个匹配卡片至视图（k 为 matchIndices 下标）
    scrollToMatch(k) {
      if (k < 0 || k >= this.matchIndices.length) return
      this.currentMatch = k
      this.scrollCardToCenter(this.matchIndices[k])
    },
    // 把指定笔记卡片滚到滚动区中央：查找匹配与逐句朗读定位共用
    scrollCardToCenter(idx) {
      this.$nextTick(() => {
        const el = document.getElementById('note-' + idx)
        const area = this.$refs.scrollArea
        if (el && area) {
          const areaRect = area.getBoundingClientRect()
          const elRect = el.getBoundingClientRect()
          // 直接跳转定位到卡片位于滚动区域中央（不用平滑动画，更快）
          const target =
            area.scrollTop + (elRect.top - areaRect.top) - (area.clientHeight - elRect.height) / 2
          area.scrollTo({ top: target, behavior: 'auto' })
        } else if (el) {
          el.scrollIntoView({ behavior: 'auto', block: 'center' })
        }
      })
    },
    // 回车：滚动到下一个匹配卡片至中央
    nextMatch() {
      if (!this.matchIndices.length) return
      const next = (this.currentMatch + 1) % this.matchIndices.length
      this.scrollToMatch(next)
    },
    // 生文本分块：兼容编号格式与空行分隔格式（与视频样片共用同一工具）
    splitRawBlocks(text) {
      return splitRawBlocksUtil(text)
    },
    // 解析结构化文本：编号段落或无编号英中对照 → 英文 / 中文 / 词汇
    parseRaw(text) {
      return parseNoteCards(text).map((n) => {
        const subtitle = this.buildSubtitle(n.english)
        const vocabItems = n.vocabRaw
          ? n.vocabRaw
              .split('\\')
              .map((s) => this.normalizeQuotes(s.trim()))
              .filter((s) => s)
          : []
        return { english: n.english, chinese: n.chinese, vocabItems, subtitle }
      })
    },
    // 解析 rawText 并合入 notes（根据 mode 决定追加 / 覆盖），仅用于即时预览
    parseAndRender() {
      const parsed = this.parseRaw((this.rawText || '').trim())
      if (this.mode === 'edit') {
        this.notes = parsed // 修改模式：整体覆盖
      } else {
        this.notes = this.notes.concat(parsed) // 添加模式：只追加，不覆盖已有
      }
    },
    // 构造本次将落库的整篇生文本：修改模式整体覆盖，添加模式在 savedRaw 后追加
    buildToSave() {
      const newRaw = (this.rawText || '').trim()
      if (this.mode === 'edit') return newRaw
      return this.savedRaw ? this.savedRaw + '\n\n' + newRaw : newRaw
    },
    // 输入侧自动修复：英文行仅比原文多一个末尾句号（. / 。）时自动删除该句号，
    // 直接回写 rawText，保证后续校验、预览、落库与展示完全一致；只处理「删掉才命中」的情况，避免误删原文句号。
    // 与 parseRaw / checkImportAgainstArticle 共用 splitRawBlocks 口径，编号格式（「1. 英文」）也能正确处理。
    autoFixExtraPeriods() {
      const b = this.bridge()
      if (!b || typeof b.findTextInParagraphs !== 'function' || !this.rawText) return 0
      const src = String(this.rawText)
      const blocks = splitRawBlocksUtil(src)
      const replacements = []
      let from = 0
      for (const block of blocks) {
        const pos = src.indexOf(block, from)
        if (pos === -1) continue
        from = pos + block.length
        const firstLine = block.split('\n').find((l) => l.trim())
        if (!firstLine) continue
        const m = firstLine.match(/^(\s*(?:\d+\.\s*)?)(.*?)(\s*)$/)
        if (!m) continue
        const [, prefix, body] = m
        if (!/[.。]$/.test(body)) continue
        const trimmed = body.slice(0, -1)
        if (!trimmed || b.findTextInParagraphs(body) || !b.findTextInParagraphs(trimmed)) continue
        const bodyStart = pos + block.indexOf(firstLine) + prefix.length
        replacements.push({ start: bodyStart, end: bodyStart + body.length, text: trimmed })
      }
      if (!replacements.length) return 0
      let next = src
      for (let i = replacements.length - 1; i >= 0; i--) {
        const r = replacements[i]
        next = next.slice(0, r.start) + r.text + next.slice(r.end)
      }
      this.rawText = next
      return replacements.length
    },
    // 点击不匹配列表项：按 splitRawBlocks 的块序精确定位该卡片英文行并选中，
    // 由浏览器按真实软换行位置把选区滚入 textarea 可视区
    jumpToRawSentence(index) {
      const src = String(this.rawText || '')
      const blocks = splitRawBlocksUtil(src)
      if (index < 0 || index >= blocks.length) return
      // 顺序查找第 index 块在 src 中的真实偏移（避免重复块文本误命中）
      let from = 0
      let pos = -1
      for (let i = 0; i <= index; i++) {
        pos = src.indexOf(blocks[i], from)
        if (pos === -1) return
        from = pos + blocks[i].length
      }
      const firstLine = blocks[index].split('\n').find((l) => l.trim())
      if (!firstLine) return
      const start = pos + blocks[index].indexOf(firstLine)
      const end = start + firstLine.length
      this.inputVisible = true
      this.$nextTick(() => {
        const ta = this.$refs.rawInput
        if (!ta) return
        ta.scrollIntoView({ block: 'center' })
        ta.focus({ preventScroll: true })
        ta.setSelectionRange(start, end)
        // 触发浏览器把当前选区滚入 textarea 可视区（正确处理软换行，不用手算行高）
        ta.blur()
        ta.focus()
      })
    },
    // 导入前逐句校验：每张卡片的英文行必须能在当前文章正文中定位到。
    // 与逐句朗读共用 annotationBridge.findTextInParagraphs（忽略大小写与弯 / 直引号差异），
    // 只校验本次输入的句子（修改模式为整篇），历史笔记不重复校验。
    // 返回 misses: [{ index, english }] 供输入区列表呈现并点击定位改句。
    checkImportAgainstArticle(parsed) {
      const fail = (reason, misses = []) => ({ ok: false, reason, message: `导入失败：${reason}`, misses })
      if (!parsed.length) {
        return fail('未解析出可导入的句子，请检查格式（「编号. 英文」/ 中文，或空行分隔的英文行 + 中文行）')
      }
      const b = this.bridge()
      if (!b || typeof b.findTextInParagraphs !== 'function') {
        return fail('未获取到当前文章原文，请重新进入文章页后再试')
      }
      const paras = b.paragraphs ? b.paragraphs.value : null
      if (Array.isArray(paras) && !paras.length) {
        return fail('当前文章没有正文，无法校验原文对应')
      }
      const misses = []
      parsed.forEach((n, i) => {
        const english = String((n && n.english) || '').trim()
        if (!english || !b.findTextInParagraphs(english)) {
          misses.push({ index: i, english })
        }
      })
      if (!misses.length) return { ok: true }
      const detail = misses.slice(0, 3).map((m) => {
        const brief = m.english.length > 28 ? m.english.slice(0, 28) + '…' : m.english
        return `第 ${m.index + 1} 句${brief ? `「${brief}」` : '（英文为空）'}`
      }).join('、') + (misses.length > 3 ? ` 等 ${misses.length} 处` : '')
      return fail(`${detail}与原文不匹配，已取消导入`, misses)
    },
    // 点击输入区「解析并渲染」/「保存修改」：自动修复多余句号 → 逐句校验原文 → 解析预览 → 保存生文本到数据库
    async onParseClick() {
      this.saveError = ''
      this.mismatchItems = []
      const fixedPeriods = this.autoFixExtraPeriods()
      const pending = this.parseRaw((this.rawText || '').trim())
      const check = this.checkImportAgainstArticle(pending)
      if (!check.ok) {
        this.saveError = check.reason
        this.mismatchItems = check.misses || []
        notifyError(check.message)
        return
      }
      const previousNotes = this.notes.slice()
      this.parseAndRender()
      const toSave = this.buildToSave()
      const ok = await this.saveNotes(toSave)
      if (!ok) {
        // 保存失败：回滚即时预览，保留输入内容与错误提示，避免误以为已保存
        this.notes = previousNotes
        notifyError(`导入失败：${this.saveError || '保存失败'}，笔记未写入`)
        return
      }
      // 以保存后的完整生文本重新解析，保证展示与存储一致
      this.notes = this.parseRaw(toSave)
      // 解析渲染后清空文本框
      this.rawText = ''
      // 修改模式保存后切回添加模式，但保持输入区打开方便继续追加
      if (this.mode === 'edit') {
        this.mode = 'add'
      }
      notifySuccess(`导入成功：${pending.length} 句均与原文匹配，已保存${fixedPeriods ? `（已自动去除 ${fixedPeriods} 处多余末尾句号）` : ''}`, { duration: 3000 })
    },
    // 保存生文本到数据库（不做任何文本处理，原样存储）；返回是否保存成功
    async saveNotes(text) {
      if (!this.articleId) return false
      this.saving = true
      this.saveError = ''
      // 输入侧清洗：落库前把 ’ 归一为 '，保证入库即干净
      const cleaned = this.normalizeQuotes(text)
      try {
        const body = JSON.stringify({ notes: cleaned })
        const enc = new TextEncoder()
        const textBytes = enc.encode(cleaned).length
        const bodyBytes = enc.encode(body).length
        // 提交前按 UTF-8 字节预检，避免发出注定失败的请求
        if (bodyBytes > BODY_LIMIT_BYTES) {
          throw new Error(
            `内容过大：请求体 ${formatKB(bodyBytes)} 超出服务端上限 ${formatKB(BODY_LIMIT_BYTES)}，请分批保存或减少 ${formatKB(bodyBytes - BODY_LIMIT_BYTES)}`,
          )
        }
        if (textBytes > NOTES_LIMIT_BYTES) {
          throw new Error(`内容过大：笔记 ${formatKB(textBytes)} 超出数据库列上限，请分批保存`)
        }
        const res = await fetch(`/api/articles/${this.articleId}/notes`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body,
        })
        if (!res.ok) {
          let detail = ''
          try {
            const ct = res.headers.get('content-type') || ''
            if (ct.includes('application/json')) {
              const data = await res.json()
              detail = (data && data.message) || ''
            }
          } catch (_) {
            /* 413 等返回 HTML 错误页，忽略 */
          }
          if (res.status === 413)
            detail = `请求体超出服务端上限 ${formatKB(BODY_LIMIT_BYTES)}，请分批保存`
          throw new Error(`HTTP ${res.status}${detail ? '：' + detail : ''}`)
        }
        this.savedRaw = cleaned
        // 同步首页文章卡片的「有无笔记」左侧色条（保存与全部删除都走 saveNotes）
        useFileExplorerStore().syncArticleHasNotes(this.articleId, cleaned.trim().length > 0)
        return true
      } catch (e) {
        this.saveError = e.message || '未知错误'
        console.error('[NotePanel] 保存笔记失败', e)
        return false
      } finally {
        this.saving = false
      }
    },
    // ===== 单卡片「重新录入」：整块录入原文，由程序解析 =====
    // 卡片内右键进入编辑。词汇项 <li> 的右键（复制）已用 .stop 阻止冒泡，不会走到这里
    onCardRightClick(i, e) {
      const target = e && e.target
      const tag = ((target && target.tagName) || '').toLowerCase()
      // 编辑态下：输入框内的右键交还浏览器（方便粘贴），也不重置正在编辑的内容
      if (tag === 'textarea' || tag === 'input' || (target && target.isContentEditable)) return
      if (this.editingIndex === i) return
      // 卡片内已选中文字时，右键交还浏览器（便于复制），不进入编辑
      const sel = window.getSelection && window.getSelection()
      if (sel && String(sel.toString() || '').trim()) return
      this.startEdit(i)
    },
    // ===== 单卡片「收藏」：收藏的是卡片内容的拷贝（{english, chinese, vocabItems}），持久化到服务端 =====
    // 以内容比对判定某卡片是否已收藏，与卡片在列表中的顺序 / 索引无关，编辑重排后星标仍正确
    noteSignature(n) {
      return JSON.stringify({
        e: n && n.english,
        c: n && n.chinese,
        v: (n && n.vocabItems) || [],
      })
    },
    isFavorited(i) {
      const n = this.notes[i]
      if (!n) return false
      const sig = this.noteSignature(n)
      return this.favoriteList.some((f) => this.noteSignature(f) === sig)
    },
    // 把收藏的英文句同步给正文：ArticleReader 定位到正文后加粗（reactive 对象直接赋值）
    syncFavoriteState() {
      if (!this.favoriteState) return
      this.favoriteState.englishList = (this.favoriteList || [])
        .map((f) => f && f.english)
        .filter((s) => typeof s === 'string' && s.trim())
    },
    // 从服务端加载当前文章的笔记卡片收藏
    async loadFavorites() {
      if (!this.articleId) {
        this.favoriteList = []
        return
      }
      try {
        const res = await fetch(`/api/articles/${this.articleId}/note-favorites`)
        const json = await res.json()
        const loaded = Array.isArray(json.data) ? json.data : []
        // 孤儿副本自净：副本英文能匹配到当前某张卡片、但中文也变了（真正重新录入过、
        // 收藏应已取消）才剔除。仅词汇变化（Backspace 删词 / 纯词汇清理）要保留副本——
        // 按约定「仅删词汇不改变收藏状态」，若这里误删会导致刷新后收藏丢失。
        // 英文完全对不上（卡片整条被删 / 从未存在）的副本也保留，不误删独立收藏。
        const currentSigs = new Set((this.notes || []).map((n) => this.noteSignature(n)))
        const cards = (this.notes || []).map((n) => ({
          e: this.normKey(n && n.english),
          c: this.normKey(n && n.chinese),
        }))
        const kept = loaded.filter((f) => {
          if (!f) return false
          if (currentSigs.has(this.noteSignature(f))) return true // 卡片与副本完全一致：正常收藏
          const ek = this.normKey(f.english)
          const ck = this.normKey(f.chinese)
          const sameEnDiffZh = cards.some((c) => c.e === ek && c.c !== ck)
          return !sameEnDiffZh // 英文匹配但中文也变 → 孤儿副本剔除；其余（含仅词汇变化）保留
        })
        this.favoriteList = kept
        if (kept.length !== loaded.length) await this.persistFavorites()
      } catch (e) {
        this.favoriteList = []
      }
    },
    // 把收藏列表整体回写服务端
    async persistFavorites() {
      if (!this.articleId) return
      try {
        await fetch(`/api/articles/${this.articleId}/note-favorites`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ favorites: this.favoriteList }),
        })
      } catch (e) {
        /* 忽略网络异常，不影响阅读 */
      }
    },
    // 中文区右键：复制该卡片内容并切换收藏态（不与卡片级「修改」右键冲突，已被 .stop 拦截冒泡）
    async onCardFavorite(i, e) {
      const n = this.notes[i]
      if (!n) return
      const sig = this.noteSignature(n)
      const idx = this.favoriteList.findIndex((f) => this.noteSignature(f) === sig)
      if (idx === -1) {
        this.favoriteList.push({
          english: n.english,
          chinese: n.chinese,
          vocabItems: (n.vocabItems || []).slice(),
        })
      } else {
        this.favoriteList.splice(idx, 1)
      }
      // 收藏 / 取消收藏只改星标与持久化，不再弹消息。
      // 右键收藏时浏览器选区若还留在英文行，选区高亮会和批注黄底叠加、看起来像标记偏移；
      // 主动清除选区，使收藏前后视觉状态一致（刷新能"修好"正是因为它清掉了选区）。
      const sel = window.getSelection && window.getSelection()
      if (sel) sel.removeAllRanges()
      await this.persistFavorites()
    },
    // 编辑态：点词汇项任意位置删除单个词；只改草稿，点保存才落库，取消可恢复。
    removeEditVocab(vi) {
      if (this.editingIndex < 0 || vi < 0 || vi >= this.editVocabItems.length) return
      this.editVocabItems.splice(vi, 1)
      this.rebuildEditVocabLine()
    },
    // 把编辑态词汇草稿写回 editText 的词汇行；英文 / 中文行保持用户当前输入不变。
    rebuildEditVocabLine() {
      const lines = String(this.editText || '').split('\n')
      const vocabIdx = lines.findIndex((l, idx) => idx >= 2 && /^[（(]/.test(String(l).trim()))
      const vocabLine = this.editVocabItems.length
        ? '（' + this.editVocabItems.join('\\') + '）'
        : ''
      if (vocabIdx >= 0) {
        if (vocabLine) lines[vocabIdx] = vocabLine
        else lines.splice(vocabIdx, 1)
      } else if (vocabLine) {
        while (lines.length < 2) lines.push('')
        lines.splice(2, 0, vocabLine)
      }
      this.editText = lines.join('\n')
    },
    // 进入编辑：把该卡片还原成整块原文（编号. 英文 / 中文 /（词汇））填入编辑区
    startEdit(i) {
      const n = this.notes[i]
      if (!n) return
      this.saveError = ''
      this.editingIndex = i
      this.editText = this.serializeNote(n, i)
      this.editVocabItems = (n.vocabItems || []).slice()
      // 编辑区渲染后自动聚焦，点开即可直接录入
      this.$nextTick(() => {
        const ref = this.$refs.editArea
        const el = Array.isArray(ref) ? ref[0] : ref
        if (el && el.focus) el.focus()
      })
    },
    // 放弃本次重新录入
    cancelEdit() {
      this.editingIndex = -1
      this.editText = ''
      this.editVocabItems = []
      this.saveError = ''
    },
    // 单卡片录入区按键：Enter 直接保存，Shift+Enter 仅换行（与顶部输入区 onEnterKey 一致）
    onEditEnterKey(e) {
      if (e.shiftKey) return // Shift+Enter 换行，不拦截
      e.preventDefault() // 普通 Enter 不插入换行
      this.saveCardEdit()
    },
    // 录入内容的格式检测：返回错误说明（空字符串表示通过）。
    // 单卡片录入的格式错误会随整篇序列化扩散到后续所有卡片，故保存前必须先拦住。
    validateCardInput(text) {
      const blocks = this.splitRawBlocks(text)
      if (!blocks.length) return '未能识别卡片内容：第 1 行应为英文（可带「编号. 」前缀）'
      if (blocks.length > 1) {
        return `检测到 ${blocks.length} 个卡片块，一次只能录入一张卡片（英文中若含「数字. 」请改写）`
      }
      const lines = blocks[0]
        .trim()
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l)
      if (lines.length < 2) return '至少两行：第 1 行英文、第 2 行中文'
      if (!lines[0].replace(/^\d+\.\s*/, '')) return '第 1 行英文为空'
      if (!lines[1]) return '第 2 行中文不能为空（缺失会让词汇行被当成中文，导致后续解析错位）'
      // 词汇行必须以（开头、以）结尾，否则会被静默丢弃或与中文错位
      const vocabLines = lines.slice(2)
      for (let k = 0; k < vocabLines.length; k++) {
        const l = vocabLines[k]
        if (!/^[（(]/.test(l)) return `词汇行必须以（开头：${l.slice(0, 16)}…`
        if (!/[）)]$/.test(l)) return `词汇行必须以）结尾：…${l.slice(-16)}`
      }
      return ''
    },
    // 保存重新录入：解析编辑区整块原文 → 替换原卡片 → 清空本卡片重点标记 → 整体落库
    async saveCardEdit() {
      const i = this.editingIndex
      if (i < 0) return
      const text = (this.editText || '').trim()
      // ① 录入内容自身的格式检测：先给出具体、可对照修改的提示
      const err = this.validateCardInput(text)
      if (err) {
        this.saveError = err
        return
      }
      const parsed = this.parseRaw(text)
      if (!parsed.length) {
        this.saveError = '未能解析出卡片内容，请检查格式：第 1 行英文、第 2 行中文（英文可带「编号. 」前缀）'
        return
      }
      const backup = this.notes.slice()
      const next = this.notes.slice()
      next.splice(i, 1, ...parsed)
      // ② 整篇回环检测：单卡片出错会随整篇序列化污染后续卡片，
      //    故替换后重新序列化 → 再解析一遍，确认整篇结构没有被这次录入带偏。
      //    （用编辑前后的卡片数对比，可避免历史数据本身不自洽造成误判）
      const beforeCount = this.parseRaw(this.serializeNotes(backup)).length
      const afterText = this.serializeNotes(next)
      const afterCount = this.parseRaw(afterText).length
      if (afterCount !== beforeCount) {
        this.saveError = `格式检测未通过：本次录入会让整篇解析出的卡片数由 ${beforeCount} 变为 ${afterCount}，已撤销。请检查是否误含「数字. 」开头的行`
        return
      }
      const reparsed = this.parseRaw(afterText)
      const r = reparsed[i]
      const sameVocab =
        !!r && (r.vocabItems || []).join('|') === (parsed[0].vocabItems || []).join('|')
      if (!r || r.english !== parsed[0].english || r.chinese !== parsed[0].chinese || !sameVocab) {
        this.saveError =
          '格式检测未通过：重新解析后本卡片内容不一致，已撤销。请检查中文是否为空、词汇行是否用（…）包裹'
        return
      }
      this.notes = next
      // 判断本次是否只是删掉几条词汇：英文 / 中文未变，且新词汇都是原词汇的子集。
      // 这种「顺手清理」不算重新录入，下面只同步删除被移除词条的标记，其余红色重点保留。
      const original = backup[i] || {}
      const originalVocab = (original.vocabItems || []).slice()
      const nextVocab = (parsed[0].vocabItems || []).slice()
      const onlyVocabRemoved =
        (parsed[0].english || '') === (original.english || '') &&
        (parsed[0].chinese || '') === (original.chinese || '') &&
        nextVocab.every((v) => originalVocab.includes(v))
      // 重建重点标记：
      // - 当前卡片：真正重新录入时清空旧标记；只删词汇时保留仍在的词汇标记
      // - 其余卡片：标记原样保留，仅按卡片增减数量整体位移索引
      // - 重建后的结果会随 saveMarked 落库，清空与保留都会持久化
      const added = parsed.length - 1
      const marks = {}
      Object.keys(this.marked).forEach((key) => {
        const sep = key.indexOf('__')
        if (sep < 0) return
        const idx = Number(key.slice(0, sep))
        const vocab = key.slice(sep + 2)
        if (Number.isNaN(idx)) return
        if (idx === i) {
          // 仅删词汇：保留仍存在的词条的标记，被删词条的标记自然丢弃；
          // 真正重新录入（英文 / 中文变了或新增了词汇）：整卡旧标记清空。
          if (onlyVocabRemoved && nextVocab.includes(vocab)) marks[key] = true
          return
        }
        if (idx < i) {
          marks[key] = true // 前面的卡片索引不变
        } else {
          marks[idx + added + '__' + vocab] = true // 后面的卡片整体后移
        }
      })
      this.marked = marks
      const ok = await this.saveNotes(this.serializeNotes(this.notes))
      if (!ok) return // 保存失败时保持编辑态，便于修正后重试
      await this.saveMarked(marks)
      // 重新录入成功即取消该卡片原有的收藏：收藏副本存的是旧内容，录入后旧副本已悬空，
      // 若不删除，正文会继续按旧英文句加粗、星标也会错位。按「英文 + 中文」匹配旧卡片删除
      // 对应副本（忽略词汇差异——此前若用 Backspace 删过词，副本里的旧词汇与当前卡片不一致，
      // 用完整签名会匹配不到、导致这里取消收藏失效）；favoriteList 的 deep watch 会同步刷新
      // 正文加粗（旧句不再加粗）；新内容需重新点星标才收藏。
      // 保存失败上面已 return，故这里不会在编辑态误删收藏。
      const old = backup[i] || {}
      const oldE = this.normKey(old.english)
      const oldC = this.normKey(old.chinese)
      const keptFavorites = this.favoriteList.filter(
        (f) => !(this.normKey(f && f.english) === oldE && this.normKey(f && f.chinese) === oldC),
      )
      if (keptFavorites.length !== this.favoriteList.length) {
        this.favoriteList = keptFavorites
        await this.persistFavorites()
      }
      // 以库里生文本重新解析，保证展示与存储完全一致
      this.notes = this.parseRaw(this.savedRaw)
      this.editingIndex = -1
      this.editText = ''
      this.editVocabItems = []
    },
    // 单个笔记对象 → 生文本块（编号取 index+1），与 parseRaw 互逆
    serializeNote(n, index) {
      const lines = [index + 1 + '. ' + (n.english || ''), n.chinese || '']
      const vocab = (n.vocabItems || []).filter((s) => s)
      if (vocab.length) lines.push('（' + vocab.join('\\') + '）')
      return lines.join('\n')
    },
    // 全部笔记 → 生文本（块之间空行分隔），与 parseRaw 互逆
    serializeNotes(notes) {
      return (notes || []).map((n, i) => this.serializeNote(n, i)).join('\n\n')
    },
    // 由英文生成卡片副标题（取前 6 个词），parseRaw 与编辑保存共用
    buildSubtitle(english) {
      const words = String(english || '').split(' ')
      const head = words.slice(0, 6).join(' ')
      return head.replace(/[,;:]$/, '') + (words.length > 6 ? '…' : '')
    },

    // ===== 笔记英文行 ↔ 正文批注 互为镜像 =====
    // 归一化仅用于匹配：忽略大小写与弯 / 直角引号差异（等长替换，保证偏移可直接使用）
    normKey(s) {
      // 双引号同样归一：正文选中可能带 “ ”，而笔记里已归一为 "，不归一就匹配不上
      return String(s == null ? '' : s)
        .toLowerCase()
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
    },
    // 当前生效的批注桥（文章页注册后才有）
    // 注意：Options API 的 inject 会自动解包 ref，this.annotationBridge 已是桥梁对象本身，
    // 不能再取 .value（桥内部的 annotations 仍是 ref，故需 .value）
    bridge() {
      return this.annotationBridge || null
    },
    // 文章标题：文章页 / 复习页经批注桥提供，兼容 ref 与普通值两种形态
    bridgeTitle() {
      const b = this.bridge()
      if (!b || !b.title) return ''
      const t = b.title
      return String((t && t.value !== undefined ? t.value : t) || '').trim()
    },
    // 批注列表：兼容 ref 与已解包两种形态（不同环境下 inject 的解包深度不同）
    bridgeAnns() {
      const b = this.bridge()
      if (!b || !b.annotations) return []
      const a = b.annotations
      return Array.isArray(a) ? a : a.value || []
    },
    // 红线列表：与批注共用一座桥，但数据是覆盖层的 strokes（按 groupId 分组）
    bridgeRedLines() {
      const b = this.bridge()
      if (!b || !b.redlines) return []
      const r = b.redlines
      return Array.isArray(r) ? r : r.value || []
    },
    // 同一次选区跨行会生成多条 stroke、共用 groupId；笔记行常把正文多个视觉行合并成一行，
    // 镜像时必须投影同组所有 stroke，只取第一行会漏掉行尾 + 下行行首的后半段。
    redLineStrokes() {
      const out = []
      const seen = new Set()
      for (const s of this.bridgeRedLines()) {
        if (!s || !s.groupId || !s.t) continue
        const cur = {
          groupId: s.groupId,
          paragraphIndex: Number(s.t.pIdx) - 1,
          startOffset: Number(s.t.start),
          endOffset: Number(s.t.end),
        }
        if (!Number.isFinite(cur.paragraphIndex) || !Number.isFinite(cur.startOffset) || !Number.isFinite(cur.endOffset)) continue
        const key = `${cur.groupId}|${cur.paragraphIndex}|${cur.startOffset}|${cur.endOffset}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push(cur)
      }
      return out
    },
    // 当前选区是否落在笔记英文行内（e / w 快捷键与右键工具栏据此生效）
    selectionInEnglishRow() {
      const sel = window.getSelection && window.getSelection()
      if (!sel || sel.isCollapsed || !sel.anchorNode) return false
      const n = sel.anchorNode
      const el = n.nodeType === 1 ? n : n.parentElement
      return !!(el && el.closest && el.closest('.note-root .english-text'))
    },
    // 英文行在正文中的落点（带缓存）：{ paragraphIndex, startOffset, ... }
    lineAnchor(text) {
      if (!text) return null
      const b = this.bridge()
      if (!b || !b.findTextInParagraphs) return null
      const paras = b.paragraphs ? b.paragraphs.value : null
      if (!paras) return b.findTextInParagraphs(text)
      let m = anchorCacheByParagraphs.get(paras)
      if (!m) {
        m = new Map()
        anchorCacheByParagraphs.set(paras, m)
      }
      if (m.has(text)) return m.get(text)
      const anchor = b.findTextInParagraphs(text)
      m.set(text, anchor)
      return anchor
    },
    // 选区在英文行内 → 正文坐标：本行在正文中的落点 + 选区在行内的偏移。
    // 与 englishSegments 的「显示」同源（同一套 lineAnchor + 行内偏移），
    // 标注与显示用的是同一个坐标，笔记不再各算一套、也不靠文本匹配。
    // 返回 null 表示当前无选区 / 选区不在英文行内 / 本行在正文定位不到。
    selectionRangeInEnglishRow() {
      const sel = window.getSelection && window.getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) return null
      const node = sel.anchorNode
      const el = node && node.nodeType === 1 ? node : node && node.parentElement
      const rowEl = el && el.closest ? el.closest('.english-text') : null
      if (!rowEl) return null
      const full = rowEl.textContent || ''
      const range = sel.getRangeAt(0)
      // 用整行内容量取选区两端偏移（多个 span 切分不影响总文本长度）
      const measure = (n, o) => {
        const r = document.createRange()
        r.selectNodeContents(rowEl)
        r.setEnd(n, o)
        return r.toString().length
      }
      let s = Math.min(
        measure(range.startContainer, range.startOffset),
        measure(range.endContainer, range.endOffset),
      )
      let e = Math.max(
        measure(range.startContainer, range.startOffset),
        measure(range.endContainer, range.endOffset),
      )
      // 去掉首尾空白（选区可能多选了空格 / 换行）
      while (s < e && /\s/.test(full[s])) s++
      while (e > s && /\s/.test(full[e - 1])) e--
      if (e <= s) return null
      const anchor = this.lineAnchor(full)
      if (!anchor) return null
      return {
        paragraphIndex: anchor.paragraphIndex,
        startOffset: anchor.startOffset + s,
        endOffset: anchor.startOffset + e,
        text: full.slice(s, e),
      }
    },
    // 英文行按批注切分：与正文 ArticleReader 一样用「坐标」，而不是靠文本匹配猜位置。
    // 先定位本行在正文中的落点，再把批注区间投影到本行 —— 叠加 / 包含 /
    // 同一文本多处出现都能精确表达，不再有 indexOf 的歧义（这是此前孪生错位的根因）。
    // 片段的内层 HTML：转义原文；若该片段命中搜索（正文选中 → 笔记高亮）则包 <mark>。
    // 命中标志由 englishSegments 在整行上算好（与批注边界独立），避免「选中词跨批注边界
    // 被拆到不同片段、整词匹配失败而漏高亮」——此前 highlight() 对每段单独匹配，跨边界即失效。
    pieceHtml(seg) {
      const t = this.escapeHtml(seg.text)
      const cls = seg.current ? 'note-hit note-hit-current' : 'note-hit'
      return seg.match ? '<mark class="' + cls + '">' + t + '</mark>' : t
    },
    // 英文行按批注切分：与正文 ArticleReader 一样用「坐标」，而不是靠文本匹配猜位置。
    // 先定位本行在正文中的落点，再把批注区间投影到本行 —— 叠加 / 包含 /
    // 同一文本多处出现都能精确表达，不再有 indexOf 的歧义（这是此前孪生错位的根因）。
    // 同时按整行计算搜索命中区间（noteSearch），与批注边界合并统一切分，
    // 使「跨批注边界的选中词」也能在笔记中被完整高亮。
    englishSegments(n, cardIndex) {
      const text = n && n.english ? n.english : ''
      if (!text) return []
      const anns = this.bridgeAnns()
      // 本行批注 / 红线覆盖区间（投影到本行）
      const hits = []
      const redHits = []
      // 本行在正文中的落点（normKey 只做等长替换，偏移可直接用）
      const anchor = this.lineAnchor(text)
      if (anchor) {
        const base = anchor.startOffset
        for (const a of anns) {
          if (a.paragraphIndex !== anchor.paragraphIndex) continue
          // 与本行取交集：批注跨出行边界时只保留落在行内的那一段
          const s = Math.max(0, a.startOffset - base)
          const e = Math.min(text.length, a.endOffset - base)
          if (e <= s) continue
          hits.push({ ann: a, start: s, end: e })
        }
        // 红线镜像：同组跨行 stroke 全部投影到本行（笔记行常把正文多个视觉行合并为一行）
        for (const r of this.redLineStrokes()) {
          if (r.paragraphIndex !== anchor.paragraphIndex) continue
          const s = Math.max(0, r.startOffset - base)
          const e = Math.min(text.length, r.endOffset - base)
          if (e <= s) continue
          redHits.push({ red: r, start: s, end: e })
        }
      }
      if (!anchor && !hits.length) {
        // 回退只在「本行在正文中定位不到」时启用（笔记自行改写 / 跨段 / 正文已改动）。
        // 定位成功但投影为空 = 本行本来就没有覆盖批注；若此时还按文本找子串，
        // 会把别处的批注挂过来（正文标 heir，笔记里 their 的 heir 也被镜像成黄底）。
        // 文本回退按完整词边界且取全部命中，不再只取第一处。
        const key = this.normKey(text)
        for (const a of anns) {
          const k = this.normKey(a.text)
          if (!k) continue
          for (const [start, end] of findWholeWordMatches(key, k)) {
            hits.push({ ann: a, start, end })
          }
        }
      }
      // 搜索命中区间（正文选中 → 笔记高亮）：在整行上计算，与批注边界独立，
      // 避免「选中词跨批注边界时被拆分到不同片段、整词匹配失败而漏高亮」；
      // 同样按完整词边界，避免选中 heir 时把 their 里的 heir 也高亮成蓝底。
      const matchRanges = []
      // 逐句精确：仅选区所在卡片计算命中；其它卡片的英文行不因同词被一起高亮
      const inScope = this.scopedNoteIndex < 0 || cardIndex === this.scopedNoteIndex
      const q = inScope && this.noteSearch ? this.normKey(this.noteSearch.trim().toLowerCase()) : ''
      if (q) {
        matchRanges.push(...findWholeWordMatches(this.normKey(text), q))
      }
      if (!hits.length && !redHits.length && !matchRanges.length) {
        return [{ text, anns: [], redGroups: [], match: false, start: 0, key: 't0' }]
      }
      // 合并批注 / 红线边界与搜索命中边界，统一切分（一段可同时命中多种标记）
      const pts = new Set([0, text.length])
      for (const h of hits) {
        pts.add(h.start)
        pts.add(h.end)
      }
      for (const h of redHits) {
        pts.add(h.start)
        pts.add(h.end)
      }
      for (const [s, e] of matchRanges) {
        pts.add(s)
        pts.add(e)
      }
      const sorted = [...pts].sort((x, y) => x - y)
      const segs = []
      for (let i = 0; i < sorted.length - 1; i++) {
        const start = sorted[i]
        const end = sorted[i + 1]
        if (start >= end) continue
        const covering = hits.filter((h) => h.start <= start && h.end >= end)
        const coveringReds = redHits.filter((h) => h.start <= start && h.end >= end)
        const redGroupIds = [...new Set(coveringReds.map((h) => h.red.groupId))]
        const match = matchRanges.some(([s, e]) => s <= start && e >= end)
        const current = match && cardIndex === this.currentCardIndex
        // key 编码覆盖本段的全部批注 / 红线 id 与是否命中：叠加 / 删除标记都会改变 key，
        // 强制重建 DOM，避免沿用旧节点导致高亮 / 红线样式不刷新（要刷新页面才显示）
        const ids = covering.map((h) => h.ann.id).concat(redGroupIds)
        const key = ids.length
          ? 'a' + start + '_' + ids.join(',') + (match ? '_m' : '')
          : 't' + start + (match ? '_m' : '')
        segs.push({
          text: text.slice(start, end),
          anns: covering.map((h) => h.ann),
          redGroups: redGroupIds,
          match,
          current,
          start,
          key,
        })
      }
      return segs
    },
    // 把同一红线组覆盖的相邻片段合并成一个渲染段：波浪由外层 span 的 ::after 绘制、只从
    // 该连续红线的左端起笔，批注 / 搜索命中切分的内层 span 不会再让相位重置而割断波浪。
    // 不同红线组仍各自起笔，与正文 RedLineOverlay 逐条 stroke 绘制一致。
    englishRuns(n, cardIndex) {
      const runs = []
      for (const seg of this.englishSegments(n, cardIndex)) {
        const redKey = seg.redGroups.join(',')
        const last = runs.length ? runs[runs.length - 1] : null
        if (redKey && last && last.redKey === redKey) {
          last.segs.push(seg)
        } else {
          runs.push({
            key: redKey ? 'g' + seg.start + '_' + redKey : seg.key,
            redKey,
            redGroups: seg.redGroups,
            segs: [seg],
          })
        }
      }
      return runs
    },
    // 标记跨视觉行的红线段：::after 绝对定位只覆盖首个行片段，折行时切到原生 wavy。
    // 只判行数、不算相位（连续同组红线已由 englishRuns 合在一个外层 span 内）。
    markWrappedRedRuns() {
      const rows =
        this.$el && this.$el.querySelectorAll ? this.$el.querySelectorAll('.english-text') : []
      rows.forEach((row) => {
        row.querySelectorAll('.note-redline').forEach((span) => {
          span.classList.toggle('note-redline-wrapped', span.getClientRects().length > 1)
        })
      })
    },
    // 片段样式类：与正文一致（highlight / underline 可同时存在）
    annotClasses(anns) {
      return [...new Set((anns || []).map((a) => a.type))]
    },
    // 高亮取批注自身颜色（与正文一致）
    annotStyle(anns, hasRed = false) {
      const h = (anns || []).find((a) => a.type === 'highlight')
      // 黄色高亮用纯色，取原渐变 #fff9b0→#fff176 的中段色，与正文 ArticleReader 一致。
      // 与红线叠加时红色半透明底铺在黄色之上（与正文覆盖层红底叠在文字上的观感一致）；
      // 波浪由外层 .note-redline 统一绘制，避免每段各自 repeat-x 造成相位断裂。
      // span 绝不能有左右 padding / 圆角，否则 ::selection 只覆盖字形区，
      // padding 区会露出底色或留白，把连续选区切断。
      return h
        ? {
            background: hasRed
              ? 'linear-gradient(rgba(224,108,117,0.15), rgba(224,108,117,0.15)) content-box, linear-gradient(#fff593, #fff593) content-box'
              : '#fff593',
          }
        : {}
    },
    // 一处叠了多个批注时高亮优先（与正文 pMap 一致），用于卡片弹出
    annotPrimary(anns) {
      const list = (anns || []).slice()
      if (!list.length) return null
      // 最近新建的那条优先（与正文 buildParagraphSegments 一致）：
      // 否则「在高亮中标下划线」时新建的是下划线，而按 highlight > underline 取到的
      // 仍是已存在的高亮，刚建的那条就永远轮不到卡片交互
      const b = this.bridge()
      const rid = b && b.recentAnnotId ? b.recentAnnotId.value : ''
      const recent = rid && list.find((a) => a.id === rid)
      if (recent) return recent
      const pMap = { highlight: 3, underline: 2 }
      return list.sort((a, b) => (pMap[b.type] || 0) - (pMap[a.type] || 0))[0] || null
    },
    // 片段对应的批注 id（空格分隔，含叠加的全部批注）：写入 data-annot-id。
    // 只写优先级最高的那条时，被压在下面的那条在 DOM 里没有落点，
    // 新建 / 切换 / 连续删除时按 id 找不到元素，卡片就不会弹出（或跑到兜底位置）。
    annotIds(anns) {
      return (anns || [])
        .map((a) => a.id)
        .filter(Boolean)
        .join(' ')
    },
    // 选区落在笔记英文行中的哪条已有批注内：取覆盖批注里「正文区间最长」的那条。
    // 交给 annotateText 在它的正文区间内定位 —— 与「正文 → 笔记」方向同一套包含关系，
    // 否则正文里多处出现同一文本时一律取第一处，笔记里标的位置会和正文对不上
    outerAnnotId() {
      const sel = window.getSelection && window.getSelection()
      if (!sel || !sel.anchorNode) return ''
      const node = sel.anchorNode
      const el = node.nodeType === 1 ? node : node.parentElement
      const span = el && el.closest ? el.closest('.annotated') : null
      if (!span) return ''
      const ids = (span.dataset.annotId || '').split(/\s+/).filter(Boolean)
      if (!ids.length) return ''
      const matched = this.bridgeAnns().filter((a) => ids.includes(a.id))
      if (!matched.length) return ''
      return matched
        .slice()
        .sort((a, b) => b.endOffset - b.startOffset - (a.endOffset - a.startOffset))[0].id
    },
    onAnnotEnter(e, a) {
      const b = this.bridge()
      if (b && b.onAnnotMouseEnter && a) b.onAnnotMouseEnter(e, a)
    },
    onAnnotLeave() {
      const b = this.bridge()
      if (b && b.onAnnotMouseLeave) b.onAnnotMouseLeave()
    },
    onAnnotClick(e, a) {
      const b = this.bridge()
      if (b && b.onAnnotClick && a) b.onAnnotClick(e, a)
    },
    // 悬停笔记红线 span：记录当前组，q 键整组删除（与正文红线共用 strokes）
    onNoteRedEnter(groups) {
      if (!groups || !groups.length) return
      this.hoveredRedGroupId = groups[0]
    },
    onNoteRedLeave() {
      this.hoveredRedGroupId = null
    },
    // 循环播放该句英文：复用正文逐句循环。再次点当前卡片 = 停止（置 -1 发请求，
    // ArticleReader watch 到后 stopReading）；点其它卡片 = 切换目标并循环。
    // 若该句在正文定位不到，ArticleReader 会提示，不会出错。
    toggleCardLoop(i) {
      if (!this.sentenceState) return
      this.sentenceState.cardLoopNoteIndex = this.sentenceState.cardLoopNoteIndex === i ? -1 : i
      this.sentenceState.cardLoopNonce = (this.sentenceState.cardLoopNonce || 0) + 1
    },
    // 从当前句循环该段（快捷键 C）：与该卡片的句循环各自独立发请求，ArticleReader 侧统一互斥。
    toggleCardParaLoop(i) {
      if (!this.sentenceState) return
      const cur = this.sentenceState.cardParaLoopNoteIndex
      this.sentenceState.cardParaLoopNoteIndex = cur === i ? -1 : i
      this.sentenceState.cardParaLoopNonce = (this.sentenceState.cardParaLoopNonce || 0) + 1
    },
    // 英文行左键松手：保留原有反向联动，并与正文一致地触发查词
    onEnglishMouseUp(e, noteIndex) {
      // 右键只由 contextmenu 处理（扩展选区 + 弹批注栏），不能走左键的反向选中链路，
      // 否则正文 <mark> 重建会切碎文本节点，让红线 / 批注按字符锚点重绘时整体偏移。
      if (e && e.button !== 0) return
      // 先把视觉选区扩展到单词边界（只划到半个词时选区高亮补全为整词），
      // 后续反向联动 / 查词读到的都是扩展后的选区
      applyExpandedSelection()
      this.onReverseSelect(e, noteIndex)
      const b = this.bridge()
      if (!b || !b.onTextSelection) return
      const text = getExpandedSelectionText()
      if (text) b.onTextSelection(e.clientX, e.clientY)
    },
    // 英文行右键：与正文一致，弹出批注工具栏（黄色高亮 / 红色下划线）
    onEnglishContextMenu(e) {
      const b = this.bridge()
      // 与左键一致：先把选区扩展到单词边界，右键标注拿到的就是整词
      applyExpandedSelection()
      const text = getExpandedSelectionText()
      if (!b || !text) return
      e.preventDefault()
      this.pendingAnnotateText = text
      let r = { left: e.clientX, top: e.clientY, width: 0 }
      const sel = window.getSelection && window.getSelection()
      if (sel && sel.rangeCount) r = sel.getRangeAt(0).getBoundingClientRect()
      this.noteAnnotToolbarPos = { x: r.left + r.width / 2, y: r.top }
      this.noteAnnotToolbarVisible = true
    },
    // 右键工具栏点击：读取剪贴板作为注释内容自动填入（与正文工具栏一致；
    // 权限被拒或剪贴板为空则留空，仍进入编辑态由用户输入）
    async doAnnotateFromClipboard(type, color) {
      let note = null
      try {
        note = (await navigator.clipboard?.readText?.()) || null
      } catch {
        note = null
      }
      this.doAnnotate(type, color, !!note, note)
    },
    // autoFill：是否用查词结果自动填充批注内容（笔记侧 e / w 快捷键为 true，与正文快捷键一致；
    // 右键工具栏为 false，与正文工具栏一致）
    async doAnnotate(type, color, autoFill = false, note = null) {
      const b = this.bridge()
      const pos = { ...this.noteAnnotToolbarPos }
      this.noteAnnotToolbarVisible = false
      // 以「当前选区」为准：右键记录的文本可能已过时，每次都重新读取，
      // 否则第二次会沿用上一次的文本，导致反复标到同一处内容上
      const text = getExpandedSelectionText() || this.pendingAnnotateText
      this.pendingAnnotateText = ''
      // 失败一律给出可见提示，便于定位是「通道未就绪」「没选中」还是「正文搜不到」
      if (!b) {
        this.showTip('批注通道未就绪（文章页未就绪），请刷新页面重试', ...this.tipAt(pos))
        return
      }
      if (!text) {
        this.showTip('请先在英文行中选中要标注的文本', ...this.tipAt(pos))
        return
      }
      // 与正文快捷键一致：标注前先记住选区位置，供原型词选择面板定位；注入后批注卡片
      // 也要回到笔记里这个词旁（正文路径则由 ArticleReader 自己定位）。
      const sel = window.getSelection && window.getSelection()
      const rect = sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null
      const noteAnchor = rect
        ? {
            baseX: rect.left,
            baseY: rect.bottom,
            cardX: rect.left + rect.width / 2,
            cardY: rect.bottom,
          }
        : null
      // 首选：把选区换算成正文坐标，直接在正文里标注（无文本匹配，与显示同源）。
      // 换算失败（如本行在正文定位不到）才回退文本匹配，保证仍能标注。
      let created = null
      const range = this.selectionRangeInEnglishRow()
      if (b.annotateRange && range) {
        created = await b.annotateRange(range, type, color, autoFill, note, noteAnchor)
      } else if (b.annotateText) {
        created = await b.annotateText(
          text,
          type,
          color,
          autoFill,
          this.outerAnnotId(),
          note,
          noteAnchor,
        )
      }
      if (!created) {
        const found = b.findTextInParagraphs ? b.findTextInParagraphs(text) : null
        const brief = text.length > 14 ? text.slice(0, 14) + '…' : text
        this.showTip(
          found ? '该处已有同种标注' : `正文中未找到「${brief}」，无法标注`,
          ...this.tipAt(pos),
        )
        return
      }
      // 原型词面板已接管（与正文 E/W 同一逻辑）：此处不弹卡片，等点选注入后再回到笔记侧显示
      if (b.isProtoPickPending && b.isProtoPickPending()) return
      // 卡片定位到笔记里刚标注的词旁：等笔记行重渲染出该批注的 span；
      // 渲染慢一拍时补定位一次，仍找不到就退到选区位置，避免卡片跑到正文处
      this.$nextTick(() => {
        if (this.locateCard(created, autoFill)) return
        setTimeout(() => {
          if (this.locateCard(created, autoFill)) return
          const b2 = this.bridge()
          if (b2 && b2.showCardAt) b2.showCardAt(created, ...this.tipAt(null), autoFill)
        }, 80)
      })
    },
    // 把卡片定位到笔记里该批注所在的词旁；返回是否定位成功。
    // autoFill 透传给 showCardAt：右键 / 工具栏标注（false）时卡片立即聚焦输入框，
    // 与正文工具栏标注行为一致；e / w 快捷键（true，已自动填充）则不强制聚焦
    locateCard(annotation, autoFill) {
      const b = this.bridge()
      if (!b || !b.showCardAt) return true
      // ~= 匹配空格分隔的某一个 id：叠加处该属性含多条批注的 id
      const el = this.$el.querySelector(`[data-annot-id~="${annotation.id}"]`)
      if (!el) return false
      const r = el.getBoundingClientRect()
      b.showCardAt(annotation, r.left, r.bottom, autoFill)
      return true
    },
    // 提示位置：优先工具栏位置 → 选区位置 → 屏幕上方居中（快捷键路径没有工具栏坐标）
    tipAt(pos) {
      if (pos && (pos.x || pos.y)) return [pos.x, pos.y]
      const sel = window.getSelection && window.getSelection()
      if (sel && sel.rangeCount) {
        const r = sel.getRangeAt(0).getBoundingClientRect()
        if (r.left || r.top) return [r.left + r.width / 2, r.top]
      }
      return [Math.max(160, window.innerWidth / 2), 120]
    },
    // 轻提示：在指定位置短暂显示一段文字（与复制提示同款）。
    // 记录到 _tipTimers，卸载时统一清 timer 并移除 DOM，避免时间窗内卸载留下孤儿节点。
    showTip(msg, x, y, duration = 1600) {
      if (!this._tipTimers) this._tipTimers = []
      const tip = document.createElement('div')
      tip.textContent = msg
      tip.style.cssText =
        'position:fixed;z-index:9999;left:' +
        (x + 8) +
        'px;top:' +
        (y + 8) +
        'px;background:rgba(0,0,0,.75);color:#fff;' +
        'padding:4px 10px;border-radius:4px;font-size:12px;pointer-events:none;'
      document.body.appendChild(tip)
      const entry = { el: tip, timer: 0 }
      entry.timer = setTimeout(() => {
        if (tip.parentNode === document.body) document.body.removeChild(tip)
        const idx = this._tipTimers.indexOf(entry)
        if (idx >= 0) this._tipTimers.splice(idx, 1)
      }, duration)
      this._tipTimers.push(entry)
    },
  },
}
</script>

<style scoped>
.note-root {
  height: 100%;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
  color: #303133;
  font-family:
    -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', 'Helvetica Neue', Arial,
    sans-serif;
  line-height: 1.8;
}

/* 可滚动内容区 */
.scroll-area {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/* Container */
.container {
  width: 100%;
  margin: 0 auto;
  padding: 16px;
  box-sizing: border-box;
}

/* 顶部常驻操作栏：固定在滚动区域之外，不随滚动；高度与左侧文章页顶部栏对齐 */
.top-actions {
  flex: 0 0 auto;
  z-index: 110;
  background: #fff;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 6px 16px;
  box-sizing: border-box;
  border-bottom: 1px solid #ebeef5;
}
/* Section title */
.section-title {
  font-size: 0.95rem;
  font-weight: 600;
  color: #303133;
  margin-bottom: 10px;
}

/* Input header */
.input-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.input-header .section-title {
  margin-bottom: 0;
}
.mode-tag {
  font-size: 0.74rem;
  color: #e6a23c;
  border: 1px solid #e6a23c;
  border-radius: 3px;
  padding: 1px 6px;
}
.save-hint {
  font-size: 0.78rem;
  color: #409eff;
}
.mismatch-list {
  margin-top: 10px;
  border: 1px solid #f0d5c8;
  border-radius: 8px;
  background: #fffaf6;
  max-height: 240px;
  overflow-y: auto;
  box-shadow: 0 1px 4px rgba(179, 107, 94, 0.06);
}
.mismatch-title {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  padding: 7px 12px;
  font-size: 0.78rem;
  font-weight: 600;
  color: #b36b5e;
  background: #fff3ec;
  border-bottom: 1px solid #f0d5c8;
}
.mismatch-items {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
}
.mismatch-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #f5e6de;
  border-left: 3px solid #e8b4a0;
  border-radius: 6px;
  background: #fff;
  color: #303133;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
}
.mismatch-item:hover {
  border-color: #e8b4a0;
  border-left-color: #c45656;
  background: #fff6f2;
  box-shadow: 0 2px 6px rgba(179, 107, 94, 0.1);
}
.mismatch-item:focus-visible {
  outline: 2px solid #c45656;
  outline-offset: 1px;
}
.mismatch-idx {
  flex: none;
  padding: 2px 8px;
  border-radius: 10px;
  background: #fdece6;
  color: #b36b5e;
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
}
.mismatch-text {
  flex: 1;
  min-width: 0;
  font-size: 0.8rem;
  line-height: 1.45;
  color: #4a3f33;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.mismatch-go {
  flex: none;
  font-size: 0.74rem;
  color: #b36b5e;
  opacity: 0.8;
  transition: transform 0.15s, opacity 0.15s, color 0.15s;
}
.mismatch-item:hover .mismatch-go {
  opacity: 1;
  color: #c45656;
  transform: translateX(2px);
}
.size-hint {
  font-size: 0.76rem;
  color: #909399;
  margin: 6px 0 0;
}
.size-hint.size-over {
  color: #f56c6c;
}

/* Card */
.note-card {
  position: relative;
  background: #fff;
  border-radius: 6px;
  padding: 18px;
  margin-bottom: 14px;
  border: 1px solid #e4e7ed;
}
.note-card:hover {
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.05);
}
/* 收藏星标：定位在卡片左上角，不干扰正文阅读 */
.fav-star {
  position: absolute;
  top: 6px;
  left: 10px;
  font-size: 1.05rem;
  line-height: 1;
  color: #f5b50a;
  cursor: pointer;
  user-select: none;
  text-shadow: 0 0 1px rgba(0, 0, 0, 0.25);
}
/* 循环播放该句英文：悬停卡片显现，循环播放该句时常驻 */
.note-loop-btn {
  position: absolute;
  top: 6px;
  right: 8px;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: #909399;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s, color 0.15s, background 0.15s;
  line-height: 1;
}
.note-card:hover .note-loop-btn,
.note-loop-btn.is-looping {
  opacity: 1;
}
.note-loop-btn.is-looping {
  color: #409eff;
  background: #e6f0ff;
  border-color: #409eff;
}
.note-loop-btn:hover {
  color: #3c78aa;
}
/* 命中正文选中文本的卡片：仅轻微描边提示，不强高亮 */
.note-card.note-match {
  border-color: #409eff;
  box-shadow: 0 0 0 1px rgba(64, 158, 255, 0.4);
}
/* 精确高亮命中文字段（类似浏览器 Ctrl+F 的命中高亮，蓝色系与主色统一）
   必须用 :deep()：<mark> 由 highlight() 经 v-html 动态插入，编译期拿不到
   scoped 的 data-v-xxx 属性，写 .note-hit 会匹配不到，从而露出浏览器
   给 <mark> 的 UA 默认黄色。 */
:deep(.note-hit) {
  background: rgba(64, 158, 255, 0.4);
  color: inherit;
  /* 同 .reader-hit：命中片段可能被批注边界拆成多个相邻 <mark>，
     描边/圆角会在接缝处画竖线造成割裂，故只留底色、不描边、不圆角。 */
  border-radius: 0;
  box-shadow: none;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
/* 当前定位到的匹配：深色高亮（与正文 .reader-hit-current 一致，同样不描边） */
:deep(.note-hit.note-hit-current) {
  background: rgba(13, 71, 161, 0.55);
  color: inherit;
  box-shadow: none;
}
/* 当前定位到的匹配卡片：描边加深 */
.note-card.note-match.note-current {
  border-color: #1f6ea8;
  box-shadow: 0 0 0 2px rgba(31, 110, 168, 0.5);
}
/* 逐句朗读当前句对应的卡片：绿色描边 + 浅底，与搜索命中蓝底区分；
   放在命中样式之后，两者同时存在时以「正在朗读」为准。 */
.note-card.note-sentence-current {
  border-color: #67c23a;
  background: #f7fcf3;
  box-shadow: 0 0 0 2px rgba(103, 194, 58, 0.35);
}

.english-text {
  font-size: 1rem;
  color: #1f2329;
  margin-bottom: 10px;
  padding: 10px 12px;
  background: #f5f7fa;
  border-radius: 4px;
  border-left: 3px solid #409eff;
  font-family: 'Microsoft YaHei', '微软雅黑', sans-serif;
  text-align: justify;
}
.chinese-text {
  font-size: 1rem;
  color: #303330;
  margin-bottom: 10px;
  padding: 10px 12px;
  background: #fafbfc;
  border-radius: 4px;
  border-left: 3px solid #3cbf1b;
  font-family: 'Microsoft YaHei', '微软雅黑', sans-serif;
  text-align: justify;
}
/* 英文/中文区域内鼠标选中文本：与正文 .reader-body ::selection 同款粉色，避免两侧选中态不一致 */
.english-text::selection,
.chinese-text::selection {
  background: #fce4ec;
  color: #333;
}
/* 高亮 span 内被选中的文字同样用粉色覆盖，避免黄色渐变从字形区透出 */
.annotated.highlight::selection {
  background: #fce4ec;
  color: #333;
}

.vocab-section {
  margin-top: 6px;
}
.vocab-title {
  font-size: 0.82rem;
  font-weight: 600;
  color: #909399;
  margin-bottom: 8px;
}
.vocab-list {
  list-style: none;
  padding: 0;
}
.vocab-list li {
  font-size: 1rem;
  padding: 4px 0 4px 22px;
  position: relative;
  line-height: 1.75;
  font-family: 'Microsoft YaHei', '微软雅黑', sans-serif;
  /* 单击即可标记重点，保持不可选中，避免点击时误选中文本 */
  cursor: pointer;
  -webkit-user-select: none;
  -moz-user-select: none;
  user-select: none;
}
.vocab-list li::before {
  content: '·';
  position: absolute;
  left: 0;
  color: #409eff;
  font-size: 2rem;
  line-height: 1;
  /* 字号放大后基线会下移，改用垂直居中保持与文字对齐 */
  top: 50%;
  transform: translateY(-50%);
}
/* 单击标记为重点：标红内容加粗，红色更艳（#ff1f1f 比默认 #f56c6c 更艳） */
.vocab-list li.vocab-marked {
  color: #ff1f1f;
  font-weight: 700;
}
.vocab-list li.vocab-marked::before {
  color: #ff1f1f;
}
/* 普通卡片词汇项：悬停即显示霓虹（无需进入编辑态），前导点保持原样。
   背景与光晕直接画在原本的 li 容器框上，不额外加 padding —— 否则悬停时
   文字可用宽度变小、可能换行，切换霓虹项时列表会跳动。 */
.vocab-list li.vocab-hover {
  border-radius: 999px;
  background: rgba(238, 190, 119, 0.14);
  box-shadow: 0 0 10px 2px rgba(238, 190, 119, 0.5), inset 0 0 6px rgba(238, 190, 119, 0.2);
  cursor: pointer;
}
/* 编辑态词汇区：紧贴 textarea 下方；点变叉、整行可删，仅改草稿，保存才生效 */
.edit-vocab-section {
  margin-top: 10px;
  margin-bottom: 12px;
}
.edit-vocab-list li {
  padding-left: 26px;
  padding-right: 10px;
  border-radius: 999px;
  transition: background 0.15s, box-shadow 0.15s;
}
.edit-vocab-list li::before {
  content: '×';
  color: #f56c6c;
  font-size: 1.2rem;
}
.edit-vocab-list li.vocab-marked::before {
  color: #ff1f1f;
}
/* 悬停删除项：容器用 #eebe77 静态高亮；词条本身不变红（红色仍只表示重点标记） */
.edit-vocab-list li:hover {
  background: rgba(238, 190, 119, 0.14);
  box-shadow: 0 0 10px 2px rgba(238, 190, 119, 0.5), inset 0 0 6px rgba(238, 190, 119, 0.2);
}

/* 重点集中卡片：顶部「重点」按钮弹出的只读卡片（与输入区同为 fixed 弹出、不随滚动），
   汇总所有被标记为重点的词汇项；红色系与重点标记一致；内容只读，不可在此修改标记。 */
.marked-panel {
  position: fixed;
  /* 高于两侧常驻侧栏（.side-panel z-index:9000）；已 Teleport 到 body，不再受左侧面板层叠上下文限制 */
  z-index: 9300;
  /* 顶满整个网页（宽 100vw、高 100vh），不居中留边 */
  left: 0;
  top: 0;
  transform: none;
  width: 100vw;
  height: 100vh;
  max-height: none;
  background: #fff;
  border-radius: 10px;
  padding: 14px 16px;
  box-sizing: border-box;
  border: 1px solid #fde2e2;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.marked-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
}
.marked-header .section-title {
  margin-bottom: 0;
  color: #409eff;
}
/* 只读标记：提示本卡片仅用于集中查看，重点的增删仍在原笔记卡片中单击进行 */
.readonly-tag {
  margin-left: 8px;
  font-size: 0.72rem;
  font-weight: 500;
  color: #909399;
  border: 1px solid #dcdfe6;
  border-radius: 3px;
  padding: 1px 6px;
  vertical-align: middle;
}
/* 卡片主体：左侧重点列表 + 右侧跳转边栏 */
.marked-body {
  display: flex;
  gap: 12px;
  flex: 1;
  min-height: 0;
}
.marked-list {
  list-style: none;
  padding: 0;
  margin: 0;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
/* 右侧边栏：直接显示对应的原笔记卡片，只读，独立滚动 */
.marked-sidebar {
  /* 与左侧重点列表平分宽度 */
  flex: 1 1 0;
  width: auto;
  padding-left: 12px;
  border-left: 1px solid #fde2e2;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
  min-height: 0;
}
.sidebar-title {
  flex: 0 0 auto;
  font-size: 0.72rem;
  font-weight: 600;
  color: #909399;
}
/* 边栏内直接复用的笔记卡片结构：覆盖 .note-card 的双层内边距，给内容舒展空间 */
.sidebar-card.note-card {
  flex: 0 0 auto;
  padding: 16px 18px;
  margin-bottom: 0;
  background: #fafafa;
  border: 1px solid #f0f0f0;
  overflow: visible;
}
/* 收藏集中视图：竖向滚动排列收藏的卡片内容拷贝 */
.favorites-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 0;
}
.favorites-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
/* 收藏卡片：复用 .sidebar-card */
.fav-card.sidebar-card.note-card {
  position: relative;
}
/* 卡片顶部操作条：编辑按钮常驻，删除按钮仅在编辑态出现 */
.fav-card-head {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}
.fav-edit-btn {
  border: 1px solid #dcdfe6;
  background: #fff;
  color: #606266;
  border-radius: 4px;
  padding: 2px 10px;
  font-size: 0.78rem;
  cursor: pointer;
}
.fav-edit-btn:hover {
  color: #409eff;
  border-color: #c6e2ff;
}
.fav-cancel-btn {
  border: 1px solid #dcdfe6;
  background: #fff;
  color: #606266;
  border-radius: 4px;
  padding: 2px 10px;
  font-size: 0.78rem;
  cursor: pointer;
}
.fav-cancel-btn:hover {
  color: #409eff;
  border-color: #c6e2ff;
}
.fav-delete-btn {
  border: 1px solid #f56c6c;
  background: #fef0f0;
  color: #f56c6c;
  border-radius: 4px;
  padding: 2px 10px;
  font-size: 0.78rem;
  cursor: pointer;
}
.fav-delete-btn:hover {
  background: #f56c6c;
  color: #fff;
}
/* 卡片内部各区块间距，避免挤成一团 */
.sidebar-card .english-text {
  margin-bottom: 12px;
  padding: 12px 14px;
}
.sidebar-card .chinese-text {
  margin-bottom: 12px;
  padding: 12px 14px;
}
.sidebar-card .vocab-section {
  margin-top: 10px;
}
.sidebar-card .vocab-list li {
  padding: 5px 0 5px 22px;
  line-height: 1.8;
}
/* 左侧重点列表：不使用红色，采用中性灰色调，与右侧对应卡片区分 */
.marked-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 0.84rem;
  color: #303133;
  font-weight: 500;
  padding: 4px 8px;
  border-radius: 4px;
  line-height: 1.7;
  cursor: pointer;
  font-family: 'Microsoft YaHei', '微软雅黑', sans-serif;
  /* 只读展示：允许选中复制文本（无标记交互，不必禁用选中） */
}
.marked-item:hover {
  background: #f5f7fa;
}
/* 左侧列表中当前在右侧边栏显示的笔记项：蓝色高亮（非红色） */
.marked-item.is-active {
  background: #ecf5ff;
  color: #409eff;
}
.marked-item.is-active .marked-badge {
  background: #409eff;
  color: #fff;
}
.marked-badge {
  flex-shrink: 0;
  font-size: 0.72rem;
  font-weight: 600;
  color: #fff;
  background: #c0c4cc;
  border-radius: 3px;
  padding: 0 5px;
}
.marked-text {
  flex: 1;
  min-width: 0; /* 允许 flex 子项收缩，配合省略号生效 */
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.marked-empty {
  flex: 1;
  font-size: 0.82rem;
  color: #909399;
  margin: 4px 0 0;
}

/* ===== 集中卡片头部：视图切换按钮 ===== */
.marked-header-left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
.marked-header-left .section-title {
  margin-bottom: 0;
  flex: 0 0 auto;
  min-width: 11em;
  white-space: nowrap;
}
/* 标题中的收藏数量：预留三位数宽度，数字从 1 → 999 变化时整体不跳动 */
.fav-count {
  display: inline-block;
  min-width: 3ch;
  text-align: center;
}
/* 切换按钮中的数字：预留三位数宽度，数量变动时按钮文字不跳动 */
.switch-count {
  display: inline-block;
  min-width: 3ch;
  text-align: center;
}
.marked-switch {
  display: flex;
  align-items: center;
  gap: 6px;
}
/* 头部右侧动作区：复习页「查看原文 / 返回」，普通页仅「关闭」 */
.marked-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* ===== 默认视图：三栏（三列）批注集中 =====
   格内只放被标注的原文，视觉与正文 .annotated 一致（黄色高亮 / 红色下划线）；
   悬停由批注桥弹出同一个 AnnotationCard 显示 / 编辑该条注释。 */
.annot-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: block;
}
.annot-columns {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-content: start;
  gap: 0;
}
.annot-column {
  list-style: none;
  margin: 0;
  padding: 2px 14px;
  min-width: 0;
  border-right: 1px solid #ebeef5;
}
.annot-column:last-child {
  border-right: none;
}
.annot-cell {
  font-size: 0.92rem;
  line-height: 2.1;
  padding: 1px 0;
  font-family: 'Microsoft YaHei', '微软雅黑', sans-serif;
  overflow-wrap: break-word;
  word-break: break-word;
}
.annot-cell:hover {
  background: #f7f9fc;
}
.annot-cell .annotated {
  /* 不加左右 padding / 圆角：选中时 ::selection 只画在字形区，
     padding 区既盖不上选区色又可能露出底色，会把连续选区切成一段段 */
  padding: 0;
  border-radius: 0;
  /* 只读汇总：保持普通箭头，不暗示可点击编辑 */
  cursor: default;
}
.annot-empty {
  font-size: 0.82rem;
  color: #909399;
  margin: 4px 0 0;
}

/* Input area：作为独立悬浮卡片在顶部弹出，宽度仅撑满左侧笔记面板（--side-panel-w）、不随滚动 */
.input-section {
  position: fixed;
  z-index: 210;
  left: 16px;
  top: 56px;
  bottom: 16px; /* 与修改模式同高：上下贴边，卡片顶满网页 */
  width: calc(var(--side-panel-w, clamp(280px, 28vw, 520px)) - 32px);
  background: #fff;
  border-radius: 10px;
  padding: 16px;
  box-sizing: border-box;
  border: 1px solid #e4e7ed;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: calc(100vh - 72px);
  overflow-y: auto;
}
/* 修改模式：保持宽度不变（左上贴边卡片），仅高度顶满网页 */
.input-section.fullscreen {
  position: fixed;
  left: 16px;
  top: 56px;
  bottom: 16px; /* 上下贴边，使卡片高度顶满网页（留出 16px 边距） */
  width: calc(var(--side-panel-w, clamp(280px, 28vw, 520px)) - 32px);
  border: 1px solid #e4e7ed;
  border-radius: 10px;
  z-index: 210;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
  padding: 16px;
  overflow-y: auto;
}
.raw-input {
  width: 100%;
  flex: 1 1 auto;
  min-height: 0;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  padding: 10px 12px;
  font-size: 0.85rem;
  font-family: inherit;
  line-height: 1.7;
  color: #303133;
  background: #fff;
  resize: none;
  transition: border-color 0.2s;
  box-sizing: border-box;
}
/* 修改模式沿用同一尺寸（输入框撑满卡片剩余高度） */
.raw-input.raw-input-full {
  flex: 1 1 auto;
  min-height: 0;
  resize: none;
}
.raw-input:focus {
  outline: none;
  border-color: #409eff;
}
.btn-row {
  display: flex;
  gap: 10px;
  margin-top: 10px;
  flex-wrap: wrap;
}
.btn {
  padding: 7px 18px;
  border-radius: 4px;
  border: none;
  font-size: 0.82rem;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
}
.btn-primary {
  background: #409eff;
  color: #fff;
}
.btn-primary:hover {
  background: #66b1ff;
}
.btn-secondary {
  background: #f5f7fa;
  color: #606266;
  border: 1px solid #dcdfe6;
}
.btn-secondary:hover {
  background: #e4e7ed;
}
.btn-danger {
  background: #f56c6c;
  color: #fff;
}
.btn-danger:hover {
  background: #f78989;
}
.btn-danger:disabled {
  background: #fbc4c4;
  cursor: not-allowed;
}

/* 单卡片「重新录入」：卡片操作条与整块录入区 */
.card-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.card-btn {
  padding: 3px 12px;
  font-size: 0.76rem;
  border-radius: 4px;
  border: 1px solid #dcdfe6;
  background: #f5f7fa;
  color: #606266;
  cursor: pointer;
  transition: all 0.2s;
  font-family: inherit;
}
.card-btn:hover {
  background: #e4e7ed;
}
.card-btn-primary {
  background: #409eff;
  border-color: #409eff;
  color: #fff;
}
.card-btn-primary:hover {
  background: #66b1ff;
}
.card-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
/* 编辑中的卡片：橙色描边提示 */
.note-card.note-editing {
  border-color: #e6a23c;
  box-shadow: 0 0 0 1px rgba(230, 162, 60, 0.4);
}
.card-edit {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.card-edit .raw-input {
  min-height: 180px;
}
.edit-tip {
  font-size: 0.76rem;
  color: #909399;
  margin: 0;
  line-height: 1.6;
}
.btn-edit {
  background: #e6a23c;
  color: #fff;
}
.btn-edit:hover {
  background: #ebb563;
}

/* Empty state */
.empty-state {
  text-align: center;
  padding: 50px 20px;
  color: #909399;
}
.empty-state p {
  font-size: 0.86rem;
}

/* 笔记英文行与正文互为镜像的批注样式（与 ArticleReader 中的 .annotated 保持一致） */
.annotated {
  cursor: pointer;
  transition: opacity 0.15s;
}
.annotated:hover {
  opacity: 0.75;
}
/* 黄色高亮紧贴文字，不占用额外盒空间，避免蓝色选区被打断 */
.annotated.highlight {
  padding: 0;
  border-radius: 0;
}
.annotated.underline {
  text-decoration: underline;
  text-decoration-color: #e74c3c;
  text-decoration-thickness: 2px;
  text-underline-offset: 5px;
  text-decoration-skip-ink: none;
}
.annotated.underline:hover {
  text-decoration-color: #c0392b;
}
/* 红线镜像：红底 + 与正文 RedLineOverlay 同款 cos 采样波（振幅 2 / 波长 12，
   x=0 取下方 y=6 先向上，路径两端各多画一周期消除平铺接缝毛刺）。
   englishRuns 把同一红线的相邻片段合在一个外层 .note-redline 内；波浪放在 ::after
   并落到文字行盒下方（bottom -9px，波纹中心距文字下方 5px，与正文 LINE_GAP 一致）。
   选区高亮 ::selection 只覆盖文字行盒，不会像铺在行盒底部背景上那样把波浪盖掉；
   ::after 从连续红线段左端一次起笔，批注 / 高亮 / 搜索命中的内层 span 不切断相位。
   外层不声明 text-decoration，让 underline 批注照常显示。 */
.note-redline {
  position: relative;
  cursor: pointer;
  background: rgba(224, 108, 117, 0.15);
}
.note-redline::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -9px;
  height: 8px;
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M-12 6 L-11 5.7 L-10 5 L-9 4 L-8 3 L-7 2.3 L-6 2 L-5 2.3 L-4 3 L-3 4 L-2 5 L-1 5.7 L0 6 L1 5.7 L2 5 L3 4 L4 3 L5 2.3 L6 2 L7 2.3 L8 3 L9 4 L10 5 L11 5.7 L12 6 L13 5.7 L14 5 L15 4 L16 3 L17 2.3 L18 2 L19 2.3 L20 3 L21 4 L22 5 L23 5.7 L24 6' fill='none' stroke='%23e06c75' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")
    left center / 12px 8px repeat-x;
  pointer-events: none;
}
/* 跨视觉行折行时单个绝对定位 ::after 只覆盖一个行片段，改由浏览器原生 wavy 逐片段绘制 */
.note-redline.note-redline-wrapped::after {
  display: none;
}
.note-redline.note-redline-wrapped:not(.underline) {
  text-decoration-line: underline;
  text-decoration-style: wavy;
  text-decoration-color: #e06c75;
  text-decoration-thickness: 2px;
  text-underline-offset: 5px;
  text-decoration-skip-ink: none;
}
/* 红线区域悬停不虚化：避免选区开始 / 结束时深浅不一致 */
.note-redline .annotated:hover {
  opacity: 1;
}
/* 红线与选区重叠时用更深的粉色（普通选区为 #fce4ec），便于判断选中内容 */
.note-redline::selection,
.note-redline .annotated::selection,
.note-redline .annotated.highlight::selection {
  background: #f4c0c8;
  color: #333;
}
</style>

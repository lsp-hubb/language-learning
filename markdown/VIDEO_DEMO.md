# 全文朗读视频样片原型（纯前端）

> 实验性功能：验证「复用现有 TTS 音频 + 词级时间戳，纯前端生成 MP4」是否可行。
> 尚未接入文章页正式导出，默认取文章全部段落（可下调）生成样片。

## 一、入口与使用

- 路由：`/video-demo`（独立页面，不显示文章侧栏）。文章页顶部工具栏「导出」下拉 →「生成视频」会在新标签打开 `/video-demo?article=<当前文章ID>`，自动带参并加载该文章。
- 使用：输入文章 ID（文章页地址 `/article/<id>` 中的 id）→ 选音色与段数（**默认全量导出当前文章全部段落**，可手动下调）→ 点「生成样片 MP4」→ 预览 / 下载。加载文章时并行读取该文章的批注、红线、笔记卡片收藏与重点标记，画面文字会呈现标注，被收藏的句子以粗体显示；文章详情自带的笔记原文会解析为按句中文字幕（独立轨道），生成画面右侧会随播放进度烧录当前句对应笔记卡片的词汇列表（无标题，已标重点的词红色加粗），可单独下载 SRT / ASS / LRC / VTT 外挂字幕。若希望下载的视频在任意播放器都直接显示中文，勾选「烧录中文字幕到画面」（独立轨仍保留）。
- 记忆：字幕字号（`videoDemoFontSize`）与「烧录中文字幕到画面」开关（`videoDemoBurnSubtitles`）存 localStorage；文章 ID 不记忆，仅从 URL `?article=<id>` 带参进入时自动加载；localStorage 不可用时静默回退默认值（字号 69、不烧录）。
- 浏览器要求：Chrome / Edge（需 WebCodecs 的 `VideoEncoder` / `AudioEncoder`）；页面会检测并在不支持时禁用按钮。

## 二、参数（样片固定，不可在 UI 调整）

| 项 | 值 |
|----|----|
| 分辨率 | 1920 × 1080（1080p） |
| 帧率 | 30 FPS |
| 视频编码 | H.264（AVC） |
| 音频编码 | AAC |
| 段间静音 | 300 ms |
| 取段 | 默认全量（当前文章全部段落），可手动下调 |
| 字幕字号 | 42–108px 可调（默认 69，行高自动 = 字号 × 1.8，对齐正文 `.reader-body`）；英文正文与烧录中文字幕同字号，页边距 96px |
| 背景 | 白色 `#ffffff`（对齐正文 `.reader`） |
| 画面文字（非独立字幕） | 深灰 `#333`；仅当前词 `#fde047` 黄底 + `#111` 深字（3px 圆角，对齐 `.reading-current`），其余词无底色；行内两端对齐（末行自然左对齐）；全文跨段显示，段间空行占 0.6 行高，当前行固定在画面约 42% 高度并随朗读从下往上滚动 |
| 独立字幕 | WebVTT 轨（MP4 内 `wvtt`），语言 `zho`、轨名「中文翻译」；内容取当前朗读句对应的笔记卡片中文，默认不进 Canvas 像素 |
| 字幕烧录 | UI 可选项，默认关闭；开启后把中文字幕按正文字号画在左侧正文区底部并居中（不进入右侧贴边词汇栏，任意播放器可见），独立字幕轨仍同时写入 |
| 外挂字幕下载 | SRT / ASS / LRC / VTT 四种格式，由 `src/utils/subtitleFormats.js` 从同一份 cue 生成 |

## 三、实现链路

1. **取音频**：`useReadAloud().prepare(text, text, 0, voice)` 调 `POST /api/tts/read`，命中服务端内存 / 磁盘缓存或现合成，返回 `{ url(blob), timedWords }`。`timedWords` 由 `locateTtsWords` 从 Edge `WordBoundary` 定位到段全文坐标（`timeMs = offset/10000`）。
2. **拼音轨**：`fetch(url).arrayBuffer()` → `AudioContext.decodeAudioData()` 得 `AudioBuffer`；按采样拼成单条 buffer，段间插 300ms 静音，记录每段真实时长（不用末词时间推算）。
3. **时间轴**：段起点 = 前几段真实时长 + 静音累计；词全局 `startMs = 段起点 + timeMs`。句子按句末标点（`.!?`）切分：Edge TTS 的 `WordBoundary.text` 只有词、不带标点（实测如 `The|99|Percent|Accuracy|Paradox`），故优先读正文中该词结束后的字符判断句末，兼容词文本自带标点的情况；段末兜底成句。此前只读词文本导致整段永远判不出句末、整段被当成一句，字幕自然只出一条。词后还可能先有右括号 / 引号再有句末标点（如 `(...collection).`），正则须允许这些前缀，否则该句会与下一句合并，后句字幕会被前句笔记卡片顶掉；句点后紧跟数字则视为小数不切。
4. **绘制**：Canvas 按段文字切行，行内词按自然宽度铺满行宽（两端对齐，每段末行不拉满）；全文所有行拼成连续序列，段与段之间插入占 0.6 行高的空行（模拟正文 `.article-para` 的段间距），每行带累计滚动单位 `scrollPos`。每帧按 `tMs` 找当前词与当前行，当前行固定在画面约 42% 高度、其余行按 `scrollPos` 差上下排布，形成「从下往上逐行滚动、读到哪行滚到哪行」，跨段时上一段文字继续留在画面上方、中间隔一空行。视觉样式**映射正文 `ArticleReader.vue`**（Canvas 无法直接挂 CSS 类）：白底、正文深字 `#333`、字体族 `'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif`、行高 1.8、当前词 `#fde047` 黄底 + `#111` 深字 + 3px 圆角。字号由 UI 传入（42–108px，默认 69）；底部画进度条。
5. **编码**：Mediabunny `Output(Mp4OutputFormat + BufferTarget)`，`CanvasSource(codec:'avc')` + `AudioBufferSource(codec:'aac')`，逐帧 `videoSource.add(t, 1/30)`，再 `audioSource.add(joinedBuffer)`，`finalize()` 后取 `target.buffer` 封装 Blob 下载。
6. **独立中文字幕**：`parseNoteCards(article.notes)` 解析笔记卡片，**以卡片作为句子边界**（笔记导入时已校验英文行能在正文定位到）。用 `findTextInParagraphs` 把卡片英文映射到正文段内区间，再取覆盖该区间的词：首词 `startMs` → 末词 `endMs` 作为 cue 时间。不依赖 TTS 标点切句，避免括号 / 缩写误切导致句子合并、后句字幕被前句卡片顶掉；结果区显示「有中文卡片数 / 成功生成 cue 数」。用 cue 时间生成 WebVTT（`hh:mm:ss.mmm`，尖括号转义）。`output.addSubtitleTrack(new TextSubtitleSource('webvtt'), { languageCode: 'zho', name: '中文翻译' })`，`output.start()` 后 `subtitleSource.add(vtt)` 写入独立轨；匹配不到中文则不建轨。同一份 cue 随结果返回（额外带 `noteIndex` 供播放器右侧词汇面板定位，字幕导出只读 `startMs/endMs/text`，不受影响），用于导出 SRT / ASS / LRC / VTT 外挂字幕。`burnSubtitles` 开启时，同一份 cue 也在 `drawFrame` 里按帧画到左侧正文区底部并在该区居中（黑底白字，字号随正文字号联动；长句按中文单字 / 英文整词换行，不用 `maxWidth` 压缩字形；字幕框宽度限制在 `BODY_MAX_WIDTH` 内，不会进入右侧贴边词汇栏），任何播放器都可见。外挂字幕由 `src/utils/subtitleFormats.js` 从 cue 生成 SRT / ASS / LRC / VTT 四种文本供下载。

**烧录词汇栏**：`VideoDemoPage` 加载时并行 `fetchNoteMarks`（`GET /articles/:id/marks`，失败退化为无标记），按键 `noteIndex__词汇` 读取重点态并传给 `generate({ marks })`。`buildVocabCues` 用字幕 cue 的 `noteIndex` 找同下标笔记卡片的 `vocabRaw`，按 `\` 切成词汇项；`drawVocabPanel` 每帧按当前时间查找命中 cue，在画面右侧 420px 宽、贴满上下右边缘的固定栏内逐项绘制：右栏底色与左侧正文同为纯白 `#ffffff`，仅以 2px 浅灰 `#e5e7eb` 分隔线分区；每项是一张浅灰边框 + 白色底 + 圆角的卡片（无前导点、无标题），卡片左右贴右栏边缘、文字留内边距；单句词汇过多时不再滚动，改为按卡片边界分页（单卡不跨页），每页显示时间 = 当前句 cue 时长 / 页数，到点整页跳转，下一句 cue 从第一页重新开始；所有词汇项统一 700 粗体（测量与绘制均显式设字体，避免同一句多卡片沿用最后一项字重而轻重不一）；已重点词额外用 NotePanel 同款红色 `#ff1f1f`，未重点词仍用正文深灰 `#333`，不写回 `marks`。正文排版宽度同步压缩到 `BODY_MAX_WIDTH`（左边距 96px + 正文 1356px + 间隙 48px + 右栏 420px = 1920px），正文与词汇栏互不遮挡；句间或无词汇卡片时该栏留白。

**当前句标注投影**：字幕 cue 额外携带 `paragraphIndex` / `startOffset` / `endOffset`，`buildAnnotationCues` 只取 `highlight` / `underline` 两类标注，与当前句区间重叠匹配，同区间合并成一张卡片。右栏在词汇卡片上方用「标注」小标题独立成组：高亮用黄色系边框 + 更淡的浅黄底（`rgba(255,245,147,0.10)`），下划线用红色系边框 + 更淡的浅红底（`rgba(231,76,60,0.05)`），卡片内先画英文原文、再画批注 `note`（原文深灰、批注 `#4b5563`）；标注区与词汇卡片之间只留空白，不画分割线。当前句开始时**一次性全部展示**所有标注，不再逐条揭示；否则后续标注出现时会把下面的词汇卡片一直顶下去。批注 `note` 中的 `\n` 保留为独立行；标注与词汇卡片一起参与分页、共用每页显示时间，下一句 cue 自动重置。结果区显示「标注 N 句」。

**标注呈现**：加载文章时并行 `fetchAnnotations` / `fetchCanvasStrokes` / `fetchNoteFavorites`，按段内字符偏移转成 `{start, end, boldRed, underline, bold}` 区间：黄色高亮批注（`highlight`）→ 红色 `#dc2626` 粗体；下划线批注（`underline`）→ 下划线；红线按 `groupId` 聚合为**一个**区间（同组多 stroke 取 min/max 覆盖），覆盖词数 =1 → 红色粗体，>1 → 下划线。区间 `end` 保留句末标点供收藏蓝底覆盖；另存 `underlineEnd`（收缩掉尾部标点 `, . ! ? ; :` 与引号 / 括号），下划线只画到 `underlineEnd`。同段区间按样式维度做扫描线合并：重叠 / 相邻且样式相同则合成一条，保证同组下划线**连续**；红粗与下划线重叠时**叠加显示**（红色粗体 + 下划线）。当前朗读词黄底只作底色，不覆盖标注字色与下划线。段落切分用 `normalizeQuotes` 且与正文页一致（不 trim），保证偏移不错位；红线 `pIdx` 含标题需 -1。被收藏的笔记句用 `findTextInParagraphs` 定位后并入 `favorite` + `bold` 维度：**粗体 + 浅蓝底 `#dbeafe` + 深蓝字 `#1e3a5f`**（对齐笔记面板「蓝 Blue」样式），可与红粗 / 下划线叠加；底色优先级为当前词黄底 > 收藏蓝底、字色优先级为红粗 > 收藏深蓝 > 当前词深色 > 正文色，底色都不覆盖下划线。蓝底**按行连续绘制**（用 `charToX` 取区间在该行的像素范围，覆盖词间两端对齐间隙与句末标点），不逐词画，避免底纹断裂。测量与绘制都按 `bold` 选 700/600 字重，避免粗体实际更宽吃掉后面的空格造成词粘连。

## 四、关键设计约束

- **不依赖 DOM**：渲染只看文章原文 + 音频 + 独立时间轴，关闭页面则任务中止（纯前端无后台），但生成过程不读取正文高亮 / 滚动位置。
- **不重复合成**：整段合成命中已有缓存，不按句重合成、不引入额外停顿。
- **音画同步**：段时长取 `AudioBuffer.length / sampleRate`，时间轴同步累计段间静音，避免长文章漂移。
- **纯前端编码**：本机未安装 FFmpeg，采用 WebCodecs 路线绕开外部 exe 依赖；代价是必须 Chrome / Edge。
- **字幕独立 + 可选烧录**：中文翻译默认写入 MP4 独立 WebVTT 字幕轨，不改变 Canvas 像素。Chrome / Edge 的 `<video>` 不渲染 MP4 内嵌 `wvtt` 轨，页面预览不做字幕叠加；要看中文请下载 SRT / ASS / LRC / VTT 外挂字幕，或勾选烧录由 `drawFrame` 把字幕画进左侧正文区像素（独立轨仍同时写入）。
- **内存保护**：逐帧 `await videoSource.add()` 让 Mediabunny 的编码器背压生效（队列稳定在 ≤4 帧），避免所有帧的 VideoSample 排队；不启用 `transform.frameRate` 以免克隆帧；拼接后释放逐段 AudioBuffer；Blob 创建后释放 BufferTarget 引用，避免 MP4 双份驻留。不设帧数硬上限，超过 1800 帧仅给软提示、不中止。

## 五、已知取舍

- 段落文字较长时单行放不下会按词换行；词数是句高亮的最小单位，标点作为「悬挂标点」跟在前一个词后面留在行末，不单独跨到下一行开头。
- 中文字幕以笔记卡片的英文行作为句边界，只要求能在正文定位（笔记导入时已校验）；定位不到或笔记无中文的卡片不生成字幕。字幕映射只影响字幕，不改变逐句朗读的跳转规则。
- 标注区间按「片段与区间有字符重叠」判定字色 / 粗体；下划线不逐片段画，而是按区间映射到像素后整条绘制，跨词与词间空隙都连续。
- 句末标点识别对缩写（如 `Dr.`）与小数做了粗排除（词文本自带标点时），按正文词后字符判断时小数天然不会误切；极端情况仍可能切错，正式版应改用更严谨的句子识别（见 `全文朗读视频制作方案.md` 4.1 节）。
- 样片只做验证：无进度持久化、无取消、无失败段重试、无音色 / 分辨率选择持久化。

## 六、经验及教训

- **先验证数据链路，再调画面**：音频 blob + 词时间戳都已现成，最早跑通 3 段样片比先设计完整导出架构更有价值。
- **两端对齐不能丢原文**：曾只按词重排、丢弃词间原文，标点与空格全丢；正确做法是保留「词 + 间隙」片段，两端对齐只加到视觉间距。
- **测量字重必须与绘制一致**：红粗标注用 700 绘制却统一按 600 测量时，粗体实际更宽会吃掉后面的空格，两词看起来粘连；排版时按是否红粗选 700 / 600 测量。
- **Canvas 无法复用 CSS**：样式只能逐项映射色值 / 字体 / 行高，改正文样式时需同步维护常量（见 `useVideoDemo.js` 顶部）。
- **长字幕要换行而非压缩**：`fillText(text, x, y, maxWidth)` 会横向压扁中文；按中文单字 / 英文整词切行后逐行绘制才能保持字形。
- **标点必须悬挂在前词行末**：词间间隙要拆成「标点 + 空白」两段，标点直接进当前行、只用空白判断是否换行，否则 `.` / `,` 会被挤到下一行行首。
- **`videoSource.add()` 必须 await**：否则编码队列无限堆积直接爆内存；`transform.frameRate` 会克隆帧，固定间隔喂帧时无需开启。
- **时间轴以音频真实时长为准**：用末词时间推算会因 mp3 padding 累积漂移；段间静音也要计入时间轴。
- **别假设 TTS 词文本带标点**：`WordBoundary.text` 只有词，靠词尾 `.!?` 切句会让整段并成一句、字幕只出一条；应读正文中该词结束后的字符判断句末。
- **句末标点前可能有右括号**：如 `(the world's biggest collection).`，只认「词后直接 `.!?`」会把这句与下一句合并，下一句的字幕会被前句卡片顶掉；正则要跳过 `"` `'` `)` `]` 再找 `.!?`，并排除小数。
- **纯前端的代价**：无后台任务、关页即中止、强依赖 WebCodecs；换取零 FFmpeg 依赖，适合样片验证，正式导出再评估 Worker / 可变帧率。

## 七、相关文件

| 文件 | 职责 |
|------|------|
| `src/composables/useVideoDemo.js` | 时间轴、Canvas 绘制、Mediabunny 编码与独立字幕轨 |
| `src/views/VideoDemoPage.vue` | 原型页面：选文章 / 参数 / 进度 / 预览下载（含 `.vtt` 下载），并把重点标记传给烧录词汇栏 |
| `src/utils/noteParse.js` | 笔记生文本解析 + 英文行到正文定位（笔记面板 / 逐句朗读 / 视频字幕共用） |
| `src/utils/subtitleFormats.js` | 从 cue 生成 SRT / ASS / LRC / VTT 外挂字幕文本 |
| `src/components/NotePanel.vue` | 笔记卡片解析（`parseRaw`），提供中文字幕来源 |
| `src/components/ArticleReader.vue` | 逐句朗读的句子 ↔ 笔记卡片映射，视频字幕沿用同一规则 |
| `src/router/index.js` | `/video-demo` 路由 |
| `src/composables/useReadAloud.js` | 音频与词时间戳来源（复用 prepare） |
| `package.json` | `mediabunny` 依赖 |

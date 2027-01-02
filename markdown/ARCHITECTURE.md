# Language Learning — 项目架构文档

## 项目概述

**Language Learning** 是一个外语阅读辅助工具，帮助用户阅读英文文章并实时查词、添加批注、画布标记。基于 **Vue 3 + Vite + Pinia** 前端和 **Express + MySQL** 后端构建。

### 核心功能

1. **文件夹管理** — 支持无限层级嵌套的文件夹，CRUD 操作，右键菜单，面包屑导航
2. **外刊文章管理** — 在文件夹中创建、编辑、查看英文文章（文章卡片显示首行预览）；**全库文章查找**（文件管理器顶部工具栏搜索框，输入即查，250ms 防抖，经 `GET /api/articles/search?q=` 在标题 / 正文模糊匹配，排除回收站，浮层显示匹配文章标题 + 首个命中段落缩略（后端返回 `snippetHitStart/End`，前端 `highlightedSnippet()` 先转义 HTML 再包 `<mark class="search-hit">`），标题命中带「标题」标签，Esc / 点击外部关闭，见 `FileExplorer.vue`）。**文章页 F 键**唤出顶部居中浮动查找栏（`ArticlePage.vue` 的 `openFindBar()`，正文有选中内容则注入为查询词），两处共用 `src/composables/useArticleSearch.js`（状态 / 防抖 / 去重 / snippet 高亮 helper / 跳转 / `normalizeQuery()` 首尾标点清洗）。查找词经 `normalizeQuery()` 用 `/^[\p{P}\s]+|[\p{P}\s]+$/gu` 去除首尾连续标点（多个符号一并去除，如 `grip,` / `,,grip!!` → `grip`），输入框保留用户原输入，实际查找、`?q=` 跳转与进入文章后的高亮均用清洗后的词（ArticlePage 的 `loadArticle()` 读 `route.query.q` 时也清洗，兼容手输 URL）。FileExplorer 输入框内右侧 📋 按钮（`pasteAndSearch()`）用 `navigator.clipboard.readText()` 直接读取剪贴板文本填入并调用 `openSearchWith()` 立即检索（同样走 `normalizeQuery()`；剪贴板为空 / 权限失败经 `notifyError` 提示），输入框右 padding 加大以容纳粘贴 + 清空两个按钮。所有查找结果点击经 `openResult()` 用 `router.resolve` + `window.open(..., '_blank', 'noopener')` **新标签页打开**（保留 `?q=` 高亮；点击后不调用 `closeSearch()`、不清空查询词，查找栏保留以便连续点开多个结果，Esc / 点外部仍可关闭）；文章卡片正常点击仍 `router.push` 当前页跳转。点击结果带词进入文章，`ArticlePage` 在 `loadArticle()` 正文稳定后读 `route.query.q` 置 `findMode` 并调 App 提供的 `startFind()`（复用 NotePanel→正文 的 `readerSearchText/nonce/hit` 反向联动链路）：正文高亮全部匹配并滚到第一个，查找模式下 **Enter** 经 `nextFindHit()` 按 `data-hit-index` 循环跳下一个（阻止冒泡避免与 NotePanel 的 window 级回车重复跳）、**Esc** 调 `clearFind()` 只退出高亮不返回列表；无 `?q=` 进入时清掉残留高亮，快捷键保持原行为（`App.vue` 的 `startFind/clearFind`、`ArticlePage.vue` 的 `nextFindHit`）；文章列表按标题页码 / 前导数值排序（`Page11-Lighting the Way` → 11、`27 Business...` → 27，同页码再按完整标题文字比较，无数字按整串文字比较），文件夹列表与文章页书签列表共用 `stores/fileExplorer.js` 的 `compareArticlesByTitle`；文章卡片**右键菜单**提供「✏ 重命名」（就地编辑标题）／「📁 移动到…」（二级列表选目标）／「🗑 删除」（须在**顶部通知条**上二次确认才真正删除，防误删）
3. **单页阅读视图** — 滚动阅读，两端对齐排版，滚动条在容器右侧；工具栏 A−/A+ 调字号（12–32px，同一设置也作用于右侧 AI 释义卡片文字）
4. **智能单词查询** — 选中英文单词后，自动查询有道词典，弹出浮动词卡展示音标、释义；音标区鼠标悬停自动播放英式/美式发音；支持 T 键全局开关（默认关闭；工具栏「查词」下拉的「自动查词」项等价切换）。**查词后自动发音统一开关**：顶部工具栏「工具」抽屉面板内喇叭按钮（`ArticleToolbar.vue`，状态实体 `useWordTts.autoPronounce`，经 `ArticlePage` 桥接），自动查词卡片与手动查词卡片都调用 `autoPlayAudio()`，在该入口统一拦截，故一个开关同时控制两者；默认关闭、记住退出前状态下次恢复，持久化在 `localStorage.wordAutoPronounce`，关闭只影响自动发音，手动点音标仍可播放
5. **PDF 风格批注** — 黄色高亮(E键) + 红色下划线(W键, `#e74c3c`)：屏幕上高亮为「经典荧光笔」渐变（`linear-gradient(120deg,#fff9b0,#fff176)`，参考 `标注方式大全.html` 的 `.mark-yellow`），数据色仍记 `#FFEB3B`（供 PDF 导出 Highlight 注释）；悬停 200ms 查看注释并自动播发音，点击编辑/自动填入查词结果，同类型不可重叠，按 Delete 键删除，数据保存在 MySQL。
6. **红线标记（选中标注）** — **永久开启**（`useRedLine.drawMode` 恒为 `true`，无开关按钮、无 Ctrl+R、无关闭按钮），SVG 覆盖层不拦截鼠标，正文可正常选中与批注 hover；**不支持手画**：在正文选中文本后按 `r`，或开启顶部工具栏「工具」抽屉面板内「划词自动添加红线」开关后划词松手，才按固定红色波浪线 + 红色背景（参考 `下划线.html` 的 `.wavy-bg`）在该行下方生成笔迹，选中本身无副作用、选区可跨段落；无样式切换控件，右键回归原手动注释；鼠标悬停红线后按 `q` 即整组删除（与批注共用统一仲裁，红线优先，只删红线不动批注）；渲染改用 SVG 覆盖层（不再有 canvas 元素），笔迹按文章 ID 存入 MySQL，**每加一组 / 删一组都立即入库**（串行写入、失败重试、页面关闭兜底），与批注一样无「未保存」窗口；**已与笔记英文行双向镜像**：正文红线按同一字符锚点投影成行内红底波浪线，笔记英文行选区按 `r` 也写入正文坐标并落库，悬停笔记红线按 `q` 整组删除（笔记侧 `r` 建线也按正文视觉行整组写入；正文跨行红线投影到笔记时按 `groupId` 取同组全部 stroke）
7. **段落编号提示** — 「第 N 段」常态显示在段落左上角（CSS `counter` + `::before`）；仅**段尾为英文句号 `.`** 的行参与编号（`paragraphIsNumbered` 判定，去尾部空白后 `endsWith('.')`，加 `.para-numbered` 类才 `counter-increment` 并显示），标题等无句号行不编号不计数，首个以 `.` 结尾的行即第 1 段。仅显示层，不改 `paragraphs` 数组下标（批注 / TTS / 已读段 / 笔记定位口径不变），全文朗读仍从数组第 0 行开始
8. **收藏文章** — 文章卡片右上角 SVG 书签图标，切换收藏状态，数据持久化
9. **三栏文章页（笔记 / 正文 / AI）** — 文章页固定三栏：**左侧笔记面板、中间正文（在剩余空间居中）、右侧 AI 面板**；两块面板常驻展开、不再有工具栏「AI」「笔记」开关与 L / k 快捷键：
   - **AI（右侧）**：元宝 / 豆包两个内嵌 iframe +「本地」本地模型聊天 +「AI 释义」站点，常驻 DOM 切换只显隐不重建；已移除千问 / DeepSeek 及对应的外部打开入口与占位分支。当前站点记忆在 `localStorage.sidePanelState`（旧值自动回退元宝），下次进入仍保持上次所选站点；正文触发 AI 释义时自动切到「AI 释义」站点
   - **笔记（左侧）**（`NotePanel.vue`）：粘贴结构化笔记（兼容「编号. 英文 / 中文 /（词汇）」与无编号的「英文行 + 中文行」空行分隔对照两种格式），自动解析为「英文 / 中文 / 词汇」卡片；支持追加 / 修改全文、导航栏快速跳转、**单击词汇项切换重点**（变艳红 `#ff1f1f` + 加粗，词汇项统一 `user-select: none` 避免误选文本；导出 PDF 时对应词组同步标红）、**右键单击复制词汇内容**（`NotePanel.copyVocab`：右键 `mousedown` 先 `preventDefault` 保留正文已有选区；复制词汇后在右键鼠标位置调 `annotationBridge.openBodyAnnotToolbar(x, y)`，若正文 `.reader-body` 内确有选区并换算成功，则同步 `pendingSelection` / `lastSelection`、设 `annotToolbarEnabled` 并在 `{x, y-24}` 显示正文 `AnnotToolbar`，用于对正文选区高亮 / 下划线 / 朗读 / AI；正文无选区时仅复制不变）、**卡片收藏** —— **英文区右键或悬停卡片按 Enter**进入「修改」（单卡片重新录入，编辑态悬停卡片范围再次 Enter 即保存（无需聚焦输入框），沿用原有卡片级右键逻辑；英文行右键只扩展选区并弹批注栏，不再走左键的正文反向选中，避免正文 `<mark>` 重建扰动红线 / 批注锚点；正文全局 `mouseup` 同样忽略右键；编辑态在 textarea 下方仍保留词汇列表且重点词原样红色加粗，前导点变「×」，点整行删除单项并同步 `editText`，取消恢复、保存才落库）；**中文区右键**切换该卡片「收藏」（`.fav-star` 星标显示在卡片左上角，点击星标亦可取消；右键只处理收藏，不触发正文反向选中，切换后清除残留文本选区，避免批注 / 高亮看起来偏移），收藏的是**卡片内容的拷贝**（存 `{english, chinese, vocabItems}`，与卡片在列表中的顺序/索引无关，编辑重排后星标仍正确；**单卡片重新录入保存成功后按旧卡片的「英文 + 中文」匹配删除该卡片对应副本 = 取消收藏**（忽略词汇差异以兼容此前 Backspace 删词），星标熄灭、正文收藏句不再加粗，需重新点星标才收藏；旧版遗留的「孤儿副本」（副本英文能匹配到当前笔记卡片**且中文也变了**）由**后端启动一次性迁移 + 前端 `loadFavorites()` 兜底**自净剔除，仅词汇变化（Backspace 删词 / 纯词汇清理）与英文完全对不上的独立副本均保留），按 `articleId` 持久化到服务端 `articles.note_favorites`（MEDIUMTEXT/JSON 数组，经 `GET/PUT /api/articles/:id/note-favorites` 读写，不改动 `notes` 结构与解析逻辑）、**重点标记持久化在数据库 `articles.marks`**（TEXT/JSON，键 `noteIndex__词汇`；经 `GET /api/articles/:id/marks` 读取、`PUT /api/articles/:id/marks` 覆盖写入）、**集中卡片** — 顶部「收藏」按钮（`toggleMarkedPanel`，warning 实心背景、与「修改」同款，文案 = 收藏数量；点击打开时恢复上次退出前的视图，首次为三栏批注集中）以**弹出式全屏卡片**呈现（`.marked-panel`：`position: fixed; left/top: 0`、宽 `100vw`、高 `100vh` 顶满整个网页，内部滚动），头部「批注 N / 重点 N / 句子 N」三个按钮经 `switchMarkedView` 切换视图（三个视图都用 `v-show` 保留 DOM，切换不丢滚动位置与选中态；三按钮统一样式，激活态均用 `primary`，标题固定宽度避免切换时按钮横向跳动）；**收藏集中视图**（`markedView === 'favorites'`）列出 `favoriteList` 中的内容拷贝（英文 / 中文 / Vocabulary，只读），每张卡片可点 `✕` 取消收藏（调 `removeFavorite` 回写服务端）；每次由顶部按钮打开都把 `markedView` 重置为默认视图。**默认视图：三栏批注集中**（`markedView === 'annotations'`）：`annotationItems` 直接取批注桥的同一份 `annotations`（按 `paragraphIndex → startOffset → createdAt` 排序、`articleId` 兜底过滤），`annotationColumns` 以 `Math.ceil(n / 3)` 按列优先切成三列，按正文顺序「从上到下、从左到右」铺开；每格 `.annot-cell` **只显示被标注的原文** `a.text`，用 `annotClasses / annotStyle` 保留黄色高亮 / 红色下划线。**只读**（标题带「只读」标签）：悬停整行经 `onAnnotCellEnter` 立即在该行下方弹出 `AnnotationCard` 的 `readonly` 模式，仅查看 `note`，禁止点击编辑与 Delete 删除；不走批注桥的 `onAnnotMouseEnter/Leave`（那条链路弹出的是可编辑卡片），故不会回写数据。移出 150ms 收起、鼠标可移入卡片滚动查看，关闭按钮 / Esc（`closeMarkedPanel`）/ 切换视图 / 切换文章都会调 `hideAnnotTip()` 收起。**单单词自动发音**：`onAnnotCellEnter` 用与正文 `onAnnotMouseEnter` 相同的规则（`speakableAnnotWord` 去首尾标点，仅单个英文单词、可带连字符、≤30 字符）延迟 200ms 后经 `useWordTts` 预下载英/美音并自动播英式发音；快速划过时旧请求由 `_annotSpeechSeq` 序号守卫拦截，移出 / 关闭卡片清定时器，组件卸载时 composable 回收 Blob URL。**原重点集中视图**（`markedView === 'vocab'`，切换按钮进入）内容由计算属性 `markedItems` 按笔记顺序汇总 `marked` 中为 true 的项，每项带所属笔记编号（灰色徽章，纯数字）；**只读**：不能在此取消重点（重点的增删仍在原笔记卡片中单击词汇进行）；条目允许选中复制文本；无重点时显示空提示。**右侧边栏**（`.marked-sidebar`，与左侧列表各 `flex: 1 1 0` 平分宽度、独立滚动）直接渲染 `activeNote` 对应的**原笔记卡片**（与笔记列表同结构 `.note-card`：英文 + 中文 + Vocabulary 列表，无编号徽章 / 副标题头部，重点项 `vocab-marked` 红色加粗），只读；`toggleMarkedPanel` 打开时若未选笔记默认显示第一张含重点的卡片，单击左侧重点项经 `selectNote` 在右侧边栏显示其所属笔记卡片并高亮该项（`is-active`）；无重点时不渲染
   三栏布局：左侧 `NotePanel`（笔记）+ 中间 `router-view`（正文）+ 右侧 AI 面板，两块面板常驻展开，无开关（`App.vue` 的 `.article-layout`）
10. **局域网共享** — 同一网络下多设备可同时访问，共享文章和批注数据（无验证码）；并支持手机 APK 扫码同步到手机本地离线只读查看（电脑端选全量覆盖或单文件夹合并，见 `MOBILE_SHARE.md`、`MOBILE_SYNC_ALIGNMENT.md`）
11. **阅读计时器** — 工具栏显示，点击循环切换开始 → 暂停 → 归零
12. **英文单词数统计** — 工具栏实时显示文章单词数（按空白切分）
13. **手动查词卡片** — 默认开启（`useWordLookup.showManualCard` 缺省值 `true`，进入文章页即显示，工具栏「查词」下拉主按钮呈 `primary`）；**开关状态持久化**：与「自动查词」一同存 `localStorage.wordLookupSettings`（`{auto,manual}`），每次 `useWordLookup()` 初始化时读取恢复退出前状态，任一开关变化经 `watch` 自动写回，不再固定默认；Ctrl+Shift+Z **或工具栏「查词」下拉 →「手动查词」项**开关（下拉主按钮 `primary` 高亮反映手动 / 自动任一开启，与 `showManualCard` 双向一致）；显示时**不自动聚焦输入框**（`ManualWordCard` 的 `visible` watch 非 immediate），避免抢占焦点使 T / k / i 等单字母快捷键被 `INPUT` 守卫吞掉。支持输入查词、**右键复制单个词条**（词 + 音标 + 释义，原型词按条独立复制）、**清空**（输入框内右侧常驻 ✕ 按钮，清空输入内容与查询结果，并中断进行中的请求、清联想词）、联想词下拉（超出最大高度可滚动；**默认不高亮**，高亮由鼠标悬停或 ↑/↓ 产生且唯一，鼠标移出浮层即熄灭，高亮项自动滚入可视区）、任意拖动、位置记忆（`localStorage._manual_word_card_pos`）；查词结果自动播放英式发音（受顶部工具栏「工具」抽屉面板内喇叭按钮统一开关控制，自动 / 手动查词共用），音标**仅悬停音标文字本身**切换英式/美式发音（不响应整块音标 div 容器）；卡片打开时正文选中文本自动填入查询（批注卡片 / 手动查词卡片内的选中除外，不抢其复制 / 编辑用途）；**联想层不响应 Esc**（Esc 完全交给文章页全局处理：关其它浮层 / 返回；不会关闭联想层也不会被它拦截），关闭整张卡片须用 Ctrl+Shift+Z 或工具栏「查词」下拉的「手动查词」项
14. **状态恢复** — 刷新/重启后自动回到上次浏览的文件夹或文章页面
15. **浮动批注栏开关已移除，仅右键弹出** — 顶部工具栏不再提供「启用/禁用浮动批注栏」的小箭头（▲/▼）按钮。**选中文本不会自动弹出栏**：`onMouseUp` 中仅当 `e.button === 2`（右键）才把 `annotToolbarVisible` 置 true，左键 mouseup 只记录选区（`pendingSelection`）并收起栏。弹出动作**只来自正文右键**：选中文本（含双击选中）后**鼠标右键单击**即 `preventDefault()` 阻止系统菜单、启用 `annotToolbarEnabled` 并经 `onMouseUp` 在光标处显示浮动批注栏；无选区时 `ArticleReader.onBodyContextMenu` 拦截系统菜单，改为弹出独立的复制工具条（`copy-original-toolbar`）：「P」（该段）按右键所在 `.para-block` 取 `paragraphSegments` 纯文本，「A」（全文）按 `\n` 拼接全部段落原文，中文说明放在按钮 `title`；工具条另有单个「标记已读 / 取消已读」按钮（`toggleParaRead` 切换右键所在段已读态，存服务端 `articles.read_paragraphs`，经 `PUT /api/articles/:id/read-paragraphs` 整体覆盖，乐观更新失败回滚）和「中文翻译 / 隐藏中文」按钮（`toggleParaTrans` 只开关右键所在段下方的 `.para-translation` 中文翻译区，默认折叠；译文 `paraTranslations` computed 从笔记区 `noteSentences` 的 `chinese` 按 `sentenceList` 落点归到对应段、同段多句按正文顺序拼接成一段，无译文显示占位提示），已读段在 `.para-block` 右上角以 `::after` 常态显示绿色「已读」字样（`#3cbf1b`，与左上角「第N段」同款 10px 微软雅黑）；只读手动标记、朗读不自动改。`ArticleReader` 的 `readStats` computed（分母 = `paragraphIsNumbered` 为真的段，即段尾 `.` 行）经 `watch` 以 `readStats` 事件上报 `ArticlePage`（`readStats` ref），再传给 `ArticleToolbar` 在计时徽章右侧以纯文字显示「未读 X/Y」（不可点击，分母与段号同口径）。工具条与有选区时的批注栏互斥，点外部 / Esc / 滚动收起，复制走 Clipboard API 并保留 `execCommand` 降级。`onClearSelection` 仅处理左键（右 `mousedown` 不清除选区），确保右键时选区保留。**允许在已有批注（如红色下划线）之上选中单词再叠加另一种批注**：`onMouseUp` 不再因"选区与已有批注重叠"而隐藏工具栏（否则在下划线短语内右键无法弹出浮动栏来标注单词）；同种类型重叠仍由 `createAnnotation` 拦截（`a.type === type` 时才拒绝），不同类型可自由叠加。浮动批注栏按钮顺序为「黄色高亮 / 红色下划线 / 🔊 朗读选中内容 / AI 解释」；🔊 从 `pendingSelection || lastSelection` 取选区文本，经 `ArticlePage.speakSelectedText()` → `ArticleReader.speakSelection()` 复用本组件 Edge TTS 实例与当前音色调 `POST /api/tts/read` 在线合成播放（上限 3000 字，超长截断提示；通过 `readEpoch` 与正文各朗读模式互斥，不强清选区，失败以 `notifyError` 提示）。
    顶部工具栏已移除内嵌的「高亮/下划线」按钮，批注入口只剩正文右键浮动栏（以及 E/W 快捷键）；`annotToolbarEnabled` 在正文右键后置 `true` 且不再自动复位（直到重新进入文章页），与 `annotToolbarVisible` 共同控制浮动栏显隐。16. **顶部工具栏「工具」抽屉按钮** — 原阅读区左缘的小半圆钮（▶）与悬停展开的左侧按钮组已整体移除，为节省顶部栏空间只保留一个「工具」抽屉按钮（`ArticleToolbar` 左侧区、字号 A−/A+ 之后以分隔线隔开，编辑态隐藏；任一阅读工具开启时按钮 `primary` 高亮），点击以 `el-dropdown`（`trigger="click"`、`:hide-on-click="false"`、`placement="bottom-start"`）展开 3×2 工具面板，内含 6 个图标 + 文字按钮（`.tb-tool`，开启态蓝底）：书签 / 字幕 / 音频 / 自动加线（`ArticlePage.drawMode` 为真时显示）/ 自动发音 / 批注横版，点面板按钮只切换开关不收起面板，点外部或 Esc 关闭；状态实体仍在 `ArticleReader`（`readSubtitleEnabled` / `audioStatusVisible` / `autoRedLine`）与 `useWordTts.autoPronounce`，通过 `ArticleReader.defineExpose` + `ArticlePage` 的 computed / 转发函数桥接到工具栏；红线标记本身永久开启，开启「划词自动添加红线」后划词松手即加线、再划同一处取消，关闭时仍可按 `r` 手动加线，开关状态存 localStorage；朗读音色改在「音频准备情况」面板内点选；书签面板头部第一行显示当前文章所在文件夹名称（`ArticlePage.folderName` → `BookmarksPanel` 的 `folderName` prop，文件夹树未加载时按需 `store.loadFolders()`，长名称省略并带 title），打开面板 / 切换文章时当前文章对应的 `.bookmark-item.active` 自动滚动到列表垂直中央（`BookmarksPanel.centerActiveItem`：`nextTick` 后用 `getBoundingClientRect` 计算 `scrollTop`），便于快速定位；点击书签条目跳转文章后**保持面板打开**（连续浏览同文件夹文章），关闭统一由点击面板以外区域（`BookmarksPanel` overlay `@click.self`）或 ✕ 按钮触发 17. **一键启停脚本** — `scripts/start-all.py` / `scripts/stop-all.py` 按端口幂等拉起/停止全部服务

18. **AI 释义（右侧独立「AI 释义」站点）** — 正文选中文本（`applyExpandedSelection` 自动扩展到词边界）后右键浮动批注栏出现「AI」按钮，点击后结果**显示在右侧 AI 面板独立的「AI 释义」站点**（不再使用浮动卡片；`useAiExplain.js` 统一管理记录，触发时 `App.vue` 自动切到「AI 释义」站点，面板为 `AiExplainPanel.vue`）：向后端 `POST /api/ai/chat`（`mode:'explain'`，SSE 流式）发送「选中内容 + 所在段落全文」，由本机 Ollama 模型 `qwen3:14b` 解释选中内容在语境中的意思（单个英文单词额外给出英/美音标与原型），回答用 `src/utils/markdown.js` 安全渲染 Markdown（标题 / 列表 / 表格 / 代码块 / LaTeX 数学公式等）；每条释义及其追问即一次对话（新的释义算新对话，记录带所属文章 `articleId` / `articleTitle` 快照），会话列表不占固定列：默认收起，点顶部栏左侧图标按钮展开覆盖式抽屉（`LocalChatSidebar.vue`，`:grouped="true"` 二级表：`show-toggle="false"`、隐藏新建 / 帮助按钮；一级为文章标题 + 对话数、可点击折叠，二级为该文章下的释义对话，按更新时间倒序、标题 `解释/总结/句解：选中内容`、悬停删除），点击切换主区显示的释义会话并收起抽屉；每条卡片（`LocalExplainCard.vue`）支持停止、重试、复制、耗时显示、移除与回答后追问（`AiFollowupThread.vue`，`mode:'followup'`，追问挂在所属会话上；卡片文字字号与正文工具栏 A−/A+ 设置同号并实时同步）；会话（含追问）持久化到 `localStorage['aiExplainConversations']`（最多 30 条会话 / 每条 50 条追问，`activeId` 一并保存），刷新 / 切换文章仍保留、不落库，删除会话或点「清空」即清除；正文无选区右键工具条另有「解释本句」（`mode:'sentence'`）与「总结该段」（`mode:'summarize'`），复用同一记录列表。实现细节见 [LOCAL_AI.md](./LOCAL_AI.md)
19. **本地模型聊天面板** — 右侧 AI 面板新增「本地」站点（与元宝 / 豆包 / AI 释义并列），`LocalChatPanel.vue` + `useLocalChat.js` 常驻组件实现多轮对话（`POST /api/ai/chat` `mode:'chat'`，历史消息自动携带最近 20 条 / 总字数 ≤ 12000），输入框与消息列表均支持 Markdown（输入可预览渲染、输出用 `renderMarkdown()` 渲染，均支持 KaTeX 数学公式），带连接状态检测 / 重试 / 停止 / 失败重试 / 清空 / 耗时显示，Enter 发送、Shift+Enter 换行，全局一份会话列表持久化到浏览器 `localStorage['localChatConversations']`（最多 30 个会话 / 每会话 200 条消息，自动标题，支持新建 / 历史切换 / 删除，刷新后保留，不落库）；布局为**左侧可折叠会话栏**（`LocalChatSidebar.vue`：新建对话 + 「最近」列表参考元宝，标题区右侧「圈内问号」帮助按钮 `LocalChatHelpTip.vue` 悬停显示用法提示，原消息区空状态提示文案已移入该浮层）+ 右侧聊天区，消息区**居中定宽列**（最大 760px，提问靠右气泡、回答靠左通栏卡片，输入区同宽居中）；输入框左下侧操作区提供「思考」开关（仅聊天，默认关闭，参考元宝底部开关；开启后 `think:true`、`num_predict` 随输出档位放大（8K 档普通 2048 / 思考 4096，16K 档普通 4096 / 思考 8192），思考过程经独立 `thinking` 事件在可折叠块 `LocalChatThinking.vue` 中展示——思考中展开滚动，完成后收起为「已深度思考（用时 X 秒）」，可点击展开 / 收起，不进入回答正文 / 历史 / localStorage）；输入框左下侧另有「输出」8K / 16K 档位胶囊（`LocalChatCtxSwitch.vue`，默认取 `.env` 的 `OLLAMA_NUM_CTX`，请求体 `numCtx` 传 8192 / 16384，决定单次输出上限）；每条助手回答下方提供线条图标操作栏（复制回答 Markdown 原文 / 重新生成——保留上一条提问替换当前回答，生成中禁用）。详见 [LOCAL_AI.md](./LOCAL_AI.md)

---

## 技术栈

| 层级       | 技术                                                  | 版本  |
| ---------- | ----------------------------------------------------- | ----- |
| 前端框架   | Vue 3 (Composition API + `<script setup>`)            | ^3.5  |
| UI 组件库  | Element Plus（全局注册，中文 locale）                 | ^2.14 |
| 构建工具   | Vite                                                  | ^8.0  |
| 状态管理   | Pinia                                                 | ^3.0  |
| 路由       | Vue Router                                            | ^5.0  |
| 后端框架   | Express                                               | ^5.2  |
| 数据库     | MySQL (mysql2/promise)                                | ^3.22 |
| 代码格式化 | Prettier                                              | 3.8.3 |
| 单元测试   | Vitest + @vue/test-utils + jsdom                      | —     |
| Vite 插件  | @vitejs/plugin-vue, vite-plugin-vue-devtools          | —     |

## 环境要求

| 依赖        | 版本要求                  | 说明                                                                |
| ----------- | ------------------------- | ------------------------------------------------------------------- |
| **Node.js** | `^20.19.0` 或 `>=22.12.0` | 由 `package.json` engines 字段指定，[下载](https://nodejs.org/)     |
| **MySQL**   | **8.0**                   | 当前使用 8.0.46，[下载](https://dev.mysql.com/downloads/installer/) |
| **npm**     | 随 Node.js 自带           | —                                                                   |
| **Git**     | 无硬性要求，推荐 ≥2.x     | 用于版本控制，[下载](https://git-scm.com/)                          |

---

## 目录结构

```
Language-learning/
├── index.html                          # Vite 入口 HTML
├── jsconfig.json                       # 路径别名 @/ → src/
├── package.json                        # 项目依赖与脚本
├── vite.config.js                      # Vite 构建配置 (含代理 + LAN 访问)
├── vitest.config.js                    # 单元测试配置
├── .env                                # 环境变量（数据库配置；需自行新建，已 .gitignore）
├── .gitignore
├── start.bat                           # Windows 一键启动脚本 (前后端)
├── scripts/
│   ├── start-all.py                    # 一键启动：MySQL → 后端 → 前端 → PDF(5057) + 打开浏览器
│   ├── stop-all.py                     # 一键停止：前端 → 后端 → PDF(5057) → MySQL
│   ├── restart-backend.py              # 仅重启后端（3000），改完 server/index.js 用
│   ├── restart-pdf.py                  # 仅重启 PDF 服务（5057），改完 server/*.py 用
│   ├── focus_editor.py                 # 组件检查器跳转后把编辑器窗口置前
│   └── bat/                            # 双击入口（静默启停，无 cmd 黑窗）
│       ├── start-all.bat               # 启动，日志 logs\start-all.log
│       └── stop-all.bat                # 停止（停 MySQL 需管理员），日志 logs\stop-all.log
├── .prettierrc.json                    # Prettier 代码格式化配置
├── README.md
├── markdown/
│   ├── ARCHITECTURE.md                 # 项目架构文档
│   ├── DISK_INTERFACES.md              # 磁盘 / 运行时接口清单 + 逐接口卡片 + 移植执行清单（换机必读）
│   ├── ANNOTATION_MIRROR.md            # 正文 / 笔记英文行批注镜像实现说明
│   ├── PROTOTYPES.md                   # 原型词查词补充（词形还原 / 相似度 / API / 前端 / 人名过滤 / 标注面板）
│   ├── GIT_GUIDE.md                    # Git 使用指南
│   ├── LOCAL_AI.md                     # 本地 AI 接入设计（选中文本问模型，待实现）
│   ├── AI_PROMPTS.md                   # 本地 AI 当前生效提示词原文（各模式 system / user）
│   └── PDF_EXPORT.md                   # PDF 导出 + 集中视图 PNG 导出（reportlab + PyMuPDF）
├── docs/
│   ├── MySQL连接配置说明.md             # 数据库配置文档
│   ├── recycle-bin.md                  # 回收站功能说明
│   ├── python-env.md                   # Python 虚拟环境说明
│   └── migrate-to-new-pc.md            # 换电脑部署指南（整包复制）
├── db/                                 # 数据库 SQL 备份（Git 跟踪）
│   └── language_learning.sql
│
├── public/
│   ├── favicon.ico
│   └── list.png                        # 顶部工具栏「书签」按钮图标
│
├── server/                             # 后端服务
│   ├── db.js                           # MySQL 连接池
│   ├── index.js                        # Express API 服务（核心后端，端口 3000）
│   ├── ai.js                           # 本地 AI 代理（GET /api/ai/status、POST /api/ai/chat SSE 流式 → Ollama 11434）
│   ├── folderBundle.js                 # 文件夹数据包导出/校验/事务导入/音频边车（P0 + P1 + P3，500 MB 前置解析）
│   ├── youdaoParser.js                 # 有道 HTML 解析（音标/释义/翻译，含人名过滤）
│   ├── wordPrototypes.js               # 英文反向原型推断 + 序列相似度排序（移植 YouDaoNew 的 word_prototypes.py / inflection_rules.py）
│   ├── pdf_export.py                   # PDF 导出核心：reportlab 排版 + PyMuPDF 写注释
│   ├── notes_pdf_export.py             # 笔记单独排版成 PDF + 与正文 PDF 合并
│   ├── pdf_service.py                  # PDF / 收藏图片导出服务（FastAPI，端口 5057）
│   ├── favorites_png_export.py         # 集中视图「批注(含 note)→重点→句子」逐页栅格化为 PNG 并打包 ZIP
│   └── tts_synth.py                    # 逐段朗读合成：单进程 asyncio.gather 并发 edge-tts Andrew + WordBoundary，stdin 文本数组 → stdout 多段 base64 音频+词边界
│   └── .tts-cache/                     # 逐段朗读音频磁盘缓存（sha256.json，跨重启/刷新常驻，gitignore 忽略）
│
├── src/                                # 前端源码
│   ├── main.js                         # Vue 应用入口
│   ├── App.vue                         # 根组件（含 CodeGate 验证门）
│   ├── api/
│   │   ├── index.js                    # 所有 API 请求封装（相对路径 /api；导出 request / BASE_URL）
│   │   └── ai.js                       # 本地 AI 接口（fetchAiStatus / chatStream SSE 流式解析）
│   ├── assets/
│   │   ├── base.css                    # 全局 CSS Reset
│   │   └── main.css                    # 导入 base.css
│   ├── router/
│   │   └── index.js                    # Vue Router 路由配置
│   ├── utils/
│   │   ├── selectionText.js            # 选中文本补全 + 正文/笔记匹配高亮 + 收藏句粗体区间投影
│   │   ├── normalizeQuotes.js          # 弯引号 → 直引号统一清洗
│   │   ├── noteParse.js                # 笔记生文本解析 + 英文行到正文定位（笔记面板 / 逐句朗读 / 视频字幕共用）
│   │   ├── subtitleFormats.js          # 字幕 cue → SRT / ASS / LRC / VTT 外挂字幕文本
│   │   ├── folderBundle.js             # 文件夹包 JSZip 打包 / 解包 / 前端预检 / 边车处理（P0 + P1 + P3 + P4）
│   │   ├── feedback.js                 # 统一反馈层：消息提示 / 结果弹窗 / 确认框
│   │   ├── clipboard.js                # copyText()：Clipboard API + execCommand 降级（两个查词卡片右键复制词条共用）
│   │   ├── markdown.js                 # 轻量 Markdown → 安全 HTML（AI 卡片渲染，先抽取公式占位再转义替换，白名单标签；支持 $...$、$$...$$、\(...\)、\[...\] 定界符）
│   │   ├── math.js                     # LaTeX 公式 → HTML（KaTeX renderTex，失败回退转义原文；引入 katex CSS）
│   │   ├── floatingCardPos.js          # computeFloatingPos()：查词卡片（含悬停卡）/ 批注详情卡片 / 原型词选择面板共用的贴边 / 底部一律翻上 / 贴顶定位（贴顶仍保留 placeAbove 箭头朝下；`anchorPad = 约 1.6×字号` 让出锚点整行，避免翻上后卡片底边压住被标注单词）
│   │   ├── numberListening.js          # 数字听力训练题库：A 基础八级数级（million/billion/trillion 按最高数级与低位千/百/十/个自由组合，大数读法 bigIntToWords / 积木 blocksForBigInt）+ B 10–20 位连续号码 + C 26 个字母的 10–20 位连续字母 + 238 个固定积木清单（0–99、整百 1–9、整千 1–99、thousand/million/billion/trillion、26 字母 A–Z；只含整数不含小数）+ 千分位展示与判分归一
│   │   └── __tests__/                  # notePanelReverse.spec.js / selectionText.spec.js
│   ├── stores/
│   │   └── fileExplorer.js             # Pinia 状态管理
│   ├── composables/                    # 可组合函数
│   │   ├── useWordLookup.js            # 单词查询 + 文本选择
│   │   ├── useWordTts.js               # 查词英/美式发音（浏览器 audio 直连有道 dictvoice）
│   │   ├── useReadAloud.js             # 逐段朗读（三音色 currentVoice / Edge TTS /api/tts/read + /batch 并发预取 + 音频 blob 缓存 + 进度驱动高亮）
│   │   ├── useVideoDemo.js             # 全文朗读视频样片原型（复用 TTS 词轴 → Web Audio 拼音轨 → Canvas 双层高亮 + 收藏句粗体 → Mediabunny 编码 MP4 + 独立 WebVTT 双语字幕轨（英上中下））
│   │   ├── useAnnotations.js           # 批注 CRUD + 工具栏/卡片 UI
│   │   ├── useTimer.js                 # 阅读计时器
│   │   ├── useFontSize.js              # 阅读字号设置（模块级单例，localStorage['fontSize'] 12~32 默认 16），正文工具栏与 AI 释义卡片共用
│   │   ├── useRedLine.js                # 标记层状态 / 颜色
│   │   ├── useArticleSearch.js          # 全库文章查找（状态 / 防抖 / 去重 / snippet 高亮 / 新标签页跳转），FileExplorer 与文章页 F 栏共用
│   │   ├── useLocalChat.js              # 本地模型多轮聊天与全局会话列表（localStorage 持久化 / 新建 / 切换 / 删除 / 流式 / 停止 / 重试，右侧 AI 面板「本地」站点用）
│   │   └── useArticleContextMenu.js    # 文章卡右键菜单 / 删除确认通知共享状态
│   ├── views/
│   │   ├── ArticlePage.vue             # 文章阅读/编辑页（编排层：composables + 快捷键 + 面板联动）
│   │   ├── ReviewPage.vue              # 复习页面（挂载 NotePanel reviewMode：直接展示收藏全屏面板）
│   │   ├── VideoDemoPage.vue           # 全文朗读视频样片原型（选文章/参数、进度、预览下载；可勾选烧录画面右侧词汇栏并传重点标记；纯前端生成）
│   │   └── NumberListening.vue         # 数字听力训练页（A 基础数级 + B 10–20 位连续号码 + C 10–20 位连续字母、每轮 20 题开练前一次性加载：积木 /api/tts/blocks 入库 MySQL 本地解码 PCM 保调加速 1.5x + 裁静音后拼成单一 WAV、千分位输入（.→, / +→000）、回车即判分、未答对播完隔 2 秒循环发音、答对自动进下一题与累计统计，不设错题本）
│   └── components/
│       ├── FileExplorer.vue            # 文件管理器主组件
│       ├── FolderTree.vue              # 左侧文件夹树
│       ├── ContentArea.vue             # 主内容区（文件夹+文章网格）
│       ├── ArticleCard.vue             # 文章卡片（收藏 SVG 书签图标 + 复习 📜 按钮，卡片点击与复习按钮均当前标签打开；左侧 4px 色条标示有无笔记：绿 #3cbf1b / 灰 #c9c4ba）+ 右键重命名/移动到文件夹
│       ├── ArticleToolbar.vue          # 顶部工具栏（返回/编辑/字号/计时器/未读/字数/「工具」抽屉按钮（点击展开 6 个阅读工具开关：书签、双语字幕、音频准备情况、划词自动加线、查词后自动发音、批注横版）/查词下拉/「导出」下拉：PDF 导出 + 生成视频新标签打开 /video-demo?article=<id>）
│       ├── ArticleReader.vue           # 文章阅读区（段落/批注标记/收藏句加粗/画布/音频准备查看器（开关按钮在顶部工具栏）/无选区右键原文复制工具条 + 段落已读开关 + 段下中文翻译区开关；向 ArticlePage 暴露阅读工具开关状态与切换方法）
│       ├── AudioStatusPanel.vue        # 音频准备情况查看器（只读查询三音色缓存就绪状态 + 逐段明细 + 一键预热）
│       ├── ArticleEditor.vue           # 文章编辑器（标题+正文输入框）
│       ├── AnnotToolbar.vue            # 浮动批注工具栏（高亮/下划线/🔊 朗读选中内容/AI 解释）
│       ├── LocalExplainCard.vue        # 右侧「AI 释义」站点列表中的单条卡片（解释 / 总结 / 句解，SSE 流式、Markdown + 数学公式渲染、停止/重试/复制/移除、内嵌追问）
│       ├── AiExplainPanel.vue          # 右侧「AI 释义」站点面板（顶栏会话列表按钮 / 清空 / 空状态 + 当前会话的 LocalExplainCard；会话列表为覆盖式抽屉 LocalChatSidebar，按文章分组的二级表，不占固定列；单条删除、整组删除、清空均经 askConfirm 二次确认，确认框 appendTo 右侧 .side-panel 限制在面板内）
│       ├── AiFollowupThread.vue        # AI 卡片内追问（mode:'followup'，多轮问答、`followups` prop 受控，随所属释义会话持久化，不落库）
│       ├── LocalChatPanel.vue          # 右侧 AI 面板「本地」聊天（左会话栏 + 右侧居中定宽消息列：提问靠右气泡 / 回答靠左通栏、Markdown + 数学公式输入预览与输出渲染）
│       ├── LocalChatSidebar.vue        # 通用会话栏（本地聊天：新建对话 + 「最近」列表、当前项高亮、悬停删除、可折叠为窄条；AI 释义：`grouped` 二级表，一级文章可折叠 + 悬停删除整组（`delete-group`），二级对话缩进 + 悬停删除（`delete`））
│       ├── LocalChatThinking.vue       # 本地聊天思考过程折叠块（思考中展开但不自动跟随底部最新输出、输出回答后自动收起，仅展示不入历史/存储）
│       ├── LocalChatActions.vue        # 助手回答底部操作栏（复制 Markdown 原文 / 重新生成，线条图标参考元宝）
│       ├── ArticleDialog.vue           # 新建文章对话框
│       ├── FolderDialog.vue            # 文件夹创建/重命名对话框
│       ├── FolderImportDialog.vue      # 文件夹包导入对话框（P0 + P1 + P3 + P4；ZIP 自动解包 + 双拖拽区 + 统计卡片）
│       ├── ContextMenu.vue             # 右键菜单（含导出/导入入口）
│       ├── WordCard.vue                # 浮动单词查询卡片（选中查词）
│       ├── ManualWordCard.vue          # 手动查词卡片（Ctrl+Shift+Z，含联想词；结果变高时按真实高度整体上移防底部裁切）
│       ├── AnnotationCard.vue          # 浮动批注卡片（与查词卡片共用 computeFloatingPos：底部放不下翻到选区上方，内容变高实时重算）
│       ├── NotePanel.vue               # 结构化笔记面板（解析生文本 → 英文/中文/词汇卡片；收藏句共享给正文/视频加粗；顶部「收藏」右侧「下载图片」由后端落盘）
│       ├── BookmarksPanel.vue         # 书签面板（顶部工具栏书签按钮打开，同文件夹文章导航）
│       ├── CodeGate.vue               # 无 UI 的空组件（挂载即 emit verified 放行）
│       ├── RedLineOverlay.vue              # 红线标记 SVG 覆盖层（选中加线 / 悬停删除）
│       ├── PdfExportButton.vue         # PDF 导出按钮（调 5057 服务，含状态指示灯；按钮在工具栏中隐藏，仅复用其 handleExport 供「导出」下拉调用）
│       ├── icons/                      # SVG 图标（edit.svg / import.svg；手动查词卡片：搜索.svg 查询按钮；复制.svg / 清空.svg 已不再使用；pdf文件.svg PDF 导出按钮）
│       └── __tests__/
│           └── FileExplorer.spec.js    # 组件单元测试
```

---

## 数据流架构

```
用户操作 → Vue组件 → Pinia Store → API层 (fetch) → Vite代理 → Express后端 → MySQL数据库
                                                                    ↓
                                                            有道词典 (服务端代理)

导出链路（独立，不经 Vite 代理；全部落盘，不走浏览器下载）：
ArticleToolbar「导出 PDF」→ PdfExportButton.vue ──直连──> pdf_service.py :5057
                                  ├── pdf_export.py（正文 + 批注）
                                  └── notes_pdf_export.py（笔记 + 重点词汇标红）──PyMuPDF 合并──> save:true → 写 <标题>.pdf
NotePanel.vue ──直连──> pdf_service.py :5057
                                  └── favorites_png_export.py（批注含 note → 重点 → 句子 → 原文）──逐页栅格化──> save:true → 写逐页 PNG（先清 NN_*.png）
VideoDemoPage.vue ──直连──> POST /api/save-export-file（MP4 / 字幕原始字节）──> 写同一目录
                                  三者统一写入 D:\EdgeDownload\外刊内容导出（FILE-09，同名覆盖）
```

**服务端口一览**

| 端口 | 服务         | 说明                                                                       |
| ---- | ------------ | -------------------------------------------------------------------------- |
| 3306 | MySQL80      | 数据库（`datadir` 指向项目内 `mysql-data/`，随项目目录迁移）               |
| 3000 | Express 后端 | `app.listen(PORT)` 未指定 host，监听所有网卡；前端经 Vite 代理 `/api` 转发 |
| 5173 | Vite 前端    | 监听 `0.0.0.0`，局域网可访问                                               |
| 5057 | PDF / 收藏图片导出服务 | FastAPI，仅本机 `127.0.0.1`；前端**直连不经代理**                      |

- **前端**：`localhost:5173` / LAN: `192.168.x.x:5173`（Vite Dev Server，监听 `0.0.0.0`）
- **后端**：`localhost:3000`（Express，通过 Vite 代理转发；未显式绑定 `127.0.0.1`，Node 默认监听所有网卡）
- **前后端通信**：前端使用 `/api` 相对路径，Vite 代理转发至后端
- **PDF / 收藏图片导出**：前端直连 `http://127.0.0.1:5057`（地址统一放在 `src/utils/pdfService.js`，`PdfExportButton.vue` 与 `NotePanel.vue` 共用）。
  因为导出返回的是二进制流且不需要走数据库，没必要绕一层代理；
  服务未启动时按钮显示红灯并提示，不影响其他功能
- **局域网访问**：其他设备通过 `http://<主机IP>:5173` 访问。
  注意 5057 只监听 `127.0.0.1`，**局域网设备无法使用 PDF 导出**（该场景未支持）

---

## 资源释放与内存管理

长时间使用（频繁切文章 / 多次导出 PDF）时，避免监听、异步轮询和大对象在组件卸载后残留：

- `AudioStatusPanel.vue`：`disposed` 标志 + 卸载时 `reqId++` 作废在途请求；停掉 1 秒轮询、`document` click 监听与延迟注册定时器，在途回包不再写状态、也不再拉起下一轮
- `ManualWordCard.vue`：`onUnmounted` 移除 `document` 的 `mousemove` / `mouseup` 拖拽监听（拖拽中关闭卡片 / 切页同样释放）
- `NotePanel.vue`：轻提示统一走 `showTip()`，timer 与 body 节点登记在 `_tipTimers`，`beforeUnmount` 统一清理；词汇右键复制提示复用同一路径，不再单独裸 `setTimeout`
- `FolderImportDialog.vue`：关闭后 `resetIfClosed()` 释放 `bundle` / `audioSidecar` 等大对象；导入请求在途时等 `finally` 再释放，避免误清状态
- `PdfExportButton.vue`：blob URL 与 2 秒 `revoke` 定时器集中登记，`onUnmounted` 立即 `clearTimeout` + `revokeObjectURL`
- `server/index.js`：TTS 合成子进程 `spawn` 失败时先 `clearTimeout(timer)` 再 reject，避免遗留最长约 93s 的 kill 定时器
- 红线标记：不再保留 dataURL 内存快照与 canvas 位图，`strokes` 数组是唯一数据源，SVG 渲染由 `renderedStrokes` computed 驱动；写入队列按文章限制待写快照数（见「红线标记」章节）
- `fileExplorer` store：文章缓存 LRU 上限（见「Pinia Store」章节）

---

## 引号归一化（弯引号 → 直引号）

从 Word / PDF / 网页复制来的英文常带弯引号（`‘ ’ “ ”`）及对应 HTML 实体，与库里已有的直角引号混用会导致搜索、匹配、批注偏移等一系列问题，故统一归一为直角引号。

统一实现：`src/utils/normalizeQuotes.js`

- `normalizeQuotes(text)`：`‘ ’` → `'`、`“ ”` → `"`，并兼容 `&lsquo;` / `&rsquo;` / `&ldquo;` / `&rdquo;` 及 `&#8216;` 等 HTML 实体；`null` / `undefined` → `''`。

**三处都要调用**，保证「库里库外一致」：① 输入侧（落库前清洗）、② 输出侧（展示 / 复制前清洗，库里已干净时幂等）、③ 已入库（加载后若仍含弯引号，清洗并静默回写，完成一次性迁移）。

| 数据                       | 输入侧                                             | 输出侧                                    | 已入库回写             |
| -------------------------- | -------------------------------------------------- | ----------------------------------------- | ---------------------- |
| 文章正文 `content`         | `ArticlePage`（编辑保存）、`ArticleDialog`（新建） | `ArticlePage.paragraphs`（展示）          | ✅ `ArticlePage` watch |
| 笔记 `notes`、重点 `marks` | `NotePanel`（保存 / 复制词汇）                     | `NotePanel`（展示、`highlight` 搜索高亮） | ✅ 加载后静默回写      |
| 批注 `note`                | `useAnnotations`（创建 / 编辑保存）                | 随批注卡片展示                            | ✅ 加载后静默回写      |

> ⚠️ PDF 导出是例外：`PdfExportButton.vue` 直接把原始 `article.content` 发给 5057，未做引号归一；
> `pdf_export.py` 的 `_normalize_text()` 只替换特殊连字符。如需归一应在前端按钮或 `pdf_service.py` 补上。

`NotePanel` 曾自带一份只处理 `’` 的本地实现，导致笔记里的 `“ ”` 不被归一；现已统一委托 `src/utils/normalizeQuotes.js`，避免多处实现不一致。

**匹配归一化** `normKey()`（`ArticlePage` / `NotePanel`）：仅用于「文本匹配」时忽略大小写与弯 / 直角引号差异。
单双引号都要归一（`[‘’]` → `'`、`[“”]` → `"`），且必须是**等长 1:1 替换**，否则字符偏移量会对不上。

`src/utils/noteParse.js` 统一了 `splitRawBlocks` / `parseNoteCards` / `normKey` / `findTextInParagraphs`：`NotePanel.parseRaw`、`ArticlePage` 批注桥定位与视频样片的独立双语字幕共用同一套「笔记英文行 → 正文位置」规则。视频字幕按「段号 + 段内字符区间重叠最多」把朗读句映射到笔记卡片英文行 + 中文行（两行，英上中下），写入 MP4 独立 WebVTT 轨（不烧录进像素），详见 `markdown/VIDEO_DEMO.md`。

---

## 数据库表结构

### `folders` 表

| 字段         | 类型         | 说明                                |
| ------------ | ------------ | ----------------------------------- |
| `id`         | VARCHAR(64)  | 主键，UUID                          |
| `name`       | VARCHAR(255) | 文件夹名称                          |
| `parent_id`  | VARCHAR(64)  | 父文件夹 ID（NULL 表示根目录）      |
| `deleted_at` | TIMESTAMP    | NULL 表示正常，非空表示已移入回收站 |
| `created_at` | TIMESTAMP    | 创建时间                            |

> **无自引用外键**：`parent_id` 不指向 `folders.id`，子目录的递归处理全部由应用代码完成
> （`collectDescendantIds()` 等）。

### `articles` 表

| 字段             | 类型         | 说明                                                                                                                                                                              |
| ---------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | VARCHAR(64)  | 主键，UUID                                                                                                                                                                        |
| `title`          | VARCHAR(500) | 文章标题                                                                                                                                                                          |
| `content`        | TEXT         | 文章正文                                                                                                                                                                          |
| `folder_id`      | VARCHAR(64)  | 所属文件夹 ID                                                                                                                                                                     |
| `type`           | VARCHAR(32)  | 文章类型（预留，普通文章为空串；由启动 IIFE 补列，当前 SQL 备份未含）                                                                                                             |
| `notes`          | MEDIUMTEXT   | 笔记生文本（用户粘贴，原样存储，前端解析展示；SQL 备份已含；旧库 `TEXT` 由启动 IIFE 自动升级）                                                                                    |
| `marks`          | TEXT         | 重点词汇标记（JSON 文本，键 `noteIndex__词汇`，值 `true`；由 `GET/PUT /api/articles/:id/marks` 读写；由启动 IIFE 补列，当前 SQL 备份未含）                                        |
| `note_favorites` | MEDIUMTEXT   | 笔记卡片收藏（JSON 数组，元素为被收藏卡片内容的拷贝 `{english, chinese, vocabItems}`，与卡片顺序/索引无关；由 `GET/PUT /api/articles/:id/note-favorites` 读写；由启动 IIFE 补列） |
| `read_paragraphs`| MEDIUMTEXT   | 正文段落已读标记（JSON 数组，元素为段下标；由 `GET/PUT /api/articles/:id/read-paragraphs` 读写；由启动 IIFE 补列；文件夹包导入导出同步）                                          |
| `deleted_at`     | TIMESTAMP    | NULL 表示正常，非空表示已移入回收站（SQL 备份已含）                                                                                                                               |
| `created_at`     | TIMESTAMP    | 创建时间                                                                                                                                                                          |

> **列补齐方式**：后端**模块加载时的启动 IIFE**（`server/index.js` 顶部）用 `ALTER TABLE ... ADD COLUMN`
> 幂等补齐 `notes` / `marks` / `note_favorites` / `read_paragraphs` / `type` / `content` 六列（异常静默忽略），`deleted_at` 由 `POST /api/init` 补齐。
> 同一 IIFE 末尾还有**一次性迁移**：扫描全库 `articles`，把「收藏副本英文能匹配到当前笔记卡片（忽略大小写 / 引号），且中文也变了」的历史孤儿副本剔除并回写
> （旧版重新录入未同步副本遗留；与「重新录入即取消收藏」口径一致；**仅词汇变化**——Backspace 删词 / 纯词汇清理——与英文完全对不上的独立副本均保留，避免删词后刷新丢失收藏）。
> 解析 / 归一化函数在后端内联（与前端 `src/utils/noteParse.js`、`NotePanel.noteSignature` 等价——前端模块无扩展名导入无法在 Node 直接解析）。
> 前端 `NotePanel.loadFavorites()` 加载时也有同样的兜底自净，覆盖迁移后新产生的数据；刷新页面后生效。
> 当前 `db/language_learning.sql` 备份的建表只含 7 列（无 `type` / `marks`），**不是字段级完整备份**。
> ⚠️ 表不存在时先启动后端无效（ALTER 全部失败且被忽略）：新环境须先 `/api/init` 建表或导入 SQL 备份，
> **再重启一次后端**完成补列。
> `folder_id` 同样**无外键**，删除/恢复/永久删除文件夹均由应用代码手工处理。

### `annotations` 表

| 字段              | 类型        | 说明                                                                       |
| ----------------- | ----------- | -------------------------------------------------------------------------- |
| `id`              | VARCHAR(64) | 主键，UUID                                                                 |
| `article_id`      | VARCHAR(64) | 所属文章 ID（外键，级联删除）                                              |
| `paragraph_index` | INT         | 段落索引                                                                   |
| `start_offset`    | INT         | 批注起始偏移                                                               |
| `end_offset`      | INT         | 批注结束偏移                                                               |
| `text`            | TEXT        | 被标注的文本                                                               |
| `type`            | VARCHAR(20) | 批注类型（`highlight` / `underline`；`sentence` 为历史遗留，前端不再产生） |
| `color`           | VARCHAR(20) | 颜色（`#FFEB3B` / `#e74c3c`）                                              |
| `note`            | TEXT        | 注释内容                                                                   |
| `created_at`      | TIMESTAMP   | 创建时间                                                                   |

### `favorites` 表

| 字段         | 类型        | 说明                            |
| ------------ | ----------- | ------------------------------- |
| `article_id` | VARCHAR(64) | 主键，文章 ID（外键，级联删除） |
| `created_at` | TIMESTAMP   | 创建时间                        |

### `canvas_strokes` 表

| 字段           | 类型        | 说明                     |
| -------------- | ----------- | ------------------------ |
| `article_id`   | VARCHAR(64) | 主键，文章 ID            |
| `strokes_data` | JSON        | 笔迹数据（画笔笔迹数组） |
| `updated_at`   | TIMESTAMP   | 最后更新时间（自动更新） |

> **无外键**：建表后会执行 `ALTER TABLE canvas_strokes DROP FOREIGN KEY canvas_strokes_ibfk_1`
> 主动移除历史外键。故 `DELETE /api/articles/:id` 与文件夹「永久删除」（`forceDeleteFolder()`，位于 `server/folderDelete.js`）
> 都会**先手工 `DELETE FROM canvas_strokes WHERE article_id IN (...)`** 再删文章，不留孤儿笔迹。

### `tts_audio_blocks` 表

| 字段         | 类型         | 说明                                                                        |
| ------------ | ------------ | --------------------------------------------------------------------------- |
| `key`        | VARCHAR(64)  | 主键，`readTtsKey(text, voice, rate)` = sha256(`text\0voice\0rate`)           |
| `text`       | VARCHAR(500) | 积木英文文本（如 `forty-seven`、`forty-seven thousand`、`million`）          |
| `voice`      | VARCHAR(64)  | Edge TTS 音色 ShortName                                                      |
| `rate`       | VARCHAR(20)  | 语速（默认 `+0%`）                                                           |
| `audio`      | MEDIUMBLOB   | mp3 二进制（比 base64 省约 25%）                                             |
| `words`      | JSON         | WordBoundary 词时间戳（与主朗读缓存结构一致）                               |
| `created_at` | TIMESTAMP    | 入库时间                                                                    |

> 由 `ensureBlocksTable()` 在后端启动 IIFE 与 `POST /api/init` 幂等建表；`POST /api/tts/blocks` 负责读写入库。
> 入库后**不属于**文章段落，不受 `cleanupUnusedTtsCache()` / `collectLiveTtsKeys()` 清理，刷新页面与重启后端都直接复用。

---

## 后端 API 接口

基础地址：`/api`（通过 Vite 代理转发至 `http://localhost:3000`）

### 系统

| 方法 | 路径      | 说明                                                                                                  |
| ---- | --------- | ----------------------------------------------------------------------------------------------------- |
| POST | `/init`   | 初始化数据库建表（folders / articles / annotations / favorites / canvas_strokes / tts_audio_blocks）+ 补 `deleted_at` 列 |
| GET  | `/health` | 健康检查（执行 `SELECT 1`）                                                                           |

### 本地 AI（Ollama 流式代理，详见 `LOCAL_AI.md`，提示词原文见 `AI_PROMPTS.md`）

| 方法 | 路径 | 说明 |
| ---- | ---- | ---- |
| GET | `/ai/status` | 探测 Ollama `/api/tags`，返回 `{available, model, modelExists, models, numCtx}`（始终 200；`numCtx` 为 `.env` 的 `OLLAMA_NUM_CTX` 默认档位） |
| POST | `/ai/chat` | 代理 Ollama `/api/chat`（`stream:true`, `think` 仅 chat 模式按请求 `think:true` 开启、其它模式 `false`, `keep_alive: OLLAMA_KEEP_ALIVE`, `num_ctx` 取请求合法 `numCtx`（8192 / 16384）否则 `OLLAMA_NUM_CTX`（缺省 8192）, `num_predict` 随档位：8K 档 2048（思考 4096）、16K 档 4096（思考 8192））为 SSE：`delta` / `thinking` / `done` / `error`（`thinking` 仅 chat 开启思考时出现）；单任务锁（忙时 429）、浏览器断开即 abort 上游、空闲 120s 超时；body `{mode: explain\|translate\|custom\|chat\|summarize\|sentence\|followup, text?, instruction?, context?:{paragraphText, paragraphIndex?}, think?, numCtx?, answer?, messages?}`，`chat` 模式与 `followup` 追问模式传 `messages: [{role:'user'\|'assistant', content}]`（多条多轮，保留最近 20 条 / 总字数 ≤ 12000；`followup` 另需 `answer` 原回答，截断 6000 字，后端把原文 + 原回答拼入首条 user 消息）；`sentence` 模式 `text` 为当前悬停句、`context.paragraphText` 为整段原文，按知识点筛选与最大范围覆盖原则解释悬停句；模型由 `.env` 的 `OLLAMA_MODEL`（默认 `qwen3:14b`）与 `OLLAMA_BASE_URL`（默认 `http://127.0.0.1:11434`）控制 |

### 文件夹（含回收站）

| 方法   | 路径                   | 说明                                           |
| ------ | ---------------------- | ---------------------------------------------- |
| GET    | `/folders`             | 获取所有正常文件夹（`deleted_at IS NULL`）     |
| POST   | `/folders`             | 创建文件夹 `{ name, parentId }`                |
| PUT    | `/folders/:id`         | 重命名文件夹 `{ name }`                        |
| DELETE | `/folders/:id`         | 移入回收站（软删除文件夹及其所有文章）         |
| GET    | `/trash`               | 获取回收站所有已删除文件夹和文章               |
| POST   | `/folders/:id/restore` | 从回收站恢复文件夹及其所有子文件和文章         |
| DELETE | `/folders/:id/force`   | 从回收站永久删除（含文章、批注、收藏，不可逆） |

> 删除族路由已抽到 `server/folderDelete.js`：三个操作均在单事务内完成、后端有 root 防护、递归有环检测、永久删先清笔迹；交互策略（确认弹窗 / 成功提示）、能力边界（无批量 / 清空 / 快捷键、文章为硬删除）与 TTS 缓存四个清理触发点详见 `docs/recycle-bin.md`。

### 文件夹数据包（P0 + P1 + P3 + P4，详见 `FOLDER_IMPORT_EXPORT.md`）

| 方法 | 路径                       | 说明                                                                                                                                                                                                |
| ---- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET  | `/folders/:id/export`      | 返回纯 JSON bundle（`:id` 可为 `root`）；含 `folders` + `articles`（含 `notes/marks/type`） + `annotations` / `favorites` / `canvasStrokes`，过滤 `deleted_at`；前端把它作为 ZIP 内的主包      |
| POST | `/folders/import/validate` | dry-run 校验（白名单字段、引用完整性、批注偏移与类型、环检测、条数上限），不写库；摘要返回六类数据计数                                                                                              |
| POST | `/folders/import`          | 单事务导入；固定 `create-new`、ID 全量重生成；body 可含 `audioSidecar`（ZIP 路径），提交成功后才写音频；路由自带 `express.json({limit:'500mb'})` 且**注册在全局 2 MB 解析之前**               |
| POST | `/folders/export-audio`    | 按主包 `exportedAt` / `source` / `audioManifest` 只读磁盘生成 `.llaudio.json` 边车文本；自带 500 MB 解析，超限返回 413                                                                             |
| POST | `/tts/import-sidecar`      | 独立导入音频；`validateAudioSidecarForImport` 用当前库 live keys 作白名单，`writeAudioSidecar` 原子写盘；自带 500 MB 解析                                                                          |

导出 / 导入数据流：

```
右键 → FileExplorer.vue → src/utils/folderBundle.js
     → GET /api/folders/:id/export 取主包 JSON 文本
     → 含音频时：POST /api/folders/export-audio → .llaudio.json 边车文本（key 白名单来自 audioManifest）
     → JSZip 打成单个 .llfolder.zip（无音频时包内仅主包）→ Blob 下载

选包 → FolderImportDialog.vue
     → .llfolder.zip：JSZip 解包出主包 + 可选边车；.llfolder.json：直接作为主包
     → POST /folders/import/validate（摘要）
     → POST /folders/import → validateBundle → importBundle（单事务）
     → 提交成功后写音频缓存；刷新目录树与文章列表
     → 独立 JSON 音频仍可：拖入 .llaudio.json → POST /tts/import-sidecar → 原子写盘
```

`canvas_strokes` 无外键，必须显式按映射后的 `articleId` 插入，避免孤儿行；`articles.content` 逐字写入，不做引号归一，否则批注偏移三元组会错位。导出 / 导入结果统一走 `src/utils/feedback.js` 的 `showResult` 统计卡片弹窗，失败走 `notifyError`；导出卡片含 ZIP 内文件清单、六类数据 + 就绪音频段数 / 音频体积 / 未缓存段数，ZIP 路径导入卡片含音频写入 / 失败数。

### 手机离线同步（详见 `MOBILE_SHARE.md`）

| 方法 | 路径 | 说明 |
| ---- | ---- | ---- |
| GET | `/api/mobile/lan-info` | 探测本机局域网 IPv4 列表（供电脑端生成二维码） |
| GET | `/api/mobile/sync` | 读 `?folderId=`（缺省 `root`）、`?articleId=`、`?audio=1`（可选，默认不含音频）：勾选音频时 `buildExport(pool,folderId,[Andrew],articleId)` + `buildAudioSidecar()` 打 `bundle.json` + Andrew 单音色 `audio.json`；默认传 `voices=[]` 只打 `bundle.json`（更小更快）。JSZip 打成 `llsync.zip` 流式返回，带 `X-Sync-Audio`/`X-Sync-Scope`/`X-Sync-Folder-Id`/`X-Sync-Article-Id`/`X-Sync-Counts` 头；后端仍只监听 `127.0.0.1:3000`，手机经 Vite 5173 的 `/api` 代理访问 |
| POST | `/api/mobile/upload-edits` | 手机 → 电脑回传（仅 `scope=article` 单篇或 `scope=folder` 单文件夹，不含全量）：body `{scope, articleId?, folderId?, edits:[{articleId, favoriteAdd, favoriteDel, marks}]}`；校验范围后逐篇 `FOR UPDATE` 读现有 `note_favorites` / `marks`，按 `noteSignature` 增量叠加（收藏按内容签名去重、取消按签名移除、`marks` 的 `true` 置标 / falsy 删键），事务写回；不整体覆盖电脑端其它编辑 |
| POST | `/api/mobile/build-apk` | 桌面预览页「同步到 APK」：`npm run build:mobile` → 覆盖 `APK_DIR/app/src/main/assets/mobile/` → 递增 APK `app/build.gradle.kts` 版本号（`versionCode` +1、`versionName` 三段 20 进制，对齐 `build_mobile_apk.py`）→ `gradlew assembleDebug`；路径可由 `MOBILE_APK_DIR`/`ANDROID_JBR` 覆盖，并发加锁、单步超时 300s |

同步链路：电脑端 `MobileSyncDialog.vue` 选范围并勾选「同步音频」（默认关闭）生成二维码（全量 `http://<LAN_IP>:5173/api/mobile/sync?token=<token>`，单文件夹带 `&folderId=<id>`，单篇带 `&articleId=<id>`，勾选音频追加 `&audio=1`；token 为后端进程级随机值由 `/api/mobile/lan-info` 返回，重启即失效；桌面预览页始终带 `audio=1` 并先取 token）→ 手机 APK（`D:\AndroidSdk\LanguageLearningAPK`，`parseSyncUrl()` 仅接受私网 http + 精确路径 + token，扫码 + OkHttp 下载（1 GB 上限）+ 校验 + 原子解压到 `filesDir/sync/`，`audio.json` 可选，下载/解压均限 1 GB；`/api/mobile/sync` 与 `/api/mobile/upload-edits` 经 `requireMobileToken` 校验私网 Origin + token）→ `WebViewAssetLoader` 同源加载 `assets/mobile/` 的 Vue H5（`mobile/` 工程）→ `mobile/src/data.js` 每次只读 `/data/bundle.json`（约 4 MB），用包签名（exportedAt|folderId|counts.articles|counts.audioFiles）判断有无新同步：签名未变直接读 IndexedDB 分层数据（`meta`/`bundle`/`audio`/`edits`，不碰 194 MB 的 `audio.json`），签名变化才尝试读 `audio.json`——有音频包则按 key 拆进 IndexedDB 并按需 `mergeFolderSnapshot()` 合并，最后调 `NativeBridge.removeAudioFile()` 删磁盘 `audio.json` 不留双份；无音频包则跳过 `syncAudioStore()`、保留 IndexedDB 已缓存音频仅更新 `bundle`/`meta` → 离线只读查看。朗读 `getAudio(key)` 按段取音频，按 `readTtsKey(normalizeTtsText(段落文本), 'en-US-AndrewNeural', '+0%')` 匹配，与段落索引无关；阅读偏好存手机 localStorage，不随同步包走。**音频除同步包外还可手机端按文章在线并发合成**：阅读页右上角常驻音频按钮打开「音频准备情况」面板（`showAudioPanel` / `getArticleAudioStatus()` 逐段查就绪状态、进度条、逐段明细，下载中在途段经 `onActive` 以橙色 `#faad14` 标「准备中」，参考网页 `AudioStatusPanel.vue` 但仅 Andrew 单音色），面板内「下载音频」触发 `downloadCurrentAudio()` → `mobile/src/edgeTtsClient.js` 的 `downloadArticleAudio()`，以 6 路并发（`TTS_CONCURRENCY`）联网调 `NativeBridge.synthEdgeTts()`（APK `MainActivity.kt` OkHttp WebSocket 代发微软 Edge TTS 公开接口，无需密钥；鉴权 token 由 `mobile/src/edgeTtsToken.js` 的 `generateSecMsGecV2()` 生成 v2 `Sec-MS-GEC`，移植自 Python `edge_tts/drm.py` 并用测试向量校验；APK 解析二进制音频帧与 `audio.metadata` 的 WordBoundary 回调 `window.__ttsSynthCb`（前端兼容对象/JSON 字符串回调，非 JSON 文本作错误透传）），按同一 `readTtsKey` 经 `putAudio()` 写入 IndexedDB `audio` store，已缓存段跳过、单段失败不中断其余段并汇总失败数、下载中可按「停止下载」中止、离线可播；需装含 `synthEdgeTts` Bridge 的新版 APK 且手机联网可访问 `speech.platform.bing.com`。选中查词（`mobile/src/lookup.js`）例外需手机联网：阅读页常驻可拖拽的「查词」悬浮按钮（`.lookup-tool` 放大镜按钮，`z-index: 2000` 高于全部弹层与 Toast；坐标由 `lookupToolPos` 决定，首次默认右下角，拖拽超过 `LOOKUP_DRAG_THRESHOLD`=6px 后保存 `localStorage.mobileLookupToolPos`），不随选区移动也不收起，触摸/鼠标事件 `.stop` 不干扰原生选词与选择柄拖动；长按选中正文英文、松手（手离开屏幕）且选区稳定后由 `commitReaderSelection()` 仅缓存选中的词（`lookupTool`），**不自动弹查词卡**，点查词按钮才弹卡，用户可从容拖动原生选择柄调整选区（`scheduleReaderSelection()` 有 `isTouching || isMouseDown` 守卫，手指仍按着 / 鼠标未松开时绝不排程，由 `touchend`/`touchcancel`/`mouseup` 触发、`selectionchange` 在已松手时兜底防原生选择柄吞掉事件；松手后选区需稳定 `SELECTION_SETTLE_MS`=900ms 才提交选中词，拖柄期间 `selectionchange` 不断重置计时器并清缓存，避免刚选中还没来得及拖就定下词；并用 1s 时间窗忽略触屏松手后浏览器合成的 `mousedown`/`mouseup` 避免打断待提交计时；触碰 / 选区变化 / 滚动 / 切标签 / 退出阅读页清选中词缓存，但按钮本身始终常驻）。取词复用网页同一套选区补全算法（`src/utils/selectionText.js:14` `expandedSelectionRange()` / `:83` `getExpandedSelectionText()`，经 `@shared` 引入：仅当边界落在单词内部才按空白或连字符/破折号 `- – —` 补全到词首/词尾，已在词首/词尾不扩展，再裁掉首尾标点取整段文本；只读不改选区保留原生选择柄；与网页 `useAnnotations.onMouseUp` 同源，区别仅在鼠标 `mouseup` 换成手松开屏幕）。APK 原生壳保持原生 `WebView` 与原生选词工具栏、选区高亮与拖动选择柄（不再禁用原生工具栏：覆写 `startActionMode` 返回 `null` 或清空菜单都会导致 WebView 判定 ActionMode 启动失败并立即清除选区，表现为「选中后马上取消」），H5 查词按钮常驻且可拖到任意位置，不会挡住原生工具栏；点查词按钮 `onLookupToolClick()` 有选中则按当前选区重新取词（回退到缓存的词）后弹底部卡片，无选中则打开手动查词卡并聚焦输入框，经 `NativeBridge.fetchYoudao()` 由 APK OkHttp 代发 `dict.youdao.com` 请求绕 CORS，H5 复用 `server/youdaoParser.js` + `server/wordPrototypes.js` 展示英/美音标（点音标直连有道 dictvoice 发音，对齐网页）/释义/原型词/联想词（可手动改词，联想词出现时收起下方释义）；查词无条件执行，与笔记互不干涉。底部「笔记」按钮改作正文点句开关（`noteMode`，存 `localStorage.mobileNoteMode`），开启后点正文句子（含红线/无批注片段，`noteAnchors` 定位）弹对应笔记卡片，关闭时点有批注文字仍弹批注详情，不再有独立笔记页。「收藏」页「批注」标签对齐网页收藏批注：改双栏（网页三栏）、只显示带高亮/下划线的被标注原文（`annotClasses`/`annotStyle` 同网页口径，黄色高亮 `#fff593`），中文注释点击复用正文批注详情弹层弹出。笔记卡片弹层顶部收藏星标（☆/★）按网页 `{english, chinese, vocabItems}` 内容拷贝口径收藏 / 取消收藏，词汇条双击切换 `marks` 重点标记（样式与网页 `.vocab-marked` 一致），二者与同步包基线叠加显示并写入本机 IndexedDB `edits` store，暂不回写电脑。

> **边界提示（勿与桌面网页弄混）**：桌面网页（`src/`，Element Plus、可编辑、实时调 `/api/*`）与手机页面（`mobile/src/`，纯自研轻量 Vue、正文只读、只解本地同步包；笔记卡片收藏与词汇双击重点存本机 `edits` 增量并可按单篇 / 单文件夹回传电脑）是**两套独立界面与代码**，仅共用纯逻辑 `src/utils/noteParse.js`、`src/utils/articleSort.js`、`src/utils/numberListening.js`（手机数字听力复用题库 / 固定积木清单 / 千分位与判分）及查词纯函数 `server/youdaoParser.js`、`server/wordPrototypes.js`；手机页面不调用任何业务 CRUD 接口（选中查词走 APK Bridge 直连有道，不经电脑后端；仅手机 → 电脑回传收藏/重点时经 `NativeBridge.postJson()` 调 `POST /api/mobile/upload-edits`）。**手机端另自带「数字听力训练」独立页**（`mobile/src/components/NumberListening.vue` + `composables/useNumberRound.js` / `useNumberAudio.js` / `useNumberKeypad.js` / `useBlockAudio.js` + `components/NumberQuestion.vue` / `NumberSetup.vue` / `NumberKeypad.vue`，首页 topbar `🔢` 按钮进入，`view` 取值为 `'number'`）：复用 `@shared/numberListening.js` 的 A/B/C 题库与 238 个固定积木清单，经 `downloadArticleAudio(AUDIO_BLOCKS, …)` 6 路并发调 `NativeBridge.synthEdgeTts()` 合成 Andrew 单音色积木写入 IndexedDB `audio` store（`readTtsKey` 寻址），与阅读音频共用缓存；本地解码 PCM 保调加速 1.5x + 裁静音拼成单一 WAV 播放，千分位输入、显示原文 / 隐藏原文、输入满位数自动判分（回车与判分按钮仍可提前判分）、未答对播完隔 2 秒循环并清空输入，不联网也可练（首次需联网或已缓存积木），返回分级：答题 / 准备 / 结算页 → 数字听力主页面 → App 首页（顶栏 ← 与系统返回共用 `handleBack()`，经 `ref` 由 `App.vue` `goBack()` 调用），UI 与交互对齐桌面 `src/views/NumberListening.vue`（手机端不做统计；题目输入改用前端自定义键盘：数字 3×4 板带 `+000`/`清`、字母 QWERTY 三行板 + `⌫` + 「判分 ↵」按钮，输入框 `inputmode="none"` 不再使用，答案区改为不可聚焦展示元素（无 `<input>`）彻底不拉起系统输入法；物理键盘由全局 `keydown` 接管），无音色/语速切换。手机 H5 已按职责全面组件化：`mobile/src/App.vue` 仅 96 行做 view 路由与全局 APK 回调，界面拆到 `mobile/src/components/`（21 个组件）、共享状态与逻辑拆到 `mobile/src/composables/`（18 个模块）、样式拆到 `mobile/src/styles/`（5 个区域文件由 `style.css` 按原顺序汇总），单文件均 ≤ 231 行。桌面 `/mobile-preview` 预览页挂载的是 `mobile/src/App.vue`（手机页面那套），不是桌面网页；改 `mobile/src/` 只影响手机页面与预览页，不影响桌面网页。三套界面、两套构建、两套 localStorage 的详细边界与功能对照见 `MOBILE_SHARE.md §0 / §5.3`。

### 文章

| 方法   | 路径                           | 说明                                                                                               |
| ------ | ------------------------------ | -------------------------------------------------------------------------------------------------- |
| GET    | `/article/:id`                 | 获取单篇文章（含 `notes / type`）                                                                  |
| GET    | `/articles/:folderId`          | 获取文件夹下所有文章（前端再按标题页码 / 前导数值排序）；仅返回 `hasNotes` 布尔（`notes` 非空），不返回 `notes` 全文，供文章卡片左侧色条标示有无笔记 |
| GET    | `/articles/search?q=xxx`       | 全库查找：标题 / 正文模糊匹配（`LIKE`，排除回收站），返回 `{id,title,folderId,matchInTitle,snippet,snippetHitStart,snippetHitEnd}`（标题命中优先，最多 100 篇；snippet 为首个命中段落的前后缩略，hitStart/End 为命中词在 snippet 中的下标供前端 `<mark>` 高亮）；须注册在 `/:folderId` 路由之前 |
| POST   | `/articles`                    | 创建文章 `{ title, folderId, content?, type? }`；根目录被拒                                        |
| PUT    | `/articles/:id`                | 更新文章（部分更新 `{ title?, content?, folderId?, type? }`）                                      |
| GET    | `/articles/:id/notes`          | 读取笔记生文本                                                                                     |
| PUT    | `/articles/:id/notes`          | 保存笔记生文本（`{ notes }`，原样存储不做解析；请求体上限 2 MB，`express.json({ limit: '2mb' })`） |
| GET    | `/articles/:id/marks`          | 获取重点标记（返回反序列化后的 JSON 对象）                                                         |
| PUT    | `/articles/:id/marks`          | 保存重点标记（body `{ marks }`，整体覆盖）                                                         |
| GET    | `/articles/:id/note-favorites` | 获取笔记卡片收藏（返回反序列化后的 JSON 数组，元素为内容拷贝 `{english, chinese, vocabItems}`）    |
| PUT    | `/articles/:id/note-favorites` | 保存笔记卡片收藏（body `{ favorites }`，整体覆盖）                                                 |
| GET    | `/articles/:id/read-paragraphs`| 获取正文段落已读标记（返回反序列化后的段下标数组）                                                  |
| PUT    | `/articles/:id/read-paragraphs`| 保存正文段落已读标记（body `{ paragraphs }`，整体覆盖，过滤非整数 / 负数下标）                       |
| DELETE | `/articles/:id`                | **硬删除**文章（先手动删 `canvas_strokes`，再删文章；批注/收藏靠外键级联）                         |

### 批注

| 方法   | 路径                      | 说明                                                         |
| ------ | ------------------------- | ------------------------------------------------------------ |
| GET    | `/annotations/:articleId` | 获取文章的所有批注                                           |
| POST   | `/annotations`            | 创建批注（类型 `highlight` / `underline`，颜色固定，含注释） |
| PUT    | `/annotations/:id`        | 更新批注的注释内容 `{ note }`                                |
| DELETE | `/annotations/:id`        | 删除批注                                                     |

### 收藏

| 方法 | 路径                    | 说明                                                           |
| ---- | ----------------------- | -------------------------------------------------------------- |
| GET  | `/favorites`            | 获取所有已收藏文章 ID 列表                                     |
| POST | `/favorites/:articleId` | 切换收藏状态（有则删除，无则添加），返回 `{ favorited: bool }` |

### 画布笔迹

| 方法 | 路径                         | 说明                                   |
| ---- | ---------------------------- | -------------------------------------- |
| GET  | `/canvas-strokes/:articleId` | 获取文章画布笔迹（数组）               |
| POST | `/canvas-strokes/:articleId` | 保存/覆盖画布笔迹 `{ strokes: [...] }` |

> 表不存在时自动创建，无需手动初始化。

### 单词查询

| 方法 | 路径                        | 说明                                                           |
| ---- | --------------------------- | -------------------------------------------------------------- |
| GET  | `/lookup?word=hello`        | 查询单词释义（有道词典）                                       |
| GET  | `/suggest?q=word`           | 有道联想词建议                                                 |
| GET  | `/tts?word=hello&accent=uk` | 旧客户端兼容端点（仍代理有道 dictvoice 并缓存；当前前端单词发音已浏览器直连） |

### Python 脚本（已移除）

原 `POST /api/run-python` 接口、`PYTHON_SCRIPT_DIR` 常量及白名单脚本 `clipboard_to_txt.py` 已随左侧工具条按钮改造**整体删除**（原按钮现为「音频准备情况查看器」），前端 `runPythonScript` 封装与 `ArticlePage.onRunScript()` 同时移除。`PYTHON_HOME` 保留，仅供朗读 TTS 子进程使用。

**响应格式**（释义查询）：

```json
{
  "word": "hello",
  "phonetic_uk": "/həˈloʊ/",
  "phonetic_us": "/hɛˈloʊ/",
  "definitions": [
    { "part_of_speech": "int.", "translation": "你好；喂" },
    { "part_of_speech": "n.", "translation": "招呼，问候" }
  ],
  "translation": "",
  "prototypes": [
    { "word": "run", "phonetic_uk": "/rʌn/", "phonetic_us": "/rʌn/", "definitions": [], "translation": "" }
  ]
}
```

> `definitions` 在服务端 `extractYoudaoDefs()` 经 `isPersonNameDef()` **过滤人名条目**：满足任一即剔除——词性含「【名】」、译文含「（人名）」、或音译人名强特征（`X语姓氏` 如「英语姓氏」、`用作男/女/人名` 如「也用作男子名」、`通常写作 Xxx，首字母大写`、`（Xxx，大写）`、`人名（姓氏）` / `人名（男子名）`、`人名：`/`姓氏：` 标签、`（Ardu）人名` 这类「括号内英文专名紧接人名/姓氏标签」、`（英）人名；` 这类「国别括号 + 人名/姓氏 + 标点」、`人名；（意）阿尔杜` 这类「人名/姓氏 + 分号/逗号 + 音译」，以及人名提示与多国别音译同现如「n. （Borne，大写）人名（姓氏），（德、西、法）博尔内」。这些强特征用于剔除有道以普通 `n.` 词性返回的译名；`parseYoudaoResult()` 的段落翻译回退同样过一遍人名过滤，`extractYoudaoDefs()` 会剥掉 `span.trans` 内嵌标签与空译文；不单独匹配「姓氏」二字，避免误删 `surname="姓，姓氏"` 这类正常释义。过滤对所有消费 `/api/lookup` 的入口（手动查词卡片 / 划词查词卡片 / 批注自动填充）统一生效，服务端 LRU 缓存的也是过滤后结果。
>
> `prototypes` 是**原型词查词补充**（仅单个单词生效）：`server/wordPrototypes.js` 移植 YouDaoNew 的 `word_prototypes.py` / `inflection_rules.py`，`findPrototypes()` 反向推断候选（名词单数 / 动词原形 / 形容词原级 / 派生后缀 / 否定前缀，原词打头、去重保序），`buildPrototypeCandidates()` 按 `sequenceRatio()`（difflib.SequenceMatcher 思路的递归最长公共块 ratio）降序取候选、同分保留生成顺序；**`-ies → -y` 的规则原型（industries→industry、studies→study）单独提为最高优先级**，因其相似度常低于 `-ie`/`-i` 形式（industrie/industri）会被挤后，提权保证真词过滤后 `-y` 形式排最前。服务端 `lookupPrototypes()` 与目标词**并行**查词（内部最多取 10 个候选，经 `hasRealDef()` 只保留有真实释义的词——既过滤 `studie`/`runn` 这类非词，也过滤仅人名意思被过滤后**只剩音标**的词如 `travers`；最终 `prototypes` 最多 4 个真实词，均有音标 / 释义 / 翻译），独立 `prototypeCache`（30 分钟）避免原型词再嵌原型词。短语不生成 `prototypes`。两个前端卡片另以 `visiblePrototypes` 二次过滤无释义项（防缓存残留旧数据）。
>
> 前端划词卡片 / 手动查词卡片在正文下方以「原型词补充」分区逐条展示（词 + 音标 + 释义），音标仅悬停/点击**音标文字本身**用 `playWordAudioFor()` 临时 Audio 发音、不顶掉主词音标。主词与每个原型词各由一个大容器 `div.entry-block` 包裹，**右键该块即复制该词条**（词 + 音标 + 释义，共享 `src/utils/clipboard.js` 的 `copyText()`，Clipboard API + `execCommand` 降级；复制成功后经 `showCopyTip()` 在右键位置附近弹出「已复制」轻提示，同 NotePanel 词汇右键复制，不显示复制内容）；划词卡片滚轮改为边界阻断式，卡片内容可正常滚动、滚到顶/底才阻断穿透。手动卡片删除原底部「复制全部 / 清空」按钮区，清空改为输入框内右侧常驻 ✕ 按钮。两个卡片的 `hasMainDef`（`definitions` 非空或 `translation` 非空）决定目标词条目是否显示：服务端过滤人名后**仅剩人名意思**的目标词（如 `travers`，`definitions`/`translation` 均为空）不显示词条（词 + 音标），但 `hasPrototypes` 为真时仍保留下方「原型词补充」分区（划词卡片原空态条件也含 `hasPrototypes`，故不会落「未找到释义」）。E/W 标注快捷键命中**单个单词**且查词有原型词时，`ArticlePage` 弹「原词 + 原型词」选择面板（`protoPick`），点选一条用 `buildNoteFromLookup()` 注入批注（Esc 优先处理面板）。`createAnnotation()` 现返回新批注 id 供面板注入。**笔记英文行 E/W 与正文走同一条面板链路**：`NotePanel.doAnnotate()` 在清空选区前把选区矩形作为 `noteAnchor`（`baseX/baseY` + `cardX/cardY`）经 `annotateRange` / `annotateText` 传给 `ArticlePage.annotateAt()`，单词命中时同样设 `protoPickWait`（附带 `notePos`），面板基准取笔记选区；面板 `pending` 期间 `annotationBridge.isProtoPickPending()` 让笔记侧跳过「立即弹卡片」，点选注入后再按 `.note-root [data-annot-id~=id]` 把卡片定位回笔记里的词旁（找不到退到 `notePos`），取消仍删除刚建批注。面板 `pending`（等待点选）时，点面板外任意处（document `mousedown` 捕获阶段 `onProtoPickOutside`）、✕、Esc 三者一致走 `cancelPrototypePick()`，删除 E/W 刚建的空批注（正文 + 数据库，当作这次标注没发生）；点选注入前先清 `pending` 防止后续误删。面板出现时 `maybeOpenPrototypePicker()` 立即 `closeWordCard()` + `closeAnnotationCard()` 收起两个卡片；`useAnnotations` 的 `shouldShowCard` 门控（`() => !protoPick.value.visible`）阻止 `createAnnotation()` 的延迟弹批注卡片抢在面板上；`injectPrototypePick()` 注入后延时 100ms（与 `createAnnotation` 弹卡片一致，等 note 更新触发 `paragraphSegments` 重渲染出 `.annotated` 后再按 `data-annot-id` 定位，必要时再兜底重试一次）恢复批注卡片显示刚注入的释义，自动查词卡片保持关闭、不重新自动打开。标注自动填充不再读划词卡片 `wordResult`（会残留旧词导致串词 / 空内容）：`createAnnotation(autoFill=true)` 一律挂 `pendingNoteFill`，由 `annotationLookupResult` 回填且经归一化词校验（忽略大小写 / 撇号 / 连字符）；E/W 无论自动查词 T 开关都走 `lookupForAnnotation(offsets.text)` 发起本次标注词专属查词。判词用的 `normalizedSel` 与查词侧同样剥掉非 `[a-z\s-]` 字符（`intact.` → `intact`），否则带句点的选区会被 `SINGLE_WORD_RE` 判为非单词而不弹面板。自动查词卡片与原型词选择面板共用 `src/utils/floatingCardPos.js` 的 `computeFloatingPos()`（贴边 / 下方放不下翻上方 / 贴顶）：`WordCard.adjustPosition()` 与 `maybeOpenPrototypePicker()` 均先按估算高度定位、`nextTick` 拿真实宽高二次校正；面板基准点在 `createAnnotation()` 清空选区前从选区矩形取好（与自动查词卡片同源的选词位置），存于 `protoPickWait.baseX/baseY`。

**单词发音直连 / 旧 TTS 兼容端点**：

- 当前前端：划词卡片与批注悬停发音由 `src/utils/wordTts.js` 构造 `https://dict.youdao.com/dictvoice?audio=...&type=...`，用 HTMLAudioElement 直接播放；`accent=uk` → `type=1`，其余 → `type=2`
- 当前前端缓存：浏览器 HTTP 缓存 + 组件内 `Audio` 对象缓存；卸载时暂停并移除 `src`；自动播放失败由 `play().catch()` 静默处理（浏览器策略可能拦截）
- 旧兼容端点：`GET /api/tts` 仍代理有道 dictvoice，服务端内存缓存最大 500 条「单词+口音」（MP3 Buffer，**无 TTL**；命中不调整顺序，实为**插入顺序 FIFO** 而非 LRU）、请求去重（`pendingTts`）、响应头 `X-Cache: HIT / DEDUP / MISS`、Keep-Alive Agent（`ttsAgent`，`maxSockets: 2`）
- 查词流程不再调用 `warmupTts()`；只有旧客户端显式请求 `/api/tts` 时才代理和缓存
- 释义为空时，`translation` 由 `extractYoudaoTranslation()` 从整段翻译中提取，作为兜底展示

**性能优化特性**：

- 释义查询：服务端缓存（最大 2000 条，正常 30 分钟 / 错误 60 秒；命中会移到队尾，是真正的 LRU）
- 请求去重：`pendingLookups` 同一单词并发复用
- 8 秒超时控制（AbortController，**服务端**）
- 前端 `src/api/index.js` 的 `request()` 另有 **10 秒**超时，并支持调用方传入 signal 合并（`anySignal`）
- 联想词 `/suggest`：无本地缓存、无超时控制，最多取 5 条

---

## 前端路由

| 路径           | 名称    | 组件               | 说明                                                  |
| -------------- | ------- | ------------------ | ----------------------------------------------------- |
| `/`            | home    | `FileExplorer.vue` | 文件管理器首页                                        |
| `/article/:id` | article | `ArticlePage.vue`  | 文章阅读/编辑页                                       |
| `/review/:id`  | review  | `ReviewPage.vue`   | 复习页面（复用 NotePanel 收藏全屏面板，当前标签打开） |
| `/video-demo`  | videoDemo | `VideoDemoPage.vue` | 全文朗读视频样片原型（实验性，纯前端生成 MP4）      |
| `/mobile-preview` | mobilePreview | `MobilePreview.vue` | 手机页面预览（直接挂载 `mobile/src/App.vue`，同源数据 + 一键同步 APK，见 `MOBILE_SHARE.md §13`） |
| `/number-listening` | numberListening | `NumberListening.vue` | 数字听力训练（首页入口新标签打开；A 基础数级 + B 10–20 位连续号码 + C 10–20 位连续字母；每轮 20 题开练前一次性加载音频；千分位输入、全输入框回车即判分、未答对播完隔 2 秒循环发音、答对自动进下一题） |

---

## 组件关系图

```
App.vue
 ├── CodeGate.vue              —— 无 UI 的空组件（模板为空，挂载即 emit('verified') 直接放行）
 └── <router-view>（验证通过后显示）
      ├── FileExplorer.vue ( / )
      │    ├── FolderTree.vue          —— 左侧文件夹树
      │    ├── ContentArea.vue         —— 中间内容区
      │    │    └── ArticleCard.vue    —— 文章卡片（含收藏 SVG 书签图标 + 复习 📜 按钮）
      │    ├── ContextMenu.vue         —— 右键菜单
      │    ├── FolderDialog.vue        —— 文件夹对话框
      │    └── ArticleDialog.vue       —— 新建文章对话框
      │
      ├── ArticlePage.vue ( /article/:id )
     │    ├── [composables]
     │    │    ├── useWordLookup      —— 单词查询 + 文本选择 + 卡片状态
     │    │    ├── useAnnotations     —— 批注 CRUD + 工具栏/卡片 UI
     │    │    ├── useTimer           —— 阅读计时器
     │    │    ├── useRedLine          —— 标记层状态 / 颜色
     │    │    └── useArticleContextMenu —— 文章卡右键菜单 / 删除确认通知共享状态
     │    ├── ArticleToolbar         —— 顶部工具栏（返回/编辑/字号/计时/单词数/「工具」抽屉按钮（展开 6 个阅读工具开关：书签/双语字幕/音频准备情况/划词自动加线/查词后自动发音/批注横版）/查词下拉（手动/自动）/导出 PDF；Element Plus 按钮与原生 button 混用）
     │    │    └── PdfExportButton   —— PDF 导出（直连 5057，状态指示灯：绿=在线/红=未启动/黄闪=检测中）
     │    ├── ArticleReader          —— 文章阅读区（普通文章；白色圆角卡片，段落/批注标记/画布/段落编号）
     │    │    └── RedLineOverlay        —— 红线标记 SVG 覆盖层（选中加线 / 悬停删除 + 底部工具条）
     │    ├── ArticleEditor          —— 文章编辑器（contenteditable 正文 + 标题输入）
     │    ├── AnnotToolbar           —— 浮动批注工具栏（高亮/下划线/🔊 朗读选中内容/AI）
     │    ├── AiFollowupThread      —— AI 释义卡片内追问线程（LocalExplainCard 内嵌）
     │    ├── WordCard               —— 浮动查词卡片（选中查词，自动/悬停发音）
     │    ├── ManualWordCard         —— 手动查词卡片（Ctrl+Shift+Z，联想词，可拖动）
     │    ├── AnnotationCard         —— 浮动批注卡片（查看/编辑，Enter 保存）
     │    └── BookmarksPanel         —— 书签面板（顶部工具栏书签按钮打开，同文件夹文章导航）
     │
     ├── 三栏文章页（App.vue 层，文章路由下渲染，两块面板常驻展开、无开关）
     │    ├── 左侧：NotePanel.vue —— 结构化笔记（解析生文本 → 英文/中文/词汇卡片）
     │    ├── 中间：<router-view /> —— 正文（ArticlePage 在剩余空间居中）
     │    └── 右侧：AI 面板（`SIDE_SITE_DEFS`：元宝 / 豆包 / 本地 / AI 释义，常驻切换只显隐）：
     │         ├── 元宝 / 豆包 iframe（`iframeSites` 仅渲染有 url 的外部站点）
     │         ├── LocalChatPanel.vue —— 本地模型聊天（左侧可折叠会话栏 LocalChatSidebar.vue + 居中定宽消息列 + Markdown/公式渲染）
     │         └── AiExplainPanel.vue —— AI 释义站点（顶部栏会话列表图标按钮展开覆盖式抽屉 LocalChatSidebar，二级表：一级文章 / 二级对话 + 当前会话的 LocalExplainCard 卡片与追问；一级文章行 ✕ 整组删除、二级对话行 ✕ / 卡片 ✕ 单条删除、顶栏清空均经 askConfirm 二次确认；每次释义 = 一次对话，持久化 localStorage['aiExplainConversations']；正文触发时自动切到此站点，见 AI 释义章节 / LOCAL_AI.md）
     │
     └── ReviewPage.vue ( /review/:id, 当前标签)
          └── NotePanel reviewMode：收藏全屏面板（批注 / 重点 / 句子三视图，只读）
               ├──  provide annotationBridge = { annotations, paragraphs, findTextInParagraphs }（annotations 由 fetchAnnotations 加载；paragraphs 由 article.content 同文章页规则切分，findTextInParagraphs 做等长归一后定位——与文章页同形状，使重点视图侧栏英文行的批注按正文坐标投影，不因缺桥走文本回退而被切短）
               ├──  头部「查看原文」按钮 emit review-open-original → 跳回 /article/:id 原文页；三视图仍用 Tab / Shift+Tab 循环切换
               └──  隐藏笔记操作栏 / 编辑区；关闭（按钮或 Esc）emit review-close → 返回首页
```

---

## 红线标记（选中标注）

标记组件 `RedLineOverlay.vue` 在文章上绘制红色波浪线 + 红底（**不再支持手画，笔迹只由「选中文本 + 按 `r`」或「划词自动加线开关开启后划词松手」生成**）。**已移除 `<canvas>` 元素，改用 SVG 覆盖层渲染**：

> 命名说明：组件 / composable / 工具已分别改名为 `RedLineOverlay` / `useRedLine` / `strokePersist`，代码中不再有 canvas 渲染依赖；仅 MySQL 表 `canvas_strokes`、API 路径 `/api/canvas-strokes/:articleId` 与 localStorage 历史键 `_canvas_strokes_<articleId>` 沿用旧名，属既有数据契约，改动需迁移数据，故保留。

- **永久开启**：`drawMode` 恒为 `true`，无标记层关闭按钮、无 `Ctrl+R`、无「完成并关闭」按钮（顶部工具栏「工具」抽屉面板内的开关只控制「划词松手是否自动加线」，不关闭标记层）；SVG 覆盖层根 `pointer-events:none`，正文可正常选中文本与 hover 批注
- **右键回归原逻辑**：不再有 `onCanvasContextMenu` 开关（现由 `autoAddLine` prop 控制划词松手自动加线，与右键无关）；正文内有选区时右键仍是原来的手动注释浮栏，无选区时改为独立的原文复制工具条（当前段 / 全文），不再走浏览器系统右键
- **工具**：无手画工具、无模式切换；顶部工具栏「工具」抽屉面板内提供「划词自动添加红线」开关，不再提供「清空全部红线标记」按钮。无样式切换控件、色板
- **下划线样式固定为红色波浪线 + 红色背景**（参考 `下划线.html` 的 `.wavy-bg` 组合效果）：细密波浪（振幅 `WAVY_AMP=2`、波长 `WAVY_WAVELEN=12`）用浅红 `#e06c75`；背景块是覆盖文字行盒的半透明红底 `rgba(224,108,117,0.15)`。SVG 覆盖层在正文之上且根元素 `pointer-events:none`，红底半透明让文字透出（文字仍可选中）；高度取笔迹 `h`（`Range.getClientRects()` 行高），左右各外扩 2px，波浪线仍落在行盒下方 `LINE_GAP` 处。笔迹固定带 `style:'redWavyBg'`；旧格式笔迹加载时直接丢弃，不再渲染
- **渲染**：`renderedStrokes` computed 按 `_strokeGeom(s)`（内部 `_textLineGeom(t)` 用 Range 按文本区间重测）生成每条线的红底 `<rect>` 与波浪 `<path>`（cos 采样复刻原 canvas 曲线）；`renderTick` 在布局变化（字号 / 折行 / 侧栏 / 切文章 / ResizeObserver）后强制重测。`strokes` 数组是唯一数据源，不再有 canvas 位图与 dataURL 快照
- **笔记英文行镜像（双向）**：`annotationBridge` 在文章页注册 `redlines`（`computed` 转发 `RedLineOverlay.strokes`）、`addRedLineRange(pos)`、`deleteRedLineGroup(groupId)`；`NotePanel.redLineStrokes()` 按 `groupId` 保留同组全部 stroke 并按 `(groupId, pIdx, start, end)` 去重，再复用 `lineAnchor()` 把 `t.pIdx-1` 后的每条区间投影到英文行（正文跨行选区在笔记里被合并成一行时，行尾 + 下行行首不再漏标），`englishSegments()` 把它们与批注 / 搜索命中一起切段，`englishRuns()` 再把同一红线组覆盖的相邻片段合并到外层 `.note-redline`（不用第二套 overlay）。波形逐像素复刻正文 cos 采样（振幅 2 / 波长 12，`x=0` 取下方、先向上到 `x=6` 的波峰）且路径两端各多画一个周期（-12..24，viewBox 内无可见端点，消除平铺接缝毛刺）；波浪画在绝对定位的 `.note-redline::after`（`bottom:-9px`，波纹中心在文字下方约 5px 与正文 `LINE_GAP` 一致），从连续红线段左端一次起笔，批注 / 高亮 / 搜索命中的内层 span 不切断相位，且整个波浪落在文字行盒之外、`::selection` 不会盖住它。跨视觉行折行时 `markWrappedRedRuns()`（`updated` + `resize`，rAF 合并）给跨行外层 span 加 `note-redline-wrapped`，隐藏 `::after` 并切到原生 wavy 逐行片段绘制；高亮 + 红线叠加时 `annotStyle()` 在内层把红底压在 `#fff593` 之上。`.note-redline` 本身不声明 `text-decoration`，红线与下划线叠加时两者都显示。笔记侧 `r` 用 `selectionRangeInEnglishRow()` 得到正文坐标后调 `addRedLineRange()`，覆盖层按当前布局把区间拆成多条视觉行 stroke、共用 `groupId` 后整组写入同一写入器（不再截到第一视觉行）；同组所有行锚点与本次选区完全一致时再次按 `r` 整组取消。悬停 span 记录 `hoveredRedGroupId`，`NotePanel._noteAnnotKeyHandler` 以捕获阶段注册，使笔记红线的 `q` 删除始终先于文章页 `onAnnotShortcut` 仲裁并 `stopImmediatePropagation()`（避免快速快捷键新建下划线后一次 `q` 连批注一起删），调 `deleteRedLineGroup()` 后正文与笔记同步消失；未悬停笔记红线时让位给文章页按「正文红线 → 高亮 → 下划线」逐个删。正文悬停删除与笔记悬停删除共用 `strokes` 与 `_commitStrokes()`，无独立存储
- **红线 × 选区叠加（两侧同款）**：笔记侧 `.note-redline` 内的 `::selection`、正文侧被红线覆盖片段（由 `redlineRangesByPara` + `applyRedlineSelection` 按红线区间切分后加 `.note-redline`）内的 `::selection` 均用更深的粉色 `#f4c0c8`（普通选区 `#fce4ec`），直接由浏览器选区层绘制，不受 SVG 覆盖层与选区的绘制先后顺序影响；两侧红线区域都不做 `opacity:0.75` 悬停虚化，保证选区开始 / 结束时深浅一致
- **删除**：`RedLineOverlay.onMouseMove`（document 级被动监听）按鼠标坐标与 `renderedStrokes` 的红底矩形做几何命中，维护 `hoveredGroupId`（命中整块红底，不依赖 SVG 子元素 `pointer-events`，无视觉高亮）。**统一仲裁**：`ArticlePage` 提供 `deleteArbiter`，`RedLineOverlay` 在 `onMounted` 注册红线删除回调（悬停命中时返回 true 表示本轮已消费）；用户按 `q` 时由 `ArticlePage.onAnnotShortcut` 先问红线回调（命中则整组删除、不碰批注），否则调用 `deleteNextAnnotation()` 按 **高亮 → 下划线** 优先级删一条批注，故重叠处连按可依次删掉红线、高亮、下划线。`AnnotationCard` 不再单独监听删除键，避免一次按键删两条。数字键 `1` / `2` 的绑定已移除。删除红线后清空 `hoveredGroupId`、`_redrawAll()` 与 `_commitStrokes()` 入库。覆盖层根始终 `pointer-events:none`，几何命中完全不拦截 DOM 事件，正文选区与 `.annotated` hover 不受影响
- **选中文本 + 加线**（`RedLineOverlay.collectSelectionLines` + `applySelectionLines`）：在正文选中文本本身**不产生任何副作用**（选区可跨段落，也不再被钳回起始段）；按 `r`（`RedLineOverlay.onKeydown`）或开启划词自动加线开关后松手（`onAutoLineMouseUp`）都调用 `applySelectionLines()`，把 `Range.getClientRects()` 的行矩形换算成覆盖层内容坐标，在文字下方 5px（`LINE_GAP`，原 3px + 文字底部增加 2px；波浪线因此落在文字行盒底部下方）生成带 `style` / `h` 的 `double` 笔迹并立即落库；无选区时无操作。与 W 下划线批注是两套独立数据，PDF 也不导出红线标记。生成 / 取消线后立即清除浏览器选区：`::selection` 粉色只覆盖字形区，与 SVG 红底（整行盒，左右各外扩 2px）几何不一致，叠加会视觉割裂；线已记文本锚点，选区仅作触发动作。
  - **触发**：`document` 上的 `keydown` 监听（`RedLineOverlay.onKeydown`）负责 `r` 加线；顶部工具栏开关（按钮 emit `toggleAutoRedLine` → `ArticlePage` 转发 `readerRef.toggleAutoRedLine()`，状态 `ArticleReader.autoRedLine` → `RedLineOverlay.autoAddLine` prop）开启时，`document` 的 `mouseup` 监听（`onAutoLineMouseUp`）在正文左键划词松手后自动加线，延后一个宏任务以让 `ArticlePage.onMouseUpHandler` → `useAnnotations.onMouseUp` → `applyExpandedSelection()` 的词边界扩展先完成（取到用户看到的最终选区），无需再按 `r`；删除统一由 `ArticlePage.onAnnotShortcut` 的 `q` 键仲裁；输入框 / textarea / contenteditable 内不响应 `r`。
  - 正文被 `.annotated` / `<mark>` 切成多个 span，`getClientRects()` 会返回碎片：按所属 `.para-block`（即 `_blocks()` 的 `pIdx`）分组、按行 `top` 排序，3px 内合并为同一行；跨行 / 跨段生成多条水平线。
  - 每条线只带 `t = { pIdx, start, end }`（段落纯文本字符区间，与批注的 `startOffset/endOffset` 同款），**不再保留像素锚点**：生成时 `_selectionCharRects()` 逐字符量矩形并按视觉行聚合（top 3px 内同一行，超 2000 字符跳过该行），与 `Range.getClientRects()` 的行矩形一一对齐；`_strokeGeom()` / 重合判断 `geomOf()` 只用 `_textLineGeom(t)` 按字符区间重新量出该行真实矩形，字号、折行、侧栏开合都能自动跟随；**同一行被 `.annotated` / `<mark>` 切成多个 span 时，`getClientRects()` 返回的碎片按行 top 归组后合并为一条连续区间**（只取文本顺序首行，保持字号变化折行时的旧行为），因此红线不会在高亮处被切断。缺少 `t` / `origin:'selection'` / `groupId` / `style:'redWavyBg'` 的旧格式笔迹在 `_loadStrokes()` 加载时直接丢弃，并在加载窗口结束把清理后的快照覆盖入库，不再渲染或参与重合 / 擦除判断。
  - **重合处理**：自动线带 `origin:'selection'` 标记，同一次跨行选区的多条线共用一个 `groupId` 作为整组。几何上按同 `pIdx`、同 `y`（`TOL_Y=5`）比较 x 区间（`TOL_X=4`）判定部分重合；**完全重合优先按文本区间精确判定**：本次每行 `{pIdx,start,end}` 与某组全部线条的 `t` 锚点集合一致（行数也相同）→ 整组删除、不添加，再次按 `r` 选中同一处即可可靠取消；几何判定仅作当前格式下的兜底。部分重合 → 删除触及的整组并按本次选区重画；不重合 → 直接添加新组。旧格式笔迹已在加载时丢弃，不参与判断。
  - 生成的是普通 `strokes` 元素，可悬停波浪线后按 `q` 删掉；全部笔迹共用 `_redrawAll()` / `_commitStrokes()`（即时入库，不再依赖切换文章时补保存）。
  - **字号跟随**：笔迹统一按 `t` 字符区间重算位置，红底高度也取当前行盒 `h`（不再是落库时的固定像素），不再有像素锚点回退。字符区间因字号变大折成多行时取文本顺序首行（一条记录仍只画一条线）。
- **层级**：覆盖层根 `z-index:900`（原左侧浮动工具条 `.reader-left-tools` 已移除，不再有层级冲突）；划词自动加线开关位于顶部工具栏「工具」抽屉面板；几何命中不占用 DOM 事件，不存在 `pointer-events:auto` 拦截正文的问题
- **覆盖层范围**：仅限于 `.reader-content` 容器内（随内容滚动）；高度取 `.reader-title-row` / `.reader-body` 的真实底边（`offsetTop + offsetHeight`）加回 `padding-bottom`，不取 `container.scrollHeight`——后者会把覆盖层 SVG 自身算进去，反复重算逐次抬高、在短文底部堆出大片空白
- **与注释共存**：覆盖层根始终 `pointer-events:none`，查词 / 批注 / 选区始终可用，也是「选中 + 按 `r` 加线」的工作态；批注 hover 由批注 DOM 自身处理，红线命中只由 document mousemove 几何计算，画布只过滤 strokes
- **数据存储（即时入库）**：每篇文章笔迹经 API 保存在 MySQL `canvas_strokes` 表，自动建表。**无防抖**：每次笔迹变更（选中加线 / 悬停删除）都立刻调用 `_commitStrokes()` → `src/utils/strokePersist.js` 的 `createStrokeWriter` 串行写入 `POST /api/canvas-strokes/:articleId`（整幅快照覆盖）。串行是必须的，否则旧的慢请求会后到并抹掉刚画的一笔；`commit()` 克隆快照并冻结 `articleId`，切文章不会串写到新文章。写入失败按退避重试 3 次，仍失败则 `notifyError` 提示并保留 `pending()` 快照；`pagehide` / `visibilitychange(hidden)` / 组件卸载时用 `sendCanvasStrokesBeacon()`（`navigator.sendBeacon`，失败回退 `fetch keepalive`）兜底投递，避免刷新或页面切换丢数据。写入队列设 `MAX_PENDING_PER_ARTICLE = 4`：同一文章尚未开始的排队快照超过 4 个时，用最新整幅快照覆盖最后一个排队项，避免慢网 / 失败重试时全量笔迹快照无限堆积（在途的那一个不动）。
- **笔迹格式**：`{ type: 'double', origin: 'selection', groupId, style: 'redWavyBg', color, h, x1, y1, x2, y2, t: { pIdx, start, end } }`（`t` 为段落字符区间锚点，渲染 / 重合 / 删除一律按 `_textLineGeom(t)` 定位；`groupId` 把同一次跨行选区的多条线作为整组）。不再有 `a1/a2` 像素锚点、`pen` / `wavy` 手绘线、`type:'rect'` 等旧格式：加载时由 `isCurrentStroke()` 直接过滤并把清理结果覆盖入库。正文 `applySelectionLines()` 与笔记侧 `addRedLineRange()` 均按「触及即整组删除」处理重合，渲染层再对同一视觉行的半透明红底取并集，避免历史重合笔迹把 `rgba(224,108,117,0.15)` 叠成深色。
- **跨设备共享**：笔迹存入 MySQL，局域网多设备可共享同一红线标记
- **三栏布局兼容**：文章页为 flex 三栏（`--side-panel-w: clamp(280px, 28vw, 520px)`），左右面板常驻、正文在中栏自适应并居中，覆盖层由 `ResizeObserver` 重算；不再有随面板开合平移的 `translateX` 偏移
- **划词自动加线**：顶部工具栏「工具」抽屉面板内「划词自动添加红线」开关（`ArticleReader.autoRedLine`，状态存 `localStorage.autoRedLineEnabled`，重启恢复）开启后，正文划词松手由 `onAutoLineMouseUp` 自动调用 `applySelectionLines()`；再次划同一处仍按重合规则整组取消，关闭时只能按 `r` 手动加线。一次性清空全部红线的功能与入口已移除
- **切换文章（含书签跳转）**：旧文章笔迹早已逐笔入库，切文章只 `await strokeWriter.flush()` 等在途写入结束。用 `_switchSeq` 序号串行化，连续点击 A→B→C 时只有最新一轮能清空状态并收尾，旧回调在 `await` 后校验序号/`_disposed` 立即退出；`_loadStrokes()` 另带 `_loadToken` 丢弃过期加载结果，**不会把旧文章笔迹画到新文章上**
  - **标记层永久开启**：`goToArticle()` 只切文章，无需重置工具态；书签面板仍保持打开
  - **正文稳定后重排**：`ArticlePage.loadArticle()` 在 `await loadAnnotations()` + `nextTick()` + `applyReaderScroll()` 之后递增 `contentReadyTick`，经 `ArticleReader` 传到 `RedLineOverlay`；后者重置 `overlayWidth/Height` 并 `_relayout()`（`_initOverlay` + `_redrawAll`），按正文真实底边重算覆盖层高度与 `.para-block` 锚点。`ResizeObserver` 同时观察 `.reader-content` 与 `.reader-body`（容器是固定视口，文章变长只改 `.reader-body` 高度），覆盖批注渲染 / 字号变化；DOM 重建时按 `_observedBody` 重新绑定
  - **组件重建路径**：目标文章未缓存时 `v-if="article"` 会卸载重建 `ArticleReader`/`RedLineOverlay`，新实例不触发非 immediate 的 `articleId` watch，靠 `watch(drawMode, {immediate:true})` 初始化并加载；`contentReadyTick` watch 也设 `immediate:true` 兜底。旧实例 `onUnmounted` 置 `_disposed`，在途异步回调全部退出
  - **窗口期不丢笔迹**：`_switching`（切文章）/ `_loading`（加载在途）期间 `applySelectionLines` / `onAutoLineMouseUp` / `deleteGroup` 直接忽略操作（正文正在替换，锚点不可靠），`_commitStrokes()` 也会记 `_suppressedCommit` 而不整幅写库；窗口结束后 `_flushSuppressedCommit()` 按「加载结果 + 本地新笔迹」的最终快照补一次入库。加载成功时 `mergeLoadedStrokes()` 把在途新笔迹追加在服务端结果之后，不再互相覆盖；**每次重新加载笔迹**（切文章 / 正文重排）时先清空内存笔迹，再以服务端为准加载，加载时按 `groupId + t.pIdx/start/end` 去重（有去重则补偿提交），避免同批笔迹重复绘制导致半透明红底逐次叠加变深
- **组件卸载**：不再「补一次保存」（已无未保存数据），只等待在途写入结束并对未确认快照做 beacon 兜底
- **加载失败兜底**：自动重试一次，仍失败则回退读 `localStorage._canvas_strokes_<articleId>`；若两者都为空，置 `_loadFailed` 并**暂停一切写入**（整幅覆盖会抹掉服务端已有笔迹），提示用户刷新重试；加载恢复成功即自动解除保护

---

## PDF 导出

把「文章正文 + 阅读器批注 +（可选）笔记」导出为 PDF。正文是可选中、可搜索、可复制的真实文本，
批注落成 PDF 标准标记注释（Highlight / Underline），在阅读器里悬浮即可看到批注内容。
产物由 5 个**独立 PDF 片段**整页拼接，**每个都从新的一页开始**：
①「批注」——照网页三栏模式（三列、按正文坐标排序），格内只放被标注原文，
每条 `note`（含英 / 美音标）写入 PDF 黄色 Highlight 注释的 `/Contents`（所有类型统一高亮，不再用下划线），由阅读器悬停显示，
避免 reportlab 缺 IPA 字形导致的黑框；②「重点」（`marks` 值为 true 的词汇，带 `#N` 编号，编号列按三位数预留、续行悬挂缩进不占编号列）；③「句子」（收藏的笔记卡片内容拷贝，仅英文 + 中文，无词汇列表）；
④ 文章正文；⑤ 笔记全文。只有有内容的片段才生成，正文片段始终存在。
笔记里被单击标记为重点的词汇在 PDF 中同步渲染成红色：`PdfExportButton.vue` 导出前实时读
`GET /api/articles/:id/marks`（`article` 对象不含 `marks`），随 payload 交给 `notes_pdf_export.py`
按块索引匹配词组标红，详见 [PDF_EXPORT.md](./PDF_EXPORT.md)「重点词汇标红（marks）」。
最终产物写入**五个一级书签**：`批注` → `重点` → `句子` → `文章标题` → `笔记全文`，
页码按各片段页数累加、各指向片段首页，详见 [PDF_EXPORT.md](./PDF_EXPORT.md)「实现要点 8」。

> 完整说明见 [PDF_EXPORT.md](./PDF_EXPORT.md)，本节只列与整体架构相关的要点。

### 链路

```
ArticleToolbar.vue
  └── PdfExportButton.vue  [●] [图标]      ● 绿=服务在线 ● 红=未启动 ● 黄闪=检测中
        │  GET /api/articles/:id/marks（读重点标记，与 notes / annotations 一起组 payload）
        │  POST /api/export-pdf（直连，不经 Vite 代理）
        ▼
   server/pdf_service.py : 5057（FastAPI，仅 127.0.0.1）
        ├── server/pdf_export.py（正文 + 批注）
        │     ① reportlab 排版（Paragraph + TA_JUSTIFY 两端对齐）
        │     ② PyMuPDF get_text("rawdict") 读回每个字符的真实位置与页码
        │     ③ 按「非空白字符序列」把字符对齐到 (段号, 段内偏移)
        │     ④ 按批注偏移量取字符 → 按 (页码, 基线) 合并 → add_highlight_annot / add_underline_annot
        └── server/notes_pdf_export.py（批注 / 重点 / 句子 / 笔记全文，各有内容才生成）
              → export_note_parts() 返回独立片段；_layout_part() 排版三栏并统一挂黄色 Highlight 注释
        ▼  merge_pdfs()：1 批注 → 2 重点 → 3 句子 → 4 文章正文 → 5 笔记全文（每份从新页开始）
        ▼  _add_navigation()：set_toc 按片段顺序写 5 个一级书签 + PageMode=UseOutlines
        ▼
   save:true → 后端写 <标题>.pdf 到 D:\EdgeDownload\外刊内容导出（同名覆盖），
               JSON {ok,dir,file,includeNotes}；不传 save 时仍是 application/pdf 二进制响应
               （Content-Disposition RFC 5987 双写 + X-Include-Notes，兼容旧调用方）

集中视图图片下载（同一 5057 服务，另一条支线）：
NotePanel.vue 顶部「收藏」右侧「下载图片」（复习页在集中视图头部）──POST /api/export-marked-images（带 save:true）──> favorites_png_export.py
  ├─ 批注：_annotation_items() + 页面双栏列优先卡片流（左栏满→右栏→翻页，卡片不跨栏；卡内上=粗体被标注内容统一淡黄底高亮、不画下划线，下=note 纯黑字无高亮，全量画进页面像素）
  ├─ 重点：_marked_items(marks) + _layout_part()（#N 列按三位数预留，续行悬挂缩进）
  ├─ 句子：_favorite_items() + _layout_part()
  └─ 原文：payload.content（前端经 annotationBridge.paragraphs 按 \n 拼接）+ payload.redLines（GET /canvas-strokes/:id）+ _layout_source_text()
       └─ 白底深灰 #333 / 两端对齐 / 行高 1.8 / 段间 0.6 行；_source_segments() 按段内偏移投影
          highlight→红粗 / underline→红下划线（连续下划线段共用一个 <u> 统一红线色，叠加红粗也不断线）/ 收藏句→粗体浅蓝底深蓝字（相邻同色背景矩形连成一条，消除词间白缝；红线贴文字底部、不横切蓝底）/ 红线按组聚合1词红粗多词下划线
       └─ 四段 PDF 合并 → fitz 逐页 get_pixmap(scale) → PNG（_png_pages）
          ├─ save:true → _save_images_to_dir() 先删 D:\EdgeDownload\外刊内容导出 里上次的 NN_*.png，
          │               再写 01_批注 / 02_重点 / 03_句子 / 04_原文 + 局部页码（跨页递增；页脚连续「第 x / y 页」）；
          │               返回 JSON { ok, dir, files }，前端只弹提示，不下载、不预览、不写 localStorage
          └─ 默认（仅旧调用方兼容）→ zipfile 内存打包 → application/zip，文件名 = payload.title + .zip
       旧 /api/export-favorites-images 仅导句子，保留兼容
```

### 与批注数据模型的关系

批注自带 `(paragraphIndex, startOffset, endOffset)`，是**精确坐标**，
所以导出时不需要任何文本匹配算法 —— 只需把「段内字符偏移」映射到「PDF 字符」。
映射靠非空白字符序列对齐完成，天然免疫 reportlab 对空白的合并/丢弃。

### 前端接入

| 文件                                 | 改动                                                           |
| ------------------------------------ | -------------------------------------------------------------- |
| `src/components/PdfExportButton.vue` | 导出按钮；`onMounted` 探测 `/health`，未连通时点击只提示不请求 |
| `src/components/NotePanel.vue`       | 笔记顶部「收藏」右侧「下载图片」按钮（复习页在集中视图头部）；把批注 / 重点 / 句子 / 原文四块发给 5057 接口，由后端写逐页 PNG |
| `src/utils/pdfService.js`            | 5057 地址 + `saveExportFile()`（视频 / 字幕落盘）；PDF / 图片落盘响应直接读 JSON，不再解析 RFC 5987 文件名 |
| `src/components/ArticleToolbar.vue`  | 「笔记」按钮后挂载；新增 `article` / `annotations` 两个 props  |
| `src/views/ArticlePage.vue`          | 向工具栏传 `:article` 与 `:annotations`（当前文章与全部批注）  |

### 边界

- **服务未启动**：按钮显示红灯并提示「请先运行 scripts/start-all.py」，
  **无浏览器端回退**（jsPDF 无两端对齐与注释 API，且批注按偏移量定位需先完成排版，
  等于在浏览器重写 reportlab —— 不划算，详见 PDF_EXPORT.md）
- **红线标记不导出**：`canvas_strokes` 按段落字符区间锚点定位正文行，
  与 PDF 的分页版心不存在可换算的映射，强行缩放必然错位
- **局域网设备不可用**：5057 只监听 `127.0.0.1`

---

## 快捷键

| 快捷键                               | 功能                                                                                                                                                                                                                                                                                                          | 处理位置                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| E / W                                | 高亮 / 下划线（对当前选区）；无选区直接返回；已有同类型标记重叠时跳过创建（不取消已有标记）；侧栏 / 笔记英文行 / 批注卡片 / 手动查词卡片内让位（不沿用正文陈旧选区）                                                                                                                                                                             | `ArticlePage.onAnnotShortcut`                                         |
| T                                    | 全局开关划词自动查词（无修饰键，默认关闭；工具栏「查词」下拉的「自动查词」项等价；已有选中内容时开启立即按选区查词，不触发悬停查词）                                                                                                                                                                                                                                                                                  | `ArticlePage.onAnnotShortcut`                                         |
| Ctrl+Shift+T                         | 全局开关悬停查词（精确匹配，不带 Alt / Meta；工具栏「查词」下拉的「悬停查词」项等价）                                                                                                                                                                                                                                                                                  | `ArticlePage.onAnnotShortcut` ① 前置段                                 |
| i                                    | 开关书签索引面板（与点击左侧书签按钮等价；Ctrl+I 留给 Vite 组件检查器，故要求无修饰键）                                                                                                                                                                                                                       | `ArticlePage.onAnnotShortcut`                                         |
| Ctrl+Shift+Z                         | 打开/关闭手动查词卡片（缺省开启，状态持久化、下次进入恢复退出前状态；**输入框内也生效**；工具栏「查词」下拉的「手动查词」项等价）                                                                                                                                                                                                                                     | `ArticlePage.onAnnotShortcut`                                         |
| Ctrl+I                               | 开关 Vue 组件检查器（`vite-plugin-vue-devtools` 的 `toggleComboKey`，`vite.config.js` 配置）                                                                                                                                                                                                                  | Vite 插件                                                             |
| r                                    | 对当前正文或笔记英文行选区添加 / 取消红色波浪线 + 红底（笔记侧换算成正文坐标后写回同一份 strokes，跨行按正文视觉行拆成多条；无选区则无操作，加线后自动清选区）                                                                                                                                                | `RedLineOverlay.applySelectionLines` / `addRedLineRange`（笔记侧经桥调用） |
| Esc                                  | 一次只做一件事：有浮层（词卡 / 批注卡 / 标注工具栏 / 集中卡片面板）时只关闭浮层；无浮层时**返回首页**（落到文章所属文件夹），与首页 Esc 串成「一路返回根文件夹」。**手动查词卡片默认常驻、不因 Esc 关闭，联想层也不响应 Esc**（Esc 完全由文章页全局处理，不碰查词卡片与其联想层）；不关闭画布；输入框内仍生效。**单卡片重新录入中让位给 `NotePanel`（只取消录入、不退出文章）** | `ArticlePage.onAnnotShortcut`（编辑态让位） / `NotePanel._escCloseHandler` |
| q                                    | 统一删除：悬停笔记红线时优先整组删除，否则红线 → 高亮 → 下划线 每次删一个（输入框内不触发用于正常输入；集中卡片三栏列表弹出的只读卡片不生效）                                                                                                                                                        | `NotePanel._noteAnnotKeyHandler`（笔记红线优先） / `ArticlePage.onAnnotShortcut`（`deleteArbiter` 红线回调 + `deleteNextAnnotation`） |
| Ctrl+Enter / Ctrl+S                  | 编辑模式下保存更改（标题 input 绑 Ctrl+Enter；编辑态下 Ctrl+S 由 `ArticlePage.onAnnotShortcut` 全局捕获，同样会保存）                                                                                                                                                                                         | `ArticlePage.onAnnotShortcut` / `ArticleEditor`                       |
| A                                    | 启动 / 停止循环朗读全文（等价标题左侧「循环朗读全文」按钮），未朗读时也能启动；读到落在笔记句内的词联动跳到对应笔记卡片，无匹配继续读；与段 / 句 / 卡片循环互斥                                                                                                                                                                                                                        | `ArticleReader.onReadingKeydown` → `onReadFull`                        |
| C / Z（悬停某段时）                  | C：启动 / 停止该段循环朗读（该段有选中内容则循环选中内容，否则循环整段）；Z：启动 / 停止该段逐句朗读。等价于点段首「段循环 / 逐句循环」按钮（`onLoopParagraph` / `onSentenceLoop`），要求无修饰键且焦点不在输入框内；由 `hoveredPara` 决定目标段                                                            | `ArticleReader.onReadingKeydown`                                      |
| ← / →（段循环中）                    | 上一句 / 下一句，复用笔记卡片句子 `sentenceList`，仅在循环段内切换（回绕）；仍循环整段或原选区，只把当前一遍起点跳到目标句，读到段末回卷时回到段首 / 选区首；↑ / ↓ 仍切段                                                                                                                                                                                                                            | `ArticleReader.onReadingKeydown` → `switchLoopSentence(delta)`        |
| ↑ / ↓（段循环中）                    | 上一段 / 下一段，首尾回绕（首段 ↑ 到末段、末段 ↓ 回首段），跳过空段；切完立即循环新段整段、不继承原选区子段；← / → 仍段内切句                                                                                                                                                                                                                                        | `ArticleReader.onReadingKeydown` → `switchLoopParagraph(delta)`       |
| Z（悬停笔记卡片时）                  | 启动 / 停止该卡片英文对应正文句的循环朗读，等价点卡片右上角「循环播放该句」按钮（`toggleCardLoop`）；由 `hoveredCardIndex` 决定目标卡片，要求无修饰键且焦点不在输入框内；与正文悬停段落的 Z 天然互斥（鼠标只在一处）                                                                                 | `NotePanel._noteAnnotKeyHandler`                                      |
| C（悬停笔记卡片时）                  | 从该卡片英文对应正文句的**句首**切入朗读整个段落，读到段尾后**回卷所在段段首**重播（首遍从句首起，后续从段首起；复用整段音频不另合成，读到后续笔记句时联动高亮对应卡片），再按停止；定位不到正文则提示。由 `hoveredCardIndex` 决定目标卡片，与正文悬停段落的 C（整段循环）及卡片 Z（句循环）互斥，经 `sentenceState.cardParaLoopNonce` 通知 `ArticleReader` 启动                         | `NotePanel._noteAnnotKeyHandler` → `ArticleReader.playParagraphFromSentence` |
| 空格（朗读中）                       | 暂停 / 继续当前音频；输入框 / textarea / contenteditable 内不拦截，非朗读状态不生效                                                                                                                                                                                                                           | `ArticleReader.onReadingKeydown` → `useReadAloud.togglePause`         |
| ← / →（逐句朗读中）                  | 上一句 / 下一句，可跨段；切完立即循环朗读新句、到头 / 尾回绕，定位不到的笔记行跳过；输入框 / textarea / contenteditable 内不拦截                                                                                                                                                                              | `ArticleReader.onReadingKeydown` → `switchSentence(delta)`            |
| ↑ / ↓（逐句朗读中）                  | 上一段 / 下一段，在正文出现顺序中含可朗读笔记句的段之间切换、首尾回绕；切完立即循环朗读目标段第一句；输入框 / textarea / contenteditable 内不拦截                                                                                                                                                              | `ArticleReader.onReadingKeydown` → `switchSentenceParagraph(delta)`   |
| ← / →（全文朗读中）                  | 上一句 / 下一句，按正文句子序列（笔记英文行定位）把续读起点跳到目标句句首；保持全文模式顺序朗读、末尾仍回卷第 1 段，不退出全文；输入框 / textarea / contenteditable 内不拦截                                                                                                                                                                              | `ArticleReader.onReadingKeydown` → `switchFullSentence(delta)`        |
| ↑ / ↓（全文朗读中）                  | 上一段 / 下一段，在正文非空段之间切换、首尾回绕；从目标段段首继续全文顺序朗读、末尾仍回卷，不退出全文；输入框 / textarea / contenteditable 内不拦截                                                                                                                                                              | `ArticleReader.onReadingKeydown` → `switchFullParagraph(delta)`       |
| Enter                                | 悬停普通笔记卡片时进入该卡片重新录入（优先于匹配跳转，集中卡片只读不触发）；否则有反向正文高亮则在命中间循环跳转，笔记匹配卡片滚动到下一个（输入框内不拦截）；逐句循环播放时也走此逻辑 | `NotePanel._enterNavHandler` → `startEdit` |
| Backspace（悬停笔记词汇项）           | 普通卡片词汇项悬停即显示霓虹高亮，此时按 `Backspace` 直接删除该词条并立即落库（整篇重新 `serializeNotes` → `saveNotes`）；只删词条及其重点标记，收藏状态不变；输入区 / textarea / contenteditable / 编辑态 / 集中卡片视图不拦截 | `NotePanel.bindBackspaceDelete` → `deleteHoveredVocab` |
| Tab / Shift+Tab                      | 原文界面（笔记侧栏可见 `visible`、非 `reviewMode`、集中卡片未打开）快速打开收藏集中卡片；打开后在「批注 / 重点 / 收藏」三视图间循环切换；输入框 / contenteditable 内不拦截，保留原生焦点移动                                                                                                                  | `NotePanel.bindTabSwitch`                                             |
| Enter / Shift+Enter                  | 笔记输入区内：解析保存 / 换行                                                                                                                                                                                                                                                                                 | `NotePanel.onEnterKey`                                                |
| Enter / Shift+Enter                  | 单卡片重新录入区内：保存该卡片 / 换行（悬停卡片按 Enter 进入编辑后，编辑态悬停卡片范围按 Enter 即保存，无需聚焦输入框）                                                                                                                                                                                                                          | `NotePanel._enterNavHandler`（悬停卡片） / `onEditEnterKey`（输入框） |
| Esc                                  | 朗读中（含暂停 / 合成等待）**立即停止朗读**，不关浮层 / 不退出文章；非朗读时：单卡片重新录入时取消编辑（优先于关闭集中卡片，含三栏批注集中 / 重点集中两个视图），文章页全局 Esc 在编辑态让位只取消录入不退出文章，其余按「有浮层关浮层、无浮层退出文章」处理。复制工具条可见 / 焦点在输入框时让位给各自 Esc 处理                | `ArticleReader.onReadingEscape`（捕获阶段）/ `NotePanel._escCloseHandler`（`ArticlePage.onAnnotShortcut` 让位） |
| 右键（笔记卡片**英文区**）           | 进入该卡片「修改」重新录入（沿用卡片级右键逻辑）                                                                                                                                                                                                                                                              | `NotePanel.onCardRightClick`                                          |
| 右键（笔记卡片**中文区**）           | 切换该卡片「收藏」态（星标显示在卡片左上角，点击星标亦可取消；收藏为内容拷贝，按 `articleId` 存服务端 `note_favorites`；切换不再弹消息，仅以卡片左上角星标的出现 / 消失作为反馈     | `NotePanel.onCardFavorite`                                            |
| ↑ / ↓（重点集中视图）                | 打开卡片或切到重点集中视图且尚无选中项时，默认选中第一张含重点的笔记，右侧边栏直接显示；在左侧重点词汇列表里逐项切换选中项，右侧边栏笔记卡片同步切换并滚入视野；到头 / 尾停住；输入框内不拦截                                                                                                               | `NotePanel.toggleMarkedPanel` / `switchMarkedView` → `NotePanel._noteAnnotKeyHandler` → `moveMarkedSelection(delta)` |
| Z（重点集中视图）                    | 循环朗读右侧边栏当前笔记对应的正文句（等价点侧栏朗读按钮），再按停止；定位不到正文则提示；输入框内不拦截                                                                                                                                                                                                    | `NotePanel._noteAnnotKeyHandler` → `toggleCardLoop(activeNoteIndex)`   |
| ↑ / ↓ / Enter                        | 手动查词卡片联想词导航与选中；**联想层不响应 Esc**（Esc 交由文章页全局处理，不碰查词卡片）                                                                                                                                                                                                                    | `ManualWordCard`                                                      |

**生效边界（`ArticlePage.onAnnotShortcut` 的守卫顺序，决定哪些键会被吞掉）**：

函数内分两段，**只有后段的正文标注类才受侧栏让位影响**：

1. **① 控制类前置段**（T / Ctrl+Shift+Z / Space / i / q / Esc）：不依赖正文选区，
   **不受「侧栏 / 笔记选区让位」影响**，因此在笔记 / AI 面板内同样可用（详见下方「笔记 / AI 面板内复用」）。
2. 编辑态（`isEditing`）→ 只处理 Ctrl+Enter / Ctrl+S，其余 return。
3. `document.activeElement` 为 `INPUT` / `TEXTAREA` → return
   （**Esc 与 Ctrl+Shift+Z 的判断在它之前**，故这两个键在输入框内仍然生效）。
4. **② 正文标注类（E / W）**：焦点在侧面板内（`e.target.closest('.side-panel')`，含左侧笔记 / 右侧 AI 面板）→ return；
   选区落在笔记面板（`.note-root`）内 → 同样 return。这两处让位是笔记面板能正常输入、
   且笔记英文行的 e / w 交由 `NotePanel` 自己监听处理的前提。

> 输入类元素（`INPUT` / `TEXTAREA` / contenteditable）内的按键一般不会被文章快捷键拦截，但 Esc 与 Ctrl+Shift+Z 是例外（见上）。
> 例外中的例外：单卡片重新录入区（`.card-edit`，仅在 `editingIndex >= 0` 时渲染）内 Esc 由 `NotePanel._escCloseHandler` 消费，文章页在 Esc 分支开头即让位，只取消录入、不退出文章。
> 「方向键 / PgUp / PgDn / Home / End 翻页」为多页阅读视图时期的旧快捷键，随滚动式阅读已移除。
> `b` 键当前无任何绑定（`ArticleReader` 无键盘逻辑，`ArticlePage` 的历史残留注释已清理）。

**笔记 / AI 面板内复用（无需切回正文即可开关）**：以下**控制类**快捷键由 `ArticlePage.onAnnotShortcut` 的**① 控制类前置段**统一处理，不参与侧栏 / 笔记选区让位，因此焦点落在侧面板（`.side-panel`，即左侧笔记或右侧 AI 面板）内时同样生效：

| 快捷键       | 功能                                                 | 处理位置                               |
| ------------ | ---------------------------------------------------- | -------------------------------------- |
| T            | 开关自动单词查询（自动查词，要求无修饰键）           | `ArticlePage.onAnnotShortcut` ① 前置段 |
| Ctrl+Shift+T | 开关悬停查词（精确匹配，不带 Alt / Meta）            | `ArticlePage.onAnnotShortcut` ① 前置段 |
| Ctrl+Shift+Z | 开关手动查词卡片（缺省开启但状态持久化、下次进入恢复退出前状态；无视输入框，随时可调用） | `ArticlePage.onAnnotShortcut` ① 前置段 |
| i            | 开关书签索引面板                                     | `ArticlePage.onAnnotShortcut` ① 前置段 |

> 历史实现曾由 `NotePanel._sideShortcutHandler` 经 `annotationBridge.shortcuts` 接管；因它与 `ArticlePage` 各自判断是否让位，
> 容易形成「两边都不管」的死角（表现为在笔记里选中英文后按 T / i 无反应），故已统一回单一 handler。

守卫：焦点在 `INPUT` / `TEXTAREA` 内时，单字母（T / i）与 `Space` 不触发（保护输入）；`Ctrl+Shift+Z` 按正文习惯无视输入框仍生效。笔记英文行内的 `e` / `w` 标注仍由 `NotePanel` 原有监听处理（见下），不受此表影响。

### 统一反馈层（消息提示 / 结果弹窗 / 确认框）

全站不再使用浏览器原生 `alert` / `confirm`。`src/utils/feedback.js` 基于已全局注册的 Element Plus 提供三类 API：

| API          | 用途                                                                   | 实现                                                    |
| ------------ | ---------------------------------------------------------------------- | ------------------------------------------------------- |
| `notify*`    | 短消息（success / error / warning / info），错误默认 6 秒、其余 3.2 秒 | `ElMessage`；PDF 导出的常驻进行中提示也复用同一外观     |
| `showResult` | 导出 / 导入完成的结构化结果：标题 + 副标题 + 统计卡片 + 跳过提示       | `ElMessageBox.alert`，`message` 传 VNode                |
| `askConfirm` | 不可逆操作二次确认，Promise 化，取消 / 关闭一律返回 `false`            | `ElMessageBox.confirm`；`danger: true` 时确认按钮为红色 |

`message` 全部用 `h()` 构造 VNode，不启用 `dangerouslyUseHTMLString`，避免文件名 / 后端错误消息里的 HTML 被解析。所有 `ElMessage` 统一从**页面左上角向右滑入**显示：通过 `src/main.js` 的 `ElConfigProvider` 设置 `message.placement = 'top-left'`、`message.offset = 66`（EP 默认 16，整体下移 50px；用 offset 而非 CSS top 以保留多条消息自动堆叠），并在 `src/assets/base.css` 覆盖默认动画为 `translateX(-120%) → 0`（`is-center` / `is-right` 也兜底到左上角）。`base.css` 同时统一 `.el-message` 卡片外观与 `.fb-message-box` 弹窗的圆角 / 阴影 / 按钮配色；面板内确认框可通过 `askConfirm({ appendTo, modalClass, customClass })` 挂到指定容器（`appendTo` 传最近的 `.side-panel`，遮罩与弹窗以 `position: absolute; inset: 0` 限制在面板内：AI 释义面板用 `ep-confirm-overlay` / `ep-confirm-box`，笔记面板用 `note-confirm-overlay` / `note-confirm-box`）。PDF 导出进行中状态用常驻（`duration: 0`）提示「正在导出 PDF…」，完成/失败后再关闭并更新结果消息。

---

## 收藏功能

- 文章卡片右上角 SVG 书签图标，点击切换收藏状态
- 后端 `favorites` 表，`article_id` 为主键且外键级联删除
- Pinia Store: `favoriteIds` (Set)、`loadFavorites()`、`isFavorited()`、`toggleFavorite()`
- 启动 `FileExplorer` 时自动调用 `store.loadFavorites()` 加载收藏数据
- API: `GET /api/favorites`（获取所有收藏 ID）、`POST /api/favorites/:articleId`（切换收藏）

---

## 右键菜单

两套菜单共用 `activeMenu`（`'card'` 文章卡 / `'context'` 文件夹区），任一打开即挤掉另一方。

**文章卡片**（`ArticleCard.vue`，`@contextmenu.prevent.stop` 阻止冒泡到下层菜单）：

| 菜单项     | 行为                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ✏ 重命名   | 标题就地变 `<input>`；Enter 确认 / Esc 取消 / blur 确认 → `store.updateArticle(id, { title })`                                                                                        |
| 📁 移动到… | 二级面板：`← 返回` + 目标文件夹列表（排除 `root` 与当前文件夹，按名称排序）；无可移目标时提示「无可移动的目标文件夹」                                                                 |
| 🗑 删除    | 弹出**顶部通知条**（Teleport 到 body）：图标 + 「删除文章」标题 + 「确定删除《标题》？此操作将永久删除、不可恢复。」+ 确认 / 取消 → `store.deleteArticle`；卡片化外观与统一反馈层一致 |

**文件夹 / 空白区**（`ContentArea` → `FileExplorer` → `ContextMenu.vue`）：

| 触发位置   | 菜单项                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------- |
| 文件夹卡片 | 新建文件夹 / 重命名 / 删除（`root` 隐藏后两项）/ 导出文件夹 / 导出全部文件夹 / 导入文件夹 |
| 空白区     | 新建文件夹 / 新建外刊 / 导出全部文件夹 / 导入文件夹                                        |

删除文件夹与回收站「永久删除」均走 `src/utils/feedback.js` 的 `askConfirm` 统一确认弹窗（危险按钮为红色）：前者提示「其下所有子文件夹与文章将一并移入回收站」，后者提示「其下文章也将被永久删除，此操作不可恢复」。

---

## 三栏文章页（左笔记 / 中正文 / 右 AI）

文章页（仅 `route.name === 'article'`）由 `App.vue` 渲染为三栏 flex 布局 `.article-layout`（CSS 变量 `--side-panel-w: clamp(280px, 28vw, 520px)`）：

- **左侧笔记面板**：`<aside class="side-panel side-panel-left">` 内常驻 `NotePanel.vue`（`:visible="true"`），以 `articleId` 为粒度读写笔记；见下方「笔记面板」章节
- **中间正文**：`<div class="article-center">` 内 `<router-view />` 渲染 `ArticlePage`（工具栏 + `ArticleReader` / `ArticleEditor`），正文在剩余宽度内居中（`ArticlePage` 的 `.page-inner` 不再有 `54vw` 收缩态）
- **右侧 AI 面板**：`<aside class="side-panel side-panel-right">` 内 AI 面板，四个站点定义见 `App.vue` 的 `SIDE_SITE_DEFS`：

  | 站点 | URL / 渲染 |
  | ---- | ---------- |
  | 元宝 | iframe `yuanbao.tencent.com/chat/naQivTmsDa` |
  | 豆包 | iframe `doubao.com/chat/` |
  | 本地 | `LocalChatPanel.vue` + `LocalChatSidebar.vue`（左侧可折叠会话栏参考元宝 + 居中定宽消息列；本地模型多轮聊天 + 全局会话列表（localStorage 持久化，新建 / 切换 / 删除），支持 Markdown/数学公式输入预览与输出渲染，调 `POST /api/ai/chat` `mode:'chat'`） |
  | AI 释义 | `AiExplainPanel.vue`（顶栏左侧会话列表按钮展开覆盖式抽屉 `LocalChatSidebar.vue`，按文章分组的二级表：一级文章标题 + 对话数可折叠 / 悬停 ✕ 删除整组（二次确认）/ 二级该文章下的释义对话 / 悬停 ✕ 删除单条（二次确认），不占固定列；顶栏「N 个对话」/ 清空（二次确认）+ 空状态提示 + 当前选中会话的 `LocalExplainCard.vue`；每次释义及其追问为一次对话，记录带 `articleId` / `articleTitle` 快照，持久化到 `localStorage['aiExplainConversations']`；正文触发释义时自动切到此站点） |

  元宝 / 豆包 iframe **常驻 DOM**，本地面板与 AI 释义面板同样常驻组件（`v-show`），切换仅显隐、不重建（避免重新登录 / 保留聊天会话）；站点切换用 Element Plus `el-button-group`，当前站点 `type=primary` 高亮。千问 / DeepSeek 已移除，无外部打开入口与占位分支。**当前站点记忆在 `localStorage.sidePanelState`（`local` / `explain` 同样持久化），切换时写入、下次进入仍保持上次所选站点**。正文右键的「AI 解释」与无选区工具条的「✦ 解释本句」（`mode:'sentence'`，发送整段 + 当前悬停句）、「✦ 总结该段」（`mode:'summarize'`）结果**全部显示在右侧独立「AI 释义」站点**（不再有浮动卡片；触发时自动切到「AI 释义」站点，见「AI 释义」与 [LOCAL_AI.md](./LOCAL_AI.md)）

- **面板样式**：两块 `.side-panel` 均 `height: 100vh` 常驻；左面板圆角 `0 12px 12px 0` + 右向阴影，右面板圆角 `12px 0 0 12px` + 左向阴影；`border: 1px solid #d4c5b0`（左面板 `border-left: none`、右面板 `border-right: none`）
- **无开关**：原工具栏「AI」「笔记」按钮、L / k 快捷键、`showSidePanel` / `panelMode` provide 与 `togglePanel` 互斥逻辑均已移除，`ArticlePage` 的 `.page-inner.shifted` 收缩样式也已移除；左右面板始终展开
- **层级（z-index）**：两块常驻侧栏 `.side-panel` 为 `9000`（各自形成层叠上下文），因此上层浮层必须高于它或脱离该上下文：
  - `NotePanel` 的全屏集中卡片 `.marked-panel`（收藏 / 重点 / 批注）**Teleport 到 body** 并 `z-index: 9300`（否则作为左侧面板子元素会被右侧 AI 面板盖住）；
  - `BookmarksPanel`（从视口左缘滑出的书签面板，`i` 快捷键 / 左侧书签按钮）`9600 / 9601`（低于它会被左侧笔记面板整块盖住，看起来像按钮与快捷键失效）；
  - `AudioStatusPanel`（音频准备情况）`left: calc(var(--side-panel-w, 0px) + 72px)`、`z-index: 9600`（原 `left: 72px; z-index: 1100` 会被左侧笔记面板遮挡）；
  - `main.js` 给 Element Plus 传 `zIndex: 10000`：ElMessage（左上角提示）/ ElMessageBox / 下拉菜单默认起点 2000，低于侧栏时会被挡住
- **状态注入**：`App.vue` 通过 `provide()` 暴露给文章页：

  | key                 | 类型                    | 说明                                                                                                  |
  | ------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------- |
  | `currentArticleId`  | `ComputedRef<string>`   | 当前文章 ID（取自路由参数）                                                                           |
  | `noteSearchText`    | `Ref<string>`           | 正文选中的查找文本                                                                                    |
  | `noteSearchScope`   | `Ref<{noteIndex}\|null>` | 正文划词起点所在笔记卡片下标，由 `ArticleReader` 复用 `sentenceList` 算出；`null` 表示不在任何笔记句内，退回全文查找 |
  | `noteSearchNonce`   | `Ref<number>`           | 每次选中自增，保证同文本也能重新触发查找                                                              |
  | `readerSearchText`  | `Ref<string>`           | 笔记中选中的查找文本（反向联动）                                                                      |
  | `readerSearchScope` | `Ref<{noteIndex}\|null>` | 笔记划词所在卡片下标，供 `ArticleReader` 复用 `sentenceList` 把正文命中限定在**同一句**；`null` 表示全文查找（`?q=` / 定位不到句） |
  | `readerSearchNonce` | `Ref<number>`           | 每次笔记选中自增，保证同文本也能重新触发正文高亮                                                      |
  | `readerHit`         | `reactive({ index })`   | 正文反向高亮当前定位到的命中下标，由 `App` 共享给 `ArticleReader` / `NotePanel`                       |
  | `annotationBridge`  | `Ref<Object>`           | 文章页注册的批注能力桥（含 `findTextInParagraphs`），笔记英文行据此与正文互为镜像、并供逐句朗读定位 |
  | `noteSentences`     | `Ref<{text,chinese,noteIndex}[]>` | NotePanel 解析的笔记英文行 + 对应中文行（noteIndex = 原笔记卡片下标，空英文行过滤后仍不错位），供 ArticleReader 逐句朗读定位到正文句子，text / chinese 供朗读双语字幕（英文上、中文下）使用 |
  | `sentenceState`     | `reactive({ noteIndex, cardLoopNoteIndex, cardLoopNonce })` | 逐句朗读当前句对应的笔记卡片下标（ArticleReader 写、NotePanel 读，滚动定位 + 高亮）；`cardLoopNoteIndex` / `cardLoopNonce` 是笔记卡片「循环播放该句」请求（NotePanel 写目标卡片 + 自增 nonce，ArticleReader watch 后在正文句子序列找对应句循环播，与正文朗读互斥） |
  | `activeSearchMode`  | `Ref<string>`           | 仅记录最后一次联动方向；选区消失时 `App.clearActiveSearch()` **同时清除正文与笔记两侧高亮**并重置为空 |

---

## 笔记面板（NotePanel.vue）

独立笔记组件，常驻**左侧**面板（`App.vue` 三栏布局 `.side-panel-left` 内，`:visible="true"`），以 `articleId` 为粒度读写笔记。

**侧栏内快捷键**：控制类快捷键（T / Ctrl+Shift+Z / Space / i / Esc）统一由 `ArticlePage.onAnnotShortcut` 的**① 前置段**全局处理，焦点在笔记 / AI 面板（`.side-panel`）内时同样生效，输入框内不触发单字母；依赖正文选区的 E / W 让位给笔记英文行，由 `NotePanel._noteAnnotKeyHandler` 处理（面板内 Enter / Esc 亦由 `NotePanel` 自己接管）。完整映射见上方 [快捷键](#快捷键) 章节。

历史实现曾由 `NotePanel._sideShortcutHandler` 经 `annotationBridge.shortcuts` 接管，因与 `ArticlePage` 各自判断让位容易形成「两边都不管」的死角（在笔记里选中英文后按 T / i 无反应），现已统一回单一 handler。

> 笔记 / 重点走的是**独立接口**、且由 `NotePanel.vue` 直接 `fetch` 调用（不经 `src/api/index.js`）：
> `GET/PUT /api/articles/:id/notes`、`GET/PUT /api/articles/:id/marks`。
> PDF 导出按钮同样直接 `fetch` 只读 `GET /api/articles/:id/marks`（`article` 对象不含 `marks`），
> 保证刚标记完、未刷新页面时也能同步标红，见 [PDF_EXPORT.md](./PDF_EXPORT.md)「重点词汇标红（marks）」。

**收藏句加粗（正文 + 视频）**：收藏卡片的英文行经 `favoriteState`（App 用 `reactive` 提供）共享给 `ArticleReader`，用 `annotationBridge.findTextInParagraphs` 投影成段内字符区间，`applyFavoriteBold` 按区间切 `renderParts` 并加 `favorite` 标志，模板渲染 `.favorite-bold`（`font-weight:700`），可与批注色 / 下划线 / 朗读高亮叠加。字重变化不改变段盒尺寸，`RedLineOverlay` 的 `ResizeObserver` 不会触发，故 `ArticleReader` watch `favoriteState.englishList`，在 `nextTick()` 后调用 `RedLineOverlay.redraw()` 按文本锚点重算红线像素位置，避免收藏切换后红线底纹偏移。视频样片 `VideoDemoPage` 加载时并行 `fetchNoteFavorites`，`useVideoDemo.generate({ favorites })` 用同一 `findTextInParagraphs` 定位后并入 `buildMarkRanges` 的 `favorite` + `bold` 维度，按笔记面板「蓝 Blue」样式画浅蓝底 `#dbeafe` + 深蓝字 `#1e3a5f`；底色优先级当前词黄底 > 收藏蓝底，字色优先级红粗 > 收藏深蓝 > 当前词深色 > 正文色。Canvas 测量与绘制都按 `bold` 选 700/600 字重，避免粗体实际更宽吃掉后面空格造成词粘连。后端接口不变，新增前端封装 `fetchNoteFavorites` 与 `fetchNoteMarks`；生成结果的 `subtitleCues` 额外携带 `noteIndex`，`buildVocabCues` 据此取同下标笔记卡片的 `vocabRaw` 并按 `\` 切成词汇项，`drawVocabPanel` 在 `burnVocabPanel` 开启时每帧把当前句词汇烧录到画面右侧贴满上下右边缘的固定栏（关闭时正文排版宽度由 1356px 扩至 1728px）：每项为浅灰边框 + 白底 + 圆角卡片（无前导点、无标题），卡片左右贴栏边、文字留内边距；单句过多时按卡片边界分页，每页显示时间 = 当前句 cue 时长 / 页数，到点整页跳转、下一句回第一页；已重点词 `#ff1f1f` 红色加粗、不写回 `marks`；正文宽度同步压缩避免遮挡。`subtitleCues` 另携带段内字符区间，`buildAnnotationCues` 把当前句重叠的 `highlight` / `underline` 标注（含原文 + `note`）投影到右栏上方独立「标注」卡片组：高亮黄系 / 下划线红系边框与更淡的浅底、标注与词汇之间只留白不画分割线，当前句开始时一次性全部展示，批注 `note` 中的 `\n` 保留为独立行；标注与词汇卡片一起参与分页、共用每页显示时间，下一句重置。

**正文段落已读标记**：`ArticleReader` 无选区右键弹出的 `copy-original-toolbar` 在原「复制当前段 / 全文」之外用单个按钮「标记已读 / 取消已读」切换右键命中的 `.para-block` 下标（`copyToolbar.para` = `paragraphSegments` 段下标）的已读态，写入服务端 `articles.read_paragraphs`（JSON 段下标数组）。组件挂载与切文章时 `loadReadParagraphs()` 经 `fetchReadParagraphs` 拉取，`readParagraphs` ref 判已读；点按钮 `toggleParaRead()` 先乐观更新本地数组再 `PUT /api/articles/:id/read-paragraphs` 整体覆盖，失败回滚并提示，`readParasToken` 防止切文章时旧响应覆盖。已读段在 `.para-block` 上加 `.para-read`，由 `::after` 在**右上角常态显示绿色「已读」字样**（`#3cbf1b`），与左上角段号 `::before` 同款 10px 微软雅黑字样（「第N段」也从原 hover 才显示改为常态显示，且只统计段尾为 `.` 的行）；两者都绝对定位、不占文档流 / 不吃鼠标事件，不给正文加线框、不改字形尺寸。**仅手动标记**，朗读完成不改已读态。文件夹包导出 / 导入 / 预检同步 `readParagraphs`（`server/folderBundle.js`，`parseReadParagraphs` 过滤非法下标），换机迁移不丢。

**段下中文翻译区**：每个 `.para-block` 内 `<p class="article-para">` 之后可渲染 `<div class="para-translation">`，默认折叠不渲染；右键工具条的「中文翻译 / 隐藏中文」按钮调 `toggleParaTrans()`，只对该次右键所在段（`copyToolbar.para`）切换 `transOpenParas`（展开段下标数组），其它段不受影响，切文章时清空回默认折叠。译文由 `paraTranslations` computed 基于 `sentenceList`（笔记英文行 → 正文落点）把同段笔记句的 `chinese` 按正文出现顺序拼接成一段，`paraTranslation(i)` 取不到时显示「该段暂无中文翻译（笔记区未收录对应译文）」占位。**翻译区仅阅读、不被红线处理**：`RedLineOverlay` 的文本测量根 `_textRoot(block)` 对 `.para-block` 只取 `.article-para`（排除 `.para-translation`），并在 `collectSelectionLines()` 中当选区起点 / 终点落在 `.para-translation` 内时直接返回，故选区加线（`r` 键 / 自动加线）与已有红线重绘都不覆盖翻译文字；同时 `useAnnotations.onMouseUp()` 对 `.para-translation` 内松手直接返回，不再调用 `applyExpandedSelection()`（中文无空白 / 连字符边界，会把选中的一两个字自动扩展成整段译文）与划词查词，`ArticleReader.onReaderMouseUp()` 也跳过翻译区选区到笔记的联动。

**英文行批注渲染（与正文互为镜像）**：`englishSegments()` 用批注文本在英文行中的命中区间做**边界点切分**，
每个片段携带**全部覆盖它的批注**（`anns`），从而实现高亮与下划线**在同一处叠加**：

- `class` = 全部覆盖批注的类型并集（可同时含 `highlight` + `underline`）；
- 背景色取覆盖批注中 `highlight` 自身的 `color`；
- 主批注按 `highlight(3) > underline(2)` 取，用于卡片交互（与正文 `pMap` 一致）。
- **片段 `key` 必须用「起点偏移」`seg.start`，不能用数组索引**：叠加 / 删除批注会改变片段划分，
  索引 key 会让 Vue 按位置复用旧节点，导致叠加样式不刷新（要刷新页面才显示）——与正文 `ArticleReader` 同一约定。
- **搜索高亮（正文选中 → 笔记高亮）复用同一套切分**：`englishSegments()` 先在整行用 `noteSearch` 算好搜索命中区间，再与批注边界合并统一切分，每个片段带 `match` 标志、`pieceHtml(seg)` 命中则包 `<mark class="note-hit">`。这样选中词即便**跨批注边界**也能被完整高亮（早期实现对各片段单独 `indexOf`，跨边界时整词匹配失败、漏高亮）。`highlight()` 仍用于中文行 / 词汇项（无批注切片，单元素匹配即可）。

**定位规则（叠加正确性的关键）：与正文一样用坐标，不用文本匹配**

正文 `ArticleReader` 直接用批注自带的段内偏移（精确坐标）；笔记侧若改用 `indexOf` 猜位置，
同一文本在句中出现多处时必然歧义 —— 这就是叠加错位与孪生错位的**根因**。故 `englishSegments()` 改为：

1. `lineAnchor(text)`：定位该英文行在正文中的落点（`findTextInParagraphs`，normKey 为等长替换，偏移可直接用）；
2. 批注 **投影**到本行：仅取同段落的批注，`start = max(0, a.startOffset − base)`、
   `end = min(行长度, a.endOffset − base)`，跨出行边界的部分被裁掉；
3. 再用投影后的区间做边界点切分（切分逻辑与正文完全相同）。

> 这样一来，包含 / 叠加 / 同一文本多处出现都无需任何启发式推断，天然正确。

**回退**：仅当英文行在正文中定位不到（笔记自行改写、跨段、正文已改动）时才退回文本匹配
（`if (!anchor && !hits.length)`），并用 `selectionText.findWholeWordMatches` 按完整词边界取全部命中，
保证镜像仍显示且不会把 `heir` 误挂到 `their`（位置可能不精确）。本行定位成功但投影为空 = 本行无批注，
不做文本兜底；搜索命中区间 `matchRanges` 同样按完整词边界计算，避免选中 `heir` 时 `their` 也被蓝底命中。

**缓存**：`lineAnchor` 用 `WeakMap`，以 `paragraphs` 数组**本身**为键 ——
正文不变时 computed 引用稳定即命中缓存（否则每行每次渲染都要扫一遍正文，卡片多时明显卡顿）；
正文一改 computed 重算、引用变化 → 缓存自动失效。桥因此额外暴露 `paragraphs`。

**标注侧也走正文坐标（与显示同源）**：在笔记英文行选中文字按 E/W 或右键标注时，
`selectionRangeInEnglishRow()` 把选区换算成**正文坐标**：
先 `lineAnchor(整行文本)` 拿到本行在正文中的落点，再取选区在行内的偏移（`Range` 量整行内容），
相加得 `paragraphIndex + startOffset + endOffset`，最后调桥 `annotateRange(pos, …)` → `annotateAt()`
**直接在正文里建批注**，全程无文本匹配。

- 笔记英文行只是正文的**镜像**：它自己不参与任何匹配 / 定位决策，标注执行一律落在正文；
  显示侧 `englishSegments()` 与标注侧 `selectionRangeInEnglishRow()` 共用同一套 `lineAnchor + 行内偏移`，
  所以「看到的位置」与「标注落到正文的位置」天然一致。

**笔记英文行的标注叠加限制已完全移除**：`NotePanel.doAnnotate` 原有「下划线禁止落在已有高亮区域上」检查（连同 `hasHighlightOverlap()` 与临时开关 `tempAllowAnnotOverlap`）已删除，选区与已有高亮重叠时可直接叠加下划线。笔记侧与正文侧规则一致：**不同类型自由叠加**，仅底层 `useAnnotations.createAnnotation` 保留「同种类型不可重叠」（`a.type === type` 时拒绝），避免重复批注数据。

- 换算失败（英文行在正文中定位不到：笔记自行改写 / 跨段 / 正文已改）时，才回退到 `annotateText()`
  做文本匹配（`outerId` 取选区所在 `.annotated` 覆盖批注中正文区间最长者，缩小范围），保证仍能标注。
- `annotateAt()` 抽出为笔记 / 正文标注的统一落点：夹到段落范围、校验区间有效、复用 `createAnnotation`。

**`data-annot-id` 必须写全**：片段的该属性写**所有覆盖批注的 id（空格分隔）**，
查询用属性选择器 `~=`（`[data-annot-id~="<id>"]`）。只写主批注 id 时，被压在下层的那条在 DOM 里没有落点，
新建标注后 `locateCard()` 找不到元素 → 卡片不弹出 / 落到兜底位置；正文「删高亮后自动弹剩余标注卡片」
（`useAnnotations.deleteAnnotation`）同样依赖它。`ArticleReader` 与 `NotePanel` 两处写法须保持一致。
另：`showAnnotCardForAnnotation()` 里匹配时要按**空格分隔取其中一个**（`split(/\s+/).includes(id)`），
不能用全等 —— 叠加处该属性是多值。

**新建标注后卡片要「锁定」**：一处叠了两种标注时主批注按 `highlight > underline` 取。
在**高亮区域标下划线**，新建的是下划线，但鼠标仍停在英文行上，
`onAnnotMouseEnter` 的 200ms 定时器会把卡片切回主批注（高亮）—— 表现为刚标注的下划线
看不到自己的注释框（反过来「在下划线中标高亮」不受影响，因为新建的正好是主批注）。
解决靠**两条**措施（缺一不可）：

1. **最近新建优先**（治本）：`useAnnotations` 维护 `recentAnnotId`（新建后 8s 内有效）。
   叠加处取「主批注」时，若覆盖批注中含它就直接取它 ——
   `buildParagraphSegments()`（正文）与 `NotePanel.annotPrimary()`（笔记）都遵循这条，
   于是悬停 / 点击拿到的就是刚建的那条，`onAnnotMouseEnter` 的
   `activeAnnotation === annotation` 短路生效，不会被抢。
2. **卡片锁**（治标）：`showAnnotCardForAnnotation()` 与笔记桥 `showCardAt()` 调 `lockCard()`（默认 1200ms），
   锁定期内 `onAnnotMouseEnter` 不切换、`isAnnotEditing` 时不抢。`showAnnotCardForAnnotation()` 的
   `lockCard()` 必须在按 `data-annot-id` 找到目标 DOM **之后**才调用：找不到直接 return 却先加锁，
   会让随后立即悬停被吞掉，表现为「要等锁到期后再悬停才有反应」。
   ⚠️ 锁定期内 `onAnnotMouseLeave` **不能只 `return`**：鼠标已移开就不会再有第二次 leave，
   卡片会永久停在屏幕上。必须等锁到期后**补判一次**（`closeCardIfIdle`）。

`onAnnotClick` 不受锁定影响，仍可立即切到点中的那条。

**数据流**：

```
粘贴结构化笔记 → textarea（Enter 解析保存 / Shift+Enter 换行；支持编号格式与无编号空行分隔英中对照）
   │
   ├── 导入前自动修复 + 逐句校验：英文行仅比正文多一个末尾英文句号「.」且删掉后即能命中时自动删除并回写 rawText（不误删原文句号）；
   │     本次输入每张卡片的英文行经 annotationBridge.findTextInParagraphs
   │     在当前文章正文中定位（忽略大小写与弯 / 直引号差异，与逐句朗读同一规则）；
   │     全部命中 → 准许导入并弹出成功消息（附带自动修复处数）；任一未命中 → 取消导入并弹出失败消息，
   │     输入区下方以列表呈现不匹配句（第 N 句 + 英文预览），点击条目聚焦输入框并选中对应英文行直接改句，不渲染、不写库
   │
   ├── parseRaw() 前端解析：
   │     · 切块：text.split(/\n(?=\d+\.\s?)/)  —— 以「行首 N. 」为界
   │     · 英文 = 第 1 行（去掉 "N. " 前缀）
   │     · 中文 = 第 2 行
   │     · 词汇 = 第 3 行起以「（」或「(」开头的行，去首尾括号后按 \ 分隔
   │     · 副标题 = 英文前 6 个词（超出加省略号）
   │     历史字段：主列表与重点集中右侧边栏均已不展示，仅保留在内存笔记对象中，不入库
   │
   ├── 保存生文本 → PUT /api/articles/:id/notes { notes } → MySQL articles.notes（MEDIUMTEXT，原样存储）
   │     · 添加模式：新文本追加到已存文本之后（\n\n 分隔）
   │     · 修改模式：整体覆盖
   └── 读取 → GET /api/articles/:id/notes → parseRaw() 渲染卡片
```

**存储设计**：数据库只存**用户粘贴的生文本**（与参考项目一致），展示用的结构化数组不入库；解析逻辑集中在前端，后续调整解析规则无需迁移数据。

**导入校验与失败处理**（`NotePanel.onParseClick` / `checkImportAgainstArticle`）：点顶部「解析并渲染」、输入框内同名主按钮（修改模式为「保存修改」），或在 textarea 内按 Enter 时，**先 `autoFixExtraPeriods()` 自动修复末尾多余句号**（按 `splitRawBlocks` 块序逐块检查英文行，编号格式「1. 英文」同样处理；仅当「带句号定位不到、去掉一个 `.` / `。` 后能定位到」才删除并回写 `rawText`，原文自带句号不误删，成功提示附自动去除处数），**再解析本次输入并对每张卡片的英文行逐句校验**：用 `annotationBridge.findTextInParagraphs` 在当前文章正文中定位（与逐句朗读共用同一规则，忽略大小写与弯 / 直引号差异）；修改模式校验整篇，添加模式只校验本次新增。全部命中才 `parseAndRender()` + `saveNotes()` 并弹出成功消息（含句数）；未解析出句子、未拿到原文桥梁 / 正文为空、或任一句定位不到时**直接取消导入**：不渲染、不发请求、输入框内容保留，弹出失败消息（列出前 3 处未匹配句，超出显示总数）并把详情写入输入区错误提示。保存失败同样弹失败消息并回滚预览。单卡片重新录入不经过此校验。

**体积限制与失败处理**（`NotePanel.saveNotes`）：`articles.notes` 为 `MEDIUMTEXT`（16 MB），实际先受 `express.json({ limit: '2mb' })` 约束；前端用 `TextEncoder` 按 UTF-8 字节计算「整篇生文本 / 实际 JSON 请求体」，输入区 `sizeHint` 实时显示已用与剩余容量，提交前预检超限则直接抛错不发请求。保存失败时 `onParseClick` 回滚 `parseAndRender()` 的即时预览、**保留 textarea 内容与错误提示**，并把后端返回的 `message` 拼进错误文案（不再只显示 `HTTP 500`）；单卡片重新录入同样沿用 `if (!ok) return` 保持编辑态。

**列自动补齐**：`db/language_learning.sql` 备份的 `articles` 建表已含 `notes`（`MEDIUMTEXT`）与 `deleted_at`；后端模块加载时的启动 IIFE（`server/index.js` 顶部）幂等补 `notes` / `marks` / `type` / `content` 四列，并通过 `information_schema.COLUMNS` 判断把旧库的 `notes` 从 `TEXT` 升级为 `MEDIUMTEXT`（仅类型不符时执行），`POST /api/init` 幂等补 `deleted_at`。⚠️ 表尚不存在时先启动后端无效（ALTER 失败会被静默忽略），新环境须先 `/api/init` 建表或导入 SQL 备份，再重启一次后端完成补列。

**顶部常驻操作栏**（`flex: 0 0 auto`，不随内容滚动）：`解析并渲染`（primary）/ `修改`（warning）/ `收藏`（warning 实心，与「修改」同款；`toggleMarkedPanel` 开关集中卡片）/ `关闭`（此前为 `重点 N`（danger）且 `:plain` 反映展开态，已改为固定文案 + 实心背景）

**输入区**：添加/修改笔记的输入框以**独立悬浮卡片**在面板顶部弹出（`position: fixed`，`left:16px; top:56px`，宽度 `calc(var(--side-panel-w, clamp(280px, 28vw, 520px)) - 32px)`，与左侧笔记面板等宽），不随笔记列表滚动；textarea 内 Enter 触发解析保存、Shift+Enter 换行。

**全部删除**（`NotePanel.deleteAllNotes`）：输入区 `.btn-row` 的红色「全部删除」按钮，仅在有笔记、有 `articleId` 且非保存中可用。`askConfirm` 危险二次确认（提示将删除全部卡片及其重点标记、已收藏句子副本保留、不可撤销；确认框经 `appendTo` 挂到 `.side-panel` 内，`modalClass=note-confirm-overlay` 让遮罩只覆盖笔记面板、不遮正文）后，`PUT /api/articles/:id/notes {notes:''}` 清空生文本，`PUT /api/articles/:id/marks {marks:{}}` 清除按笔记下标索引的旧重点标记，再复位本地 `notes` / `savedRaw` / 编辑与匹配态、切回添加模式（输入区保持打开便于重新录入），弹成功消息（含删除张数）。笔记清空失败则不删、弹失败消息；标记清除失败时笔记已清空但会提示重试。收藏列表 `note_favorites` 是独立内容拷贝，按既有设计不随之删除。

**交互**：

| 操作                       | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 解析并渲染                 | 顶部主按钮 + 输入框内同名主按钮（修改模式为「保存修改」）；输入区未开则打开（添加模式），已开则先逐句校验英文行与原文对应，全部命中才解析并保存（成功弹消息），否则取消导入并弹失败消息                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 修改                       | 载入数据库生文本，整体覆盖（输入区以顶部弹出卡片打开，宽度保持与左侧笔记面板等宽，弹出层用 `fixed` + `top:56px; bottom:16px; left:16px`（宽度 `calc(var(--side-panel-w, clamp(280px, 28vw, 520px)) - 32px)`）；`.raw-input-full` 用 `flex:1` 撑满卡片剩余高度，textarea 不可手动拉伸）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 全部删除                   | 输入区红色按钮；二次确认框置于笔记面板内、遮罩只盖面板；确认后清空当前文章全部笔记及其重点标记（收藏句子副本保留），成功 / 失败均弹消息；有笔记且非保存中才可用 |
| 关闭                       | 收起输入区                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 保存后                     | 以保存后的完整生文本重新 `parseRaw()` 渲染，保证展示与存储一致；修改模式保存后自动切回添加模式（输入区保持打开，方便继续追加）。**保存成功**弹成功消息；**校验失败**不渲染 / 不写库、保留输入内容；**保存失败**则回滚预览、保留输入内容与错误提示并弹失败消息                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 笔记卡片                   | 主列表卡片仅渲染**英文 / 中文 / Vocabulary**（已移除顶部「编号徽章 + 副标题」头部，顶部导航栏 `#1 #2…` 亦已移除；`Vocabulary & Expressions` 标题也已移除，词汇列表直接跟在中文下方）；重点集中卡片右侧边栏同样已移除该头部，但词汇区仍保留 `.vocab-title`（`Vocabulary & Expressions`）标题                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 悬停 Enter / 右键卡片（重新录入） | 悬停普通笔记卡片按 Enter（或卡片空白处**右键单击**）进入单卡片录入：编辑区自动回填该卡片原文（`serializeNote`，编号取 `index+1`）并聚焦；整块改完按 `Enter`（或点「保存」）即由 `parseRaw` 重新解析，`Shift+Enter` 换行。**操作条（保存 / 取消）仅在编辑态出现**，平时卡片无按钮。⚠️ 词汇项 `<li>` 的右键是**复制**（`@contextmenu.prevent.stop` 阻止冒泡），不会被卡片右键覆盖；卡片内**已选中文字**时右键交还浏览器（便于复制），不进入编辑                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 悬停词汇项 + Backspace     | 普通卡片词汇项悬停即显示霓虹高亮（前导点保持原样），此时按 `Backspace` **直接删除该词条并立即落库**（整篇重新 `serializeNotes` → `saveNotes`，无需进入编辑态 / 无需再点保存）；只移除该词条及其重点标记，其余标记与**收藏状态不变**（与「修改模式重新录入才取消收藏」区分）；输入区 / textarea / contenteditable / 编辑态 / 集中卡片视图下不拦截退格（`bindBackspaceDelete` → `deleteHoveredVocab`）                                                                                                                                                                                                                                                                                                                       |
| 单击词汇项                 | 标记/取消重点（红色加粗），键为 `noteIndex__词汇文本`，**持久化在数据库 `articles.marks`**（`GET/PUT /api/articles/:id/marks`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 收藏（集中卡片入口）       | 顶部「收藏」按钮（`toggleMarkedPanel`）展开/收起全屏**集中卡片**（`markedPanelVisible`）；原文界面（笔记侧栏可见 `visible`、非 `reviewMode`）面板未打开时按 `Tab` 也可快速打开（`bindTabSwitch`，输入框内不拦截）。打开时**恢复上次退出前的视图**（`markedView` 初值从 `localStorage.noteMarkedView` 读取、切换视图时写回，白名单校验，关闭面板不重置），不再每次强制跳到「句子」；首次使用无记录时为三栏批注集中（`annotations`）。卡片头部「批注 N / 重点 N / 句子 N」按钮经 `switchMarkedView` 切换三个视图，都用 `v-show` 保留 DOM。集中卡片打开时按 `Tab` / `Shift+Tab` 在三个视图间循环切换（`bindTabSwitch`，输入框内不拦截，保留原生焦点移动）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 三栏批注集中（默认，只读） | `annotationItems` 取批注桥同一份 `annotations`（按 `paragraphIndex → startOffset → createdAt` 排序、`articleId` 兜底过滤），`annotationColumns` 按 `Math.ceil(n / 3)` 列优先切三列；`.annot-columns` 为三列 grid，从上到下、从左到右按正文顺序排列。格内 `.annot-cell` **只显示被标注的原文** `a.text`，用 `annotClasses / annotStyle` 保留黄色高亮 / 红色下划线；标题带「只读」标签。**只需悬停整行** → `onAnnotCellEnter` 立即在该行下方弹出 NotePanel 自管的 `AnnotationCard`（`:readonly="true"`），仅查看 `note`，禁止点击编辑与 Delete 删除；不走桥的 `onAnnotMouseEnter/Leave`（那条会弹可编辑卡片），故不会回写 `annotations`。移出 150ms 收起、鼠标可移入卡片滚动查看（`onAnnotTipEnter/Leave`），关闭按钮 / Esc（`closeMarkedPanel`）/ 切换视图 / 切换文章都会调 `hideAnnotTip()` 收起。无批注时显示空提示                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 重点集中（切换按钮）       | 顶部「重点」按钮不再直接进入此视图，改由卡片头部「重点」切换按钮进入（`markedView === 'vocab'`）：弹出式只读卡片，汇总所有重点词汇，带笔记编号（纯数字）；单击左侧重点项在右侧边栏显示其所属笔记卡片；**键盘 ↑ / ↓ 在重点词汇列表里逐项切换选中**（更新 `activeNoteIndex`、右侧卡片同步、`moveMarkedSelection` 滚入视野，到头 / 尾停住不回绕，输入框内不拦截）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 重点集中卡片               | 弹出层（`fixed` + `left/top: 0` + `transform: none`，**宽 `100vw`、高 `100vh` 顶满整个网页**），内部滚动，标题带「只读」标签；**只读**：不支持在此取消重点（重点增删仍在原卡片单击词汇），条目文本可选中复制；无重点时显示空提示。**左右平分宽度**：`.marked-body` 中左侧重点列表与右侧边栏各 `flex: 1 1 0` 均分。左侧列表为**中性灰色调（不使用红色）**，当前项 `.marked-item.is-active` 用蓝色（`#409eff`）高亮；右侧边栏笔记卡片内的重点项 `vocab-marked` 仍保留红色                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 重点卡片右侧边栏           | `.marked-body` 为左右布局：左侧重点列表（`flex: 1 1 0`）+ 右侧边栏（`.marked-sidebar`，`flex: 1 1 0` 与左侧平分宽，独立滚动）。边栏由 `activeNote`（当前 `activeNoteIndex` 对应笔记）直接渲染**原笔记卡片结构**（`note-card`：英文 + 中文 + Vocabulary 列表，同样无编号徽章 / 副标题头部，重点项红色加粗），只读；打开卡片时默认显示第一张含重点的笔记，单击左侧重点项经 `selectNote` 切换并高亮（`marked-item.is-active` 蓝）；**朗读**：侧栏卡片右上角循环按钮（`.note-loop-btn`，悬停显示）或按 `Z` 循环朗读当前笔记对应的正文句（复用 `toggleCardLoop(activeNoteIndex)`，再按 / 再点停止，定位不到正文则提示），朗读中该按钮常亮；侧栏卡片除朗读按钮外不提供其它交互入口；无重点时不渲染                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 收藏集中视图（句子）       | 收藏的笔记卡片内容拷贝，只读展示**英文 + 中文**（不渲染词汇列表，与 PDF「句子」片段一致）；卡片头部「编辑」可展开「取消 / 删除」，空态提示「在笔记卡片中文区右键即可收藏该卡片」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 正文选中联动               | 笔记面板打开时，在正文选中/双击文本 → 自动在英文/中文/词汇中查找包含项，精确高亮匹配文字段（`<mark class="note-hit">` 半透明蓝底 `rgba(64,158,255,0.4)`、`color: inherit`，不描边不圆角；当前命中为 `rgba(13,71,161,0.55)`）、滚动到第一个匹配卡片至区域中央；回车滚动到下一个匹配卡片。查找关键词为**单词边界自动扩展后的完整文本**（见下方「选中补全逻辑」）。**逐句精确**：`ArticleReader.selectionNoteIndex()` 用与逐句朗读同源的 `sentenceList`（选区起点所在段 + 段内偏移落在 `[start,end)`）算出 `noteIdx` 写入 `noteSearchScope`，`NotePanel.findMatches()` / `highlight()` / `englishSegments()` 据此只在该卡片内查找与高亮（英文行跨批注边界仍按整行完整词边界算命中），不再同词在别的卡片一起亮；选区不在任何笔记句内时 `scope=null` 退回全文匹配。`:note-search-scope` 以 prop 传给 Options API 的 NotePanel，选区消失时由 `App.clearActiveSearch()` 一并清空                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 笔记选中联动（反向）       | 在笔记的英文/中文区域用鼠标选中文字 → 复用「选中补全逻辑」得到完整词 → `emit('reverse-select', { text, noteIndex })`（noteIndex = 所在笔记卡片下标，英文行 / 中文行都带）→ `App.onReverseSelect` 更新 `readerSearchText` / `readerSearchScope`、递增 `readerSearchNonce` 并把 `readerHit.index` 置 0 → `ArticleReader` 用与**逐句朗读同源的 `sentenceList`**按 `noteIdx` 取该卡片英文行在正文的 `para + [start,end)`（`readerSearchRange`），`displayParagraphs` computed 用 `buildDisplayParagraphs(paragraphSegments, readerSearchText, readerSearchRange)` **只在该句范围内**把段落片段切成 `parts`（命中 part 带全局 `hitIdx`），其它段落 / 其它句子一律不高亮——不再全文 `indexOf` 导致同一单词在别处一起亮；`scope=null`（该句在正文定位不到 / 文件管理器 `?q=` 全文查找）时退回全文语义，由 **Vue 模板渲染** `<mark class="reader-hit">`（半透明蓝底、不描边；命中期间临时隐藏批注视觉，见「匹配视觉层级」）；watch `readerSearchNonce` 只在渲染完成后调 `scrollToReaderHit` 滚到当前命中（`.reader-content` 居中）；**回车在正文命中间循环向后跳转**（`NotePanel.nextReaderHit` 写入共享的 `readerHit.index`，Vue 据此渲染 `.reader-hit-current`，`scrollToReaderHit` 只滚动）。⚠️ **正文高亮完全数据驱动、零 DOM 改写**：旧方案 `highlightMatchesInReader` 用 `splitText` / `replaceChild` / `extractContents` 改写 Vue 托管的 `.annotated` 结构，会把批注文本搬离 span 并造成 vnode 与真实 DOM 失配，表现为「匹配结束后黄色高亮/下划线渲染丢失、刷新页面才恢复」，现已整套移除。⚠️ 反向通道仍用 **emit 上报而非 NotePanel 直接 inject 写入** `readerSearchText`（Options API 的 inject 会自动解包 ref，直接 `.value` 赋值无效）；`readerHit` 则用 **reactive 对象** provide，供 Options API 的 NotePanel 与 Composition API 的 ArticleReader 共享同一份状态，避免解包歧义。回车处理统一在 `NotePanel.bindEnterNav`：**优先反向**（正文存在 `reader-hit` 则滚正文命中），否则正向（滚笔记匹配卡片），避免双监听冲突 |

**单卡片重新录入（悬停 Enter / 右键进入）**：

```
悬停卡片按 Enter（或卡片内右键）→ startEdit(i)：回填该卡片原文（英文 / 中文 /（词汇1\词汇2…），由 serializeNote 统一带编号）
   │
   ├── validateCardInput()：录入格式自检（不通过则提示并撤销，绝不落库）
   │     · 只允许 1 个编号块（出现多个 = 英文中误含「数字. 」等，拒绝）
   │     · 第 1 行英文非空、第 2 行中文非空（中文缺失会让词汇行被当成中文）
   │     · 词汇行必须以（开头、以）结尾（否则被静默丢弃或错位）
   │
   ├── 回环检测（关键）：替换后 serializeNotes() → parseRaw() 再解析一遍
   │     · 整篇解析出的卡片数须与编辑前一致（用编辑前后各自回环数对比，
   │       避免历史数据本身不自洽造成误判）
   │     · 本卡片重新解析后的英文 / 中文 / 词汇须与录入解析结果一致
   │     → 任一不一致即判定会污染后续卡片，撤销且不写入数据库
   │
   ├── 重点标记处理：
   │     · 真正重新录入（英文 / 中文变化或新增词汇）：本卡片原有 marks 全部清空
   │     · 仅删掉几条词汇（英 / 中文未变，新词汇均为原词汇子集）：只丢弃被删词条的 marks，
   │       仍存在的词汇保留红色标记
   │     · 其余卡片标记保留，并按卡片增减数（parsed.length - 1）整体位移索引
   │
   ├── 收藏处理：若原卡片（按「英文 + 中文」匹配，忽略词汇）有收藏副本，保存成功后删除对应副本并 persistFavorites()；
   │     即「重新录入即取消该卡片收藏」——星标熄灭、favoriteList 的 deep watch → syncFavoriteState()
   │     刷新正文收藏句加粗（旧英文句不再加粗），需重新点星标才收藏；保存失败已提前 return，不动收藏
   │     （区别于普通词汇项 Backspace 删词：后者只删词条、立即落库，不动收藏状态）
   │
   └── saveNotes() 成功后 → saveMarked(marks) 落库 → parseRaw(savedRaw) 重渲染
```

> **为何需要回环检测**：笔记是**整篇序列化**存储（`articles.notes`），单卡片的格式错误会被固化进生文本，
> 下次加载全篇 `parseRaw` 时会连带后续所有卡片错位（典型：录入内容误含「数字. 」开头的行会被切成新块、
> 中文缺失会让词汇行抢占中文位）。故保存前必须确认整篇结构未被本次录入带偏。

**选中补全逻辑**（`src/utils/selectionText.js` 的 `getExpandedSelectionText`，ArticleReader 与 NotePanel 共用）：仅当选区边界位于单词内部才按空白补全到词首/词尾，双击选中完整单词不会误扩展，避免把后一个词带入；边界判定字符集为「空白 或 连字符/破折号 `- – —`」，故 `power-hungry`、`him—and`、`beings—powerless` 不会被误判为一个单词。**选区仅含空白时直接返回空**（`range.toString().trim()` 为空即返回 `''`）：双击文本末尾空白处时浏览器只选中空白字符，若继续补全，起点会因左侧是非空白而向前补到词首，把最后一个单词整个带进来（表现为"双击没选中内容，正文却匹配了最后一个单词"），故在补全前先拦截。

**真实选区同步扩展**（`applyExpandedSelection`）：`getExpandedSelectionText` 只扩展"返回的文本"，浏览器蓝色选区仍是用户划的半个词。两处消费方在读选区前先调 `applyExpandedSelection()` 把真实选区补全到单词边界（`sel.removeAllRanges() + addRange(扩展Range)`），视觉选区与取词一致：① `NotePanel` 英文行**左键松手（`onEnglishMouseUp`）与右键（`onEnglishContextMenu`）**；② 正文侧 `useAnnotations.onMouseUp`（目标是 `.side-panel` / `.note-root` 时跳过，避免笔记选中被扩展）。正文批注基于精确坐标偏移 `(paragraphIndex, startOffset, endOffset)`，偏移在扩展后的选区上量取，故批注落点自然覆盖完整单词（原 `expandRangeToWords` 只扩展多词短语、单词划半截不补全，已删除并统一到共享实现）。

**跨行命中拆分**（`buildDisplayParagraphs`）：跨行选中的短语作为关键词时自带 `\n`（正文 `white-space: pre-wrap`），若 `<mark>` 包住换行/行尾空格，命中底色会跨行黏连、在行边界留下游离色块。故命中区间按 `\n` 拆成多段并裁掉每段首尾空白后再生成命中 part（换行与空白留在 mark 外作普通文本）。`App.clearActiveSearch` 为**两侧都清**（原先只清"最后激活的一侧"，另一侧可能残留无对应的旧命中标记）。

**选区消失自动清除高亮**：App.vue 监听 `document.selectionchange`，当选区变为空（点击空白/按 Esc 等清空选区）时调用 `clearActiveSearch()`，**两侧高亮都清**（不再只看 `activeSearchMode`）：

- 清空 `readerSearchText` + 递增 `readerSearchNonce` → `displayParagraphs` 重算为无命中 parts → 正文 `reader-hit` 随 Vue 渲染自然消失，`.annotated` 批注始终完好（不再需要 JS 还原 mark）
- 清空 `noteSearchText` + 递增 `noteSearchNonce` → `NotePanel.findMatches` 清空 `matchIndices`，笔记卡片高亮消失
- 复位 `readerHit.index = -1` 与 `activeSearchMode=''`，避免选区再次为空时重复触发

**跨片段短语匹配（纯函数）**（`buildDisplayParagraphs`）：正文段落可能因批注/单词级 span 被拆成多个 seg。匹配时先把该段所有 seg 的 `text` 拼成段落逻辑全文，用 `indexOf` 找所有不重叠命中，再投影回各 seg 切成 `parts`；同一次命中跨 seg 的多个 part 共享全局递增的 `hitIdx`，`scrollToReaderHit` 与 `.reader-hit-current` 都按它定位"完整命中"。纯函数不碰 DOM、不改 seg 原始字段，批注元数据原样保留，故不存在"标注被吸进 mark / 搬离父节点"的问题。

**逐段朗读（Edge TTS 服务端合成缓存 + 音频播放 + 词级高亮）**（完整详解见 [READ_ALOUD.md](./READ_ALOUD.md)）：旧实现用浏览器 Web Speech API（`speechSynthesis`），音频是浏览器黑盒无法缓存、每次播放 / 跳转都在线合成很慢，且 `charIndex` 词边界不准（数字与相邻词分组反复出问题）。改为服务端 `edge-tts` 合成整段 mp3 + WordBoundary 时间戳，前端一次下载、本地 `<audio>` 播放，高亮与音频完全同步、重复播放 / 跳转命中缓存无在线延迟。**三种音色**：默认 Andrew（`en-US-AndrewNeural`，即微软「Microsoft Andrew Online (Natural)」）、Emma（`en-US-EmmaMultilingualNeural`）、Ryan（`en-GB-RyanNeural`）；在左侧「音频准备情况」面板点音色行切换（原工具条循环按钮已移除），`currentVoice`（模块级 ref + localStorage）为单一数据源，缓存 key 含音色互不串味。

- **后端合成核心**（`server/index.js` + `server/tts_synth.py`）：`spawn` Python 脚本（`PYTHON_HOME/Scripts/python.exe`，非 pythonw 因要读 stdout；spawn 带 `windowsHide: true` 即 `CREATE_NO_WINDOW`，避免无控制台的后端拉起 console 版 Python 时弹 cmd 黑框；spawn 环境注入 `PYTHONUTF8=1`/`PYTHONIOENCODING=utf-8`，脚本内再 reconfigure stdio，stdout JSON 用 `ensure_ascii=True` 纯 ASCII 输出、`_safe_text()` 清洗孤立代理项，避免 Windows 下中文错误提示乱码；stdin 写一行 JSON 参数、stdout 读一行 JSON）。脚本改为**单进程批量合成**：入参 `{items:[{id,text}],voice,rate}`，用 `asyncio.gather` 并发跑多段 `edge_tts.Communicate(text, voice, rate, boundary='WordBoundary')`，输出 `{results:{id:{audio(base64 mp3), words:[{text,offset,duration}]}}}`（offset/duration 为 100ns tick，÷10000 得 ms），单段经 `synth_one()` 自动重试 3 次（每次 `asyncio.wait_for` 限时 20s、退避 1s / 2s），3 次全失败才仅该项带 `error`、不拖垮整批；Node 侧整批超时按 3×20s+退避+30s 余量设 93s。兼容旧单段入参 `{text}`（视作 id=0）。**关键提速**：旧方案每段 spawn 一个进程、重复付进程启动 + import 开销，4 段约 7.3s；改为单进程内并发后 4 段约 2.9s（实测）。
  - **三级缓存 + 去重**：① 服务端内存 `readTtsCache`（Map，上限 200 段；命中时删后重插挪到队尾，是真的 LRU 而非 FIFO）；② **服务端磁盘 `server/.tts-cache/<sha256>.json`**（存 audio+词边界、临时文件 + `renameSync` 原子写、无容量淘汰、目录已入 `.gitignore`）——使**刷新页面 / 重启后端都不丢音频**，实测重启后单段命中 58ms；③ 前端 blob 缓存（见下）。key = sha256(text+NUL+voice+NUL+rate)，`pendingReadTts` 按 key 请求去重。命中顺序：内存 → 磁盘（回填内存）→ 合成（写回两级）。`getReadTts(text,voice,rate)` 统一单段的查缓存/去重/合成。**无用缓存清理**：`cleanupUnusedTtsCache()` 在服务端启动、`PUT /api/articles/:id` 正文真的变化、文章 / 文件夹永久删除后异步执行——`collectLiveTtsKeys()` 用 `SELECT content FROM articles`（含回收站文章）按前端同样规则切段（`\n` 分隔、丢纯空白行、`normalizeQuotes`）再乘三音色 × `+0%` 算 sha256 集合，目录内不在集合中的 `.json`（及 1 分钟前的 `.tmp` 残留）直接删除，同时剔除内存中的无用 key；并发调用合并为一次补跑，失败仅记日志。正文变更 / 删除类操作（`PUT /api/articles/:id` 正文真变、文章硬删 / 文件夹永久删）改走 `cleanupTtsCacheWithRecheck()`：立即清 + 25s 延迟补清，覆盖「前端取消在途请求或编辑保存后，后端在途合成仍完成写盘、晚于首轮清理」的竞态；连续操作时多个补清请求合并为单个定时器，避免重复全表扫描（定时器 unref；错过窗口下次启动 / 编辑 / 删除也会再清）。
  - **`POST /api/tts/read`**：body `{text, voice, rate}`，校验文本非空且 ≤3000 字，调 `getReadTts`，响应带 `X-Cache: HIT/DISK/DEDUP/MISS`。
  - **`POST /api/tts/read/batch`**（并发预取）：body `{items:[{id,text}], voice, rate}`，最多 20 项。先逐项查内存/磁盘分出命中项（标 HIT/DISK）与进行中去重项（标 DEDUP）；仅把真正未命中的段合并为**一次 spawn**交 Python 进程内并发合成（标 MISS），每段用独立 deferred 占位、只 resolve 自己那段的 payload（避免 `getReadTts` 命中去重时拿到整批 map），落盘 + 回填内存。返回 `{results:{id:{audio,words,cache}}}`（单项失败仅该项带 `error`）。缓存命中段瞬时返回、未缓存段共享一次进程启动开销，消除段落间在线等待。
  - **`POST /api/tts/blocks`**（数字听力积木音频持久化）：body `{texts:[...], voice, rate}`，最多 300 段、每段 ≤100 字。按 `readTtsKey` 一次 `IN` 查询 MySQL `tts_audio_blocks`，命中直接返回 base64 mp3 + `words`（`cache:'DB'`）；未命中复用 `/api/tts/read` 的内存 / 磁盘缓存，仍缺则每批 ≤20 合并一次 spawn 调 `synthTtsBatch` 合成，随后 `INSERT IGNORE` 入 MySQL 并写磁盘缓存。返回 `{results:{[text]:{audio,words,cache}}}`（单项失败带 `error`）。前端 `NumberListening.vue` 首次下载 238 个固定积木后，A/B/C 类任意随机题由本地 blob 片段顺序拼接播放，不再按整题重新合成。
  - **`POST /api/tts/read/status`**（准备情况查询，只读）：body `{texts:[...], voices?, rate?}`，按当前文章段落文本 × 三音色查内存 Map / 磁盘 `.json` 存在性 / `pendingReadTts` 进行中，返回 `{total, voices:[{id,name,memory,disk,pending,miss,ready,total,audioBytes}], paragraphs:[{index,preview,status}]}`（状态值 `memory`/`disk`/`pending`/`miss`；`audioBytes` 为当前文章该音色磁盘缓存 `.json` 字节数之和，面板图例按 B / KB / MB 显示）。**只查询、不合成、不回填**，key 与 `/read`、`/batch` 一致故统计即真实就绪情况；由顶部工具栏「工具」抽屉面板内的「音频准备情况」按钮打开的 `AudioStatusPanel.vue` 调用；面板打开时先检测一次，只有 `warming`（用户主动准备中）或有 `pending` 时才以 1 秒间隔自调度下一次并展示进度；未就绪但无在途任务时停止检测、**不触发任何合成**（关闭 / 卸载清定时器，`reqId` 保证只应用最新结果，`loading` 仅首次查询为真以免按钮闪烁）；`warming` prop 反映真实预热状态并控制「立即准备当前音色」按钮禁用态，点音色行 /「立即准备」才触发父组件 `warmupAll([voiceId])` 并在完成后自动刷新。
  - **关键**：Edge TTS 原生把 `since 2015` 这类「数字 + 前一词」作为一个 WordBoundary 返回一个词单元（实测确认），数字分组由 TTS 权威给出，前端不再猜测（旧 Web Speech 那套 `buildWordRanges` / `resolveReadingWord` / 连字符破折号规则全部废弃，无需再调）。
- **前端 `useReadAloud.js`**：导出 `READ_VOICES`（三种音色 ShortName+名称）、`currentVoice`（模块级 ref，localStorage 持久化，切音色 `setVoice()`）、`voiceName()`、`abortReadTts()`（取消模块级 `activeFetches` 集合里全部在途 `/tts/read` 与 `/tts/read/batch` 请求，供切文章 / 卸载时中断预热；请求取消后按失败落定不写缓存）。模块级 `cache`（Map，上限 120 段，**key=`voice + NUL + text`**（多音色必须分开，否则串味），value=`{url:URL.createObjectURL(blob), timedWords, cache}`）+ `pending` 去重（同 key）；`decodePayload` 把 `{audio,words}` 解成播放载荷（base64→Blob→objectURL、`locateTtsWords` 定位词边界），`prepare` 与 `prefetch` 共用。`prepare(text, fullText, startOffset, voice=currentVoice.value)` 调 `/api/tts/read`（body 带 `voice`）后走 `decodePayload`；`prefetch(items, voice=currentVoice.value)` 调 `/api/tts/read/batch`（body 带 `voice`）批量合成并把每段结果写缓存，先用 `pending` 占位（使随后对同段的 `prepare` 直接复用该批结果、不重复合成），失败只清占位由 `prepare` 单段重试。`getPlaybackState()` 返回当前词表 / `currentTimeMs` / `endMs` / `paused`；`switchPayload(payload,startMs,endMs,paused)` 保留 `onWord` / `onEnd` / `onStart` 回调换 `<audio>` 与词表并 seek 到目标词（不触发 `onStart`，暂停态保持暂停），供音色在下一个词边界续播。`play(payload,{onWord,onEnd,onStart,startMs})` 用 `new Audio(url)` 播放、`requestAnimationFrame` 按 `audio.currentTime*1000` 找最后一个 `timeMs <= t+40` 的词触发 `onWord`（40ms 容差提前点亮），`startMs>0` 时在 `loadedmetadata` 后 seek（选中跳转），`stop()` 暂停 + 取消 rAF + 清回调。audio/blob 缓存常驻会话不 revoke（避免正在播放时失效），仅超上限淘汰最旧项时 revoke。
- **`locateTtsWords(words, fullText, startOffset)`**（`selectionText.js`，有单测）：Edge TTS 的 `word.text` 就是原文片段，按顺序游标在 fullText 里 `indexOf`（大小写 / 引号 `’→'` 不敏感）定位每段 `[start,end)`，offset/duration 换算 ms；找不到的词丢弃（音频照播、仅不高亮，避免错位）。`startOffset` 用于从选中处朗读时只在其后定位。
- **`ArticleReader` 接入**：保留全部 UI 与交互（标题段按钮、全文串行、选词重读、拖选冻结、视口判断滚动），仅换底层：`readEpoch` 代次号在切段 / 停止 / 重读时自增，async 合成完成后据此丢弃过期结果；`paraSpeechInfo(i,start)` 统一算 `{text,fullText,startOffset}`，预取与 `prepare` 复用保证 key 一致；`speakParagraph(i,start,onDone,opts)`（`opts.preserveSelection=true` 表示自动续播，开播不清选区）改 async → `prepare` → `play`，`onWord(w)` 直接用 `w.start/w.end` 写 `readingRange`（Edge 词单元已定位），`onEnd(err)` 串下一段或收尾（失败 `notifyError`）。
  - **音频默认不自动下载，仅按需准备**：Edge TTS 单段合成约 7s 是远程建连固定开销（实测本地 import edge-tts 仅 ~254ms、空 Python 进程 ~78ms，7s 全在网络握手），点朗读瞬间无法消除。但进入文章 / 编辑保存 / 打开状态面板都**只查询状态、不后台预热**：`contentReadyTick` 与 `audioForceTick` 的 watch 只刷新已打开的状态面板（编辑保存另 `stopReading()`），不再调 `warmupAll()`；面板发现未就绪也无 `auto-retry`，不再自动下载。只有用户主动点「音频准备情况」面板的音色行（`selectVoice([id])`，含点当前音色行）或「立即准备当前音色」（`onAudioRewarm`）才 `warmupAll([voiceId])` 按所选音色合成：每批 20 段（对齐后端 batch 上限）走 `readAloud.prefetch(items, voice.id)`，缓存 key 含音色互不串味，不阻塞交互；`abortWarmup()`（`warmupToken++` + 清提示 + `abortReadTts()` 取消在途 fetch）在切文章 / 组件卸载时都调用，中断旧循环并取消在途请求——卸载不再漏中断（否则会继续合成并弹「已就绪」汇总）。点播音频时按文本 / 音色查缓存，命中即本地播放。
  - **预热提示（短暂告知、详情看面板）**：延迟 600ms 弹一条**自动关闭**的 info 消息（`duration: 3000`：「正在后台准备朗读音频，进度可在左侧「音频准备情况」面板查看」），全命中缓存时 timer 被 `cancelWarmupStartMsg()` 清掉、不闪提示；不再用 `duration:0` 常驻进度消息，逐段进度 / 缓存来源一律到 `AudioStatusPanel.vue` 面板查看。完成后弹一条自动关闭的汇总：`downloaded===0 && failed===0` 弹「朗读音频已就绪 · Andrew（全部命中缓存 N 段）」（2.8s，可选音色则显示对应名称），有新下载提示「…（新下载 X 段，已缓存 Y 段）」，有失败弹警告引导看面板并提示可手动重新准备（3.2s）。按 `prefetch` 返回 payload 的 `cache` 字段区分来源（`MISS`=下载，`HIT/DISK/DEDUP`=缓存命中）；预热正常结束时若「音频准备情况」面板仍开着，自动 `refresh()` 一次（面板打开时的快照会随手动预热过期），`onAudioRewarm()` 复用这次刷新、不再重复请求；切文章 / 卸载统一 `cancelWarmupStartMsg()`（清 timer）。
  - **音色切换**（「音频准备情况」面板点音色行）：`AudioStatusPanel` 音色行 emit `select-voice` → `ArticleReader.selectVoice(id)` 直接选 Andrew / Emma / Ryan（点当前音色不切播放，只 `warmupAll([id])` 按需准备该音色），`setVoice()` 写 `currentVoice` + localStorage，**不调用 `stopReading()`**：正在朗读时用同段文本取新音色缓存载荷，按当前词的字符结束偏移在新词表里找下一个词，`switchPayload()` 保留全文 / 循环回调链并从该词续播——**下一个词即生效**，不是等到段末；本段已无下一个词则保持原声播完，合成期间切换则本段直接改用新声。默认无预下载，点选的音色若未在朗读则 `warmupAll([id])` 按需准备整篇（已缓存的段直接命中）。原左侧工具条循环按钮及其首字母徽标已移除。
  - **全文循环 + 段循环 + 子段循环 + 空格暂停**：标题左侧按钮已由「朗读全文」改为「**循环朗读全文**」（`onReadFull()` → `readFullFrom()`：从第 0 段连续读，读到末尾若 `readingAll` 仍为真则回到第 0 段继续循环，再点停止）；段首原「朗读本段」按钮已**移除**，段首只保留「段循环」与「逐句循环」两个按钮，只读一段用段循环。段首循环按钮 `onLoopParagraph(i)` 用 `loopPara` 记录目标段，`playLoop()` 在 `onEnd` 里递归重播；`speakParagraph()` 保留 `onWord`，循环播放跟随词级高亮 / 滚动；并通过 `opts.onWordExtra` 调 `syncNoteCardByReadingWord(i,w)`：当前词落入某条笔记句的 `[start,end)` 且对应卡片下标变化时，写 `sentenceState.noteIndex` 让 NotePanel 像逐句朗读那样滚动 / 高亮该卡片，未命中则保持现状不强跳（同一句重复循环也不重复写）。**先选中文字再点循环按钮**：`onLoopParagraph()` 在点击瞬间用 `captureLoopSelection(i)` 量起止偏移并对齐词首 / 词尾（词尾取起点在 end 前的最后一个词，选区尾随空格 / 标点不会把下一个词算进来），存入 `loopSelRange`，随后**立即清掉原生选区**（高亮重建 / 滚动因此不再抢占选区）；`playLoop()` 复用整段音频载荷，只传 `startMs`（起词 `timeMs`）与 `endMs`（末词 `timeMs+durMs`，`play()` 的 `tick()` 逐帧检查到点按本遍结束回调；旧用 `ontimeupdate` 约 250ms 粒度，会多播选中后 1~2 个词），`range` 把高亮限定在选中词。**未选中直接点**：`loopSelRange = null`，循环整段。循环中再选文字不会自动换子段，需再点一次循环按钮（有选区则重启子循环、无选区则停止）。点其它段 / 全文朗读、切文章等经 `stopReading()` 清 `loopPara` + 子段状态退出。**方向键三种模式共用一套**：`←`/`→` 上一句 / 下一句，`↑`/`↓` 上一段 / 下一段。段循环下 `←`/`→` 走 `switchLoopSentence(delta)` 段内切句（句子边界复用 `sentenceList`，仍循环整段 / 原选区，只跳当前一遍起点，段末回卷回段首 / 选区首），`↑`/`↓` 走 `switchLoopParagraph(delta)` 切段（首尾回绕、跳过空段、不继承子段选区）。全文朗读下 `←`/`→` 走 `switchFullSentence(delta)`（按 `sentenceList` 把续读起点跳到目标句句首），`↑`/`↓` 走 `switchFullParagraph(delta)`（跳到目标段段首）；二者均经 `restartFullFrom()` 作废旧会话（在途合成 / 音频）但保留 `readingAll`，继续全文顺序朗读并在末尾回卷、不退出全文模式。方向键分派放在 `readingPara` 守卫之前，刚启动尚未出词时也能跳；输入框 / textarea / contenteditable 内不拦截。朗读状态下按空格由 `onReadingKeydown()` 调 `readAloud.togglePause()` 暂停 / 继续当前 `<audio>`（恢复时重启 rAF 保证高亮续上），输入框 / textarea / contenteditable 内不拦截。
  - **逐句朗读（笔记英文行 → 正文句子）**：段首循环按钮下方另有「逐句朗读本段」按钮（`onSentenceLoop(i)`）。**句子来源**：NotePanel 解析的全部笔记英文行经 App provide 的 `noteSentences` 共享（条目 `{text, chinese, noteIndex}`，`chinese` 为该卡片中文行供朗读字幕使用，`noteIndex` 为原笔记卡片下标，空英文行过滤后仍不错位），ArticleReader inject 后用 `annotationBridge.findTextInParagraphs(text)`（大小写 / 弯直引号归一化后等长匹配）定位到正文，得 `{text,chinese,noteIdx,para,start,end}`（noteIdx 即原笔记卡片下标），按 `para → start`（正文出现顺序）排序、定位不到的排末尾且不参与；`sentenceList` 为 computed，笔记 / 正文一变即重算。**启动句定位**：`onSentenceLoop(i)`（段首按钮 / 悬停段按 `Z` 共用）先经 `selectionStartOffsetInParagraph(i)` 取选区起点在该段纯文本中的偏移，命中某句则取该句（跨句选区只按文档序起点取首句；落在句子间隙则取后面最近一句），无选区退回本段第一句，随后 `playSentence(idx)` 从该句 `start` 句首开始而非选中位置。**循环当前句**：`playSentence(idx)` 复用 `speakParagraph(para,start,onDone,{end,range})` 的子区间播放（整段缓存音频、`startMs` 跳入 / `endMs` 停在词尾、`range` 只高亮句内词），`onDone` 无错且仍是同句则重播，直到切句 / 停止。**切句 / 切段**：`onReadingKeydown()` 中 `←`/`→` 走 `switchSentence(delta)`，全局句子序列跨段移动、跳过定位不到的句、到头 / 尾回绕；`↑`/`↓` 走 `switchSentenceParagraph(delta)`，在正文出现顺序中含可朗读句的段之间切换、首尾回绕并循环目标段的第一句（不继承原段句子位置）。二者均经 `stopReading()` 中断当前句（代次失效在途合成）后立即循环新目标；与段循环 / 全文朗读互斥（均经 `stopReading()` 清 `sentenceIdx`）。**笔记面板联动**：`playSentence(idx)` 仅在首次启动 / 切句时把 `sentenceList[idx].noteIdx` 写入 App 共享的 `sentenceState.noteIndex`（同一句循环重播不重复写，避免打断用户手动浏览）；NotePanel watch 该值后经 `scrollCardToCenter()` 把对应 `#note-N` 卡片滚到滚动区中央，并用 `.note-sentence-current`（绿色描边 + 浅底）标记当前句，与查找命中的蓝底区分；`stopReading()` 置 -1 撤销高亮，面板隐藏期间切句则在 `visible` 重新为 true 后再补定位一次。纯练习：`notes` 与已保存笔记从不被改写。**笔记卡片循环按钮**：卡片右上角悬停显现循环按钮（`NotePanel.toggleCardLoop(i)`，`.note-loop-btn`），写 `sentenceState.cardLoopNoteIndex = i` 并自增 `cardLoopNonce`；ArticleReader watch nonce，在 `sentenceList` 中找 `noteIdx===i && para>=0` 的句子 → `stopReading()`（互斥，清全文 / 段 / 逐句并清 `cardLoopNoteIndex`，watch 里随后恢复目标下标作按钮常亮态）→ `playSentence(idx)` 循环该句；再点当前卡片置 -1 发请求 → `stopReading()` 停止；定位不到正文的句子提示不播。正文朗读启动经 `stopReading()` 一并清 `cardLoopNoteIndex` 熄灭卡片按钮，保证任一时刻只一处出声。切文章 / 卸载同样停止并清高亮。
  - **编辑后只刷新状态、不自动下载**：缓存 key 含文本，文本变了 key 自然变，故无需 force 全量重下。`ArticlePage.saveEdit()` 保存前快照 `paragraphs`、保存后逐段对比，变了才置 `audioForceTick = 1`（只改标题 / 仅换行空白差异跳过）；编辑期间阅读器被 `v-if` 卸载、保存后重新挂载，故 `ArticleReader` 的 watch 用 `immediate` 读取最新值，`startEdit()` 会把该标记归零避免"进入编辑又取消"误触发。命中时只 `stopReading()` + `clearReadCache()` 清空前端旧文本 blob 缓存 + 刷新已打开的状态面板，**不再 `warmupAll()`**；用户需要时再点音色行 /「立即准备」，届时未变段落 `HIT` 直接复用（不重复下载），只有新文本段（key miss）和之前失败的段（无缓存）才真正合成；后端 `PUT /api/articles/:id` 在正文变化时走 `cleanupTtsCacheWithRecheck()`（立即清 + 25s 延迟补清）清理旧文本的无引用磁盘文件。`force` 参数作为底层能力保留、编辑流程不再调用；`clearReadCache()` 用于及时释放无引用前端 objectURL。
  - **滑动窗口并发预取**：`readFullFrom(i)` 播放当前段时调 `prefetchAhead(i)`，用 `paraSpeechInfo` 收集后续 `PREFETCH_WINDOW=4` 个非空段，`readAloud.prefetch` 一次并发合成进缓存；切到下一段时 `prepare` 命中缓存即播，不再逐段在线等待。单段朗读（`onReadParagraph` 非全文分支）不额外预取，避免无谓请求。`useReadAloud.prefetch` 为每段设**独立** pending promise（而非整批共用一个），使 `prepare` 等待时只等目标段、不被同批其它段拖住。
  - 从选中位置跳转（时间戳 seek，非切片）：`captureReadStart()`（`buildWordRanges` 把选区起点对齐到词首）算出段内字符偏移 `start`；`speakParagraph(i,start)` 仍用**整段 `fullText`** 作缓存 key（与预热/预取一致、命中缓存毫秒级），`start` 只在 `payload.timedWords` 里找覆盖它的词取 `timeMs`，交给 `play({startMs})` 在 `loadedmetadata` 后设 `audio.currentTime`（回退 60ms 保证选中词高亮触发一次）。**不再用 `fullText.slice(start)` 切片**（旧做法产生新 key、必 miss、在线等 ~6s，且提前 `removeAllRanges()` 清选区导致"背景立即消失 + 跳转慢"）；选区清除改到 `play` 的 `onStart`（真正开播）回调。全文播放中选词重读走 `fromSelection && readingAll` → `readFullFrom(i,start)` 保持全文（同样触发后续预取）；单段选词重读只读本段。
  - **朗读双语字幕**（顶部工具栏「工具」抽屉面板内「朗读双语字幕」按钮切换，localStorage `readSubtitleEnabled` 默认 false）：数据源为笔记卡片英文行 + 中文行——`NotePanel.syncNoteSentences()` 把每条笔记的 `{text, chinese, noteIndex}` 一起写入共享 `noteSentences`，`ArticleReader.sentenceList` 保留 `text` / `chinese` 字段。所有朗读模式（全文 / 段循环 / 逐句 / 从句循环 / 卡片循环 / 卡片从句循环）共用 `speakParagraph` 的 `onWord`，统一调 `syncReadSubtitle(i,w)`：当前词 `[i段, w.start]` 落在某条笔记句区间 `[para,start,end)` 就显示该句英文 `text`（上）和中文 `chinese`（下），未落在任何句子区间（即该句无对应笔记卡片）则清空字幕条，与视频字幕口径一致。字幕条通过 `Teleport` 挂到 `body`，为固定定位半透明浮层 `.read-subtitle-bar`（默认整个网页视口底部居中，深色底；英文白色 17px、中文浅黄 `#fde68a` 15px，z-index 9500），可在整个网页视口拖拽（相对视口的 `{x,y,scope:'viewport'}` 存 localStorage `readSubtitlePos`，旧相对 `.reader` 的 `{x,y}` 格式自动忽略），**双击字幕条复位到底部**；开关关闭时清空两行，再开启按当前词立即恢复。`readSubtitleEnglish` / `readSubtitleText` 与高亮状态独立：正文有选区 / 拖选冻结 `onWord` 高亮时字幕仍更新；`stopReading()` / `clearReading()` 清空字幕。
- **高亮零 DOM 改写**：`applyReadingHighlight(displayParagraphs, readingPara, readingRange)`（纯函数）把朗读词区间按段落偏移投影回各 seg 的 `parts` 生成 `renderParts:[{text,hitIdx,reading}]`，模板据此渲染 `<mark class="reading-current">`（命中 part 命中 + 朗读时保留 `data-hit-index` 并叠加类）。CSS 中 `.reading-current` 排在命中样式之后且更具体，黄底 `#fde047` / 深字 **覆盖命中蓝底**。正文 `mousedown` 时经 document 监听立即置 `draggingSelection=true`（赶在选区形成前冻结），`mouseup` 复位；拖拽期间 `draggingSelection || selectionInReader()` 为真时 `onWord` 只跳过写高亮、播放与进度照常（松手后下一词接上）。换段 / 全文回卷不再在 `speakParagraph` 开头直接改 `readingPara`（那会重建 `<mark>` 抢走选区），而是在 `onWord` 确认无选区后才切段高亮；自动续播（全文下一段 / 回卷、段循环、逐句循环）传 `preserveSelection:true`，`onStart` 不清原生选区，只有用户主动发起的朗读才在开播时清选区。
- **不乱跳**：`scrollReadingWord()` 比对 `getBoundingClientRect`：词在 `.reader-content` 可视区中间的 `[上 1/6, 下 1/6]` 区间内完全不滚动；越过边缘 1/6 线时瞬时调整 `scrollTop`，把当前词顶部对齐到可视区上方 1/6 位置（分页式跟随，不再居中 `scrollIntoView`）。
- 单例：切段 / 停止 / 卸载 / 切换文章 `articleId` 均 `readAloud.stop()` + `readEpoch++` + 清空 `readingPara` / `readingRange`；合成失败有错误 toast，不影响其它功能。依赖后端 Python 虚拟环境已装 `edge-tts`、网络可访问 Edge 语音服务（实测可用）；服务未启动 / 网络断时朗读报错但不崩。

**匹配视觉层级**：命中卡片描边蓝色 `#409eff`（`note-card.note-match`），当前定位的那一张描边加深为 `#1f6ea8`（`note-current`）；命中文字段 `.note-hit` 为半透明蓝底 `rgba(64,158,255,0.4)`、文字颜色继承（`color: inherit`），与卡片描边同色系。正文 `<mark class="reader-hit">` 与笔记侧 `.note-hit` 均只保留**半透明蓝底**（`rgba(64,158,255,0.4)`、`color: inherit`），**不描边、不圆角**：命中短语常被 seg / 批注边界拆成多个相邻 `<mark>`，四周 `box-shadow` 与 `border-radius` 会在接缝处画竖线、把连续命中切成数块；去掉后相邻 mark 融成一整条，且不会撑宽内联盒导致重排。**回车定位到的当前命中**由 Vue 依据 `part.hitIdx === readerHit.index`（正文）/ `seg.current`（笔记）加 `.reader-hit-current` / `.note-hit-current`，仅换成**更深蓝 `#0d47a1`** 底色，同样不描边。`scrollToReaderHit` 只按 `data-hit-index` 找锚点滚动、**不再增删 class**（避免与 Vue 托管的 DOM 冲突）；跨 seg 同一次命中的多个 `<mark>` 共享 `data-hit-index`，一起作为滚动锚点。

**命中期临时隐藏批注视觉**：匹配高亮覆盖到批注时，黄底与半透明蓝叠加成绿块、红色下划线横穿命中区，造成割裂。故两侧在命中期只隐藏**视觉样式**，批注数据与交互全部保留：

- 正文侧：`buildDisplayParagraphs` 给每个 seg 加 `hasHit`（含命中 part）；`ArticleReader.annotSegClass/annotSegStyle` 在 `hasHit` 时返回空类 / 空样式，`.annotated` 不再带 `highlight`/`underline` 类与 inline `backgroundColor`；`data-annot-id`、悬停与点击卡片照常。
- 笔记侧：`englishSegments` 已把批注边界与命中边界合并切分，每段带 `seg.match`；模板按 `seg.match ? [] : annotClasses(seg.anns)` / `seg.match ? {} : annotStyle(seg.anns)` 决定批注样式，`pieceHtml` 照常输出 `<mark class="note-hit">`。片段 `key` 带 `_m` 命中标记，状态变化会强制重渲染。
- 恢复：`clearActiveSearch()` 清空 `readerSearchText` / `noteSearchText` → `hasHit=false`、`seg.match=false` → 批注样式随 Vue 渲染自动回来，无需额外逻辑。批注数据、坐标与 PDF 导出均不受影响（导出读数据库）。

> ⚠️ `.note-hit` 必须写成 `:deep(.note-hit)`：该 `<mark>` 由 `highlight()` 经 `v-html`
> 动态插入，编译期拿不到 `scoped` 的 `data-v-xxx` 属性，直接写 `.note-hit` 会匹配不到，
> 从而露出浏览器给 `<mark>` 的 UA 默认黄色（表现为"改了样式却不生效"）。
> 正文命中的 `<mark class="reader-hit">` 现由 `ArticleReader.vue` 模板（Vue）渲染，
> 保留 `:deep(.reader-hit)` 写法即可命中；不再由 JS 动态插入。

**防 Ctrl+F 干扰**：此前导航项与卡片副标题用 `::before` + `attr(data-text)` 伪元素渲染（DOM 无文本节点，浏览器查找不命中）；随顶部导航栏与卡片头部一并移除，该技巧现已不再使用。

---

## Pinia Store（fileExplorer）

**核心状态**：

- `folders` — `{ id → folder }` 映射，含虚拟 `root` 根节点
- `articles` — `{ articleId → article }` 映射；非响应式的 `articleAccessOrder` 维护 LRU，`MAX_ARTICLE_CACHE = 200` 只淘汰**非当前文件夹**的旧文章缓存（当前列表卡片要读 `content` 首行做预览，故保留完整对象），返回该文件夹时 `navigateTo()` 会重新拉取。文章读取 / 创建 / 更新都会 `touchArticle(id)` 刷新顺序
- `currentFolderId` — 当前浏览的文件夹 ID
- `loading` / `loadingArticles` / `initialized` — 加载状态
- `showTrash` / `trashedFolders` / `trashedArticles` — 回收站的显示开关与内容
- `favoriteIds` — `Set<articleId>` 已收藏文章 ID 集合

**核心计算属性**：

- `currentFolder` — 当前文件夹对象
- `currentChildren` — 当前文件夹的子文件夹列表
- `currentArticles` — 当前文件夹的文章列表（经 `compareArticlesByTitle` 按标题页码 / 前导数值排序）
- `breadcrumb` — 面包屑导航路径

**方法**：

- `loadFolders()` / `initDB()` / `restoreFolder()`
- `navigateTo(id)` / `getChildren(id)`
- `createFolder()` / `renameFolder()` / `deleteFolder()`
- `loadArticles()` / `createArticle()` / `deleteArticle()` / `updateArticle()` / `touchArticle(id)` — 加载 / 创建 / 更新刷新 LRU 并修剪缓存，删除同步移除缓存与 LRU 条目
- `loadTrash()` / `restoreFromTrash(id)` / `permanentDelete(id)` — 回收站
- `loadFavorites()` / `isFavorited(id)` / `toggleFavorite(id)`

---

## 单词查询完整流程

```
用户选中英文文本（mouseup 事件）
    │
    ▼
useWordLookup.onTextSelection(mouseX, mouseY)（由 ArticlePage 的 mouseup 处理传入 e.clientX/e.clientY）
    ├── 获取选中文本 → 清洗（去标点、过滤无效内容）
    ├── 以 mouseup 坐标作为卡片初始位置（卡片显示后再由 WordCard.adjustPosition() 用 getBoundingClientRect 校正）
    ├── 取消上一个未完成的请求（AbortController）
    ├── 立即清除旧 wordResult，启动查词
    │
    ▼
api.lookupWord(word, signal) → 相对路径 /api/lookup
    │
    ▼
server/index.js → /api/lookup
    ├── 检查内存缓存（LRU, max 2000）
    ├── 检查请求去重（pendingLookups）
    ├── fetch('https://dict.youdao.com/result?word=...&lang=en')
    ├── HTML 解析：
    │     extractYoudaoPhonetic()  → 英/美音标
    │     extractYoudaoDefs()      → 词性 + 释义列表（isPersonNameDef 过滤人名：词性【名】/ 译文（人名）/ 音译名「X语姓氏」「用作男女人名」「通常写作 Xxx，首字母大写」「（Xxx，大写）」「（Ardu）人名」「人名（姓氏/男子名）」/「人名：」「姓氏：」「（英）人名；」「人名；（意）阿尔杜」/ 多国别音译如「（Borne，大写）人名（姓氏），（德、西、法）博尔内」；段落翻译回退亦过人名过滤）
    │     extractYoudaoTranslation() → 整段翻译
    ├── 缓存结果（正常 30 分钟, 错误 60 秒）
    └── 返回 JSON
         ▼
WordCard.vue / ManualWordCard.vue
    ├── adjustPosition() → 计算卡片位置（优先下方, 空间不足则上方）
    ├── 渲染音标 / 释义列表（释义为空时显示整段翻译兜底）
    ├── 过渡动画（向上/向下展开）
    ├── autoPlayAudio() → 浏览器 Audio 直连有道 dictvoice（英/美音预加载，不再请求 /api/tts）
    │     ├── createWordAudio(word,'uk') → https://dict.youdao.com/dictvoice?audio=...&type=1
    │     ├── createWordAudio(word,'us') → https://dict.youdao.com/dictvoice?audio=...&type=2
    │     └── 自动播放英式发音（play()；仅当前词仍是本次请求词时才播；autoPronounce 关闭时只预加载不播放）
    └── 音标区 @mouseenter → playAudio('uk'|'us')
          ├── 从 audioCache 取出 Audio 对象 → play()
          └── 支持点击/悬停两种交互方式

两套发音预加载（`useWordTts.preloadAudio` / `useAnnotations.preloadAnnotAudio`）现在直接创建并缓存 `Audio` 对象，缓存交给浏览器 HTTP 缓存；快速连续划词或悬停时旧音频对象会被暂停并移除 `src`，不再有 `/api/tts` 回包或 objectURL 泄漏问题。查词结果触发的 `useWordTts.autoPlayAudio` 仍保留代次 token，并受 `autoPronounce` 开关拦截，这是自动 / 手动查词共用的统一入口。

查询开关：T 键（全局，工具栏「查词」下拉的「自动查词」项等价），关闭时隐藏卡片且不触发查询；工具栏「查词」下拉另有独立的「悬停查词」开关（默认关，三者状态同存 `wordLookupSettings`）。按 E/W 创建批注时，**无论开关状态**都按选区词单独发起一次 `lookupWord()`（经 `lookupForAnnotation`，开关状态不变），结果经 `annotationLookupResult` / `pendingNoteFill` 回填批注注释（词校验通过才回填，不读划词卡片残留词）。另有 `GET /api/suggest` 供手动查词卡片联想词。

**悬停查词**：`useWordLookup` 维护独立于划词卡片的 `hoverWord` / `hoverResult` / `showHoverCard` 与会话缓存，停留 350ms 后才 `lookupWord()`，复用 `WordCard`（`:auto-play="false"` 禁止自动发音）与 `computeFloatingPos()` 定位，基准点与划词查词 `onTextSelection` 一致（鼠标坐标 `x, y+8`），出现位置与原来的划词查词卡片相同。`ArticleReader` 在 `.reader-body` 上事件委托 `mousemove`（rAF 节流），由 `selectionText.findWordAtPoint()` 通过 `caretRangeFromPoint` / `caretPositionFromPoint` 取光标在 `.article-para` 纯文本中的偏移，按与 `WORD_CHAR_RE` 一致的词字符类（`[\p{L}\p{N}_'’]`，保留 `don't` 撇号整词，连字符作词边界使 `well-known` 拆成 `well` / `known`）向两侧扩成整词，再用 `textOffsetRange()` 还原 DOM Range 取得词矩形，并校验指针落在该词矩形附近（±4px），避免 `caretRangeFromPoint` 在行尾右侧空白处把光标吸附到末尾单词而误触发；纯读取不改正文 DOM。批注卡优先（`.annotated` 悬停、`annotCardVisible` 或注释编辑中均不弹词卡）；有选区 / 拖拽 / 按下鼠标 / 滚动 / 关闭开关时立即取消，离开单词或正文留 250ms 宽限期供鼠标移入词卡。悬停词卡仍走 `autoPlayAudio(word, false)` 预载音标音频但禁止弹出时自动播放；悬停或点击音标（含原型词音标）均照常发音。

**选区让位**：批注卡片（`.annot-card`）与手动查词卡片（`.manual-word-card`）内的选中属于复制 / 编辑用途，不再被查词获取——`useAnnotations.onMouseUp` 跳过选区扩展与 `onTextSelection()`，`ArticlePage.onMouseUpHandler` 不把它填入 `manualQueryText`；E/W 快捷键在这两类卡片（含其输入框）内也前置让位，避免沿用正文陈旧的 `pendingSelection` 误建批注。
```

---

## 批注功能完整流程

### 创建批注

```
用户在正文选中文本（可跨 span 边界）后**右键单击** → 浮动工具栏出现 [🖍高亮] [U̲下划线]
    │     （左键选中只记录 pendingSelection、并收起已开的工具栏；也可用 E/W 标注）
    ├── 点击高亮 / 按 E → createAnnotation('highlight', '#FFEB3B')
    └── 点击下划线 / 按 W → createAnnotation('underline', '#e74c3c')
         │
         ├── 快捷键自动填入查词结果（短词：词本身 + 音标 + 释义；长句省略首行词但仍带音标与释义，仅无释义时才填整段翻译）
         ├── 手动点击工具栏按钮（右键浮动栏 / 笔记英文行浮动栏）时读取剪贴板内容作为注释自动填入；note 经 `createAnnotation(type, color, autoFill=true, note)` 直接落库，卡片不再进入编辑态（等效于编辑框回车保存，直接显示结果）；已带 note 时跳过查词避免覆盖。权限被拒或剪贴板为空则 `autoFill=false`，留空并进入编辑态由用户输入；E/W 快捷键仍走查词填充
         ├── 查词未完成时先创建批注，结果返回后补填注释（pendingNoteFill）
         ├── 用 Range 量出「段落开头 → 选区起点」的文本长度得到偏移（异常时 TreeWalker 兜底），段内再用 indexOf(text, absoluteStart) 校正
         ├── 若本次取偏移失败但仍有活动选区，回退到最后一次有效选区（lastSelection）；选区已清空则直接返回
         ├── 不同类型可自由叠加；同种类型重叠时跳过创建（不取消已有标记）
         └── 存入 annotations[] + POST /api/annotations → MySQL
              │
              └── paragraphSegments（ref）经 deep watch 调用 buildParagraphSegments() 重新切分
                   ├── 收集所有边界点切分，每段记录全部覆盖标注
                   └── <span class="annotated highlight underline"> 合并渲染
```

**两端标点自动裁剪**（`src/utils/selectionText.js` 的 `trimEdgePunctuation` / `trimAnnotationEdges`，在 `useAnnotations.createAnnotation` 统一执行）：创建批注前裁掉选中文本首尾的标点、引号、括号与空白（如 `"Hypocrisy` → `Hypocrisy`；词内 `don't` / `well-known` 不变），`text` 与 `(startOffset, endOffset)` **同步收缩**，使渲染范围、同类型判重与 PDF 导出的偏移定位始终一致。覆盖正文 E/W、右键浮动栏，以及笔记英文行标注（`annotateAt` → 同一创建入口），镜像两侧范围一致；同一套 `trimEdgePunctuation` 也供 `getExpandedSelectionText` 清洗查找关键词，规则不分叉。`applyExpandedSelection` 只把真实选区扩展到词边界、不裁剪标点，故蓝色临时选区可能仍含标点，但最终落库的标注不含。整段都是标点时原样保留，避免「按了 E/W 却没反应」。

#### 嵌套标注优先级

| 优先级 | 类型        | 创建规则 | 卡片弹出 | Delete 删除                  |
| ------ | ----------- | -------- | -------- | ---------------------------- |
| 1      | `highlight` | 无限制   | 优先弹出 | 删高亮后自动弹剩余标注卡片   |
| 2      | `underline` | 无限制   | 次级弹出 | 删下划线后自动弹剩余标注卡片 |

- 嵌套区域中悬停，弹出**最高优先级**的批注卡片
- 两种标注可任意相互叠加渲染（背景黄 + 下划线红 同时生效）

### 查看/编辑批注

```
悬停批注文本 200ms → AnnotationCard 弹出（渐变背景，多层阴影，流畅动画）
    │   （正文 .annotated / 笔记英文行 .annotated 共用此链路；集中卡片三栏列表为只读，见下方说明）
    │
    ├── 自动发音：文本清洗后若匹配 /^[a-zA-Z]+(?:-[a-zA-Z]+)?$/ 且 ≤30 字符，
    │     则预下载英/美发音并播放英式（useAnnotations.preloadAnnotAudio）
    ├── 查看模式：显示注释内容（或"暂无注释，点击编辑"），卡片内滚动不穿透页面
    │
    ├── 点击进入编辑 → textarea 自动聚焦（并锁定当前尺寸避免变形）
    │     ├── 失去焦点 / Enter（Shift+Enter 换行）→ 自动保存
    │     └── 键盘 q → 由 ArticlePage.onAnnotShortcut 统一仲裁删除（输入框 / textarea 内不触发）
    │
    ├── 切换批注时先隐藏旧卡片（避免双重显示）
    ├── 查看模式下移出批注文本 + 卡片 150ms → 关闭卡片
    ├── 编辑模式下移出卡片不关闭，移出后点击卡片外部 → 自动保存并关闭
    └── 滚动文章 / 点击卡片外 → 关闭卡片
```

> 新建批注时（`E`/`W` 键、工具栏按钮创建）会先创建再延时 100ms 弹出卡片，查词结果返回后回填注释（`pendingNoteFill`）。
>
> 集中卡片三栏批注列表为**只读**：悬停整行立即弹出 `AnnotationCard` 的 `readonly` 模式（无 200ms 延时、无需点击、不自动发音），只显示 `note` 或「暂无注释」；`startEdit`、`startEditing` 自动编辑入口被 `readonly` 拦住，且 `ArticlePage` 的 `q` 键仲裁只作用于正文可编辑卡片，不会编辑或删除只读批注。

### 数据存储

批注数据持久化在 MySQL `annotations` 表，通过 API 增删改查：

```json
// POST /api/annotations
{
  "id": "m5k2x...",
  "articleId": "e811a714-...",
  "paragraphIndex": 0,
  "startOffset": 120,
  "endOffset": 135,
  "text": "selected text",
  "type": "highlight",
  "color": "#FFEB3B",
  "note": "用户的注释内容"
}
```

- 批注按文章 ID 隔离，切换文章时自动加载新数据
- 段落偏移量用 `Range` 量取（异常时 `TreeWalker` 兜底），并在段内用 `indexOf(text, absoluteStart)` 校正，避免重复文本误匹配
- 文章删除时批注级联删除（`ON DELETE CASCADE`）

---

## 启动方式

### 手动启动

```bash
# 1. 安装依赖
npm install

# 2. 配置 .env（MySQL 连接信息）

# 3. 启动后端（端口 3000）
npm run dev:server

# 4. 启动前端（端口 5173，监听 0.0.0.0）
npm run dev
```

### 一键启动（Windows）

```bash
start.bat
# 清理旧 Node 进程 + 关闭旧窗口 → 启动后端:3000 + 前端:5173 → 显示 LAN IP → 打开浏览器
```

> `start.bat` 使用纯英文编写，避免中文编码导致命令解析异常。
> 该脚本**不启动** PDF 导出服务（5057）；要启用 PDF 导出请用下面的 `start-all.py`
> （Windows 下双击 `scripts\bat\start-all.bat` 可静默拉起全套服务，含 5057、全程无黑窗；停止用 `scripts\bat\stop-all.bat`）。

### 完整启动（含 MySQL 检查）

```bash
python scripts/start-all.py   # 自动检查/拉起 MySQL80（优先 net start，非管理员回退直接启动 mysqld），再启动后端 / 前端 / PDF 服务
```

### 一键启停脚本（Python）

```bash
python scripts/start-all.py   # MySQL(3306) → 后端(3000) → 前端(5173) → PDF 导出(5057) → 自动打开浏览器
python scripts/stop-all.py    # 前端(5173) → 后端(3000) → PDF 导出(5057) → MySQL
python scripts/restart-backend.py  # 只重启后端(3000)，改完 server/index.js 后用
python scripts/restart-pdf.py      # 只重启 PDF 服务(5057)，改完 server/*.py 后用
```

行为要点：

- 项目根由脚本自身位置推导（`scripts/` 的上级），node / python / MySQL 服务名自动探测，但仍有兜底硬编码路径；双击入口 `scripts/bat/start-all.bat` / `stop-all.bat` 把 `PROJECT_DIR` 与 `VENV_PY` 写死，换机需改这两行
- 端口已在监听的服务直接跳过，不会重复拉起 —— 所以改了代码后跑 `start-all.py` **不会**加载
  新模块（Python 服务启动时一次性导入），需先 `stop-all.py` 停干净，或用对应的 `restart-*.py`
- **带延时的循环就绪检测**（避免"拉起过快"误判）：每拉起一个服务后调用 `wait_for_port(port, timeout, interval)` 轮询 `netstat` 直到 LISTENING（MySQL / 后端 / 前端 / PDF 均最多等待 **10s**，间隔 1s），而非 `sleep(3)` 后一次性判定
- **后端健康检查循环重试**：`wait_for_http_ok('/api/health', timeout=10, interval=1)`，端口就绪 ≠ 应用就绪（后端还需连接 MySQL、幂等建表，期间可能返回 500 或连接被拒），只有拿到 200 才算就绪；HTTPError/URLError 均视为未就绪继续重试，最长 10s
- **就绪后才打开浏览器**：浏览器在端口与健康检查全部轮询结束后才打开；后端未健康时仅告警仍打开前端
- 前端固定 `node node_modules/vite/bin/vite.js`（不经 `npm run dev`）
- PDF 服务用 **`python.exe` + `CREATE_NO_WINDOW`**，不用 `pythonw.exe`：
  `pythonw` 下 `sys.stdout`/`sys.stderr` 为 `None`，uvicorn 配置 logging 时会崩溃且异常无处输出，
  表现为进程静默退出、端口不通（`pdf_service.py` 内亦有兜底）
- MySQL 先用 `net start`；非管理员失败时回退为直接以当前用户启动 `mysqld`（`CREATE_NO_WINDOW` 抑制黑框）
- 后端 / 前端用 `DETACHED_PROCESS`；PDF 服务与直接拉起的 `mysqld` 用 `CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP`（非 `DETACHED_PROCESS`）。均脱离进程组，脚本退出后服务继续存活

> ⚠️ `stop-all.py` 会停止 MySQL（管理员走 `net stop`，否则强杀 3306 上的 `mysqld`）。若该实例还服务其他项目，请只手动关闭前后端。

### 局域网访问

启动后终端显示 `Network: http://192.168.x.x:5173`，同一局域网其他设备直接输入该地址即可访问，无需验证码。

> 首次使用需要添加 Windows 防火墙规则放行端口 5173：
>
> ```cmd
> netsh advfirewall firewall add rule name="Vite5173" dir=in action=allow protocol=TCP localport=5173
> ```

---

## 换电脑后恢复数据

项目根目录的 `db/language_learning.sql` 是数据库数据备份（通过 Git 同步；不含 `CREATE DATABASE` / `USE`，且 `type` / `marks` 等运行期补列需在启动后端后生成），在新电脑上按以下步骤恢复：

```bash
# 1. 克隆代码（或 git pull 拉取最新）
git clone git@github.com:lsp-hubb/language-learning.git
cd language-learning && npm install

# 2. 配置 .env（修改 DB_PASSWORD 为你的 MySQL 密码）

# 3. 创建数据库并导入备份数据
mysql -u root -e "CREATE DATABASE IF NOT EXISTS language_learning DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u root language_learning < db/language_learning.sql

# 4. 启动应用（MySQL 由脚本自动检查/拉起；或先手动 net start MySQL80）
python scripts/start-all.py
#   也可用项目根目录的 start.bat 启动前/后端
```

> 如果 MySQL 设置了 root 密码，命令中需添加 `-p` 参数：`mysql -u root -p ...`

> 每次新增数据后，建议重新导出备份：
>
> ```bash
> mysqldump -u root --databases language_learning > db/language_learning.sql
> git add . && git commit -m "feat: 更新数据库备份" && git push
> ```

---

## 多标签页与文章导航

### 文章导航

文件首页点击文章卡片时，`FileExplorer.onViewArticle(articleId)` 直接 `router.push({ name: 'article', params: { id } })`，在**当前标签页**加载文章（不再新建标签）。文件夹卡片改为**单击** `store.navigateTo(id)` 进入（原双击）。返回有两种：工具栏返回按钮回首页；**Esc 分级返回**——文章页无浮层时第一次 Esc 回首页（文章所属文件夹），首页再按 Esc 则经 `FileExplorer.onEscapeUp` 一次只回上一级文件夹（`parentId`），直到根目录；有右键菜单 / 删除确认 / 对话框时 Esc 让位给它们，导航期间有节流避免连按跳级。两段串起来即「从文章页一路返回根文件夹，一次一返回」。

- 文章卡片右上角「📜 复习」按钮在当前标签跳 `/review/:id`：`ReviewPage` 复用 `NotePanel` 的 `reviewMode`，直接进入与文章页点「收藏」相同的全屏面板（批注 / 重点 / 句子三个只读视图，视图偏好沿用 `localStorage.noteMarkedView`，仍可用 Tab / Shift+Tab 循环切换），点「返回」或按 Esc 回首页；头部「查看原文」按钮跳回 `/article/:id` 原文页（`review-open-original`）；批注数据由复习页 `fetchAnnotations` 后 provide 给 `NotePanel`
- 「收藏」书签图标点击 `stopPropagation`，不会触发打开文章

### 重启恢复

`App.vue` 的 `onVerified()` 读取 `localStorage.lastPage` 并跳转：

```js
const last = localStorage.getItem('lastPage')
if (last && last.startsWith('article:')) {
  router.replace({ name: 'article', params: { id: articleId } })
}
```

- 仅在 `pathname === '/'`（首页）时才恢复，直接访问 `/article/:id` 不会被重定向
- 多标签页中，最后一个加载的标签会覆盖 `lastPage`（合理默认值）

### lastPage 更新策略

- 每次 `ArticlePage` 加载时写入 `localStorage.lastPage = "article:{当前文章ID}"`
- 多标签页中，**最后一个加载的标签**覆盖 lastPage（合理默认值）

---

## 状态持久化

| 存储方式                                       | 用途                                                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| MySQL                                          | 文件夹、文章（含 `notes` 笔记、`marks` 重点标记）、批注、收藏、画布笔迹数据                                                       |
| `localStorage.lastPage`                        | 最后浏览的页面（`article:<id>` / `folder:<id>`），重启后自动恢复                                                                  |
| `localStorage.lastFolderId`                    | 最后浏览的文件夹 ID                                                                                                               |
| `localStorage.fontSize`                        | 阅读字号（12–32，默认 16；`useFontSize.js` 单例，正文工具栏与 AI 释义卡片共用）                                                    |
| `localStorage.sidePanelState`                  | AI 面板（右侧）当前站点（`{ site }`：元宝 / 豆包 / 本地 / AI 释义，下次进入保持）                                                         |
| `localStorage.aiExplainConversations`          | AI 释义会话列表（`{ activeId, records }`：每条 = 一次释义对话（含 `articleId` / `articleTitle` 所属文章快照与 `followups` 追问），最多 30 条 / 每条 50 条追问，400ms 防抖写入，刷新 / 切换文章保留；会话栏按文章分组显示） |
| `localStorage.localChatConversations`          | 本地模型聊天会话列表（`{ activeId, conversations }`，最多 30 个会话 / 每会话 200 条消息）                                          |
| `localStorage.readerScroll:<articleId>`        | 正文阅读滚动位置（200ms 防抖写入，刷新/重进恢复）                                                                                 |
| `localStorage.noteScroll:<articleId>`          | 笔记面板滚动位置（刷新/重进恢复）                                                                                                 |
| `localStorage.noteMarkedView`                  | 集中卡片当前视图（`annotations` / `vocab` / `favorites`），切换视图时写入，打开「收藏」时恢复；白名单校验，首次默认 `annotations` |
| ~~`localStorage.note_marks_<articleId>`~~      | **已废弃**：重点标记已改为入库 `articles.marks`（经 `GET/PUT /api/articles/:id/marks`）                                           |
| `localStorage._manual_word_card_pos`           | 手动查词卡片位置（`{ x, y }`）                                                                                                    |
| ~~`localStorage._canvas_strokes_<articleId>`~~ | **历史遗留键**：代码中只剩 `getItem` 兜底回退，**已无任何 `setItem` 写入方**，等价于只读残留                                      |

- 刷新页面：保持在当前文件夹/文章不变
- 重启前后端：自动跳转到上次退出时的页面（仅在 `pathname === '/'` 时恢复，避免覆盖直接访问的文章 URL）
- 从文章返回首页：跳过重复初始化，无加载闪烁

---

## 环境变量（.env）

```
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_password
DB_NAME=language_learning
SERVER_PORT=3000

# 朗读 TTS 子进程用（可选，有默认值）
PYTHON_HOME=D:\PythonFiles\.venv            # 默认 D:\PythonFiles\.venv
```

**默认值**（`server/db.js` / `server/index.js`）：`DB_HOST=localhost`、`DB_PORT=3306`（无效值回退）、
`DB_USER=root`、`DB_PASSWORD=''`、`DB_NAME=language_learning`、`SERVER_PORT=3000`。

> 另有 `VITE_FOCUS_EDITOR=1` 可**开启**「组件检查器跳转后自动置前编辑器窗口」——该行为**默认关闭**（见下节）。

---

## Vite 配置要点（`vite.config.js`）

| 能力             | 说明                                                                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 代理             | `/api` → `http://localhost:3000`；`server.host: '0.0.0.0'`，端口 5173                                                                                          |
| 别名             | `@` → `./src`（`jsconfig.json` 同步配置）                                                                                                                      |
| 插件             | `@vitejs/plugin-vue`、`vite-plugin-vue-devtools`                                                                                                              |
| 组件检查器       | `componentInspector.toggleComboKey: 'control-i'`（即 **Ctrl+I**）、`toggleButtonVisibility: 'active'`                                                          |
| 无黑窗打开编辑器 | 自定义插件 `no-window-open-in-editor` 拦截 Vite 内置 `/__open-in-editor` 请求，直接 `spawn` 编辑器 exe（`--goto file:line:col`），绕开 `cmd.exe` 避免弹黑窗    |
| 编辑器 exe 探测  | `resolveEditorExe()`：先试常见 VS Code / CodeBuddy 安装路径，再用 `where code` 反推真实 exe（`<安装目录>\Code.exe`）；找不到时降级为 `code`                    |
| 窗口置前         | 打开文件后用 `pythonw scripts/focus_editor.py --process <exe名> --file <路径> --root <项目根>` 把编辑器提到最前；**默认关闭**，需 `VITE_FOCUS_EDITOR=1` 才启用 |
| pythonw 探测     | `resolvePythonw()`：项目内 `.venv` → 上级目录 `.venv` → PATH（用 `pythonw` 而非 `python` 以避免控制台窗口）                                                    |

---

## 脚本命令

| 命令                 | 说明                                       |
| -------------------- | ------------------------------------------ |
| `npm run dev`        | 启动 Vite 开发服务器（前端，监听 0.0.0.0） |
| `npm run dev:server` | 启动 Express 后端                          |
| `npm run build`      | 生产构建                                   |
| `npm run preview`    | 预览生产构建                               |
| `npm run test:unit`  | 运行 Vitest 单元测试                       |
| `npm run format`     | Prettier 代码格式化                        |

---

> Python 虚拟环境配置与后端调用说明见 [docs/python-env.md](../docs/python-env.md)。
>
> 与本机磁盘 / 运行时相关的全部接口（Python 路径、文件存储、启停脚本、EXE 探测、端口、localStorage）见 [markdown/DISK_INTERFACES.md](./DISK_INTERFACES.md)。

---

## 当前数据概览

> 以下数据基于当前运行中的数据库（`language_learning`），实际数据随使用变化。数据备份见 `db/language_learning.sql`。

| 表             | 数量 | 说明                                                                                    |
| -------------- | ---- | --------------------------------------------------------------------------------------- |
| folders        | -    | 经济学人日刊各月目录 + 其他空文件夹（数量随使用变化）                                   |
| articles       | -    | 文章（数量随使用变化）                                                                  |
| annotations    | -    | 高亮、下划线两种批注（数量随使用变化。注：`sentence` 类型已从前端移除，但数据库仍兼容） |
| favorites      | -    | 收藏的文章 ID                                                                           |
| canvas_strokes | -    | 每篇文章一条笔迹 JSON                                                                   |

> `paragraph_notes` 等旧列已从当前 SQL 备份与代码中移除；`sentence` 仅为 `annotations.type` 的历史取值。

---

## Git 版本管理

项目已初始化 Git 仓库，当前分支 `main` 跟踪 `origin/main`；截至 2026-11-06 已推送至 `37064e9`，本地与远端同步。远端 `origin` 为 SSH 地址 `git@github.com:lsp-hubb/language-learning.git`（本机 HTTPS/443 被阻断，推送必须走 SSH）。`node_modules`、`.env`、`mysql-data/`、`migrate-mysql.ps1` 已排除；临时测试日志 `.vitest-out.txt` 未忽略，`git add .` 前需排除。

```bash
git status -sb                 # 查看改动与 ahead/behind
git add .                      # 暂存所有改动（先排除临时文件）
git commit -m "feat: 描述"     # 提交
git push                       # 推送到 origin/main（SSH）
```

详细使用方法见 [GIT_GUIDE.md](./GIT_GUIDE.md)。

### 近期提交

> 曾于 2026-09-24 起暂停版本管理，2026-11-06 已把重建后积压的本地提交一次性推送至远端（下表首 5 条均已推送）；
> `0373a11` 之前的 `5b5ffb4` … `e5645bf` 为重建前保留的历史说明记录。
> 完整历史提交表见 [GIT_GUIDE.md](./GIT_GUIDE.md)，本表为摘要；后续提交以 `git log` 为准。

| 提交      | 说明                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| `37064e9` | refactor: 精简试题相关代码与旧脚本，同步功能修复并全量更新 Markdown 文档                                      |
| `c2b7298` | chore: 空变更提交                                                                                             |
| `626ed23` | feat: 考研英语完形模块 + 答题判分 + 批注/画布/PDF导出优化 + 启动脚本整理                                      |
| `d7e199b` | chore: 恢复业务文件 Git 跟踪（node_modules_broken 保持忽略）                                                  |
| `ea34399` | chore: 取消误跟踪文件版本控制（node_modules_broken 等），保留磁盘文件                                         |
| `0373a11` | chore: 初始化提交                                                                                             |
| `5b5ffb4` | feat: 笔记面板精简(去导航条/卡片头) + 允许不同类型批注重叠 + 命中描边修复 + 启动脚本浏览器后置 + 换机迁移文档 |
| `b63136c` | feat: 重点集中卡片 + 批注栏右键弹出 + 高亮排版修复                                                            |
| `33b1980` | feat: PDF下划线BBox==Rect修复(粗细一致) + 笔记选中反向联动正文高亮跳转 + 启动脚本无黑框 + 文档同步            |
| `ea18cc9` | docs: 同步 GIT_GUIDE 提交记录表(a9716e0)                                                                      |
| `a9716e0` | feat: PDF导出/笔记交互优化 + 单词边界破折号支持 + 快捷键 r/l + 消息提示左上角                                 |
| `e5645bf` | docs: 提交记录表补充 6fb97ee 与 1dd3dfe                                                                       |
| `6fb97ee` | docs: 全量核对代码并同步更新所有 markdown 文档                                                                |
| `1dd3dfe` | feat: 正文选中联动笔记面板查找高亮 + 组件检查器改 Ctrl+I + 启停脚本免管理员处理 MySQL                         |
| `7557acf` | feat: 参考项目UI改造（顶部栏/阅读区/右侧面板）引入 Element Plus + 文档更新                                    |
| `51a44b0` | feat: 组件检查器定位后自动将编辑器窗口前置                                                                    |
| `73e8db5` | fix: 动态探测编辑器exe，修复组件检查器弹cmd黑窗                                                               |
| `1ff2e42` | refactor: 移除侧面板顶部标签栏，改由工具栏开关控制面板内容                                                    |
| `6f0f359` | feat: 右侧面板改为AI与笔记双标签页，照搬参考项目NotePanel                                                     |
| `51b988f` | style: ContentArea文件夹按名称排序                                                                            |
| `b1c30c2` | refactor: 彻底移除文章翻译功能                                                                                |
| `475a4f7` | chore: 移除已无功能的英文句点误判文档(abbrev-dot.md)                                                          |
| `87cee0b` | refactor: 移除段落翻译和翻译句子高亮功能                                                                      |
| `3d93ede` | chore: 清理旧迁移代码、更新数据库备份、同步markdown文档                                                       |
| `ce6b764` | feat: b键快捷打开段落笔记 + 自动聚焦 + 阅读器/编辑器宽度加大 + 字号同步 + 编辑器v-once移除                    |
| `07cb0ba` | style: 界面背景色统一 + 笔记字号增大 + 修复悬停笔记按钮抖动                                                   |
| `796992e` | fix: 笔记按钮位置固定 — right:0+translateX替代硬编码                                                          |
| `1bcf755` | chore: 移除调试日志 — 笔记功能稳定后清理                                                                      |
| `7db5445` | docs: 段落笔记功能文档 — 数据结构/API/表结构说明                                                              |
| `4e0766d` | feat: 笔记阅读/编辑双模式 — 有内容阅读，无内容直接编辑                                                        |
| `9530658` | feat: 段落笔记 — 右侧笔记指示器、侧面板编辑器、JSON存储                                                       |
| `0df051e` | feat: 编辑器无缝切换、居中编辑指示、环境要求文档                                                              |
| `9926b15` | feat: pythonw无窗口运行脚本、TXT导入、文章预览、SVG图标替换                                                   |
| `344e6b0` | feat: 书签面板、Python脚本启动、工具栏纯图标按钮                                                              |
| `cb9d30c` | feat: 加载状态优化 + 注释卡片Enter确认 + SVG图标统一                                                          |
| `915b7ac` | feat: 翻译句子高亮 + 批注栏开关/内嵌按钮 + 左侧工具栏                                                         |
| `7d775eb` | feat: sentence批注卡片不可见 + 同类型不可重叠                                                                 |
| `4d65414` | fix: 长难句Delete改鼠标悬停定位                                                                               |
| `603d0c7` | fix: 长难句蓝色+支持Delete删除+嵌套连续删除自动弹卡                                                           |
| `aab7901` | feat: 多页阅读视图、查词开关、UI优化                                                                          |
| `faafd11` | fix: ManualWordCard查词防重复 + 样式优化                                                                      |
| `fec6ef1` | docs: 全量更新markdown — 移除验证码/回收站API补充                                                             |
| `180ce80` | feat: 段落编号悬停显示+翻译提示仅has-trans时显示                                                              |
| `28d8355` | feat: 段落翻译导入(S键切换)+文章编辑器修复+画布字号调节                                                       |
| `c45e72c` | chore: 移除访问验证码; 修复启动脚本标签问题; 更新文档                                                         |
| `e0116ec` | fix: App.vue多标签导航; feat: 字号调节+工具栏布局                                                             |
| `83a3874` | feat: 画布线宽2px+空格切换颜色; 查词默认关闭; 注释快捷键修复                                                  |

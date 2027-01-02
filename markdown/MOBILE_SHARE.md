# 手机共享查看方案（局域网扫码同步 + 独立离线 APK）

> 状态：**已实现（阶段 0~3 完成，待手机装机实测）**。本文以**当前实际代码**为准描述实现；凡是"设计取舍 / 未实现但计划中"的内容都会显式标注，避免与已落地功能混淆。
>
> 网页数据变更后如何通过扫码与手机对齐（全量覆盖 / 单文件夹合并 / 单篇文章合并、新增文章、数据改动、文件夹增删改移等）见 `MOBILE_SYNC_ALIGNMENT.md`。

---

## 0. 先分清边界：三套界面、两套前端、一个后端（务必不要弄混）

这是理解本方案最重要的一节。项目里现在同时存在**桌面网页**和**手机页面**两套完全不同的阅读界面，以及一个供开发调试的**桌面预览页**。它们不是同一套代码，数据来源、运行位置、能力都不同。

| 名称 | 它是什么 | 代码位置 | 运行位置 | 数据来源 | 能不能编辑 |
|---|---|---|---|---|---|
| **桌面网页**（"这个网页"） | 原来完整的项目前端，Element Plus 桌面 UI | `src/`（`src/views/ArticlePage.vue`、`src/components/ArticleReader.vue` / `NotePanel.vue` 等） | 电脑浏览器 `localhost:5173` | 实时调后端 `/api/*` 读写 MySQL | ✅ 完整可编辑（正文/批注/红线/笔记/查词/AI/导出） |
| **手机页面**（手机 APK 里的 H5） | 为手机**重新设计**的只读移动端界面，纯自研轻量 Vue，无 Element Plus | `mobile/src/`（`App.vue`、`data.js`、`style.css`） | 手机 APK 的 WebView 内 | 只读本地同步包 `/data/bundle.json`（约 4 MB，每次启动全量读）+ IndexedDB 分层存储（`bundle` 基线 / `audio` 按 key 音频 / `edits` 本机增量编辑）；单文件夹、单篇文章同步时与基线合并，音频按段取 | ⚠️ 正文/笔记/批注只读，但笔记卡片可收藏句子、双击词汇条标记重点（存本机 `edits`，后续支持单篇 / 单文件夹回传电脑）；仅本机偏好（字号/字幕）；收藏与重点可按单篇 / 单文件夹回传电脑 |
| **桌面预览页** | 开发调试工具：在电脑浏览器里**直接挂载手机页面那套组件**来看手机长什么样 | `src/views/MobilePreview.vue`（路由 `/mobile-preview`） | 电脑浏览器 `localhost:5173/mobile-preview` | 工具栏可选同步文件夹（默认 `2026-11-28`，可选全量），解包 `/api/mobile/sync`（带 `?folderId=` 与 `audio=1`，始终含音频）后经 `setPreviewSource()` 注入手机 H5 | ❌ 只读（同手机页面） |
| **Android 原生壳** | 只负责扫码/下载/解压/WebView 容器的 Kotlin 程序，**不含阅读界面** | `D:\AndroidSdk\LanguageLearningAPK`（项目 Git 之外） | 手机 | 下载 `llsync.zip` 解压到 `filesDir/sync/` | — |
| **后端** | 唯一权威数据源，提供业务接口 + 4 个手机同步端点 | `server/index.js` + MySQL | 电脑 `127.0.0.1:3000` | MySQL + `server/.tts-cache/` | ✅ 写权威 |

**四条容易弄混的界线，请特别留意：**

1. **桌面网页 ≠ 手机页面**。桌面网页是 `src/` 那套（Element Plus、可编辑、侧栏、右键菜单、快捷键、AI 侧栏、PDF/视频导出）；手机页面是 `mobile/src/` 另起炉灶写的一套（只读、单列全屏、底部标签）。二者风格参考、共用极少数纯逻辑（见下），**界面代码与数据来源完全独立**。改 `mobile/src/components/` / `composables/` 下任一文件都不会改变桌面网页，改 `ArticlePage.vue` 也不会改变手机页面。
2. **桌面预览页里显示的是"手机页面"，不是"桌面网页"**。`MobilePreview.vue` 里 `import MobileApp from '../../mobile/src/App.vue'`，所以按 `Ctrl+I` 组件检查器点选元素定位到的是 `mobile/src/components/*.vue`（或路由壳 `mobile/src/App.vue`、区域样式 `mobile/src/styles/*.css`）——改它即同时改「预览页」和「手机 APK 内的 H5」，但**不影响桌面网页**。
3. **后端不区分"网页版接口 / 手机版接口"**。桌面网页直接调 `/api/articles`、`/api/annotations` 等业务 CRUD 实时读写；手机页面**一个业务 CRUD 接口都不调**，只在同步时下载一个静态 zip，阅读全程离线（选中查词例外：需手机联网直连有道，由 APK 原生 Bridge 代发，不经过电脑后端）。后端为手机只新增 4 个端点：`/api/mobile/lan-info`、`/api/mobile/sync`（下载包）、`/api/mobile/upload-edits`（手机回传收藏 / 重点，单篇或单文件夹增量合并）、`/api/mobile/build-apk`（开发期一键重编译 APK，非阅读功能）。
4. **两套前端构建、两套 localStorage 互不干扰**。`npm run build` 构建桌面网页到 `dist/`；`npm run build:mobile` 构建手机 H5 到 `mobile/dist/`，再拷进 APK `assets/mobile/`。桌面网页的 localStorage（17 个键，见 `DISK_INTERFACES.md FE-03`）与手机 WebView 的 localStorage（`mobileFontSize`、`mobileFontFamily`、`readSubtitleEnabled`、`lastArticleId`、`readerScroll:<articleId>`）分属不同 origin/进程，字号与字体还特意用了独立键名，避免与桌面网页的 `fontSize` 混淆。

**两套前端共用的纯逻辑**（经 Vite 别名 `@shared` → `src/utils/` 引入，桌面 store 与手机端引用同一份，避免规则漂移）：
- `src/utils/noteParse.js`：笔记解析 `parseNoteCards`、文本定位 `findTextInParagraphs`、归一化 `normKey`；
- `src/utils/articleSort.js`：文章标题排序 `articleSortKey` / `compareArticlesByTitle`（前导数字与 `Page11-…` 页码按数值排，其余按整串比较；桌面 `src/stores/fileExplorer.js` 从此处 re-export，手机端文章列表与搜索结果都用它，与网页一致）；
- `src/utils/numberListening.js`：数字听力训练题库（`CATEGORIES` A/B/C 三类、`generateQuestions`、`gradeQuestion`）、238 个固定积木清单 `AUDIO_BLOCKS` 与千分位 `formatThousands`；手机端 `mobile/src/components/NumberListening.vue`（配套 `composables/useNumberRound.js` 等）与桌面 `src/views/NumberListening.vue` 共用同一题库与积木清单。

其余组件、样式、数据层全部各自独立。

---

## 1. 目标与已确认边界

把电脑上的文章与标注**同步到手机本地**（默认全量，可选单文件夹或单篇文章），手机用一个**独立 APK** 离线只读查看，阅读界面按手机重新设计（风格参考桌面网页，细节按触屏调整）。

| 决策项 | 结论 |
|---|---|
| 局域网扫码的作用 | **仅用于同步数据**：手机扫电脑二维码 → 下载同步包到手机本地。扫码不是用来"打开网页阅读"，手机阅读时不依赖电脑 |
| 手机端形态 | **独立 Android APK**，自带按手机重新设计的只读阅读 H5，阅读**不需要电脑在线**；文章/标注/音频全在本地，仅「选中查词」需手机联网直连有道 |
| 同步范围（电脑端选） | **全量同步**、**当前文件夹同步**或**当前文件夹内单篇同步**：弹窗按当前所在文件夹（与面包屑一致）定位，无需挑文件夹，选范围生成二维码（当前文件夹带 `?folderId=`、单篇带 `?articleId=`），APK 无需改动 |
| 同步模式 | **全量覆盖 / 单文件夹合并 / 单篇文章合并**：全量同步整包覆盖；单文件夹同步只新增/更新所选文件夹及其子文件夹；单篇同步只新增/更新所选这一篇（含正文/笔记/批注/收藏/笔迹/已读段/音频），其余数据保留（手机 H5 借 IndexedDB 基线按文件夹或单篇粒度合并）。详见 `MOBILE_SYNC_ALIGNMENT.md` |
| 手机端权限 | 文章 / 批注 / 红线 / 笔记正文**只读**，无编辑 / 新增 / 删除；笔记卡片支持收藏句子（☆/★ 按钮）与双击词汇条标记重点，连同音频缓存一起先写本机 IndexedDB（`edits` / `audio` store）；可在电脑端「📱 同步到手机」弹窗切「手机回传」（扫码图标），或手机首页右上角扫码图标 / 设置内「回传收藏与重点到电脑」扫码，仅单篇 / 单文件夹按内容签名增量合并回电脑（不支持全量回传） |
| 音频 | 手机上**只保留一个音色** `en-US-AndrewNeural`（Andrew）。两种来源并存：① 电脑端勾选「同步音频」随同步包落到本地；② **手机端按文章在线并发合成**（阅读页右上角音频按钮打开「音频准备情况」面板查看逐段状态并一键 6 路并发下载，联网调 Edge TTS，写入本机 IndexedDB），均离线可播、与电脑音频共用同一 `audio` store |
| 阅读偏好（localStorage） | **不打包、不同步**，手机本机独立设置（当前仅字号、双语字幕开关） |
| 电脑角色 | 数据与同步服务的唯一权威源；仅同步瞬间需要开机、连同一 WiFi |
| 桌面预览页 | 开发调试手段，不是产品形态；改手机 UI 时用它配合 Vue 组件定位，免去反复装机 |

---

## 2. 同步包格式（复用现有 folder-bundle，不另起炉灶）

**关键设计：同步包直接复用项目已有的「文件夹数据包」格式，无需新设计数据结构。**

后端 `server/folderBundle.js` 已有：
- `buildExport(pool, folderId, voices)`（`:177-376`）：`folderId` 为 `'root'`（或空）时导出全部未删文件夹；为真实 ID 时只导出该文件夹及其全部子文件夹，并在 `source.folderId` / `source.folderName` 标注来源。产出 `format:'language-learning/folder-bundle', version:2` 的 bundle，含 `folders[]`、`articles[]`（`content/notes/marks/noteFavorites/readParagraphs`）、`annotations[]`、`favorites[]`、`canvasStrokes[]`、`audioManifest`。第 3 个参数 `voices` 是为手机同步新增的可选参数，默认 `READ_TTS_VOICES` 三音色，保持桌面导出行为不变；传空数组 `[]` 则生成空音频清单（无音频同步包）。
- `buildAudioSidecar(bundleSource, audioManifest, exportedAt)`（`:407-425`）：按 `audioManifest.files` 从 `server/.tts-cache/` 读出 `{key, audio, words}`。

`/api/mobile/sync` 读 `req.query.folderId`（缺省 `'root'`）与 `req.query.articleId`（可选）；勾选「同步音频」时追加 `?audio=1`，后端传 `['en-US-AndrewNeural']` 生成 `audio.json`，音频清单与边车**只含 Andrew 单音色**、且只覆盖所选范围，体积约为整库三音色的 1/3。**默认不带 `audio=1`**：`buildExport` 传 `voices=[]`，只打 `bundle.json`（不含 `audio.json`），包更小更快；手机端保留 IndexedDB 中上次已缓存音频。JSZip 在后端直接打成 `llsync.zip`：

```
llsync.zip
├── bundle.json        # folder-bundle v2，格式/版本与桌面导出一致
└── audio.json         # 仅 ?audio=1 时才有：tts-audio-bundle v1，只含 Andrew 一个音色
```

手机端**不跑** `importBundle()` 的 UUID 重生成逻辑（那是给"回导电脑、避免主键冲突"用的）；手机只读展示，直接用原 ID，全量时整包覆盖、单文件夹时按文件夹粒度合并、单篇时按单篇文章粒度合并，不写回电脑。

> JSZip 在三处的角色不同，别混：`server/index.js` 用它**生成** `llsync.zip`；`src/views/MobilePreview.vue` 用它**解包**同一个 zip 喂给桌面预览页；`src/utils/folderBundle.js`（桌面导出/导入的 `.llfolder.zip`）与手机同步包无关，只是共用了 bundle 数据格式。

---

## 3. 整体架构与数据流

```
┌──────────────────── 电脑（仅同步 / 开发预览时需开机 + 同一 WiFi） ────────────────────┐
│                                                                                     │
│  MySQL80 (3306) ──▶ Express (3000, 127.0.0.1) ── spawn ──▶ Python edge-tts(联网)    │
│                        ├─ 业务 CRUD /api/*  ← 桌面网页实时读写                       │
│                        ├─ GET /api/mobile/lan-info   探测本机 IPv4                   │
│                        ├─ GET /api/mobile/sync       → llsync.zip（默认无音频，       │
│                        │                               可选 ?folderId=&audio=1）    │
│                        └─ POST /api/mobile/build-apk → 构建 H5 + 重编译 APK（开发期） │
│                                  ▲ /api 代理                                        │
│  Vite (5173, 0.0.0.0) ───────────┘                                                  │
│    ├─ /                  桌面网页（src/，Element Plus，可编辑）                       │
│    ├─ /mobile-preview    桌面预览页（挂 mobile/src/App.vue，开发调试）                │
│    └─ 「📱 同步到手机」弹窗二维码：http://<PC_LAN_IP>:5173/api/mobile/sync[?folderId=|?articleId=][&audio=1] │
└────────────────────────────────┬────────────────────────────────────────────────────┘
                                 │  手机扫码 → HTTP 下载 llsync.zip（同 WiFi）
                                 ▼
┌──────────────────── 手机 APK（阅读无需电脑在线） ─────────────────────────────────────┐
│  Android 原生壳（Kotlin，无阅读界面）                                                 │
│    ├─ ZXing 扫码 → OkHttp 下载 zip → 校验 format/version → 原子解压覆盖 filesDir/sync │
│    │    └─ audio.json 可选：无音频包仅解压 bundle.json                                 │
│    ├─ NativeBridge.removeAudioFile()：H5 落库后删磁盘 audio.json（不留双份）           │
│    └─ NativeBridge.fetchYoudao()：代发有道查词（绕 CORS，手机联网，不经电脑）         │
│  ┌────────────────────────────────────────────────────────────────────────────────┐  │
│  │ 手机页面 H5（mobile/src/，只读）                                                │  │
│  │   ├─ WebViewAssetLoader 同源映射到 https://appassets.androidplatform.net/      │  │
│  │   │    ├─ /           → assets/mobile/（H5 静态资源）                           │  │
│  │   │    └─ /data/      → filesDir/sync/（bundle.json；audio.json 勾选时同步瞬间存在）│  │
│  │   ├─ IndexedDB（llsync-baseline v2）：meta 签名 / bundle 基线 / audio 按 key      │  │
│  │   │    └─ 签名未变或有音频包才处理 audio；无音频包保留已缓存音频                  │  │
│  │   ├─ 文件夹/文章列表/全库搜索 + 正文(批注高亮/红线) + 笔记卡片                   │  │
│  │   ├─ 单音色 Andrew 朗读（getAudio(key) 按段取 + WordBoundary 逐词高亮 + 双语字幕）│  │
│  │   ├─ 音频准备情况面板 + 6 路并发在线合成：NativeBridge.synthEdgeTts → IndexedDB audio │  │
│  │   ├─ 选中查词：长按选词 → 顶部卡片（点音标发音/释义/联想词），联网经 Bridge    │  │
│  │   └─ localStorage 存本机偏好与阅读位置（字号/字幕/上次文章/滚动位置），不回传      │  │
│  └────────────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

**与桌面网页架构相比的新增件**（后端表结构与业务接口都不改）：
1. 后端新增 3 个 `/api/mobile/*` 端点（2 个只读同步相关 + 1 个开发期构建）；
2. 桌面网页新增「📱 同步到手机」弹窗、`/mobile-preview` 预览页；
3. 前端仓库新增 `mobile/` 独立 H5 工程与 `npm run build:mobile`；
4. 项目 Git 之外新增 Android Studio 原生壳工程 `D:\AndroidSdk\LanguageLearningAPK`。

---

## 4. 数据同步流程（全量覆盖 / 单文件夹合并 / 单篇文章合并）

### 4.1 电脑端
1. 桌面网页 `FileExplorer.vue` 工具栏「📱 同步到手机」打开 `MobileSyncDialog.vue`，弹窗按当前所在文件夹（`store.currentFolderId`，与面包屑一致，顶部显示路径）定位，无需挑文件夹；并发请求 `GET /api/mobile/lan-info` 拿本机 IPv4 列表（可下拉切换）、进程级随机 `token` 与 `GET /api/mobile/articles` 拿全部未删文章列表（过滤出当前文件夹内文章，按 `compareArticlesByTitle` 排序），选「全量同步」「当前文件夹」或「文件夹内文章」+ 当前文件夹内某篇，并勾选「同步音频」（默认关闭，仅文字数据），用 `qrcode` 前端生成二维码 `http://<LAN_IP>:<port>/api/mobile/sync?token=<token>`（单文件夹追加 `&folderId=<id>`、单篇追加 `&articleId=<id>`；勾选同步音频时追加 `&audio=1`；`port` 取当前 `location.port`，默认 5173；后端重启后 token 失效，需重新打开弹窗生成二维码）。
2. `GET /api/mobile/sync`（`server/index.js:343`，经 `requireMobileToken` 校验私网 Origin + `token`，`isAllowedOrigin`/`isPrivateHost` 防跨站与公网 SSRF）：读 `req.query.folderId`（缺省 `'root'`）与 `req.query.articleId`（可选），按 `includeAudio`（`audio=1` / `audio=true`）决定 `buildExport(pool, folderId, includeAudio ? [MOBILE_SYNC_VOICE] : [], articleId)`；勾选时再 `buildAudioSidecar()` 并把 `audio.json` 打进 zip，否则只打 `bundle.json`。JSZip 流式返回 `application/zip`，带 `X-Sync-Voice` / `X-Sync-Audio` / `X-Sync-Scope` / `X-Sync-Folder-Id` / `X-Sync-Article-Id` / `X-Sync-Counts`（`audioItems` 为本次包音频段数）响应头。**后端仍只监听 `127.0.0.1:3000`**，手机经 Vite `5173` 的 `/api` 代理访问，无需改绑定地址或开放 3000 端口。
3. 首次需放行 5173 入站（`README.md` §6）：
   ```cmd
   netsh advfirewall firewall add rule name="Vite5173" dir=in action=allow protocol=TCP localport=5173
   ```

### 4.2 手机端（原生壳负责）
1. ZXing 扫码得同步地址（需 `CAMERA` + `INTERNET` 权限、`usesCleartextTraffic="true"`，因局域网是明文 HTTP）；`parseSyncUrl()` 严格校验 `http` + 私网/本机 host（10/8、192.168/16、172.16~31/12）+ 精确路径 `/api/mobile/sync` + 非空 `token`，并启动前台服务显示「正在与电脑同步数据」。
2. OkHttp GET 下载 zip（进度显示、300s 读超时；累计下载字节超过 `MAX_SYNC_ZIP_BYTES` = **1 GB** 立即中止）到缓存临时文件。
3. 校验 `bundle.json` 为合法 JSON 且含 `format:'language-learning/folder-bundle'` 与 `version:2`，单 entry 与解压字节同样受 1 GB 上限约束；`audio.json` 可选（无音频包可缺省），Toast 在无音频时显示「已同步 · N 篇文章（未含音频）」。
4. 解压包内存在的文件（`bundle.json` + 可选 `audio.json`）到**新目录** `filesDir/sync_new/`，全部成功后再原子替换 `filesDir/sync/`（旧目录改名备份就位、失败回滚），避免中途失败损坏旧数据；失败弹窗提示检查同一 WiFi / 电脑开机 / 防火墙 5173。
5. WebView `reload()` 重新加载本地 H5，`mobile/src/data.js` 每次只读 `/data/bundle.json`（约 4 MB），用包签名（`exportedAt|source.folderId|source.articleId|counts.articles|counts.audioFiles`）与 IndexedDB `meta` 比对：签名未变则直接用已落库的基线 + 按 key 音频（常态启动不碰 194 MB 的 `audio.json`）；签名变化才尝试读 `/data/audio.json`——有 `audio.json` 时全量包整包覆盖、单文件夹包调 `mergeFolderSnapshot()`、单篇包调 `mergeArticleSnapshot()` 合并，随后 `syncAudioStore()` 按 key 写音频、写回 `bundle`/`meta`，最后调 `NativeBridge.removeAudioFile()` 删磁盘 `audio.json`；**无 `audio.json`（无音频包）时跳过 `syncAudioStore()`，保留 IndexedDB 已缓存音频，仅更新 `bundle`/`meta`，不算「同步数据不完整」**。

> 同步频率：想更新手机内容时扫一次码即可；全量覆盖、单文件夹或单篇合并，手机在所选范围内始终与电脑某一时刻一致，不产生数据分叉，**也不影响手机本机 localStorage 偏好**。单文件夹/单篇同步的边界（首次需先全量、无法删除其他数据等）见 `MOBILE_SYNC_ALIGNMENT.md §5`。

---

## 5. 手机页面 H5 实现（`mobile/src/`，只读）

### 5.1 技术栈与数据层
- **纯 Vue 3 + Vite + 自研 CSS**：没有 Element Plus、没有 Pinia、没有 Vant、没有其他第三方 UI 库（保持 APK 体积与加载速度）。独立配置 `mobile/vite.config.js`，`npm run build:mobile` 输出 `mobile/dist/`，拷进 APK `app/src/main/assets/mobile/`。
- **双数据源适配（同一套组件，两种宿主）**：`mobile/src/data.js` 默认从 `/data/bundle.json` 读取文章清单（手机 APK 的 WebViewAssetLoader 映射），IndexedDB（`llsync-baseline` v3，四个 store：`meta` 包签名 / `bundle` 合并基线 / `audio` 按 key 音频 / `edits` 本机收藏重点增量）作为单文件夹合并基线与音频库；朗读时 `getAudio(key)` 按段取音频。桌面预览页则调 `setPreviewSource(bundle, audioItems)` 注入解包后的同源数据，不读写 IndexedDB，`getAudio()` 从内存 `audioMap` 取。手机 APK 不调用 `setPreviewSource`，二者展示数据一致。
- **选中查词（`mobile/src/lookup.js`）**：阅读页常驻可拖拽的「查词」悬浮按钮（`.lookup-tool` 放大镜按钮，`z-index: 2000` 高于全部弹层与 Toast；坐标由 `lookupToolPos` 决定，首次默认右下角，拖拽超过 `LOOKUP_DRAG_THRESHOLD`=6px 后存 `localStorage.mobileLookupToolPos`，按 `.mobile-app` 尺寸钳制边界），不随选区移动也不收起，触摸/鼠标事件 `.stop` 不干扰原生选词与选择柄拖动；长按选中正文英文、松手（手离开屏幕）且选区稳定后由 `commitReaderSelection()` 仅缓存选中的词（`lookupTool`），**不自动弹查词卡**，点查词按钮才弹卡，用户可从容拖动原生选择柄调整选区（`scheduleReaderSelection()` 有 `isTouching || isMouseDown` 守卫，手指仍按着 / 鼠标未松开时绝不排程，由 `touchend`/`touchcancel`/`mouseup` 触发、`selectionchange` 在已松手时兜底防原生选择柄吞掉事件；松手后选区需稳定 `SELECTION_SETTLE_MS`=900ms 才提交选中词，拖柄期间 `selectionchange` 不断重置计时器并清缓存，避免刚选中还没来得及拖就定下词；并用 350ms 时间窗忽略触屏松手后浏览器合成的 `mousedown`/`mouseup` 避免打断待提交计时，正文区校验；触碰 / 选区变化 / 滚动 / 切标签 / 退出阅读页清选中词缓存，按钮本身始终常驻）。取词复用网页同一套选区补全算法（`src/utils/selectionText.js:14` `expandedSelectionRange()` / `:83` `getExpandedSelectionText()`，经 `@shared` 别名引入：仅当边界落在单词内部才按空白或连字符/破折号 `- – —` 补全到词首/词尾，已在词首/词尾不扩展，再经 `trimEdgePunctuation()` 裁掉首尾标点取整段文本；只读不改选区，保留原生选择柄供拖动；与网页 `useAnnotations.onMouseUp` 同源，区别仅在鼠标 `mouseup` 换成手松开屏幕）。APK 原生壳保持原生 `WebView` 与原生选词工具栏、选区高亮与拖动选择柄（不再禁用原生工具栏：覆写 `startActionMode` 返回 `null` 或清空菜单都会导致 WebView 判定 ActionMode 启动失败并立即清除选区，表现为「选中后马上取消」），H5 查词按钮常驻且可拖到任意位置，不与原生工具栏争位置；点查词按钮 `onLookupToolClick()` 有选中则按当前选区重新取词（回退到缓存的词）后弹出从上方滑入的顶部查词卡片，无选中则打开手动查词卡并聚焦输入框（`.sheet-modal.word-sheet-modal` + `.word-sheet`，最多占 2/3 屏高、底部至少留 1/3，超出可滚动；可手动输入改词/查别的词），显示英/美音标（手机端不显示喇叭图标，点 `英 / 美` 音标文字本身即经 `@shared/wordTts.js` 直连有道 `dictvoice` 发音，对齐网页 `WordCard.vue` 的 `.card-phonetic` / `.phone-hit`）、释义、原型词补充、联想词；输入时联想词列表出现后收起下方释义区，点选联想词或回车查词后再显示释义。有道不给 CORS 头，手机 APK 经 `NativeBridge.fetchYoudao(url, callbackId)` 由原生 OkHttp 代发 `dict.youdao.com` 请求（桌面 UA，避免被 302 到移动版 `/m/result`）回传 HTML/JSON，H5 复用 `server/youdaoParser.js`（`parseYoudaoResult`）与 `server/wordPrototypes.js`（`buildPrototypeCandidates`）解析，口径与桌面一致；桌面预览页无 Bridge 时走同源 `/api/lookup`、`/api/suggest`。`mobile/vite.config.js` 新增 `@server` 别名指向 `server/`。
- **手机 → 电脑回传（仅单篇 / 单文件夹）**：电脑端「📱 同步到手机」弹窗顶部切「手机回传」（扫码图标），选「当前文件夹」或「文件夹内文章」生成 `http://<LAN_IP>:5173/api/mobile/upload-edits?scope=folder&folderId=<id>` 或 `?scope=article&articleId=<id>`（不支持全量）；手机首页右上角扫码图标（回传入口，与扫码同步同款图标）或阅读页设置抽屉「回传收藏与重点到电脑」调 `NativeBridge.requestUploadScan()` 扫码（也可直接扫电脑端二维码），APK `onActivityResult()` 识别 `/api/mobile/upload-edits` 后确认并把 URL 交给 H5 `window.__mobileUploadReady(url)`；H5 按 `scope` 用 `collectFolderArticleIds()` 或 `articleId` 从 `getAllArticleEdits()` 筛选本机 `edits`，经 `NativeBridge.postJson(url, body, callbackId)`（OkHttp POST JSON，避开 WebView mixed content）回调 `window.__mobileUploadCb`；服务端 `POST /api/mobile/upload-edits` 事务内按内容签名增量叠加到 `articles.note_favorites` / `articles.marks`，成功后 H5 调 `applyUploadedEdits()` 把增量并入本机基线并清空对应 `edits`，避免重复提交与状态回退。
- **共用纯逻辑**：`src/utils/noteParse.js`（`parseNoteCards` 解析笔记、`findTextInParagraphs` / `normKey` 做文本匹配）与 `src/utils/articleSort.js`（`compareArticlesByTitle` 文章排序）。TTS key 算法在 `mobile/src/data.js` 内复刻了 `server/ttsCache.js` 的 `readTtsKey` / `normalizeTtsText`，并带 `crypto.subtle` + 纯 JS SHA-256 兜底，`normalizeQuotes` / `splitParagraphs` 也对齐桌面口径。`mobile/src/data.js` 另提供 `segmentEnglishLine()`（对齐网页 `NotePanel.englishSegments`）：先 `findTextInParagraphs` 定位笔记英文行在正文的落点再投影批注/红线区间，定位不到时 `normKey` 归一后按整词匹配回退，供笔记英文行与弹出笔记卡片复用；`segmentParagraph()` 输出片段 `start`/`key`（`key` 编码起点与覆盖批注 id，对齐网页 `buildParagraphSegments`），手机正文与弹出笔记卡片模板均以 `seg.key` 作 `v-for` key，避免叠加/删除批注时索引 key 复用旧节点导致样式不刷新；`annotStyle(anns, hasRed)` 对齐网页 `NotePanel.annotStyle`，红线与黄色高亮叠加时铺双层底色，不再被 `.red-line` 背景盖掉；高亮 / 下划线按字符偏移切分内联 `.annot-span`，跨行时由浏览器逐行续画（`.annot-span` 加 `box-decoration-break: clone` 保证折行后每行黄底完整），无「只画首行」截断问题。

### 5.2 界面与交互（当前实际功能）
- **未导入引导页**：首次未同步（H5 读 `/data/bundle.json` 失败）时显示 `.welcome-state` 引导页——以新 APP 图标（`mobile/src/assets/app-icon.png`，书+地球米白圆角底）作主视觉，配标题「还没有导入学习资料」、引导文案、暖棕「扫码同步」按钮（带扫码图标）与「需与电脑连接同一 WiFi · 首次请放行 5173 端口」提示；同步数据不完整时直接显示错误文案，均点按钮调 `requestSync()` 扫码。原生层已去掉顶部常驻同步栏（`syncBar`），扫码成功后由 `toastSyncSummary()` 弹一次 Toast「已同步 · N 篇文章 · N 段音频」（无音频包时显示「已同步 · N 篇文章（未含音频）」），日常扫码入口只用 H5 首页右上角扫码图标。
- **首页**：顶部「📚 语言学习」+ 右上角两个扫码按钮（四角取景框外框不变，内部箭头区分方向：扫码同步/下载到手机为**向下箭头**，扫码回传/上传到电脑为**向上箭头**；设置抽屉内的「回传收藏与重点到电脑」按钮同为向上箭头）；全库搜索框（本地即时过滤，查找词经 `normalizeQuery()` 清洗首尾标点与空白、标题命中优先、大小写不敏感，上限 100 条，与网页 `useArticleSearch` / `/api/articles/search` 对齐）；搜索结果条目对齐网页 `FileExplorer.vue`：标题 `#2c5282` 加粗 + 命中标题显示「标题」标签，正文命中片段 `searchSnippetParts()`（首命中段前 40 / 后 100 字符 + 两端 `…`，命中词 `<mark class="search-hit">` 黄底 `#ffe58f`），单行省略；面包屑 + 文件夹宫格 + 文章列表（因单个文件夹内不会文件夹与文章混排，故不显示「文章（N）」小标题），副行显示正文词数（`articleWordCount` 与网页 `ArticlePage.wordCount` 一致：`content.split(/\s+/).filter(w=>w.length>0).length`，单位「词」）及收藏文章的「⭐ 已收藏」（不显示有无笔记）；文件夹宫格按名称 `localeCompare` 排序（与网页 `ContentArea.sortedChildren` 一致），文章列表按 `compareArticlesByTitle` 排序，均与桌面网页一致；文章标题显示经 `normalizeQuotes()` 过滤弯引号 / HTML 实体为直引号（对齐网页 `src/utils/normalizeQuotes.js`）；文件夹列表滚动位置按 `folderId` 存 `localStorage.folderScroll:<folderId>`，退出文件夹时立即落地、进入或返回该文件夹时自动恢复到上次位置。
- **阅读页**：顶部栏采用三段网格布局（`.reader-topbar`）：左侧返回箭头 SVG（`#221814`，`goBack()` 统一分级返回，详见下文「左右滑动与系统返回」）、中间标题（点击打开目录）、右侧朗读 + 设置两个 SVG 图标，三个图标按钮统一 34×34、图标 20×20 居中对齐（朗读中变蓝 `#3182ce`）；**点击标题打开同文件夹目录抽屉** `.folder-drawer`（对齐网页 `BookmarksPanel`：从左侧滑出，头部显示当前文件夹名称 + `目录（N）`，列出当前文章所在那一层文件夹的全部文章并按 `compareArticlesByTitle` 排序（条目标题多行换行完整显示，不省略），当前文章高亮 `#f0e8d8` + 左边框 `#8b3a2a` 且打开时自动滚到垂直居中，点击条目调 `openArticle()` 切换文章并关闭抽屉，点遮罩或 ✕ 关闭）；正文两端对齐（`text-align: justify`）、字体由设置选择（8 种）、正文色 `#000`、行高 1.8、已读段不透明（`opacity: 1`），按段渲染，段首左上角显示「第N段」段号（`paragraphIsNumbered`：仅段尾去空白后为英文句号 `.` 的行编号，无句号标题行不编号不占计数，CSS counter 10px `#bbb`、绝对定位不占流，与网页 `ArticleReader.para-numbered` 一致；不显示「已读」标记），批注按 `type` 区分 `highlight`（黄底 `#fff593`）与 `underline`（红色下划线 `#e74c3c`，2px，对齐网页 `.annotated.underline`）、叠加时 highlight > underline，收藏句在正文加粗（`.favorite-bold` `font-weight: 700`，`favoriteAnchors` 用 `findTextInParagraphs` 定位 `noteFavorites` 英文句，可与批注/下划线/朗读高亮叠加，对齐网页 `ArticleReader.favorite-bold`），红线由 `.redline-overlay` SVG 覆盖层绘制（与网页 `RedLineOverlay.vue` 同款：细密 cos 波浪振幅 2 / 波长 12 / `#e06c75` + 半透明红底 `rgba(224,108,117,0.15)`，按文本区间锚点 `t={pIdx,start,end}` 用 `Range.getClientRects()` 按行 top 归组、逐行量取行矩形（`redTextLineGeoms()` 返回全部视觉行，桌面整行红线在手机窄屏折行后每行都绘制红底与 cos 波浪，不再只画首行；批注 / 收藏加粗变化也触发覆盖层重算），随字号/折行/滚动自动跟随，），笔记卡片侧红线镜像用网页 `NotePanel.note-redline` 同款平铺 cos 波浪背景层 + `box-decoration-break: clone` 逐视觉行片段绘制（每段从自身左端按 cos(0)=1 起笔，与正文每条视觉行 stroke 起始格式一致，跨行不丢波浪、不依赖 JS 折行测量）；朗读中段落浅黄底；**朗读逐词高亮**：同步包 `audio.json` 已带 WordBoundary `words`，`locateTtsWords()` 顺序游标定位到正文字符区间，`readingRange` 驱动 `.reading-current`（`#fde047` 黄底，覆盖批注底色，对齐网页 `ArticleReader.reading-current`）；**「笔记」模式开关 + 正文点句弹笔记卡片**：底部「笔记」按钮（`toggleNoteMode`）改作正文点句开关（内嵌 `.toggle-btn` 滑动开关，与设置抽屉「双语字幕」同款、绿色开/灰色关，状态存本机 `localStorage.mobileNoteMode`），不再进入独立笔记页；开关打开后 `noteAnchors` 用 `findTextInParagraphs` 把每张笔记英文行定位到正文段落，正文对应句子（含红线/无批注片段，三类 span 统一走 `onSegClick(seg)`）点一下即调 `openMarkedCard(noteIndex)` 弹出底部笔记卡片（与「重点」词汇同一弹窗，`.note-hit` 给点按反馈）；开关关闭时点有批注文字仍弹居中批注详情弹层 `.note-modal`（卡片对齐网页 `AnnotationCard` 渐变背景/边框/阴影，去掉「批注」标题与「关闭」按钮，点击卡片以外任意空白即关闭，保留换行与两端对齐）。查词在松手（手离开屏幕）且选区稳定后才执行（`scheduleReaderSelection()` 有 `isTouching || isMouseDown` 守卫），有非空选区时 `onSegClick()` 抑制笔记卡片、打开查词卡片时也收起笔记弹层，二者互不干涉；层级对齐网页：朗读双语字幕 `.subtitle` 的 `z-index` 为 960，高于正文红线覆盖层 `.redline-overlay`（900）、低于弹层，对齐网页 `.read-subtitle-bar`(9500) > `RedLineOverlay`(900)，红线波浪线不再浮在字幕文字上面；弹层（`.note-modal` / `.sheet-modal` / `.word-sheet-modal` / `.folder-drawer-overlay`）`z-index` 分别为 1020 / 1000 / 1010 / 1010，高于字幕(960)与红线覆盖层(900)，对齐网页 `AnnotationCard`(9998) > `RedLineOverlay`(900)，弹批注/笔记/查词卡片时红线波浪线被压在遮罩下层、不再穿透浮到卡片上层，批注详情弹层高于笔记卡片与查词卡/目录抽屉，从笔记卡片英文行点批注内容时批注框浮在最上层；底部标签「正文 / 笔记（开关）/ 收藏」（不带数字，与网页工具栏一致，扫码同步只在首页右上角）。
- **笔记卡片**：宽度顶满手机、不留左右缝隙（`.notes-scroll` 无左右内边距、`.note-card` 无圆角/阴影，上下卡片间留 8px 空隙）；英文（Georgia 衬线）+ 中文 + 词汇释义列表；所有文本容器（`.para` / `.note-en` / `.note-zh` / `.mark-text` / `.marked-text` / `.vocab-item` / `.note-modal-body`）统一 `text-align: justify` 且 `white-space: pre-wrap` 保留换行；**笔记英文行与「重点」弹出式笔记卡片的英文行都通过 `segmentEnglishLine()` 投影正文全部标记**，高亮/下划线/红线与正文一致呈现，点击标注片段弹批注详情；词汇释义**整行灰底填充**（`.vocab-item` 块级 `#eef2f7`，对齐网页笔记卡片观感，不再只包文字范围），重点词用**红色加粗字体**（`#ff1f1f`，对齐网页 `.vocab-marked`），判定同网页按 `marks` 的 `noteIndex__词汇` 键。
- **「收藏」页**：顶部三标签「批注 / 重点 / 句子」（带数量，对齐网页集中卡片头部标签），选中态为底部下划线，呈现网页「收藏」面板里的三类只读数据（经 `collectMarkedPanel()` 从同步包汇总，与桌面一致）；底部主导航为「正文 / 笔记 / 收藏」，其中正文 / 收藏切换只用点击。**批注标签对齐网页收藏批注**（网页三栏、每格只放被标注原文、注释藏在悬停卡片里；手机改双栏 `.annot-columns` + `annotationColumns` 列优先切分，高亮/下划线判定复用网页 `NotePanel.annotClasses` / `annotStyle` 口径、黄色高亮纯色 `#fff593`；无悬停，改为 `.annot-fold` 只显示带高亮/下划线样式的原文（黄色高亮只包住文字 span、不铺满整格，无尾部箭头），点击即复用正文的批注详情弹层（`activeNote` → `.note-modal` 居中卡片）弹出中文注释，不在格内展开）；重点词汇列表对齐网页 `.marked-item`（序号徽标 + 词条，中性灰；序号徽标竖直方向居中），点击某条从底部弹出它所属笔记卡片（`.sheet-modal`，最多占下半屏、内容超出可滚动）；弹层顶部显示「左右滑动切换笔记卡片」与 `当前 / 总卡片数`，**左右滑动可切换上一篇 / 下一篇笔记卡片**（沿用 `SWIPE_MIN_DX` = 60px 与横向主导阈值，到头 / 尾停住，`switchMarkedNote()`；`.sheet-card` 设 `touch-action: pan-y` 保留纵向滚动，滑动后 400ms 内吞掉尾随合成 `click` 避免误开批注详情）；弹层内的英文行 / 中文行也支持长按选中查词——`isLookupSelectionAllowed()` 放行 `noteSheetEl`，`.note-en`/`.note-zh` 可 `user-select: text`，常驻 `.lookup-tool` 的 `z-index` 为 2000 以盖在弹层上，选区存在时点标注不弹批注详情、长按期间不触发左右滑动，关闭或切换卡片时清选中词缓存（按钮仍常驻）；**从笔记卡片里查词不关闭该页面**——查词卡（`.word-sheet-modal`，`z-index: 1010`）直接叠在本页显示、底下笔记卡片保留可见，关闭查词卡或按系统返回键即回到该笔记卡片（`openWordCard(text, keepNoteSheet)`、`selectionInsideNoteSheet()`、`goBack()` 先关查词卡）；英文行**双击直接复制整条英文行**（`onNoteEnClick()` 320ms 双击判定，`copyMarkedNoteEnglish()` 用 `navigator.clipboard.writeText` 优先、`execCommand('copy')` 兜底并 Toast 提示；单击批注详情延后到双击窗口之后，双击时不误弹）；长按/拖动选词只走查词条（`getExpandedSelectionText()` 取完整多词选区，不再被长按菜单抢占成首个词）；弹层顶部新增收藏星标 `.note-fav-btn`（☆ / ★ 金色 `#f5b50a`，对齐网页 `.fav-star`），按网页 `{english, chinese, vocabItems}` 内容拷贝口径收藏 / 取消收藏；词汇条**双击**切换重点标记（`.vocab-item.marked` 红 `#ff1f1f` 加粗，对齐网页 `.vocab-marked`；单击 / 长按仍留给选词查词），收藏同步到「收藏」页「句子」与正文收藏句加粗、重点同步到「收藏」页「重点」，本机增量存 `edits` store。
- **朗读**：顶部播放控制条（`⏮` 上一段 / `‹` 上一句 / `⏸▶` 播放暂停 / `›` 下一句 / `⏭` 下一段 / 定位按钮 / 段号 / `✕` 停止），最外层两个按钮逐段跳转（`prevParagraph`/`nextParagraph`，切段重取音频），靠近暂停键两个按钮逐句跳转（`seekSentence`，按句末标点切分并用 WordBoundary 时间戳在当前段音频内 seek，以当前句为基准跳到上一句/下一句句首、不重播当前句，越界自动切段）；「下一段」右侧的定位按钮（内联准星 SVG `.locate-btn`，`locateReading()`）把当前朗读高亮 `.reading-current` 平滑滚到正文可视区中间；单音色 Andrew 从 IndexedDB `audio` store 按段取音频播放（音频来源可为同步包，也可为手机端在线合成并缓存），**点击朗读即按顺序循环整篇**（`playParagraph()` 下标取模，末段播完自动回第一段，缺音频段自动跳过，整篇都无音频才停下提示下载）；**息屏持续朗读**：H5 `setNativeReadingActive()` 调 `NativeBridge.setReadingActive(true/false)`，APK 持 `PARTIAL_WAKE_LOCK`（Manifest 须声明 `WAKE_LOCK` 权限，否则点朗读 `acquire()` 抛 `SecurityException` 闪退；CPU 唤醒、屏幕可熄）+ 音频焦点，停止 / 暂停 / `onDestroy()` 释放；逐词高亮改用 50ms `setInterval` 驱动（息屏时 `requestAnimationFrame` 会暂停），使 `audio.onended` 能持续取并播放下一段；播放链路对齐网页 `useReadAloud.play()`：每次播放新建 `Audio(blobUrl)` 并绑定 `onerror` 提示（不再复用同一 `Audio` 反复改 `src`/`revokeObjectURL`，避免安卓 WebView 无声），播放失败弹 Toast 不再静默吞错；**按文章在线并发下载 + 音频准备情况面板**：阅读页右上角常驻 `.dl-audio-btn` 音频图标（`openAudioPanel()`），点开底部「音频准备情况」面板（参考网页 `AudioStatusPanel.vue`，仅 Andrew 单音色）：`getArticleAudioStatus()` 逐段查询本机 IndexedDB `audio` store 就绪状态，展示总段数 / 已就绪 / 未准备、进度条、已缓存音频大小与可展开的逐段明细（只读查询不触发合成），下载中由 `onActive` 回报在途段下标、逐段明细与进度条以橙色 `#faad14` 标「准备中」（对齐网页 `AudioStatusPanel` 的 pending 状态），并按 800ms 刷新状态、点「停止下载」可中止；面板内「下载音频」触发 `downloadCurrentAudio()` → `downloadArticleAudio()`，以 6 路并发（`TTS_CONCURRENCY`）经 `NativeBridge.synthEdgeTts()` 合成 Edge TTS（token 由 `edgeTtsToken.js` 生成 v2 `Sec-MS-GEC`，不需密钥；`edgeTtsClient.js` 构造 speech.config + SSML 帧，APK OkHttp WebSocket 转发并解析二进制音频帧与 `audio.metadata` 的 WordBoundary，回调 `window.__ttsSynthCb` 兼容对象/JSON 字符串），把 `{key, audio, words}` 按 `readTtsKey` 落盘到同一 `audio` store，已缓存段自动跳过、单段失败不中断其余段并汇总失败数、带 `ui-toast` 进度提示；未下载音频时点朗读提示先下载，不静默跳段；WordBoundary 经 `locateTtsWords()` 定位到正文字符区间，`updateWordHighlight()` 由 50ms `setInterval` 驱动、取「最后一个已开始的词」（`timeMs ≤ t + 40`，与网页 `useReadAloud.tick` 同源），`readingRange` 驱动 `.reading-current` 逐词高亮持续到下一词、词间不闪断（覆盖批注底色；`currentWord` 记当前词文本），`scrollReadingWord()` 在当前词滚出可视区（留 24px 边距）时自动把它居中（已在视野内不动，对齐网页 `ArticleReader.scrollReadingWord`）；字幕区由 `updateWordHighlight()` 逐词按 `noteAnchors` 笔记句区间更新（对齐网页 `syncReadSubtitle`：当前朗读词落在哪条笔记句就显示该句英文 + 中文，换句即切、未覆盖句子留空，不再只在换段时显示一次），两端对齐，双语字幕可开关；暂停后继续播放会重启 `wordTimerId` 保持逐词高亮与字幕刷新；朗读段落本身不改变盒模型（`.para-playing` 无整段底色/圆角/内边距），仅靠逐词 `.reading-current` 高亮，避免进入朗读时文字位移与视觉割裂。
- **设置抽屉**：「正文字号（12~28）」「正文字体（8 种可选）」「双语字幕开/关」，均存手机本机 `localStorage`（键 `mobileFontSize`、`mobileFontFamily`、`readSubtitleEnabled`）；字号/字体用独立键，不与桌面网页的 `fontSize` 混淆。8 种字体对应 `style.css` 的 `.mobile-app.f1~.f8`（通过 `--reader-font` 仅作用于正文 `.para`、笔记英文行 `.note-en`、批注文本 `.mark-text`，不污染中文 UI 与按钮）：f1 系统默认（SF Pro）/ f2 Roboto / f3 Literata / f4 New York / f5 Georgia（默认）/ f6 Bookerly / f7 Verdana / f8 Atkinson Hyperlegible；刷新或重开软件自动记忆。设置抽屉外观（`.settings-modal` / `.settings-card`）参考底部抽屉样式美化：淡入 + 上滑动画、22px 顶圆角、灰底圆角设置行、圆形字号增减按钮、iOS 风格绿色开关、蓝色通栏完成按钮；仅作用于设置抽屉，原有选项与记忆逻辑不变，也不影响批注详情弹层。
- **左右滑动与系统返回**：「收藏」页内容区（`.marked-panel`）支持左右滑动切换子标签——沿用原「右→左滑前进、左→右滑后退」方向（`|dx| ≥ 60px` 且 `|dx| > |dy| * 1.5`），按 **批注 → 重点 → 句子** 顺序由 `switchMarkedView(delta)` 切换，到头 / 尾停住；正文 / 收藏之间只用底部导航点击切换。长按选词或有浮层打开（查词卡 / 笔记弹层 / 目录抽屉 / 设置）时不触发页面滑动；但笔记卡片弹层自身支持左右滑动切换笔记卡片（见上文「收藏」页）。手机系统返回键 / 手势经 APK `MainActivity.onBackPressed()` 调 `window.__onMobileBack()`（即 H5 `goBack()`）统一处理，与左上角返回按钮一致：**先关浮层 → 收藏切回正文 → 退出正文回文章所在文件夹 → 逐级回父文件夹（清空搜索与上次阅读记录）→ 到根目录返回 `false` 交还原生退出 APP**。
- **样式作用域**：`mobile/src/style.css` 仅按原顺序 @import `styles/base.css`、`home.css`、`reader.css`、`overlays.css`、`panels.css` 五个区域文件，全部选择器仍限定在 `.mobile-app`（App.vue 根节点），浮层用 `position:absolute` 相对 `.mobile-app`，因此嵌入桌面预览框时既不污染桌面样式、浮层也不会跑出手机框；手机 APK 的 `mobile/index.html` 单独补全屏 reset。
- **组件化结构**：手机 H5 按职责拆为 `mobile/src/components/`（21 个界面组件）、`mobile/src/composables/`（18 个共享状态与逻辑模块）、`mobile/src/styles/`（5 个区域样式）；`App.vue` 仅 96 行负责 `home`/`reader`/`number` 路由与全局 APK 回调，单文件均 ≤ 231 行，新增功能沿用该结构继续拆分，不再把大量逻辑堆进单个文件。

### 5.3 手机端「有 / 没有」功能对照（防止与桌面网页混淆）

| 能力 | 桌面网页（`src/`） | 手机页面（`mobile/src/`） |
|---|---|---|
| 阅读正文（两端对齐）、批注黄底高亮 / 红色下划线、红线波浪、笔记卡片、重点词汇、已读展示、收藏星标展示 | ✅ | ✅（只读） |
| 「收藏」面板：批注 / 重点词汇 / 收藏句子集中呈现 | ✅ | ✅（「收藏」标签页，只读，数据来自同步包） |
| 文件夹浏览、全库搜索（清洗首尾标点、标题命中优先、按标题数值排序，与网页一致） | ✅ | ✅（基于本地 bundle 离线过滤） |
| 逐段朗读 + 逐词高亮 + 双语字幕 | ✅ 三音色可选、可后台预热/合成 | ✅ 仅 Andrew、同步包已缓存段或手机端按文章在线合成并缓存 |
| 编辑正文 / 增删改批注 / 画红线 / 改笔记 / 切换收藏 / 标记已读 | ✅ | ❌ 全部无 |
| 查词 / 联想词 / 手动词条卡 / 原型词 | ✅ 划词自动查 + 手动卡 + 发音 | ✅ 阅读页常驻可拖拽「查词」悬浮按钮（位置记忆、层级置顶、不干扰选中；有选中查选中，无选中打开手动查词卡）→ 从上方滑入的顶部查词卡片（音标/释义/原型词/联想词，可手动改词，联想词出现时收起释义），点英/美音标发音（对齐网页直连有道 `dictvoice`）；手机需联网直连有道，经 APK Bridge 代发，不依赖电脑 |
| AI 侧栏（元宝 / 豆包 iframe） | ✅ | ❌ 无 |
| 导出 PDF / 图片 / 视频 / 字幕、导入导出文件夹包 | ✅ | ❌ 无 |
| 书签 / 同文件夹目录面板（点击标题打开，左侧滑出，只读切换文章） | ✅ 顶部工具栏「工具」抽屉内书签按钮面板 + `i` 键 | ✅ 点击阅读页标题打开 `.folder-drawer`（仅当前文件夹文章，当前项高亮居中，切换后关闭） |
| 阅读计时器、划词自动加线开关、右键菜单、快捷键体系 | ✅ | ❌ 无 |
| 正文词数统计 | ✅ 阅读页工具栏 `wordCount words` | ✅ 首页文章卡片副行显示「N 词」（同公式，只读展示） |
| 正文标注（高亮/下划线/红线）镜像到笔记英文行 | ✅ `NotePanel.englishSegments` | ✅ `segmentEnglishLine`（笔记卡片 + 重点弹出卡片，只读） |
| 朗读逐词高亮 | ✅ WordBoundary + `locateTtsWords` + rAF | ✅ 同步包 `words` + `locateTtsWords` + `requestAnimationFrame` 逐帧取最后一个已开始词（同网页 `useReadAloud.tick`）+ 可视区外自动滚动居中 |
| 正文句子 → 笔记卡片（逐句联动） | ✅ `sentenceList` + 朗读/划词联动 | ✅ 底部「笔记」开关开启后，点一下正文句子（含红线/无批注片段）经 `noteAnchors` 弹对应笔记卡片；开关关闭时点有批注文字仍弹批注详情 |
| 笔记英文行 → 正文句子定位并滚动高亮（逐句联动） | ✅ | ❌ 未实现（设计阶段曾计划，当前仅做字幕按文本匹配笔记） |
| 打开 / 刷新恢复到上次阅读文章与位置 | ✅ `lastPage` + `readerScroll:<articleId>` | ✅ `lastArticleId` + `readerScroll:<articleId>`（独立存储，回首页/进文件夹清除） |
| 本机阅读偏好（字号 / 8 种字体 / 字幕 / 笔记模式开关） | 17 个 `localStorage` 键（字号键 `fontSize`） | 阅读相关 7 个键：`mobileFontSize`、`mobileFontFamily`、`readSubtitleEnabled`、`lastArticleId`、`readerScroll:<articleId>`、`folderScroll:<folderId>`、`mobileNoteMode`，独立存储；另有数字听力 1 个独立键 `mobile-number-listening-prefs`（手机端不做统计） |
| 数字听力训练（A 基础数级 + B 连续号码 + C 连续字母） | ✅ `src/views/NumberListening.vue`（三音色可选、积木音频经 `/api/tts/blocks` 入库 MySQL） | ✅ `mobile/src/components/NumberListening.vue`（首页 topbar `🔢` 进入，Andrew 单音色，积木经 `downloadArticleAudio(AUDIO_BLOCKS)` 在线合成后写 IndexedDB `audio` store，与阅读音频共用缓存；其余题库/千分位输入/显示原文与隐藏原文/输入满位数自动判分（回车与判分按钮仍可提前判分）/2 秒循环重播与清空输入/偏好均对齐桌面，本地键独立；手机端不做统计，题目输入由前端自定义键盘提供（数字 3×4 板带 `+000`/`清`、字母 QWERTY 三行板、`⌫` 与「判分 ↵」按钮，答案区改为不可聚焦展示元素（无 `<input>`），彻底不拉起系统输入法；物理键盘由全局 `keydown` 接管，回车/空格仍可用）；桌面预览 / 浏览器调试无 `NativeBridge` 时自动改走后端 `/api/tts/blocks`（MySQL 积木库），预加载失败会在设置页显示红色错误条；返回分级：答题 / 准备 / 结算页先回数字听力主页面，主页面再返回回到软件主界面，顶栏 ← 与系统返回共用组件 `handleBack()`） |

> 上表是**当前实现**的边界。后续要补手机端能力时，以这张表为基线更新，不要假定手机页面拥有桌面网页的功能。

---

## 6. 音频（单音色 Andrew，离线可播）

- **来源（两种，共用同一 IndexedDB `audio` store 与 key 规则）**：
  1. 同步包 `audio.json`：只含 `en-US-AndrewNeural` 的 `{key, audio(base64 mp3), words(WordBoundary)}`，由 `buildAudioSidecar` 从电脑磁盘缓存生成（电脑端勾选「同步音频」时随包下发，保留该勾选入口）。
  2. 手机端按文章在线并发合成：阅读页右上角常驻音频按钮打开「音频准备情况」面板（`getArticleAudioStatus()` 逐段查就绪状态 + 进度条 + 逐段明细，参考网页 `AudioStatusPanel.vue` 但仅 Andrew 一种音色），点面板「下载音频」触发 `mobile/src/edgeTtsClient.js` 的 `downloadArticleAudio()`，以 6 路并发（`TTS_CONCURRENCY`，worker pool）调 `NativeBridge.synthEdgeTts()` 经 APK OkHttp WebSocket 连接微软 Edge TTS 公开接口合成（Andrew 音色、`wordBoundaryEnabled=true`、`audio-24khz-48kbitrate-mono-mp3`），无需密钥；鉴权 token 由 `mobile/src/edgeTtsToken.js` 的 `generateSecMsGecV2()` 生成（移植自 Python `edge_tts/drm.py` 的 v2 CS64+改版 SHA256，用测试向量逐字节校验，v1 已被微软拒绝），版本头 `2-143.0.3650.75`。APK 解析二进制音频帧（前 2 字节大端 `headerLen` 已含长度字段本身，`data[2:headerLen]` 为 headers、`data[headerLen+2:]` 为 mp3，对齐 Python `edge_tts.communicate.get_headers_and_data`，注意不是 `2+headerLen+2` 否则丢 MP3 同步头）与文本 `Path:audio.metadata` 帧的 WordBoundary（`Data.text.Text`、`Offset`、`Duration`），遇 `Path:turn.end` 回调 `window.__ttsSynthCb(callbackId, {ok, audio, words})`（H5 同时兼容回调直接传对象或 JSON 字符串，非 JSON 文本作错误透传）。H5 以 `readTtsKey` 为 key 调 `putAudio()` 落盘，已缓存段跳过、单段失败不中断其余段并汇总失败数、下载中可按「停止下载」中止，带 `ui-toast` 与面板进度提示；需手机联网可访问 `speech.platform.bing.com`，且须装含 `synthEdgeTts` Bridge 的新版 APK（热更新 H5 单独无法启用）。
- **key 规则（按文本匹配，不按段落索引）**：`mobile/src/data.js` 用 `readTtsKey(normalizeTtsText(段落文本), 'en-US-AndrewNeural', '+0%')` 在 `audio.json` 的 Map 中查音频。之所以按文本算 key 而非段落索引，是因为 `buildAudioManifestForArticles` 的 `paragraphIndex` 含空行、而正文 `paragraphs` 过滤空行，两者索引可能错位；按文本算 key 与索引无关。实测 1016 段已缓存音频 100% 命中。
- **播放**：`base64 → Blob URL → HTMLAudioElement`，`words` 的 `offset/duration`（100ns tick，除以 10000 得 ms）驱动逐词高亮，无网络依赖。打开文章时 `prefetchArticleAudio()` 先只估算本篇音频总字节（不驻留 base64），不超过 `PREFETCH_LIMIT_BYTES`（**30 MB**）时把本篇全部段落音频预热为 blob URL 常驻内存（`audioPrefetch`，只留 `key`/`blobUrl`/`words`、不留 base64 原串；首段优先、每 4 段让出主线程），`playParagraph()` 同步命中缓存直接 `new Audio(blobUrl).play()`，换段随用即读、不再读 IndexedDB；超过 30 MB 则自动降级为「当前段前后各 1 段」滚动窗口，`syncPrefetchWindow()` 随播放进度释放窗口外 blob 并补齐窗口内缺失段。退出阅读页（`watch(view)` 覆盖返回键与首页按钮）/ 切文章 / 在线补齐音频 / 卸载时 `clearAudioPrefetch()` 统一 `revokeObjectURL` 释放（`releaseAudioPlayer()` 不再 revoke 缓存 URL）；切文章或退出阅读页同时置 `ttsCancel.value = true` 取消在途在线合成；系统内存紧张时原生 `onTrimMemory(TRIM_MEMORY_RUNNING_LOW)` / `onLowMemory()` 调 `window.__onMobileLowMemory()` 停播并释放预热缓存。单段在线合成 H5（`synthOnce()`）与原生（`TTS_TIMEOUT_MS`）均 **20s** 超时并主动关闭挂起 WebSocket；收藏/重点回传 H5 与原生 `postJson()` 均 **15s** 总超时。首次点朗读在点击同步栈内先调 `NativeBridge.prepareAudioFocus()`（APK 幂等申请音频焦点，不持 WakeLock），`startAudioPlayback()` 统一加 4s `playWatchdog`，超时重建 `Audio` 重试一次、再超时提示并停止。`mobile/src/data.js` 的 `openBaselineDb()` 复用单一 IndexedDB 连接（`resetLocalCache()` / `onversionchange` 时关闭），降低全段音频检查的开库开销。双语字幕黑底仅在 `subtitleText` 有英文或中文内容时渲染（`v-if` 含 `(subtitleText.english || subtitleText.chinese)`），无笔记句命中或换段间隙不再露出空黑幕。息屏续播与全文循环：`startAudioPlayback()` 起播同步栈内即调 `NativeBridge.setReadingActive(true)` 持 `PARTIAL_WAKE_LOCK` + 音频焦点并启动 APK 原生 `scheduleReadingTick()`（每 1.5s `evaluateJavascript` 调 `window.__onMobilePlaybackTick()`），`handleAudioEnded()` 不依赖 `isPlaying`，`playParagraph()` 取模实现末段回第一段循环；息屏后 WebView 的 `onended`/定时器被冻结时由原生看门狗补切下一段；同时朗读期间启动 `ReadingForegroundService`（`mediaPlayback` 前台服务 + `MediaSession` + 常驻「正在朗读」通知，Manifest 需 `FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_MEDIA_PLAYBACK` / `POST_NOTIFICATIONS`）提升进程优先级，避免系统或厂商省电策略冻结 WebView JS，停止朗读 / 退出时销毁服务。
- **覆盖度（重要限制）**：同步包**只含电脑磁盘 `.tts-cache/` 已缓存的 Andrew 段落**。当前全库约 1566 个非空段中已缓存 1016 段；未缓存段落**手机上无音频**，`playParagraph()` 遇到无音频段会直接跳到下一段。想让手机在未联网时也有音频，可先在电脑网页端对目标文章点「音频准备情况 → 立即准备当前音色（Andrew）」填满磁盘缓存再同步；或联网时在手机「音频准备情况」面板点「下载音频」把缺失段并发补齐。手机端只保留 Andrew 一种音色、不后台联网合成、不切音色（打开文章时只把本机已缓存音频按 30 MB 阈值整篇预热或降级为滚动窗口）。

---

## 7. 阅读偏好（本机 localStorage，不打包、不同步）

按确认结论，阅读偏好不进同步包、不跨端同步，手机 WebView 的 localStorage 独立保存，当前 6 个键：`mobileFontSize`（正文字号，独立键名避免与桌面网页 `fontSize` 混淆）、`mobileFontFamily`（正文字体 `f1`~`f8`，默认 `f5`）、`readSubtitleEnabled`、`mobileNoteMode`（底部「笔记」按钮的正文点句开关，缺省 `0`，记住上次状态）、`lastArticleId`（上次阅读文章 ID，打开软件 / 刷新页面直接回到该文章，对齐网页 `lastPage`）、`readerScroll:<articleId>`（各文章正文滚动位置，200ms 节流写入、重进恢复）、`folderScroll:<folderId>`（各文件夹页滚动位置，150ms 防抖写入并在切文件夹时立即落地，进入/返回该文件夹时恢复）。数字听力另有 1 个独立键：`mobile-number-listening-prefs`（细分类型与号码长度 `{subByCategory, numberLength}`），与桌面 `number-listening-prefs` 互不共享；手机端不做统计，不写 `mobile-number-listening-stats` 键。桌面网页的 17 个偏好键（如 `autoRedLineEnabled`、`readSubtitlePos` 等）**在手机端不存在**，也不迁移；`readerScroll:<articleId>` 与 `lastPage` 虽与桌面同名/同用途，但分属不同 origin/进程互不共享。返回首页或进入文件夹会清除 `lastArticleId`，故在首页/文件夹浏览时刷新不会跳回旧文章。同步只覆盖 `filesDir/sync/` 下的 bundle/audio 与 H5 的 IndexedDB 分层数据（音频处理完即删磁盘 audio.json），不会清掉手机 localStorage。

---

## 8. 桌面预览页与一键同步 APK（开发调试）

为避免反复装机调 UI，桌面网页提供 `/mobile-preview`（首页「📱 手机预览」按钮），运行机制见 §0 边界第 2、3 条：

- **同源同码**：`src/views/MobilePreview.vue` 直接 `import MobileApp from '../../mobile/src/App.vue'` + `import '../../mobile/src/style.css'`，手机外框 390×844 / 360×740 / 430×932 可切换，工具栏可按文件夹选择预览同步范围（默认 `2026-11-28`，避免每次拉全量，切换即重新同步）。按 `Ctrl+I` 组件检查器点选手机预览里的元素可直接打开 `mobile/src/components/*.vue` / `composables/*.js` / `styles/*.css`（路由壳为 `mobile/src/App.vue`）；改它即同时改预览页和 APK 内 H5，**不改桌面网页**。桌面 `vite.config.js` 补了 `@shared` → `src/utils` 与 `@server` → `server` 别名，分别解析 `mobile/src/data.js` 对 `src/utils/noteParse.js`、`mobile/src/lookup.js` 对 `server/youdaoParser.js` 等纯函数的引用（与 `mobile/vite.config.js` 保持一致）。
- **同源数据**：预览页 fetch `/api/mobile/sync` → JSZip 解出 `bundle.json` + `audio.json` → `setPreviewSource()` 注入。与手机读的是同一份同步包（含音频）。因此首次打开预览页要解包约 147 MB，需等几秒；后端未启动会显示「加载同步包失败」。
- **一键同步 APK**：预览页「同步到 APK」→ `POST /api/mobile/build-apk`（`server/index.js:416`）→ 后端依次 `cmd /c npm run build:mobile` → 覆盖 `APK_DIR/app/src/main/assets/mobile/` → `bumpApkVersion()` 递增 `APK_DIR/app/build.gradle.kts` 的 `versionCode`（+1）与 `versionName`（三段 20 进制，规则对齐 `D:\AndroidSdk\LanguageLearningAPK\build_mobile_apk.py`，每次同步必升版本，响应回传 `versionCode`/`versionName` 供预览页显示）→ `cmd /c gradlew.bat assembleDebug --no-daemon`（注入 `JAVA_HOME=ANDROID_JBR`）。路径固定、不接受用户输入，可被环境变量 `MOBILE_APK_DIR` / `ANDROID_JBR` 覆盖（见 `DISK_INTERFACES.md ENV-10`）；并发加锁、单步超时 300s。
- **三点注意**：① 一键同步只是**在电脑上重新编译出 `app-debug.apk`**，不会自动安装到手机，仍需手动把新 APK 装到手机；② 预览页内「📱 扫码同步」等调用 `NativeBridge` 的按钮无效（`NativeBridge` 仅手机原生壳注入），刷新数据用工具栏「刷新数据」；③ 手机 `filesDir/mobile` 开发热更新目录优先级高于 APK 内 `assets/mobile`，新版 APK 启动时 `MainActivity.kt:92 clearDevMobileOnUpgrade()` 会在 `versionCode` 变化时自动删除它，避免装了新版仍跑旧 H5（新功能点了完全没反应）。

---

## 9. 限制与易踩坑（用户容易忽略的点）

| 项 | 说明 |
|---|---|
| 同步需同网 | 仅同步瞬间需手机连同一 WiFi、电脑开机且服务已启动；同步完阅读无需电脑在线（选中查词例外，需手机联网直连有道）。手机用 4G/5G、访客隔离 WiFi、跨路由器均不能同步 |
| 快照覆盖/合并、无增量 | 全量同步传整库（实测约 147 MB）、单文件夹同步只传所选子树、单篇同步只传一篇文章；库变大后全量耗时更长；首次需先全量同步建立 IndexedDB 基线，之后可单文件夹或单篇增量更新，手机始终等于电脑所选范围的快照 |
| 音频覆盖度 | 只含电脑 `.tts-cache` 已缓存的 Andrew 段；未缓存段手机无音频且自动跳过。同步前先在电脑端预热目标文章 |
| 只读 + 限定回传 | 手机不写正文 / 批注 / 笔记，字号 / 字幕只存本机；仅收藏句子与重点标记可按单篇 / 单文件夹回传电脑（增量合并，不支持全量回传） |
| 桌面 ≠ 手机 | 桌面网页可编辑、三音色、划词自动查词+发音、AI、导出；手机页面正文只读、单音色、常驻可拖拽查词按钮（有选中查选中/无选中手动输入，顶部卡片/点音标发音，需联网）、笔记卡片支持收藏与词汇双击重点（存本机 `edits`，可单篇 / 单文件夹回传）、无 AI/导出。两套代码、两套 localStorage 互不干扰 |
| 查词需手机联网 | 有道不给 CORS 头，H5 无法直连；由 APK `Bridge.fetchYoudao()` 用 OkHttp（桌面 UA，避免被 302 到移动版）代发 `dict.youdao.com` 请求，回传 HTML/JSON 给 H5，复用 `server/youdaoParser.js` + `wordPrototypes.js` 解析。无网络时查词提示连接失败，不影响阅读 |
| 预览页 ≠ 产品 | `/mobile-preview` 是开发调试页，只存在于桌面网页；真正给手机用的是 APK 内 H5 |
| 明文 HTTP | 局域网同步为 http，Android 需 `usesCleartextTraffic=true`；无登录、无 TLS，仅适合家庭/可信 WiFi |
| 私网 + token + 1 GB 上限 | 二维码与回传均带进程级随机 token（后端重启即失效，需重开电脑端同步弹窗），CORS 与原生校验仅放行私网 Origin/host 与精确路径，同步包下载/解压上限 1 GB；跨公网/旧二维码会被拒绝 |
| 扫码方向必须一致 | 手机「扫码同步」入口只认电脑「同步到手机」二维码，「回传收藏与重点」入口只认「手机回传」二维码；扫反了弹「扫码方向不一致」提示且不执行，按提示切换电脑标签或手机入口；回传成功后电脑「手机回传」弹窗显示「✓ 已收到手机回传」并刷新文章数据 |
| 一键 APK 需手动装机 | `build-apk` 每次会递增 `versionCode`/`versionName` 并只编译，不自动 adb 安装、不归档 `apk-versions/`；构建期间该 HTTP 请求阻塞约 30s，并发有锁 |
| APK 工程在 Git 之外 | `D:\AndroidSdk\LanguageLearningAPK` 与 Android SDK / JBR 均不在本项目 Git 内，换机需单独复制并配 `local.properties` 的 `sdk.dir` 与 `ENV-10` |
| 红线仅一种格式 | 数据库与 `db/language_learning.sql` 的旧像素坐标已清理，手机端红线只支持 `t:{pIdx,start,end}` 文本锚点；注意 `pIdx = paragraphIndex + 1`（overlay 块含标题，见 `RedLineOverlay.vue:755`），故正文段落用 `pIdx - 1` |
| 数据时效 | 电脑改了文章/标注后，手机需重新扫码同步才会更新 |

---

## 10. 实现落地清单（当前代码）

| 层 | 文件 | 实现要点 |
|---|---|---|
| 后端同步端点 | `server/index.js:287/313/326/416` `/api/mobile/lan-info`、`/api/mobile/articles`、`/api/mobile/sync`、`/api/mobile/build-apk` | `MOBILE_SYNC_VOICE='en-US-AndrewNeural'`；sync 读 `req.query.folderId`（缺省 `root`）/ `articleId` / `audio`，`includeAudio` 为真才 `buildExport(pool,folderId,[voice],articleId)` + `buildAudioSidecar()` 并打 `audio.json`，否则 `buildExport(pool,folderId,[],articleId)` 只打 `bundle.json`；JSZip 带 `X-Sync-Audio`/`X-Sync-Scope`/`X-Sync-Folder-Id`/`X-Sync-Article-Id`/`X-Sync-Counts` 头；build-apk 调 `npm run build:mobile` + 拷 assets + `bumpApkVersion()` 递增 `versionCode`/`versionName` + `gradlew assembleDebug`，`MOBILE_APK_DIR`/`ANDROID_JBR` 可覆盖，并发加锁 |
| 导出音色/范围过滤 | `server/folderBundle.js` `buildAudioManifestForArticles(articles, voices)` / `buildExport(pool, folderId, voices, articleId)`（`:177`）/ `buildAudioSidecar()`（`:407`） | `folderId` 支持 `'root'` 全量或单个文件夹子树（BFS），`source.folderId` 标注来源；可选 `voices` 参数默认 `READ_TTS_VOICES` 保持桌面导出不变；同步勾选音频传单音色数组、未勾选传 `[]` 生成空清单 |
| 桌面网页入口 | `src/components/MobileSyncDialog.vue`、`src/components/FileExplorer.vue`、`src/router/index.js` | 「📱 同步到手机」二维码弹窗（按 `store.currentFolderId` / 面包屑定位当前文件夹，范围三选一：全量同步 / 当前文件夹 / 当前文件夹内文章，无需挑文件夹；`includeAudio` 开关默认 `false`，勾选才带 `audio=1`；`currentFolderArticles` 按 `compareArticlesByTitle` 排序；`syncUrl` 带 `?folderId=` / `?articleId=` / `&audio=1`）+ 「📱 手机预览」按钮；路由 `/mobile-preview`；桌面 `vite.config.js` 加 `@shared` / `@server` 别名（`:193-198`） |
| 桌面预览页 | `src/views/MobilePreview.vue` | 挂 `mobile/src/App.vue`，工具栏文件夹下拉（默认 `2026-11-28`，可选全量，切换即重新同步）`loadPreview()` 始终带 `?audio=1` 请求 `/api/mobile/sync` 保证朗读预览，JSZip 解包经 `setPreviewSource()` 注入，刷新/切换后以 `reloadKey` 重建手机 H5；手机外框尺寸切换；「刷新数据」「同步到 APK」（构建成功后显示后端返回的新 `versionName`） |
| Android 原生壳 | `D:\AndroidSdk\LanguageLearningAPK`（`MainActivity.kt`、`AndroidManifest.xml`、`app/build.gradle.kts`、`res/`） | 应用图标来自 `D:\MyFiles\APPavatar.png`（1536×1536 圆角米白底书+地球图），按密度缩放生成 `res/mipmap-*/ic_launcher.png`（方形）与 `ic_launcher_round.png`（圆形裁切），`AndroidManifest.xml:14,16` 引 `@mipmap/ic_launcher` / `@mipmap/ic_launcher_round`，已移除旧的 `mipmap-anydpi-v26` adaptive-icon 覆盖；`activity_main.xml` 仅含全屏 `WebView`（已去掉顶部 `syncBar` 及其「已同步 / 扫码同步」紫色按钮），扫码界面用 `ScanCaptureActivity` + `ScanViewfinderView`（`activity_scan.xml` / `scan_viewfinder_layout.xml`）定制为竖屏居中 250dp 正方形取景框 + 四角暖棕角标 + 上下扫动渐变细线，取代 ZXing 默认横向矩形框与中间红线；扫码同步时弹原生不可取消的进度对话框 `dialog_sync_progress.xml`（连接中 / 下载 XX% / 校验解压，暖棕进度条，不依赖 WebView），成功后 `toastSyncSummary()` 弹一次 Toast；ZXing 扫码 → OkHttp 下载 → 校验 `format/version` → 原子解压 `filesDir/sync/`（`unpackAtomically()` 中 `audio.json` 可选、用 `listOfNotNull` 解压，`toastSyncSummary()` 无音频时提示「未含音频」）；`WebViewAssetLoader` 映射到 `https://appassets.androidplatform.net/`；`usesCleartextTraffic=true`；安全加固：`onActivityResult()` 按 `scanMode` 校验扫码方向与二维码一致（冲突弹「扫码方向不一致」提示且不执行），`parseSyncUrl()` 仅接受私网/本机 `http` + 精确路径 + 二维码 token，`isAllowedYoudaoUrl()` 严格解析 `https://dict.youdao.com:443` 防 userinfo 绕过，`synthEdgeTts()` 严格校验 `wss://speech.platform.bing.com` 路径且 20s 主动关 WebSocket，`postJson()` 校验私网+token 且 15s 总超时，`MAX_SYNC_ZIP_BYTES`=1 GB 限制下载与解压，`safeUi()` 禁止 Activity 销毁后 UI 回调，`onDestroy()` 释放朗读保活/前台服务/弹窗并 `removeJavascriptInterface("NativeBridge")` + `WebView.destroy()`，`getSyncInfo()` 只头部 64 KB 不整文件读，`callbackId` 统一 `JSONObject.quote()` 转义，`onTrimMemory()`/`onLowMemory()` 通知 H5 释放音频预热；JS Bridge `requestSync()` / `getSyncInfo()` / `removeAudioFile()`（H5 把音频拆进 IndexedDB 后删磁盘 audio.json）/ `fetchYoudao(url, callbackId)`（OkHttp 代发有道查词，绕 CORS，10s 超时、仅允许 `dict.youdao.com`）；`onBackPressed()` 调 `window.__onMobileBack()` 交 H5 分级处理返回，返回 `false` 时 `super.onBackPressed()` 退出应用；依赖 `androidx.webkit:1.14.0`、`okhttp:4.12.0`、`zxing-android-embedded:4.3.0` |
| 手机页面 H5 | `mobile/`（`index.html`、`vite.config.js`、`src/App.vue`、`src/data.js`、`src/lookup.js`、`src/style.css`） | 纯 Vue 3 + 自研 CSS，只读；`npm run build:mobile` → `mobile/dist/` → APK `assets/mobile/`；`vite.config.js` 别名 `@shared`→`src/utils`、`@server`→`server`；共用 `src/utils/noteParse.js`、`src/utils/articleSort.js`、`server/youdaoParser.js`、`server/wordPrototypes.js`；`data.js` 内含 `bundleSignature()` 包签名检测、`resolveSnapshot()`（IndexedDB 分层；无 `audio.json` 时跳过 `syncAudioStore()` 保留已缓存音频）、`syncAudioStore()` / `getAudio()`（音频按 key 拆存与按需取）、`mergeFolderSnapshot()` / `mergeArticleSnapshot()`（无音频包时保留旧基线全部音频清单）、`segmentEnglishLine()` 正文标注投影与 `collectMarkedPanel()` 收藏汇总；`lookup.js` 内含 `lookupWord()` / `fetchSuggestions()`（Bridge 代发 + 解析/原型词/联想词）；`App.vue` 的 `MARKED_VIEWS` / `switchMarkedView()` + `onReaderTouchStart()/onReaderTouchEnd()` 实现收藏页内左右滑动切批注/重点/句子（60px 阈值、避开选词与浮层），正文/收藏用底部导航点击切换，`anyOverlayOpen()` + `goBack()`（暴露为 `window.__onMobileBack`）实现系统返回键与左上角返回按钮统一的分级返回 |
| 数据库清理 | `db/language_learning.sql:102` + 运行时 `canvas_strokes` | 旧像素坐标笔迹已清空，仅保留文本锚点格式 |

**构建与验证命令**：
- 桌面网页：`npm run build` → `dist/`
- 手机 H5：`npm run build:mobile` → `mobile/dist/`
- APK（命令行）：`$env:JAVA_HOME='D:\Program Files\Android\Android Studio\jbr'; cd D:\AndroidSdk\LanguageLearningAPK; .\gradlew.bat assembleDebug` → `app-debug.apk`（约 8 MB，不含同步数据）
- 一键同步：桌面预览页「同步到 APK」或 `POST /api/mobile/build-apk`
- 实测：同步包 147 MB，141 篇文章、2342 条批注、1016 段 Andrew 音频；手机端 `readTtsKey` 命中 1016/1016 已缓存段，纯 JS SHA-256 兜底与 Node crypto 一致；三处构建 + 一键端点均通过

---

## 11. 相关文档

- `README.md` 功能概览 + §6「局域网访问」：端口、防火墙、局域网范围
- `markdown/ARCHITECTURE.md`：手机同步端点表、路由表、红线文本锚点、数据流与端口
- `markdown/DISK_INTERFACES.md`：磁盘/运行时接口权威清单 —— `NET-06`（手机同步端点）、`FILE-10`（APK 工程与本地同步目录）、`FE-08`（手机 H5 / 预览页数据源与偏好）、`DEP-04`（qrcode / jszip / Android Gradle / JDK）、`ENV-10`（`MOBILE_APK_DIR`/`ANDROID_JBR`），及 §8/§12.1/§13
- `markdown/FOLDER_IMPORT_EXPORT.md`：folder-bundle v2 / tts-audio-bundle v1 格式（同步包直接复用）
- `markdown/READ_ALOUD.md`：`readTtsKey`、WordBoundary 逐词高亮与缓存机制

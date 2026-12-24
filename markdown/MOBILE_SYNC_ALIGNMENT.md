# 手机扫码对齐机制说明（网页数据变更后如何同步到手机）

> 本文以**当前实际代码**为准，完整说明**扫码同步的现状**：从电脑端生成二维码，到手机端下载、校验、原子解压、包签名检测、IndexedDB 分层落库、不留双份音频、单文件夹合并、单篇文章合并的全链路实现。
> 与 `MOBILE_SHARE.md`（界面与功能边界）、`DISK_INTERFACES.md`（磁盘/运行时接口）配套；接口卡片与端点细节以那两份为准。

---

## 0. 一句话结论

**扫码对齐 = 按「范围」导出的一次性快照，不是增量 diff。**

范围由**电脑端**在「📱 同步到手机」弹窗里选，三选一：

| 范围 | 二维码 URL | 手机端落地语义 |
|---|---|---|
| **全量同步**（默认） | `http://<LAN_IP>:5173/api/mobile/sync` | 整包覆盖：手机本地数据整体换成电脑此刻全库快照 |
| **单文件夹同步** | `http://<LAN_IP>:5173/api/mobile/sync?folderId=<id>` | 合并保留其他文件夹：只新增/更新所选文件夹（含子文件夹），手机其余文件夹原样保留 |
| **单篇文章同步** | `http://<LAN_IP>:5173/api/mobile/sync?articleId=<id>` | 合并保留其他文章：只新增/更新所选这一篇（正文、笔记、批注、收藏、笔迹、已读段与已缓存音频），手机其余文章原样保留；不包含删除 |

以上 URL 均可再追加 `&audio=1`：**弹窗「同步音频」开关默认关闭**，不带 `audio=1` 时后端只打 `bundle.json`（不含 `audio.json`，包更小更快），手机端保留 IndexedDB 中上次已缓存音频；勾选后同步包含所选范围内电脑 `.tts-cache` 已缓存的 Andrew 音频。桌面预览页始终带 `audio=1` 以保证朗读预览。

选择放在电脑端，**APK 原生壳对 URL 参数透明**：它只校验 URL 含 `/api/mobile/sync` 并原样下载，是否带 `?folderId=` / `?articleId=` / `?audio=1` 对它透明（`audio.json` 在 `unpackAtomically()` 中可选）；「全量覆盖 vs 按文件夹粒度合并 vs 按单篇文章粒度合并」由手机 H5 读 `bundle.json` 的 `source.folderId` / `source.articleId` 决定。

---

## 1. 为什么用快照覆盖 / 合并，而不是增量 diff

| 维度 | 快照覆盖 / 合并（当前实现） | 增量同步（未采用） |
|---|---|---|
| 对齐逻辑 | 每次导出 MySQL 当下对应范围的快照，手机整包替换或按文件夹粒度合并 | 需记录每条记录的更新时间/版本号，逐条比对生成差量包 |
| 新增 / 修改 / 删除 / 移动 | 全部自动生效，无需为每种变更写专门逻辑 | 每种变更都要单独处理（新增下发、修改合并、删除 tombstone、移动改 parentId） |
| 冲突 | 不存在（单向：电脑是唯一权威，手机只读） | 需处理手机离线期间的冲突（本方案手机只读，本就无冲突） |
| 代价 | 每次传输所选范围的数据 + 已缓存音频，库大时耗时较长 | 传输量小，但实现与排错复杂 |

手机端**只读、不回写电脑**，电脑是唯一权威数据源，所以导出快照是最简单也最可靠的对齐方式：不必关心"上次同步到哪一版"，只要再扫一次对应范围的码，手机就与电脑在该范围内完全一致。

---

## 2. 完整数据流（一次扫码对齐发生了什么）

```
电脑网页（src/，读写 MySQL）
      │ 在网页上增删改文章/批注/红线/笔记/收藏/已读、文件夹增删移动
      ▼
MySQL（唯一权威，实时）
      │
      │ 电脑端点「📱 同步到手机」→ MobileSyncDialog.vue
      │   按当前所在文件夹上下文选「全量同步」/「当前文件夹」/「文件夹内文章」
      │   （当前文件夹取 store.currentFolderId，与面包屑一致；文章列表由 GET /api/mobile/articles 拉取并按当前文件夹过滤）
      │   二维码内容（勾选「同步音频」时再追加 &audio=1，默认不带）：
      │     全量：http://<LAN_IP>:5173/api/mobile/sync
      │     当前文件夹：http://<LAN_IP>:5173/api/mobile/sync?folderId=<当前文件夹id>
      │     文件夹内某篇：http://<LAN_IP>:5173/api/mobile/sync?articleId=<id>
      ▼
后端 GET /api/mobile/sync（server/index.js:326-361）
      │ 读 req.query.folderId（缺省 'root'）、req.query.articleId、req.query.audio
      │ 1) buildExport(pool, folderId, includeAudio ? ['en-US-AndrewNeural'] : [], articleId) 实时查库
      │    全量=全部文件夹；单文件夹=该文件夹及其全部子文件夹；
      │    单篇文章=该篇正文/笔记/批注/收藏/笔迹/已读段 + 所属文件夹及祖先链
      │    → bundle.json（format/version、source.folderId、source.articleId、folders、articles、
      │      annotations、favorites、canvasStrokes、audioManifest、counts）
      │ 2) 仅 includeAudio（audio=1）时 buildAudioSidecar() 从 server/.tts-cache/ 读 Andrew 已缓存 {audio, words}
      │    → audio.json（默认不生成、不打进 zip）
      │ 3) JSZip 打成 llsync.zip（DEFLATE level 6）
      │    响应头 X-Sync-Audio: 0|1、X-Sync-Scope: root|folder|article、X-Sync-Folder-Id、
      │    X-Sync-Article-Id、X-Sync-Counts（含 audioItems）
      ▼
手机 APK（MainActivity.kt）
      │ ZXing 扫码 → 校验 http:// 且含 /api/mobile/sync → 弹确认框
      │ OkHttp 下载 llsync.zip 到 cacheDir（readTimeout 300s）
      │ unpackAtomically()：校验 format/version → 解压存在的文件到 filesDir/sync_new（audio.json 可选）
      │   → 原子切换：sync → sync_old 备份，sync_new → sync，删 sync_old
      │ toastSyncSummary() 弹一次提示（无音频显示「未含音频」）+ webView.reload()（MainActivity.kt:265）
      ▼
手机 H5（mobile/src/data.js，离线）
      │ resolveSnapshot()：每次只读 /data/bundle.json（约 4 MB / 7 ms）
      │ 比对包签名 exportedAt|source.folderId|source.articleId|counts.articles|counts.audioFiles 与 IndexedDB meta
      │  ├ 签名未变（无新同步）→ 直接读 IndexedDB 的 bundle + 按 key 音频，
      │  │    不碰 194 MB 的 audio.json、不写库；并补调 removeAudioFile()
      │  │    清掉上次可能残留的磁盘 audio.json（常态启动路径）
      │  └ 签名变化（有新包）→ 尝试读 /data/audio.json：
      │      ├ 有音频包 → 按 key 拆进 IndexedDB audio store，单篇包 mergeArticleSnapshot() /
      │      │   单文件夹包 mergeFolderSnapshot() 合并，写回 bundle / meta，
      │      │   再调 NativeBridge.removeAudioFile() 删磁盘 audio.json（不留双份）
      │      └ 无音频包（404）→ 跳过 syncAudioStore()，保留 IndexedDB 已缓存音频，
      │          仅更新 bundle / meta，不报「同步数据不完整」
      ▼
朗读时 getAudio(key) 从 IndexedDB audio store 按 key 单条取（用哪段取哪段）
      ▼
手机界面显示与电脑一致的最新数据（全量或合并后的完整库）
```

- **后端只监听 `127.0.0.1:3000`**：手机不直连后端，而是经 Vite 5173 的 `/api` 代理访问 `http://<LAN_IP>:5173/api/mobile/sync[?folderId=...][&audio=1]`。
- **局域网地址来源**：`GET /api/mobile/lan-info`（`server/index.js:287-303`）枚举本机非回环 IPv4、优先私网段；`MobileSyncDialog.vue` 用 `window.location.port`（默认 5173）拼出同步 URL 并渲染二维码，多网卡可切换 IP。
- **原子切换**：`unpackAtomically()`（`MainActivity.kt:288-323`）保证下载/解压失败时旧数据完好，不会把手机搞成半同步状态；解压前校验包内 `bundle.json` 的 `format:"language-learning/folder-bundle"` 与 `version:2`，`audio.json` 可选（`listOfNotNull` 仅解压存在的文件）。
- **IndexedDB 分层存储（`llsync-baseline`，v2）**：`meta` 存上次消费的包签名、`bundle` 存合并后的完整文章/标注基线（约 4 MB，每次启动全量读）、`audio` 按 key 单条存 `{key, audio, words}`。由于 APK 的 `unpackAtomically()` 是整包替换 `filesDir/sync/`，单文件夹包会抹掉其他文件夹，故须在 H5 侧以 `bundle` 基线合并；但音频不必每次启动整包读写——用包签名检测是否有新同步，无新包时零 194 MB 读取、零大写入。IndexedDB 不可用或写入失败时保留磁盘 audio.json 并降级显示，不阻塞阅读。
- **包签名（`bundleSignature()`，`mobile/src/data.js:45`）**：`[exportedAt, source.folderId, source.articleId, counts.articles, counts.audioFiles].join('|')`。同一份磁盘包每次读到的签名相同；有新同步时 `exportedAt` 必然变化，因此签名变化即判定为新包（带音频与无音频包 `counts.audioFiles` 不同，切换开关也会触发重新落库）。签名在「音频（若有）与基线都落库成功」后才写入 `meta`（`resolveSnapshot():294`），保证中途失败下次启动会重试而不是被误判为已消费。
- **单篇文章合并（`mergeArticleSnapshot()`，`mobile/src/data.js:225`）**：以 IndexedDB 基线为底，仅替换 `source.articleId` 对应的一篇文章及其 `annotations/favorites/canvasStrokes` 与音频 key；其余文章、文件夹、音频全部保留，`source` 归回 `root`，幂等。无音频包（`incoming.audio` 为 null 且 `audioManifest.files` 为空）时保留旧基线全部音频清单，不误删 IndexedDB 已缓存音频。适用范围只能是「整篇文章」——正文/笔记/批注/收藏/笔迹/已读段（勾选音频时含音频）一并下发，不能只同步半篇。无基线时退化为直接用该单篇包（等同先同步了一篇）。
- **不留双份音频（两处删除 + 白名单清理）**：
  1. **新包处理后删**：有 `audio.json` 时 `syncAudioStore()` 先按 `finalBundle.audioManifest.files` 的 key 白名单写音频、删掉白名单外的旧 key，随后 `idbPut(bundle)`、`idbPut(meta)` 成功后再调 `NativeBridge.removeAudioFile()`（`MainActivity.kt:354`）删磁盘 `filesDir/sync/audio.json`；顺序刻意放在落库之后，失败则保留磁盘文件下次重试。**无音频包时跳过 `syncAudioStore()`，不按空白名单清空 IndexedDB 音频**。
  2. **常态启动补删**：无新包分支（`meta.signature === sig && cachedBundle`）幂等补调 `removeAudioFile()`，堵住「上次 `removeAudioFile` 调用失败」或「已落库但被系统杀进程」导致磁盘残留 audio.json 的边角，零读取开销。
  3. 下次勾选「同步音频」扫码时 `unpackAtomically()` 会重新解压出 audio.json，流程照常；因此磁盘常态只留 `bundle.json`（约 4 MB），音频仅 IndexedDB 一份。

---

## 3. 各类网页变更如何对齐（核心）

下表说明网页端发生某种改动后，手机端是通过什么机制对齐的。**所有情形的机制都是同一种：重新扫码 → 导出对应范围快照 → 手机整包覆盖、按文件夹粒度合并或按单篇文章粒度合并**，区别只在"新快照里对应数据的变化"。

| 网页端发生的变更 | 新快照（bundle.json）里的体现 | 手机扫码后的结果 |
|---|---|---|
| **新增文章** | `buildExport` 实时查 `articles WHERE deleted_at IS NULL`，新文章进入 `articles[]`，其 `notes/marks/noteFavorites/readParagraphs` 与附属 `annotations/favorites/canvasStrokes` 一并导出 | 新文章出现在手机对应文件夹；排序按 `compareArticlesByTitle` 与网页一致 |
| **改文章标题 / 正文** | `articles[].title` / `content` 取最新值 | 手机重新打开该文章即为新内容；正文词数、标注偏移随之更新 |
| **改笔记 / 重点词汇 / 收藏句子 / 已读段** | `articles[].notes`、`marks`、`noteFavorites`、`readParagraphs` 取最新值 | 手机正文点句笔记卡片（「笔记」开关开启后）、「收藏」标签页与已读状态对齐 |
| **增删改批注 / 红线 / 收藏** | `annotations[]`、`canvasStrokes[]`、`favorites[]` 实时按 `articleId` 导出 | 正文高亮/下划线/红线、批注详情弹层、⭐ 已收藏标志对齐 |
| **新建文件夹 / 改名 / 移动文件夹** | `folders[]` 由 `folders WHERE deleted_at IS NULL` 全量导出，含 `parentId`；`articles[].folderId` 取当前值 | 手机首页面包屑、文件夹宫格、文章归属对齐 |
| **移动文章到别的文件夹** | `articles[].folderId` 取最新值 | 文章在手机首页出现在新文件夹下 |
| **删除文章 / 文件夹（软删）** | 带 `deleted_at` 的记录被 `WHERE deleted_at IS NULL` 过滤，不再出现在快照 | 全量覆盖后手机上对应文章/文件夹随之消失；单文件夹同步时，所选文件夹内被删文章随该子树替换而消失 |

**关键点**：对齐动作对手机来说是"换一份对应范围的新数据"，所以**网页端改了什么、删了什么，只要落库了，再扫一次码就全部对齐**。不需要用户区分"这次是新增还是要删除"，也不需要手动清除手机旧数据。

### 3.1 单文件夹合并的精确语义

`mergeFolderSnapshot(cached, incoming)`（`mobile/src/data.js`）以 IndexedDB 基线为底，按 `source.folderId` 定位所选文件夹子树：

1. **文件夹**：删掉基线中 `folderId` 及其全部后代，并入新包子树；若该文件夹在基线中原本挂在某父文件夹下且父文件夹仍保留，恢复其 `parentId`（新包单文件夹导出会把子树根的 `parentId` 置为 `null`，避免被提升到根级）。
2. **文章与附属数据**：所选子树内的文章、批注、收藏、红线**完全以新包为准**（含删除），旧包只提供「其他文件夹」的文章及其附属数据。
3. **音频**：合并后以 `finalBundle.audioManifest.files` 的 key 集合作白名单，`syncAudioStore()` 把新包音频按 key 写入 IndexedDB、并删掉白名单外的旧 key（即被替换文件夹的旧音频）；其他文件夹的音频条目原样留在 audio store 中。
4. **幂等**：重复合并同一单文件夹包结果不变；包签名未变时启动直接读基线，不重复处理，下次重启 App 未重新扫码也不会重复叠加。
5. **读取偏好不受影响**：字号、字体、字幕、笔记模式开关、上次阅读文章、滚动位置仍存 localStorage，不在合并范围内。

---

## 4. 音频对齐（`audio.json` 的边界）

同步包的音频边车 `audio.json` **可选**：电脑端「📱 同步到手机」弹窗的「同步音频」开关默认关闭，只有勾选（URL 带 `audio=1`）时后端才生成 `audio.json`；有 `audio.json` 且检测到新同步包时读取一次，按 key 拆进 IndexedDB 的 `audio` store，朗读时由 `getAudio(key)` 按段取，处理成功后 APK 删除磁盘 `audio.json` 副本。无音频包时仅同步文字数据，跳过音频写入并**保留手机 IndexedDB 中上次已缓存音频**，包更小更快。音频有几条与网页不同的限制：

1. **只含 Andrew 单音色**：勾选同步音频时 `/api/mobile/sync` 传 `['en-US-AndrewNeural']`，音频清单与边车只取这一个音色（见 `MOBILE_SHARE.md` §2）；未勾选时传 `voices=[]`，不生成 `audio.json`。
2. **只含电脑 `.tts-cache` 已缓存的段落**：`buildAudioSidecar()` 只导出磁盘上真实存在的 `{audio, words}` key。网页上新加的文章、或改过正文导致文本变化的段落，如果电脑端**没有缓存对应的 Andrew 音频**，手机端该段就没有音频文件，朗读时会跳到下一段（只影响朗读，不影响阅读）。
   - **音频 key 与正文文本绑定**：`sha256(normalizeTtsText(段落) + '\0' + voice + '\0' + rate)`。所以正文一改，key 就变，需要电脑端重新缓存/预热该段音频，再扫码才会带上新音频。
3. **词边界时间戳随音频一起走**：`words`（WordBoundary）用于手机端逐词高亮，与音频同源，无需额外对齐。

> 想让新文章/改后段落也能在手机上朗读：先在电脑网页端触发朗读或预热使该段 Andrew 音频落盘到 `server/.tts-cache/`，再扫码同步。

---

## 5. 对齐的边界与不受影响的部分

| 项目 | 说明 |
|---|---|
| **手机只读，不回写** | 对齐永远是单向（电脑 → 手机）。手机上不能编辑，任何操作都不会改动电脑数据 |
| **手机本机偏好不随覆盖清除** | 字号 `mobileFontSize`、字体 `mobileFontFamily`、字幕 `readSubtitleEnabled`、上次阅读 `lastArticleId`、滚动位置 `readerScroll:<id>`、笔记模式开关 `mobileNoteMode` 存在 WebView 的 localStorage，不在 `filesDir/sync/` 或 IndexedDB 基线内，覆盖/合并不会清掉它们 |
| **上次阅读文章被删的情况** | 若 `lastArticleId` 指向的文章已在新数据中被删除，打开时找不到该文章，会停留首页（不会报错） |
| **孤儿文章不导出** | `folders` 不存在或已软删的文章视为孤儿，不计入快照，仅记 `skippedOrphans`（`server/folderBundle.js`） |
| **格式/版本校验** | 手机只接受 `format:'language-learning/folder-bundle'` 且 `version:2` 的包，否则拒绝并保留旧数据 |
| **首次即单文件夹同步** | IndexedDB 尚无基线可合并，手机只显示该单文件夹包内容；**首次使用建议先做一次全量同步**，再按需单文件夹同步 |
| **单文件夹同步的边界** | 只对齐所选文件夹子树（含子文件夹）；**无法删除手机上的其他文件夹**，也**无法删除文件夹层级本身**——若要删除整个文件夹或对齐文件夹结构变更，请用全量同步 |
| **单篇文章同步的边界** | 只新增/更新所选这一篇（含正文、笔记、批注、收藏、笔迹、已读段与已缓存音频）；**无法删除手机上的其他文章**，也**无法删除该文章**（电脑上删了这一篇，单篇同步不会让手机删掉它）、无法反映文件夹改名/移动；要对齐删除或结构变更请用全量或单文件夹同步 |
| **扫码界面（自定义 ZXing）** | `IntentIntegrator.setCaptureActivity(ScanCaptureActivity::class.java)`，竖屏（`screenOrientation="portrait"`）；`ScanViewfinderView` 覆写 `ViewfinderView.onDraw()` 画居中 250dp 正方形取景框（`zxing_framing_rect_width/height`）、四角 L 形暖棕角标、**上下往复扫动的暖棕渐变细线**，取代 ZXing 默认横向矩形框与中间红线；底部 `zxing_status_view` 显示提示 |
| **同步进度弹窗** | 扫码确认后弹原生不可取消的进度对话框（`dialog_sync_progress.xml`，暖棕进度条，不依赖 WebView）：依次显示「正在连接电脑…」→「下载同步包… XX%」（按 `Content-Length` 逐百分点刷新，长度未知时转圈）→「校验并解压…」，完成或失败时关闭弹窗 |
| **同步成功提示与确认弹窗** | 原生层已去掉顶部常驻同步栏（`syncBar`），扫码同步成功后由 `toastSyncSummary()` 读磁盘 `bundle.json` 的 `counts` 弹一次 Toast「已同步 · N 篇文章 · N 段音频」（无音频包时显示「已同步 · N 篇文章（未含音频）」；单文件夹同步后只显示本次包内文章数，非合并后总数）；扫码入口只用 H5 首页右上角扫码图标；确认弹窗文案说明「下载文章、批注（勾选同步音频时含 Andrew 音频），覆盖手机现有数据」，实际是否保留其他文件夹由 H5 按 `source.folderId` 决定，不影响合并结果 |
| **磁盘不留双份音频** | 有音频包时 H5 处理完新包后调 `NativeBridge.removeAudioFile()` 删磁盘 `audio.json`；无新包的常态启动也会补调一次 `removeAudioFile()` 清残留。磁盘只留 `bundle.json`（约 4 MB），音频仅在 IndexedDB 存一份；无音频包则磁盘本就没有 `audio.json`，且 IndexedDB 已缓存音频保留。若曾同步过音频、之后 IndexedDB 被系统清空但磁盘 `audio.json` 已删，启动会提示「同步数据不完整，请重新扫码同步」（勾选同步音频重扫即可恢复） |
| **桌面预览页也是同一份快照** | `/mobile-preview` 按所选文件夹直接 fetch `/api/mobile/sync`（始终带 `audio=1`，保证朗读预览）解包注入，刷新页面即按电脑最新数据对齐，与手机机制一致；预览页走 `setPreviewSource()`，不读写 IndexedDB 基线，音频从内存 `audioMap` 取 |
| **必须同一 WiFi + 放行 5173** | 手机要能访问 `http://<LAN_IP>:5173`；电脑需开机、服务运行中、防火墙放行 5173 入站 |

---

## 6. 日常操作步骤

1. 在电脑网页（`localhost:5173`）完成文章、批注、红线、笔记、文件夹的增删改移；需要朗读的新/改段落先在电脑端缓存 Andrew 音频。
2. 点工具栏「📱 同步到手机」，按需勾选「同步音频」（默认关闭，仅文字数据；需要手机朗读时勾选，二维码追加 `audio=1`）：
   - **全量同步**：确认本机局域网 IP 正确，手机与电脑连同一 WiFi，直接让手机扫码；
   - **当前文件夹同步**：先在文件区进入目标文件夹（弹窗顶部显示当前文件夹路径，与面包屑一致，无需再挑文件夹），点「当前文件夹」→ 生成带 `?folderId=<当前文件夹id>` 的二维码，手机扫码后更新该文件夹及其全部子文件夹，其余文件夹保留（在根目录时该项等价于全量）；默认打开弹窗即按当前文件夹选中，根目录时默认「全量同步」；
   - **文件夹内单篇文章同步**：进入文章所在文件夹后点「文件夹内文章」→ 下拉只列当前文件夹内的文章（按 `compareArticlesByTitle` 排序）→ 生成带 `?articleId=` 的二维码，手机扫码后只更新这一篇（含笔记/批注，勾选音频时含已缓存音频），其余文章保留。
3. 手机打开 APK，点右上角扫码图标，进入竖屏居中正方形取景框（四角角标 + 扫动线），扫描电脑二维码。
4. 弹窗确认「将从电脑下载文章、批注（勾选同步音频时含 Andrew 音频）…」→ 弹出原生进度对话框，依次显示「正在连接电脑… → 下载同步包… XX% → 校验并解压…」（库大时耗时较长，进度条实时推进）。
5. 完成后弹一次 Toast「已同步 · N 篇文章 · N 段音频」（未含音频时显示「已同步 · N 篇文章（未含音频）」），`WebView` 自动重载，手机 H5 完成覆盖或合并，即与电脑对齐，可离线阅读。

> 有关「同步到 APK」（把改好的手机 H5 代码重新编译进 APK，与数据同步是两回事）见 `MOBILE_SHARE.md` §13。

---

## 7. 相关代码索引

| 环节 | 文件 / 位置 |
|---|---|
| 范围选择、音频开关、二维码与同步地址 | `src/components/MobileSyncDialog.vue`（`scope` / `currentFolderId` / `currentFolderPath` / `currentFolderArticles` / `includeAudio` / `syncUrl`，按 `store.currentFolderId` 与面包屑定位当前文件夹，勾选音频才追加 `audio=1`）、`server/index.js:287-303` `/api/mobile/lan-info`、`:313` `/api/mobile/articles`（文章列表供按当前文件夹过滤） |
| 按范围导出（数据快照） | `server/index.js:326-361` `/api/mobile/sync`（`req.query.folderId` / `req.query.articleId` / `req.query.audio`，`includeAudio` 决定空 `voices` 与是否打 `audio.json`）、`server/folderBundle.js:177` `buildExport()`、`:407` `buildAudioSidecar()` |
| 手机扫码界面 / 下载 / 原子解压 / 重载 / 删磁盘音频 | `D:\AndroidSdk\LanguageLearningAPK\...\MainActivity.kt:134` `startScanOrSync()`（指定 `ScanCaptureActivity`）、`:230` `syncFrom()`、`:196` `showProgressDialog()` / `updateProgress()` / `dismissProgressDialog()`（`res/layout/dialog_sync_progress.xml`）、`:288` `unpackAtomically()`（`audio.json` 可选）、`:265` `webView.reload()`、`:118` `toastSyncSummary()`、`Bridge.removeAudioFile()` `:354`；`ScanCaptureActivity.kt` + `ScanViewfinderView.kt` + `res/layout/activity_scan.xml` / `scan_viewfinder_layout.xml`（居中正方形取景框 + 四角角标 + 扫动线，竖屏） |
| H5 读本地快照 / IndexedDB 分层 / 单文件夹与单篇合并 / 音频按需 | `mobile/src/data.js` `bundleSignature()` `:45`、`syncAudioStore()` `:96`、`getAudio()` `:90`、`mergeFolderSnapshot()` `:122`、`mergeArticleSnapshot()` `:225`、`resolveSnapshot()` `:294`（无 `audio.json` 时跳过音频写入、保留已缓存音频）、`idbGet()` / `idbPut()`；`mobile/src/App.vue` `playParagraph()` `:835` → `getAudio(key)` |
| 桌面预览页注入 | `src/views/MobilePreview.vue`（`loadPreview()` `:46`，工具栏文件夹下拉，默认 `2026-11-28`、可选全量，始终带 `audio=1` 按 `?folderId=` 拉取）、`mobile/src/data.js` `setPreviewSource()` |
| 接口卡片与换机清单 | `markdown/DISK_INTERFACES.md`（`NET-06`、`FILE-10`、`ENV-10`、`FE-08`、§8、§13） |

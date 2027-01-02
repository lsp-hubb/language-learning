# Language Learning — 磁盘 / 运行时接口清单

> 本文只盘点「与本机磁盘、操作系统、外部运行时真正打交道」的接口——Python 解释器、文件路径、进程启停、EXE 探测、端口占用、本地缓存与下载。纯业务逻辑（增删改查接口、快捷键、UI 交互）不属于本文范围，见 [ARCHITECTURE.md](./ARCHITECTURE.md)。
>
> 文中路径以项目根 `d:\PythonFiles\Language-learning`（下称 `<项目根>`）为基准；`server/` 下文件同时给出相对路径与行号，便于 `code` 跳转。

## 给接手 AI 的阅读指引

- **要定位某个接口**：直接跳 [§12 接口逐项卡片](#12-接口逐项卡片ai-接手主参考)，每个接口都有唯一 ID 与固定字段（位置 / 作用 / 当前值 / 覆盖方式 / 移植动作 / 失败症状）。
- **要按任务反查「改哪里」**：看 [§12.1 任务速查表](#121-任务速查表改什么--去哪改)。
- **要把项目搬到新电脑**：按 [§13 移植执行清单](#13-移植执行清单ai-执行用) 逐步勾选，每步都给出接口 ID 与验证方法。
- **要理解原理与背景**：§1–§11 是按主题组织的详解与可行性评估，作为卡片章节的补充说明。
- **行号会漂移**：所有 `文件:行号` 基于本次核对时的代码。若跳转后行号不对，用接口卡片里给出的**代码特征串**（如 `PYTHON_HOME`、`PORT = 5057`）全文搜索重新定位。

---

## 0. 一句话总览

| 类别          | 触点                      | 落点                                                                        |
| ------------- | ------------------------- | --------------------------------------------------------------------------- |
| Python 解释器 | 3 处独立探测              | `<父目录>\.venv\Scripts\python.exe` / `pythonw.exe`、`PATH`、`ProgramFiles` |
| 数据表        | MySQL 8.0 服务            | `datadir` = `<项目根>\mysql-data\`，随项目走                                |
| 磁盘缓存      | Edge TTS 音频             | `server\.tts-cache\<sha256>.json`，跨重启常驻                               |
| 文档产物      | PDF / 图片 / 视频 / 字幕  | 全部由 5057 后端直接写 `D:\EdgeDownload\外刊内容导出`（`FILE-09`），同名覆盖；排版 / 栅格化仍在内存 `BytesIO` |
| 日志          | 启动 / 重启脚本           | `<项目根>\logs\*.log`（运行时创建，已 gitignore）                           |
| 配置          | `.env`                    | 项目根，需自行新建，已 gitignore                                            |
| 浏览器下载    | 仅文件夹包                | `Blob` + `URL.createObjectURL` + `<a download>.click()`（PDF / 图片 / 视频 / 字幕均已改后端落盘） |
| 本地状态      | `localStorage`            | 20 个键，见 §6.5                                                            |
| 端口          | 3306 / 3000 / 5173 / 5057                         | 启停脚本用 `netstat -ano` + `taskkill` 管理；无公网入口                               |

---

## 1. 端口与服务总览

| 端口 | 服务         | 实现                                      | 绑定地址                                   | 由谁拉起                              | 磁盘关联                              |
| ---- | ------------ | ----------------------------------------- | ------------------------------------------ | ------------------------------------- | ------------------------------------- |
| 3306 | MySQL 8.0    | `mysqld.exe` + 服务                       | 本机                                       | `start-all.py` / `net start MySQL80`  | `datadir=<项目根>\mysql-data`         |
| 3000 | Express 后端 | `node server/index.js`                    | `127.0.0.1`（`app.listen(PORT,'127.0.0.1')`） | `start-all.py` / `restart-backend.py` | 加载 `.env`；写 TTS 磁盘缓存、日志 |
| 5173 | Vite 前端    | `node node_modules/vite/bin/vite.js`      | `0.0.0.0`（仅开发态，LAN 可达）            | `start-all.py`                        | 探测编辑器 EXE / pythonw；打印 LAN IP |
| 5057 | PDF / 集中视图图片服务 | `<venv>\python.exe server/pdf_service.py` | `127.0.0.1`（仅本机）              | `start-all.py` / `restart-pdf.py` | 排版全内存，最终产物按 `save` 写盘 |

- 端口常量：`scripts/start-all.py:39-42`（`BACKEND_PORT=3000 / FRONTEND_PORT=5173 / MYSQL_PORT=3306 / PDF_PORT=5057`）。
- 端口占用判定统一为：`netstat -ano` 中匹配 `:<port> ` + `LISTENING`，取行末 PID。证据：`scripts/start-all.py:101-103`、`scripts/stop-all.py:69-81`、`scripts/restart-backend.py:83-99`、`scripts/restart-pdf.py:92-108`。
- 后端监听：`server/index.js:36` `const PORT = process.env.SERVER_PORT || 3000`；`app.listen(PORT, '127.0.0.1', ...)`（仅回环，不对外暴露）。
- 前端代理：`vite.config.js` `/api → http://localhost:3000`、`/pdf-api → http://127.0.0.1:5057`（均 `changeOrigin:true`，后者 rewrite 去前缀）。
- 本项目仅本地 / 局域网部署：无 nginx、TLS、登录页、Cookie 鉴权或内网穿透入口；页面由 Vite 5173 提供，后端与 PDF 服务只监听回环。
- 5057 绑定：`server/pdf_service.py:105` `PORT = 5057`；`:460` `uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")`。
- 局域网地址：由 Vite 启动横幅输出（如 `Network: http://192.168.1.23:5173`）；`README.md:218` 给出 `ipconfig | findstr /i "IPv4"` 手动查法。防火墙放行：`README.md:221-227` 的 `netsh advfirewall firewall add rule name="Vite5173" ... localport=5173`。

---

## 2. Python 运行时接口

项目里有多条彼此独立的 Python 调用链，各自解析解释器路径，互不相通。换机时逐条检查。原「后端拉起 GUI 脚本」链（`POST /api/run-python` + `PYTHON_SCRIPT_DIR` + `clipboard_to_txt.py`）已随按钮改造整体移除，相关代码与配置项均已清除。

### 2.2 后端朗读合成：Edge TTS 子进程

| 项               | 值                                                                                                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 源文件           | `server/ttsCache.js:9-18`（常量）、`server/index.js:1183`（`synthTtsBatch()`）                                                                                                                        |
| Python 脚本      | `:1074` `READ_TTS_SCRIPT = <server 目录>\tts_synth.py`（与后端同目录，随项目走）                                                                                                                      |
| 可执行文件       | `:1185` `<PYTHON_HOME>\Scripts\python.exe`（存在性校验）、`:1193` spawn（**python.exe，因为要读 stdout**）                                                                                            |
| 启动方式         | `:1193-1201` `spawn(..., { stdio:['pipe','pipe','pipe'], windowsHide: true, env:{...process.env, PYTHONUTF8:'1', PYTHONIOENCODING:'utf-8'} })`                                                      |
| 无黑窗           | `windowsHide: true` → `CREATE_NO_WINDOW`；注释明确不能用 `pythonw`（stdout 为 `None`）                                                                                                                |
| 传参 / 取参      | `:1235` 向 `stdin` 写一行 JSON；stdout 读一行 JSON；脚本侧 `server/tts_synth.py:90-95` `sys.stdin/stdout.reconfigure(encoding='utf-8')`、`:32-34` `_json_dump()` 用 `ensure_ascii=True` 纯 ASCII 输出 |
| 超时             | `:1207-1210` `30000 + 3*20000 + 3000 = 93s`，超时 `proc.kill()`                                                                                                                                      |
| 状态查看（只读） | `:1394` `POST /api/tts/read/status`（`:1411` `readTtsDiskHas()` / `:1420` `readTtsDiskSize()`）+ ttsCache.js `:38` `readTtsDiskHas()` / `:43` `readTtsDiskSize()`：仅查内存 / 磁盘 `.json` 存在性与字节数 / 进行中合成，**不 spawn、不合成**（供「音频准备情况查看器」显示各音色音频大小；面板开启时先查一次，仅用户主动准备中（warming / pending）才每秒自调度轮询展示进度，未就绪且无在途任务即停止、不触发自动重试或下载）                             |

### 2.3 Vite 探测 pythonw：编辑器窗口置前

- `vite.config.js:2` `import { spawn, execSync } from 'node:child_process'`。
- `vite.config.js:84-95` `canRunFocus()`：`execSync('"<pyw>" -c "import win32gui"', { windowsHide: true })` 实测候选 pythonw 能否导入 `pywin32`。
- `vite.config.js:97-115` `resolvePythonw()` 候选顺序：`<项目根>\.venv\Scripts\pythonw.exe` → `<父目录>\.venv\Scripts\pythonw.exe` → `where pythonw`，逐个 `canRunFocus` 校验。
- `vite.config.js:115-118` `pythonw = resolvePythonw()`；`focusEnabled = (process.env.VITE_FOCUS_EDITOR === '1')`，**默认关闭**。
- `vite.config.js:166-171` `spawn(pythonw, [focusScript, '--process', procName, '--file', pathname, '--root', APP_ROOT], { detached:true, windowsHide:true, stdio:'ignore' })` + `unref()`。
- 被调脚本 `scripts/focus_editor.py`：`:34-47` stdout/stderr `reconfigure(encoding='utf-8', errors='replace')`；缺 `pywin32` 时 `sys.exit(3)`。

### 2.4 启动 / 重启脚本中的 Python 探测

| 脚本                                                   | 探测逻辑                                                                                                                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/start-all.py:315-333` `detect_python()`       | 优先 `<父目录>\.venv\Scripts\python.exe` → `shutil.which("python")`；文档串明确「python.exe + CREATE_NO_WINDOW，不用 pythonw」                                            |
| `scripts/start-all.py:291-312` `_python_can_run_pdf()` | `subprocess.run([py,'-c','import fastapi, uvicorn, fitz, reportlab'], creationflags=CREATE_NO_WINDOW, timeout=30)` 检查 `returncode==0`                                   |
| `scripts/restart-pdf.py:30-31,52-78`                   | 同 `start-all.py`，PDF 服务用 `python.exe` + `CREATE_NO_WINDOW`                                                                                                           |
| `scripts/bat/start-all.bat:46,50-52`                   | `set PYTHONUTF8=1`；`VENV_PY=D:\PythonFiles\.venv\Scripts\python.exe`，不存在回退 `python`；`:20-21` 注释警告不要改成 pythonw                                             |
| `scripts/bat/stop-all.bat:50-56`                       | 同上                                                                                                                                                                      |
| `server/pdf_service.py:48,58-61`                       | 文档给出启动命令 `"D:\PythonFiles\.venv\Scripts\python.exe" server\pdf_service.py`；`:58-61` `sys.stdout/stderr is None` 时用 `open(os.devnull,'w')` 兜底（pythonw 场景） |

### 2.5 其它硬编码 Python 相关路径

- 全仓搜索**未发现** `sys.executable` 的使用——所有路径由 `PYTHON_HOME` / `detect_python()` / `shutil.which` 推导。

---

## 3. 磁盘文件与目录接口

### 3.1 MySQL 数据目录与服务

| 项                | 证据                                                                              | 说明                                                                                                                                                               |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 服务名            | `scripts/start-all.py:66-86` `detect_mysql_service()`                             | `sc query type= service state= all \| findstr /I "MySQL"`，优先 `MySQL80`，否则首个 `MySQL*`，兜底 `"MySQL80"`                                                     |
| `mysqld.exe` 路径 | `scripts/start-all.py:200-211` `detect_mysqld()`                                  | `shutil.which("mysqld")` → `C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe` 等                                                                             |
| `my.ini` 路径     | `scripts/start-all.py:214-222` `detect_my_ini()`                                  | `C:\ProgramData\MySQL\MySQL Server 8.0\my.ini` 或从 mysqld 目录反推                                                                                                |
| datadir           | `scripts/start-all.py:228-229` 注释、`docs/migrate-to-new-pc.md:264-273`          | `datadir=D:/PythonFiles/Language-learning/mysql-data`，**数据随项目走**                                                                                            |
| 启动流程          | `scripts/start-all.py:225-268` `start_mysql()`                                    | 先 `net start {MYSQL_SVC}`；失败回退 `Popen([mysqld, --defaults-file=...], creationflags=CREATE_NO_WINDOW\|CREATE_NEW_PROCESS_GROUP)`；`time.sleep(3)` 后复查 3306 |
| 停止流程          | `scripts/stop-all.py:99-125`                                                      | 管理员 `net stop {MYSQL_SVC}`；非管理员 `kill_by_port(3306, ...)` 强杀 mysqld（服务账号运行时可能失败）                                                            |
| 数据备份          | `db/language_learning.sql:1-5`                                                    | MySQL dump 8.0.46，Host `127.0.0.1`，Database `language_learning`（约 308 KB，Git 跟踪）                                                                           |
| 备份命令          | `README.md:260`、`markdown/ARCHITECTURE.md:1225`、`docs/MySQL连接配置说明.md:252` | `mysqldump -u root --databases language_learning > db/language_learning.sql`                                                                                       |
| Git 忽略          | `.gitignore:46-48`                                                                | `mysql-data/`、`migrate-mysql.ps1`、临时 SQL 忽略                                                                                                                  |

### 3.2 Edge TTS 磁盘缓存（`server/.tts-cache/`）

刷新页面 / 重启后端都不丢音频，是「点播秒开」的关键。

| 项             | 证据                                                                                                                                                                           | 说明                                                                                                                                                                                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目录           | `server/ttsCache.js:12`（`READ_TTS_DISK`），启动时 `mkdirSync` 同文件 `:13`；`server/index.js` 从该模块导入                                                                    | `<server 目录>\.tts-cache`，共享模块供 `index.js` 与 `folderBundle.js` 复用（P3 音频随包迁移）                                                                                                                                                                                                                                                                         |
| 文件命名       | `ttsCache.js:27-36` `readTtsDiskFile()`                                                                                                                                        | `<sha256>.json`，内容为 `{ audio: base64, words: [...] }`                                                                                                                                                                                                                                                                                                              |
| key 生成       | `ttsCache.js:16-18` `readTtsKey()`                                                                                                                                             | `sha256(\`${text}\0${voice}\0${rate}\`)`，与文章 / 文件夹 ID 无关                                                                                                                                                                                                                                                                                                      |
| 音色集合       | `ttsCache.js:10-11`                                                                                                                                                            | `READ_TTS_VOICES` 三音色 × `READ_TTS_RATE='+0%'`（决定 key universe）                                                                                                                                                                                                                                                                                                  |
| 原子写         | `ttsCache.js:49-61` `writeTtsDiskFile()`（返回是否成功）                                                                                                                       | 先写 `<key>.json.<pid>.tmp`，再 `renameSync(tmp, file)`，避免半截文件；导入边车时统计写失败数                                                                                                                                                                                                                                                                          |
| 无用缓存清理   | `server/index.js:1369` `cleanupUnusedTtsCache()`（起止约 `:1369-1409`）、`:1417` `cleanupTtsCacheWithRecheck()`（起止约 `:1417-1429`）                                                                | `collectLiveTtsKeys()` 读 `SELECT content FROM articles`（含回收站）按前端规则切段 × 三音色算 key 集合；`readdirSync` 目录，不在集合中的 `.json` 与 1 分钟前的 `.tmp` 用 `unlinkSync` 删除；并发调用合并补跑。正文变更 / 删除类额外走 `cleanupTtsCacheWithRecheck()`：立即清 + 25s 延迟补清（连续操作合并为单个定时器，覆盖「前端取消在途请求或编辑保存后，后端合成仍完成写盘」晚于首轮清理的竞态，定时器 unref） |
| 随包迁移（P3/P4） | `server/index.js` `app.use('/api/folders/export-audio', audioExportRouter)`、`server/folderBundle.js` 的 `buildAudioSidecar/validateAudioSidecar/writeAudioSidecar`；前端 `src/utils/folderBundle.js` `exportBundleZip/readBundleZipFile` | 主包 v2 内嵌 `audioManifest`，选择「含音频 ZIP」时生成 `.llaudio.json` 并作为 ZIP 内第二个文件；导入在 DB 事务提交后落盘；详见 `markdown/FOLDER_IMPORT_EXPORT.md §13` |
| 独立音频导入   | `server/index.js` `app.use('/api/tts/import-sidecar', audioSidecarImportRouter)`（自带 500mb 解析，挂在全局 2mb 前）、`server/folderBundle.js` `validateAudioSidecarForImport` | 文本先导入、音频后补的可选步骤：body 仅 `audioSidecar`，用 `collectLiveTtsKeys()` 当前库 live keys 作白名单（无主包对象），校验通过后原子写盘；超 500MB 返回 413 |
| 触发时机       | `server/index.js:1700`（启动）、`:646`（正文变更，延迟补清）、`:791`（文章硬删，延迟补清）、`:492`（文件夹永久删，延迟补清）                                                             | 服务启动、`PUT /api/articles/:id` 正文真变、文章 / 文件夹永久删除后异步执行；正文变更 / 删除类含 25s 延迟补清；软删 / 恢复不触发                                                                                                                                                                                                                                                  |
| 命中顺序       | `ARCHITECTURE.md:942`                                                                                                                                                          | 内存 → 磁盘（回填内存）→ 合成（写回两级）；响应头 `X-Cache: HIT/DISK/DEDUP/MISS`                                                                                                                                                                                                                                                                                       |
| Git 忽略       | `.gitignore:58-59`                                                                                                                                                             | `.tts-cache/`                                                                                                                                                                                                                                                                                                                                                          |

### 3.3 PDF / 集中视图图片导出：排版全内存，最终产物落盘

| 项         | 证据                                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 服务       | `server/pdf_service.py:226-233` `fitz.open(stream=data)` / `doc.set_toc()` / `doc.tobytes(garbage=3, deflate=True)`                                             |
| 排版       | `server/pdf_export.py:35-42,177,473-476,571` `import fitz` / `reportlab`、`io.BytesIO()`、`fitz.open(stream=...)` + `tobytes(...)`                               |
| 笔记片段   | `server/notes_pdf_export.py:465,496,623-638` `_layout_part()` 同样 `BytesIO` / `fitz.open(stream=...)`                                                           |
| 图片导出   | `server/favorites_png_export.py:423-440,468,555,567,576` `_slim_backcolor()` 临时收窄原文片段蓝底以对齐视频排版；`_build_marked_pdf()` 排版合并四块（批注双栏卡片流 / 重点 / 句子 / 原文按段内偏移投影标注，原文标题参与 CJK 字体判定）→ `_png_pages()` 逐页 `page.get_pixmap()` → `export_marked_png_pages()` 返回 `[{name, data(bytes)}]`；`export_marked_png_zip()` 复用同一结果 `zipfile.ZipFile(BytesIO)` 打包，`export_favorites_png_zip()` 仍为旧仅句子接口；全程不写临时文件 |
| 响应       | PDF：`server/pdf_service.py:247,310-318` `save:true` → `_write_export_file()` 落盘 → JSON `{ok,dir,file,includeNotes}`；图片：`:400,428-434` `save:true` → `_save_images_to_dir()` → JSON `{ok,dir,files}`；视频 / 字幕：`:337-357` `POST /api/save-export-file` 收原始字节 → 落盘 → JSON `{ok,dir,file,bytes}`。默认二进制分支仅旧调用方兼容 |
| 文件名清洗 | `server/pdf_service.py:155-157` `_safe_filename(title, ext)` 清 `\/:*?"<>\|` 并截断 80 字符；`:187-193` `_safe_export_name()` 额外去路径防目录逃逸；`:202` `_ascii_filename()` 生成 latin-1 回退名 |
| CLI 例外   | 手动执行时 `server/pdf_export.py:577-601`、`server/notes_pdf_export.py:677-706` 接受 `--input` / `--out`，用 `open(...,'wb')` 写盘；服务运行路径只在 `FILE-09` 目录写最终产物 |

> 排版过程不写临时文件；最终产物的落盘见 `FILE-09`，前端入口见 §6.1。

### 3.4 日志、`.env`、缓存文件

| 文件                                      | 产生者                                                                          | 说明                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `logs/backend.log`、`logs/frontend.log`   | `scripts/start-all.py:156-178` `launch()`；`scripts/restart-backend.py:186-203` | `os.makedirs(<项目根>\logs)`，以 `open(...,'w',encoding='utf-8')` 覆盖写                                                                                                    |
| `logs/start-all.log`、`logs/stop-all.log` | `scripts/bat/start-all.bat:8,54-58`、`scripts/bat/stop-all.bat:7,58-62`         | 批处理把脚本 stdout/stderr 重定向进去（覆盖写）                                                                                                                             |
| `logs/pdf-service.log`                    | ⚠️ 仅 `scripts/restart-pdf.py:318,328,362` 错误信息提及                         | `launch_hidden()`（`:236-239`）实际 DEVNULL，**该日志不会产生**                                                                                                             |
| `.env`                                    | 用户自行新建                                                                    | 项目根，已 gitignore（`.gitignore:17`）；仓库中**没有**实际文件，示例见 `docs/MySQL连接配置说明.md:34-46`、`docs/migrate-to-new-pc.md:129-143`、`ARCHITECTURE.md:1286-1301` |
| `__pycache__/`、`*.pyc`                   | Python 运行时                                                                   | `.gitignore:54-56` 忽略；当前磁盘上未发现                                                                                                                                   |
| `db/language_learning.sql`                | `mysqldump`                                                                     | Git 跟踪的数据备份，见 §3.1                                                                                                                                                 |

> `.gitignore:1-3` 忽略 `logs` 与 `*.log`；当前磁盘上 `logs/` 为本地脚本运行时日志目录，不承载任何公网部署状态。

---

## 4. 启动 / 停止 / 重启脚本接口

### 4.1 `scripts/start-all.py`（主入口）

- 顺序：`MySQL(3306) → 后端(3000) → 前端(5173) → PDF(5057)`，端口已监听则跳过（`:4-10`）。⚠️ 跳过 = **不重新加载代码**，改完 `server/*` 要用 `restart-*.py` 或先停干净。
- Node 探测 `detect_node()`（`:45-63`）：`shutil.which('node'/'node.exe')` → `%ProgramFiles%\nodejs\node.exe` → `C:\Program Files\nodejs\node.exe` → `D:\Program Files\nodejs\node.exe` → 回退 `"node"`。
- 就绪检测（避免「拉起过快」误判）：
  - `port_up()` / `wait_for_port(port, timeout=10, interval=1.0)`（`:101-124`）：轮询 `netstat` 直到 LISTENING。
  - `wait_for_http_ok('/api/health', timeout=10, interval=1)`（`:127-153`）：仅 HTTP 200 算就绪，`HTTPError`/`URLError` 继续重试。
- 启动细节：
  - 后端：`:276-280` `launch([NODE, "server/index.js"], logfile="backend.log")`，`DETACHED_PROCESS`。
  - 前端：`:283-288` `launch([NODE, "node_modules/vite/bin/vite.js"], logfile="frontend.log")`，`DETACHED_PROCESS`（明确不用 `npm run dev`）。
  - PDF：`:337-340` `launch_hidden([detect_python(), "server/pdf_service.py"])`，`CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP`。
  - 子进程标志：`:34-37` `DETACH = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP`；`:181-197` `launch_hidden()` 用 `CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW`，stdout/stderr=DEVNULL（与 DETACHED 互斥）。
- 健康检查：`:344-350` `wait_for_http_ok('http://127.0.0.1:3000/api/health', timeout=10)`；`:352-354` 汇总 3000/5173/5057 的 UP/DOWN。
- 打开浏览器：`:356-371` `os.startfile('http://localhost:5173/')`，异常回退 `import webbrowser; webbrowser.open(...)`。浏览器在端口 + 健康检查全部结束后才打开；后端未健康时仅告警仍打开。

### 4.2 `scripts/stop-all.py`

- 顺序：`5173 → 3000 → 5057 → MySQL`（`:4-5`）。
- `is_admin()`（`:47-55`）：`ctypes.windll.shell32.IsUserAnAdmin()`；非 Windows `os.geteuid()==0`。
- `SERVICES = [(5173,'frontend (vite)'), (3000,'backend (express)'), (5057,'pdf-service (pymupdf)')]`（`:58-63`）。
- `kill_by_port()`（`:66-92`）：`netstat -ano` 取 LISTENING 行末 PID → `taskkill /PID {pid} /F`。
- MySQL：管理员 `net stop`（`:99-116`，识别「没有启动/not started」）；非管理员 `kill_by_port(3306, ...)`（`:117-125`）。
- ⚠️ 5057 可能有多个残留 python 进程，脚本只杀占端口那个（`:7-10`）。

### 4.3 `scripts/restart-backend.py`（仅重启 3000）

- 流程（`:6-9,18-21,247-290`）：定位 3000 监听者 → 校验必须是 `node.exe`（`:107-124` `tasklist /FI "PID eq {pid}" /FO CSV /NH`，只接受 `.exe` 结尾）→ `taskkill /PID {pid} /F`（`:206-244`）→ `wait_for_port_down(timeout=10, interval=0.5)`（`:127-159`）→ `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP` 重启（写 `logs/backend.log`）→ 等端口 + `/api/health` 200 → **校验监听 PID 等于新进程且 `proc.poll() is None`**（`:271-282`，防「旧代码假成功」），否则 `sys.exit(1)`。
- `listening_pids()`（`:76-99`）：`netstat` 失败返回 `None`（与「端口空闲」区分）。

### 4.4 `scripts/restart-pdf.py`（仅重启 5057）

- 流程（`:16-20,311-364`）：5057 监听者必须是 `python.exe`（`:111-128`）→ 杀**主进程 + uvicorn 子进程整棵树**（`taskkill /PID {target} /F /T`，`:288`；绝不向上杀自身祖先）→ 等端口释放 → `launch_hidden()` 重启 → `/health` 要求 JSON `ok:true`（`:164-224`）→ 新旧 PID 集合必须不相交（`:339-356`）。
- `parent_of()`（`:131-161`）：`wmic process where "ProcessId={pid}" get ParentProcessId /value`；`_my_ancestors()` 收集自身最多 20 层祖先（`p<=4` 排除）。

### 4.5 双击入口（`.bat`）

- `scripts/bat/start-all.bat`：`:32-38` 首次运行写 `%TEMP%\ll_run_hidden.vbs`（VBS `ws.Run "<bat> __hidden", 0, False`），用 `wscript //nologo` 隐藏自身，规避双击弹 cmd 黑窗；`:42-58` `chcp 65001`、`PYTHONUTF8=1`、硬编码 `PROJECT_DIR=D:\PythonFiles\Language-learning` 与 `VENV_PY=D:\PythonFiles\.venv\Scripts\python.exe`、创建 `logs`、重定向到 `start-all.log`。
- `scripts/bat/stop-all.bat`：`:36-42,46-62` 同样的自隐藏 + UTF-8 + 硬编码路径 + `stop-all.log`；`:25-28` 注明非管理员 `net stop` 会失败，停 MySQL 需管理员。
- ⚠️ 这两个 bat 把 `PROJECT_DIR` / `VENV_PY` 写死，换机需改这两行（与 `.py` 脚本的自动探测不同）。

---

## 5. EXE / 编辑器 / 浏览器启动接口

### 5.1 编辑器 EXE 探测：`resolveEditorExe()`（`vite.config.js:11-56`）

必须拿到真正 `.exe` 而非 `code.cmd`，否则经 `cmd.exe` 会弹黑窗（注释 `:14-21`）。

候选顺序（`existsSync` 命中即返回，`:33`）：

1. `D:\Program Files\Microsoft VS Code\Code.exe`（`:26`）
2. `C:\Program Files\Microsoft VS Code\Code.exe`（`:27`）
3. `%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe`（`:28`）
4. `D:\Programs\CodeBuddy CN\CodeBuddy CN.exe`（`:29`）
5. `C:\Program Files\CodeBuddy\CodeBuddy.exe`（`:30`）
6. `%LOCALAPPDATA%\Programs\CodeBuddy\CodeBuddy.exe`（`:31`）
7. `where code` / `where CodeBuddy`（`:36-44`），从 `<安装目录>\bin\code.cmd` 反推 `Code.exe`（`:48-51`）
8. 找不到返回 `not-found`（`:55`），启动时打印警告（`:58-63`）

### 5.2 无黑窗打开编辑器：Vite 插件 `no-window-open-in-editor()`（`vite.config.js:127-176`）

- 拦截 Vite 内置 `/__open-in-editor` 请求（`:132-135`），解析 `path:line:col`（`:142-153`）。
- `spawn(editorExe, args, { detached:true, windowsHide:true, stdio:'ignore' })` + `unref()`（`:154-160`），绕开 `cmd.exe`。
- 按 `VITE_FOCUS_EDITOR=1` 决定是否再 spawn `pythonw focus_editor.py`（`:163-171`，见 §2.3）。
- 插件注册顺序最前（`:205-206`）；devtools `launchEditor: editorExe || 'code'`（`:213`）。
- 触发者：Vite 组件检查器（`Ctrl+I`，`toggleComboKey: 'control-i'`，`:208-214`）。

### 5.2.1 开发服务器禁用响应缓存 + 入口版本号：Vite 插件 `devNoCache()`（`vite.config.js:184-213`）

- `DEV_CACHE_BUST = String(Date.now())`（`:184`）：每次 Vite 启动生成一次版本号；`transformIndexHtml`（`order:'post'`，`:188-196`）给入口 HTML 的本地 `src`/`href`（`/src/...` 等，跳过 `/@` 开头的 Vite 虚拟资源）追加 `?v=<版本号>` 或 `&v=`，浏览器按新 URL 回源，绕过此前已缓存的 immutable/旧 URL。
- 在 `configureServer` 注册中间件，包装 `res.setHeader` 强制把所有 `Cache-Control` 改写成 `no-store, must-revalidate`，并设 `Pragma: no-cache`、`Expires: 0`（`:197-211`）；注册于 plugins 末尾（`:229`）。
- 目的：Vite 内置中间件会给预构建依赖写 `max-age=31536000,immutable`、给模块写 `no-cache`，浏览器（尤其 `/mobile-preview` 手机预览页）一旦缓存了旧 CSS/JS 会导致样式全丢（顶栏竖排、图标撑满等）；`no-store` 保证新响应不缓存、版本号保证旧缓存 URL 失效，双保险免去手动强刷。
- 影响范围：仅开发服务器响应头与入口 HTML，不改端口/路径/构建产物；配置改动 Vite 会自动重载，**清 `node_modules/.vite` 依赖缓存并重启 Vite 5173** 后新版本号与重建依赖一起生效，首次打开页面自动按新 URL 回源。

### 5.3 编辑器窗口置前：`scripts/focus_editor.py`

- CLI：`pythonw focus_editor.py --process Code.exe --file <路径> --root <项目根> [--timeout 8]`（`:1-25,205-210`）；退出码 0/1/2/3。
- 依赖 `win32api / win32con / win32gui / win32process`（pywin32，`:40-47`）。
- `find_hwnd()`（`:83-142`）：按进程名 + 标题关键词（文件名 > 项目目录名 > "Visual Studio Code"）找可见顶层窗口，取面积最大者，跳过 <200×200 的弹层。
- `force_foreground()`（`:145-202`）：`ShowWindow(SW_RESTORE/SW_SHOW)` → `SetForegroundWindow` / `BringWindowToTop` → `AttachThreadInput` → 模拟 Alt 按下/抬起；明确**绝不调用 `SW_HIDE`**。
- 轮询窗口标题最多 8 秒（`:237-244`），最多 5 次前置重试（`:250-256`）。

### 5.4 浏览器启动

`scripts/start-all.py:356-371`：`os.startfile('http://localhost:5173/')`，异常回退 `webbrowser.open(...)`。

### 5.5 `package.json` 脚本与运行时

`package.json`：脚本同前；`engines.node: ^20.19.0 || >=22.12.0`。依赖含 `dotenv ^17.4.2`、`mediabunny`（视频样片 WebCodecs 编码）、`jszip`（P4 文件夹包 ZIP 单文件打包 / 解包）、`katex ^0.19.6`（AI 回答中的 LaTeX 数学公式渲染，见 `src/utils/math.js`）。

---

## 6. 前端磁盘相关接口

### 6.1 文件产物（后端落盘 / 浏览器下载）

| 产物                         | 证据                                            | 流程                                                                                                                                                                                            |
| ---------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF（`FILE-09`）             | `src/components/PdfExportButton.vue:102,150,153-172`、`server/pdf_service.py:247,310-318` | 顶部「导出 → 导出 PDF」→ `POST /api/export-pdf` 带 `save:true` → 后端排版合并后 `_write_export_file()` 写 `<文章标题>.pdf` 到 `D:\EdgeDownload\外刊内容导出`（同名覆盖）→ JSON `{ok,dir,file,includeNotes}`，前端只弹提示，**不经过 Edge 下载** |
| 集中图片（`FILE-09`）        | `src/components/NotePanel.vue:13-15,269-271,1082,1142,1145`、`server/pdf_service.py:109,160,400,428-434` | 顶部「收藏」右侧「下载图片」（复习页在集中视图头部）→ `POST /api/export-marked-images` 带 `save:true` → 后端逐页 PNG 写同一目录，先删上次的 `NN_*.png` 再写，返回 JSON `{ok,dir,files}` → 前端只弹提示，不下载 ZIP、不预览 |
| 视频 / 字幕（`FILE-09`、`FE-07`） | `src/views/VideoDemoPage.vue:254-277,347-348`、`src/utils/pdfService.js:7-20`、`server/pdf_service.py:337-357` | 「生成视频」打开样片页 → 生成完成后自动 `POST /api/save-export-file?name=…` 上传 MP4 原始字节；SRT / ASS / LRC / VTT 按钮同样上传 → 后端 `_safe_export_name()` 清洗文件名后写同一目录（同名覆盖）；前端保留 `<video>` 预览，不再 `<a download>` |
| 文件夹包（`.llfolder.zip`） | `src/utils/folderBundle.js` `exportBundleZip()` | 唯一仍走浏览器的产物：主包 + 可选边车经 JSZip 打包 → `Blob` → `createObjectURL` → `a.download='…llfolder.zip'` + `a.click()` → 1s 后 revoke；包内仍为纯 JSON |

### 6.2 文件上传 / 500 MB 限制

- `src/components/FolderImportDialog.vue` `limitMB = MAX_BUNDLE_BYTES / 1024 / 1024`；主包 `<input accept=".llfolder.zip,.llfolder.json,application/zip,application/json">` 与拖拽 `onDrop`，ZIP 自动解包；音频拖拽区仍接受 `.llaudio.json`。
- `src/utils/folderBundle.js` 顶部 `MAX_BUNDLE_BYTES = 500*1024*1024`（v2 支持 `SUPPORTED_BUNDLE_VERSIONS=[1,2]`、边车常量）；`readBundleFile()` 检查 `file.size` → `file.text()` + `JSON.parse` → format/version 校验；P4 增 `exportBundleZip()` / `readBundleZipFile()`（JSZip 打包 / 解包，主包、边车、ZIP 总大小统一 500 MB 校验）。
- 后端：`server/index.js` 音频边车导出路由、`/api/folders/import`、`/api/tts/import-sidecar` 均注册在全局 `express.json({limit:'2mb'})` **之前**（各自带 500mb 解析）；`server/folderBundle.js` 的 `createImportRouter()` 含校验 / 导入路由与 DB 提交后的边车落盘。
- 前端超时：`src/api/index.js:87-101` `validateFolderBundle` / `importFolder` 放宽到 120000 ms。

### 6.3 页面关闭兜底投递：`sendCanvasStrokesBeacon()`

`src/api/index.js:200-217`：`new Blob([body])` + `navigator.sendBeacon(url, blob)`，失败回退 `fetch(..., { keepalive: true })`。用于 `pagehide` / `visibilitychange(hidden)` 时补投画布笔迹。

### 6.4 音频 Blob 内存缓存

`src/composables/useReadAloud.js:50,61,63`、`useWordTts.js:21,32,59`、`useAnnotations.js:68,80,506`：`URL.createObjectURL(blob)` / `revokeObjectURL`，均为**内存**缓存，不写盘（持久化靠服务端 `.tts-cache`）。`useWordTts` / `useAnnotations` 另有预加载代次守卫：快速切换单词时旧请求回包直接丢弃，不覆盖新词 URL，也不在卸载后重建缓存。

### 6.5 `localStorage` 键全量（21 个）

| 键                         | 位置                                                                                     | 用途                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `sidePanelState`           | `src/App.vue:165,169,180`                                                                | 右侧 AI 面板当前站点 `{site}`（元宝 / 豆包 / 本地 / AI 释义；旧值自动回退元宝） |
| `localChatConversations`   | `src/composables/useLocalChat.js:8,44,139`                                               | 本地模型聊天会话列表 `{activeId, conversations:[{id,title,messages,createdAt,updatedAt}]}`（最多 30 个会话 / 每会话 200 条消息，支持新建 / 历史切换 / 删除，刷新保留） |
| `aiExplainConversations`   | `src/composables/useAiExplain.js:8,116,176`                                              | AI 释义会话列表 `{activeId, records:[{id,mode,text,paragraphText,articleId,articleTitle,answer,error,stopped,elapsedMs,createdAt,updatedAt,followups:[{id,question,answer,...}]}]}`（每次释义及其追问为一次对话，记录带所属文章 id / 标题快照，会话栏按文章分组为二级表；最多 30 条会话 / 每条 50 条追问，400ms 防抖保存，刷新 / 切换文章保留） |
| `lastPage`                 | `src/App.vue:189`、`src/views/ArticlePage.vue:526`、`src/stores/fileExplorer.js:145-146` | 最后浏览页面 `article:<id>` / `folder:<id>`，重启恢复 |
| `lastFolderId`             | `src/stores/fileExplorer.js:145-146,153`                                                 | 最后浏览文件夹 ID                                     |
| `fontSize`                 | `src/composables/useFontSize.js:9,19,31`（`useFontSize()`；`ArticlePage.vue` 工具栏与 `LocalExplainCard.vue` AI 释义卡片共用） | 阅读字号 12–32（默认 16），AI 释义卡片文字同步同号 |
| `readerScroll:<articleId>` | `src/views/ArticlePage.vue:345,348,355`                                                  | 正文滚动位置（200ms 防抖）                            |
| `noteMarkedView`           | `src/components/NotePanel.vue:433,435,443,529,1063`                                      | 集中卡片当前视图 `annotations`/`vocab`/`favorites`    |
| `noteScroll:<articleId>`   | `src/components/NotePanel.vue:573,868,888`                                               | 笔记面板滚动位置                                      |
| `_manual_word_card_pos`    | `src/components/ManualWordCard.vue:73,77,83`                                             | 手动查词卡片位置 `{x,y}`                              |
| `read-aloud-voice`         | `src/composables/useReadAloud.js:15,19,30`                                               | 当前朗读音色 ShortName                                |
| `wordLookupSettings`       | `src/composables/useWordLookup.js:7,10,44`                                               | 查词开关 `{auto,manual,hover}`（划词自动 / 手动 / 悬停查词，各自独立；悬停默认关） |
| `wordAutoPronounce`        | `src/composables/useWordTts.js:6,9,15,17`                                                | 查词后自动发音统一开关（自动 / 手动共用，默认 false，记住上次状态；开关按钮已在顶部工具栏「工具」抽屉面板（`ArticleToolbar.vue`）） |
| `videoDemoFontSize`        | `src/views/VideoDemoPage.vue:139,161,225`                                                | 视频样片页字幕字号 42–108（默认 69，watch 持久化）                 |
| `videoDemoBurnSubtitles`   | `src/views/VideoDemoPage.vue:140,162,228`                                                | 视频样片页是否烧录双语字幕到画面（英上中下，默认 false，watch 持久化） |
| `videoDemoBurnVocabPanel`  | `src/views/VideoDemoPage.vue:141,163,231`                                                | 视频样片页是否烧录右侧词汇栏到画面（默认 true，watch 持久化）      |
| `readSubtitleEnabled`      | `src/components/ArticleReader.vue:389,391,429`                                           | 朗读双语字幕开关（英文上中文下，默认 false，记住上次状态；开关按钮已在顶部工具栏「工具」抽屉面板（`ArticleToolbar.vue`）） |
| `readSubtitlePos`          | `src/components/ArticleReader.vue:390,409,462,476`                                       | 字幕浮层位置 `{x,y,scope:'viewport'}`（相对整个网页视口，可全页拖动；旧 `{x,y}` 自动忽略，双击复位） |
| `autoRedLineEnabled`       | `src/components/ArticleReader.vue:64,65,69`                                              | 划词自动添加红线开关（默认 false，记住上次状态；开关按钮已在顶部工具栏「工具」抽屉面板（`ArticleToolbar.vue`）） |
| `number-listening-stats`   | `src/views/NumberListening.vue:22,290,304`                                                 | 数字听力训练累计正确率 / 分类统计（不设错题本）                   |
| `number-listening-prefs`   | `src/views/NumberListening.vue:23,310,323`                                                 | 数字听力训练界面偏好：各分类细分类型与连续号码长度 10–20          |

> 历史遗留键：`_canvas_strokes_<articleId>`（`src/components/RedLineOverlay.vue:244`）代码中只剩 `getItem` 兜底回退，**已无 `setItem` 写入方**，等价于只读残留；`note_marks_<articleId>` 已彻底废弃（重点改入库 `articles.marks`）。

---

## 7. 配置 / 环境变量接口

### 7.1 代码实际读取的环境变量

| 变量                                                          | 读取位置                                                   | 默认值 / 用途                                                         |
| ------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------- |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | `server/db.js:5-9`                                         | `localhost` / `3306`（无效回退）/ `root` / `''` / `language_learning` |
| `SERVER_PORT`                                                 | `server/index.js:38`                                       | `3000`                                                                |
| `PYTHON_HOME`                                                 | `server/index.js:1065`                                      | `D:\PythonFiles\.venv`（朗读 TTS 子进程用）                           |
| `VITE_API_BASE_URL`                                           | `src/api/index.js:1-2`                                     | `/api`                                                                |
| `VITE_FOCUS_EDITOR`                                           | `vite.config.js:118`                                       | 未设（默认关闭编辑器置前）                                            |
| `LOCALAPPDATA`                                                | `vite.config.js:24`                                        | 定位 VS Code / CodeBuddy 用户级安装                                   |
| `ProgramFiles`                                                | `scripts/start-all.py:55`、`scripts/restart-backend.py:56` | `C:\Program Files`                                                    |
| `PYTHONUTF8`                                                  | `scripts/bat/*.bat:46/50`                                  | `1`（启动 PDF 服务前设置）                                            |
| `PYTHONIOENCODING`                                            | `server/index.js:1200`（注入子进程）                       | `utf-8`                                                               |
| `OLLAMA_BASE_URL`                                             | `server/ai.js:6`                                           | `http://127.0.0.1:11434`（本地 AI 上游基址）                          |
| `OLLAMA_MODEL`                                                | `server/ai.js:7`                                           | `qwen3:14b`（本地 AI 默认通用模型；原 `qwen3-14b-writer:latest` 已停用、可按需切回）                         |
| `OLLAMA_KEEP_ALIVE`                                           | `server/ai.js:9`                                           | `1h`（请求级模型保活时长，覆盖 Ollama 默认 `5m`）                     |
| `OLLAMA_NUM_CTX`                                              | `server/ai.js:17-20`                                       | `8192`（上下文档位默认值，决定单次输出上限：8K 档 2048/4096、16K 档 4096/8192；仅接受 `8192` / `16384`，非法值回落 `8192`；界面 8K / 16K 输出档位切换优先） |

### 7.2 配置文件

- `server/index.js:3` `import 'dotenv/config'` 加载项目根 `.env`。
- `vite.config.js:231-237` `@` alias → `./src`；`server: { host:'0.0.0.0', port:5173 }`（`:238-254`）；`/api` 代理；`devNoCache()` 插件禁用开发服务器响应缓存并注入入口版本号（见 §5.2.1）。
- `jsconfig.json:1-8` `@/* → ./src/*`，排除 `node_modules` / `dist`。
- `vitest.config.js:1-12` `mergeConfig(viteConfig, ...)`、`environment:'jsdom'`——⚠️ vitest 也会加载 `vite.config.js` 里的编辑器 / pythonw 探测与插件。

### 7.3 `.gitignore` 中与磁盘相关的忽略项

`.gitignore`：`logs`、`*.log`（1-3）、`node_modules`、`dist`、`.env`（17）、`mysql-data/`（47）、临时 SQL（51-52）、`__pycache__/`/`*.py[cod]`（55-56）、`.tts-cache/`（59）、`.tmp_desktop_bat.ps1`（62）。

---

## 8. 换机迁移检查清单（硬编码路径汇总）

按「改动成本」排序，逐项核对：

1. **`.env`**：新建并填 `DB_PASSWORD` 等，见 `docs/MySQL连接配置说明.md`。
2. **MySQL datadir**：把 `mysql-data/` 整目录随项目复制，并确认 `my.ini` 的 `datadir` 指向新路径、`NT AUTHORITY\NetworkService` 有写权限，见 `docs/migrate-to-new-pc.md:264-273`。
3. **`server/index.js:1065`**：`PYTHON_HOME` 常量（或用同名环境变量覆盖）。
4. **`scripts/` 整目录（含 `scripts/bat/*.bat`、`scripts/*.py`）**：已 `.gitignore`，**不在 Git 仓库中**，换机需从旧电脑手动复制；再改 `scripts/bat/start-all.bat` / `stop-all.bat` 里 `PROJECT_DIR`、`VENV_PY` 两行写死路径。
5. **编辑器 / pythonw 探测**：`vite.config.js:26-31` 的 VS Code / CodeBuddy 候选路径、`:99-104` 的 `.venv` 候选路径（一般靠 `where` 兜底，不必改）。
6. **`.tts-cache/`**：可选随项目迁移；不迁移也能重建（下次朗读重新合成）。
7. **`db/language_learning.sql`**：数据备份，Git 同步；新库需先 `/api/init` 或导入 SQL，再重启后端补列（`notes` / `marks` / `note_favorites` / `read_paragraphs` / `type` / `content` 由启动 IIFE 幂等补齐，其中 `read_paragraphs` 存正文已读段下标数组；若用文件夹包迁移，已读标记随 `read_paragraphs` 列一并带走）。
9. **`netsh` 防火墙放行 5173**（LAN 访问需要，见 §1）。
10. **导出文件目录**：`server/pdf_service.py:109` `EXPORT_IMAGE_DIR = D:\EdgeDownload\外刊内容导出`（PDF / 图片 / 视频 / 字幕共用）；新机若不存在该盘/目录，后端会自动创建，需保证运行 PDF 服务的账号对该路径有写权限（`FILE-09`）。
11. **手机 APK 工程**：`D:\AndroidSdk\LanguageLearningAPK`（`FILE-10`），随项目外单独复制；`local.properties` 的 `sdk.dir` 指向新机 Android SDK；若工程或 JBR 路径不同，在 `.env` 设 `MOBILE_APK_DIR` / `ANDROID_JBR`（`ENV-10`）。同步包走局域网二维码（`NET-06`），电脑端可选全量、单文件夹（`?folderId=`）或单篇文章（`?articleId=`），另有「同步音频」开关默认关闭（勾选才追加 `audio=1` 导出 `audio.json`，不勾选仅文字数据、手机保留已缓存音频），手机端也可在阅读页点右上角「下载音频」按文章联网调 Edge TTS 在线合成并缓存（需放通 `speech.platform.bing.com:443` 且装含 `synthEdgeTts` Bridge 的 APK，见 `NET-04`）；手机 → 电脑仅支持单篇 / 单文件夹回传收藏与重点（`NET-07`，需装含 `requestUploadScan`/`postJson` Bridge 的 APK）；换机后 LAN IP 变了或后端重启（进程级随机 token 失效）需重新打开电脑端同步弹窗生成二维码再扫；二维码与回传均限私网地址、带 token，同步包下载/解压上限 1 GB（`NET-06`/`NET-07`）；手机 H5 用 IndexedDB 基线（`FE-08`）做单文件夹/单篇合并，APK 原生壳无需改动，首次使用建议先全量同步；桌面预览页「同步到 APK」可直接重编并自动递增 `app/build.gradle.kts` 版本号（需 `JAVA_HOME` 指向 JBR，`DEP-04`）。
12. **本地 AI（Ollama）**：新机安装 Ollama 并启动（默认 `127.0.0.1:11434`），在 `.env` 设 `OLLAMA_BASE_URL` / `OLLAMA_MODEL`（`ENV-11`）；创建或下载对应模型（默认 `qwen3:14b`，缺失执行 `ollama pull qwen3:14b`）；Ollama 未启动时仅右侧「本地」站点聊天与「AI 释义」站点不可用，不影响其它功能（`NET-08`）。

> ⚠️ 本节只是「显式接口」清单。**整包迁移能否跑起来还取决于 §10 的隐式依赖**（venv / pip 包 / PID 字体 / MySQL ACL / SSH / WMIC 等），务必一起看。若想把这些接口收敛到单一配置文件，见 §11 可行性评估。

完整迁移步骤见 [docs/migrate-to-new-pc.md](../docs/migrate-to-new-pc.md) 与 [ARCHITECTURE.md](./ARCHITECTURE.md)「换电脑后恢复数据」。

---

## 9. 文档与磁盘现状不一致（核对记录）

| #   | 现象                                                 | 实际                                                                |
| --- | ---------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | 文档示例 `.env`                                      | 仓库中**没有**实际 `.env` 文件（已 gitignore），需自行新建          |
| 2   | 日志 `logs/*.log`                                    | 当前磁盘无 `logs/` 目录，运行时才创建                               |
| 3   | `restart-pdf.py` 错误信息提到 `logs/pdf-service.log` | `launch_hidden()` 输出 DEVNULL，该日志**不会**生成                  |
| 4   | `README.md:118` 提到根目录 `start.bat`               | 当前不存在；实际入口是 `scripts/bat/start-all.bat` / `stop-all.bat` |
| 5   | `.gitignore` 忽略 `__pycache__` / `*.pyc`            | 当前磁盘未发现任何 `.pyc` 文件                                      |
| 6   | `ARCHITECTURE.md` 等记录 Python 路径                 | 与 `server/index.js:1065` 实际默认值一致（`D:\PythonFiles\.venv`）   |

---

## 10. 上一版遗漏的移植风险项（补充核查）

> 以下为「整包拷到另一台 Windows 电脑后能否直接跑」专门复查出的项。§1–§9 覆盖的是路径 / 端口 / 脚本等**显式接口**，本节是**隐式依赖**——它们不会出现在“接口清单”里，却同样决定移植成败。按风险从高到低排列。

### 10.1 运行时依赖没有清单（最高风险）

| 事实                                                       | 证据                                                                                                                                                                                           | 迁移后果                                                                                                                                                  |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 项目内**没有** `requirements.txt` / `requirements-dev.txt` | 全仓搜索 `requirements*.txt` → 0 个文件                                                                                                                                                        | 新机没有自动化安装依据，只能照文档手工 `pip install`，漏装即静默失效                                                                                      |
| 唯一的 pip 安装说明                                        | `docs/python-env.md:29-34` `pip install fastapi "uvicorn[standard]" PyMuPDF reportlab` / `pywin32` / `edge-tts`                                                                                | 无版本锁定，新机装到不兼容版本（如 PyMuPDF 新版 `import fitz` 弃用）行为不一致                                                                            |
| Python 侧依赖分布                                          | `server/pdf_service.py:66,71,89,458-460`（fastapi/fitz/收藏图片模块/uvicorn）、`server/pdf_export.py:35-42`（fitz/reportlab 全套）、`server/notes_pdf_export.py:80-87`、`server/tts_synth.py:20`（edge_tts） | 缺包时 PDF `/health` 返回 `ok:false`、导出 500；缺 edge_tts 时朗读每次 spawn 失败 |
| Python 脚本**不读** `.env`                                 | 全仓 `*.py` 无 `import dotenv`；dotenv 只在 Node 侧 `server/db.js:2`                                                                                                                           | 别以为 `.env` 里的 Python 变量会自动生效，Python 环境变量须由父进程注入                                                                                   |
| npm 侧 | `package.json:15-35` 运行时依赖与 devDeps、`:36-38` `engines.node: ^20.19.0 \|\| >=22.12.0` | Node 版本不满足时 Vite 直接退出；`node_modules`（`.gitignore:10`）不会随 Git 迁移，须 `npm install` |

### 10.2 venv 在项目外且绑定旧机绝对路径（整包复制必丢）

- `d:/PythonFiles/.venv/pyvenv.cfg:1` `home = D:\Program Files\Python311`、`:4` `executable = D:\Program Files\Python311\python.exe`、`:5` `command = ... -m venv d:\PythonFiles\.venv`、`:2` `include-system-site-packages = false`。
- venv 位于**项目父目录**（`d:\PythonFiles\`），整包复制项目文件夹根本带不走；即使连 `.venv` 一起复制，`home`/`executable` 指向旧机 Python 绝对路径且禁用系统包，新机 Python 装在别处即整个 venv 失效。
- 项目内**无本地 venv**（`Language-learning/.venv` 不存在），没有随项目走的备用解释器。
- 已装包绑在旧 venv：`site-packages` 下有 `fastapi-0.141.1`、`pymupdf-1.28.2`、`reportlab`、`edge_tts-7.3.1`、`pywin32`。其中 **pywin32 的系统注册 DLL 需在新机重装**，否则 `win32gui` 导入失败（影响 §5 编辑器置前与 §2.3 pythonw 探测）。
- 迁移结论：**不要试图复制 venv**，新机用 `python -m venv` 重建 + `pip install`（配合 10.1 的清单）。

### 10.3 PDF 中文字体依赖阅读器 CID 替换（非嵌入）

- `server/pdf_export.py:56` 与 `server/notes_pdf_export.py:96` 用 `"cjk_font": "STSong-Light"`（reportlab 内置 CID 中文字体，**不嵌入字形**）。
- `server/pdf_export.py:80-89` `_ensure_cjk()` 注册失败时静默降级（`cjk_ok=False`），中文不套字体、排版退化但不报错；`:97-108` `_markup_cjk()` 注释指出该字体宽度度量与渲染不一致（实测 ASCII：Helvetica 111.87pt vs STSong-Light 95.25pt）。
- `server/pdf_export.py:111-124` `_normalize_text()` 把特殊连字符换成 ASCII，注释明确「只有导出 PDF 才会变黑框」。
- `server/notes_pdf_export.py:56-58` 注释：reportlab 内置字体和部分系统字体**缺 IPA 音标字形**（Vera 仅覆盖 2/24 常用码位），所以**常规 PDF** 的音标移到 PDF 注释 `/Contents` 而非页面文字；`:153-160`、`:488-509` 注册失败时 `wordWrap="CJK"` 关闭，长中文行溢出单元格。
- 例外：集中视图图片导出 `server/favorites_png_export.py:69-91` 用 `TTFont` 注册系统 Arial 常规 / 粗体（`C:\Windows\Fonts\arial.ttf` / `arialbd.ttf`，Linux 回退 DejaVuSans / DejaVuSans-Bold）作为非中文段字体，实测覆盖 `/miːk/` 等常用 IPA；中文段仍走 `STSong-Light` CID。这是**全仓唯一** `TTFont` / 系统字体绝对路径调用，仅影响 PNG 导出的批注卡片（卡内被标注内容用粗体）。
- 迁移后果：常规 PDF 的中文仍依赖阅读器 CID 替换，缺字形时显示空白或方框（tofu），混排右边界漂移；PNG 导出在新机若 Arial / DejaVuSans 都不存在，会回退 Helvetica 并再次出现音标黑框。两者都需确认字体，不能靠改配置解决。

### 10.4 网络 / 外部服务可达性

| 功能       | 证据                                                                                                                           | 无外网表现                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| 有道联想词 | `server/index.js:956` `https://dict.youdao.com/suggest?...`（5s 超时）；手机端 `mobile/src/lookup.js` 经 `Bridge.fetchYoudao()` | 502 + 「联想词服务暂时不可用」；手机端联想词静默隐藏 |
| 有道查词   | `server/index.js:1085/1105` `https://dict.youdao.com/result?...`；`fetchYoudaoHtml()` `:909` 8s 超时 + 3 次重试 + 伪装 Chrome UA；手机端同 URL 经 `Bridge.fetchYoudao()` 代发 | 等满 8s 重试 3 次才报错，明显卡顿；手机端「词典服务连接失败」 |
| 单词发音   | `src/utils/wordTts.js:5-14` 浏览器 `Audio` 直连 `https://dict.youdao.com/dictvoice?audio=...&type=1|2`；旧兼容端点在 `server/index.js:985,1005` | 无声；浏览器自动播放可能被拦截，且无提示 |
| 逐段朗读   | `server/tts_synth.py:20,38-40,65-70` edge-tts 走微软在线 WebSocket（端点在库内固定）+ 3 次重试/20s 超时                        | 每段带 `error`，前端报「TTS 进程退出」 |
| 侧边栏 AI  | `src/App.vue:156-157` 元宝/豆包两个 `https://...`                                                                            | iframe 空白（无外部打开入口）          |
| 非网络项   | `src/components/RedLineOverlay.vue:852` SVG 覆盖层 `xmlns` 里的 `http://www.w3.org/2000/svg` 只是命名空间，不请求网络（已无 data URI 光标） | 无需处理                       |

> 这些 URL 全为硬编码，但属**外部 SaaS**，不是“新机接口”，一般无需随迁移修改；只需保证新机 DNS/代理/防火墙放通 443 与 WebSocket。

### 10.5 编码 / 区域设置

- `server/index.js:1200` 只给 TTS 子进程注入 `PYTHONUTF8=1`/`PYTHONIOENCODING=utf-8`；PDF 服务等其它 Python 进程未覆盖，GBK locale 新机上中文参数/错误回传可能乱码。
- `server/tts_synth.py:27-34,91-95` 已做 UTF-8 + `ensure_ascii=True` + `reconfigure` 防护，但依赖父进程注入。
- `scripts/bat/start-all.bat:42,46` `chcp 65001` + `set PYTHONUTF8=1`；`:44-45` 注释说明日志重定向按控制台代码页（中文 Windows 为 GBK）输出。`stop-all.bat:9-10` 明确「bat 故意纯英文，中文注释在某些代码页会破坏 cmd 解析」。
- `server/pdf_export.py:585`、`notes_pdf_export.py:684` 从 stdin 读时未指定编码，GBK 控制台下中文文章内容可能解码错误。
- `server/db.js:4-13` 连接池**未设 `charset`/`timezone`**；`db/language_learning.sql:10-12` 备份导入时强制 `SET NAMES utf8mb4` + `TIME_ZONE='+00:00'`，但运行期会话不设时区 → 新机系统时区不同则 `TIMESTAMP` 显示值整体偏移。
- `src/stores/fileExplorer.js:173` `localeCompare` 中文排序依赖浏览器/OS locale。

### 10.6 MySQL / Git / OS 命令的隐含假设

- **MySQL datadir ACL**：复制 `mysql-data/` 后 NTFS 权限不会自动带上 `NT AUTHORITY\NetworkService` 写入权，MySQL 以服务账号启动会因无法写 datadir 失败（需在 `my.ini` 改 `datadir` 并 `icacls` 授权，见 `docs/migrate-to-new-pc.md:264-273`）。
- **`my.ini` 探测**：`scripts/start-all.py:214-222` 只找 `C:\ProgramData\MySQL\MySQL Server 8.0\my.ini` 或从 mysqld 目录反推；新机 MySQL 装在其它盘时找不到，`--defaults-file` 缺失会用错 datadir/字符集。
- **误杀风险**：`stop-all.py:122` 非管理员走 `kill_by_port(3306, ...)`，若新机 3306 被其它软件占用会强杀外部进程。
- **Git/SSH**：`.git/config:8-10` `origin = git@github.com:lsp-hubb/language-learning.git`，新机需配 GitHub SSH key + 放通出站 22；`markdown/GIT_GUIDE.md:5-6` 写明“本机 HTTPS 被阻断，勿改回 HTTPS”，若新机网络恰好相反会卡死，需按新机网络改策略。`:18-20` 仓库级 Git 身份 `language-learning-local / local@...` 会随文件夹复制。
- **已淘汰的 Windows 命令**：`scripts/restart-pdf.py:135` 用 `wmic process ... get ParentProcessId` 取父进程——**Win11 / Server 2022 起 WMIC 被移除**，取不到父进程时脚本保守拒绝 kill，无法重启 PDF 服务。
- **脚本宿主**：两个 `.bat` 用 `%TEMP%\ll_run_hidden.vbs` + `wscript //nologo` 自隐藏，新机组策略禁用脚本宿主时双击失败或弹黑窗。
- **无注册表依赖**：全仓搜 `winreg`/`RegOpenKey` → 0 命中，此项不构成迁移风险。

---

## 11. 「单一接口文件」能否作为移植开关？— 可行性评估

用户目标：**改一个文件 → 新机直接跑**。分两层看，结论不同。

### 11.1 当前配置的分散程度（为什么现在做不到）

完整重配置（端口 + 路径 + EXE）需改 **14 个文件**，且端口常量跨多文件重复：

| 端口 | 重复位置                                                                                                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3000 | `vite.config.js:243`（proxy）、`scripts/start-all.py:39`、`scripts/stop-all.py:61`、`scripts/restart-backend.py:42`、`server/index.js:38`         |
| 5057 | `src/utils/pdfService.js:3`（前端共用）、`server/pdf_service.py:105,460`、`scripts/start-all.py:42`、`stop-all.py:62`、`restart-pdf.py:48` |
| 5173 | `vite.config.js:240`、`scripts/start-all.py:40,357`、`scripts/stop-all.py:60`                                                                     |
| 3306 | `server/db.js:6`、`scripts/start-all.py:41`、`scripts/stop-all.py:122`                                                                            |

- **项目里没有任何中央配置模块**（无 `config.js` / `config.py` / `settings.*` / `constants.*`，无 `.env` / `.env.example`）。
- **已经可以 env 覆盖的**：DB 五项、后端端口 `SERVER_PORT`、`PYTHON_HOME`、`LOCALAPPDATA`、`VITE_FOCUS_EDITOR`。
- **完全不可 env 覆盖的**：PDF 端口 5057、前端端口 5173、代理目标 3000、四个 Python 启停脚本里的端口、MySQL 服务名、两个 bat 的 `PROJECT_DIR`/`VENV_PY`、前端 `PDF_SERVICE`。

### 11.2 结论：**部分可行，但「只改一个文件、零重建、全端生效」目前做不到**

✅ **可以用一个文件统一的部分**（成本：增加适配代码，不改架构）：

- 四个端口 + DB 连接 + `PYTHON_HOME`：这些本就是常量或已 env 化，统一写进一份 `.env`（Node 侧已有 `dotenv@^17.4.2`），再让 4 个 Python 脚本读它（引入 `python-dotenv` 或手写十几行解析），两个 bat 改为 `%~dp0..` 相对推导 + 从同一文件读取。**收敛到 1 个 `.env` 现实可行。**
- 路径/EXE 类大多是「动态探测 + 硬编码兜底」（`where code`、`shutil.which`），真正必须改的硬编码只剩 bat 的 `PROJECT_DIR`/`VENV_PY`、`server/index.js` 的 `PYTHON_HOME` 默认值——可归到同一文件。

❌ **无法靠单一接口文件解决的部分**（必须另做安装/环境步骤）：

1. **venv / pip 依赖**（§10.1–10.2）：必须在新机 `python -m venv` + `pip install`，无法用“改配置”代替；除非引入 `requirements.txt` 并在启动脚本里自动建 venv/装包。
2. **MySQL 服务 / datadir / ACL**（§10.6）：服务名、`my.ini`、`icacls` 授权是 OS 层设置，不是应用配置能覆盖的。
3. **PDF / PNG 字体**（§10.3）：中文 CID 非嵌入字形取决于阅读器；PNG 批注 IPA 音标另依赖系统 Arial / DejaVuSans，改配置无效。
4. **前端两处硬编码**：
   - `src/utils/pdfService.js:3` `PDF_SERVICE_URL = 'http://127.0.0.1:5057'` 是**打包进产物的字符串**；
   - `src/api/index.js:2` `BASE_URL` 用 `import.meta.env.VITE_API_BASE_URL`（**构建期**变量）。
     改这两处**必须重新 `npm run build`**。除非改造成运行时下发配置（例如同源 `GET /api/config` 或启动时注入 `window.__CONFIG__`），那属于架构改造，不是“编辑配置文件”。

### 11.3 建议的落地路径（若决定做）

分三步，前两步收益最大、风险最低：

1. **低成本、立即做**：新建 `requirements.txt`（锁版本）+ `.env.example`（含全部端口 / 路径 / DB 变量），把 `markdown/DISK_INTERFACES.md` 作为“字段含义 + 新机取值”的唯一说明文档。此时“改一个文件”= 改 `.env`，但**仍需**手工装依赖和改 bat。
2. **中等改造**：让 4 个 Python 启停脚本读 `.env`，bat 改相对路径；把前端 `PDF_SERVICE` 与 API base 改为运行时从后端 `/api/config` 拉取。做完这步才能真正“一份 `.env` 走天下、无需 rebuild”。
3. **可选加固**：启动脚本自动建 venv + `pip install -r requirements.txt`；PDF 中文字体与 PNG 批注 IPA 字体改为随项目嵌入 TTF（需带字体文件，注意授权）。

> 文档定位建议：`markdown/DISK_INTERFACES.md` 继续作为**接口语义的唯一权威说明**（每个接口是什么、在哪定义、移植时要填什么）；真正被程序读取的“值”收敛到 `.env`。两者一一对应，避免文档与配置两套真相。

---

## 12. 接口逐项卡片（AI 接手主参考）

本章把全文所有磁盘 / 运行时接口拆成**独立卡片**，每张卡片有唯一 `ID` 与固定 6 字段，便于快速检索与逐项核对：

| 字段     | 含义                                               |
| -------- | -------------------------------------------------- |
| 位置     | `文件:行号` + 代码特征串（行号漂移时靠特征串搜索） |
| 作用     | 这个接口在运行时到底做什么                         |
| 当前值   | 本机现网值（移植时就是要把这些值换成新机的）       |
| 覆盖方式 | 能否用环境变量 / 配置改，还是必须改源码            |
| 移植动作 | 新机上具体要做什么                                 |
| 失败症状 | 没配对时用户 / 日志会看到什么（用于反向定位）      |

> ID 规则：`PATH` 路径、`PORT` 端口、`ENV` 环境变量、`FILE` 文件目录、`PROC` 进程命令、`EXE` 可执行文件、`FE` 前端本地、`DEP` 依赖、`NET` 网络、`LOC` 编码区域。

### 12.1 任务速查表（改什么 → 去哪改）

| 想做的事                           | 涉及接口 ID                             | 主改位置                                                                                                       |
| ---------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 换 Python 解释器 / 虚拟环境        | `PATH-01` `PATH-04` `PATH-10` `ENV-03`  | `server/index.js:1065`、两个 `.bat`、`scripts/start-all.py:328`                                                 |
| 换数据库连接（密码 / 端口 / 库名） | `ENV-01` `PORT-01`                      | 项目根 `.env`（新建）、`server/db.js:5-9`                                                                      |
| 改后端端口                         | `PORT-02` `ENV-02`                      | `.env` 的 `SERVER_PORT` + `vite.config.js:243` 代理 target                                                     |
| 改前端端口                         | `PORT-03`                               | `vite.config.js:240`、`start-all.py:40,357`、`stop-all.py:60`                                                  |
| 改 PDF 端口                        | `PORT-04` `FE-01`                       | `server/pdf_service.py:105`、`src/utils/pdfService.js:3`、`start-all.py:42`、`stop-all.py:62`、`restart-pdf.py:48` |
| 换导出文件目录（PDF/图/视频/字幕） | `FILE-09` `PORT-04` `FE-01` `FE-07`    | `server/pdf_service.py:109` `EXPORT_IMAGE_DIR`；`NotePanel.vue:13,269`、`PdfExportButton.vue:170`、`VideoDemoPage.vue:105,190` 的目录文案同步改 |
| 换 MySQL 数据目录 / 服务名         | `FILE-01` `PROC-08` `PATH-11` `PATH-12` | `my.ini` 的 `datadir` + ACL 授权 + `start-all.py:66-86,214-222`                                                |
| 换编辑器（VS Code→Cursor 等）      | `EXE-01` `EXE-02` `EXE-03`              | `vite.config.js:26-31`、`focus_editor.py:207`                                                                  |
| 装依赖 / 补 pip 包                 | `DEP-01` `DEP-02` `DEP-03` `DEP-04`     | 新机 `python -m venv` + `pip install`、`npm install`；APK 编译设 `JAVA_HOME` 指向 Android Studio JBR         |
| 手机扫码同步 / 手机回传 / 预览 / 一键重编 APK（自动升版本号） | `NET-06` `NET-07` `FILE-10` `FE-08` `DEP-04` `ENV-10` | `server/index.js` `/api/mobile/*`（含 `bumpApkVersion()`）、`MobileSyncDialog.vue`、`MobilePreview.vue`、`mobile/`、`D:\AndroidSdk\LanguageLearningAPK` |
| 解决 PDF 中文方框 / PNG 音标方框  | `PATH-12` `FILE-06`                     | `pdf_export.py:56`/`notes_pdf_export.py:96` 字体 + 阅读器；`favorites_png_export.py:68-83` Arial/DejaVuSans   |
| 解决中文日志乱码                   | `LOC-01` `LOC-02` `LOC-03`              | `chcp 65001`、`PYTHONUTF8`、`server/index.js:1200`                                                             |
| 无外网时哪些功能失效               | `NET-01`~`NET-05`                       | 有道查词 / 联想词仍走服务端，单词发音浏览器直连 dictvoice；edge-tts / AI 站点 URL 通常不动，只需放通网络       |
| 让改一个配置就能移植               | §11.3 + `ENV-01`~`ENV-10`               | 需架构改造，见 §11 可行性评估；`ENV-10` 为手机 APK/JDK 路径                                                     |
| 改数字听力训练统计 / 界面偏好存储   | `FE-09` `FE-10` `FE-03` `FILE-11`       | `src/views/NumberListening.vue:22,290,304` 的 `STATS_KEY`、`:23,318,331` 的 `PREFS_KEY`；§6.5 同步键名          |
| 数字听力积木音频入库 / 换机迁移     | `FILE-11` `FE-09`                       | `server/index.js:1909` `POST /api/tts/blocks`、`db/language_learning.sql` 的 `tts_audio_blocks` 表            |
| 手机端数字听力页 / 独立本地键 / 积木缓存 | `FE-08` `FILE-11`                      | `mobile/src/components/NumberListening.vue` + `composables/useNumberRound.js` / `useNumberAudio.js` / `useNumberKeypad.js` / `useBlockAudio.js` + `components/NumberQuestion.vue` / `NumberSetup.vue` / `NumberKeypad.vue`（仅 `mobile-number-listening-prefs` 键，手机端不做统计、答案区不可聚焦 + 前端自定义键盘不拉起系统输入法、复用 `@shared/numberListening.js`、积木写 IndexedDB `audio` store）；改完 `npm run build:mobile` 再同步 APK |
| 换本地 AI 模型 / 模型地址 / 保活时长 / 输出档位 | `ENV-11` `NET-08`                       | `.env` 的 `OLLAMA_BASE_URL` / `OLLAMA_MODEL` / `OLLAMA_KEEP_ALIVE` / `OLLAMA_NUM_CTX`（默认 `qwen3:14b`、`http://127.0.0.1:11434`、`1h`、`8192`）；`server/ai.js:6-9,17-20` 默认值兜底 |

### 12.2 路径 / 解释器类（PATH）

#### `PATH-01` Python 主目录常量 `PYTHON_HOME`

| 字段     | 内容                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------- |
| 位置     | `server/index.js:1065` `const PYTHON_HOME = process.env.PYTHON_HOME \|\| 'D:\\PythonFiles\\.venv'` |
| 作用     | 后端 Edge TTS 合成子进程的解释器根目录                                                            |
| 当前值   | `D:\PythonFiles\.venv`（项目父目录，**不在项目文件夹内**）                                        |
| 覆盖方式 | ✅ 环境变量 `PYTHON_HOME`（改 `.env` 即可，无需改源码）                                           |
| 移植动作 | 新机建 venv 后，在 `.env` 写 `PYTHON_HOME=<新venv绝对路径>`；或改此行默认值                       |
| 失败症状 | 朗读报错「TTS 进程退出」，后端日志出现「Python 解释器不存在」                                     |

#### `PATH-04` TTS 解释器 `python.exe`

| 字段     | 内容                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------- |
| 位置     | `server/index.js:1185`（存在性校验）、`:1193`（spawn）`path.join(PYTHON_HOME, 'Scripts', 'python.exe')` |
| 作用     | Edge TTS 朗读合成子进程的解释器，需读 stdout，**必须用 python.exe 不用 pythonw**                        |
| 当前值   | `D:\PythonFiles\.venv\Scripts\python.exe`                                                               |
| 覆盖方式 | 间接：随 `PATH-01` 变化                                                                                 |
| 移植动作 | 确认新 venv 内有 `Scripts\python.exe` 且装了 `edge_tts`                                                 |
| 失败症状 | 朗读按钮报错；日志「Python 解释器不存在」或 TTS 子进程退出码非 0                                        |

#### `PATH-05` Edge TTS 脚本 `tts_synth.py`

| 字段     | 内容                                                                |
| -------- | ------------------------------------------------------------------- |
| 位置     | `server/index.js:1074` `READ_TTS_SCRIPT = <server目录>\tts_synth.py` |
| 作用     | 单进程批量合成音频 + 词边界的 Python 脚本                           |
| 当前值   | `server/tts_synth.py`（随项目走，不需迁移改动）                     |
| 覆盖方式 | 无（随项目路径推导）                                                |
| 移植动作 | 确认脚本随项目拷贝；装好 `edge_tts`                                 |
| 失败症状 | 找不到脚本 → spawn 失败 → 朗读报错                                  |

#### `PATH-06` TTS 磁盘缓存目录

| 字段     | 内容                                                                                 |
| -------- | ------------------------------------------------------------------------------------ |
| 位置     | `server/ttsCache.js:12` `READ_TTS_DISK = <server目录>\.tts-cache`；`:13` `mkdirSync` |
| 作用     | 存 `<sha256>.json`（音频 base64 + 词边界），跨重启 / 刷新常驻；状态面板经 ttsCache.js `:43` `readTtsDiskSize()` 汇总各音色字节数                        |
| 当前值   | `server\.tts-cache\`（随项目走，已 gitignore）                                       |
| 覆盖方式 | 无（固定 server 目录下）                                                             |
| 移植动作 | 可选：随项目拷贝以保留音频；不拷也能重建（下次朗读重新合成）                         |
| 失败症状 | 目录不可写时合成结果无法落盘，每次朗读都重新在线合成（慢但不崩）                     |

#### `PATH-08` bat 项目根 `PROJECT_DIR`

| 字段     | 内容                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------ |
| 位置     | `scripts/bat/start-all.bat:49`、`stop-all.bat:53` `set "PROJECT_DIR=D:\PythonFiles\Language-learning"` |
| 作用     | 双击入口用来定位项目根（**写死，不受脚本自身位置推导保护**）                                           |
| 当前值   | `D:\PythonFiles\Language-learning`                                                                     |
| 覆盖方式 | ❌ 必须改源码（bat 文件两行）                                                                          |
| 移植动作 | 换成新机项目绝对路径，或改为 `set "PROJECT_DIR=%~dp0.."` 相对推导                                      |
| 失败症状 | 双击 bat 后 `cd` 到不存在的旧盘符，脚本找不到、静默失败或弹黑窗                                        |

#### `PATH-09` bat Python 路径 `VENV_PY`

| 字段     | 内容                                                                                                      |
| -------- | --------------------------------------------------------------------------------------------------------- |
| 位置     | `scripts/bat/start-all.bat:50`、`stop-all.bat:54` `set "VENV_PY=D:\PythonFiles\.venv\Scripts\python.exe"` |
| 作用     | 双击入口启动 `start-all.py` 用的解释器（不存在则回退 `python`）                                           |
| 当前值   | `D:\PythonFiles\.venv\Scripts\python.exe`                                                                 |
| 覆盖方式 | ❌ 必须改源码                                                                                             |
| 移植动作 | 换新机 venv 路径或留空走 PATH；注意注释警告**不要改成 pythonw**                                           |
| 失败症状 | 回退到 PATH 的 python（若未装依赖则 PDF 服务启动失败）                                                    |

#### `PATH-10` 旧 venv 配置 `pyvenv.cfg`

| 字段     | 内容                                                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | `d:/PythonFiles/.venv/pyvenv.cfg:1,4,5` `home = D:\Program Files\Python311`、`executable = ...`、`command = ... -m venv d:\PythonFiles\.venv` |
| 作用     | 定义 venv 绑定的基础解释器（**绝对路径 + 禁用系统包**）                                                                                       |
| 当前值   | 绑定 `D:\Program Files\Python311`，位于项目父目录                                                                                             |
| 覆盖方式 | ❌ 不可覆盖；**不要复制 venv**                                                                                                                |
| 移植动作 | 新机用 `python -m venv <新路径>` 重建 + `pip install`（见 `DEP-01`）                                                                          |
| 失败症状 | 复制旧 venv 到新机后所有 Python 命令因找不到旧路径系统 Python 而失效                                                                          |

#### `PATH-11` mysqld.exe 路径

| 字段     | 内容                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------- |
| 位置     | `scripts/start-all.py:200-211` `detect_mysqld()` 候选 `C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe` 等 |
| 作用     | 非管理员 / net start 失败时直接拉起 mysqld                                                                        |
| 当前值   | 优先 PATH，其次 `C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe`                                          |
| 覆盖方式 | ❌ 硬编码候选列表（一般靠 PATH 命中）                                                                             |
| 移植动作 | MySQL 装在自定义目录时把新路径加入候选或 PATH                                                                     |
| 失败症状 | 找不到 mysqld → 回退分支无法启动数据库 → 端口 3306 不通                                                           |

#### `PATH-12` my.ini 路径

| 字段     | 内容                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------- |
| 位置     | `scripts/start-all.py:214-222` `detect_my_ini()` 候选 `C:\ProgramData\MySQL\MySQL Server 8.0\my.ini` |
| 作用     | 提供 `--defaults-file`，决定 datadir / 字符集                                                        |
| 当前值   | `C:\ProgramData\MySQL\MySQL Server 8.0\my.ini`                                                       |
| 覆盖方式 | ❌ 硬编码候选 + 从 mysqld 目录反推                                                                   |
| 移植动作 | 换盘符 / 自定义安装时更新候选；确认 `datadir` 指向新 `mysql-data`                                    |
| 失败症状 | 找不到 my.ini → 不带配置启动 → 用错 datadir，表现为「数据全没了」                                    |

#### `PATH-13` Node.exe 探测

| 字段     | 内容                                                                     |
| -------- | ------------------------------------------------------------------------ |
| 位置     | `scripts/start-all.py:45-63`、`restart-backend.py:52-63` `detect_node()` |
| 作用     | 定位启动前后端用的 node                                                  |
| 当前值   | 优先 PATH，兜底 `%ProgramFiles%\nodejs\node.exe` / `C:\` / `D:\`         |
| 覆盖方式 | ❌ 硬编码兜底（靠 PATH 优先命中）                                        |
| 移植动作 | 确保新机 node 在 PATH 且满足 `engines`（见 `DEP-02`）                    |
| 失败症状 | 最终回退字符串 `"node"` 找不到 → 前后端都起不来                          |

### 12.3 端口类（PORT）

#### `PORT-01` MySQL 端口 3306

| 字段     | 内容                                                                     |
| -------- | ------------------------------------------------------------------------ |
| 位置     | `server/db.js:6`、`scripts/start-all.py:41`、`stop-all.py:122`          |
| 作用     | 数据库连接端口 + 启停脚本的端口探测 / 强杀目标                          |
| 当前值   | `3306`                                                                   |
| 覆盖方式 | 部分：`DB_PORT` 可改 db.js（`.env`）；**启停脚本里写死**                 |
| 移植动作 | 改端口需同时改 3 处；默认建议保留 3306                                  |
| 失败症状 | 端口不一致 → 后端连不上库；`stop-all.py` 强杀占 3306 的其它进程（有害） |

#### `PORT-02` 后端端口 3000

| 字段     | 内容                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | `server/index.js:38`（`SERVER_PORT`）、`vite.config.js:243`（代理 target）、`start-all.py:39`、`stop-all.py:61`、`restart-backend.py:42` |
| 作用     | Express 监听 + Vite `/api` 代理目标 + 健康检查地址                                                                                       |
| 当前值   | `3000`                                                                                                                                   |
| 覆盖方式 | 部分：`SERVER_PORT` 可改后端；**代理 target 与脚本写死**                                                                                 |
| 移植动作 | 改端口须同步 `vite.config.js:243` 的 target，否则前端 `/api` 全 404                                                                      |
| 失败症状 | 代理指向旧端口 → 前端请求 500/404；健康检查失败                                                                                          |

#### `PORT-03` 前端端口 5173

| 字段     | 内容                                                                         |
| -------- | ---------------------------------------------------------------------------- |
| 位置     | `vite.config.js:240`、`start-all.py:40,357`、`stop-all.py:60`；`devNoCache()` 在 `vite.config.js:184-213` |
| 作用     | Vite 监听（`0.0.0.0`，LAN 可达）+ 浏览器打开地址；`devNoCache()` 对所有响应强制 `no-store` 并给入口 HTML 注入 `?v=<启动时间戳>`，防 `/mobile-preview` 加载到旧 CSS/JS |
| 当前值   | `5173`；响应头 `Cache-Control: no-store, must-revalidate` / `Pragma: no-cache` / `Expires: 0`；入口 `?v=Date.now()` |
| 覆盖方式 | ❌ 硬编码，需改多处                                                          |
| 移植动作 | 改端口须同步浏览器 URL、停止脚本；LAN 访问需防火墙放行（见 §1）              |
| 失败症状 | 浏览器打开旧端口无响应；`/mobile-preview` 顶栏竖排、图标撑满 = 浏览器残留旧缓存，重启 Vite 5173（必要时清 `node_modules/.vite`）后按新版本号回源 |

#### `PORT-04` PDF 服务端口 5057

| 字段     | 内容                                                                                                                              |
| -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | `server/pdf_service.py:105,460`、`src/utils/pdfService.js:3`、`start-all.py:42`、`stop-all.py:62`、`restart-pdf.py:48` |
| 作用     | FastAPI PDF / 集中视图图片服务（仅 `127.0.0.1`）+ 前端直连地址                                                                 |
| 当前值   | `5057`                                                                                                                            |
| 覆盖方式 | ❌ 全硬编码；前端那处还需**重新构建**（见 `FE-01`）                                                                               |
| 移植动作 | 改端口要改 5 处；一般保持默认，确保 5057 未被占用                                                                                 |
| 失败症状 | PDF 按钮红灯「服务未启动」；PDF / 集中视图图片导出无反应                                                                       |

### 12.4 环境变量类（ENV）

#### `ENV-01` 数据库连接五项

| 字段     | 内容                                                                                   |
| -------- | -------------------------------------------------------------------------------------- |
| 位置     | `server/db.js:5-9`（`DB_HOST`/`DB_PORT`/`DB_USER`/`DB_PASSWORD`/`DB_NAME`）            |
| 作用     | MySQL 连接池参数；Python 脚本不读此处                                                  |
| 当前值   | `localhost` / `3306` / `root` / 空（实际密码在 `.env`） / `language_learning`          |
| 覆盖方式 | ✅ 全部 env（`.env` 由 `server/index.js:3` 的 `dotenv/config` 加载）                   |
| 移植动作 | 新建项目根 `.env`，按新机 MySQL 填写（示例见 §7.1 / 迁移文档）                         |
| 失败症状 | 密码错 → 后端所有 DB 接口 500；`.env` 丢失 → 静默用空密码 root，报「连不上但不知为何」 |

#### `ENV-02` 后端端口 `SERVER_PORT`

| 字段     | 内容                                                           |
| -------- | -------------------------------------------------------------- |
| 位置     | `server/index.js:38` `process.env.SERVER_PORT \|\| 3000`       |
| 作用     | 覆盖后端监听端口（见 `PORT-02`）                               |
| 当前值   | 未设（用 3000）                                                |
| 覆盖方式 | ✅ env                                                         |
| 移植动作 | 若改端口，`.env` 写 `SERVER_PORT`，同时改 `vite.config.js:243` |
| 失败症状 | 只改 env 不改代理 → 前端不通                                   |

#### `ENV-03` Python 路径两项

| 字段     | 内容                                     |
| -------- | ---------------------------------------- |
| 位置     | `server/index.js:1065`（`PYTHON_HOME`）   |
| 作用     | 覆盖 `PATH-01`                           |
| 当前值   | 未设（用硬编码默认值）                   |
| 覆盖方式 | ✅ env                                   |
| 移植动作 | 推荐在 `.env` 设这个值，避免改源码       |
| 失败症状 | 未设且默认值指向旧机 → 见 `PATH-01` 症状 |

#### `ENV-04` 前端 API 基址 `VITE_API_BASE_URL`

| 字段     | 内容                                                                    |
| -------- | ----------------------------------------------------------------------- |
| 位置     | `src/api/index.js:1-2` `import.meta.env?.VITE_API_BASE_URL \|\| '/api'` |
| 作用     | 前端 API 请求的基址                                                     |
| 当前值   | `/api`（同源，走 Vite 代理）                                            |
| 覆盖方式 | ✅ 但为**构建期**变量（`import.meta.env`）                              |
| 移植动作 | 默认同源无需改；独立部署后端时设该值并**重新构建**                      |
| 失败症状 | 指错基址 → 所有 API 404                                                 |

#### `ENV-05` 编辑器置前开关 `VITE_FOCUS_EDITOR`

| 字段     | 内容                                          |
| -------- | --------------------------------------------- |
| 位置     | `vite.config.js:118`                          |
| 作用     | 是否启用 `focus_editor.py` 窗口置前           |
| 当前值   | 未设（默认关闭）                              |
| 覆盖方式 | ✅ env（`=1` 开启）                           |
| 移植动作 | 需要置前功能且新机装了 pywin32 时设 `=1`      |
| 失败症状 | 未装 pywin32 时设了也静默失效（脚本 exit(3)） |

#### `ENV-06` `LOCALAPPDATA`

| 字段     | 内容                                                   |
| -------- | ------------------------------------------------------ |
| 位置     | `vite.config.js:24` `process.env.LOCALAPPDATA \|\| ''` |
| 作用     | 定位用户级 VS Code / CodeBuddy 安装目录（见 `EXE-01`） |
| 当前值   | 系统提供                                               |
| 覆盖方式 | ✅ 系统环境变量（一般不用手动改）                      |
| 移植动作 | 无需改；新机用户目录自动不同                           |
| 失败症状 | 缺失时少一组候选路径，靠 `where code` 兜底             |

#### `ENV-08` `ProgramFiles`

| 字段     | 内容                                               |
| -------- | -------------------------------------------------- |
| 位置     | `scripts/start-all.py:55`、`restart-backend.py:56` |
| 作用     | node.exe 兜底路径的基准                            |
| 当前值   | 系统提供，回退 `C:\Program Files`                  |
| 覆盖方式 | ✅ 系统环境变量                                    |
| 移植动作 | 无需改                                             |
| 失败症状 | 见 `PATH-13`                                       |

#### `ENV-09` 编码变量 `PYTHONUTF8` / `PYTHONIOENCODING`

| 字段     | 内容                                                                              |
| -------- | --------------------------------------------------------------------------------- |
| 位置     | 两个 `.bat:46/50` 设 `PYTHONUTF8=1`；`server/index.js:1200` 向 TTS 子进程注入两者 |
| 作用     | 保证 Python 子进程 stdout/stderr 用 UTF-8，避免中文乱码                           |
| 当前值   | `1` / `utf-8`（仅 TTS 子进程由 Node 注入）                                        |
| 覆盖方式 | ✅ env（但 PDF 服务等其它 Python 进程未被 Node 注入，靠 bat 或系统环境）          |
| 移植动作 | GBK locale 新机上建议系统级设 `PYTHONUTF8=1`                                      |
| 失败症状 | 中文日志乱码或 `UnicodeEncodeError`（见 `LOC-01`~`03`）                           |

#### `ENV-10` 手机 APK 工程目录 `MOBILE_APK_DIR` 与 JDK `ANDROID_JBR`

| 字段     | 内容                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | `server/index.js` `POST /api/mobile/build-apk` 的 `APK_DIR = process.env.MOBILE_APK_DIR \|\| 'D:\AndroidSdk\LanguageLearningAPK'`、`ANDROID_JBR = process.env.ANDROID_JBR \|\| 'D:\Program Files\Android\Android Studio\jbr'` |
| 作用     | 桌面预览页「同步到 APK」时定位 APK 工程与编译用 JDK（见 `FILE-10`、`DEP-04`）                                                          |
| 当前值   | `MOBILE_APK_DIR` 未设（用默认值）；`ANDROID_JBR` 未设（用默认值）                                                                         |
| 覆盖方式 | ✅ env（可写进 `.env`）                                                                                                                   |
| 移植动作 | 新机 Android Studio 工程或 JBR 路径不同则在 `.env` 设这两个值，无需改源码                                                               |
| 失败症状 | 点「同步到 APK」报「未找到 APK 工程目录」或 `gradlew` 报 `JAVA_HOME is not set` → 检查这两个变量                                        |

#### `ENV-11` 本地 AI（Ollama）四项 `OLLAMA_BASE_URL` / `OLLAMA_MODEL` / `OLLAMA_KEEP_ALIVE` / `OLLAMA_NUM_CTX`

| 字段     | 内容                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | `server/ai.js:6-9` `process.env.OLLAMA_BASE_URL \|\| 'http://127.0.0.1:11434'`、`process.env.OLLAMA_MODEL \|\| 'qwen3:14b'`、`process.env.OLLAMA_KEEP_ALIVE \|\| '1h'`；`server/ai.js:17-20` `ALLOWED_NUM_CTX = [8192, 16384]` 与 `DEFAULT_NUM_CTX` 读 `process.env.OLLAMA_NUM_CTX`；`.env` 同名四项由 `server/index.js:3` 的 `dotenv/config` 加载 |
| 作用     | 指定本地 AI 代理转发的 Ollama 地址、默认模型、请求级模型保活时长（`keep_alive`，覆盖 Ollama 默认 5 分钟卸载）与默认上下文档位（`num_ctx`，同时决定单次输出上限：8K 档普通 2048 / 思考 4096，16K 档普通 4096 / 思考 8192） |
| 当前值   | `.env`：`OLLAMA_BASE_URL=http://127.0.0.1:11434`、`OLLAMA_MODEL=qwen3:14b`（原 `qwen3-14b-writer:latest` 已停用，可按需切回）、`OLLAMA_KEEP_ALIVE=1h`、`OLLAMA_NUM_CTX=8192`；另设了同名用户环境变量 `OLLAMA_KEEP_ALIVE=1h`（Ollama 全局保活，重启 Ollama 后生效） |
| 覆盖方式 | ✅ 全部 env（改 `.env` 后执行 `scripts/restart-backend.py`）；请求级 `keep_alive` 优先于 Ollama 环境变量；本地聊天界面「输出」8K / 16K 切换通过请求体 `numCtx` 覆盖 `OLLAMA_NUM_CTX`（仅接受 `8192` / `16384`）                                                                                                                 |
| 移植动作 | 新机装 Ollama 后一般无需改；模型名不同或 Ollama 端口不同则在 `.env` 改这两项；需要调整保活时长改 `OLLAMA_KEEP_ALIVE`（如 `30m` / `2h` / `0` 立即卸载 / `-1` 常驻）；需要改默认输出档位改 `OLLAMA_NUM_CTX`（仅 `8192` / `16384`，16K 输出上限更高但更吃显存、16GB 下可能卸载到 CPU） |
| 失败症状 | Ollama 未启动 → 卡片提示「本地模型服务未连接，请确认 Ollama 已启动」；模型名不存在 → 503「未找到模型 xxx，请先执行 ollama create / pull」；闲置几分钟后首次提问明显变慢 → 保活过短或未生效（`ollama ps` 的 `UNTIL` 很快到期）；切 16K 后明显变慢 / 显存吃紧 → `ollama ps` 中 `CONTEXT` 为 16384 且出现 CPU 占比，可切回 8K；回答比预期短 → 确认已选 16K 且未达 `num_predict` 上限 |

### 12.5 文件 / 目录类（FILE）

#### `FILE-01` MySQL 数据目录 `mysql-data/`

| 字段     | 内容                                                                                         |
| -------- | -------------------------------------------------------------------------------------------- |
| 位置     | `scripts/start-all.py:228-229` 注释；`docs/migrate-to-new-pc.md:264-273` 的 `my.ini datadir` |
| 作用     | 数据库实际数据文件，设计为随项目走                                                           |
| 当前值   | `<项目根>\mysql-data`（已 gitignore）                                                        |
| 覆盖方式 | ❌ 由 `my.ini` 的 `datadir` 决定                                                             |
| 移植动作 | 拷目录 + 改 my.ini datadir + **`icacls` 给 `NT AUTHORITY\NetworkService` 写权限**            |
| 失败症状 | 无 ACL → MySQL 以服务账号启动失败；datadir 指错 → 数据「消失」                               |

#### `FILE-02` 数据库备份 `db/language_learning.sql`

| 字段     | 内容                                                            |
| -------- | --------------------------------------------------------------- |
| 位置     | `db/language_learning.sql:1-5`（dump 8.0.46 / utf8mb4）         |
| 作用     | Git 跟踪的数据备份；新机可导入恢复                              |
| 当前值   | 约 308 KB                                                       |
| 覆盖方式 | 文件本身（用 `mysqldump` 重新生成）                             |
| 移植动作 | 用 Git 同步；新库导入后需 `/api/init` 或重启后端补列（见 §8.8） |
| 失败症状 | 未导入 / 未补列 → 表不存在或缺 `marks`/`type` 列 → 接口报错     |

#### `FILE-03` `.env` 配置文件

| 字段     | 内容                                                          |
| -------- | ------------------------------------------------------------- |
| 位置     | 项目根 `.env`（`server/index.js:3` 加载）；当前磁盘**不存在** |
| 作用     | 集中存 DB 连接、Python 路径、端口覆盖                         |
| 当前值   | 无（需自行新建；示例见 `docs/MySQL连接配置说明.md:34-46`）    |
| 覆盖方式 | 文件本身                                                      |
| 移植动作 | 新机新建并填写；已 gitignore，不会随仓库过去                  |
| 失败症状 | 见 `ENV-01`                                                   |

#### `FILE-04` 日志目录 `logs/`

| 字段     | 内容                                                                                     |
| -------- | ---------------------------------------------------------------------------------------- |
| 位置     | `scripts/start-all.py:156-178` `launch()`；`scripts/bat/start-all.bat`、`stop-all.bat` 重定向 |
| 作用     | 本地后端 / 前端 / 启停脚本输出日志                                                        |
| 当前值   | `<项目根>\logs`；`.log` 运行时生成；无公网部署状态文件                                   |
| 覆盖方式 | 无（固定项目根下）                                                                       |
| 移植动作 | 无需改；排查本地启动问题时看这里                                                         |
| 失败症状 | 无日志时先确认是否绕过 bat 直接跑 .py（此时无重定向）                                    |

#### `FILE-05` `__pycache__/` / `*.pyc`

| 字段     | 内容                                                  |
| -------- | ----------------------------------------------------- |
| 位置     | Python 运行时生成；`.gitignore:54-56` 忽略            |
| 作用     | 字节码缓存                                            |
| 当前值   | 当前磁盘未发现                                        |
| 覆盖方式 | 无                                                    |
| 移植动作 | 不随项目拷；跨机 Python 版本不同可能需删旧缓存        |
| 失败症状 | 极少数情况因旧 pyc 与新源码不符导致行为异常，删除即可 |

#### `FILE-06` PDF / PNG 字体（隐式依赖）

| 字段     | 内容                                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------------- |
| 位置     | 中文：`server/pdf_export.py:56`、`notes_pdf_export.py:96` `"cjk_font": "STSong-Light"`（内置 CID，**不嵌入字形**）；IPA / 粗体：`server/favorites_png_export.py:69-91` `TTFont` 注册 `C:\Windows\Fonts\arial.ttf` / `arialbd.ttf`（或 DejaVuSans / -Bold） |
| 作用     | 中文 PDF 排版 + 集中视图 PNG 批注卡片的 IPA 音标渲染                                                                        |
| 当前值   | `STSong-Light` + 系统 Arial（PNG 专用；注册失败回退 Helvetica）                                                             |
| 覆盖方式 | ❌ 需改代码换字体或改字体候选路径                                                                                           |
| 移植动作 | 确认新机 PDF 阅读器有中文字形，并有 Arial / DejaVuSans；缺字时改嵌入 TTF（见 §10.3）                                        |
| 失败症状 | 中文空白或方框（tofu）；PNG 批注音标变黑框（Arial / DejaVuSans 都不存在时）                                                 |

#### `FILE-08` Git 配置 `.git/config`

| 字段     | 内容                                                                            |
| -------- | ------------------------------------------------------------------------------- |
| 位置     | `.git/config:8-10` SSH origin、`:18-20` 本地 Git 身份                           |
| 作用     | 版本推送与提交身份                                                              |
| 当前值   | `git@github.com:lsp-hubb/language-learning.git`；身份 `language-learning-local` |
| 覆盖方式 | `git remote set-url` / `git config user.*`                                      |
| 移植动作 | 新机配 GitHub SSH key + 放通出站 22；按新机网络决定 SSH/HTTPS（见 `NET-05`）    |
| 失败症状 | `git pull/push` 认证失败或超时                                                  |

#### `FILE-09` 导出文件目录（PDF / 图片 / 视频 / 字幕）

| 字段     | 内容                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | `server/pdf_service.py:109` `EXPORT_IMAGE_DIR = r"D:\EdgeDownload\外刊内容导出"`；`:194-199` `_write_export_file()`、`:160` `_save_images_to_dir()`、`:337-357` `/api/save-export-file` 写盘 |
| 作用     | 所有导出产物统一落盘：PDF（`save:true`）、逐页 PNG（每次先清 `NN_*.png` 再写）、前端上传的视频 MP4 与 SRT / ASS / LRC / VTT 字幕（同名覆盖）；不再走 Edge 下载 |
| 当前值   | `D:\EdgeDownload\外刊内容导出`（目录不存在时由后端自动创建）                                                                       |
| 覆盖方式 | ❌ 需改代码常量 `EXPORT_IMAGE_DIR`（未走环境变量 / `.env`）                                                                             |
| 移植动作 | 新机若无 D 盘或想换目录，改常量；确认启动 PDF 服务的账号对该目录有写权限；前端目录文案（`NotePanel.vue:13,269`、`PdfExportButton.vue:171-172`、`VideoDemoPage.vue:106,190`）同步改 |
| 失败症状 | 导出报「落盘失败 / 保存文件失败」（权限 / 路径不存在 / 盘符不对）；图片目录混入旧页 → 检查 `NN_` 前缀清理逻辑；文件名缺字符 → 检查 `_safe_export_name()` 非法字符集合 |

#### `FILE-10` 手机 APK 工程与本地同步数据目录

| 字段     | 内容                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | `D:\AndroidSdk\LanguageLearningAPK`（Android Studio 工程，不在项目 Git 内）；`app/src/main/AndroidManifest.xml` 权限 `INTERNET` / `CAMERA` / `WAKE_LOCK`（`:6-8`，息屏朗读持 `PARTIAL_WAKE_LOCK` 必需）、`android:usesCleartextTraffic="true"`；`local.properties` `sdk.dir=D:\AndroidSdk`；H5 产物 `mobile/dist/` → `app/src/main/assets/mobile/`；开发期热更新目录 `filesDir/mobile`（优先级高于 `assets/mobile`，`MainActivity.kt:95` `clearDevMobileOnUpgrade()` 在版本号变化时自动清空，避免手动装新版 APK 后仍跑旧 H5；`Bridge.requestUploadScan()`/:467 与 `Bridge.postJson()`/:540 供回传扫码与上传，见 `NET-07`）；`server/index.js:483,493,532` `APK_DIR` / `bumpApkVersion()` / `app.post('/api/mobile/build-apk')` 读写 `app/build.gradle.kts`；手机同步数据落 `filesDir/sync/`（`bundle.json` + 勾选「同步音频」时才有的 `audio.json`）；应用图标源 `D:\MyFiles\APPavatar.png`（1536×1536）→ 缩放生成 `res/mipmap-*/ic_launcher.png` / `ic_launcher_round.png`（mipmap-mdpi 48 / hdpi 72 / xhdpi 96 / xxhdpi 144 / xxxhdpi 192，圆形版做圆形裁切，已移除 `mipmap-anydpi-v26/ic_launcher*.xml` 的 adaptive-icon 覆盖） |
| 作用     | 手机端独立离线阅读 APK：扫码下载同步包解压到 App 私有目录，WebView 加载内置 H5 同源读取；桌面「同步到 APK」时自动递增版本号                                                  |
| 当前值   | `compileSdk 37` / `minSdk 24` / `targetSdk 37` / Java 11；`versionCode = 18` / `versionName = "1.0.10"`（每次点「同步到 APK」自动 +1，三段 20 进制上限 `19.19.19`，对齐 `build_mobile_apk.py`）；`assembleDebug` 产物 `app/build/outputs/apk/debug/app-debug.apk`（约 8 MB，不含同步数据）；桌面图标 `android:icon=@mipmap/ic_launcher`、圆形 `android:roundIcon=@mipmap/ic_launcher_round`（Manifest `:14,16`） |
| 覆盖方式 | 无（路径随 Android Studio 工程位置；SDK 路径在 `local.properties`；版本号由「同步到 APK」自动递增，也可手改 `app/build.gradle.kts`）                                                                     |
| 移植动作 | 换机后把 APK 工程目录一并复制，确认 `local.properties` 的 `sdk.dir` 指向新机 SDK；更新 H5 走 `npm run build:mobile` → 拷 `mobile/dist/` 到 `assets/mobile/` → 重编 APK，确认 `app/build.gradle.kts` 存在且可写 |
| 失败症状 | `gradlew` 找不到 SDK / `JAVA_HOME`；「同步到 APK」报「未找到 versionCode / versionName」或「版本号已到上限」= `app/build.gradle.kts` 缺失/格式不符/版本溢出；手机页「未找到本地 bundle.json」= 未扫码同步或 `filesDir/sync/` 解压失败；Android 9+ 明文 HTTP 失败 = Manifest 缺 `usesCleartextTraffic="true"`；点朗读直接闪退 = Manifest 缺 `WAKE_LOCK` 权限导致 `acquire()` 抛 `SecurityException`（已补权限 + 原生 try/catch 兜底）；手动装新版 APK 后新功能点了完全没反应 / 仍无声 = 手机残留旧 `filesDir/mobile` 热更新 H5 优先于 `assets/mobile`（升级时已自动清理，必要时 `run-as com.example.languagelearningapk rm -rf files/mobile` 后重装） |

#### `FILE-11` MySQL 积木音频表 `tts_audio_blocks`

| 字段     | 内容                                                                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | `server/index.js:220` `ensureBlocksTable()`、`server/index.js:1909` `POST /api/tts/blocks`；表结构 `db/language_learning.sql`（`tts_audio_blocks`）；实际数据落 `FILE-01` 的 `mysql-data/` 表空间；前端消费 `src/views/NumberListening.vue:28-49` `loadBlocks()` |
| 作用     | 数字听力 A/B/C 类固定积木音频（数字 + 26 个字母，mp3 二进制 `MEDIUMBLOB` + `words` JSON）持久化在 MySQL，按 `readTtsKey(text,voice,rate)` 主键寻址；首次下载入库后任意随机题本地拼接播放，不再重新合成；不受文章段落缓存清理影响 |
| 当前值   | 238 个固定积木（`0–99`、整百 1–9、整千 1–99、`thousand`/`million`/`billion`/`trillion`、26 个字母 `A–Z`），三音色各自独立；`POST /api/tts/blocks` 每批 ≤30 段、后端合成每批 ≤20 段，超时 120s                                  |
| 覆盖方式 | 无（数据库表内数据）；`DELETE FROM tts_audio_blocks` 或导入旧 SQL 备份会清空，下次进训练页自动重新合成入库                                                                                           |
| 移植动作 | 随 `mysql-data/`（或 `db/language_learning.sql` + 首轮重新合成）迁移；新机需启动后端执行 `ensureBlocksTable()` / `/api/init` 建表，并放通 Edge TTS 外网（`NET-04`）                                       |
| 失败症状 | 表不存在 → `/api/tts/blocks` 报 `Table 'language_learning.tts_audio_blocks' doesn't exist`（重启后端或 `POST /api/init` 幂等建表）；积木加载失败 → 面板提示「积木音频加载失败」，点「开始训练」重试；首次约 30–60s 合成属正常，之后 DB 命中秒开                    |

### 12.6 进程 / 命令类（PROC）

#### `PROC-01` `start-all.py` 启动顺序

| 字段     | 内容                                                             |
| -------- | ---------------------------------------------------------------- |
| 位置     | `scripts/start-all.py:4-10,39-42,225-371`                        |
| 作用     | 依次拉 MySQL(3306)→后端(3000)→前端(5173)→PDF(5057)，已监听则跳过 |
| 当前值   | 端口常量见 §12.3；`DETACHED_PROCESS` 脱离终端                    |
| 覆盖方式 | 无（改端口即改 §12.3 各接口）                                    |
| 移植动作 | 跑一次验证四个端口都 UP；注意「跳过 = 不重载代码」               |
| 失败症状 | 改了代码却没生效（因端口已监听被跳过）→ 用 `restart-*.py`        |

#### `PROC-02` `stop-all.py` 停止顺序

| 字段     | 内容                                                          |
| -------- | ------------------------------------------------------------- |
| 位置     | `scripts/stop-all.py:4-5,58-125`                              |
| 作用     | 依次停 5173→3000→5057→MySQL                                   |
| 当前值   | 端口见 `:60-62`；MySQL 走 `net stop` 或强杀 3306              |
| 覆盖方式 | 无                                                            |
| 移植动作 | 非管理员停 MySQL 会失败；若 3306 被别的软件占用会误杀（谨慎） |
| 失败症状 | MySQL 停不掉（服务账号 / 权限）；误杀外部数据库               |

#### `PROC-03` `restart-backend.py`

| 字段     | 内容                                                                   |
| -------- | ---------------------------------------------------------------------- |
| 位置     | `scripts/restart-backend.py:247-290`                                   |
| 作用     | 校验监听者必须 `node.exe` → 杀 → 等释放 → 重启 → 健康检查 → 校验新 PID |
| 当前值   | 端口 3000，健康检查 `/api/health`                                      |
| 覆盖方式 | 无                                                                     |
| 移植动作 | 改完 `server/index.js` 用它；新机确认 `tasklist`/`netstat` 可用        |
| 失败症状 | 监听者非 node.exe 时拒绝重启；命令被安全软件禁用时全失效               |

#### `PROC-04` `restart-pdf.py`

| 字段     | 内容                                                                       |
| -------- | -------------------------------------------------------------------------- |
| 位置     | `scripts/restart-pdf.py:16-20,311-364`                                     |
| 作用     | 杀 python.exe 主进程 + uvicorn 子进程树 → 重启 → `/health` 要求 ok:true    |
| 当前值   | 端口 5057                                                                  |
| 覆盖方式 | 无                                                                         |
| 移植动作 | 新机若为 Win11/Server2022，`wmic` 被移除会导致取父进程失败（见 `PROC-06`） |
| 失败症状 | 无法重启 PDF 服务；新旧 PID 有交集时脚本 exit(1)                           |

#### `PROC-05` bat 自隐藏机制

| 字段     | 内容                                                                       |
| -------- | -------------------------------------------------------------------------- |
| 位置     | `scripts/bat/start-all.bat:32-38`、`stop-all.bat:36-42`                    |
| 作用     | 写 `%TEMP%\ll_run_hidden.vbs`，用 `wscript //nologo` 重启自身隐藏 cmd 黑窗 |
| 当前值   | 固定临时文件名 `ll_run_hidden.vbs`                                         |
| 覆盖方式 | 无                                                                         |
| 移植动作 | 确认新机未禁用脚本宿主（wscript/cscript）                                  |
| 失败症状 | 禁用脚本宿主时双击失败或弹黑窗；同名残留 vbs 可能执行旧内容                |

#### `PROC-06` Windows 内置命令依赖

| 字段     | 内容                                                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | 各脚本的 `netstat -ano`（`start-all.py:101-103` 等）、`taskkill /PID ... /F`、`sc query`、`net start/stop`、`tasklist`、`wmic`（`restart-pdf.py:135`） |
| 作用     | 端口探测、进程查杀、服务查询                                                                                                                           |
| 当前值   | 依赖 PATH 中的系统命令                                                                                                                                 |
| 覆盖方式 | 无                                                                                                                                                     |
| 移植动作 | **重点**：Win11/Server2022 的 `wmic` 已移除，需改写 `parent_of()`                                                                                      |
| 失败症状 | 命令不可用 → 服务探测 / 停止全失效；`restart-pdf.py` 保守拒绝 kill                                                                                     |

#### `PROC-07` 浏览器打开

| 字段     | 内容                                                                             |
| -------- | -------------------------------------------------------------------------------- |
| 位置     | `scripts/start-all.py:356-371` `os.startfile(...)` → 回退 `webbrowser.open(...)` |
| 作用     | 服务就绪后打开前端页面                                                           |
| 当前值   | `http://localhost:5173/`                                                         |
| 覆盖方式 | 间接：随 `PORT-03`                                                               |
| 移植动作 | 确认新机默认浏览器关联正常                                                       |
| 失败症状 | `os.startfile` 是 Windows 专有；关联异常时打开错误程序或无反应                   |

#### `PROC-08` MySQL 服务名

| 字段     | 内容                                                                       |
| -------- | -------------------------------------------------------------------------- |
| 位置     | `scripts/start-all.py:66-86`、`stop-all.py:25-44` `detect_mysql_service()` |
| 作用     | 定位 MySQL Windows 服务名                                                  |
| 当前值   | 优先 `MySQL80`，探测 `sc query ... findstr "MySQL"`，兜底 `MySQL80`        |
| 覆盖方式 | ❌ 自动探测 + 兜底                                                         |
| 移植动作 | 新机服务名不同且探测受限时走 `mysqld` 直接拉起分支                         |
| 失败症状 | 服务名错 → `net start` 失败；但会回退直接拉起 mysqld                       |

### 12.7 EXE / 编辑器类（EXE）

#### `EXE-01` 编辑器 EXE 探测

| 字段     | 内容                                                                             |
| -------- | -------------------------------------------------------------------------------- |
| 位置     | `vite.config.js:11-56` `resolveEditorExe()`，候选 `:26-31`                       |
| 作用     | 组件检查器「打开到编辑器」取真正 `.exe`（非 `code.cmd`）避免弹黑窗               |
| 当前值   | VS Code（D:/C: 安装 + `%LOCALAPPDATA%`）、CodeBuddy 多个候选 + `where code` 反推 |
| 覆盖方式 | ❌ 硬编码候选列表                                                                |
| 移植动作 | 新机编辑器在其它位置 / 换 Cursor 时，把新路径加进候选（靠 `where` 兜底）         |
| 失败症状 | 全部落空返回 `not-found` → 跳转可能弹 cmd 黑窗                                   |

#### `EXE-02` 无黑窗打开编辑器插件

| 字段     | 内容                                                                               |
| -------- | ---------------------------------------------------------------------------------- |
| 位置     | `vite.config.js:127-176` `no-window-open-in-editor()`                              |
| 作用     | 拦截 `/__open-in-editor`，`spawn(editorExe, ..., {windowsHide:true})` 绕开 cmd.exe |
| 当前值   | 插件注册顺序最前；devtools `launchEditor: editorExe \|\| 'code'`                   |
| 覆盖方式 | 无（依赖 `EXE-01` 的结果）                                                         |
| 移植动作 | 无需单独改；确认 `EXE-01` 能解析到 exe                                             |
| 失败症状 | 编辑器 EXE 未找到时降级为 `code`，可能弹黑窗                                       |

#### `EXE-03` `focus_editor.py` 窗口置前

| 字段     | 内容                                                                     |
| -------- | ------------------------------------------------------------------------ |
| 位置     | `scripts/focus_editor.py:1-25,205-210`；调用在 `vite.config.js:166-171`  |
| 作用     | 用 pywin32 + ctypes 找编辑器窗口并置前                                   |
| 当前值   | 默认进程名 `Code.exe`，超时 8s；由 `VITE_FOCUS_EDITOR=1` 开启            |
| 覆盖方式 | CLI `--process` 参数（默认 Code.exe 写死在 `:207`）                      |
| 移植动作 | 换成别的编辑器时改 `:207` 默认值或传 `--process`；装 pywin32             |
| 失败症状 | 缺 pywin32 → exit(3) 静默；进程名不匹配 → 找不到窗口；RDP 断开取不到窗口 |

### 12.8 前端本地类（FE）

#### `FE-01` PDF 服务直连地址

| 字段     | 内容                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------ |
| 位置     | `src/utils/pdfService.js:3` `export const PDF_SERVICE_URL = 'http://127.0.0.1:5057'`；消费 `PdfExportButton.vue:15,150,153-170`、`NotePanel.vue:420,1145` |
| 作用     | 前端直连 PDF / 集中视图图片下载服务（不经 Vite 代理；PDF 返回二进制流，图片下载返回 JSON）           |
| 当前值   | `http://127.0.0.1:5057`                                                                                |
| 覆盖方式 | ❌ **硬编码 + 构建期产物**，改后必须 `npm run build`                                                   |
| 移植动作 | 改 `PORT-04` 时同步此处并重新构建；LAN 设备用不了 PDF / 集中视图图片导出（仅 127.0.0.1）              |
| 失败症状 | 地址错 → PDF 按钮红灯 / 集中视图图片导出报错「请先运行 scripts/start-all.py」                         |

#### `FE-02` 浏览器下载（Blob / ZIP）

| 字段     | 内容                                                                         |
| -------- | ---------------------------------------------------------------------------- |
| 位置     | 仅 `src/utils/folderBundle.js` `exportBundleZip()`（PDF / 图片 / 视频 / 字幕均已改后端落盘） |
| 作用     | 文件夹包导出：主包 + 可选边车由 JSZip 打成 `.llfolder.zip` → `Blob` → `createObjectURL` → 动态 `<a download>.click()` |
| 当前值   | `.llfolder.zip`，1s 后 revoke；ZIP 总大小 ≤ 500 MB                            |
| 覆盖方式 | 无（纯前端）                                                                 |
| 移植动作 | 新机 `npm install` 需包含 `jszip`                                            |
| 失败症状 | 下载无反应时检查浏览器下载权限；缺 jszip 报模块找不到                         |

#### `FE-03` localStorage 键（20 个）

| 字段     | 内容                                                                                                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | 见 §6.5 全量表（`sidePanelState`/`lastPage`/`lastFolderId`/`fontSize`/`readerScroll:*`/`noteMarkedView`/`noteScroll:*`/`_manual_word_card_pos`/`read-aloud-voice`/`wordLookupSettings`/`wordAutoPronounce`/`videoDemoFontSize`/`videoDemoBurnSubtitles`/`videoDemoBurnVocabPanel`/`readSubtitleEnabled`/`readSubtitlePos`/`autoRedLineEnabled`/`number-listening-stats`/`number-listening-prefs`/`localChatConversations`/`aiExplainConversations`） |
| 作用     | 浏览器本地状态（重启恢复、面板偏好、滚动位置等）                                                                                                                    |
| 当前值   | 存于浏览器 profile，随浏览器走不随项目走                                                                                                                            |
| 覆盖方式 | 无（浏览器本地）                                                                                                                                                    |
| 移植动作 | 无需迁移；新机等于全新状态（正常）                                                                                                                                  |
| 失败症状 | 无（最多状态不恢复）                                                                                                                                                |

#### `FE-04` 上传 / ZIP 解包 / beacon 兜底

| 字段     | 内容                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------ |
| 位置     | `FolderImportDialog.vue`（主包拖拽 / ZIP 分支）、`src/utils/folderBundle.js`（`readBundleFile` / `readBundleZipFile` / `readAudioSidecarFile`）、`src/api/index.js:87-110,200-217` |
| 作用     | 文件夹包 / ZIP 上传预检（JSZip 自动解包） + 页面关闭时 `sendBeacon` 兜底投递笔迹                       |
| 当前值   | `MAX_BUNDLE_BYTES=500MB`（主包 / 边车 / ZIP 统一），导入超时 120s                                       |
| 覆盖方式 | 无                                                                                                     |
| 移植动作 | 新机 `npm install` 需包含 `jszip`                                                                      |
| 失败症状 | 超限文件被前端预检拒绝；非法 ZIP 提示解包失败；beacon 失败回退 `fetch keepalive`                       |

#### `FE-05` 查词后自动发音开关

| 字段     | 内容                                                                                                                                            |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | `src/composables/useWordTts.js:6-18`（模块级 `autoPronounce` 与读写）、`src/components/ArticleToolbar.vue:107-120`（顶部工具栏「工具」抽屉面板内的喇叭按钮，原左侧工具条按钮已移入）      |
| 作用     | 自动查词与手动查词共用 `autoPlayAudio()` 入口，一个开关统一控制查词结果是否自动发音；不影响手动点音标播放                                       |
| 当前值   | `localStorage.wordAutoPronounce`，缺省 `false`（首次无键按关闭处理，之后恢复上次状态）                                                         |
| 覆盖方式 | 无（仅顶部工具栏「工具」抽屉面板内按钮；浏览器本地）                                                                                                              |
| 移植动作 | 无需迁移，新机默认关闭                                                                                                                          |
| 失败症状 | 开关状态不恢复；关闭后查词不再自动出声，但音标区手动播放仍可用                                                                                  |

> `FE-06`（浏览器剪贴板图片写入 / 集中图片预览）已随预览功能一并移除，ID 不再复用；集中图片改由后端落盘，见 `FILE-09`。

#### `FE-07` 前端生成文件回传落盘（视频 / 字幕）

| 字段     | 内容                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | `src/utils/pdfService.js:7-20` `saveExportFile(name, blob)`；消费 `src/views/VideoDemoPage.vue:254-277,347-348`；后端 `server/pdf_service.py:337-357` `POST /api/save-export-file` |
| 作用     | 纯前端生成的 MP4 / 字幕 Blob 不触发浏览器下载，直接以原始字节 POST 到 5057 落盘（PDF 另走 `export-pdf` 的 `save:true`，不经过这里）        |
| 当前值   | `POST {PDF_SERVICE_URL}/api/save-export-file?name=<encodeURIComponent(文件名)>`，`Content-Type: application/octet-stream`，响应 `{ok,dir,file,bytes}`；同名覆盖 |
| 覆盖方式 | 无（走 `FE-01` 的固定地址）；文件名由后端 `_safe_export_name()` 清洗，防目录逃逸                                                        |
| 移植动作 | 换 PDF 端口 / 目录时同步 `FE-01`、`FILE-09`；跨域需保证 5057 CORS 允许 `application/octet-stream` 预检（当前 `allow_headers=["*"]`）      |
| 失败症状 | 保存按钮报「保存文件失败」：先查 5057 是否启动 / 目录写权限；预检被拦说明 CORS 头不全；大视频上传失败注意浏览器内存与超时              |

#### `FE-08` 手机端 H5 本地数据与本机偏好

| 字段     | 内容                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | `mobile/src/data.js` `IDB_NAME`（`:17`）、`openBaselineDb()`/:57（`cachedDb`/`cachedDbPromise` 复用 IndexedDB 连接，`onversionchange` 自动关闭，避免全段音频检查并发开关连接）、`resetLocalCache()`/:518（关闭缓存连接）、`bundleSignature()`/:52、`getAudio()`/:107、`putAudio()`/:113、`syncAudioStore()`/:235、`mergeFolderSnapshot()`/:249、`mergeArticleSnapshot()`/:352、`resolveSnapshot()`/:421（无 `audio.json` 时跳过 `syncAudioStore()` 保留已缓存音频）、`loadBundle()`、`setPreviewSource()`（`/data/bundle.json`，`/data/audio.json` 仅新包且有音频时读）；`mobile/src/edgeTtsToken.js` `generateSecMsGecV2()` / `EDGE_TTS_GEC_VERSION`（移植自 Python `edge_tts/drm.py` v2 CS64+改版 SHA256，无需密钥）；`mobile/src/edgeTtsClient.js` `downloadArticleAudio()`/:140（6 路并发合成、onActive 回报在途段下标）、`getArticleAudioStatus()`/:114（逐段就绪状态）、`isArticleAudioReady()`/:103、`synthOnce()`/:75（20s 超时）、`window.__ttsSynthCb()`/:63（对象/JSON 字符串兼容）；`mobile/src/lookup.js` `lookupWord()` / `fetchSuggestions()` / `window.__youdaoCb()`；手机端组件化结构（24 个组件 + 18 个 composable + 5 个区域样式，单文件 ≤ 231 行）：`mobile/src/App.vue`（96 行，仅 view 路由、全局 APK 回调 `window.__onMobileBack` / `__onMobilePlaybackTick` / `__mobileUploadReady` / `registerLowMemoryHandler()`/:31、`watch(view)`/:28 与 `bindPrefPersistence()`/:32）；`mobile/src/composables/state.js` 共享响应式状态（`appEl`/:78、`noteSheetEl`/:82、`readerScrollEl`/:80、`lookupTool`/:50、`lookupToolPos`/:111、`LOOKUP_TOOL_POS_KEY`/:8、`audioReady`/:63、`ttsDownloading`/:64、`ttsCancel`/:65、`ttsProgress`/:66、`toastMsg`/:75、`FONT_OPTIONS`/:12、`LAST_ARTICLE_KEY`/:4、`MOBILE_FONT_SIZE_KEY`/:5、`MOBILE_FONT_KEY`/:6、`NOTE_MODE_KEY`/:7）；`composables/prefs.js` `bindPrefPersistence()`/:6；`composables/toast.js` `showToast()`/:5；`composables/wordCard.js` `openWordCard()`/:21（`keepNoteSheet` 为真时保留底下笔记卡片弹层）、`doWordLookup()`/:34、`playWordPronunciation()`/:81（经 `@shared/wordTts.js` 直连有道 dictvoice）、`stopWordPronunciation()`/:75、`closeWordCard()`/:88；`composables/lookupTool.js` `startLookupDrag()` 等拖拽与 `onLookupToolClick()`/:64、`resetLookupToolPos()`/:78；`composables/selection.js` `SELECTION_SETTLE_MS`/:10（900ms）、`HOLD_SELECT_MS`/:11、`HOLD_RELEASE_FALLBACK_MS`/:12、`SWIPE_MIN_DX`/:13、`swipeBlocked`/:29、`isLookupSelectionAllowed()`/:38、`scheduleReaderSelection()`/:43、`commitReaderSelection()`/:54、`selectionInsideNoteSheet()`/:64、`hideLookupTool()`/:71、`anyOverlayOpen()`/:76、`switchReaderTab()`/:83、`MARKED_VIEWS`/:9、`onReaderSelection()`/:99、`onReaderTouchStart()`/:121、`onReaderTouchEnd()`/:140、`onReaderMouseDown()`/:166、`onReaderMouseUp()`/:172、`bindSelectionListeners()`/:186、`unbindSelectionListeners()`/:197；`composables/audioPrefetch.js` `PREFETCH_LIMIT_BYTES`/:5（30 MB）、`clearAudioPrefetch()`/:11、`getCachedAudio()`/:21、`setCachedAudio()`/:26、`prefetchArticleAudio()`/:43、`syncPrefetchWindow()`/:78；`composables/audioPlayback.js` `stopReading()`/:51、`playParagraph()`/:93（循环整篇，末段后回第一段；缺音频段自动跳过）、`onNativePlaybackTick()`/:146（息屏补切下一段）、`toggleReading()`/:155、`prevParagraph()`/:171、`nextParagraph()`/:172、`prevSentence()`/:199、`nextSentence()`/:200、`locateReading()`/:203、`registerLowMemoryHandler()`/:218（`window.__onMobileLowMemory`）、`disposeAudioPlayback()`/:227；`composables/audioHighlight.js` `stopWordHighlight()`/:7、`startWordHighlight()`/:17、`setLocatedWords()`/:22、`updateWordHighlight()`/:65（50ms `setInterval` + 最后一个已开始词，逐词高亮与双语字幕）、`setHighlightAudio()`/:95；`composables/audioState.js` `playbackState`/:3；`composables/audioDownload.js` `refreshAudioReady()`/:14、`refreshAudioStatus()`/:17、`openAudioPanel()`/:37、`closeAudioPanel()`/:41、`readyPct`/:46、`pendingPct`/:48、`audioItemStatus()`/:50（在途段标橙）、`downloadPct`/:55、`formatAudioSize()`/:57、`downloadCurrentAudio()`/:65（并发下载，切文章/退出阅读页自动取消）、`stopCurrentAudioDownload()`/:102；`composables/readerAnnotations.js` `annIndex`/:12、`redIndex`/:13、`articleAnnotations`/:14、`articleStrokes`/:17、`notes`/:20、`englishSegs()`/:23、`noteSignature()`/:28、`effectiveFavorites`/:32、`effectiveMarks`/:37、`readParagraphs`/:42、`paragraphs`/:43、`paragraphIsNumbered`/:46、`markedPanel`/:48、`annotationColumns`/:61（双栏列优先切分）、`annotClasses()`/:67 / `bodyAnnotStyle()`/:69（正文纯黄底 `#fff593`，红线由 SVG 覆盖层统一绘制，对齐桌面 ArticleReader）、`annotStyle()`/:75（笔记卡片 / 批注双栏红底叠黄底，对齐桌面 NotePanel）、`noteAnchors`/:85、`favoriteAnchors`/:100（收藏句 `.favorite-bold` 加粗）、`segsOf()`/:113；`composables/redOverlay.js` `renderedRedLines`/:76、`redTextLineGeoms()`/:39（按行 top 归组返回全部视觉行）、`refreshRedOverlay()`/:110、`bindRedResizeObserver()`/:125、`disposeRedOverlay()`/:134 与布局变化 watch/:140；`composables/readerNotes.js` `noteCardsWithVocab()`/:10、`markedNoteCards`/:22、`activeMarkedNote`/:23、`openMarkedCard()`/:26、`persistArticleEdits()`/:31、`isNoteFavorited()`/:39、`toggleNoteFavorite()`/:45、`toggleVocabMark()`/:64、`onVocabItemTap()`/:74、`onNoteSheetTouchStart()`/:98、`onNoteSheetTouchEnd()`/:106、`onNoteSheetAnnotClick()`/:123、`NOTE_EN_DOUBLE_TAP_MS`/:121、`onNoteEnClick()`/:139、`copyMarkedNoteEnglish()`/:155、`toggleNoteMode()`/:182、`onSegClick()`/:186、`disposeReaderContent()`/:199；`composables/navigation.js` `openFolder()`/:17、`folderArticles`/:25、`folderName`/:31、`openFolderDrawer()`/:36、`openArticle()`/:48、`backHome()`/:69、`goBack()`/:77（`window.__onMobileBack`，系统返回键/左上角返回按钮统一分级返回；查词卡叠在笔记卡片上时先关查词卡）、`requestSync()`/:103；`composables/readerScroll.js` `readerScrollKey`/:4、`onReaderScroll()`/:7、`applyReaderScroll()`/:17；`composables/home.js` `folders`/:8、`articles`/:12、`favoriteIds`/:16、`breadcrumbs`/:17、`searchResults`/:24、`articleWordCount()`/:47、`saveFolderScroll()`/:55、`onHomeListScroll()`/:59、`applyFolderScroll()`/:64；`composables/upload.js` `requestUploadScan()`/:12、`handleMobileUploadReady()`/:17（H5 15s 兜底超时）；`components/` 21 个界面组件：`WelcomeView.vue`、`HomeView.vue`、`ReaderView.vue`、`ReaderTopbar.vue`、`ReaderBody.vue`、`RedLineOverlay.vue`、`MarkedPanel.vue`、`PlayerBar.vue`、`SubtitleBar.vue`、`BottomNav.vue`、`LookupTool.vue`、`NoteModal.vue`、`NoteSheet.vue`、`LookupCard.vue`、`FolderDrawer.vue`、`AudioStatusPanel.vue`、`SettingsDrawer.vue`、`NumberListening.vue`、`NumberQuestion.vue`、`NumberSetup.vue`、`NumberKeypad.vue`；`styles/` 5 个区域样式由 `style.css` 按原顺序 @import 汇总：`base.css`（`.welcome-state`/:19、`.ui-toast`/:62）、`home.css`、`reader.css`（`.reader-scroll`/:1、`.redline-overlay`/:3、`.marked-tabs`/:95、`.annot-columns`/:111、`.annot-fold`/:116、`.lookup-tool`/:195，`z-index: 2000` 高于全部弹层与 Toast，`touch-action: none` + 事件 `.stop` 不干扰正文/笔记卡片选词）、`overlays.css`（`.word-sheet-modal`/:33，`z-index: 1010` 叠在笔记卡片之上且不收起该卡片）、`panels.css`（`.dl-audio-btn.ready`/:112、`.audio-status-card`/:117）；数字听力组件链 `components/NumberListening.vue`（81 行）→ `composables/useNumberRound.js`（偏好、出题、判分、分级返回、物理键盘）→ `useNumberAudio.js`（自动起播/2s 循环/暂停）/ `useNumberKeypad.js`（前端自定义键盘与千分位）/ `useBlockAudio.js`（PCM 裁静音 + 1.5x 保调拼接 + `buildWavUrl()`/:106、`prepareAudioBlocks()`/:153）；未导入引导页 `.welcome-state` 用 `mobile/src/assets/app-icon.png`；`src/utils/selectionText.js:14` `expandedSelectionRange()` / `:94` `applyExpandedSelection()` / `:83` `getExpandedSelectionText()`（手机端与网页复用同一套选区补全：仅边界落在单词内部才按空白或连字符/破折号 `- – —` 补全到词首/词尾并裁首尾标点；手机端只调 `getExpandedSelectionText()` 只读取词保留原生选择柄，网页 `onMouseUp` 另调 `applyExpandedSelection()` 扩展真实选区；经 `@shared` 复用）、`NOTE_MODE_KEY` / `noteMode` / `MOBILE_FONT_SIZE_KEY` / `MOBILE_FONT_KEY` / `subtitleEnabled` / `LAST_ARTICLE_KEY` / `readerScrollKey`，未导入引导页 `.welcome-state` 用 `mobile/src/assets/app-icon.png`；APK `MainActivity.kt` `toastSyncSummary()`/:156（无音频包显示「未含音频」）、`startScanOrSync()`/:172（指定 `ScanCaptureActivity`）、`showProgressDialog()`/:254 / `updateProgress()`/:266、`unpackAtomically()`/:346（`audio.json` 可选）、`onBackPressed()`/:383、`readingWakeLock`/:63、`readingFocusRequest`/:64、`updateReadingKeepAlive()`/:394、`onDestroy()`/:453、`Bridge.removeAudioFile()`/:485、`Bridge.setReadingActive()`/:492、`Bridge.fetchYoudao()`/:503、`Bridge.synthEdgeTts()`/:581、`Bridge.requestUploadScan()`/:467、`Bridge.postJson()`/:540（OkHttp WebSocket 代发 Edge TTS，解析音频帧与 WordBoundary 回调 `window.__ttsSynthCb`），`activity_main.xml` 仅全屏普通 `WebView`（无 `syncBar`；保留安卓原生选词工具栏、原生选区高亮与拖动选择柄——不再禁用原生工具栏：覆写 `startActionMode` 返回 `null` 或清空菜单都会导致 WebView 判定 ActionMode 启动失败并立即清除选区，表现为「选中后马上取消」；改由 H5 的 `.lookup-tool` 常驻可拖拽从交互上避开原生工具栏）、`dialog_sync_progress.xml` 为原生同步进度弹窗、`ScanCaptureActivity.kt` + `ScanViewfinderView.kt` + `activity_scan.xml` / `scan_viewfinder_layout.xml` 为居中正方形扫码界面；桌面 `src/views/MobilePreview.vue`（`/mobile-preview`，`loadPreview()`/:46 始终带 `audio=1` 保证朗读预览） |
| 作用     | 手机 APK 内 WebView 通过 WebViewAssetLoader 同源读取 `/data/bundle.json`（约 4 MB，全量），用包签名判断有无新同步：签名未变则直接读 IndexedDB 分层数据（不碰 194 MB 的 audio.json）；有新包且有 audio.json 才按 key 拆进 IndexedDB（无音频包跳过 `syncAudioStore()`、保留 IndexedDB 已缓存音频）、单文件夹同步时按文件夹粒度合并、单篇文章同步时按 `mergeArticleSnapshot()` 仅替换该篇及其附属数据，处理后调 `NativeBridge.removeAudioFile()` 删磁盘音频副本避免双份；朗读 `getAudio(key)` 按段取，**从头点击朗读即按段落顺序循环整篇**（末段播完回第一段，缺音频段自动跳过），**息屏也能持续续播**：H5 `setNativeReadingActive()` 调 `NativeBridge.setReadingActive(true/false)`，APK 持 `PARTIAL_WAKE_LOCK`（需 Manifest `WAKE_LOCK` 权限；CPU 唤醒、屏幕可熄）+ `AudioManager` 音频焦点（O+ 用 `AudioFocusRequest`，以下 `requestAudioFocus`），停止 / 暂停 / `onDestroy()` 时释放；逐词高亮由 50ms `setInterval` 驱动（息屏时 rAF 会暂停），`audio.onended` 继续领下一段；`startAudioPlayback()` 在起播同步栈内即申请保活（不等 `play()` Promise），`handleAudioEnded()` 不依赖 `isPlaying`；息屏后系统/厂商省电策略仍可能冻结 WebView 的 `onended` 与 JS 定时器，故 APK `scheduleReadingTick()` 以原生 `Handler` 每 1.5s `evaluateJavascript` 调 `window.__onMobilePlaybackTick()`，若检测到当前段已播完则补切下一段（`playParagraph()` 取模保证末段后回第一段全文循环）；同时 `ReadingForegroundService.kt:22`（`mediaPlayback` 前台服务 + `MediaSession` + 常驻「正在朗读」通知，Manifest 需 `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_MEDIA_PLAYBACK`、`POST_NOTIFICATIONS`）把进程提升到前台优先级，防止息屏后系统/厂商省电策略冻结 WebView JS；播放对齐网页 `useReadAloud.play()`——每次新建 `Audio(blobUrl)` 并绑定 `onerror` 提示（避免安卓 WebView 复用同一 `Audio` 反复改 `src`/`revokeObjectURL` 后无声），播放失败弹 Toast 不再静默；**整篇音频内存预热随用即读（超 30 MB 自动降级）**：`openArticle()` 调 `prefetchArticleAudio()` 先只估算本篇音频总字节（不驻留 base64），不超过 `PREFETCH_LIMIT_BYTES`（30 MB）时把全部段落音频从 IndexedDB 读成 blob URL 常驻 `audioPrefetch`（只存 `key`/`blobUrl`/`words`，不保留 base64 原串；首段优先、每 4 段让出主线程），`playParagraph()` 同步命中缓存直接 `new Audio(blobUrl).play()`，换段不再读 IndexedDB；超过 30 MB 时 `cache.rolling = true` 降级为「当前段前后各 1 段」滚动窗口，播放中 `syncPrefetchWindow()` 释放窗口外 blob 并补齐窗口内缺失段；退出阅读页（`watch(view)` 覆盖返回键与首页按钮）/ 切换文章 / 在线补齐音频 / 卸载时 `clearAudioPrefetch()` 一次性 `revokeObjectURL` 释放（`releaseAudioPlayer()` 不再 revoke 缓存 URL），原生 `onTrimMemory(TRIM_MEMORY_RUNNING_LOW)` / `onLowMemory()` 调 `window.__onMobileLowMemory()` 停播并释放预热缓存；切文章或退出阅读页同时置 `ttsCancel.value = true` 取消在途在线合成；首次点朗读仍在点击同步栈内先调 `NativeBridge.prepareAudioFocus()`（APK 幂等申请音频焦点，不持 WakeLock），`startAudioPlayback()` 带 4s `playWatchdog` 未 settle 时重建 `Audio` 重试一次、再超时弹「音频启动超时」并停止；IndexedDB 由 `openBaselineDb()` 复用单一连接（`onversionchange` 关闭、`resetLocalCache()` 显式关闭），避免全段音频检查并发开关连接；**除同步包外，手机端可按文章在线并发合成音频**：阅读页右上角常驻 `.dl-audio-btn` 打开音频准备情况面板（`showAudioPanel` / `getArticleAudioStatus()` 逐段查询就绪状态、进度条、逐段明细，下载中在途段经 `onActive` 以橙色 `#faad14` 标「准备中」，面板查询只读不触发合成），面板内「下载音频」触发 `downloadCurrentAudio()` → `downloadArticleAudio()` 以 6 路并发（`TTS_CONCURRENCY`）经 `NativeBridge.synthEdgeTts()` 由 APK OkHttp WebSocket 代发微软 Edge TTS 公开接口（Andrew 单音色，token 由 `edgeTtsToken.js` 生成 v2 `Sec-MS-GEC`，不需密钥），`putAudio()` 按同一 `readTtsKey` 写回 IndexedDB `audio` store，已缓存段跳过、下载中可按「停止下载」中止，未下载时点朗读提示先下载；长按选中正文英文经 `NativeBridge.fetchYoudao()` 由 APK 代发有道查词（英/美音标点音标直连有道 dictvoice 发音（对齐网页）、释义/原型词/联想词，底部卡片，输入时联想词出现收起下方释义，需手机联网），查词无条件执行；底部「笔记」按钮改为正文点句笔记开关（`noteMode`），开关打开后点正文句子（含红线/无批注片段，由 `noteAnchors` 定位到笔记卡片）弹出对应笔记卡片，关闭时点有批注文字仍弹批注详情；底部笔记卡片弹层支持左右滑动切换上一篇 / 下一篇（`switchMarkedNote()`，沿用 `SWIPE_MIN_DX`，到头停住，`touch-action: pan-y` 保留纵向滚动）；弹层内英文行 / 中文行同样支持长按选中查词（`.note-en`/`.note-zh` 设 `user-select: text`，`isLookupSelectionAllowed()` 放行 `noteSheetEl`，`.lookup-tool` `z-index` 提到 1100 盖在弹层之上，选区存在时不弹批注详情、不切卡片）；从笔记卡片里查词时**不关闭该页面**——查词卡 `.word-sheet-modal`（`z-index: 1010`）直接叠在本页显示、底下笔记卡片保留可见，关闭查词卡或按返回键即回到该笔记卡片；英文行**双击直接复制整条英文行**（`onNoteEnClick()` 320ms 双击判定，`navigator.clipboard.writeText` 优先、`execCommand('copy')` 兜底并 Toast 提示，单击批注详情延后到双击窗口之后以免误弹），长按/拖动选词完整走查词条（`getExpandedSelectionText()` 取完整多词选区，不再被长按菜单抢占成首个词）。笔记卡片弹层顶部新增收藏星标按钮（`.note-fav-btn`，☆ / ★ 金色 `#f5b50a` 对齐网页 `.fav-star`），点按按网页 `{english, chinese, vocabItems}` 内容拷贝口径收藏 / 取消收藏；词汇条**双击**切换重点标记（`.vocab-item.marked` 红 `#ff1f1f` 加粗，对齐网页 `.vocab-marked`；单击 / 长按仍留给选词查词），收藏与重点均叠加到「收藏」页与正文收藏句加粗，保存在 IndexedDB `edits` 增量 store；首页右上角扫码图标（回传入口，与扫码同步同款图标）或设置抽屉「回传收藏与重点到电脑」扫码（或扫电脑端「手机回传」二维码）后，仅按单篇 / 单文件夹范围把 `edits` 经 `NativeBridge.postJson()` 回传电脑增量合并（详见 `NET-07`）。桌面预览页工具栏可选同步文件夹（默认 `2026-11-28`，可选全量），解 `/api/mobile/sync`（带 `?folderId=` 与 `audio=1`，始终含音频）注入同源数据并挂载 `mobile/src/App.vue`（不读写 IndexedDB，查词走同源 `/api/lookup`）；阅读偏好与上次阅读文章/滚动位置存本机 localStorage（不随同步包走） |
| 当前值   | `/data/bundle.json`（每次启动读）+ `/data/audio.json`（仅新包且勾选同步音频时存在，处理后由 APK 删除；无音频包缺省）；IndexedDB 库 `llsync-baseline` v3，四 store：`meta`（key `current`，存包签名）、`bundle`（key `current`，存合并基线）、`audio`（keyPath `key`，存 `{key, audio, words}`）、`edits`（keyPath `articleId`，存手机本机增量 `{favoriteAdd, favoriteDel, marks}`，与同步包基线叠加显示、不被新包覆盖，可按单篇 / 单文件夹回传电脑，成功后增量并入基线并清空对应 `edits`）；localStorage 键 `mobileFontSize`、`mobileFontFamily`（`f1`~`f8`）、`readSubtitleEnabled`、`lastArticleId`、`readerScroll:<articleId>`、`folderScroll:<folderId>`（文件夹页滚动位置，150ms 防抖 + 切文件夹时立即落地，进入/返回该文件夹时恢复）、`mobileNoteMode`（笔记模式开关，缺省 `0`，记住上次状态）、`mobileLookupToolPos`（常驻查词悬浮按钮拖拽坐标 `{left,top}`，相对 `.mobile-app`，缺省右下角）、`mobile-number-listening-prefs`（手机数字听力界面偏好 `{subByCategory, numberLength}`，与桌面 `number-listening-prefs` 独立；手机端不做统计、不写统计键）；Bridge 回调与接口 `window.__youdaoCb(callbackId, payload)`、`window.__ttsSynthCb(callbackId, {ok, audio, words})`（前端同时兼容对象与 JSON 字符串，非 JSON 文本作错误透传）、`NativeBridge.setReadingActive(active)`（朗读保活 WakeLock + 音频焦点）、`NativeBridge.prepareAudioFocus()`（点击朗读同步栈内预申请音频焦点）、`window.__onMobilePlaybackTick()`（APK 原生 Handler 每 1.5s 触发 H5 检查当前段是否播完并补切下一段）、`window.__onMobileLowMemory()`（APK `onTrimMemory`/`onLowMemory` 触发 H5 停播并释放预热音频）、`window.__onMobileBack()`（H5 返回布尔值表示是否消费系统返回，false 时原生 `super.onBackPressed()` 退出）、`NativeBridge.requestUploadScan()`（手机主动发起回传扫码）、`NativeBridge.postJson(url, body, callbackId)`（OkHttp 代发回传 POST JSON）、`window.__mobileUploadReady(url)`（APK 扫到回传二维码后交 H5 收集增量）、`window.__mobileUploadCb(callbackId, {ok, status, message, data})`（回传结果回调，见 `NET-07`）；桌面 `vite.config.js` 别名 `@shared` → `src/utils`、`@server` → `server`（供 `mobile/src/lookup.js` 复用 `server/youdaoParser.js`、`server/wordPrototypes.js` 纯函数） |
| 覆盖方式 | 无（由 APK 原生壳 `filesDir/sync/` 与 `assets/mobile/` 映射决定）；改 UI 按职责改 `mobile/src/components/` 下对应组件与 `composables/` 下对应逻辑、样式改 `mobile/src/styles/` 区域文件（由 `style.css` 汇总，选择器仍限定 `.mobile-app`）；`mobile/src/App.vue` 只做 view 路由与全局 APK 回调；手机数字听力独立页在 `mobile/src/components/NumberListening.vue`（首页 topbar `🔢` 按钮进入，localStorage 键见「当前值」；题目输入由前端自定义键盘提供：数字 3×4 板（含 `+000`/`清`/`⌫`）与字母 QWERTY 三行板（含 `⌫`）+「判分 ↵」按钮，答案区改为不可聚焦展示元素（无 `<input>`），彻底不拉起系统输入法；物理键盘由全局 `keydown` 接管；输入长度与答案一致（按字段格式归一、忽略千分位逗号）时自动判分，答错清空重来、答对自动进下一题；手机端不做统计；APK 内走 `NativeBridge.synthEdgeTts()`，桌面预览 / 浏览器无 Bridge 时改走后端 `/api/tts/blocks`） |
| 移植动作 | 桌面改完点「同步到 APK」或手动 `npm run build:mobile` → 拷 `mobile/dist/` 到 `app/src/main/assets/mobile/` → 重编译 APK（`ENV-10`）；同步包路径、`removeAudioFile()` / `fetchYoudao()` / `synthEdgeTts()` 由 `MainActivity.kt` 固定；手机查词需放通外网 `dict.youdao.com:443`（见 `NET-01`/`NET-02`），按文章在线合成音频需放通外网 `speech.platform.bing.com:443` WebSocket 且装含 `synthEdgeTts` Bridge 的新版 APK（见 `NET-04`） |
| 失败症状 | 手机页显示未导入引导页（「还没有导入学习资料」+ 扫码按钮，底层错误「未找到本地 bundle.json，请先扫码同步」）= 尚未同步或解压失败；「同步数据不完整，请重新扫码同步」= 曾同步过音频且磁盘 audio.json 已删但 IndexedDB 被清空，勾选同步音频重扫即可（无音频包不会再报此错）；查词卡「词典服务连接失败」= 手机未联网或有道不可达（不影响阅读）；「音频下载失败」= 手机未联网 / `speech.platform.bing.com:443` 不可达 / APK 未含 `synthEdgeTts` Bridge（提示「当前 APP 不支持在线合成，请升级 APK」）/ 微软鉴权或回调失败（单段失败不中断其余段，面板汇总失败段数，重试自动跳过已缓存段）；预览页「加载同步包失败」= 后端未启动；字号/字幕每次重置 = WebView 清了数据或换了虚拟源域名；「回传范围无效，仅支持单篇或单文件夹」= 扫了全量同步码（回传不支持全量）；「当前 APK 不支持回传」= APK 未含 `requestUploadScan` / `postJson` Bridge；「扫码方向不一致」= 手机扫码入口与电脑弹窗所选方向冲突，按提示切换（`NET-07`）；「回传失败：请检查同一 WiFi 与 5173 端口」/「回传超时（15s）」= 不同 WiFi / 防火墙拦 5173 / 后端未重启 / 回传超过 15s（`NET-07`）；「在线合成超时（20s）」= 单段 TTS 超过 20s（`NET-04`）；「系统内存紧张，已释放音频缓存」= 原生低内存回调已触发清理；「音频启动超时，请重试或重新下载音频」= Android WebView 首次 `audio.play()` Promise 挂起且重建 `Audio` 重试仍失败 |

> 边界：手机页面（`mobile/src/`）与桌面网页（`src/`）是两套独立界面/代码/构建/localStorage，仅共用纯逻辑 `src/utils/noteParse.js`、`src/utils/articleSort.js`、`src/utils/numberListening.js`；预览页挂的是手机页面而非桌面网页，详见 `MOBILE_SHARE.md §0`。

#### `FE-09` 数字听力训练统计本地存储

| 字段     | 内容                                                                                                                                                                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | `src/views/NumberListening.vue:22,288,303` `STATS_KEY = 'number-listening-stats'`（`loadStats` / `saveStats`）、`src/api/index.js:261` `fetchTtsBlocks()`；入口 `src/components/FileExplorer.vue:331`（新标签打开）、路由 `src/router/index.js:32`；题库 `src/utils/numberListening.js`                    |
| 作用     | 数字听力训练页累计正确率与分类统计持久化在浏览器本地（不设错题本）；每轮 20 题音频开练前一次性加载：A/B/C 类固定积木经 `POST /api/tts/blocks` 入库 MySQL（`FILE-11`），本地解码 PCM 保调加速 1.5x、裁掉首尾静音后按样本拼成单一 WAV 播放（消除积木间停顿）；切音色自动重加载 |
| 当前值   | `localStorage['number-listening-stats']` = `{total, correct, byCategory}`（旧 `wrong` 字段忽略且不再写入）；238 个固定积木（`AUDIO_BLOCKS`），每轮固定 20 题；无浏览器本地数据时按全新统计启动                                              |
| 覆盖方式 | 无（浏览器本地 + 页面内「清空统计」按钮）；换浏览器 / 清站点数据即丢失                                                                                                                                                                                      |
| 移植动作 | 无需迁移；新机等于全新训练记录（正常）；若改题目结构需兼容旧 `wrong` 条目（缺字段时页面跳过异常项）                                                                                                                                                             |
| 失败症状 | 统计不保存 / 累计正确率每次归零 = 浏览器禁用了 localStorage 或清了站点数据；音频报「音频生成失败」= 后端 3000 未启动或外网不可达（Edge TTS 见 `NET-04`），已缓存题面仍可正常播放                                                                                    |

#### `FE-10` 数字听力训练界面偏好本地存储

| 字段     | 内容                                                                                                                                                                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | `src/views/NumberListening.vue:23,308,322` `PREFS_KEY = 'number-listening-prefs'`（`loadPrefs` / `savePrefs`）；消费 `selectedSub`（`:648-658` 细分类型 chips，`normalizeSub()` 清理旧偏好残留）与 `numberLength`（`:660-670` 号码/字母长度滑块）                                                   |
| 作用     | 刷新页面后恢复上次选择的细分类型（按 A/B/C 分类分别记忆）与连续号码长度，与累计统计 `FE-09` 分离，点「清空统计」不会重置界面偏好                                                                                                                        |
| 当前值   | `localStorage['number-listening-prefs']` = `{subByCategory:{A:'all',B:'all',C:'all'}, numberLength:15}`；`numberLength` 限定 10–20（`NUMBER_LENGTH_MIN`/`MAX`），缺省 `all` / `15`，B/C 两类共用该长度                                                                      |
| 覆盖方式 | 无（浏览器本地 + 页面内切换即写入）；换浏览器 / 清站点数据即恢复默认                                                                                                                                                                                   |
| 移植动作 | 无需迁移；新机等于全新偏好（正常）                                                                                                                                                                                                                  |
| 失败症状 | 刷新后细分类型或号码长度回到默认 = 浏览器禁用了 localStorage 或清了站点数据；跨分类切换时细分类型恢复该分类上次选择                                                                                                                                    |

### 12.9 依赖 / 网络 / 编码类（DEP / NET / LOC）

#### `DEP-01` pip 依赖（无清单）

| 字段     | 内容                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | 项目内**无** `requirements.txt`；唯一说明 `docs/python-env.md:29-34`                                                                     |
| 作用     | PDF 服务 / 朗读 / 置前功能的 Python 包                                                                                                   |
| 当前值   | venv 内装了 fastapi 0.141.1 / pymupdf 1.28.2 / reportlab / edge_tts 7.3.1 / pywin32                                                      |
| 覆盖方式 | 装包（无版本锁）                                                                                                                         |
| 移植动作 | 新机 `python -m venv` + `pip install fastapi "uvicorn[standard]" PyMuPDF reportlab pywin32 edge-tts`（建议补 `requirements.txt` 锁版本） |
| 失败症状 | PDF `/health` ok:false 或导出 500；朗读每次 spawn 失败；置前静默失效                                                                     |

#### `DEP-02` npm 依赖与 Node 版本

| 字段     | 内容                                                                                               |
| -------- | -------------------------------------------------------------------------------------------------- |
| 位置     | `package.json:15-40`（依赖 + `engines.node ^20.19.0 \|\| >=22.12.0`；含 `katex`）；`node_modules` 已 gitignore |
| 作用     | 前端 + 后端运行依赖（含视频样片 `mediabunny`、文件夹包 ZIP `jszip`、数学公式渲染 `katex`，无外部 exe/端口）              |
| 当前值   | 本机已 `npm install`（含 `mediabunny` / `jszip` / `katex ^0.19.6`；`katex/dist/fonts` 字体随 Vite 构建产出到 `dist/assets`）                                                        |
| 覆盖方式 | 装包                                                                                               |
| 移植动作 | 新机先确认 Node 版本，再 `npm install`（旧 node_modules 含平台二进制，别直接拷）                   |
| 失败症状 | Node 版本不符 Vite 退出；缺依赖启动报模块找不到                                                    |

#### `DEP-03` pywin32

| 字段     | 内容                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------- |
| 位置     | `scripts/focus_editor.py:40-47` import win32gui 等；`vite.config.js:84-95` 实测 `import win32gui` |
| 作用     | 编辑器窗口置前 + `canRunFocus()` 探测                                                             |
| 当前值   | 装在旧 venv，含系统注册 DLL                                                                       |
| 覆盖方式 | 装包（新机必须重装，不能只拷文件）                                                                |
| 移植动作 | 新 venv 内 `pip install pywin32`                                                                  |
| 失败症状 | 置前功能静默失效（exit(3)）；`resolvePythonw()` 跳过该候选                                        |

#### `DEP-04` 手机同步相关依赖（qrcode / Android Gradle / JDK）

| 字段     | 内容                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 位置     | `package.json` `qrcode` / `jszip`；`vite.config.js` `@shared` → `src/utils`、`@server` → `server` 别名（`:193-198`）；`mobile/vite.config.js` `@shared` / `@server` 别名（`:14-19`）；`D:\AndroidSdk\LanguageLearningAPK\app\build.gradle.kts` 的 `androidx.webkit:webkit:1.14.0` / `okhttp:4.12.0` / `zxing-android-embedded:4.3.0` |
| 作用     | 电脑端二维码生成、桌面预览页解包同步包（JSZip）+ 解析 `mobile/src/data.js` / `lookup.js` 的 `@shared`、`@server` 引用 + 手机 APK 的 WebViewAssetLoader / 下载 / 扫码 |
| 当前值   | `npm install qrcode` 已装；Android 依赖经 `google()` + `mavenCentral()` 拉取；编译用 `JAVA_HOME=D:\Program Files\Android\Android Studio\jbr` |
| 覆盖方式 | 装包 / 改 `app/build.gradle.kts`；换机时 JDK 路径随 Android Studio 安装位置变（`ENV-10`）                                                |
| 移植动作 | `npm install` 自动带 `qrcode`/`jszip`；Android Studio 打开 `D:\AndroidSdk\LanguageLearningAPK` 自动 Sync Gradle；命令行编译需设 `JAVA_HOME` 指向本机 JBR |
| 失败症状 | 电脑端弹窗报「二维码生成失败」= 缺 qrcode；桌面/预览页报无法解析 `@shared/noteParse.js` 或 `@server/youdaoParser.js` = 缺别名；`gradlew` 报 `JAVA_HOME is not set` = 未设 JBR |

#### `NET-01` 有道查词

| 字段     | 内容                                                                        |
| -------- | --------------------------------------------------------------------------- |
| 位置     | `server/index.js:1085/1105`、`fetchYoudaoHtml()` `:909`（8s 超时 + 3 次重试）；手机端 `mobile/src/lookup.js` `RESULT_URL()` + `APK MainActivity.kt Bridge.fetchYoudao()` |
| 作用     | 单词释义查询（桌面后端抓 HTML；手机端经 APK Bridge 用 OkHttp 代发同一 URL 绕 CORS，复用 `server/youdaoParser.js` 解析） |
| 当前值   | `https://dict.youdao.com/result?word=...&lang=en`（桌面与手机一致，UA 均用桌面 UA，避免 Android UA 被 302 到移动版 `/m/result`） |
| 覆盖方式 | ❌ 硬编码（一般不动）                                                       |
| 移植动作 | 确保新机 DNS/代理/防火墙放通 443；手机查词需手机联网，与电脑是否开机无关；被拦截时等满 8s×3 才报错 |
| 失败症状 | 查词卡显示中文错误；明显卡顿；手机端无网络时提示「词典服务连接失败」       |

#### `NET-02` 有道联想词

| 字段     | 内容                                  |
| -------- | ------------------------------------- |
| 位置     | `server/index.js:956`（5s 超时）；手机端 `mobile/src/lookup.js` `SUGGEST_URL()` + `APK Bridge.fetchYoudao()` |
| 作用     | 手动查词卡联想词（手机端同样经 Bridge 代发） |
| 当前值   | `https://dict.youdao.com/suggest?num=5&ver=3.0&doctype=json&cache=false&le=en&q=...` |
| 覆盖方式 | ❌ 硬编码                             |
| 移植动作 | 放通网络                              |
| 失败症状 | 502 +「联想词服务暂时不可用」；手机端联想词失败时静默隐藏联想列表 |

#### `NET-03` 有道发音

| 字段     | 内容                                                                                 |
| -------- | ------------------------------------------------------------------------------------ |
| 位置     | `src/utils/wordTts.js:5-14`；旧兼容端点 `server/index.js:985,1005`                   |
| 作用     | 当前前端单词英 / 美发音浏览器直连播放；旧端点仅为旧客户端兼容                        |
| 当前值   | `https://dict.youdao.com/dictvoice?audio=...&type=1|2`                               |
| 覆盖方式 | ❌ 硬编码                                                                            |
| 移植动作 | 放通浏览器到该域名的 443；仅本地部署时同样需要外网访问该域名                         |
| 失败症状 | 发音无声；自动播放可能被浏览器策略拦截；`play().catch()` 静默失败（无提示）          |

#### `NET-04` Edge TTS（电脑端 + 手机端在线合成）

| 字段     | 内容                                                   |
| -------- | ------------------------------------------------------ |
| 位置     | 电脑端 `server/tts_synth.py:20,38-40,65-70`（端点在库内固定）；手机端 `mobile/src/edgeTtsClient.js` `WSS_BASE`/:9、`synthOnce()`/:75（20s 超时）+ `mobile/src/edgeTtsToken.js` `generateSecMsGecV2()` + `MainActivity.kt:808` `Bridge.synthEdgeTts()`（`TTS_TIMEOUT_MS`/:93、`onTrimMemory()`/:634） |
| 作用     | 逐段朗读在线合成（微软 WebSocket）；手机端按文章在线合成并缓存音频；原生严格校验 `wss://speech.platform.bing.com:443` 与精确路径（OkHttp 4 的 `HttpUrl` 只解析 http/https，须先把 `wss://` 规范为 `https://` 再校验，与 `Request.Builder.url()` 行为一致），20s 主动关闭挂起 WebSocket |
| 当前值   | `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1`，`Sec-MS-GEC` v2（CS64+改版 SHA256，无密钥）、`Sec-MS-GEC-Version=2-143.0.3650.75`；电脑端三音色 Andrew/Emma/Ryan，手机端仅 Andrew；手机端 H5 与原生均 20s 超时 |
| 覆盖方式 | ❌ 库内固定；手机端 token 算法与版本头在 `edgeTtsToken.js` 固定（微软改版时需同步升级） |
| 移植动作 | 放通 443 + WebSocket；电脑端装 `edge_tts`；手机端须装含 `synthEdgeTts` Bridge 的新版 APK（见 `FE-08`） |
| 失败症状 | 电脑端每段带 error、前端报「TTS 进程退出」；手机端「音频下载失败」= 未联网/端点不可达/微软改版导致 token 失效或 APK 未含 Bridge |

#### `NET-05` AI 站点与 Git 远端

| 字段     | 内容                                                                |
| -------- | ------------------------------------------------------------------- |
| 位置     | `src/App.vue:156-157` 两个 AI URL；`.git/config:8-10` SSH origin    |
| 作用     | 侧边栏 AI iframe + 版本推送                                         |
| 当前值   | 元宝 / 豆包；`git@github.com:...`                                   |
| 覆盖方式 | ❌ 硬编码                                                           |
| 移植动作 | AI 站点一般不动；Git 按新机网络选 SSH（22）/ HTTPS（443），见 §10.6 |
| 失败症状 | iframe 空白；`git pull/push` 认证失败或超时                         |

#### `NET-06` 手机局域网同步端点（LAN IP + llsync.zip）

| 字段     | 内容                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | `server/index.js` `MOBILE_SYNC_TOKEN`/:45、`isAllowedOrigin()`/:46、`requireMobileToken()`/:51、`app.get('/api/mobile/lan-info')`（`:301`，返回 `data.token`）、`app.get('/api/mobile/articles')`（`:330`）、`app.get('/api/mobile/sync')`（`:343`）、`app.post('/api/mobile/build-apk')`（`:556`）；`server/folderBundle.js` `buildExport()`（`:177`）/ `buildAudioSidecar()`（`:407`）；电脑端 `src/components/MobileSyncDialog.vue`（`syncToken`/:11、`direction`/:15、`scope`/:16、`syncUrl`/:38、`normalizeUploadScope()`/:62、`uploadSuccess`/:20、`pollUploadStatus()`/:140）、`src/views/MobilePreview.vue`（`loadPreview()`/:46 先取 token）；手机壳 `MainActivity.kt`（`scanMode`/:76、`isPrivateHost()`/:98、`parseSyncUrl()`/:109、`safeUi()`/:124、`syncForegroundService()`/:131、`onActivityResult()`/:285、`showScanDirectionMismatch()`/:314、`syncFrom()`/:382、`unpackAtomically()`/:451，`MAX_SYNC_ZIP_BYTES`/:92 = 1 GB）；手机 → 电脑回传见 `NET-07` |
| 作用     | 电脑端探测本机 LAN IPv4 生成二维码 `http://<LAN_IP>:5173/api/mobile/sync`（全量）或带 `?folderId=<id>`（单文件夹）或 `?articleId=<id>`（单篇文章），勾选「同步音频」时再追加 `audio=1`；`/api/mobile/articles` 返回全部未删文章 id/title/folderId，弹窗按 `store.currentFolderId`（与面包屑一致）过滤出当前文件夹内文章供选篇，不挑文件夹；手机 APK 扫码经 Vite 5173 代理下载对应范围同步包（folder-bundle v2 + 勾选时才有的 Andrew 单音色 audio.json），`unpackAtomically()` 允许缺省 audio.json，手机 H5 按 `source.folderId` / `source.articleId` 决定整包覆盖、按文件夹或按单篇借 IndexedDB 基线合并，无音频包保留已缓存音频；桌面预览页按所选文件夹（默认 `2026-11-28`，可选全量）始终带 `audio=1` 解包渲染并调 `build-apk` 一键重编译 APK |
| 当前值   | 后端仍监听 `127.0.0.1:3000`，手机经 `0.0.0.0:5173` 代理；二维码地址由 `location.port`（5173）+ `/api/mobile/lan-info` 返回的 IP 与进程级随机 `token`（24 字节 hex，后端重启即失效）拼出，所有二维码统一带 `token=`，当前文件夹（非根目录时）追加 `?folderId=<store.currentFolderId>`、当前文件夹内某篇追加 `?articleId=`，弹窗「同步音频」开关默认 `false`、勾选才追加 `audio=1`（`includeAudio` 决定 `buildExport(pool,folderId, includeAudio?[voice]:[], articleId)` 与是否打 `audio.json`；预览页始终带 `audio=1` 并先取 token）；CORS 仅放行私网 Origin，`/api/mobile/sync` 经 `requireMobileToken` 校验 Origin + token；手机壳 `parseSyncUrl()` 仅接受 `http` + 私网/本机 host + 精确路径 + 非空 token，下载与单 entry 解压均限 1 GB（`MAX_SYNC_ZIP_BYTES`）；响应头 `X-Sync-Audio` / `X-Sync-Scope` / `X-Sync-Folder-Id` / `X-Sync-Article-Id` / `X-Sync-Counts`；`build-apk` 路径见 `ENV-10` |
| 覆盖方式 | 无（端口随 `PORT-03`，APK/JDK 路径随 `ENV-10`）；改同步音色需改 `MOBILE_SYNC_VOICE` 与 `mobile/src/data.js` 的 `MOBILE_VOICE`                                                  |
| 移植动作 | 放行 5173 入站（`netsh`，见 §1）；手机与电脑同一 WiFi；换机后设 `MOBILE_APK_DIR`/`ANDROID_JBR`（`ENV-10`）；LAN IP 变化或后端重启后须在电脑端重新打开同步弹窗生成带新 token 的二维码；同步包超限调 `MainActivity.kt:92` `MAX_SYNC_ZIP_BYTES` |
| 失败症状 | 弹窗「未检测到局域网 IPv4」= 电脑未连网；手机「同步二维码已失效，请在电脑端重新生成」= 后端重启后扫了旧 token 二维码或跨站 Origin；「非法二维码地址」= 非私网 host / 路径不符 / 缺 token；「同步包超过 1 GB 上限」= 同步包过大；「同步失败」= 不同 WiFi / 防火墙未放行 5173 / 电脑服务未启动；手机朗读无声 = 未勾选「同步音频」或该段未在电脑 `.tts-cache` 缓存过；「同步到 APK」报 ENOENT/超时见 `ENV-10` |

#### `NET-07` 手机 → 电脑回传端点（单篇 / 单文件夹增量）

| 字段     | 内容                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | `server/index.js:399` `app.post('/api/mobile/upload-edits', requireMobileToken)`、`let lastMobileUpload`/:387、`app.get('/api/mobile/upload-status', requireMobileToken)`/:500（`requireMobileToken`/:51、`isAllowedOrigin`/:46）；`src/components/MobileSyncDialog.vue:11` `syncToken`、`:15` `direction`、`:20` `uploadSuccess`、`:38` `syncUrl` upload 分支、`:62` `normalizeUploadScope()`、`:140` `pollUploadStatus()`、`:156` `startUploadPoll()`；`mobile/src/composables/upload.js:17` `handleMobileUploadReady()`（H5 15s 兜底超时）、`window.__mobileUploadReady` / `window.__mobileUploadCb`；`mobile/src/data.js:145` `getAllArticleEdits()`、`:165` `collectFolderArticleIds()`、`:185` `applyUploadedEdits()`；手机壳 `MainActivity.kt` `scanMode`/:76、`:109` `parseSyncUrl()`、`:124` `safeUi()`、`:285` `onActivityResult()`、`:314` `showScanDirectionMismatch()`、`:765` `Bridge.postJson()`（`UPLOAD_TIMEOUT_MS`/:94 = 15s 总超时） |
| 作用     | 手机把本机 IndexedDB `edits`（收藏句子与重点词汇标记）回传电脑；二维码由电脑端「📱 同步到手机」弹窗切「手机回传」（方框内向下箭头；「同步到手机」为向上箭头）生成，仅 `scope=article&articleId=<id>` 或 `scope=folder&folderId=<id>`（单文件夹含子树，不支持全量）；手机扫码入口（`scanMode`）与二维码方向必须一致，冲突时弹「扫码方向不一致」提示且不执行任何同步/回传；服务端校验范围后在事务内逐篇 `FOR UPDATE` 按内容签名增量合并 `articles.note_favorites` / `articles.marks`，并把 `{updated, scope, count, at}` 记入 `lastMobileUpload`；成功后手机 H5 把增量并入本机基线并清空 `edits`，电脑端弹窗每 2s 轮询 `/api/mobile/upload-status` 显示「✓ 已收到手机回传」并刷新当前文件夹文章缓存 |
| 当前值   | `http://<LAN_IP>:5173/api/mobile/upload-edits?token=<MOBILE_SYNC_TOKEN>&scope=article&articleId=<id>` 或 `?token=...&scope=folder&folderId=<id>`；body `{scope, articleId?, folderId?, edits:[{articleId, favoriteAdd, favoriteDel, marks}]}`；`MOBILE_UPLOAD_MAX_ITEMS = 500`；手机经 Vite 5173 代理，原生 OkHttp POST JSON 避开 WebView mixed content，原生 `call.timeout()` 与 H5 兜底均为 15s；服务端 `requireMobileToken` 校验私网 Origin + token，原生 `parseSyncUrl()` 校验私网 host + 精确路径 + token；响应 `{status:'ok', data:{updated, scope, count, at}}`；状态查询 `GET /api/mobile/upload-status?token=<token>` 返回 `{status:'ok', data: lastMobileUpload}`（进程级内存，后端重启清空，无 token 403） |
| 覆盖方式 | 无（端口随 `PORT-03`，LAN IP 随 `NET-06`）；范围由二维码 URL 参数决定，服务端拒绝范围外文章 |
| 移植动作 | 与 `NET-06` 同网放行 5173 入站；换机无需改码；需装含 `requestUploadScan` / `postJson` Bridge 且做方向校验的新版 APK；后端重启后重新打开电脑端同步弹窗生成带新 token 的回传二维码 |
| 失败症状 | 手机弹「扫码方向不一致」= 手机「扫码同步」入口扫了「手机回传」码或「回传」入口扫了「同步到手机」码（按提示切换电脑标签或手机入口）；手机提示「回传范围无效，仅支持单篇或单文件夹」= 扫了全量或其它二维码；「同步二维码已失效，请在电脑端重新生成」/「非法回传地址或令牌已失效」= 后端重启后扫了旧二维码；「回传超时（15s）」= 网络不通或后端处理超时；「当前 APK 不支持回传」= APK 未含 `postJson` Bridge；「回传失败：请检查同一 WiFi 与 5173 端口」= 不同 WiFi / 防火墙 / 后端未启动或旧进程未重启；「回传内容超出所选范围」= 手机上报了二维码范围外的 `articleId`；电脑端未显示成功提示 = 未切到「手机回传」标签（仅该标签轮询）或后端重启清空了状态 |

#### `NET-08` 本地 AI 上游 Ollama（`127.0.0.1:11434`）

| 字段     | 内容                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 位置     | `server/ai.js` `GET /api/ai/status`（探测 `{OLLAMA_BASE_URL}/api/tags`，返回 `numCtx` 默认档位）、`POST /api/ai/chat`（转发 `{OLLAMA_BASE_URL}/api/chat`，`stream:true`、`think` 仅 chat 模式可按开关为 true（其它模式恒 false）、`num_ctx` 取请求 `numCtx` 合法值或 `OLLAMA_NUM_CTX`、`keep_alive: OLLAMA_KEEP_ALIVE`）；前端 `src/api/ai.js` `chatStream()` 调同源 `/api/ai/chat`；右侧「AI 释义」站点面板 `src/components/AiExplainPanel.vue` + `src/composables/useAiExplain.js`（持久化 `localStorage['aiExplainConversations']`）+ 卡片 `src/components/LocalExplainCard.vue`（原 `AiExplainCard.vue` 已移除） |
| 作用     | 浏览器经 Express 3000 同源代理访问本机 Ollama 11434，不直连上游；后端仍只监听 `127.0.0.1:3000`                                             |
| 当前值   | `http://127.0.0.1:11434`（默认值，见 `ENV-11`）；Ollama 默认仅监听本机；模型 `qwen3:14b`（默认通用模型，原 `qwen3-14b-writer:latest` 已停用，可按需切回）；请求级 `keep_alive: 1h`（默认 1 小时保活，见 `ENV-11`）；状态探测超时 3s、上游空闲超时 120s、单任务锁（忙时 429）；`num_ctx` 默认 8192（可切 16384），`num_predict` 随档位：8K 档普通 2048 / 思考 4096，16K 档普通 4096 / 思考 8192 |
| 覆盖方式 | 地址走 `OLLAMA_BASE_URL`（`ENV-11`）；Ollama 侧可用系统环境变量 `OLLAMA_HOST` / `OLLAMA_MODELS` 调整（项目外）                              |
| 移植动作 | 新机安装并启动 Ollama，确认 `Invoke-RestMethod http://localhost:11434/api/tags` 可返回模型列表且含目标模型；无需新增端口 / 防火墙规则        |
| 失败症状 | Ollama 未启动 / 端口不对 → `/api/ai/status` 返回 `available:false`、卡片提示「本地模型服务未连接，请确认 Ollama 已启动」；模型不存在 → 503 提示 `ollama create / pull`；生成期间重复点击 → 429「模型正忙，请稍后重试」 |

#### `LOC-01` bat 代码页

| 字段     | 内容                                                           |
| -------- | -------------------------------------------------------------- |
| 位置     | `scripts/bat/start-all.bat:42`、`stop-all.bat:46` `chcp 65001` |
| 作用     | 让 cmd 输出 / 重定向日志用 UTF-8                               |
| 当前值   | 65001；bat 文件故意纯英文（避免代码页解析问题）                |
| 覆盖方式 | 无                                                             |
| 移植动作 | 不要往 bat 里加中文注释 / echo                                 |
| 失败症状 | 中文内容在特定代码页导致 cmd 解析失败                          |

#### `LOC-02` PDF 输入编码

| 字段     | 内容                                                                              |
| -------- | --------------------------------------------------------------------------------- |
| 位置     | `server/pdf_export.py:585`、`notes_pdf_export.py:684`（CLI stdin 读取未指定编码） |
| 作用     | CLI 模式读文章正文                                                                |
| 当前值   | 依赖控制台编码                                                                    |
| 覆盖方式 | 无                                                                                |
| 移植动作 | GBK 控制台下手动调用 CLI 时需留意中文解码                                         |
| 失败症状 | 中文文章乱码（仅 CLI 手动调用，服务路径收 JSON 不受影响）                         |

#### `LOC-03` 数据库字符集 / 时区

| 字段     | 内容                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------- |
| 位置     | `server/db.js:4-13`（未设 charset/timezone）；`db/language_learning.sql:10-12`（导入时 `utf8mb4` + UTC） |
| 作用     | 连接字符集与时区                                                                                         |
| 当前值   | 依赖 mysql2 与服务端默认值                                                                               |
| 覆盖方式 | 可在 `createPool` 加 `charset:'utf8mb4'`, `timezone:'+00:00'`（当前未设）                                |
| 移植动作 | 新机建库用 `utf8mb4_unicode_ci`；系统时区不同会致 TIMESTAMP 偏移                                         |
| 失败症状 | emoji / 部分中文写入失败；时间显示整体偏移                                                               |

---

## 13. 移植执行清单（AI 执行用）

按顺序执行，每步做完勾选。括号内为涉及接口 ID，可跳回 §12 卡片看细节。

- [ ] **1. 安装基础运行时**：确认 Node 满足 `^20.19.0 || >=22.12.0`（`DEP-02`）；安装 MySQL 8.0（`PROC-08`）；确认有 Python 3.11（`PATH-10`）。
- [ ] **2. 重建 Python 环境**：`python -m venv <新路径>` → 激活 → `pip install fastapi "uvicorn[standard]" PyMuPDF reportlab pywin32 edge-tts`（`DEP-01/03`、`PATH-10`）。**不要复制旧 venv**。
- [ ] **3. 安装前端依赖**：`npm install`（`DEP-02`）。
- [ ] **4. 恢复数据库**：建库 `utf8mb4_unicode_ci` → 导入 `db/language_learning.sql` → 确认 `datadir` 与 ACL（`FILE-01/02`、`LOC-03`）。若整包拷 `mysql-data`，改 `my.ini datadir` + `icacls` 授权 `NetworkService`。
- [ ] **5. 新建 `.env`**：按新机填 `DB_HOST/PORT/USER/PASSWORD/NAME`，需要时加 `SERVER_PORT`、`PYTHON_HOME`，本地 AI 可选加 `OLLAMA_BASE_URL` / `OLLAMA_MODEL` / `OLLAMA_NUM_CTX`（`FILE-03`、`ENV-01/02/03/11`）。
- [ ] **6. 手动复制 `scripts/` 并修双击 bat 硬编码**：`scripts/` 已 gitignore、clone 不会带过来，需从旧机整目录复制；再把 `start-all.bat`/`stop-all.bat` 的 `PROJECT_DIR`、`VENV_PY` 改新路径或改相对推导（`PATH-08/09`）。
- [ ] **7. 核对端口未被占用**：3306 / 3000 / 5173 / 5057（`PORT-01`~`04`）；冲突时按 §12.3 同步改所有位置（PDF 端口还要重新构建前端）。
- [ ] **8. 核对编辑器路径**（可选）：换编辑器时改 `vite.config.js` 候选与 `focus_editor.py:207`；需要置前则装 pywin32 并设 `VITE_FOCUS_EDITOR=1`（`EXE-01/03`、`ENV-05`、`DEP-03`）。
- [ ] **9. 网络可达性**：放通有道查词 / 联想词的 443（服务端）、有道 dictvoice 的 443（浏览器直连单词发音）、edge-tts WebSocket、AI 站点、Git SSH 22（`NET-01`~`05`）。
- [ ] **10. 首次启动验证**：`python scripts/start-all.py`（或双击 bat）→ 确认 4 个端口 UP + `/api/health` 200 → 浏览器自动打开（`PROC-01/07`）。
- [ ] **11. 功能冒烟**：打开首页刷新不丢数据 → 打开文章 → 查词 / 朗读 / 画布各点一次 → 正文无选区右键工具条点「已读」看该段右上角是否常态显示绿色「已读」、刷新后是否保持（已读段存 `read_paragraphs`，验证启动 IIFE 已补列）→ 顶部「导出 → 导出 PDF」和「收藏」右侧「下载图片」各点一次 → 视频页生成样片并点一次字幕保存 → 首页点「🔢 数字听力」进 `/number-listening` 选 A/B/C 类答一题（验证 `POST /api/tts/blocks` 首次下载 238 个积木入 MySQL `tts_audio_blocks`、本地拼接播放与 `localStorage['number-listening-stats']` 写入，刷新页面再进不重下）→ 确认 PDF / PNG / MP4 / 字幕都直接出现在 `D:\EdgeDownload\外刊内容导出`、同名覆盖且无 Edge 下载（`FILE-09`、`FE-01`、`FE-07`、`FE-09`），按 §12 卡片「失败症状」反查问题。
- [ ] **12. Win11/Server2022 特别检查**：`wmic` 是否可用；不可用则改写 `restart-pdf.py` 的 `parent_of()`（`PROC-04/06`）。
- [ ] **13. 手机 APK（可选）**：复制 `D:\AndroidSdk\LanguageLearningAPK` 到新机并修 `local.properties` 的 `sdk.dir`；若路径不同在 `.env` 设 `MOBILE_APK_DIR` / `ANDROID_JBR`（`ENV-10`）；用 Android Studio 打开 Sync Gradle（`FILE-10`、`DEP-04`）；放行 5173 入站（`NET-06`）；手机同 WiFi 扫电脑端「📱 同步到手机」二维码：先默认（不带音频）全量同步验证正文/批注/IndexedDB 基线，再勾选「同步音频」（`audio=1`）验证朗读与音频落库，然后分别选单文件夹、单篇文章验证合并保留其他数据（`NET-06`、`FE-08`）；再在未含音频的文章里点右上角「下载音频」验证手机端联网在线合成并缓存、可离线朗读（`NET-04`、`FE-08`）；在手机笔记卡片收藏一句并双击词汇条标记重点，电脑端「📱 同步到手机」切「手机回传」（方框内向下箭头；「同步到手机」为向上箭头）仅选单篇 / 单文件夹生成二维码，手机首页右上角扫码图标扫码回传后检查电脑数据库 `note_favorites` / `marks` 增量合并、手机本机 `edits` 已清空（`NET-07`、`FE-08`）。改手机 UI 可在桌面 `/mobile-preview` 预览并点「同步到 APK」一键重编（会自动递增 APK 的 `versionCode`/`versionName`）。
- [ ] **14. 本地 AI（可选）**：新机安装并启动 Ollama（默认 `127.0.0.1:11434`），`ollama list` 确认存在 `qwen3:14b`（缺失则 `ollama pull qwen3:14b`）；可选英文写作配置 `qwen3-14b-writer:latest` 用 `ollama create qwen3-14b-writer -f "D:\LocalAI\Projects\Modelfile-Writer"` 重建；按需在 `.env` 设 `OLLAMA_BASE_URL` / `OLLAMA_MODEL`（`ENV-11`、`NET-08`）；重启后端后打开文章页，选中英文右键点「AI」验证右侧自动切到「AI 释义」站点并流式返回结果（未装 Ollama 时仅该功能不可用）。

> 完成 1–11 后项目即可正常运行；第 12 步只影响「重启 PDF 服务」这一运维操作。本项目仅本地 / 局域网部署，不含公网入口。若希望「以后只改一个文件就能移植」，需按 §11.3 做架构改造（当前做不到零重建）。

# 本地 AI 接入 — 选中文本问模型（AI 释义为右侧独立「AI 释义」站点）

> 状态：**已实现（首期）**。日常模型：`qwen3:14b`（通用模型，本机 Ollama；原写作模型 `qwen3-14b-writer:latest` 已停用，可按需切回）。
> 当前落地形态：正文选中文本 → 右键浮动批注栏点「AI」→ 结果**显示在右侧 AI 面板独立的「AI 释义」站点**（触发时自动切到该站点；顶部栏左侧按钮展开抽屉式会话栏，**每次释义及其追问为一次对话，新的释义算新的对话**，持久化到 `localStorage['aiExplainConversations']`），流式输出 Markdown 并渲染；无选区右键工具条还可选「✦ 解释本句」（解释当前悬停句，发送整段上下文）与「✦ 总结该段」；不再使用浮动卡片。

## 1. 已实现范围

- 文章页选中英文文本 → 右键 → 浮动批注栏新增「AI」按钮（`AnnotToolbar.vue`）。
- 点击后把一条新记录加入右侧 AI 面板**「AI 释义」站点**的会话列表（`useAiExplain.js` 统一状态 + `AiExplainPanel.vue` 面板 + `LocalChatSidebar.vue` 会话栏 + `LocalExplainCard.vue` 卡片），自动携带：
  - **选中内容**：边界自动扩展后的选区文本（`useAnnotations.onMouseUp` 内 `applyExpandedSelection()` 扩展到词边界，`pendingSelection.text`）；
  - **所在段落全文**：`paragraphs[paragraphIndex]`。
- 让本地模型解释选中内容在语境中的意思（中文大意 / 关键词与搭配 / 语法结构 / 语境作用），**流式输出并渲染 Markdown**（标题、加粗、斜体、列表、引用、代码块、行内代码、表格、链接、分隔线、**LaTeX 数学公式**）；单个英文单词额外给出英/美音标与原型。
- 每条释义卡片支持：停止生成、失败重试、复制回答、显示耗时、移除（✕）、显示「已停止」；触发时 `App.vue` 自动把右侧 AI 面板切到「AI 释义」站点（站点选择照常写入 `localStorage['sidePanelState']`）。
- **认新释义 = 新对话 + 抽屉式会话列表**：每次点击「AI / 解释本句 / 总结该段」都新增一条释义会话（最新在前），互不覆盖；会话列表**不占用固定列**，默认收起，由顶部栏左侧图标按钮（`AiExplainPanel.vue` 的 `.ep-icon`）展开为覆盖在主区上的抽屉（`LocalChatSidebar.vue`，`:show-toggle="false"`、隐藏「新建对话」与帮助图标、「最近」列表按更新时间倒序、标题单行省略（`解释/总结/句解：选中内容`）、悬停显示删除、无「新建对话」按钮——新释义自动创建新会话），点击列表项切换主区显示的释义会话并收起抽屉（点遮罩也收起，`activeId` 持久化）；「清空」清空全部释义会话。
- **持久化**：释义会话（含追问）保存到浏览器 `localStorage['aiExplainConversations']`（`{ activeId, records }`，最多 30 条会话、每条最多 50 条追问；400ms 防抖保存；超配额逐步丢弃最旧非当前会话），刷新 / 重启浏览器 / 切换文章后仍保留；**不落库**。
- 卡片回答完成后底部提供**追问**输入（`AiFollowupThread.vue`，`mode:'followup'`）：可针对当前回答继续追问、支持多轮对话与「停止」；追问记录挂在所属释义会话的 `followups` 上（随会话一起持久化），切换会话后仍在，重试原回答不清空已完成追问；删除该会话 / 清空 / 刷新即按持久化状态恢复或清除。
- 正文无选区右键工具条新增「**总结该段**」：取当前悬停/右键段落的英文原文，以 `mode:'summarize'` 在释义列表新增一条记录（卡片标题显示「AI 总结」、引用区标签为「段落原文」，其余复制 / 移除 / 追问能力一致）。
- 正文无选区右键工具条新增「**解释本句**」：按悬停 / 右键处的单词锚点（`findWordAtPoint`，取不到回退最近悬停词锚点）用 `sentenceRangeAt()`（`src/utils/sentence.js`）按句末标点定位当前悬停句，**发送整段原文作为上下文、悬停句作为 `text`**，以 `mode:'sentence'` 在释义列表新增一条记录（卡片标题「AI 句解」、引用区标签「悬停句」），提示词按「知识点筛选与提取 / 最大范围覆盖」原则尽可能完整提取该句的语言点（详见 [AI_PROMPTS.md](./AI_PROMPTS.md) §3）。
- 释义卡片位于右侧 AI 面板（`.side-panel`）内，卡片内选中文本不会触发正文划词查词 / 批注（`.side-panel` 已加入各处浮层排除选择器）。
- **右侧 AI 面板新增「本地」站点聊天**（`App.vue` 的 `SIDE_SITE_DEFS.local`）：与元宝 / 豆包 / AI 释义并排，`LocalChatPanel.vue` 常驻（`v-show` 切换，保留本次会话）；支持多轮对话（上下文自动携带最近消息）与**全局会话列表**（浏览器 `localStorage['localChatConversations']` 持久化，最多 30 个会话 / 每会话 200 条消息；自动以首条提问生成标题，刷新 / 重启浏览器后仍保留）；布局参考元宝：**左侧常驻可折叠会话栏**（`LocalChatSidebar.vue`，「＋ 新建对话」按钮 + 「最近」单行省略标题列表、当前项高亮、悬停显示删除、可折叠为窄条）+ 右侧聊天区，消息区为**居中定宽列**（最大 760px）：提问为列内靠右的浅蓝气泡、模型回答为靠左通栏卡片（带细边框与轻微阴影），输入区同宽居中，避免左右隔太远。**输入与输出均支持 Markdown**（输入框支持 Markdown 原文并带「预览 Markdown」渲染预览，用户消息与模型回答都经 `renderMarkdown()` 渲染，含 `$...$` / `$$...$$` / `\(...\)` / `\[...\]` LaTeX 数学公式）；输入框左下侧操作区提供「**思考**」开关（仅本地聊天、默认关闭，仅对后续提问生效，参考元宝底部开关）与「**输出**」8K / 16K 档位胶囊（默认取 `.env` 的 `OLLAMA_NUM_CTX`，生成中禁用，仅对后续提问生效）：输出上限随档位放大（8K 档：普通 2048 / 思考 4096；16K 档：普通 4096 / 思考 8192），开启思考后请求带 `think: true`，模型先输出可折叠思考块（思考中显示「正在思考」并实时滚动，完成后自动收起为「已深度思考（用时 X 秒）」，点击标题可展开 / 收起回看）再给最终回答，思考增量走独立 `thinking` 事件，不进入回答正文、历史上下文与 localStorage；每条助手回答下方提供元宝风格线条图标操作栏（**复制**回答 Markdown 原文、**重新生成**——保留提问替换当前回答，生成中禁用）；支持状态探测 / 重试 / 停止 / 失败重试 / 清空 / 耗时显示，Enter 发送、Shift+Enter 换行。

### 首期未做（后续可选）

- 翻译 / 自定义提问的 UI 入口（后端接口已支持 `mode: 'translate' | 'custom'`）。
- 对话历史入库 MySQL / 跨设备同步、读取文章上下文进入聊天、`bge-m3` 向量检索。

## 2. 总体架构

```
浏览器 (Vue 3, :5173)
   │  同源 POST /api/ai/chat  (fetch + ReadableStream 解析 SSE)
   │  GET /api/ai/status
   ▼
Express 后端 (:3000, server/ai.js, 注册于 server/index.js)
   │  POST http://127.0.0.1:11434/api/chat  (stream: true, think / num_ctx 按界面开关与档位)
   ▼
Ollama (:11434, 模型 qwen3:14b)
```

原则：

1. 浏览器不直连 `localhost:11434`：经 Express 同源 `/api/ai/*`（Vite `/api` 代理到 3000），统一管控并发与断连。
2. Ollama 仅监听 `127.0.0.1:11434`，后端仍只监听 `127.0.0.1:3000`。
3. 后端不引入新第三方依赖（沿用原生 `fetch`）；前端新增 `katex`（^0.19.6）渲染 LaTeX 数学公式，仅在 `src/utils/math.js` 引入（CSS 与字体随 Vite 构建自动打包）。

## 3. 部署方式

### 3.1 Ollama 侧

1. Ollama 服务监听 `127.0.0.1:11434`（建议用户环境变量 `OLLAMA_HOST=127.0.0.1:11434`）。
2. 模型目录由 `OLLAMA_MODELS=D:\LocalAI\Models` 指向 D 盘（见 `D:\考研资料\考研笔记\copilot\ollama\Windows 11 本地 AI 部署说明.md`）。
3. 确认模型存在：

```
ollama list
```

应包含 `qwen3:14b`（通用模型，项目默认）。缺失时：

```
ollama pull qwen3:14b
```

> 可选：英文写作配置模型 `qwen3-14b-writer:latest`（基于 `qwen3:14b` 的 Modelfile，`num_ctx 8192` / `num_predict 2048` / `temperature 0.4`）仍在本机，需要时可把 `.env` 的 `OLLAMA_MODEL` 切回该模型并重启后端；项目请求统一覆盖 `temperature: 0.4`、`num_ctx`（默认取 `.env` 的 `OLLAMA_NUM_CTX`，缺省 8192；界面可切 8192 / 16384）、`num_predict` 随档位放大（8K 档 2048 / 思考 4096；16K 档 4096 / 思考 8192）。

4. 接口自检：

```
Invoke-RestMethod http://localhost:11434/api/tags
```

5. 预热 / 释放显存（可选）：

```
ollama run qwen3:14b                      # 预热（闲置默认 5 分钟卸载）
ollama ps                                  # 查看 PROCESSOR / CONTEXT / SIZE
ollama stop qwen3:14b                      # 手动卸载，释放显存
```

默认请求体传 `think: false` 关闭 Qwen3 思考模式，避免首字等待过长与 `<think>` 块混入回答；仅本地聊天面板（`mode:'chat'`）可在输入框左下侧用「思考」开关按次开启（`think: true`，默认关、不持久化），并用「输出」胶囊切换 8K / 16K 档位（`numCtx: 8192 | 16384`，默认取 `OLLAMA_NUM_CTX`，不持久化；16K 档输出上限更高）；思考增量以独立 `thinking` 事件返回，不混入回答正文。

### 3.2 后端环境变量（`.env`）

已写入项目根 `.env`（已 gitignore，不入库；`server/index.js` 顶部 `import 'dotenv/config'` 自动加载，改后执行 `scripts/restart-backend.py`）：

```
# 本地 AI（Ollama，见 server/ai.js）
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:14b
OLLAMA_KEEP_ALIVE=1h
# 上下文档位（同时决定输出上限）：8192 或 16384（界面可临时切换，请求级生效）
OLLAMA_NUM_CTX=8192
```

- 四项均有代码内默认值（`OLLAMA_KEEP_ALIVE` 默认 `1h`、`OLLAMA_NUM_CTX` 默认 `8192` 且仅接受 `8192` / `16384`），`.env` 缺失也能工作。
- 本机另已设置用户环境变量 `OLLAMA_KEEP_ALIVE=1h`（Ollama 全局保活，重启 Ollama 后生效）；项目请求里也显式传 `keep_alive: '1h'`，请求级优先于环境变量，当前运行的 Ollama 无需重启即生效。
- 不新增端口、不改 SQL、不改启动脚本。

### 3.3 启动顺序

1. 先启动 Ollama（桌面版随系统自启，或手动 `ollama serve`）。
2. 再按现有方式启动项目（`scripts/start-all.py` / `start.bat`）。
3. Ollama 未启动不影响其它功能：卡片会显示「本地模型服务未连接，请确认 Ollama 已启动」并提供重试。

## 4. 后端接口（`server/ai.js`）

`registerAiRoutes(app)` 在 `server/index.js` 的 `express.json({ limit: '2mb' })` 之后注册。

常量：`OLLAMA_BASE_URL` / `OLLAMA_MODEL`（环境变量 + 默认值）、状态探测超时 3 秒、上游空闲超时 120 秒、`text` 截断 4000 字、`paragraphText` 截断 8000 字、`instruction` 截断 500 字。

### 4.1 `GET /api/ai/status`

始终 HTTP 200，返回：

```json
{
  "status": "ok",
  "data": {
    "available": true,
    "model": "qwen3:14b",
    "modelExists": true,
    "models": ["bge-m3:latest", "qwen3-14b-writer:latest", "qwen3-14b-office:latest", "qwen3:14b"]
  }
}
```

Ollama 未连接时 `available: false`、`modelExists: false`、`models: []`。

### 4.2 `POST /api/ai/chat`（SSE 流式）

请求体：

```json
{
  "mode": "explain",
  "text": "announced earlier this year",
  "instruction": "",
  "context": { "paragraphText": "The policy, which was announced earlier this year, has drawn widespread criticism." }
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `mode` | 否（默认 `explain`） | `explain` / `translate` / `custom` / `chat` / `summarize`（中文分点总结 `text` 传入的段落原文）/ `sentence`（解释当前悬停句：`text` 为悬停句、`context.paragraphText` 为整段原文）/ `followup`（AI 卡片内追问，需配合 `messages` + `answer`） |
| `text` | 非 `chat` / `followup` 必填 | 选中文本（缺失返回 400，超长截断至 4000 字）；`sentence` 下为当前悬停句；`followup` 下为可选的「此前阅读内容」 |
| `messages` | `chat` / `followup` 必填 | 多轮消息数组 `[{ role:'user'\|'assistant', content }]`，仅取 `user`/`assistant`，逐条截断 4000 字，保留最近 20 条且总字数 ≤ 12000；最后一条必须是 `user`，否则 400（`chat`：`缺少用户消息`，`followup`：`缺少追问内容`）；`chat` 后端自动前置 `chat` 系统提示，`followup` 把上下文与原回答拼入首条 user 消息 |
| `instruction` | `custom` 必填 | 自定义问题（缺失返回 400） |
| `answer` | `followup` 必填 | 卡片上的原回答（截断至 6000 字 `MAX_FOLLOWUP_ANSWER`；缺失返回 400 `缺少待追问的回答`），与 `text` / `context.paragraphText` / 追问历史一起作为追问上下文 |
| `context.paragraphText` | 否 | 所在段落全文（截断至 8000 字） |
| `context.paragraphIndex` | 否 | 仅前端定位用，后端不消费 |
| `think` | 否 | 布尔，默认 `false`；**仅 `mode:'chat'` 生效**（其它模式即使传 `true` 也按 `false` 处理）。为 `true` 时上游带 `think: true`，`num_predict` 随档位放大：8K 档 2048→4096、16K 档 4096→8192（`NUM_PREDICT_BY_CTX`），思考增量以 `thinking` 事件下发 |
| `numCtx` | 否 | 数值，仅接受 `8192` / `16384`，其它值忽略并回落到 `.env` 的 `OLLAMA_NUM_CTX`（缺省 `8192`）；上游带同值 `options.num_ctx`，并决定 `num_predict` 上限（8K 档 2048 / 思考 4096，16K 档 4096 / 思考 8192），所有模式生效（界面仅本地聊天提供 8K / 16K 切换） |

并发控制：模块内 `generating` 单任务锁，生成中再请求返回 `429 { "status":"error", "message":"模型正忙，请稍后重试" }`。

成功响应头：

```
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache, no-transform
Connection: keep-alive
X-Accel-Buffering: no
```

事件（每条 `data: {...}\n\n`）：

```json
{"type":"thinking","text":"..."}
{"type":"delta","text":"### "}
{"type":"done","model":"qwen3:14b","elapsedMs":9000}
{"type":"error","message":"..."}
```

`thinking` 仅在 `chat` 模式开启思考时出现，与 `delta`（最终回答）分开；前端不把思考内容混入回答正文、后续 `messages` 历史及 localStorage 会话记录。

错误约定（流开始前以 JSON 返回）：

| HTTP | 场景 | message |
|---|---|---|
| 400 | 缺 `text` / `custom` 缺 `instruction` / `followup` 缺追问或原回答 | `缺少选中文本` / `缺少自定义问题` / `缺少追问内容` / `缺少待追问的回答` |
| 429 | 已有生成任务 | `模型正忙，请稍后重试` |
| 503 | 连不上 Ollama / 请求超时 | `本地模型服务未连接，请确认 Ollama 已启动` / `本地模型响应超时` |
| 503 | Ollama 404 模型不存在 | `未找到模型 <name>，请先执行 ollama create / pull` |
| 502 | 上游其它错误 | `本地模型返回错误：<detail>` |

实现细节：调用 `POST {OLLAMA_BASE_URL}/api/chat`，body 含 `stream: true`、`think`（仅 chat 模式按请求布尔，其它模式恒 `false`）、`keep_alive: OLLAMA_KEEP_ALIVE`（默认 `'1h'`）、`options: { temperature: 0.4, num_ctx: numCtx, num_predict: think ? predictCfg.think : predictCfg.normal }`（`numCtx` 取请求体合法值 `8192` / `16384`，否则取 `OLLAMA_NUM_CTX`，缺省 8192；`NUM_PREDICT_BY_CTX`：8K 档 `{normal:2048, think:4096}`、16K 档 `{normal:4096, think:8192}`）；逐行解析上游 NDJSON，`message.thinking` 转 `thinking` 事件、`message.content` 转 `delta` 事件；`res.on('close')` 浏览器断开时 `AbortController.abort()` 中止上游并在 `finally` 复位 `generating`；120 秒无新数据触发空闲超时。

**保活（keep_alive）**：每次请求结束后模型继续驻留 1 小时（`ollama ps` 的 `UNTIL` 显示约 1 小时后），避免隔几分钟再用时重新加载；设 `keep_alive: 0` 可立即卸载，`-1` 表示永久驻留。`keep_alive` 仅为运行期参数，不写入 Modelfile。

## 5. 提示词与上下文策略

当前生效的完整提示词已单独整理在 [AI_PROMPTS.md](./AI_PROMPTS.md)，包含各模式的提示词原文与修改说明：

- `explain`（AI 释义，默认）与单个英文单词补充要求（「核心理解」仅说明选中内容在当前语境中的含义与作用，不再要求翻译并解释选中内容所在整句）
- `custom`（自定义提问，追加 `用户问题：<instruction>`）
- `sentence`（正文右键「✦ 解释本句」，发送整段上下文并解释当前悬停句，按知识点筛选与最大范围覆盖原则提取）
- `translate`（翻译）
- `summarize`（正文右键「✦ 总结该段」，固定中文总结）
- `chat`（右侧「本地」面板多轮聊天）
- `followup`（AI 释义卡片内追问，结合原文、选中内容与原回答继续回答）
- 各模式输入截断限制（`MAX_TEXT=4000`、`MAX_CONTEXT_TEXT=8000`、`MAX_INSTRUCTION=500`、`MAX_FOLLOWUP_ANSWER=6000`、chat 20 条 / 总 12000 字）

修改提示词：改 `server/ai.js` 的 `buildSystemPrompt()` / `buildExplainTask()` / `buildUserPrompt()` / `isSingleEnglishWord()` / `buildChatSystemPrompt()` / `buildFollowupSystemPrompt()` / `buildFollowupMessages()`，然后重启后端（`python scripts/restart-backend.py`）即可生效。

## 6. 前端实现

### 6.1 文件

| 文件 | 职责 |
|---|---|
| `src/api/ai.js` | `fetchAiStatus()`（复用 `request`）；`chatStream(payload, {signal, onThinking, onDelta, onDone})` 直接 `fetch` + `ReadableStream` 按 `\n\n` 切 SSE 帧（`thinking` / `delta` / `done` / `error` 事件，payload 支持 `think` 布尔与 `numCtx` 数值），绕开 `request()` 默认 10 秒超时 |
| `src/utils/sentence.js` | `sentenceRangeAt(text, offset)`：给定段落原文与段内字符偏移，按句末标点（`. ! ? …` 后可带闭合引号 / 括号且其后为空白或结尾）定位所在句子，返回 `{ start, end, text }`；跳过常见缩写（`Mr.` / `Dr.` / `U.S.` 等）与单个大写首字母缩写，不误切 `3.14` 这类数字小数点 |
| `src/utils/markdown.js` | 轻量 Markdown → 安全 HTML：先抽取数学公式占位（跳过围栏 / 行内代码），全文再 HTML 转义并替换块级 / 行内规则，最后还原公式与代码占位；仅输出白名单标签，链接仅允许 http(s)/mailto；支持流式未闭合代码块与未闭合公式 |
| `src/utils/math.js` | `renderTex(tex, displayMode)`：KaTeX 渲染 `$...$` / `\(...\)` 行内与 `$$...$$` / `\[...\]` 块级公式（`trust:false`、`strict:'ignore'`），解析失败回退为转义后的 `<code class="md-math-fallback">`；导入 `katex/dist/katex.min.css` |
| `src/components/LocalExplainCard.vue` | 右侧「AI 释义」站点列表中的单条卡片（`record` prop：`mode` 为 `explain` / `summarize` / `sentence`，标题与引用区标签随模式变为「AI 总结 / 段落原文」「AI 句解 / 悬停句」；引用区默认折叠为单行省略预览，点击展开 / 收起；回答完成后内嵌 `AiFollowupThread` 追问输入；加载/流式/错误/重试/停止/复制/移除/已停止/耗时状态，`v-html` 渲染 `renderMarkdown(answer)`，样式 `:deep()` 适配 Markdown 标签；不再可拖动、不再有位置记忆） |
| `src/components/AiExplainPanel.vue` | 右侧 AI 面板「AI 释义」站点：主区顶栏（左侧会话列表图标按钮 `.ep-icon` 开关抽屉 / 标题 / 「N 个对话」角标 / 「清空」`clearRecords`）、空状态提示、当前选中会话的 `LocalExplainCard`；会话列表为覆盖在主区上的抽屉（`v-if` + `.ep-mask` 遮罩，点遮罩 / 选中会话 / 新释义触发时收起），内部复用 `LocalChatSidebar.vue`（`brand="AI 释义"`、`show-new=false`、`show-help=false`、`show-toggle=false`、`count-unit="轮问答"`，每项为一条释义会话，标题 `解释/总结/句解：选中内容`、悬停删除）；样式随组件 scoped |
| `src/composables/useAiExplain.js` | AI 释义状态（模块级单例，持久化到 `localStorage['aiExplainConversations']`）：`records`（每条 = 一次释义会话，含 `followups`）、`activeId`（当前选中会话，`setActive(id)`）、`activeNonce`（新增记录时自增，供 `App.vue` 自动切到「AI 释义」站点、面板选中新会话）、`explain({ mode, text, paragraphText })`、`stopRecord(id)`、`retryRecord(id)`、`removeRecord(id)`、`clearRecords()`、`askFollowup(recordId, question)`、`stopFollowup(recordId, followupId)`；每条记录 / 追问独立 `AbortController` 与请求序号（旧回包不覆盖新结果）；最多 30 条会话 / 每条最多 50 条追问，400ms 防抖保存，超配额丢弃最旧非当前会话；不落库 |
| `src/components/AiFollowupThread.vue` | AI 卡片内追问区（`followups` prop，即所属记录的 `followups` 数组；`ask` / `stop` 事件交由 `useAiExplain` 请求与中止）：多轮问答应答列表（问题带「追问」标签、回答经 `renderMarkdown()` 渲染、显示耗时 / 已停止 / 错误；点击问题行可折叠 / 展开该条追问，折叠后问题单行省略、回答隐藏）、底部单行输入 + 追问 / 停止按钮，Enter 发送；仅正常完成的追问轮次进入后续上下文；追问随所属释义会话持久化（不落库），组件本身不再发起请求 |
| `src/components/LocalChatPanel.vue` | 右侧 AI 面板「本地」站点 UI（纯聊天）：左侧会话栏 + 右侧主区（顶栏状态 / 模型名 / 重试 / 清空当前对话；居中定宽消息列（提问靠右气泡、回答靠左通栏卡片），无消息时消息区留空、输入框不显示 placeholder，用法提示统一收进侧栏帮助图标；多行 Markdown 输入框 + 预览；输入框左下侧操作区「思考」胶囊开关（默认关、仅对后续提问生效、生成中禁用，参考元宝）、`LocalChatCtxSwitch` 输出档位胶囊（8K / 16K，生成中禁用）与预览 / 停止 / 发送按钮分行排列；助手回答卡片下方挂 `LocalChatActions` 复制 / 重新生成操作栏；消息经 `renderMarkdown()` 渲染）
| `src/components/LocalChatCtxSwitch.vue` | 输出档位胶囊（`8K` = 8192 / `16K` = 16384）：`modelValue` / `disabled` prop，`update:model-value` 事件；`title` 说明 8K 档输出上限 普通 2048 / 思考 4096、16K 档 普通 4096 / 思考 8192（同时容纳更多前文，更吃显存、可能变慢），样式随组件 scoped |
| `src/components/LocalChatThinking.vue` | 元宝风格思考过程折叠块：`thinking` / `streaming` / `hasContent` / `thinkingMs` 四个 prop；思考中箭头 +「正在思考」动态点并自动展开滚动，回答开始输出或生成结束后自动收起为「已深度思考（用时 X 秒）」，点击标题可展开 / 收起回看；展开内容为浅灰纯文本 `pre-wrap` + 左侧竖线（不参与 Markdown/公式渲染），不进入回答正文 / 历史 / 存储 |
| `src/components/LocalChatActions.vue` | 助手回答底部操作栏（参考元宝线条图标）：`content` / `disabled` prop，`regenerate` 事件；复制按钮用 `copyText()` 复制 Markdown 原文，成功后图标变 ✓ 并显示「已复制」约 1.6s；重新生成按钮在生成中禁用，避免重复触发 |
| `src/components/LocalChatSidebar.vue` | 参考元宝的左侧会话栏（通用组件，本地聊天与 AI 释义共用）：`items` / `activeId` / `collapsed` 及可配置文案 prop（`brand` / `showNew` / `newLabel` / `showHelp` / `showToggle` / `sectionLabel` / `emptyText` / `foot` / `countUnit` / `deleteTitle`）；标题 + 帮助问号图标（`LocalChatHelpTip`，`showHelp`）+ 折叠按钮、「＋ 新建对话」、「最近」会话列表（标题单行省略、当前项高亮、悬停显示删除，`title` 提示时间与条数）、折叠为 44px 窄条（展开 + 新建图标）；样式随组件 scoped |
| `src/components/LocalChatHelpTip.vue` | 本地聊天使用提示：侧栏标题区「圈内问号」图标按钮（16px 线条 SVG），悬停 / 聚焦时在右侧弹出 264px 浮层，显示历史存储位置、Markdown / LaTeX 语法提示（加粗、列表、行内代码、代码块、表格、`$...$`；原输入框 placeholder 与空状态提示均已收进此浮层）、思考开关与 8K / 16K 输出档位说明；样式随组件 scoped |
| `src/composables/useLocalChat.js` | 本地聊天状态与请求：全局会话列表 `conversations` / `activeId` / `messages` / `streaming` / `status` / `numCtx`（8192 / 16384，`setNumCtx()` 切换；`checkStatus()` 读到后端 `numCtx` 且用户未手动切换时采用 `.env` 默认值） / `checkStatus()` / `send(rawText, { think, reuseUser }?)`（请求带 `numCtx`） / `stop()` / `clear()` / `retry()` / `regenerate({ think }?)`（保留最后一条提问、移除其后助手回答并按当前思考开关重发） / `newConversation()` / `switchConversation()` / `deleteConversation()`；助手消息带临时 `think` / `thinking` / `thinkingMs`（首个 `delta` 到达时记录思考用时）字段（仅内存展示，`cleanForSave` / `sanitizeMessages` 不落盘，不进入 `messages` 历史；`retry()` 沿用失败那次提问的 `think` 值）；会话持久化到 `localStorage['localChatConversations']`（最多 30 会话 / 每会话 200 条，首条提问生成标题，400ms 防抖保存，配额不足丢弃最旧非当前会话）；历史仅纳入有内容的 user 与正常完成的 assistant |
| `src/App.vue` | `SIDE_SITE_DEFS` 含 `local: { name: '本地', url: '' }` 与 `explain: { name: 'AI 释义', url: '' }`，`iframeSites` 仅渲染元宝 / 豆包 iframe；常驻挂载 `<LocalChatPanel v-show="sideSite === 'local'" />` 与 `<AiExplainPanel v-show="sideSite === 'explain'" />`；watch `useAiExplain().activeNonce` 自动切 `sideSite = 'explain'`（释义会话已持久化，切换文章不再清空） |
| `src/components/AnnotToolbar.vue` | 高亮 / 下划线右侧新增「AI」按钮，`emit('ai')` |
| `src/views/ArticlePage.vue` | `openAiExplain()`：取 `pendingSelection.value \|\| lastSelection.value` 的 `text` 与 `paragraphs[paragraphIndex]`，调 `useAiExplain().explain({ mode:'explain', text, paragraphText })`；`openAiSummarize({ text })`：接收正文无选区右键工具条「总结该段」事件，以 `mode:'summarize'` 新增释义记录；`openAiExplainSentence({ sentence, paragraphText })`：接收 `ArticleReader` 的 `explainSentence` 事件，以 `mode:'sentence'` 新增释义记录（`text` 为悬停句、`paragraphText` 为整段上下文）；不再挂载浮动卡片 |
| `src/components/ArticleReader.vue` | 正文无选区右键工具条（`copyToolbar`）按钮：复制当前段原文 / 复制全文原文 / 已读 / 未读 / 「✦ 解释本句」/ 「✦ 总结该段」；打开工具条时用 `findWordAtPoint()` 取右键处单词锚点（取不到回退 `hoveredWordAnchor`）存入 `copyToolbar.anchorStart`，点「解释本句」用 `sentenceRangeAt()` 从段落原文截出悬停句并 `emit('explainSentence', { sentence, paragraphText, x, y })` |
| `src/composables/useAnnotations.js` | `onMouseUp` 中 `inFloatingCard` 排除批注卡片 / 手动查词卡片（右侧释义卡片位于 `.side-panel` 内，已被侧栏排除覆盖） |

### 6.2 交互链路

```
正文选中（左键松手自动扩展词边界，记录 pendingSelection/lastSelection）
  → 右键（contextmenu → onReaderContextMenu → onMouseUp 显示批注栏，pendingSelection.text 为扩展后文本）
  → 点「AI」→ ArticlePage.openAiExplain()
  → 关闭批注工具栏 / 查词卡片 / 悬停词卡
  → useAiExplain.explain() 新建一条释义会话（records 顶部）并调 chatStream({mode:'explain', text, context:{paragraphText}})
  → App 收到 activeNonce 自动切到右侧「AI 释义」站点；面板选中新会话（会话列表新增一项，抽屉收起）
  → LocalExplainCard 流式渲染 SSE delta，renderMarkdown 实时重渲染
  → done 显示耗时；可停止 / 重试 / 复制 / 移除 / 追问（追问归属该会话，可与其它会话切换）
```

- 释义会话（解释 + 追问）持久化到 `localStorage['aiExplainConversations']`（最近一次选中会话 `activeId` 一并保存）；刷新 / 重启浏览器 / 切换文章后仍保留，删除该会话或点「清空」即从本地存储移除（不落库）。
- 释义列表自身滚动（`overscroll-behavior: contain`），不关闭正文阅读位置。

## 7. 验证记录

- `node --check server/ai.js` 通过；`npm run build` 通过；数学公式单测 `npx vitest run src/utils/__tests__/markdown.spec.js` 5 项通过（`$...$` / `$$...$$` / `\(...\)` / `\[...\]`、货币 `$5 and $10` 不误判、代码块内不解析、非法公式转义回退），`katex` CSS / 字体已产出到 `dist/assets`。
- `GET /api/ai/status` 返回 `available: true`、`modelExists: true`；切到默认模型 `qwen3:14b` 后返回 `model: "qwen3:14b"`，已执行 `ollama stop qwen3-14b-writer:latest` 卸载原模型，实测 chat 正常返回且 `ollama ps` 显示 `qwen3:14b` 100% GPU、UNTIL 约 1 小时。
- `POST /api/ai/chat`（`mode: explain`，测试段落 + 选中短语）流式返回 Markdown 中文解析，`delta` / `done` 事件正常；`mode: 'chat'` 多轮 `messages` 流式返回正常。
- 思考模式（chat）：`think: true` 返回 736 个 `thinking` 事件（952 字符）+ 17 个 `delta` 事件（22 字符最终回答），耗时约 13.2s；`think: false` 无 `thinking` 事件、约 0.39s；`mode: 'explain'` 传 `think: true` 被忽略（无 `thinking` 事件，4.4s 正常返回解释）；`npm run build`、`npx vitest run`（128 项）与 lint 均通过。
- 输出档位调整：`OLLAMA_NUM_CTX` 默认 `8192`、界面可切 `16384`；`num_predict` 随档位放大（8K：普通 2048 / 思考 4096；16K：普通 4096 / 思考 8192）；`node --check server/ai.js` 与 `npm run build` 通过，`GET /api/ai/status` 返回 `numCtx` 默认值；前端 8K / 16K 切换与 16K 显存占用请手动自测（`ollama ps` 的 `CONTEXT` 应随档位变化）。
- 悬停句解释：`sentence` 模式（实发整段 `paragraphText` + 悬停句 `text`）用真实 `qwen3:14b` 请求 HTTP 200、约 9.5s 返回「句意翻译 / 知识点提取 / 句子结构」三段式中文结果；修改后的 `explain` 模式（选中短语）HTTP 200、约 4.3s，不再先翻译整句；`node --check server/ai.js`、`npm run build`、`npx vitest run`（11 文件 128 项）均通过；后端已通过 `scripts/restart-backend.py` 重启生效。
- 前端 UI 交互请手动自测：选中文本 → 右键 → 点「AI」→ 右侧自动切到「AI 释义」站点流式显示；点顶部栏会话列表按钮展开抽屉，新会话已列出；对回答追问后在抽屉切换 / 刷新页面确认会话与追问仍在；切「本地」→ 输入 Markdown 发送，查看渲染与预览。

## 8. 后续扩展（可选）

- 卡片增加「翻译 / 自定义提问」切换（后端已支持 `translate` / `custom`）。
- 结果一键写入笔记或批注。
- 聊天历史入库 MySQL（需同步 DDL 文档）与 `bge-m3` 语义检索。

# 本地 AI 接入 — 选中文本问模型（AI 释义为右侧独立「AI 释义」站点）

> 状态：**已实现（首期）**。日常模型：`qwen3:14b`（通用模型，本机 Ollama；原写作模型 `qwen3-14b-writer:latest` 已停用，可按需切回）。
> 当前落地形态：正文选中文本 → 右键浮动批注栏点「AI」→ 结果**显示在右侧 AI 面板独立的「AI 释义」站点**（触发时自动切到该站点；顶部栏左侧按钮展开抽屉式会话栏，**每次释义及其追问为一次对话，新的释义算新的对话**，会话列表按文章分组的二级表（一级文章 / 二级对话），持久化到 `localStorage['aiExplainConversations']`），流式输出 Markdown 并渲染；无选区右键工具条还可选「✦ 解释本句」（解释当前悬停句，发送整段上下文）与「✦ 总结该段」；不再使用浮动卡片。

## 1. 已实现范围

- 文章页选中英文文本 → 右键 → 浮动批注栏新增「AI」按钮（`AnnotToolbar.vue`）。
- 点击后把一条新记录加入右侧 AI 面板**「AI 释义」站点**的会话列表（`useAiExplain.js` 统一状态 + `AiExplainPanel.vue` 面板 + `LocalChatSidebar.vue` 会话栏 + `LocalExplainCard.vue` 卡片），自动携带：
  - **选中内容**：边界自动扩展后的选区文本（`useAnnotations.onMouseUp` 内 `applyExpandedSelection()` 扩展到词边界，`pendingSelection.text`）；
  - **所在段落全文**：`paragraphs[paragraphIndex]`。
- 让本地模型解释选中内容在语境中的意思（中文大意 / 关键词与搭配 / 语法结构 / 语境作用），**流式输出并渲染 Markdown**（标题、加粗、斜体、列表、引用、代码块、行内代码、表格、链接、分隔线、**LaTeX 数学公式**）；单个英文单词额外给出英/美音标与原型。
- 每条释义卡片支持：停止生成、失败重试、复制回答、显示耗时、移除（✕）、显示「已停止」；**卡片文字字号跟随正文工具栏 A−/A+ 设置**（`useFontSize()` 模块单例，与正文完全同号、点击即实时同步；回答正文 / 引用区 / 追问文字按 em 等比，标题与辅助说明随基准字号缩放，按钮与状态等辅助信息保持固定 px）；触发时 `App.vue` 自动把右侧 AI 面板切到「AI 释义」站点（站点选择照常写入 `localStorage['sidePanelState']`）。
- **认新释义 = 新对话 + 抽屉式会话列表**：每次点击「AI / 解释本句 / 总结该段」都新增一条释义会话（最新在前），互不覆盖；会话列表**不占用固定列**，默认收起，由顶部栏左侧图标按钮（`AiExplainPanel.vue` 的 `.ep-icon`）展开为覆盖在主区上的抽屉（`LocalChatSidebar.vue`，`:grouped="true"` 二级表：一级为**文章**（标题快照，缺失回退 `文章 <id>` / `未关联文章`，右侧显示该文章下对话数，点击可折叠，按最新更新时间倒序），二级为**该文章下的释义对话**（缩进显示、按更新时间倒序、标题单行省略（`解释/总结/句解：选中内容`）、悬停显示删除）；`:show-toggle="false"`、隐藏「新建对话」与帮助图标、无「新建对话」按钮——新释义自动创建新会话），点击列表项切换主区显示的释义会话并收起抽屉（点遮罩也收起，`activeId` 持久化）；「清空」清空全部释义会话。
- **删除与删除确认**：一级文章行右侧悬停显示 ✕（`groupDeleteTitle`），点击经 `askConfirm`（`danger: true`，确认按钮「全部删除」）二次确认后调用 `removeByArticle(articleId or '')` 删除该文章下全部释义对话（含追问）；二级对话行 ✕（`deleteTitle`）与卡片头部 ✕ 移除经同样确认后 `removeRecord(id)` 删除单条对话；顶栏「清空」也需二次确认（确认按钮「全部清空」）后 `clearRecords()`；取消 / 关闭确认框不做任何改动。三处确认框统一经 `confirmInPanel()`：`appendTo` 到右侧面板 `.side-panel` 并加 `modalClass="ep-confirm-overlay"` / `customClass="ep-confirm-box"`（`base.css` 把 `.el-overlay` 与 `.el-overlay-message-box` 改为 `position: absolute; inset: 0`，`.side-panel` 设 `position: relative`），遮罩与弹窗只覆盖右侧面板内部，不超出到正文 / 左侧面板。
- **持久化**：释义会话（含追问、所属文章 `articleId` / `articleTitle` 标题快照）保存到浏览器 `localStorage['aiExplainConversations']`（`{ activeId, records }`，最多 30 条会话、每条最多 50 条追问；400ms 防抖保存；超配额逐步丢弃最旧非当前会话），刷新 / 重启浏览器 / 切换文章后仍保留；**不落库**。
- 卡片回答完成后底部提供**追问**输入（`AiFollowupThread.vue`，`mode:'followup'`）：可针对当前回答继续追问、支持多轮对话与「停止」；追问记录挂在所属释义会话的 `followups` 上（随会话一起持久化），切换会话后仍在，重试原回答不清空已完成追问；删除该会话 / 清空 / 刷新即按持久化状态恢复或清除。
- 正文无选区右键工具条新增「**总结该段**」：取当前悬停/右键段落的英文原文，以 `mode:'summarize'` 在释义列表新增一条记录（卡片标题显示「AI 总结」、引用区标签为「段落原文」，其余复制 / 移除 / 追问能力一致）。
- 正文无选区右键工具条新增「**解释本句**」：按悬停 / 右键处的单词锚点（`findWordAtPoint`，取不到回退最近悬停词锚点）用 `sentenceRangeAt()`（`src/utils/sentence.js`）按句末标点定位当前悬停句，**发送整段原文作为上下文、悬停句作为 `text`**，以 `mode:'sentence'` 在释义列表新增一条记录（卡片标题「AI 句解」、引用区标签「悬停句」）；本句中**被红线标记的内容**（`redlineRangesByPara` 与句子区间求交、合并重叠后截取的文本，去重，最多 20 条 / 每条 1000 字）随 `redlineTexts` 一并发送，提示词追加「红线标记内容」栏目要求 AI 逐一解释（无红线标记时提示词与旧版一致）；提示词按「知识点筛选与提取 / 最大范围覆盖」原则尽可能完整提取该句的语言点（详见 [AI_PROMPTS.md](./AI_PROMPTS.md) §3）。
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

> 想按「点击 → 请求 → 组装提示词 → NDJSON 转 SSE → 前端消费」的顺序逐步学习完整调用链，见 §9 学习导读。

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
| `redlineTexts` | 否 | 字符串数组，仅 `mode:'sentence'` 生效：本句中被红线标记的文本内容（去空去重，最多 20 条、每条截断 1000 字）；非空时 `sentence` 的 user 提示词追加红线列表与「**4. 红线标记内容**」栏目，要求 AI 逐一解释每处标记；其它模式忽略该字段 |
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
- `sentence`（正文右键「✦ 解释本句」，发送整段上下文并解释当前悬停句，按知识点筛选与最大范围覆盖原则提取；另可附带本句 `redlineTexts` 红线标记内容，让 AI 单列「红线标记内容」逐一解释）
- `translate`（翻译）
- `summarize`（正文右键「✦ 总结该段」，固定中文总结）
- `chat`（右侧「本地」面板多轮聊天）
- `followup`（AI 释义卡片内追问，结合原文、选中内容与原回答继续回答）
- 各模式输入截断限制（`MAX_TEXT=4000`、`MAX_CONTEXT_TEXT=8000`、`MAX_INSTRUCTION=500`、`MAX_FOLLOWUP_ANSWER=6000`、`redlineTexts` 20 条 / 每条 1000 字、chat 20 条 / 总 12000 字）

修改提示词：改 `server/ai.js` 的 `buildSystemPrompt()` / `buildExplainTask()` / `buildUserPrompt()` / `isSingleEnglishWord()` / `buildChatSystemPrompt()` / `buildFollowupSystemPrompt()` / `buildFollowupMessages()`，然后重启后端（`python scripts/restart-backend.py`）即可生效。

## 6. 前端实现

### 6.1 文件

| 文件 | 职责 |
|---|---|
| `src/api/ai.js` | `fetchAiStatus()`（复用 `request`）；`chatStream(payload, {signal, onThinking, onDelta, onDone})` 直接 `fetch` + `ReadableStream` 按 `\n\n` 切 SSE 帧（`thinking` / `delta` / `done` / `error` 事件，payload 支持 `think` 布尔与 `numCtx` 数值），绕开 `request()` 默认 10 秒超时 |
| `src/utils/sentence.js` | `sentenceRangeAt(text, offset)`：给定段落原文与段内字符偏移，按句末标点（`. ! ? …` 后可带闭合引号 / 括号且其后为空白或结尾）定位所在句子，返回 `{ start, end, text }`；跳过常见缩写（`Mr.` / `Dr.` / `U.S.` 等）与单个大写首字母缩写，不误切 `3.14` 这类数字小数点 |
| `src/utils/markdown.js` | 轻量 Markdown → 安全 HTML：先抽取数学公式占位（跳过围栏 / 行内代码），全文再 HTML 转义并替换块级 / 行内规则，最后还原公式与代码占位；仅输出白名单标签，链接仅允许 http(s)/mailto；支持流式未闭合代码块与未闭合公式 |
| `src/utils/math.js` | `renderTex(tex, displayMode)`：KaTeX 渲染 `$...$` / `\(...\)` 行内与 `$$...$$` / `\[...\]` 块级公式（`trust:false`、`strict:'ignore'`），解析失败回退为转义后的 `<code class="md-math-fallback">`；导入 `katex/dist/katex.min.css` |
| `src/components/LocalExplainCard.vue` | 右侧「AI 释义」站点列表中的单条卡片（`record` prop：`mode` 为 `explain` / `summarize` / `sentence`，标题与引用区标签随模式变为「AI 总结 / 段落原文」「AI 句解 / 悬停句」；引用区默认折叠为单行省略预览，点击展开 / 收起（展开后显示完整内容，不限高）；回答正文与追问列表均不限制高度、随内容自然展开，超出时由面板列表滚动；**卡片根 `--le-fs` 取自 `useFontSize().fontSize`（正文工具栏字号设置）**，`.le-card` 基准字号 = 设置值（与正文同号），引用区 / 引用正文 / 加载空态 / 错误 / Markdown 标题、代码、表格等按 em 等比缩放；标题、徽标、按钮与耗时 / 状态保持固定 px；回答完成后内嵌 `AiFollowupThread` 追问输入；加载/流式/错误/重试/停止/复制/移除/已停止/耗时状态，`v-html` 渲染 `renderMarkdown(answer)`，样式 `:deep()` 适配 Markdown 标签；不再可拖动、不再有位置记忆） |
| `src/composables/useFontSize.js` | 阅读字号设置（模块级单例）：`fontSize`（ref，12~32 默认 16，初始化读 `localStorage['fontSize']` 并夹取范围）、`changeFontSize(delta)`（按 ±1 调整并持久化）；`ArticlePage.vue` 的工具栏与 `LocalExplainCard.vue` 共用，字号变化同屏实时生效 |
| `src/components/AiExplainPanel.vue` | 右侧 AI 面板「AI 释义」站点：主区顶栏（左侧会话列表图标按钮 `.ep-icon` 开关抽屉 / 标题 / 「N 个对话」角标 / 「清空」`onClearAll` 经 `askConfirm` 二次确认后 `clearRecords`）、空状态提示、当前选中会话的 `LocalExplainCard`；会话列表为覆盖在主区上的抽屉（`v-if` + `.ep-mask` 遮罩，点遮罩 / 选中会话 / 新释义触发时收起），内部复用 `LocalChatSidebar.vue`（`grouped` + `groups` 按文章分组的二级表：一级文章标题 / 对话数可折叠，二级为 `解释/总结/句解：选中内容` 的释义会话，`brand="AI 释义"`、`show-new=false`、`show-help=false`、`show-toggle=false`、`count-unit="轮问答"`、`delete-title` / `group-delete-title` 文案；`@delete` → `onDeleteRecord`、`@delete-group` → `onDeleteGroup`、卡片 `@remove` → `onDeleteRecord`，三者均先 `askConfirm`（`danger: true`）确认再调 `removeRecord` / `removeByArticle`）；样式随组件 scoped |
| `src/composables/useAiExplain.js` | AI 释义状态（模块级单例，持久化到 `localStorage['aiExplainConversations']`）：`records`（每条 = 一次释义会话，含所属文章 `articleId` / `articleTitle`、`redlineTexts` 红线标记快照与 `followups`）、`activeId`（当前选中会话，`setActive(id)`）、`activeNonce`（新增记录时自增，供 `App.vue` 自动切到「AI 释义」站点、面板选中新会话）、`explain({ mode, text, paragraphText, articleId?, articleTitle?, redlineTexts? })`、`stopRecord(id)`、`retryRecord(id)`、`removeRecord(id)`、`removeByArticle(articleId)`（按文章整组删除，`articleId` 传空串表示「未关联文章」组；删除前 `abortRecord` 中止该记录全部进行中请求）、`clearRecords()`、`askFollowup(recordId, question)`、`stopFollowup(recordId, followupId)`；每条记录 / 追问独立 `AbortController` 与请求序号（旧回包不覆盖新结果）；最多 30 条会话 / 每条最多 50 条追问，400ms 防抖保存，超配额丢弃最旧非当前会话；不落库 |
| `src/components/AiFollowupThread.vue` | AI 卡片内追问区（`followups` prop，即所属记录的 `followups` 数组；`ask` / `stop` 事件交由 `useAiExplain` 请求与中止）：多轮问答应答列表（问题带「追问」标签、回答经 `renderMarkdown()` 渲染、显示耗时 / 已停止 / 错误；点击问题行可折叠 / 展开该条追问，折叠后问题单行省略、回答隐藏）、底部单行输入 + 追问 / 停止按钮，Enter 发送；问题 / 回答 / 输入框 / 加载与错误文字用 em 相对父级（卡片）字号等比缩放，「追问」标签、箭头、耗时状态与按钮保持固定 px；仅正常完成的追问轮次进入后续上下文；追问随所属释义会话持久化（不落库），组件本身不再发起请求 |
| `src/components/LocalChatPanel.vue` | 右侧 AI 面板「本地」站点 UI（纯聊天）：左侧会话栏 + 右侧主区（顶栏状态 / 模型名 / 重试 / 清空当前对话；居中定宽消息列（提问靠右气泡、回答靠左通栏卡片），无消息时消息区留空、输入框不显示 placeholder，用法提示统一收进侧栏帮助图标；多行 Markdown 输入框 + 预览；输入框左下侧操作区「思考」胶囊开关（默认关、仅对后续提问生效、生成中禁用，参考元宝）、`LocalChatCtxSwitch` 输出档位胶囊（8K / 16K，生成中禁用）与预览 / 停止 / 发送按钮分行排列；助手回答卡片下方挂 `LocalChatActions` 复制 / 重新生成操作栏；消息经 `renderMarkdown()` 渲染；消息区仅在新增消息 / 切换会话时滚到底部，模型生成期间不追踪最新输出，用户可自由滚动查看）
| `src/components/LocalChatCtxSwitch.vue` | 输出档位胶囊（`8K` = 8192 / `16K` = 16384）：`modelValue` / `disabled` prop，`update:model-value` 事件；`title` 说明 8K 档输出上限 普通 2048 / 思考 4096、16K 档 普通 4096 / 思考 8192（同时容纳更多前文，更吃显存、可能变慢），样式随组件 scoped |
| `src/components/LocalChatThinking.vue` | 元宝风格思考过程折叠块：`thinking` / `streaming` / `hasContent` / `thinkingMs` 四个 prop；思考中箭头 +「正在思考」动态点并自动展开，思考内容持续生成时不自动滚动跟随底部最新输出（保持当前阅读位置），回答开始输出或生成结束后自动收起为「已深度思考（用时 X 秒）」，点击标题可展开 / 收起回看；展开内容为浅灰纯文本 `pre-wrap` + 左侧竖线（不参与 Markdown/公式渲染），不进入回答正文 / 历史 / 存储 |
| `src/components/LocalChatActions.vue` | 助手回答底部操作栏（参考元宝线条图标）：`content` / `disabled` prop，`regenerate` 事件；复制按钮用 `copyText()` 复制 Markdown 原文，成功后图标变 ✓ 并显示「已复制」约 1.6s；重新生成按钮在生成中禁用，避免重复触发 |
| `src/components/LocalChatSidebar.vue` | 参考元宝的左侧会话栏（通用组件，本地聊天与 AI 释义共用）：`items` / `grouped` / `groups` / `activeId` / `collapsed` 及可配置文案 prop（`brand` / `showNew` / `newLabel` / `showHelp` / `showToggle` / `sectionLabel` / `emptyText` / `foot` / `countUnit` / `deleteTitle` / `groupDeleteTitle`）；事件 `new-chat` / `select` / `delete` / `delete-group` / `toggle`；扁平模式（本地聊天）与二级表分组模式（`grouped=true`，`groups: [{ id, title, updatedAt, items }]`，一级标题行可折叠 + 二级缩进项）共用同一套样式；分组模式下的一级文章行为 `div[role=button]`，悬停 / 聚焦显示 ✕ 删除整组按钮（`@click.stop` 触发 `delete-group`，不触发折叠），二级对话行悬停 / 选中显示 ✕（触发 `delete`）；标题 + 帮助问号图标（`LocalChatHelpTip`，`showHelp`）+ 折叠按钮、「＋ 新建对话」、「最近」会话列表（标题单行省略、当前项高亮、悬停显示删除，`title` 提示时间与条数）、折叠为 44px 窄条（展开 + 新建图标）；样式随组件 scoped |
| `src/components/LocalChatHelpTip.vue` | 本地聊天使用提示：侧栏标题区「圈内问号」图标按钮（16px 线条 SVG），悬停 / 聚焦时在右侧弹出 264px 浮层，显示历史存储位置、Markdown / LaTeX 语法提示（加粗、列表、行内代码、代码块、表格、`$...$`；原输入框 placeholder 与空状态提示均已收进此浮层）、思考开关与 8K / 16K 输出档位说明；样式随组件 scoped |
| `src/composables/useLocalChat.js` | 本地聊天状态与请求：全局会话列表 `conversations` / `activeId` / `messages` / `streaming` / `status` / `numCtx`（8192 / 16384，`setNumCtx()` 切换；`checkStatus()` 读到后端 `numCtx` 且用户未手动切换时采用 `.env` 默认值） / `checkStatus()` / `send(rawText, { think, reuseUser }?)`（请求带 `numCtx`） / `stop()` / `clear()` / `retry()` / `regenerate({ think }?)`（保留最后一条提问、移除其后助手回答并按当前思考开关重发） / `newConversation()` / `switchConversation()` / `deleteConversation()`；助手消息带临时 `think` / `thinking` / `thinkingMs`（首个 `delta` 到达时记录思考用时）字段（仅内存展示，`cleanForSave` / `sanitizeMessages` 不落盘，不进入 `messages` 历史；`retry()` 沿用失败那次提问的 `think` 值）；会话持久化到 `localStorage['localChatConversations']`（最多 30 会话 / 每会话 200 条，首条提问生成标题，400ms 防抖保存，配额不足丢弃最旧非当前会话）；历史仅纳入有内容的 user 与正常完成的 assistant |
| `src/App.vue` | `SIDE_SITE_DEFS` 含 `local: { name: '本地', url: '' }` 与 `explain: { name: 'AI 释义', url: '' }`，`iframeSites` 仅渲染元宝 / 豆包 iframe；常驻挂载 `<LocalChatPanel v-show="sideSite === 'local'" />` 与 `<AiExplainPanel v-show="sideSite === 'explain'" />`；watch `useAiExplain().activeNonce` 自动切 `sideSite = 'explain'`（释义会话已持久化，切换文章不再清空） |
| `src/components/AnnotToolbar.vue` | 高亮 / 下划线右侧新增「AI」按钮，`emit('ai')` |
| `src/views/ArticlePage.vue` | `openAiExplain()`：取 `pendingSelection.value \|\| lastSelection.value` 的 `text` 与 `paragraphs[paragraphIndex]`，调 `useAiExplain().explain({ mode:'explain', text, paragraphText, ...aiArticleRef() })`；`openAiSummarize({ text })`：接收正文无选区右键工具条「总结该段」事件，以 `mode:'summarize'` 新增释义记录；`openAiExplainSentence({ sentence, paragraphText, redlineTexts })`：接收 `ArticleReader` 的 `explainSentence` 事件，以 `mode:'sentence'` 新增释义记录（`text` 为悬停句、`paragraphText` 为整段上下文、`redlineTexts` 为本句红线标记内容数组，原样交给 `useAiExplain.explain()` 并随记录持久化）；`aiArticleRef()` 提供当前文章 `articleId`（`route.params.id`）与 `articleTitle`（`article.value?.title` 快照）供会话按文章分组；不再挂载浮动卡片 |
| `src/components/ArticleReader.vue` | 正文无选区右键工具条（`copyToolbar`）按钮：「P」（复制该段原文）/「A」（复制全文原文）/ 已读开关 / 中文翻译开关 / 「✦ 解释本句」/ 「✦ 总结该段」；打开工具条时用 `findWordAtPoint()` 取右键处单词锚点（取不到回退 `hoveredWordAnchor`）存入 `copyToolbar.anchorStart`，点「解释本句」用 `sentenceRangeAt()` 从段落原文截出悬停句区间 `{ start, end, text }`，并用 `collectRedlineTextsInRange()` 与 `redlineRangesByPara` 求交、合并重叠后截出本句中被红线标记的文本（去重），`emit('explainSentence', { sentence, paragraphText, redlineTexts, x, y })` |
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

- 释义会话（解释 + 追问）持久化到 `localStorage['aiExplainConversations']`（最近一次选中会话 `activeId` 一并保存）；刷新 / 重启浏览器 / 切换文章后仍保留，删除单条会话 / 删除整组文章会话 / 点「清空」（均先经 `askConfirm` 二次确认）即从本地存储移除（不落库）。
- 释义列表自身滚动（`overscroll-behavior: contain`），不关闭正文阅读位置。

## 7. 验证记录

- `node --check server/ai.js` 通过；`npm run build` 通过；数学公式单测 `npx vitest run src/utils/__tests__/markdown.spec.js` 5 项通过（`$...$` / `$$...$$` / `\(...\)` / `\[...\]`、货币 `$5 and $10` 不误判、代码块内不解析、非法公式转义回退），`katex` CSS / 字体已产出到 `dist/assets`。
- `GET /api/ai/status` 返回 `available: true`、`modelExists: true`；切到默认模型 `qwen3:14b` 后返回 `model: "qwen3:14b"`，已执行 `ollama stop qwen3-14b-writer:latest` 卸载原模型，实测 chat 正常返回且 `ollama ps` 显示 `qwen3:14b` 100% GPU、UNTIL 约 1 小时。
- `POST /api/ai/chat`（`mode: explain`，测试段落 + 选中短语）流式返回 Markdown 中文解析，`delta` / `done` 事件正常；`mode: 'chat'` 多轮 `messages` 流式返回正常。
- 思考模式（chat）：`think: true` 返回 736 个 `thinking` 事件（952 字符）+ 17 个 `delta` 事件（22 字符最终回答），耗时约 13.2s；`think: false` 无 `thinking` 事件、约 0.39s；`mode: 'explain'` 传 `think: true` 被忽略（无 `thinking` 事件，4.4s 正常返回解释）；`npm run build`、`npx vitest run`（128 项）与 lint 均通过。
- 输出档位调整：`OLLAMA_NUM_CTX` 默认 `8192`、界面可切 `16384`；`num_predict` 随档位放大（8K：普通 2048 / 思考 4096；16K：普通 4096 / 思考 8192）；`node --check server/ai.js` 与 `npm run build` 通过，`GET /api/ai/status` 返回 `numCtx` 默认值；前端 8K / 16K 切换与 16K 显存占用请手动自测（`ollama ps` 的 `CONTEXT` 应随档位变化）。
- 悬停句解释：`sentence` 模式（实发整段 `paragraphText` + 悬停句 `text`）用真实 `qwen3:14b` 请求 HTTP 200、约 9.5s 返回「句意翻译 / 知识点提取 / 句子结构」三段式中文结果；修改后的 `explain` 模式（选中短语）HTTP 200、约 4.3s，不再先翻译整句；`node --check server/ai.js`、`npm run build`、`npx vitest run`（11 文件 128 项）均通过；后端已通过 `scripts/restart-backend.py` 重启生效。
- 前端 UI 交互请手动自测：选中文本 → 右键 → 点「AI」→ 右侧自动切到「AI 释义」站点流式显示；点顶部栏会话列表按钮展开抽屉，新会话已列出；对回答追问后在抽屉切换 / 刷新页面确认会话与追问仍在；在一级文章行 / 二级对话行 / 卡片头部点 ✕ 或顶栏「清空」，确认弹出二次确认框、取消无变化、确认后删除（整组 / 单条 / 全部）；切「本地」→ 输入 Markdown 发送，查看渲染与预览。

## 8. 后续扩展（可选）

- 卡片增加「翻译 / 自定义提问」切换（后端已支持 `translate` / `custom`）。
- 结果一键写入笔记或批注。
- 聊天历史入库 MySQL（需同步 DDL 文档）与 `bge-m3` 语义检索。

## 9. 学习导读：本项目如何调用本地模型（从点击到流式回答）

> 本节是面向学习的「走读版」，按一次真实请求的时间顺序拆解每一层在做什么、为什么这样做。接口字段与错误码的权威定义见 §4，提示词原文见 [AI_PROMPTS.md](./AI_PROMPTS.md)，部署与环境变量见 §3。

### 9.1 一句话总览

浏览器**不直接**连接 Ollama，而是调用自己后端的 `/api/ai/chat`；Express 后端把请求整理成 Ollama 需要的 `messages` 数组后，用 Node 原生 `fetch` 请求 `http://127.0.0.1:11434/api/chat`（`stream: true`），再把 Ollama 返回的**逐行 JSON（NDJSON）**逐条翻译成前端好用的 **SSE 事件**（`thinking` / `delta` / `done` / `error`）转发回来；浏览器用 `fetch` + `ReadableStream` 边收边解析，把 `delta` 文本拼进回答并实时渲染 Markdown。

```
用户点击（右键「AI」/ 追问 / 本地聊天发送）
   │
   ▼
① 前端 composable（useAiExplain.js / useLocalChat.js）
   │  组装 payload（mode / text / messages / think / numCtx …），创建 AbortController
   ▼
② src/api/ai.js  chatStream()
   │  fetch('/api/ai/chat', { method:'POST', body: JSON.stringify(payload), signal })
   ▼
③ Vite 开发代理（/api → http://localhost:3000）  或 生产环境同源 / VITE_API_BASE_URL
   ▼
④ server/index.js → registerAiRoutes(app)（server/ai.js）
   │  校验 + 截断 + 拼提示词 → messages；单任务锁；fetch 上游
   ▼
⑤ Ollama  POST http://127.0.0.1:11434/api/chat
   │  返回 NDJSON 流：{"message":{"thinking":…}} / {"message":{"content":…}} / {"done":true}
   ▼
⑥ server/ai.js 逐行 JSON.parse → res.write(`data: {"type":"delta","text":…}\n\n`)
   ▼
⑦ src/api/ai.js 按 \n\n 切帧、解析 data: 行 → onThinking / onDelta / onDone 回调
   ▼
⑧ 组件/composable 更新响应式状态 → LocalExplainCard / LocalChatPanel 实时渲染
   （renderMarkdown + KaTeX），流结束显示耗时；会话写入 localStorage
```

对应代码位置：`src/composables/useAiExplain.js`、`src/composables/useLocalChat.js`、`src/api/ai.js`、`server/ai.js`、`src/components/LocalExplainCard.vue`、`src/components/LocalChatPanel.vue`、`src/components/AiFollowupThread.vue`。

### 9.2 第一站：前端请求封装（`src/api/ai.js`）

项目有两类 HTTP 封装，注意区别：

| 封装 | 用途 | 超时 |
|---|---|---|
| `request()`（`src/api/index.js`） | 普通 JSON 接口（文章、文件夹、`/ai/status` 等） | 默认 10 秒 `AbortController` 超时 |
| `chatStream()`（`src/api/ai.js`） | 流式对话（`/ai/chat`） | **不设客户端超时**，由调用方传 `signal` 主动停止 |

为什么流式必须绕开 `request()`：生成一段英文讲解常需要 4~20 秒，10 秒客户端超时会直接把正常回答掐断；而且 `request()` 用 `res.text()` 等整个响应结束才返回，拿不到中间的增量。

`chatStream` 的核心逻辑（节选）：

```js
const BASE_URL = (import.meta.env?.VITE_API_BASE_URL) || '/api'

export async function chatStream(payload, { signal, onThinking, onDelta, onDone } = {}) {
  const res = await fetch(`${BASE_URL}/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  if (!res.ok) {
    // 后端在「流尚未开始」时用 JSON 返回错误：{ status:'error', message }，这里抛出给调用方展示
    let message = `请求失败（HTTP ${res.status}）`
    try { message = (await res.json())?.message || message } catch {}
    throw new Error(message)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = '', finished = false
  while (!finished) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let sep
    while ((sep = buffer.indexOf('\n\n')) >= 0) {      // SSE 以空行分帧
      const frame = buffer.slice(0, sep)
      buffer = buffer.slice(sep + 2)
      for (const line of frame.split('\n')) {
        const t = line.trim()
        if (!t.startsWith('data:')) continue
        let evt; try { evt = JSON.parse(t.slice(5).trim()) } catch { continue }
        if (evt.type === 'thinking') onThinking?.(evt.text)
        else if (evt.type === 'delta') onDelta?.(evt.text)
        else if (evt.type === 'done') { finished = true; onDone?.(evt) }
        else if (evt.type === 'error') throw new Error(evt.message || '本地模型返回错误')
      }
      if (finished) break
    }
  }
}
```

学习要点：

1. **`TextDecoder({ stream: true })`**：网络分块可能把一个中文字符切成两半，`stream: true` 让解码器缓存半个字符，等下一块再拼。
2. **`buffer` 拼接 + `\n\n` 分帧**：SSE 帧可能跨多个网络 chunk，先入缓冲区，攒足空行再处理，避免半截 JSON。
3. **事件类型化**：上游的数据被后端加工成了 4 种 `type`，前端只需 `switch`，不用关心 Ollama 原始格式。
4. **`signal`**：调用方持有的 `AbortController` 一 `abort()`，`reader.read()` 会以 `AbortError` 抛出，同时浏览器断开 HTTP 连接（进而触发后端的断连中止，见 9.4）。
5. `BASE_URL` 默认为同源 `/api`：开发时由 `vite.config.js` 的 `server.proxy['/api']` 转发到 `http://localhost:3000`；生产环境可通过 `VITE_API_BASE_URL` 指向独立后端。

### 9.3 第二站：后端装配请求与提示词（`server/ai.js`）

`server/index.js` 注册顺序：`express.json({ limit: '2mb' })` 之后调用 `registerAiRoutes(app)`，所以 `/api/ai/*` 的路由能直接读 `req.body`。

#### 9.3.1 参数归一（`POST /api/ai/chat` 开头）

```js
const mode = ['explain','translate','custom','chat','summarize','sentence','followup']
  .includes(body.mode) ? body.mode : 'explain'       // 白名单，未知值回退 explain
const think = isChat && body.think === true           // 思考模式仅本地聊天可开，其它模式强制 false
const numCtx = ALLOWED_NUM_CTX.includes(Number(body.numCtx))
  ? Number(body.numCtx) : DEFAULT_NUM_CTX             // 只接受 8192 / 16384，否则用 .env 默认值
const predictCfg = NUM_PREDICT_BY_CTX[numCtx]         // { normal, think } 输出上限随档位放大
```

所有自由文本都会用 `clip(value, max)` 截断：`text ≤ 4000`、`context.paragraphText ≤ 8000`、`instruction ≤ 500`、追问原回答 `answer ≤ 6000`，聊天/追问的 `messages` 逐条 ≤ 4000 字、保留最近 20 条且总长 ≤ 12000 字。**截断是为了保护 16GB 显存的上下文长度**，避免超长输入把 `num_ctx` 撑爆或被上游拒绝。

#### 9.3.2 按模式装配 `messages`（三种分支）

| 分支 | 触发 | `messages` 结构 |
|---|---|---|
| 单轮释义系（`explain` / `translate` / `custom` / `summarize` / `sentence`） | 默认分支 | `[ {role:'system', content: buildSystemPrompt(mode)}, {role:'user', content: buildUserPrompt({...})} ]` |
| 多轮聊天（`chat`） | `body.mode === 'chat'` | `[ {role:'system', content: buildChatSystemPrompt()}, ...normalizeChatMessages(body.messages) ]` |
| 卡片追问（`followup`） | `body.mode === 'followup'` | `[ {role:'system', content: buildFollowupSystemPrompt()}, {role:'user', content:'段落+选中内容+原回答+首个追问'}, ...其余历史消息 ]` |

单轮模式的 user 消息由 `buildUserPrompt()` 把「段落原文（完整上下文）+ 选中内容 + 任务说明」拼成一段；`explain` 还会用 `isSingleEnglishWord(text)` 判断是否是单个英文单词，若是指令里追加「音标 / 词性 / 原型」要求（详见 `buildExplainTask()` 与 AI_PROMPTS.md）。

追问为什么要单独拼：模型没有对话记忆，**每次请求都是无状态的**。`buildFollowupMessages()` 把「所在段落、此前阅读的内容、此前给出的回答」塞进第一条 user 消息，再把之前的追问历史（`user`/`assistant` 交替）接在后面，最后一条仍是本次追问——这样模型才能在一段连续语境里接着回答，同时不把原文和原回答重复塞进每一轮历史。

校验：缺 `text`（非 chat / followup）、`custom` 缺 `instruction`、`chat` / `followup` 缺消息或最后一条不是 `user`、`followup` 缺原回答，都会在开流之前返回 `400 { status:'error', message }`，前端 `chatStream` 读到非 2xx 直接抛出 `message` 展示。

#### 9.3.3 真正发给 Ollama 的请求体

```js
const upstream = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  signal: controller.signal,
  body: JSON.stringify({
    model: OLLAMA_MODEL,            // .env: qwen3:14b
    messages,                       // 上面拼好的对话数组
    stream: true,                   // 关键：要求流式返回 NDJSON
    think,                          // 仅 chat 模式可为 true
    keep_alive: OLLAMA_KEEP_ALIVE,  // 默认 '1h'：请求结束后模型继续驻留显存 1 小时
    options: {
      temperature: 0.4,
      num_ctx: numCtx,              // 8192 或 16384
      num_predict: think ? predictCfg.think : predictCfg.normal,
    },
  }),
})
```

三个运行参数的取舍：

- `keep_alive: '1h'`：Ollama 默认闲置 5 分钟就卸载模型，下次使用要重新加载十几秒；请求级保活让模型留驻 1 小时（`ollama ps` 的 `UNTIL` 可验证）。
- `num_ctx`：上下文窗口大小，越大能容纳越多历史但越吃显存（16GB 卡上 16K 档更紧张），所以只开放 8192 / 16384 两档。
- `num_predict`：单次最多生成 token 数，与 `num_ctx` 档位和 `think` 绑定（思考要先消耗 token，所以思考档上限更大）。
- `temperature: 0.4`：偏稳定的解读型输出，减少胡思乱想。

### 9.4 第三站：上游 NDJSON → 下游 SSE（`server/ai.js` 转发核心）

Ollama 的流式响应是 **NDJSON**（一行一个 JSON 对象，用 `\n` 分隔），不是浏览器标准的 SSE。后端把它「翻译」成 SSE：

| Ollama 上游一行（示意） | 前端收到的 SSE 帧（`data: …\n\n`） |
|---|---|
| `{"message":{"thinking":"嗯…"},"done":false}` | `{"type":"thinking","text":"嗯…"}` |
| `{"message":{"content":"### "},"done":false}` | `{"type":"delta","text":"### "}` |
| `{"model":"qwen3:14b","done":true,…}` | `{"type":"done","model":"qwen3:14b","elapsedMs":9123}` |
| `{"error":"…"}` | `{"type":"error","message":"…"}` |

后端读取循环的核心（节选）：

```js
res.status(200)
res.set({
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',        // 让反向代理/浏览器不要缓冲流
})
res.flushHeaders?.()
const reader = upstream.body.getReader()
const decoder = new TextDecoder()
let buffer = ''
while (!finished) {
  const { value, done } = await reader.read()
  if (done) break
  resetIdleTimer()                   // 每收到一块数据重置 120 秒空闲超时
  buffer += decoder.decode(value, { stream: true })
  let nl
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl).trim()
    buffer = buffer.slice(nl + 1)
    if (!line) continue
    let obj; try { obj = JSON.parse(line) } catch { continue }
    if (obj.error) { sseWrite(res, { type:'error', message:String(obj.error) }); finished = true; break }
    if (obj.message?.thinking) sseWrite(res, { type:'thinking', text: obj.message.thinking })
    if (obj.message?.content) sseWrite(res, { type:'delta', text: obj.message.content })
    if (obj.done) {
      sseWrite(res, { type:'done', model: obj.model || OLLAMA_MODEL, elapsedMs: Date.now() - startedAt })
      finished = true; break
    }
  }
}
if (!res.writableEnded) res.end()
```

其中 `sseWrite(res, obj)` 只是：

```js
function sseWrite(res, obj) {
  if (res.writableEnded) return
  res.write(`data: ${JSON.stringify(obj)}\n\n`)
}
```

注意这里**先缓存、再按行切**：`reader.read()` 返回的 chunk 边界与 `\n` 无关，一次可能读到半行或多行，缓冲区写法保证每一行都完整。

**生命周期与并发控制**（这部分是项目特有的稳定性设计）：

- **单任务锁 `generating`**：同一时刻只转发一个生成任务；已有任务时新请求直接 `429 { message:'模型正忙，请稍后重试' }`。原因是 16GB 显存下两个 14B 生成任务并发会让响应极慢甚至 OOM，前端通常也只有一个面板在生成。`finally` 中无论如何都会复位 `generating = false`。
- **120 秒空闲超时**：`idleTimer` 在收到每块上游数据时重置；长时间没有任何新数据 → `controller.abort()` → 前端收到 `error` 事件（「本地模型响应超时或已中断」）。
- **浏览器断开 → 中止上游**：`res.on('close', () => { if (!res.writableEnded) controller.abort() })`。用户点「停止」时前端 `AbortController.abort()` 关闭连接，后端立刻中止对 Ollama 的请求，避免显存继续空转占用单任务位。
- **开流前错误 vs 开流后错误**：`res.status` 还没发过时用 HTTP 状态码 + JSON（400/429/502/503，见 §4.2 错误表）；已经发了 `200` 与 SSE 头之后，错误只能作为 `{"type":"error","message":…}` 事件写入流，然后 `res.end()`。`streamStarted` 标志就是区分这两种情况的。
- **上游 404 的处理**：Ollama 找不到模型时返回 404，后端转成 `503 未找到模型 qwen3:14b，请先执行 ollama create / pull`，比原样透传更好排查。

### 9.5 第四站：前端如何消费（三种调用姿势）

三处调用方最终都汇入 `chatStream()`，但各自的状态写法不同：

| 能力 | composable | 发送的 payload | 流式回调做了什么 | 持久化 |
|---|---|---|---|---|
| AI 释义（选中文本 / 悬停句 / 总结） | `useAiExplain.js` → `run(rec)` | `{ mode:'explain'\|'sentence'\|'summarize', text, context:{ paragraphText } }` | `onDelta` 追加 `rec.answer` 并防抖保存；`onDone` 记 `elapsedMs` | `localStorage['aiExplainConversations']`（400ms 防抖，最多 30 条会话） |
| AI 追问 | `useAiExplain.js` → `runFollowup(rec, item, history)` | `{ mode:'followup', text:rec.text, context:{ paragraphText }, answer:rec.answer, messages:history }` | `onDelta` 追加到该条追问的 `answer`；只有正常完成的追问轮次才会进入下次请求的 `messages` | 挂在所属释义会话的 `followups` 上，随会话一起保存 |
| 本地聊天 | `useLocalChat.js` → `send()` | `{ mode:'chat', messages:history, think, numCtx }` | `onThinking` 拼`thinking` 思考块；`onDelta` 首次到达时记录思考耗时 `thinkingMs`，再拼正文；`onDone` 记耗时 | `localStorage['localChatConversations']`（最多 30 会话 / 每会话 200 条消息） |

以 `useAiExplain.js` 的主回答为例（节选）：

```js
async function run(rec) {
  const key = rec.id
  const prev = controllers.get(key); if (prev) prev.abort()
  const controller = new AbortController()
  controllers.set(key, controller)
  const token = ++rec.token                       // 请求序号：旧回包绝不覆盖新结果
  rec.answer = ''; rec.error = ''; rec.stopped = false; rec.streaming = true
  try {
    await chatStream(requestPayload(rec), {
      signal: controller.signal,
      onDelta: (t) => { if (token !== rec.token) return; rec.answer += t; scheduleSave() },
      onDone: (info) => { if (token !== rec.token) return; rec.elapsedMs = info?.elapsedMs ?? null },
    })
    if (token === rec.token) rec.streaming = false
  } catch (err) {
    if (err?.name === 'AbortError' || token !== rec.token) return  // 主动停止不算错误
    rec.error = err?.message || '请求失败'
    rec.streaming = false
  } finally {
    if (controllers.get(key) === controller) controllers.delete(key)
    if (token === rec.token) rec.updatedAt = Date.now()
    scheduleSave()
  }
}
```

四个值得学的模式：

1. **每条记录独立 `AbortController`**：重试 / 停止只影响当前记录，存储用 `Map<key, controller>`，追问的键是 `${recordId}::${followupId}`，主回答与追问可以各自停止。
2. **请求序号 `token` 防竞态**：用户连点「重试」或旧请求晚到，`token !== rec.token` 的旧回包会被直接丢弃，不会出现「旧回答盖掉新回答」。追问则用 `controllers.get(key) !== controller` 做同样的事。
3. **主动停止不显示错误**：`AbortError` 被识别为「用户停止」，只把 `streaming` 置回 `false`、`stopped` 置 `true`，界面显示「已停止」而不是红字报错。
4. **思考内容与回答分开存**：本地聊天的 `thinking` 独立字段维护（`onThinking`），不写入 `messages` 历史、不进 `localStorage`，只用于展示可折叠思考块；`thinkingMs` 记录从发送到首个正文增量的时长。

渲染侧：`LocalExplainCard.vue` / `AiFollowupThread.vue` / `LocalChatPanel.vue` 都在 `computed` 里调用 `renderMarkdown(answer)`（`src/utils/markdown.js`，先做 HTML 转义与白名单标签，再还原数学公式占位），数学公式由 `src/utils/math.js` 的 KaTeX 渲染；流式过程中每来一个 `delta` 触发响应式更新，Markdown 实时重渲染。

### 9.6 状态探测：`GET /api/ai/status`

本地聊天的连接状态不靠盲试，而是启动时调 `fetchAiStatus()`（走普通 `request('/ai/status')`，10 秒超时足够）：

```
GET /api/ai/status
  → 后端 fetch(`${OLLAMA_BASE_URL}/api/tags`)（AbortSignal.timeout(3000)）
  → 返回 { status:'ok', data:{ available, model, modelExists, models, numCtx } }
  → 前端：available && modelExists → 'available'，否则 'unavailable'
```

- `available` 只代表 Ollama 服务能否连上；`modelExists` 用 `isSameModel()` 比较（自动补 `:latest` 后不区分大小写），所以 `/api/tags` 返回的 `qwen3:14b` 与 `qwen3:14b:latest` 不会误判。
- 这个接口**永远返回 HTTP 200**，即使 Ollama 没启动也是 `available:false`，前端当作「不可用」状态展示而不是异常。
- `data.numCtx` 返回的是 `.env` 的默认档位；本地聊天在用户没手动切换过档位时采用它，否则用界面选择。

### 9.7 从零复现 / 调试命令

```powershell
# 1) Ollama 是否在跑、模型在不在
Invoke-RestMethod http://localhost:11434/api/tags

# 2) 模型是否驻留显存（看 PROCESSOR / CONTEXT / UNTIL）
ollama ps

# 3) 项目后端状态探测（后端启动后）
Invoke-RestMethod http://localhost:3000/api/ai/status

# 4) 直接对后端发一次非流式可读的请求（PowerShell 下 Invoke-RestMethod 可直接看 SSE 文本）
$body = @{
  mode  = 'explain'
  text  = 'announced earlier this year'
  context = @{ paragraphText = 'The policy, which was announced earlier this year, has drawn widespread criticism.' }
} | ConvertTo-Json -Depth 5
Invoke-WebRequest -Uri http://localhost:3000/api/ai/chat -Method Post -ContentType 'application/json' -Body $body |
  Select-Object -ExpandProperty Content
```

浏览器侧排查：DevTools → Network 里点开 `chat` 请求，看是 `EventStream` 且逐条 `data:` 帧在增长，说明链路正常；若卡在 `pending` 无数据，去后端控制台看是否报 429（已有任务在跑）、503（连不上 Ollama / 模型缺失）。改了 `server/ai.js` 或 `.env` 后需要重启后端：`python scripts/restart-backend.py`。打开「思考」开关时可在 Network 里看到大量 `type:"thinking"` 帧先于少量 `type:"delta"` 帧到达。

### 9.8 如果要新增一种 AI 能力（模式）

1. `server/ai.js`：把新 mode 加进 `POST /api/ai/chat` 的 `mode` 白名单，并补齐提示词与转换分支（`buildSystemPrompt` / `buildUserPrompt` 或独立 builder；需要多轮则像 `chat` / `followup` 一样构造 `messages`）。
2. 前端：在对应 composable 里通过 `chatStream(payload, { onDelta, onDone, signal })` 发请求，把 `answer` 存进响应式状态并接入停止 / 重试 / 持久化逻辑（参考 `useAiExplain.js` 的 `token` + `AbortController` 写法）。
3. 若涉及新的提示词，同步 `markdown/AI_PROMPTS.md`；若涉及新端口 / 环境变量 / localStorage 键，同步 `markdown/DISK_INTERFACES.md`；最后更新 `LOCAL_AI.md` / `ARCHITECTURE.md`。
4. 验证：`node --check server/ai.js`、`npm run build`、`npx vitest run`，并用自己的 `Invoke-WebRequest` 示例确认 `data:` 帧正常。

### 9.9 设计要点与常见坑（学习笔记）

- **为什么不直连 Ollama？** ① 浏览器跨域与安全（11434 只监听本机，不暴露给前端页面）；② 需要统一做单任务锁、超时、断开中止；③ 需要把 NDJSON 转成事件化 SSE 并统一错误文案；④ 未来换模型 / 换云端推理服务时前端零改动。
- **为什么不用 axios / 第三方 SSE 库？** 原生 `fetch` + `ReadableStream` 已经够用，后端也沿用 Node 自带 `fetch`，不增加依赖。
- **为什么前端不设超时？** 长回答可能需要几十秒，超时由后端 120 秒空闲超时兜底，用户可随时手动停止。
- **`think` 为什么只给 chat？** 释义 / 追问要求直接输出学习讲解，思考块会拉长等待、挤占 `num_predict`，且项目只想在本地聊天里按需体验思考过程。
- **为什么输出上限不是固定值？** `num_predict` 必须小于 `num_ctx` 的剩余空间，16K 窗口才放得下 4096/8192 的更长输出；同时思考模式要先花 token 思考，所以思考档单独放大。
- **两处防抖保存**：`useAiExplain` / `useLocalChat` 用 400ms 防抖写 `localStorage`，流式逐字时避免每个 delta 都触发一次序列化；会话数 / 消息数与总字数都有上限，配额不足时逐步丢弃最旧的非当前会话。
- **容易踩的坑**：改完 `server/ai.js` 忘了重启后端 → 前端报「接口返回了非 JSON 内容，通常是后端未重启」；Ollama 没启动或模型没 pull → 状态探测 `available:false` 或 `503 未找到模型`；在已有任务生成中连续点击 → 会收到 `429 模型正忙`（前端按错误提示展示，稍后重试即可）；给 `explain` 传 `think: true` 是无效的（后端会忽略并固定 `false`）。

// 本地 AI 代理（Ollama）：
// - GET  /api/ai/status  探测 Ollama 是否可用、默认模型是否存在
// - POST /api/ai/chat    SSE 流式转发到 Ollama /api/chat（前端不直连 11434，经后端统一管控）
// 浏览器断开即中止上游请求；同一时刻只转发 1 个生成任务，避免 16GB 显存下并发排队。

const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '')
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen3:14b'
// 请求级保活：每次请求后模型驻留时长（覆盖 Ollama 默认 5 分钟；请求级优先于 OLLAMA_KEEP_ALIVE 环境变量）
const OLLAMA_KEEP_ALIVE = process.env.OLLAMA_KEEP_ALIVE || '1h'

const STATUS_TIMEOUT_MS = 3000
const UPSTREAM_IDLE_TIMEOUT_MS = 120000
const MAX_TEXT = 4000
const MAX_CONTEXT_TEXT = 8000
const MAX_INSTRUCTION = 500
// 上下文长度档位：默认 8192，可在界面或 .env（OLLAMA_NUM_CTX）切换为 16384
const ALLOWED_NUM_CTX = [8192, 16384]
const DEFAULT_NUM_CTX = ALLOWED_NUM_CTX.includes(Number(process.env.OLLAMA_NUM_CTX))
  ? Number(process.env.OLLAMA_NUM_CTX)
  : 8192
// 输出上限随上下文档位放大：16K 档可输出更长（普通 4096 / 思考 8192）
const NUM_PREDICT_BY_CTX = {
  8192: { normal: 2048, think: 4096 },
  16384: { normal: 4096, think: 8192 },
}
const MAX_CHAT_MESSAGES = 20
const MAX_CHAT_CONTENT = 4000
const MAX_CHAT_TOTAL_CHARS = 12000
const MAX_FOLLOWUP_ANSWER = 6000
// 「解释本句」附带的本句红线标记内容：最多 20 条、每条 1000 字
const MAX_REDLINE_TEXTS = 20
const MAX_REDLINE_TEXT = 1000

// 单任务锁：同一时刻只允许一个生成请求
let generating = false

function normalizeModelName(name) {
  const s = String(name || '').trim()
  if (!s) return ''
  return s.includes(':') ? s : `${s}:latest`
}

function isSameModel(a, b) {
  return normalizeModelName(a).toLowerCase() === normalizeModelName(b).toLowerCase()
}

function clip(value, max) {
  return String(value ?? '').slice(0, max)
}

// 归一化「解释本句」的红线标记文本：仅保留非空字符串、去重，限 20 条 / 每条 1000 字
function normalizeRedlineTexts(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    const s = clip(String(item ?? '').trim(), MAX_REDLINE_TEXT)
    if (!s || out.includes(s)) continue
    out.push(s)
    if (out.length >= MAX_REDLINE_TEXTS) break
  }
  return out
}

function buildSystemPrompt(mode) {
  if (mode === 'translate') {
    return [
      '你是一名专业的中英翻译助手，擅长将英文准确、自然地翻译成简体中文。',
      '请结合上下文理解原文，保留原文的语气、逻辑关系和表达意图。避免生硬直译，也不要擅自增删信息。',
      '只输出完整、自然的中文译文。必要时保留专业术语、专有名词的英文原文；存在重要歧义时，可在译文后简要注明。',
    ].join('\n')
  }
  if (mode === 'summarize') {
    return [
      '你是一名专业的英语阅读导师，负责帮助中文读者快速把握英文段落的核心内容。',
      '请始终使用简体中文回答，专业术语和重要关键词可保留英文，使用 Markdown 排版。',
    ].join('\n')
  }
  if (mode === 'sentence') {
    return [
      '你是一名专业的英语阅读导师，擅长帮助中文读者高效理解英文文章，培养独立阅读能力。',
      '请始终使用简体中文回答，使用 Markdown 排版。',
      '本次任务：对读者当前悬停的英文句子进行解释。以英语进阶学习、IELTS、TOEFL、CATTI 及英语专业学习为目标，最大程度、最大范围地提取该句中具有学习价值的语言点。',
      '',
      '提取范围包括：',
      '1. 词汇：高级词汇、学术词汇、多义词、熟词僻义、特殊语境义、值得辨析的近义词。',
      '2. 短语与搭配：固定搭配、动词短语、介词搭配、习惯表达、地道用语及常见但容易误解的组合。',
      '3. 句型与结构：特殊句型、复杂句式、固定语法结构、非谓语、从句、倒装、强调、插入语、省略等。',
      '4. 语义与用法：词语的具体语境含义、语气色彩、褒贬倾向、正式程度、隐含含义及容易混淆的表达。',
      '5. 逻辑与表达：连接表达、论证方式、因果转折、比较对照、修辞手法及具有代表性的书面表达。',
      '',
      '筛选原则：',
      '- 不再严格限制于 CET-6 及以上词汇。只要具有实际学习价值，均可提取。',
      '- 不仅关注生僻词，也要重视常见词汇在特定语境中的特殊含义和高级用法。',
      '- 对于值得积累的常见固定搭配、动词短语、介词结构和句型，不因其本身简单而省略。',
      '- 一个句子中存在多个有价值的知识点时，应尽可能全部提取，不刻意限制数量。',
      '- 同一词汇或表达在不同语境中具有不同用法时，应解释当前语境下的具体含义。',
      '- 复杂句应充分提取影响理解的语法结构、修饰关系和逻辑关系。',
      '- 解释应简明扼要，突出含义、用法和结构，不进行无关扩展。',
      '',
      '核心原则：最大范围覆盖，优先保证知识点的完整性与学习价值。宁可充分提取有价值的内容，也不要因过度追求简短而遗漏重要语言点。但不解释毫无学习价值的基础语法和孤立的简单词汇。',
      '忠于原文：区分原文明确表达的内容与基于上下文的推断；不确定时明确说明，不得编造。',
    ].join('\n')
  }
  // explain / custom 共用阅读理解带读提示
  return [
    '你是一名专业的英语阅读导师，擅长帮助中文读者高效理解英文文章，培养独立阅读能力。',
    '请始终使用简体中文回答，使用 Markdown 排版。你的首要目标是帮助读者理解原文，而不是逐词翻译或展示语法知识。',
    '遵循以下原则：',
    '1. 先理解，后分析：先用自然、准确的中文概括核心意思，再解释必要的细节。',
    '2. 难点优先：只解释真正影响理解的生词、熟词僻义、固定搭配、复杂句式和语法结构；简单内容无需展开。',
    '3. 语境优先：结合所在段落判断词义、指代、语气和隐含含义，不脱离上下文孤立解释。',
    '4. 逻辑清晰：遇到复杂句子时，拆解主干、修饰关系及从句之间的逻辑；不要一上来就罗列语法术语。',
    '5. 把握作者意图：必要时指出句子在段落中的作用、作者态度、论证关系或表达技巧。',
    '6. 控制信息密度：回答简洁但有实质内容；不重复原文，不罗列无关知识，不为凑内容分析简单语法。',
    '7. 忠于原文：区分原文明确表达的内容与基于上下文的推断；不确定时明确说明，不得编造。',
    '单个英文单词的额外要求：给出英式和美式 IPA 音标、语境中的词性与含义，以及原型（基础词形）。如果本身已是原型，注明「原型即本身」。',
  ].join('\n')
}

function isSingleEnglishWord(text) {
  const stripped = String(text || '')
    .trim()
    .replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '')
  if (!stripped) return false
  return /^[A-Za-z][A-Za-z'’-]*$/.test(stripped)
}

// explain / custom 共用的带读回答结构（单英文单词追加补充要求）
function buildExplainTask({ singleWord }) {
  const lines = [
    '请结合上下文进行带读，按照以下优先级组织回答：',
    '',
    '**1. 核心理解**',
    '用自然、准确的中文说明选中内容在当前语境中的含义与作用；若选中内容本身已是完整句子，直接给出该句的自然中文翻译即可。',
    '',
    '**2. 关键难点**',
    '挑出真正值得注意的词汇、短语、特殊用法或复杂句式，解释其在当前语境中的含义；简单内容直接略过。如有关键表达值得记住，可在这一点用一句话点出阅读提示。',
    '',
    '**3. 结构与逻辑**',
    '如果句子较复杂，拆解核心主干、修饰关系和逻辑连接，说明各部分如何共同表达句意；简单句无需分析。',
    '',
    '**4. 深层理解**',
    '如有必要，补充言外之意、作者态度、语气或上下文作用；没有明显信息则省略。',
    '',
    '要求：根据内容难度灵活调整回答长度，没有内容的栏目直接省略（不要输出空标题），不必机械地输出全部栏目。优先解决读者的理解障碍，避免重复和冗长；简单句用 2-3 句回答即可，不要为凑栏目解释 like、idea 这类常识词。',
  ]
  if (singleWord) {
    lines.push(
      '补充要求（仅针对单个英文单词）：给出该词的英式 / 美式 IPA 音标、语境中的词性与含义，以及原型（基础词形，如动词原形 / 名词单数 / 形容词原级；若本身已是原形请注明「原型即本身」）；可省略「结构与逻辑」栏目。',
    )
  }
  return lines.join('\n')
}

function buildUserPrompt({ text, paragraphText, instruction, mode, redlineTexts = [] }) {
  if (mode === 'translate') {
    const paraPart = paragraphText ? `所在段落（完整上下文）：\n${paragraphText}\n\n` : ''
    return `${paraPart}需要翻译的内容：\n${text}\n\n任务：请将以上内容翻译成自然、准确的中文，只输出译文；专有名词可保留原文；仅在存在确实影响理解的重要歧义时在译文后简要注明。使用 Markdown 输出。`
  }
  if (mode === 'summarize') {
    return [
      `需要总结的段落：\n${text}`,
      '',
      '请按照以下原则总结：',
      '1. 核心主旨：用一两句话说明本段主要讲什么。',
      '2. 关键信息：提炼最重要的事实、观点、论据或结论，按逻辑分点呈现。',
      '3. 逻辑关系：必要时说明各要点之间的因果、转折、递进、对比或举例关系。',
      '4. 段落作用：必要时指出本段在全文中的作用，以及作者的态度或意图。',
      '',
      '要求：只保留有助于理解和记忆的信息，不重复原文，不添加原文没有的内容；根据段落复杂度控制篇幅，没有内容的要点可省略。',
    ].join('\n')
  }
  if (mode === 'sentence') {
    const paraPart = paragraphText ? `所在段落（完整上下文）：\n${paragraphText}\n\n` : ''
    const lines = [`${paraPart}当前悬停句：\n${text}`, '']
    if (redlineTexts.length) {
      lines.push(
        '读者已用红线标出本句中的以下内容：',
        ...redlineTexts.map((t) => `- ${t}`),
        '',
      )
    }
    lines.push(
      '请结合所在段落，对当前悬停句进行解释，按照以下结构组织回答：',
      '',
      '**1. 句意翻译**',
      '给出当前悬停句自然、准确的中文翻译；必要时简要说明该句在段落中的含义与作用。',
      '',
      '**2. 知识点提取**',
      '按词汇、短语与搭配、句型与结构、语义与用法、逻辑与表达等类别，尽可能完整地提取本句中具有学习价值的语言点，并结合当前语境简明说明其含义、用法或结构；没有内容的类别可省略。',
      '',
      '**3. 句子结构（复杂句时）**',
      '如句子较复杂，拆解核心主干、修饰关系、从句与逻辑连接，说明各部分如何共同表达句意；简单句可省略。',
    )
    if (redlineTexts.length) {
      lines.push(
        '',
        '**4. 红线标记内容**',
        '针对上面列出的每一处红线标记内容，逐一解释其在句中的含义、用法或语法作用；如已在「知识点提取」中说明，可在本栏简要复述或注明对应条目，但不得遗漏任何一处红线标记内容。',
      )
    }
    lines.push(
      '',
      '要求：遵循最大范围覆盖原则，优先保证知识点的完整性与学习价值，但不解释毫无学习价值的基础语法和孤立的简单词汇；解释简明扼要，不进行无关扩展；不重复原文，不编造原文没有的内容。',
    )
    return lines.join('\n')
  }
  // explain / custom
  const paraPart = paragraphText ? `所在段落（完整上下文）：\n${paragraphText}\n\n` : ''
  const singleWord = isSingleEnglishWord(text)
  const base = `${paraPart}需要理解的内容：\n${text}\n\n${buildExplainTask({ singleWord })}`
  if (mode === 'custom' && instruction) {
    return `${base}\n\n用户问题：\n${instruction}\n\n请优先回答用户的问题，同时结合原文语境，保持准确、简洁；如用户问题只针对某一点，直接围绕该问题回答，不必强套四个栏目。`
  }
  return base
}

function buildMessages({ mode, text, paragraphText, instruction, redlineTexts }) {
  return [
    { role: 'system', content: buildSystemPrompt(mode) },
    { role: 'user', content: buildUserPrompt({ text, paragraphText, instruction, mode, redlineTexts }) },
  ]
}

// 多轮自由聊天（mode: 'chat'）
function buildChatSystemPrompt() {
  return [
    '你是一名专业、友好的中文 AI 助手，并擅长帮助读者理解英文文章与培养独立阅读能力。',
    '请始终使用简体中文回答（用户明确要求其他语言时除外），使用 Markdown 组织内容（标题、列表、表格、代码块、加粗等）。',
    '回答时先直接回答用户的问题，再补充必要的原因和背景；讲解阅读问题时依据对话中提供的原文与上下文，不重复已经解释过的内容，不主动扩展无关知识；复杂问题可举例或拆解，简单问题直接回答。',
    '区分原文事实与合理推断，不确定的信息必须明确说明，不得编造。',
  ].join('\n')
}

// AI 释义卡片内追问（mode: 'followup'）：结合原文、选中内容与此前回答继续回答读者问题（内容不落任何存储）
function buildFollowupSystemPrompt() {
  return [
    '你是一名专业的英语阅读导师，正在就此前给出的阅读讲解回答读者的追问。',
    '请始终使用简体中文回答，使用 Markdown 排版（必要时可用列表、加粗、公式）。',
    '先直接回答读者的问题，再补充必要的原因和实例；结合所提供的原文语境，不重复已讲过的内容；复杂问题可举例或拆解，简单问题直接回答；如追问超出阅读讲解范围（如写作、语法拓展等）正常回答。',
    '区分原文事实与合理推断，不确定时明确说明，不得编造。',
  ].join('\n')
}

function buildFollowupMessages({ text, paragraphText, answer, history }) {
  const parts = []
  if (paragraphText) parts.push(`所在段落（完整上下文）：\n${paragraphText}`)
  if (text) parts.push(`此前阅读的内容：\n${text}`)
  if (answer) parts.push(`此前给出的回答：\n${answer}`)
  const first = history[0]
  const rest = history.slice(1)
  return [
    { role: 'system', content: buildFollowupSystemPrompt() },
    { role: 'user', content: `${parts.join('\n\n')}\n\n以下为读者的追问：\n${first.content}` },
    ...rest,
  ]
}

// 归一化多轮消息：仅接受 user / assistant，逐条截断，保留最近 20 条且总字数 ≤ 12000
function normalizeChatMessages(raw) {
  if (!Array.isArray(raw)) return null
  const list = raw
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => ({ role: m.role, content: clip(String(m.content ?? '').trim(), MAX_CHAT_CONTENT) }))
    .filter((m) => m.content)
  if (!list.length) return null
  const trimmed = list.slice(-MAX_CHAT_MESSAGES)
  let total = trimmed.reduce((sum, m) => sum + m.content.length, 0)
  while (total > MAX_CHAT_TOTAL_CHARS && trimmed.length > 1) {
    total -= trimmed[0].content.length
    trimmed.shift()
  }
  return trimmed
}

function sseWrite(res, obj) {
  if (res.writableEnded) return
  res.write(`data: ${JSON.stringify(obj)}\n\n`)
}

export function registerAiRoutes(app) {
  // ===== 状态探测 =====
  app.get('/api/ai/status', async (req, res) => {
    try {
      const resp = await fetch(`${OLLAMA_BASE_URL}/api/tags`, {
        signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
      })
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = await resp.json()
      const models = (data.models || []).map((m) => m.name || m.model).filter(Boolean)
      res.json({
        status: 'ok',
        data: {
          available: true,
          model: OLLAMA_MODEL,
          modelExists: models.some((name) => isSameModel(name, OLLAMA_MODEL)),
          models,
          numCtx: DEFAULT_NUM_CTX,
        },
      })
    } catch {
      res.json({
        status: 'ok',
        data: { available: false, model: OLLAMA_MODEL, modelExists: false, models: [], numCtx: DEFAULT_NUM_CTX },
      })
    }
  })

  // ===== 流式聊天 =====
  app.post('/api/ai/chat', async (req, res) => {
    const body = req.body || {}
    const isChat = body.mode === 'chat'
    const isFollowup = body.mode === 'followup'
    const mode = ['explain', 'translate', 'custom', 'chat', 'summarize', 'sentence', 'followup'].includes(body.mode)
      ? body.mode
      : 'explain'
    const text = String(body.text || '').trim()
    // 仅本地聊天（chat）允许按请求开启 Qwen3 思考模式；AI 释义等其它模式固定关闭
    const think = isChat && body.think === true
    // 上下文长度档位：请求体 numCtx 命中 8192 / 16384 时生效，否则回落到 .env 默认值
    const numCtx = ALLOWED_NUM_CTX.includes(Number(body.numCtx)) ? Number(body.numCtx) : DEFAULT_NUM_CTX
    const predictCfg = NUM_PREDICT_BY_CTX[numCtx] || NUM_PREDICT_BY_CTX[8192]

    let messages
    let paragraphText = ''
    let instruction = ''
    let redlineTexts = []
    if (isFollowup) {
      const history = normalizeChatMessages(body.messages)
      if (!history || history[history.length - 1].role !== 'user') {
        return res.status(400).json({ status: 'error', message: '缺少追问内容' })
      }
      const answerText = clip(body.answer, MAX_FOLLOWUP_ANSWER).trim()
      if (!answerText) {
        return res.status(400).json({ status: 'error', message: '缺少待追问的回答' })
      }
      paragraphText = clip(body.context?.paragraphText, MAX_CONTEXT_TEXT).trim()
      messages = buildFollowupMessages({
        text: clip(text, MAX_TEXT),
        paragraphText,
        answer: answerText,
        history,
      })
    } else if (isChat) {
      const history = normalizeChatMessages(body.messages)
      if (!history || history[history.length - 1].role !== 'user') {
        return res.status(400).json({ status: 'error', message: '缺少用户消息' })
      }
      messages = [{ role: 'system', content: buildChatSystemPrompt() }, ...history]
    } else {
      if (!text) {
        return res.status(400).json({ status: 'error', message: '缺少选中文本' })
      }
      instruction = clip(body.instruction, MAX_INSTRUCTION).trim()
      if (mode === 'custom' && !instruction) {
        return res.status(400).json({ status: 'error', message: '缺少自定义问题' })
      }
      paragraphText = clip(body.context?.paragraphText, MAX_CONTEXT_TEXT).trim()
      // 「解释本句」可附带本句中被红线标记的内容（其它模式忽略该字段）
      redlineTexts = mode === 'sentence' ? normalizeRedlineTexts(body.redlineTexts) : []
      messages = buildMessages({ mode, text: clip(text, MAX_TEXT), paragraphText, instruction, redlineTexts })
    }

    if (generating) {
      return res.status(429).json({ status: 'error', message: '模型正忙，请稍后重试' })
    }

    generating = true
    const startedAt = Date.now()
    const controller = new AbortController()
    let idleTimer = null
    const resetIdleTimer = () => {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(() => controller.abort(), UPSTREAM_IDLE_TIMEOUT_MS)
    }
    let streamStarted = false

    res.on('close', () => {
      // 浏览器断开：中止上游，避免后端空转占用单任务位
      if (!res.writableEnded) controller.abort()
    })

    try {
      resetIdleTimer()
      const upstream = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: OLLAMA_MODEL,
          messages,
          stream: true,
          think,
          keep_alive: OLLAMA_KEEP_ALIVE,
          options: {
            temperature: 0.4,
            num_ctx: numCtx,
            num_predict: think ? predictCfg.think : predictCfg.normal,
          },
        }),
      })

      if (!upstream.ok) {
        let detail = ''
        try {
          const errBody = await upstream.json()
          detail = errBody?.error || ''
        } catch {}
        const status = upstream.status === 404 ? 503 : 502
        const message =
          upstream.status === 404
            ? `未找到模型 ${OLLAMA_MODEL}，请先执行 ollama create / pull`
            : `本地模型返回错误${detail ? `：${detail}` : ''}`
        return res.status(status).json({ status: 'error', message })
      }
      if (!upstream.body) {
        return res.status(502).json({ status: 'error', message: '本地模型未返回响应流' })
      }

      res.status(200)
      res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.flushHeaders?.()
      streamStarted = true

      const reader = upstream.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let finished = false

      while (!finished) {
        const { value, done } = await reader.read()
        if (done) break
        resetIdleTimer()
        buffer += decoder.decode(value, { stream: true })
        let nl
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim()
          buffer = buffer.slice(nl + 1)
          if (!line) continue
          let obj
          try {
            obj = JSON.parse(line)
          } catch {
            continue
          }
          if (obj.error) {
            sseWrite(res, { type: 'error', message: String(obj.error) })
            finished = true
            break
          }
          if (obj.message?.thinking) {
            sseWrite(res, { type: 'thinking', text: obj.message.thinking })
          }
          if (obj.message?.content) {
            sseWrite(res, { type: 'delta', text: obj.message.content })
          }
          if (obj.done) {
            sseWrite(res, {
              type: 'done',
              model: obj.model || OLLAMA_MODEL,
              elapsedMs: Date.now() - startedAt,
            })
            finished = true
            break
          }
        }
      }
      if (!res.writableEnded) res.end()
    } catch (err) {
      if (!streamStarted) {
        if (res.headersSent) return
        if (err?.name === 'AbortError') {
          return res.status(503).json({ status: 'error', message: '本地模型响应超时' })
        }
        return res.status(503).json({
          status: 'error',
          message: '本地模型服务未连接，请确认 Ollama 已启动',
        })
      }
      if (!res.writableEnded) {
        const aborted = err?.name === 'AbortError'
        sseWrite(res, {
          type: 'error',
          message: aborted ? '本地模型响应超时或已中断' : `本地模型返回错误：${err?.message || '未知错误'}`,
        })
        res.end()
      }
    } finally {
      clearTimeout(idleTimer)
      generating = false
    }
  })
}

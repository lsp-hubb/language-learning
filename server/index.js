import express from 'express'
import cors from 'cors'
import 'dotenv/config'
import JSZip from 'jszip'
import crypto from 'node:crypto'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, unlinkSync, statSync, cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pool from './db.js'
import {
  buildAudioSidecar,
  buildExport,
  createImportRouter,
  validateAudioSidecarForImport,
  writeAudioSidecar,
} from './folderBundle.js'
import {
  forceDeleteFolder,
  guardRoot,
  restoreFolder,
  softDeleteFolder,
  withTransaction,
} from './folderDelete.js'
import { parseYoudaoResult } from './youdaoParser.js'
import { buildPrototypeCandidates } from './wordPrototypes.js'
import { registerAiRoutes } from './ai.js'
import {
  normalizeTtsText,
  readTtsDiskFile,
  readTtsDiskHas,
  readTtsDiskSize,
  readTtsKey,
  READ_TTS_DISK,
  READ_TTS_RATE,
  READ_TTS_VOICES,
  writeTtsDiskFile,
} from './ttsCache.js'

const app = express()
const PORT = process.env.SERVER_PORT || 3000

// 手机同步访问控制：仅允许本机与私网来源（阻止恶意网页跨域读取全库数据），
// 二维码携带进程级随机 token（后端重启自动失效），电脑端先从 /api/mobile/lan-info 获取。
const MOBILE_SYNC_TOKEN = crypto.randomBytes(24).toString('hex')
function isAllowedOrigin(origin) {
  if (!origin) return true
  return /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/.test(origin)
}
app.use(cors({ origin: (origin, cb) => cb(null, isAllowedOrigin(origin)) }))
function requireMobileToken(req, res, next) {
  if (!isAllowedOrigin(req.headers.origin)) {
    return res.status(403).json({ status: 'error', message: '禁止跨站访问手机同步接口' })
  }
  if (req.query.token !== MOBILE_SYNC_TOKEN) {
    return res.status(403).json({ status: 'error', message: '同步二维码已失效，请在电脑端重新生成' })
  }
  next()
}
// 文件夹数据包导入：自带 500MB 解析器，必须注册在全局 2mb 解析之前
app.use('/api/folders/import', createImportRouter(pool))

// 音频边车导出（P3）：body 含主包清单，可能 > 2 MB，故挂在全局 express.json(2mb) 之前。
// 回传主包的 exportedAt / source / audioManifest，后端只读磁盘打包，保证边车与主包严格一致。
const MAX_AUDIO_SIDECAR_BYTES = 500 * 1024 * 1024
const audioExportRouter = express.Router()
audioExportRouter.use(express.json({ limit: '500mb' }))
audioExportRouter.post('/', (req, res) => {
  try {
    const { exportedAt, source, audioManifest } = req.body || {}
    if (!exportedAt || typeof exportedAt !== 'string') {
      return res.status(400).json({ status: 'error', message: '缺少主包导出时间（exportedAt）' })
    }
    const sidecar = buildAudioSidecar(source, audioManifest, exportedAt)
    if (sidecar.bytes > MAX_AUDIO_SIDECAR_BYTES) {
      return res.status(413).json({
        status: 'error',
        message: `本文件夹音频约 ${(sidecar.bytes / 1024 / 1024).toFixed(1)} MB，超过单文件 500 MB 上限，请按子文件夹分别导出`,
      })
    }
    res.json(sidecar)
  } catch (err) {
    res.status(err.status || 500).json({ status: 'error', message: err.message })
  }
})
app.use('/api/folders/export-audio', audioExportRouter)

// 音频边车独立导入（文本已先导入、音频后补的可选步骤）：body 仅含 audioSidecar，
// 可能 > 2 MB，挂在全局 express.json(2mb) 之前，自带 500mb。白名单用当前库 live keys，
// 不依赖主包对象——这样音频可以脱离主包单独导入，且仍防止任意 key 落盘。
const audioSidecarImportRouter = express.Router()
audioSidecarImportRouter.use(express.json({ limit: '500mb' }))
audioSidecarImportRouter.post('/', async (req, res) => {
  try {
    const { audioSidecar } = req.body || {}
    const rawBytes = audioSidecar && Array.isArray(audioSidecar.audio)
      ? audioSidecar.audio.reduce((s, a) => s + (typeof a?.audio === 'string' ? a.audio.length : 0), 0)
      : 0
    if (rawBytes > MAX_AUDIO_SIDECAR_BYTES) {
      return res.status(413).json({
        status: 'error',
        message: `音频边车约 ${(rawBytes / 1024 / 1024).toFixed(1)} MB，超过单文件 500 MB 上限，请按子文件夹分别导出`,
      })
    }
    const live = await collectLiveTtsKeys()
    const { audio } = validateAudioSidecarForImport(audioSidecar, live)
    const { written, failed } = writeAudioSidecar(audio)
    res.json({ status: 'ok', data: { written, failed, total: audio.length, liveKeys: live.size } })
  } catch (err) {
    res.status(err.status || 400).json({ status: 'error', message: err.message })
  }
})
app.use('/api/tts/import-sidecar', audioSidecarImportRouter)

// 笔记整篇可能较大：放宽请求体上限（默认 100kb 会先于数据库限制返回 413）
app.use(express.json({ limit: '2mb' }))

// ===== 本地 AI（Ollama 流式代理，见 markdown/LOCAL_AI.md）=====
registerAiRoutes(app)

// 启动时自动迁移：确保 notes / marks 列存在，并把旧库的 notes 从 TEXT 升级为 MEDIUMTEXT
;(async () => {
  try { await pool.query('ALTER TABLE articles ADD COLUMN notes MEDIUMTEXT') } catch (_) {}
  try {
    const [rows] = await pool.query(
      'SELECT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      ['articles', 'notes'],
    )
    if (rows[0] && rows[0].DATA_TYPE !== 'mediumtext') {
      await pool.query('ALTER TABLE articles MODIFY COLUMN notes MEDIUMTEXT COLLATE utf8mb4_unicode_ci NULL')
    }
  } catch (_) {}
  // marks：重点词汇标记状态（JSON 文本），键为 `noteIndex__词汇`，值为 true
  try { await pool.query('ALTER TABLE articles ADD COLUMN marks TEXT') } catch (_) {}
  // note_favorites：笔记卡片收藏（JSON 文本，存被收藏卡片内容的拷贝数组，每个元素为 {english, chinese, vocabItems}）
  try { await pool.query('ALTER TABLE articles ADD COLUMN note_favorites MEDIUMTEXT') } catch (_) {}
  // read_paragraphs：正文段落已读标记（JSON 文本，存已读段下标数组，如 [0,2,5]）
  try { await pool.query('ALTER TABLE articles ADD COLUMN read_paragraphs MEDIUMTEXT') } catch (_) {}
  // type：文章类型（预留字段，现仅普通文章，默认空串）
  try { await pool.query("ALTER TABLE articles ADD COLUMN type VARCHAR(32) DEFAULT ''") } catch (_) {}

  // content：题目原文正文（早期表可能缺失，补齐以保证兼容；新表建表已含，失败可忽略）
  try { await pool.query('ALTER TABLE articles ADD COLUMN content TEXT') } catch (_) {}

  // 一次性迁移：清理历史遗留的「孤儿收藏副本」。
  // 收藏副本存 {english,chinese,vocabItems} 且按完整内容签名判定星标；若副本英文能匹配到
  // 当前某张笔记卡片（忽略大小写 / 引号差异），但完整签名不同，说明该卡片曾重新录入而副本
  // 未同步 —— 按「重新录入即取消收藏」的口径剔除该副本并回写。英文完全对不上的副本保留。
  // 下列解析 / 归一化函数与前端 src/utils/noteParse.js、NotePanel.noteSignature 等价内联
  // （前端模块用无扩展名导入，Node 无法直接解析，故不复用）。
  try {
    const normalizeQuotes = (text) =>
      String(text == null ? '' : text)
        .replace(/[‘’]|&lsquo;|&rsquo;|&#8216;|&#8217;/g, "'")
        .replace(/[“”]|&ldquo;|&rdquo;|&#8220;|&#8221;/g, '"')
    const normKey = (s) =>
      String(s == null ? '' : s).toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    const parseNoteCards = (text) => {
      const src = String(text || '')
      const blocks = /\n\d+\.\s?/.test(src)
        ? src.split(/\n(?=\d+\.\s?)/).filter((b) => b.trim())
        : src.split(/\n\s*\n/).filter((b) => b.trim())
      const out = []
      blocks.forEach((block) => {
        const lines = block.trim().split('\n').map((l) => l.trim()).filter(Boolean)
        if (!lines.length) return
        const english = normalizeQuotes(lines[0].replace(/^\d+\.\s*/, ''))
        const chinese = normalizeQuotes(lines[1] || '')
        const vocabLines = lines.slice(2).filter((l) => l.startsWith('（') || l.startsWith('('))
        const vocabRaw = vocabLines.length
          ? normalizeQuotes(vocabLines.join(' ').replace(/^[（(]|[）)]$/g, '').trim())
          : ''
        out.push({ english, chinese, vocabRaw })
      })
      return out
    }
    const signature = (f) => {
      const v = (f && f.vocabItems) || []
      return JSON.stringify({ e: f && f.english, c: f && f.chinese, v: Array.isArray(v) ? v : [] })
    }
    const parseVocab = (raw) =>
      String(raw || '').split('\\').map((s) => normalizeQuotes(s.trim())).filter(Boolean)

    const [rows] = await pool.query(
      'SELECT id, notes, note_favorites FROM articles WHERE note_favorites IS NOT NULL AND note_favorites <> ? AND notes IS NOT NULL',
      ['[]'],
    )
    let cleaned = 0
    for (const row of rows) {
      let favs
      try { favs = JSON.parse(row.note_favorites) } catch (_) { continue }
      if (!Array.isArray(favs) || !favs.length) continue
      const cards = parseNoteCards(row.notes).map((n) => ({
        english: n.english,
        chinese: n.chinese,
        vocabItems: parseVocab(n.vocabRaw),
      }))
      const sigs = new Set(cards.map(signature))
      const kept = favs.filter((f) => {
        if (!f) return false
        if (sigs.has(signature(f))) return true
        // 仅词汇变化（Backspace 删词 / 纯词汇清理）要保留副本——按约定删词不改变收藏状态；
        // 只有英文匹配且中文也变了（真正重新录入）才判为孤儿剔除。
        const ek = normKey(f.english)
        const ck = normKey(f.chinese)
        const sameEnDiffZh = cards.some((c) => normKey(c.english) === ek && normKey(c.chinese) !== ck)
        return !sameEnDiffZh
      })
      if (kept.length !== favs.length) {
        await pool.query('UPDATE articles SET note_favorites = ? WHERE id = ?', [JSON.stringify(kept), row.id])
        cleaned += favs.length - kept.length
      }
    }
    if (cleaned) console.log(`[迁移] 清理孤儿收藏副本 ${cleaned} 条`)
    await ensureBlocksTable()
  } catch (err) {
    console.warn('[迁移] 孤儿收藏副本清理 / 积木表初始化失败（不影响启动）:', err.message)
  }
})()

// 数字听力积木音频库：mp3 二进制落 MySQL，重启 / 编辑文章 / 清磁盘缓存后仍可复用。
let blocksTablePromise = null
function ensureBlocksTable() {
  if (!blocksTablePromise) {
    blocksTablePromise = pool.query(`
      CREATE TABLE IF NOT EXISTS tts_audio_blocks (
        \`key\` VARCHAR(64) PRIMARY KEY,
        \`text\` VARCHAR(500) NOT NULL,
        \`voice\` VARCHAR(64) NOT NULL,
        \`rate\` VARCHAR(20) NOT NULL DEFAULT '+0%',
        \`audio\` MEDIUMBLOB NOT NULL,
        \`words\` JSON,
        \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch((err) => { blocksTablePromise = null; throw err })
  }
  return blocksTablePromise
}

// ===== 初始化数据库表 =====
app.post('/api/init', async (req, res) => {
  try {
    await ensureBlocksTable()
    await pool.query(`
      CREATE TABLE IF NOT EXISTS folders (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        parent_id VARCHAR(64) DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS articles (
        id VARCHAR(64) PRIMARY KEY,
        title VARCHAR(500) NOT NULL,
        content TEXT,
        folder_id VARCHAR(64) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS annotations (
        id VARCHAR(64) PRIMARY KEY,
        article_id VARCHAR(64) NOT NULL,
        paragraph_index INT NOT NULL,
        start_offset INT NOT NULL,
        end_offset INT NOT NULL,
        text TEXT NOT NULL,
        type VARCHAR(20) NOT NULL,
        color VARCHAR(20) NOT NULL,
        note TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE CASCADE
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS favorites (
        article_id VARCHAR(64) PRIMARY KEY,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE CASCADE
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS canvas_strokes (
        article_id VARCHAR(64) PRIMARY KEY,
        strokes_data JSON NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `)
    // 回收站：添加 deleted_at 字段
    try { await pool.query('ALTER TABLE folders ADD COLUMN deleted_at TIMESTAMP NULL DEFAULT NULL') } catch (_) {}
    try { await pool.query('ALTER TABLE articles ADD COLUMN deleted_at TIMESTAMP NULL DEFAULT NULL') } catch (_) {}
    res.json({ status: 'ok', message: '数据库初始化成功' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 获取所有文件夹（不含回收站） =====
app.get('/api/folders', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, name, parent_id AS parentId, created_at AS createdAt FROM folders WHERE deleted_at IS NULL ORDER BY created_at ASC'
    )
    res.json({ status: 'ok', data: rows })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 导出文件夹数据包（:id 可为真实文件夹 ID 或 root）=====
// 直接返回纯 JSON bundle（不包 status/data），便于前端 blob 下载后文本编辑器可读。
app.get('/api/folders/:id/export', async (req, res) => {
  try {
    const bundle = await buildExport(pool, req.params.id)
    res.json(bundle)
  } catch (err) {
    res.status(err.status || 500).json({ status: 'error', message: err.message })
  }
})

// ===== 手机同步：本机局域网 IPv4 列表（供电脑端生成二维码）=====
// 前端拿到后与自身 location.port 拼出 http://<LAN_IP>:5173/api/mobile/sync；
// 后端仍只监听 127.0.0.1，手机经 Vite 5173 的 /api 代理访问。
app.get('/api/mobile/lan-info', (req, res) => {
  if (!isAllowedOrigin(req.headers.origin)) {
    return res.status(403).json({ status: 'error', message: '禁止跨站获取手机同步令牌' })
  }
  try {
    const ifaces = os.networkInterfaces()
    const ips = []
    for (const entries of Object.values(ifaces)) {
      for (const e of entries || []) {
        if (e.family === 'IPv4' && !e.internal && e.address) ips.push(e.address)
      }
    }
    // 优先常见私网段，去重
    const preferred = (ip) => /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(ip)
    const unique = [...new Set(ips)].sort((a, b) => Number(preferred(b)) - Number(preferred(a)))
    res.json({ status: 'ok', data: { ips: unique, token: MOBILE_SYNC_TOKEN } })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 手机同步包（全量覆盖 / 单文件夹合并 / 单篇文章合并，仅 Andrew 单音色音频）=====
// 复用 folder-bundle v2 + tts-audio-bundle v1，打成 llsync.zip 供手机 APK 扫码下载。
// 可选 ?folderId=<id>：只导出该文件夹及其子文件夹；可选 ?articleId=<id>：只导出该一篇文章
// （含其正文/笔记/批注/收藏/笔迹/已读段与已缓存音频）。手机 H5 按 bundle.source 决定
// 「全量覆盖」「按文件夹粒度合并」还是「按单篇文章粒度合并」，保留其余数据（见 MOBILE_SYNC_ALIGNMENT.md）。
// 可选 ?audio=1：连同已缓存 Andrew 音频生成 audio.json；默认不含音频、不生成 audio.json（包更小更快，
// 手机端保留 IndexedDB 中上次已缓存音频）。后端仍只监听 127.0.0.1，手机经 Vite 5173 代理访问。
// 供电脑端「同步到手机」弹窗选单篇文章：返回全部未删除文章的 id/title/folderId（轻量，不含正文）
app.get('/api/mobile/articles', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, title, folder_id AS folderId FROM articles
       WHERE deleted_at IS NULL ORDER BY title ASC`
    )
    res.json({ status: 'ok', data: rows })
  } catch (err) {
    res.status(err.status || 500).json({ status: 'error', message: err.message })
  }
})

const MOBILE_SYNC_VOICE = 'en-US-AndrewNeural'
app.get('/api/mobile/sync', requireMobileToken, async (req, res) => {
  try {
    const folderId = typeof req.query.folderId === 'string' && req.query.folderId.trim()
      ? req.query.folderId.trim()
      : 'root'
    const articleId = typeof req.query.articleId === 'string' && req.query.articleId.trim()
      ? req.query.articleId.trim()
      : null
    const includeAudio = req.query.audio === '1' || req.query.audio === 'true'
    const bundle = await buildExport(pool, folderId, includeAudio ? [MOBILE_SYNC_VOICE] : [], articleId)
    const sidecar = includeAudio
      ? buildAudioSidecar(bundle.source, bundle.audioManifest, bundle.exportedAt)
      : { audio: [], bytes: 0 }
    const zip = new JSZip()
    zip.file('bundle.json', JSON.stringify(bundle))
    if (includeAudio) zip.file('audio.json', JSON.stringify(sidecar))
    const buffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    })
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="llsync.zip"',
      'Cache-Control': 'no-store',
      'X-Sync-Voice': MOBILE_SYNC_VOICE,
      'X-Sync-Audio': includeAudio ? '1' : '0',
      'X-Sync-Scope': bundle.source.articleId ? 'article' : (bundle.source.folderId === 'root' ? 'root' : 'folder'),
      'X-Sync-Folder-Id': bundle.source.folderId,
      'X-Sync-Article-Id': bundle.source.articleId || '',
      'X-Sync-Counts': JSON.stringify({ ...bundle.counts, audioItems: includeAudio ? sidecar.audio.length : 0 }),
    })
    res.send(buffer)
  } catch (err) {
    res.status(err.status || 500).json({ status: 'error', message: err.message })
  }
})

// ===== 手机 → 电脑回传：仅支持「单篇」或「单文件夹」增量回传收藏与重点 =====
// body: { scope: 'article' | 'folder', articleId?, folderId?, edits: [{ articleId, favoriteAdd, favoriteDel, marks }] }
// favoriteAdd 为收藏内容拷贝 {english, chinese, vocabItems}；favoriteDel 为内容签名数组；
// marks 为 `noteIndex__vocab -> true/false` 覆盖映射。按内容签名增量叠加到数据库现有值，
// 不整体覆盖电脑端其它编辑；范围外文章一律拒绝。
const MOBILE_UPLOAD_MAX_ITEMS = 500
let lastMobileUpload = null // 最近一次手机回传成功结果，供电脑端弹窗轮询展示成功提示
function noteFavSignature(n) {
  return JSON.stringify({ e: n?.english, c: n?.chinese, v: n?.vocabItems || [] })
}
function parseJsonField(text, fallback) {
  try {
    const v = JSON.parse(text)
    return v ?? fallback
  } catch (_) {
    return fallback
  }
}
app.post('/api/mobile/upload-edits', requireMobileToken, async (req, res) => {
  try {
    const { scope, articleId, folderId, edits } = req.body || {}
    if (scope !== 'article' && scope !== 'folder') {
      return res.status(400).json({ status: 'error', message: '回传范围必须是单篇（article）或单文件夹（folder）' })
    }
    if (!Array.isArray(edits) || !edits.length || edits.length > MOBILE_UPLOAD_MAX_ITEMS) {
      return res.status(400).json({ status: 'error', message: '回传内容为空或超出篇数上限' })
    }
    let allowedIds
    if (scope === 'article') {
      if (typeof articleId !== 'string' || !articleId.trim()) {
        return res.status(400).json({ status: 'error', message: '缺少文章 ID' })
      }
      const [rows] = await pool.query('SELECT id FROM articles WHERE id = ? AND deleted_at IS NULL', [articleId.trim()])
      if (!rows.length) return res.status(404).json({ status: 'error', message: '文章不存在或已删除' })
      allowedIds = new Set([rows[0].id])
    } else {
      if (typeof folderId !== 'string' || !folderId.trim() || folderId.trim() === 'root') {
        return res.status(400).json({ status: 'error', message: '单文件夹回传必须指定具体文件夹，不支持全量回传' })
      }
      const [fRows] = await pool.query('SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL', [folderId.trim()])
      if (!fRows.length) return res.status(404).json({ status: 'error', message: '文件夹不存在或已删除' })
      const [allFolders] = await pool.query('SELECT id, parent_id AS parentId FROM folders WHERE deleted_at IS NULL')
      const children = new Map()
      for (const f of allFolders) {
        if (!children.has(f.parentId)) children.set(f.parentId, [])
        children.get(f.parentId).push(f.id)
      }
      const folderSet = new Set()
      const stack = [folderId.trim()]
      while (stack.length) {
        const id = stack.pop()
        if (folderSet.has(id)) continue
        folderSet.add(id)
        stack.push(...(children.get(id) || []))
      }
      const [aRows] = await pool.query('SELECT id, folder_id AS folderId FROM articles WHERE deleted_at IS NULL')
      allowedIds = new Set(aRows.filter((a) => folderSet.has(a.folderId)).map((a) => a.id))
    }
    for (const e of edits) {
      if (!e || !allowedIds.has(e.articleId)) {
        return res.status(400).json({ status: 'error', message: '回传内容超出所选范围' })
      }
    }
    const conn = await pool.getConnection()
    const updated = []
    try {
      await conn.beginTransaction()
      for (const e of edits) {
        const [rows] = await conn.query(
          'SELECT note_favorites, marks FROM articles WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
          [e.articleId]
        )
        if (!rows.length) throw Object.assign(new Error('文章不存在：' + e.articleId), { status: 404 })
        let favorites = parseJsonField(rows[0].note_favorites, [])
        if (!Array.isArray(favorites)) favorites = []
        let marks = parseJsonField(rows[0].marks, {})
        if (!marks || typeof marks !== 'object' || Array.isArray(marks)) marks = {}

        const del = new Set((Array.isArray(e.favoriteDel) ? e.favoriteDel : []).map(String))
        favorites = favorites.filter((f) => !del.has(noteFavSignature(f)))
        const existingSigs = new Set(favorites.map(noteFavSignature))
        for (const f of Array.isArray(e.favoriteAdd) ? e.favoriteAdd : []) {
          if (!f || typeof f.english !== 'string') continue
          const copy = {
            english: f.english,
            chinese: typeof f.chinese === 'string' ? f.chinese : '',
            vocabItems: Array.isArray(f.vocabItems) ? f.vocabItems.filter((v) => typeof v === 'string') : [],
          }
          const sig = noteFavSignature(copy)
          if (existingSigs.has(sig)) continue
          existingSigs.add(sig)
          favorites.push(copy)
        }
        const eMarks = e.marks && typeof e.marks === 'object' && !Array.isArray(e.marks) ? e.marks : {}
        for (const [k, v] of Object.entries(eMarks)) {
          if (v) marks[k] = true
          else delete marks[k]
        }
        await conn.query(
          'UPDATE articles SET note_favorites = ?, marks = ? WHERE id = ?',
          [JSON.stringify(favorites), JSON.stringify(marks), e.articleId]
        )
        updated.push(e.articleId)
      }
      await conn.commit()
      lastMobileUpload = { updated, scope, count: updated.length, at: Date.now() }
      res.json({ status: 'ok', data: lastMobileUpload })
    } catch (err) {
      await conn.rollback()
      throw err
    } finally {
      conn.release()
    }
  } catch (err) {
    res.status(err.status || 500).json({ status: 'error', message: err.message })
  }
})

// 电脑端「手机回传」弹窗轮询：查询最近一次成功回传，用于在电脑上显示回传成功提示
app.get('/api/mobile/upload-status', requireMobileToken, (req, res) => {
  res.json({ status: 'ok', data: lastMobileUpload })
})

// ===== 桌面预览页「同步到 APK」：构建手机 H5 → 拷进 APK assets → 重编译 APK =====
// 路径固定、不接受用户输入；可被环境变量覆盖以便换机（见 DISK_INTERFACES.md NET-06 / FILE-10）。
const PROJECT_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const APK_DIR = process.env.MOBILE_APK_DIR || 'D:\\AndroidSdk\\LanguageLearningAPK'
const APK_ASSETS_MOBILE = path.join(APK_DIR, 'app', 'src', 'main', 'assets', 'mobile')
const APK_OUT = path.join(APK_DIR, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
const APK_GRADLE_FILE = path.join(APK_DIR, 'app', 'build.gradle.kts')
const ANDROID_JBR = process.env.ANDROID_JBR || 'D:\\Program Files\\Android\\Android Studio\\jbr'
// 三段 20 进制版本号：每段 0~19，格式 1.0.0 ~ 19.19.19（对齐 build_mobile_apk.py）
const APK_VERSION_RADIX = 20
const APK_VERSION_MAX = 20 ** 3 - 1
let mobileBuildRunning = false

function bumpApkVersion() {
  const text = readFileSync(APK_GRADLE_FILE, 'utf-8')
  const mCode = text.match(/(versionCode\s*=\s*)(\d+)/)
  const mName = text.match(/(versionName\s*=\s*")([^"]+)(")/)
  if (!mCode || !mName) throw new Error('APK build.gradle.kts 中未找到 versionCode / versionName：' + APK_GRADLE_FILE)

  const versionCode = Number(mCode[2]) + 1
  const parts = mName[2].match(/^(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number)
  const valid = parts && parts.every((x) => x < APK_VERSION_RADIX)
  const value = (valid ? (parts[0] * APK_VERSION_RADIX + parts[1]) * APK_VERSION_RADIX + parts[2] : 0) + 1
  if (value > APK_VERSION_MAX) throw new Error('三段 20 进制版本号已到上限 19.19.19')
  const versionName = [Math.floor(value / 400), Math.floor(value / 20) % 20, value % 20].join('.')

  let next = text.slice(0, mCode.index + mCode[1].length) + versionCode + text.slice(mCode.index + mCode[0].length)
  const mNameNext = next.match(/(versionName\s*=\s*")([^"]+)(")/)
  next = next.slice(0, mNameNext.index + mNameNext[1].length) + versionName + '"' + next.slice(mNameNext.index + mNameNext[0].length)
  writeFileSync(APK_GRADLE_FILE, next, 'utf-8')
  return { versionCode, versionName }
}

function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, ...opts })
    let out = ''
    child.stdout?.on('data', (d) => { out += d.toString() })
    child.stderr?.on('data', (d) => { out += d.toString() })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('命令超时：' + cmd + ' ' + args.join(' ')))
    }, opts.timeoutMs || 300000)
    child.on('error', (e) => { clearTimeout(timer); reject(e) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new Error(`${cmd} 退出码 ${code}\n` + out.slice(-1500)))
    })
  })
}

app.post('/api/mobile/build-apk', async (req, res) => {
  if (mobileBuildRunning) {
    return res.status(409).json({ status: 'error', message: '已有构建在进行中，请稍候' })
  }
  mobileBuildRunning = true
  try {
    if (!existsSync(APK_DIR)) throw new Error('未找到 APK 工程目录：' + APK_DIR)
    // 1) 构建手机 H5（mobile/dist）
    await runCmd('cmd.exe', ['/c', 'npm', 'run', 'build:mobile'], { cwd: PROJECT_ROOT })
    const dist = path.join(PROJECT_ROOT, 'mobile', 'dist')
    if (!existsSync(dist)) throw new Error('手机 H5 构建产物不存在：' + dist)
    // 2) 覆盖 APK assets/mobile
    rmSync(APK_ASSETS_MOBILE, { recursive: true, force: true })
    mkdirSync(APK_ASSETS_MOBILE, { recursive: true })
    cpSync(dist, APK_ASSETS_MOBILE, { recursive: true })
    // 3) 递增版本号（versionCode +1，versionName 三段 20 进制，对齐 build_mobile_apk.py）
    const { versionCode, versionName } = bumpApkVersion()
    // 4) 重编译 debug APK
    const env = { ...process.env, JAVA_HOME: ANDROID_JBR }
    await runCmd('cmd.exe', ['/c', 'gradlew.bat', 'assembleDebug', '--console=plain', '--no-daemon'], {
      cwd: APK_DIR, env, timeoutMs: 300000,
    })
    if (!existsSync(APK_OUT)) throw new Error('构建结束但未找到 APK 产物')
    res.json({ status: 'ok', message: 'H5 与 APK 已同步更新', versionCode, versionName, apk: APK_OUT })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  } finally {
    mobileBuildRunning = false
  }
})

// ===== 创建文件夹 =====
app.post('/api/folders', async (req, res) => {
  const { name, parentId } = req.body
  if (!name || !name.trim()) {
    return res.status(400).json({ status: 'error', message: '文件夹名称不能为空' })
  }

  const id = crypto.randomUUID()
  try {
    await pool.query(
      'INSERT INTO folders (id, name, parent_id) VALUES (?, ?, ?)',
      [id, name.trim(), parentId === 'root' ? null : parentId]
    )
    res.json({
      status: 'ok',
      data: {
        id,
        name: name.trim(),
        parentId: parentId === 'root' ? null : parentId,
        createdAt: new Date().toISOString(),
      },
    })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 重命名文件夹 =====
app.put('/api/folders/:id', async (req, res) => {
  const { name } = req.body
  if (!name || !name.trim()) {
    return res.status(400).json({ status: 'error', message: '文件夹名称不能为空' })
  }
  try {
    const [result] = await pool.query('UPDATE folders SET name = ? WHERE id = ?', [name.trim(), req.params.id])
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'error', message: '文件夹不存在' })
    }
    res.json({ status: 'ok', message: '重命名成功' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 删除文件夹（移入回收站，包含文件夹和文章）=====
// 事务逻辑 / 环检测 / root 防护在 folderDelete.js，便于单测；这里只负责 HTTP 响应。
app.delete('/api/folders/:id', async (req, res) => {
  const folderId = req.params.id
  const rootErr = guardRoot(folderId, '删除')
  if (rootErr) return res.status(400).json({ status: 'error', message: rootErr })
  try {
    await withTransaction(pool, (conn) => softDeleteFolder(folderId, conn))
    res.json({ status: 'ok', message: '已移入回收站' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 回收站列表（文件夹+文章） =====
app.get('/api/trash', async (req, res) => {
  try {
    const [folders] = await pool.query(
      'SELECT id, name, parent_id AS parentId, created_at AS createdAt, deleted_at AS deletedAt FROM folders WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'
    )
    const [articles] = await pool.query(
      'SELECT id, title, folder_id AS folderId, created_at AS createdAt, deleted_at AS deletedAt FROM articles WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'
    )
    res.json({ status: 'ok', data: { folders, articles } })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 从回收站恢复 =====
app.post('/api/folders/:id/restore', async (req, res) => {
  const folderId = req.params.id
  const rootErr = guardRoot(folderId, '恢复')
  if (rootErr) return res.status(400).json({ status: 'error', message: rootErr })
  try {
    await withTransaction(pool, (conn) => restoreFolder(folderId, conn))
    res.json({ status: 'ok', message: '恢复成功' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 永久删除（从回收站彻底删除，含文章） =====
app.delete('/api/folders/:id/force', async (req, res) => {
  const folderId = req.params.id
  const rootErr = guardRoot(folderId, '永久删除')
  if (rootErr) return res.status(400).json({ status: 'error', message: rootErr })
  try {
    const { articleIds } = await withTransaction(pool, (conn) => forceDeleteFolder(folderId, conn))
    // 级联删掉的文章音频已无引用：后台清理（事务提交后触发，避免回滚留下已清缓存）
    if (articleIds.length > 0) cleanupTtsCacheWithRecheck('folder-force-delete')
    res.json({ status: 'ok', message: '永久删除成功' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 外刊文章 API =====
// 获取单篇文章
app.get('/api/article/:id', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, title, content, notes, folder_id AS folderId, type, created_at AS createdAt FROM articles WHERE id = ?',
      [req.params.id]
    )
    if (!rows.length) return res.status(404).json({ status: 'error', message: '文章不存在' })
    const row = rows[0]

    res.json({ status: 'ok', data: row })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 全库文章查找：标题或正文模糊匹配，返回匹配文章 + 命中段落缩略（排除回收站）。
// 正文按 \n 切段，与 ArticlePage 的 paragraphs 口径一致；缩略围绕首个命中位置截取。
// 注意：必须注册在 /api/articles/:folderId 之前，否则 'search' 会被当成 folderId 匹配。
app.get('/api/articles/search', async (req, res) => {
  const q = String(req.query.q || '').trim()
  if (!q) return res.json({ status: 'ok', data: [] })
  if (q.length > 200) return res.status(400).json({ status: 'error', message: '查找内容过长' })
  // 转义 LIKE 通配符，让用户输入的 % / _ 按字面匹配
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  try {
    const [rows] = await pool.query(
      `SELECT id, title, content, folder_id AS folderId FROM articles
       WHERE deleted_at IS NULL AND (title LIKE ? ESCAPE '\\\\' OR content LIKE ? ESCAPE '\\\\')
       ORDER BY CASE WHEN title LIKE ? ESCAPE '\\\\' THEN 0 ELSE 1 END, title ASC LIMIT 100`,
      [like, like, like]
    )
    const data = rows.map((row) => {
      const titleHit = row.title.toLowerCase().includes(q.toLowerCase())
      const paragraphs = String(row.content || '')
        .split('\n')
        .map((p) => p.trim())
        .filter(Boolean)
      let snippet = ''
      let snippetHitStart = -1
      let snippetHitEnd = -1
      const lowerQ = q.toLowerCase()
      const hitIndex = paragraphs.findIndex((p) => p.toLowerCase().includes(lowerQ))
      if (hitIndex >= 0) {
        const para = paragraphs[hitIndex]
        const pos = para.toLowerCase().indexOf(lowerQ)
        const start = Math.max(0, pos - 40)
        const end = Math.min(para.length, pos + q.length + 100)
        const prefix = start > 0 ? '…' : ''
        const suffix = end < para.length ? '…' : ''
        snippet = prefix + para.slice(start, end) + suffix
        snippetHitStart = prefix.length + (pos - start)
        snippetHitEnd = snippetHitStart + q.length
      }
      return {
        id: row.id,
        title: row.title,
        folderId: row.folderId,
        matchInTitle: titleHit,
        snippet,
        snippetHitStart,
        snippetHitEnd,
      }
    })
    res.json({ status: 'ok', data })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 获取某个文件夹下的所有文章
app.get('/api/articles/:folderId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, title, content, folder_id AS folderId, created_at AS createdAt, (notes IS NOT NULL AND CHAR_LENGTH(TRIM(notes)) > 0) AS hasNotes FROM articles WHERE folder_id = ? ORDER BY title ASC',
      [req.params.folderId]
    )
    res.json({ status: 'ok', data: rows.map((r) => ({ ...r, hasNotes: !!r.hasNotes })) })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 创建文章
app.post('/api/articles', async (req, res) => {
  const { title, content, folderId, type } = req.body
  if (!title || !title.trim()) {
    return res.status(400).json({ status: 'error', message: '文章标题不能为空' })
  }
  // 禁止在根目录（'root' 或空）下新建文章：文章必须归属某个具体文件夹
  if (!folderId || folderId === 'root') {
    return res.status(400).json({ status: 'error', message: '根目录下不能新建文章，请先进入一个文件夹' })
  }

  const id = crypto.randomUUID()
  try {
    const finalType = type || ''
    await pool.query(
      'INSERT INTO articles (id, title, content, folder_id, type) VALUES (?, ?, ?, ?, ?)',
      [id, title.trim(), content || '', folderId, finalType]
    )
    res.json({
      status: 'ok',
      data: {
        id,
        title: title.trim(),
        content: content || '',
        folderId,
        type: finalType,
        createdAt: new Date().toISOString(),
      },
    })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 删除文章
// 更新文章
app.put('/api/articles/:id', async (req, res) => {
  const { title, content, type, folderId } = req.body
  try {
    // 正文是否真的变了（只改标题不触发音频缓存清理）
    let contentChanged = false
    if (content !== undefined) {
      const [rows] = await pool.query('SELECT content FROM articles WHERE id = ?', [req.params.id])
      contentChanged = rows.length > 0 && (rows[0].content || '') !== (content || '')
    }
    const sets = []
    const vals = []
    if (title !== undefined) { sets.push('title = ?'); vals.push(title.trim()) }
    if (content !== undefined) { sets.push('content = ?'); vals.push(content || '') }
    if (type !== undefined) { sets.push('type = ?'); vals.push(type || '') }
    // folderId：移动文章到其它文件夹（仅更新归属，不再按目录重算文章类型）
    if (folderId !== undefined && folderId && folderId !== 'root') {
      sets.push('folder_id = ?'); vals.push(folderId)
    }
    if (!sets.length) {
      return res.status(400).json({ status: 'error', message: '无更新内容' })
    }
    vals.push(req.params.id)
    const [result] = await pool.query(`UPDATE articles SET ${sets.join(', ')} WHERE id = ?`, vals)
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'error', message: '文章不存在' })
    }
    // 旧段落文本的音频已无文章引用：后台清理（含延迟补清，覆盖在途合成晚写盘的竞态），不阻塞响应
    if (contentChanged) cleanupTtsCacheWithRecheck('article-update')
    res.json({ status: 'ok', message: '更新成功' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 获取某文章的笔记（生文本，原样返回）
app.get('/api/articles/:id/notes', async (req, res) => {
  const { id } = req.params
  try {
    const [rows] = await pool.query('SELECT notes FROM articles WHERE id = ?', [id])
    if (!rows.length) return res.status(404).json({ status: 'error', message: '文章未找到' })
    const notes = typeof rows[0].notes === 'string' ? rows[0].notes : ''
    res.json({ status: 'ok', data: notes })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 保存笔记（生文本，原样存储，不做解析/处理）
app.put('/api/articles/:id/notes', async (req, res) => {
  const { id } = req.params
  const { notes } = req.body || {}
  try {
    const notesText = typeof notes === 'string' ? notes : (notes ? JSON.stringify(notes) : '')
    const [result] = await pool.query('UPDATE articles SET notes = ? WHERE id = ?', [notesText, id])
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'error', message: '文章未找到' })
    }
    res.json({ status: 'ok', length: notesText.length })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 获取某文章的重点标记（JSON 对象，键为 `noteIndex__词汇`，值为 true）
app.get('/api/articles/:id/marks', async (req, res) => {
  const { id } = req.params
  try {
    const [rows] = await pool.query('SELECT marks FROM articles WHERE id = ?', [id])
    if (!rows.length) return res.status(404).json({ status: 'error', message: '文章未找到' })
    let marks = {}
    if (rows[0].marks) {
      try { marks = JSON.parse(rows[0].marks) } catch (_) { marks = {} }
    }
    res.json({ status: 'ok', data: marks })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 保存某文章的重点标记（整体覆盖，传入 JSON 对象）
app.put('/api/articles/:id/marks', async (req, res) => {
  const { id } = req.params
  const { marks } = req.body || {}
  try {
    const finalText = marks && typeof marks === 'object' ? JSON.stringify(marks) : '{}'
    const [result] = await pool.query('UPDATE articles SET marks = ? WHERE id = ?', [finalText, id])
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'error', message: '文章未找到' })
    }
    res.json({ status: 'ok' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 获取某文章的笔记卡片收藏（JSON 数组，每个元素为被收藏卡片内容的拷贝 {english, chinese, vocabItems}）
app.get('/api/articles/:id/note-favorites', async (req, res) => {
  const { id } = req.params
  try {
    const [rows] = await pool.query('SELECT note_favorites FROM articles WHERE id = ?', [id])
    if (!rows.length) return res.status(404).json({ status: 'error', message: '文章未找到' })
    let favorites = []
    if (rows[0].note_favorites) {
      try { favorites = JSON.parse(rows[0].note_favorites) } catch (_) { favorites = [] }
    }
    if (!Array.isArray(favorites)) favorites = []
    res.json({ status: 'ok', data: favorites })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 保存某文章的笔记卡片收藏（整体覆盖，传入 JSON 数组）
app.put('/api/articles/:id/note-favorites', async (req, res) => {
  const { id } = req.params
  const { favorites } = req.body || {}
  try {
    const finalText =
      Array.isArray(favorites) ? JSON.stringify(favorites) : '[]'
    const [result] = await pool.query('UPDATE articles SET note_favorites = ? WHERE id = ?', [finalText, id])
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'error', message: '文章未找到' })
    }
    res.json({ status: 'ok' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 获取某文章的正文段落已读标记（JSON 数组，元素为段下标）
app.get('/api/articles/:id/read-paragraphs', async (req, res) => {
  const { id } = req.params
  try {
    const [rows] = await pool.query('SELECT read_paragraphs FROM articles WHERE id = ?', [id])
    if (!rows.length) return res.status(404).json({ status: 'error', message: '文章未找到' })
    let paragraphs = []
    if (rows[0].read_paragraphs) {
      try { paragraphs = JSON.parse(rows[0].read_paragraphs) } catch (_) { paragraphs = [] }
    }
    if (!Array.isArray(paragraphs)) paragraphs = []
    res.json({ status: 'ok', data: paragraphs })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 保存某文章的正文段落已读标记（整体覆盖，传入段下标数组，过滤非整数 / 越界项）
app.put('/api/articles/:id/read-paragraphs', async (req, res) => {
  const { id } = req.params
  const { paragraphs } = req.body || {}
  const finalText = Array.isArray(paragraphs)
    ? JSON.stringify(paragraphs.filter((n) => Number.isInteger(n) && n >= 0))
    : '[]'
  try {
    const [result] = await pool.query('UPDATE articles SET read_paragraphs = ? WHERE id = ?', [finalText, id])
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'error', message: '文章未找到' })
    }
    res.json({ status: 'ok' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

app.delete('/api/articles/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM canvas_strokes WHERE article_id = ?', [req.params.id])
    const [result] = await pool.query('DELETE FROM articles WHERE id = ?', [req.params.id])
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'error', message: '文章不存在' })
    }
    // 文章已删：其段落音频不再被引用，后台清理（含延迟补清，覆盖在途合成后写盘）
    cleanupTtsCacheWithRecheck('article-delete')
    res.json({ status: 'ok', message: '删除成功' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 批注 CRUD =====

// 获取某文章的所有批注
app.get('/api/annotations/:articleId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, article_id AS articleId, paragraph_index AS paragraphIndex, start_offset AS startOffset, end_offset AS endOffset, text, type, color, note, created_at AS createdAt FROM annotations WHERE article_id = ? ORDER BY paragraph_index ASC, start_offset ASC',
      [req.params.articleId]
    )
    res.json({ status: 'ok', data: rows })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 创建批注
app.post('/api/annotations', async (req, res) => {
  const { id, articleId, paragraphIndex, startOffset, endOffset, text, type, color, note } = req.body
  if (!id || !articleId) {
    return res.status(400).json({ status: 'error', message: '参数不完整' })
  }
  try {
    await pool.query(
      'INSERT INTO annotations (id, article_id, paragraph_index, start_offset, end_offset, text, type, color, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, articleId, paragraphIndex, startOffset, endOffset, text, type, color, note || '']
    )
    res.json({ status: 'ok' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 更新批注注释
app.put('/api/annotations/:id', async (req, res) => {
  const { note } = req.body
  try {
    const [result] = await pool.query('UPDATE annotations SET note = ? WHERE id = ?', [note || '', req.params.id])
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'error', message: '批注不存在' })
    }
    res.json({ status: 'ok' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 删除批注
app.delete('/api/annotations/:id', async (req, res) => {
  try {
    const [result] = await pool.query('DELETE FROM annotations WHERE id = ?', [req.params.id])
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'error', message: '批注不存在' })
    }
    res.json({ status: 'ok' })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 单词查询（有道词典） =====

// 内存缓存：缓存查词结果，避免重复请求有道
const lookupCache = new Map()
const CACHE_MAX_SIZE = 2000 // 最多缓存 2000 个词

// 请求去重：同一个词正在请求中时，复用同一个 Promise
const pendingLookups = new Map()

function cacheGet(word) {
  const entry = lookupCache.get(word)
  if (!entry) return null
  // 命中后移到末尾（LRU）
  lookupCache.delete(word)
  lookupCache.set(word, entry)
  return entry
}

function cacheSet(word, result) {
  // 只缓存成功结果（30 分钟）；错误结果绝不缓存，否则重试在 TTL 内恒失败
  if (result && result.error) return
  lookupCache.set(word, { result, expiresAt: Date.now() + 30 * 60_000 })
  if (lookupCache.size > CACHE_MAX_SIZE) {
    const oldest = lookupCache.keys().next().value
    lookupCache.delete(oldest)
  }
}

// 定时全局清扫过期缓存（不只命中时删除当前词）
setInterval(() => {
  const now = Date.now()
  for (const [key, entry] of lookupCache) {
    if (entry.expiresAt <= now) lookupCache.delete(key)
  }
  for (const [key, entry] of prototypeCache) {
    if (entry.expiresAt <= now) prototypeCache.delete(key)
  }
}, 5 * 60_000).unref()

// 有道 HTML 解析已抽到 youdaoParser.js（含实体解码 + 音标 trim + 单测），直接使用 parseYoudaoResult()

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 仅对瞬态错误重试：连接重置 / 超时 / undici 连接错误 / 5xx
function isTransientError(err, status) {
  if (status >= 500) return true
  const msg = `${err?.message || ''} ${err?.cause?.code || ''} ${err?.code || ''}`
  return /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|UND_ERR|fetch failed|socket hang up|timeout|aborted/i.test(msg)
}

// 带有限重试 + 总超时的有道 HTML 抓取；失败信息统一为中文并打日志。
// 最多 3 次尝试，退避 250ms / 600ms，全部尝试受一个 8s AbortController 约束。
async function fetchYoudaoHtml(url) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  const delays = [0, 250, 600]
  let timedOut = false
  try {
    for (let attempt = 0; attempt < delays.length; attempt++) {
      if (delays[attempt]) await sleep(delays[attempt])
      // 总超时或已中止：不再发起新尝试
      if (controller.signal.aborted) {
        timedOut = true
        break
      }
      try {
        const response = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Accept-Language': 'zh-CN,zh;q=0.9',
          },
          signal: controller.signal,
        })
        if (!response.ok) {
          const httpErr = new Error(`词典服务返回 ${response.status}`)
          if (!isTransientError(httpErr, response.status) || attempt === delays.length - 1) {
            throw httpErr
          }
          console.warn(`[lookup] HTTP ${response.status}，第 ${attempt + 1} 次尝试失败，重试中`)
          continue
        }
        return await response.text()
      } catch (err) {
        if (controller.signal.aborted) {
          timedOut = true
          break
        }
        if (!isTransientError(err) || attempt === delays.length - 1) throw err
        console.warn(`[lookup] ${err.message}，第 ${attempt + 1} 次尝试失败，重试中`)
      }
    }
    if (timedOut) throw new Error('查询超时，请稍后重试')
    throw new Error('词典服务连接失败，请稍后重试')
  } finally {
    clearTimeout(timeout)
  }
}

// ===== 有道联想词 =====
app.get('/api/suggest', async (req, res) => {
  const keyword = (req.query.q || '').trim().toLowerCase()
  if (!keyword || !/[a-z]/.test(keyword)) {
    return res.json({ status: 'ok', data: [] })
  }
  // 超时控制：联想词不应长时间挂起；失败与「无联想词」用不同响应区分
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)
  try {
    const url = `https://dict.youdao.com/suggest?num=5&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(keyword)}`
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      signal: controller.signal,
    })
    if (!resp.ok) throw new Error(`联想词服务返回 ${resp.status}`)
    const json = await resp.json()
    // 有道返回格式: { result: { code: 200 }, data: { entries: [{ entry, explain }] } }
    if (json?.result?.code !== 200) {
      return res.json({ status: 'ok', data: [] })
    }
    const entries = json?.data?.entries || []
    return res.json({
      status: 'ok',
      data: entries.map((e) => ({ entry: e.entry, explain: e.explain })),
    })
  } catch (err) {
    console.error('[suggest] 请求失败:', err.message)
    // 与「无联想词」(status:ok, data:[]) 区分：故障返回非 2xx + message
    return res.status(502).json({ status: 'error', message: '联想词服务暂时不可用' })
  } finally {
    clearTimeout(timeout)
  }
})

// 统一错误契约：失败一律「非 2xx + { message }」，成功 200 + 数据；错误绝不写缓存。
function toChineseLookupError(err) {
  const msg = String(err?.message || '')
  if (/超时|timeout|abort/i.test(msg)) return '查询超时，请稍后重试'
  if (/连接失败|fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|UND_ERR|socket hang up/i.test(msg)) {
    return '词典服务连接失败，请稍后重试'
  }
  if (/词典服务返回/.test(msg)) return '词典服务暂时不可用，请稍后重试'
  return msg || '查询失败，请稍后重试'
}

function sendLookupResult(res, word, result) {
  if (result && result.error) {
    console.error('[lookup] 查询失败:', result.error)
    return res.status(502).json({ message: toChineseLookupError(new Error(result.error)) })
  }
  res.json({ word, ...result })
}

// 单词查词（含缓存 / 请求去重），不附原型词；主查词与原型词候选共用。
async function lookupOneCached(word) {
  const cached = cacheGet(word)
  if (cached && cached.expiresAt > Date.now()) return cached.result
  if (cached) lookupCache.delete(word)
  if (pendingLookups.has(word)) {
    try { return await pendingLookups.get(word) } catch (_) { /* 复用异常，重新发起 */ }
  }
  const lookupPromise = doLookup(word)
  pendingLookups.set(word, lookupPromise)
  try {
    const result = await lookupPromise
    if (!result.error) cacheSet(word, result) // 只缓存成功结果
    return result
  } finally {
    pendingLookups.delete(word)
  }
}

// 原型词补充缓存：目标词 -> { data, expiresAt }，与主查词缓存分离，避免原型词再嵌原型词。
const prototypeCache = new Map()
const PROTOTYPE_CACHE_TTL = 30 * 60_000

function hasLookupContent(result) {
  return !!(
    result && !result.error &&
    (result.phonetic_uk || result.phonetic_us || result.definitions?.length || result.translation)
  )
}

// 原型词候选必须带真实释义：仅人名意思被过滤后只剩音标（如 travers）不算有效词，
// 不作为原型词展示。与主查词的 hasLookupContent 区分，避免影响主词空态判断。
function hasRealDef(result) {
  return !!(
    result && !result.error &&
    ((result.definitions?.length ?? 0) > 0 || !!result.translation)
  )
}

// 原型词补充：按相似度取候选并行查词（复用主缓存 / 去重），过滤空结果后最多展示 4 个真实词。
// 内部多查几个候选是因为高相似度的往往是 studie/runn 这类非词，过滤后真词（study/run）才排得上来；
// 全部并行 + 缓存 + 请求去重，耗时仍与单词相同，不会拖累前端 10s 超时。
// 单个词才生成候选（buildPrototypeCandidates 内部判定），短语直接返回空。
async function lookupPrototypes(word) {
  const cached = prototypeCache.get(word)
  if (cached && cached.expiresAt > Date.now()) return cached.data
  const candidates = buildPrototypeCandidates(word, 10)
  if (!candidates.length) return []
  const results = await Promise.all(candidates.map((c) => lookupOneCached(c).catch(() => ({}))))
  const seen = new Set([word])
  const out = []
  for (let i = 0; i < candidates.length; i++) {
    const r = results[i]
    if (!hasRealDef(r)) continue
    const c = candidates[i]
    if (seen.has(c)) continue
    seen.add(c)
    out.push({
      word: c,
      phonetic_uk: r.phonetic_uk || '',
      phonetic_us: r.phonetic_us || '',
      definitions: r.definitions || [],
      translation: r.translation || '',
    })
    if (out.length >= 4) break
  }
  prototypeCache.set(word, { data: out, expiresAt: Date.now() + PROTOTYPE_CACHE_TTL })
  if (prototypeCache.size > CACHE_MAX_SIZE) {
    prototypeCache.delete(prototypeCache.keys().next().value)
  }
  return out
}

app.get('/api/lookup', async (req, res) => {
  const word = (req.query.word || '').trim().toLowerCase()
  if (!word || !/[a-z]/.test(word)) {
    return res.status(400).json({ message: '无效的查询内容' })
  }

  // 目标词与原型词候选并行查词：单次请求内最多 4+1 路，全部经缓存 / 请求去重，控制在前端 10s 超时内。
  // 单词发音已由浏览器 audio 直连有道，不再在此预热 /api/tts。
  try {
    const [result, prototypes] = await Promise.all([
      lookupOneCached(word),
      lookupPrototypes(word),
    ])
    sendLookupResult(res, word, hasLookupContent(result) ? { ...result, prototypes } : result)
  } catch (err) {
    console.error('[lookup] 查询异常:', err.message)
    res.status(502).json({ message: toChineseLookupError(err) })
  }
})

async function doLookup(word) {
  try {
    const url = `https://dict.youdao.com/result?word=${encodeURIComponent(word)}&lang=en`
    const html = await fetchYoudaoHtml(url)
    return parseYoudaoResult(html)
  } catch (err) {
    return { error: toChineseLookupError(err) }
  }
}

// ===== 收藏 API =====

// 确保收藏表存在
async function ensureFavoritesTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS favorites (
      article_id VARCHAR(64) PRIMARY KEY,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE CASCADE
    )
  `)
}

// 获取所有收藏的文章 ID
app.get('/api/favorites', async (req, res) => {
  try {
    await ensureFavoritesTable()
    const [rows] = await pool.query('SELECT article_id AS articleId FROM favorites ORDER BY created_at DESC')
    res.json({ status: 'ok', data: rows.map((r) => r.articleId) })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// 切换收藏（有则删除，无则添加）
app.post('/api/favorites/:articleId', async (req, res) => {
  const { articleId } = req.params
  try {
    await ensureFavoritesTable()
    const [existing] = await pool.query('SELECT article_id FROM favorites WHERE article_id = ?', [articleId])
    if (existing.length) {
      await pool.query('DELETE FROM favorites WHERE article_id = ?', [articleId])
      res.json({ status: 'ok', favorited: false })
    } else {
      await pool.query('INSERT INTO favorites (article_id) VALUES (?)', [articleId])
      res.json({ status: 'ok', favorited: true })
    }
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 画布笔迹 =====
async function _ensureCanvasTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS canvas_strokes (
      article_id VARCHAR(64) PRIMARY KEY,
      strokes_data JSON NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `)
  try { await pool.query('ALTER TABLE canvas_strokes DROP FOREIGN KEY canvas_strokes_ibfk_1') } catch (_) {}
}

app.get('/api/canvas-strokes/:articleId', async (req, res) => {
  const { articleId } = req.params
  try {
    const [rows] = await pool.query(
      'SELECT strokes_data FROM canvas_strokes WHERE article_id = ?',
      [articleId]
    )
    const data = rows.length ? rows[0].strokes_data : []
    res.json({ status: 'ok', data })
  } catch (err) {
    if (err.code === 'ER_NO_SUCH_TABLE') {
      try {
        await _ensureCanvasTable()
        const [rows] = await pool.query(
          'SELECT strokes_data FROM canvas_strokes WHERE article_id = ?',
          [articleId]
        )
        const data = rows.length ? rows[0].strokes_data : []
        return res.json({ status: 'ok', data })
      } catch (e) {
        return res.status(500).json({ status: 'error', message: e.message })
      }
    }
    res.status(500).json({ status: 'error', message: err.message })
  }
})

app.post('/api/canvas-strokes/:articleId', async (req, res) => {
  const { articleId } = req.params
  const { strokes } = req.body
  if (!Array.isArray(strokes)) {
    return res.status(400).json({ status: 'error', message: 'strokes 必须是数组' })
  }
  try {
    await pool.query(
      `INSERT INTO canvas_strokes (article_id, strokes_data)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE strokes_data = VALUES(strokes_data)`,
      [articleId, JSON.stringify(strokes)]
    )
    res.json({ status: 'ok' })
  } catch (err) {
    if (err.code === 'ER_NO_SUCH_TABLE') {
      try {
        await _ensureCanvasTable()
        await pool.query(
          `INSERT INTO canvas_strokes (article_id, strokes_data)
           VALUES (?, ?)
           ON DUPLICATE KEY UPDATE strokes_data = VALUES(strokes_data)`,
          [articleId, JSON.stringify(strokes)]
        )
        return res.json({ status: 'ok' })
      } catch (e) {
        return res.status(500).json({ status: 'error', message: e.message })
      }
    }
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== 有道 TTS 发音代理（旧客户端兼容端点；当前前端已浏览器直连 dictvoice） =====
const ttsCache = new Map()
const TTS_CACHE_MAX = 500
const pendingTts = new Map()

// 提取的 TTS 抓取函数，供 API 和预热共用。
// Node 原生 fetch 基于 undici，默认启用 keep-alive 连接池；旧代码传的 `agent: https.Agent`
// 对 undici 无效（应使用 dispatcher），已移除。加 8s 超时避免挂起。
async function fetchTtsAudio(word, accent) {
  const type = accent === 'uk' ? 1 : 2
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const resp = await fetch(`https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=${type}`, {
      signal: controller.signal,
    })
    if (!resp.ok) throw new Error(`TTS fetch failed: ${resp.status}`)
    return Buffer.from(await resp.arrayBuffer())
  } finally {
    clearTimeout(timeout)
  }
}

function storeTtsCache(cacheKey, buf) {
  if (ttsCache.size >= TTS_CACHE_MAX) {
    const key = ttsCache.keys().next().value
    ttsCache.delete(key)
  }
  ttsCache.set(cacheKey, buf)
}

// /api/tts 保留为旧客户端兼容端点；当前前端单词发音已改为浏览器 audio 直连有道，
// 因此这里不再做查词预热，只有显式请求时才代理和缓存。
app.get('/api/tts', async (req, res) => {
  let word = (req.query.word || '').trim().toLowerCase()
  const accent = req.query.accent || 'uk'
  if (!word || word.length > 50 || !/^[a-zA-Z\s'-]+$/.test(word)) {
    return res.status(400).end()
  }
  const cacheKey = `${word}:${accent}`
  // 1. 缓存命中
  if (ttsCache.has(cacheKey)) {
    const buf = ttsCache.get(cacheKey)
    res.set('Content-Type', 'audio/mpeg')
    res.set('X-Cache', 'HIT')
    return res.end(buf)
  }
  // 2. 请求去重：同一单词+口音正在请求时复用
  if (pendingTts.has(cacheKey)) {
    try {
      const buf = await pendingTts.get(cacheKey)
      if (buf) {
        res.set('Content-Type', 'audio/mpeg')
        res.set('X-Cache', 'DEDUP')
        return res.end(buf)
      }
    } catch {}
  }
  // 3. 发起新请求
  const fetchPromise = fetchTtsAudio(word, accent)
  pendingTts.set(cacheKey, fetchPromise)
  try {
    const buf = await fetchPromise
    storeTtsCache(cacheKey, buf)
    res.set('Content-Type', 'audio/mpeg')
    res.set('X-Cache', 'MISS')
    res.end(buf)
  } catch {
    res.status(502).end()
  } finally {
    pendingTts.delete(cacheKey)
  }
})

// ===== 健康检查 =====
app.get('/api/health', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT 1 AS ok')
    res.json({ status: 'ok', message: 'MySQL 连接成功', data: rows })
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

// ===== Python 解释器路径（朗读 TTS 子进程使用）=====
// 换机只改这里，也可用环境变量 PYTHON_HOME 覆盖
const PYTHON_HOME = process.env.PYTHON_HOME || 'D:\\PythonFiles\\.venv'

// ===== 朗读 TTS（Edge TTS / Andrew，服务端缓存 + 请求去重）=====
// 与单词发音 /api/tts（有道）不同：这里走 edge-tts 合成整段，返回 base64 mp3 + 词级时间戳。
// 浏览器 Web Speech API 无法导出/缓存音频，故放到服务端合成并缓存，前端一次下载、本地播放，
// 避免每次播放/跳转都在线加载。WordBoundary 的 offset/duration 单位是 100ns tick。
const readTtsCache = new Map()
const READ_TTS_CACHE_MAX = 200
const pendingReadTts = new Map()
const READ_TTS_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tts_synth.py')
const READ_TTS_VOICE = 'en-US-AndrewNeural'
// 磁盘缓存工具 / 音色常量已抽到 ./ttsCache.js（供 folderBundle 复用）；
// 这里只保留进程内的内存 LRU 与进行中去重（不跨模块共享）。
function storeReadTts(key, payload) {
  if (readTtsCache.has(key)) readTtsCache.delete(key)
  if (readTtsCache.size >= READ_TTS_CACHE_MAX) {
    readTtsCache.delete(readTtsCache.keys().next().value)
  }
  readTtsCache.set(key, payload)
}
// 命中后挪到 Map 末尾，使 200 条内存缓存成为真正的 LRU（原实现只按插入顺序 FIFO 淘汰）
function touchReadTts(key) {
  if (!readTtsCache.has(key)) return
  const entry = readTtsCache.get(key)
  readTtsCache.delete(key)
  readTtsCache.set(key, entry)
}
// 与 tts_synth.py 一致：单段最多 3 次尝试、每次限时 20s、退避 1s+2s。
// Python 用 asyncio.gather 并发合成，故整批超时按「单次重试最坏耗时 + 30s 启动余量」给，不按段数累加。
const TTS_MAX_ATTEMPTS = 3
const TTS_ATTEMPT_TIMEOUT_MS = 20000
const TTS_RETRY_BACKOFF_MS = 3000

// 收集当前库里「还有文章在用」的缓存 key（段落文本 × 三音色）。
// 段落切分规则与前端 paragraphs 一致：按 \n 切、丢弃纯空白行。
async function collectLiveTtsKeys() {
  const [rows] = await pool.query('SELECT content FROM articles')
  const paragraphs = new Set()
  for (const row of rows) {
    for (const line of normalizeTtsText(row.content).split('\n')) {
      if (line.trim()) paragraphs.add(line)
    }
  }
  const keys = new Set()
  for (const text of paragraphs) {
    for (const voice of READ_TTS_VOICES) keys.add(readTtsKey(text, voice, READ_TTS_RATE))
  }
  return keys
}

// 清理无用音频：删掉内存 / 磁盘里不再对应任何文章段落的缓存文件（历史编辑、旧音色、已删文章）。
// 启动时跑一次兜底；正文变更 / 文章永久删除后再异步跑一次。并发调用合并为一次补跑。
let ttsCleanupRunning = false
let ttsCleanupAgain = false
async function cleanupUnusedTtsCache(reason = '') {
  if (ttsCleanupRunning) {
    ttsCleanupAgain = true
    return
  }
  ttsCleanupRunning = true
  try {
    const live = await collectLiveTtsKeys()
    for (const key of [...readTtsCache.keys()]) {
      if (!live.has(key)) readTtsCache.delete(key)
    }
    let removed = 0
    for (const entry of readdirSync(READ_TTS_DISK, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      const isJson = entry.name.endsWith('.json')
      const key = isJson ? entry.name.slice(0, -5) : ''
      if (isJson && live.has(key)) continue
      // 非 .json（写入中途的 .tmp）只清 1 分钟前的，避免和正在进行的原子写抢文件
      if (!isJson) {
        try {
          if (Date.now() - statSync(path.join(READ_TTS_DISK, entry.name)).mtimeMs < 60_000) continue
        } catch (_) {
          continue
        }
      }
      try {
        unlinkSync(path.join(READ_TTS_DISK, entry.name))
        removed++
      } catch (_) {}
    }
    if (removed) console.log(`[tts] 清理无用音频缓存 ${removed} 个${reason ? `（${reason}）` : ''}`)
  } catch (err) {
    console.error('[tts] 清理音频缓存失败:', err.message)
  } finally {
    ttsCleanupRunning = false
    if (ttsCleanupAgain) {
      ttsCleanupAgain = false
      cleanupUnusedTtsCache(reason)
    }
  }
}

// 正文变更 / 删除类操作专用：客户端「取消在途请求」只断前端连接，已到后端的合成仍会完成并写盘，
// 若写盘发生在首轮清理之后就会留下孤儿（编辑保存时同段落的在途合成也可能晚于清理写盘）。
// 故立即清一次 + 延迟补清覆盖该窗口。定时器 unref，不阻塞进程退出；
// 即便错过窗口，下次启动 / 编辑 / 删除也会再清。
let ttsRecheckTimer = null
let ttsRecheckReason = ''
function cleanupTtsCacheWithRecheck(reason) {
  cleanupUnusedTtsCache(reason)
  // 连续操作时只保留一个补清定时器，避免重复触发全表正文读取 + 目录扫描
  if (ttsRecheckTimer) clearTimeout(ttsRecheckTimer)
  ttsRecheckReason = reason
  const timer = setTimeout(() => {
    ttsRecheckTimer = null
    cleanupUnusedTtsCache(`${ttsRecheckReason}-recheck`)
    ttsRecheckReason = ''
  }, 25_000)
  ttsRecheckTimer = timer
  if (timer.unref) timer.unref()
}

// spawn 单个 Python 进程批量合成：一次传多段，进程内 asyncio.gather 并发，
// 省掉每段重复 spawn + import 的开销（实测 4 段 7.3s → 2.9s）。
// stdin 写 {items:[{id,text}],voice,rate}，stdout 读 {results:{id:{audio,words}}}。
function synthTtsBatch(items, voice, rate) {
  return new Promise((resolve, reject) => {
    if (!existsSync(path.join(PYTHON_HOME, 'Scripts', 'python.exe'))) {
      reject(new Error('Python 解释器不存在（检查 PYTHON_HOME）'))
      return
    }
    if (!existsSync(READ_TTS_SCRIPT)) {
      reject(new Error(`TTS 脚本不存在: ${READ_TTS_SCRIPT}`))
      return
    }
    const proc = spawn(path.join(PYTHON_HOME, 'Scripts', 'python.exe'), [READ_TTS_SCRIPT], {
      cwd: path.dirname(READ_TTS_SCRIPT),
      stdio: ['pipe', 'pipe', 'pipe'],
      // 后端是无控制台启动的；console 版 python.exe 被 spawn 时 Windows 会新建控制台窗口（黑框）。
      // windowsHide → CREATE_NO_WINDOW，保留 python.exe 才能用 stdout 读合成结果（pythonw 没有 stdout）。
      windowsHide: true,
      // 强制 Python UTF-8 模式：Windows 默认 locale 可能是 GBK，导致中文错误提示回传后乱码。
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    })
    let out = ''
    let err = ''
    // 报错时只取前 200 字符，无需在内存里攒完整 stderr（进程最长可跑约 93s）
    const STDERR_KEEP = 4096
    // Python 内并发 + 单段最多 3 次 × 20s + 退避 3s，取最坏耗时再留 30s 启动余量
    const timer = setTimeout(
      () => proc.kill(),
      30000 + TTS_MAX_ATTEMPTS * TTS_ATTEMPT_TIMEOUT_MS + TTS_RETRY_BACKOFF_MS,
    )
    proc.stdout.on('data', (d) => { out += d.toString('utf8') })
    proc.stderr.on('data', (d) => {
      if (err.length >= STDERR_KEEP) return
      err += d.toString('utf8').slice(0, STDERR_KEEP - err.length)
    })
    proc.on('error', (err) => {
      // spawn 失败可能不再触发 close；不清理会遗留一个最长约 93s 的 kill 定时器
      clearTimeout(timer)
      reject(err)
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        reject(new Error(`TTS 进程退出 ${code}: ${err.slice(0, 200)}`))
        return
      }
      try {
        const result = JSON.parse(out)
        if (result.error) reject(new Error(result.error))
        else resolve(result.results || {})
      } catch (e) {
        reject(new Error(`TTS 结果解析失败: ${e.message}`))
      }
    })
    proc.stdin.write(JSON.stringify({ items, voice, rate }))
    proc.stdin.end()
  })
}

// 取一段音频：内存 → 磁盘 → 合成（合成后写回两级缓存）。返回 { ...payload, cache }。
// force=true（底层能力，当前编辑流程不再使用）跳过缓存强制重合成并覆盖写回，标 cache='REBUILT'。
async function getReadTts(text, voice, rate, force = false) {
  const key = readTtsKey(text, voice, rate)
  if (!force) {
    if (readTtsCache.has(key)) {
      touchReadTts(key)
      return { ...readTtsCache.get(key), cache: 'HIT' }
    }
    const disk = readTtsDiskFile(key)
    if (disk) {
      storeReadTts(key, disk)
      return { ...disk, cache: 'DISK' }
    }
    if (pendingReadTts.has(key)) {
      try {
        const payload = await pendingReadTts.get(key)
        return { ...payload, cache: 'DEDUP' }
      } catch {}
    }
  }
  const task = synthTtsBatch([{ id: 0, text }], voice, rate).then((results) => {
    const payload = results[0]
    if (!payload || payload.error) throw new Error(payload?.error || 'TTS 合成失败')
    storeReadTts(key, payload)
    writeTtsDiskFile(key, payload) // force 时覆盖同一 key 的旧文件
    return payload
  })
  pendingReadTts.set(key, task)
  try {
    const payload = await task
    return { ...payload, cache: force ? 'REBUILT' : 'MISS' }
  } finally {
    pendingReadTts.delete(key)
  }
}

app.post('/api/tts/read', async (req, res) => {
  const text = (req.body?.text || '').trim()
  const voice = (req.body?.voice || READ_TTS_VOICE).toString()
  const rate = (req.body?.rate || '+0%').toString()
  const force = req.body?.force === true
  if (!text || text.length > 3000) {
    return res.status(400).json({ error: '文本为空或过长（上限 3000 字）' })
  }
  try {
    const payload = await getReadTts(text, voice, rate, force)
    res.set('X-Cache', payload.cache)
    res.json(payload)
  } catch (err) {
    console.error('[tts/read] 合成失败:', err.message)
    res.status(502).json({ error: err.message })
  }
})

// 批量预取：先查内存/磁盘分出命中项，只把未命中的段合并为【一次】spawn 交 Python 进程内并发合成。
// 这样已缓存段瞬时返回、未缓存段共享一次进程启动开销。items:[{id,text}] → results:{id:payload}，
// 每项带 cache: HIT/DISK/DEDUP/MISS；单项失败仅该项带 error，不拖垮整批。
app.post('/api/tts/read/batch', async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 20) : []
  const voice = (req.body?.voice || READ_TTS_VOICE).toString()
  const rate = (req.body?.rate || '+0%').toString()
  const force = req.body?.force === true
  const valid = items
    .map((it, idx) => ({ id: it?.id ?? idx, text: (it?.text || '').trim() }))
    .filter((it) => it.text && it.text.length <= 3000)
  if (!valid.length) return res.json({ results: [] })

  const results = {}
  const pending = [] // 未命中、需合成的 { id, text, key }
  // 1) 先查内存 + 磁盘 + 进行中的去重请求；force 时跳过缓存查询、全部强制重新合成
  for (const it of valid) {
    const key = readTtsKey(it.text, voice, rate)
    if (force) {
      pending.push({ ...it, key })
    } else if (readTtsCache.has(key)) {
      touchReadTts(key)
      results[it.id] = { ...readTtsCache.get(key), cache: 'HIT' }
    } else {
      const disk = readTtsDiskFile(key)
      if (disk) {
        storeReadTts(key, disk)
        results[it.id] = { ...disk, cache: 'DISK' }
      } else if (pendingReadTts.has(key)) {
        pending.push({ ...it, key, wait: pendingReadTts.get(key) })
      } else {
        pending.push({ ...it, key })
      }
    }
  }
  // 2) 等待进行中的单段合成（去重命中）
  for (const p of pending) {
    if (p.wait) {
      try {
        const payload = await p.wait
        results[p.id] = { ...payload, cache: 'DEDUP' }
      } catch {}
    }
  }
  // 3) 真正未命中且无进行中请求的段 → 合并为一次 spawn，进程内并发合成
  const toSynth = pending.filter((p) => !p.wait)
  if (toSynth.length) {
    const byKey = new Map()
    for (const p of toSynth) if (!byKey.has(p.key)) byKey.set(p.key, p)
    const synthItems = [...byKey.values()]
    // 每个 key 一个独立 deferred：去重占位只 resolve 自己那段的 payload，
    // 避免 getReadTts 命中去重时误拿到整批 map。
    const deferred = new Map()
    for (const s of synthItems) {
      let resolve, reject
      const promise = new Promise((res, rej) => { resolve = res; reject = rej })
      // 可能没有并发的 getReadTts 来 await 它；抑制未处理 rejection，错误经 results 回传即可
      promise.catch(() => {})
      deferred.set(s.key, { promise, resolve, reject })
      pendingReadTts.set(s.key, promise)
    }
    const payloadByKey = new Map()
    try {
      const raw = await synthTtsBatch(
        synthItems.map((s, i) => ({ id: i, text: s.text })), voice, rate,
      )
      synthItems.forEach((s, i) => {
        const payload = raw[i]
        payloadByKey.set(s.key, payload)
        if (payload && !payload.error) {
          storeReadTts(s.key, payload)
          writeTtsDiskFile(s.key, payload)
          deferred.get(s.key).resolve(payload)
        } else {
          deferred.get(s.key).reject(new Error(payload?.error || 'TTS 合成失败'))
        }
      })
    } catch (err) {
      console.error('[tts/read/batch] 合成失败:', err.message)
      for (const s of synthItems) deferred.get(s.key).reject(err)
    } finally {
      for (const s of synthItems) pendingReadTts.delete(s.key)
    }
    for (const p of toSynth) {
      const payload = payloadByKey.get(p.key)
      results[p.id] = payload && !payload.error
        ? { ...payload, cache: force ? 'REBUILT' : 'MISS' }
        : { error: payload?.error || 'TTS 合成失败' }
    }
  }
  res.json({ results })
})

// 朗读音频准备情况（只读）：按当前文章段落文本 × 三音色，逐段检查内存 / 磁盘 /
// 进行中合成，供前端「音频准备情况查看器」展示。只查询、绝不触发合成。
// 请求 { texts: string[], voices?: string[], rate?: string } →
// 响应 { total, voices:[{id,name,memory,disk,pending,miss,ready,total,audioBytes}],
//        paragraphs:[{index,preview,status:{<voice>: 'memory'|'disk'|'pending'|'miss'}}] }
// audioBytes = 当前文章各段在该音色的磁盘缓存 .json 文件大小之和（含 base64 音频与词边界）
app.post('/api/tts/read/status', (req, res) => {
  const texts = Array.isArray(req.body?.texts)
    ? req.body.texts.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 500)
    : []
  const rate = (req.body?.rate || READ_TTS_RATE).toString()
  const requested = Array.isArray(req.body?.voices) ? req.body.voices.filter((v) => READ_TTS_VOICES.includes(v)) : []
  const voiceIds = requested.length ? requested : READ_TTS_VOICES
  const voiceNames = {
    'en-US-AndrewNeural': 'Andrew',
    'en-US-EmmaMultilingualNeural': 'Emma',
    'en-GB-RyanNeural': 'Ryan',
  }
  const diskBytes = Object.fromEntries(voiceIds.map((id) => [id, 0]))
  const paragraphs = texts.map((text, index) => {
    const status = {}
    for (const voice of voiceIds) {
      const key = readTtsKey(text, voice, rate)
      const onDisk = readTtsDiskHas(key)
      status[voice] = readTtsCache.has(key)
        ? 'memory'
        : pendingReadTts.has(key)
          ? 'pending'
          : onDisk
            ? 'disk'
            : 'miss'
      // 内存命中不等于没有磁盘文件：统一按真实存在的 .json 统计大小
      if (onDisk) diskBytes[voice] += readTtsDiskSize(key)
    }
    return { index, preview: text.slice(0, 80), status }
  })
  const voices = voiceIds.map((id) => {
    const memory = paragraphs.filter((p) => p.status[id] === 'memory').length
    const disk = paragraphs.filter((p) => p.status[id] === 'disk').length
    const pending = paragraphs.filter((p) => p.status[id] === 'pending').length
    const miss = paragraphs.filter((p) => p.status[id] === 'miss').length
    return {
      id,
      name: voiceNames[id] || id,
      memory,
      disk,
      pending,
      miss,
      ready: memory + disk,
      total: paragraphs.length,
      audioBytes: diskBytes[id],
    }
  })
  res.json({ total: paragraphs.length, voices, paragraphs })
})

// 数字听力固定积木音频：MySQL → 内存 / 磁盘缓存 → Edge TTS 合成并入库。
// body { texts: string[], voice?, rate? } → { results: { [text]: { audio(base64), words, cache } } }
// key 与 /api/tts/read 一致（text + voice + rate 的 sha256），故与文章朗读缓存天然互通；
// 入库后不受 collectLiveTtsKeys() 的文章段落清理影响，刷新页面 / 重启后端都不再重新合成。
app.post('/api/tts/blocks', async (req, res) => {
  const texts = Array.isArray(req.body?.texts)
    ? [...new Set(req.body.texts.map((t) => String(t || '').trim()).filter((t) => t && t.length <= 100))].slice(0, 300)
    : []
  const voice = (req.body?.voice || READ_TTS_VOICE).toString()
  const rate = (req.body?.rate || READ_TTS_RATE).toString()
  if (!READ_TTS_VOICES.includes(voice)) return res.status(400).json({ error: '不支持的音色' })
  if (!texts.length) return res.json({ results: {} })
  try {
    await ensureBlocksTable()
    const items = texts.map((text) => ({ text, key: readTtsKey(text, voice, rate) }))
    const results = {}
    // 1) 一次 IN 查询命中 MySQL 积木库
    const [rows] = await pool.query(
      `SELECT \`key\`, audio, words FROM tts_audio_blocks WHERE \`key\` IN (${items.map(() => '?').join(',')})`,
      items.map((it) => it.key),
    )
    const dbMap = new Map(rows.map((r) => [r.key, r]))
    const missing = []
    for (const it of items) {
      const row = dbMap.get(it.key)
      if (row) {
        results[it.text] = {
          audio: Buffer.isBuffer(row.audio) ? row.audio.toString('base64') : String(row.audio),
          words: typeof row.words === 'string' ? JSON.parse(row.words) : (row.words || []),
          cache: 'DB',
        }
      } else missing.push(it)
    }
    // 2) 未命中：复用内存 / 磁盘缓存，仍缺则每批 ≤20 合并一次 spawn 合成
    const toSynth = []
    for (const it of missing) {
      if (readTtsCache.has(it.key)) {
        touchReadTts(it.key)
        const p = readTtsCache.get(it.key)
        results[it.text] = { audio: p.audio, words: p.words, cache: 'HIT' }
      } else {
        const disk = readTtsDiskFile(it.key)
        if (disk) {
          storeReadTts(it.key, disk)
          results[it.text] = { audio: disk.audio, words: disk.words, cache: 'DISK' }
        } else toSynth.push(it)
      }
    }
    for (let start = 0; start < toSynth.length; start += 20) {
      const batch = toSynth.slice(start, start + 20)
      const raw = await synthTtsBatch(batch.map((it, i) => ({ id: i, text: it.text })), voice, rate)
      for (let i = 0; i < batch.length; i++) {
        const it = batch[i]
        const p = raw[i]
        if (!p || p.error) {
          results[it.text] = { error: p?.error || 'TTS 合成失败' }
        } else {
          storeReadTts(it.key, p)
          writeTtsDiskFile(it.key, p)
          results[it.text] = { audio: p.audio, words: p.words, cache: 'MISS' }
        }
      }
    }
    // 3) 本次新获得的音频写入 MySQL（DB 命中项不重复写）
    for (const [text, payload] of Object.entries(results)) {
      if (!payload || payload.error || payload.cache === 'DB') continue
      await pool.execute(
        `INSERT IGNORE INTO tts_audio_blocks (\`key\`, \`text\`, \`voice\`, \`rate\`, \`audio\`, \`words\`) VALUES (?, ?, ?, ?, ?, ?)`,
        [readTtsKey(text, voice, rate), text, voice, rate, Buffer.from(payload.audio, 'base64'), JSON.stringify(payload.words || [])],
      )
    }
    res.json({ results })
  } catch (err) {
    console.error('[tts/blocks] 失败:', err.message)
    res.status(502).json({ error: err.message })
  }
})

// 只监听回环：本机 Vite 代理、健康检查脚本均走 127.0.0.1，不对外暴露后端。
app.listen(PORT, '127.0.0.1', () => {
  console.log(`🚀 Server running at http://127.0.0.1:${PORT}`)
  console.log(`📦 MySQL: ${process.env.DB_HOST}:${process.env.DB_PORT}/${process.env.DB_NAME}`)
  // 启动兜底：清掉历史遗留（旧音色 / 已改文本 / 已删文章）的无用音频缓存
  cleanupUnusedTtsCache('startup')
})

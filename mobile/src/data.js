// 手机端 H5 数据层：从本地 /data/ 读取同步包，纯离线。
// 复用桌面端 noteParse.js 的笔记解析与文本定位逻辑，保证笔记/批注口径一致。
import { parseNoteCards, findTextInParagraphs, normKey } from '@shared/noteParse.js'
import { compareArticlesByTitle } from '@shared/articleSort.js'

export const MOBILE_VOICE = 'en-US-AndrewNeural'
export const MOBILE_RATE = '+0%'

// 手机端离线数据分层（IndexedDB，仅手机 APK 的 WebView 使用；桌面预览页走 previewSource）：
//   meta   — 记录上次消费的同步包签名（exportedAt|folderId|counts），用于判断是否有新包
//   bundle — 合并后的完整文章/标注基线（约 4 MB，每次启动全量读入，供单文件夹合并与界面展示）
//   audio  — 按 key 单条存音频 {key, audio, words}，朗读时用哪段取哪段，不再 194 MB 常驻内存
//   edits  — 手机本机增量编辑（按 articleId 存 {favoriteAdd, favoriteDel, marks}），
//            与同步包基线叠加显示，不被新包覆盖，供后续单篇 / 单文件夹回传电脑使用
// APK 每次同步都会覆盖磁盘 bundle.json；勾选「同步音频」时才有 audio.json。H5 仅在处理完新包后通过
// NativeBridge.removeAudioFile() 删除磁盘 audio.json，避免与 IndexedDB 存双份；无音频包时保留已缓存音频。
const IDB_NAME = 'llsync-baseline'
const IDB_VERSION = 3
const STORE_META = 'meta'
const STORE_BUNDLE = 'bundle'
const STORE_AUDIO = 'audio'
const STORE_EDITS = 'edits'
const DATA_KEY = 'current'

let snapshotPromise = null
// IndexedDB 连接复用：Android WebView 每次 indexedDB.open()+close() 都有明显开销，
// 逐段音频检查（全段循环 getAudio）时并发开关连接会拖慢首次朗读甚至让事务排队。
let cachedDb = null
let cachedDbPromise = null
// 桌面预览页注入的数据源（手机 APK 不走这里，仍从 /data/ 读同步包）
let previewSource = null

function dedupByKey(items, key) {
  const seen = new Set()
  const out = []
  for (const it of items || []) {
    const k = it?.[key]
    if (k == null || seen.has(k)) continue
    seen.add(k)
    out.push(it)
  }
  return out
}

function sidecarToMap(sidecar) {
  const map = new Map()
  for (const it of sidecar?.audio || []) map.set(it.key, it)
  return map
}

// 同步包签名：同一份磁盘包每次读到的签名相同；有新同步时 exportedAt 必然变化。
function bundleSignature(b) {
  const c = b?.counts || {}
  return [b?.exportedAt, b?.source?.folderId, b?.source?.articleId || '', c.articles, c.audioFiles].join('|')
}

function openBaselineDb() {
  if (cachedDb) return Promise.resolve(cachedDb)
  if (cachedDbPromise) return cachedDbPromise
  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB 不可用'))
    const req = indexedDB.open(IDB_NAME, IDB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      // v1 旧整包快照丢弃，v2 改为分层存储
      if (db.objectStoreNames.contains('snapshot')) db.deleteObjectStore('snapshot')
      for (const s of [STORE_META, STORE_BUNDLE]) {
        if (!db.objectStoreNames.contains(s)) db.createObjectStore(s)
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO)) db.createObjectStore(STORE_AUDIO, { keyPath: 'key' })
      if (!db.objectStoreNames.contains(STORE_EDITS)) db.createObjectStore(STORE_EDITS, { keyPath: 'articleId' })
    }
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => { db.close(); cachedDb = null; cachedDbPromise = null }
      cachedDb = db
      cachedDbPromise = null
      resolve(db)
    }
    req.onerror = () => { cachedDbPromise = null; reject(req.error || new Error('打开 IndexedDB 失败')) }
    req.onblocked = () => { cachedDbPromise = null; reject(new Error('IndexedDB 被阻塞')) }
  })
  return cachedDbPromise
}

function idbGet(store, key) {
  return openBaselineDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly')
    const req = tx.objectStore(store).get(key)
    req.onsuccess = () => resolve(req.result || null)
    req.onerror = () => reject(req.error)
  }))
}

function idbPut(store, value, key) {
  return openBaselineDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    const req = key == null ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  }))
}

async function readMeta() { return idbGet(STORE_META, DATA_KEY) }
async function readBundle() { return idbGet(STORE_BUNDLE, DATA_KEY) }
async function getAudio(key) {
  if (previewSource) return previewSource.audioMap.get(key)
  return idbGet(STORE_AUDIO, key)
}

// 手机端在线合成的单条音频按 key 落盘，与同步包音频共用同一 audio store
async function putAudio(item) {
  if (previewSource) { previewSource.audioMap.set(item.key, item); return }
  return idbPut(STORE_AUDIO, item)
}

// 手机本机增量编辑（收藏句子 / 词汇重点标记），与同步包基线叠加，便于后续单篇 / 单文件夹回传电脑：
//   favoriteAdd — 本机新增的收藏拷贝 {english, chinese, vocabItems}
//   favoriteDel — 本机取消的基线条目 noteSignature
//   marks       — 覆盖基底的 marks 映射（key `noteIndex__vocab`，true 标记 / false 取消）
function emptyArticleEdits(articleId) {
  return { articleId, favoriteAdd: [], favoriteDel: [], marks: {} }
}
export async function getArticleEdits(articleId) {
  if (!articleId) return emptyArticleEdits('')
  if (previewSource) return previewSource.edits?.get(articleId) || emptyArticleEdits(articleId)
  const saved = await idbGet(STORE_EDITS, articleId)
  return saved ? { ...emptyArticleEdits(articleId), ...saved } : emptyArticleEdits(articleId)
}
export async function saveArticleEdits(articleId, edits) {
  if (!articleId) return
  const val = {
    ...emptyArticleEdits(articleId),
    favoriteAdd: (edits && edits.favoriteAdd) || [],
    favoriteDel: (edits && edits.favoriteDel) || [],
    marks: (edits && edits.marks) || {},
  }
  // articleEdits 来自 Vue ref，嵌套数组/对象是 Proxy；IndexedDB structured clone 无法克隆 Proxy，
  // 必须先经 JSON 往返转成纯数据对象，否则 put() 抛 DataCloneError。
  const plain = JSON.parse(JSON.stringify(val))
  if (previewSource) {
    if (!previewSource.edits) previewSource.edits = new Map()
    previewSource.edits.set(articleId, plain)
    return
  }
  // STORE_EDITS 使用 keyPath: 'articleId'（内联键），不能同时传显式 key，否则抛 DataError
  return idbPut(STORE_EDITS, plain)
}

function idbDelete(store, key) {
  return openBaselineDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    tx.objectStore(store).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  }))
}

// 读取本机全部待回传增量（仅含编辑过的文章，按 articleId）
export async function getAllArticleEdits() {
  if (previewSource) return [...(previewSource.edits?.values() || [])]
  const db = await openBaselineDb()
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE_EDITS, 'readonly').objectStore(STORE_EDITS).getAll()
    req.onsuccess = () => resolve(req.result || [])
    req.onerror = () => reject(req.error)
  })
}

// 与服务端一致的内容签名：{english, chinese, vocabItems} 拷贝
export function noteFavSignature(n) {
  return JSON.stringify({ e: n?.english, c: n?.chinese, v: n?.vocabItems || [] })
}

// 取某文件夹及其所有子文件夹下的文章 ID（供「单文件夹回传」筛选本机 edits）
export function collectFolderArticleIds(b, folderId) {
  const children = new Map()
  for (const f of b?.folders || []) {
    const p = f.parentId || null
    if (!children.has(p)) children.set(p, [])
    children.get(p).push(f.id)
  }
  const folderSet = new Set()
  const stack = [folderId]
  while (stack.length) {
    const id = stack.pop()
    if (folderSet.has(id)) continue
    folderSet.add(id)
    stack.push(...(children.get(id) || []))
  }
  return new Set((b?.articles || []).filter((a) => folderSet.has(a.folderId || 'root')).map((a) => a.id))
}

// 回传成功后：把已回传增量并入手机基线并清空对应 edits，
// 使手机显示与电脑一致，后续再次编辑能基于新基线算出正确增量。
export async function applyUploadedEdits(items) {
  const current = await loadBundle()
  const byId = new Map((items || []).map((it) => [it.articleId, it]))
  const articles = (current?.articles || []).map((a) => {
    const e = byId.get(a.id)
    if (!e) return a
    const del = new Set((e.favoriteDel || []).map(String))
    let favorites = (a.noteFavorites || []).filter((f) => !del.has(noteFavSignature(f)))
    const sigs = new Set(favorites.map(noteFavSignature))
    for (const f of e.favoriteAdd || []) {
      if (!f || typeof f.english !== 'string') continue
      const copy = { english: f.english, chinese: f.chinese || '', vocabItems: Array.isArray(f.vocabItems) ? f.vocabItems.slice() : [] }
      const sig = noteFavSignature(copy)
      if (sigs.has(sig)) continue
      sigs.add(sig)
      favorites.push(copy)
    }
    const marks = { ...(a.marks || {}) }
    for (const [k, v] of Object.entries(e.marks || {})) {
      if (v) marks[k] = true
      else delete marks[k]
    }
    return { ...a, noteFavorites: favorites, marks }
  })
  const nextBundle = { ...current, articles }
  if (previewSource) {
    previewSource.bundle = nextBundle
    if (previewSource.edits) for (const it of items || []) previewSource.edits.delete(it.articleId)
  } else {
    await idbPut(STORE_BUNDLE, nextBundle, DATA_KEY)
    for (const it of items || []) await idbDelete(STORE_EDITS, it.articleId)
  }
  snapshotPromise = Promise.resolve(nextBundle)
  return nextBundle
}

// 把本次包的音频按 key 写入 audio store，并删掉不在新清单白名单里的旧 key。
async function syncAudioStore(audioItems, manifestFiles) {
  const db = await openBaselineDb()
  const allow = new Set((manifestFiles || []).map((f) => f.key))
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO, 'readwrite')
    const store = tx.objectStore(STORE_AUDIO)
    for (const it of audioItems || []) store.put(it)
    const cursor = store.openCursor()
    cursor.onsuccess = () => {
      const c = cursor.result
      if (!c) return
      if (!allow.has(c.key)) c.delete()
      c.continue()
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

// 单文件夹合并：以 IndexedDB 基线为底，剔除 incoming.source.folderId 子树后并入新包，
// 其余文件夹 / 文章 / 标注 / 音频原样保留。幂等：重复合并同一单文件夹包结果不变。
export function mergeFolderSnapshot(cached, incoming) {
  const oldB = cached?.bundle
  const newB = incoming?.bundle
  const folderId = newB?.source?.folderId
  if (!oldB || !newB || !folderId || folderId === 'root' ||
      oldB.format !== newB.format || oldB.version !== newB.version) {
    return incoming
  }

  const oldFolders = oldB.folders || []
  const oldArticles = oldB.articles || []
  const childrenOf = new Map()
  for (const f of oldFolders) {
    const k = f.parentId || null
    if (!childrenOf.has(k)) childrenOf.set(k, [])
    childrenOf.get(k).push(f.id)
  }
  // 旧快照中该文件夹及其所有后代
  const removeFolderIds = new Set()
  const queue = [folderId]
  while (queue.length) {
    const cur = queue.shift()
    if (removeFolderIds.has(cur)) continue
    removeFolderIds.add(cur)
    for (const child of childrenOf.get(cur) || []) queue.push(child)
  }
  const keptFolders = oldFolders.filter((f) => !removeFolderIds.has(f.id))
  const keptFolderIds = new Set(keptFolders.map((f) => f.id))
  // 新包子树根在原层级中的父文件夹仍保留时恢复其 parentId，避免被提升到根
  const oldTarget = oldFolders.find((f) => f.id === folderId)
  const restoredParent = oldTarget?.parentId && keptFolderIds.has(oldTarget.parentId)
    ? oldTarget.parentId
    : null
  const newFolders = (newB.folders || []).map((f) =>
    f.id === folderId ? { ...f, parentId: restoredParent } : f
  )
  const folders = dedupByKey([...newFolders, ...keptFolders], 'id')

  // 所选子树内的一切以新包为准（含删除），旧包只提供「其他文件夹」的数据
  const keptOldArticles = oldArticles.filter((a) => !removeFolderIds.has(a.folderId))
  const keptOldArticleIds = new Set(keptOldArticles.map((a) => a.id))
  const articles = dedupByKey([...(newB.articles || []), ...keptOldArticles], 'id')

  const keepOldRefs = (arr) => (arr || []).filter((x) => keptOldArticleIds.has(x.articleId))
  const annotations = dedupByKey([...(newB.annotations || []), ...keepOldRefs(oldB.annotations)], 'id')
  const favorites = dedupByKey([...(newB.favorites || []), ...keepOldRefs(oldB.favorites)], 'articleId')
  const canvasStrokes = dedupByKey([...(newB.canvasStrokes || []), ...keepOldRefs(oldB.canvasStrokes)], 'articleId')

  // 音频：有音频包时所选子树以新包为准，旧包只保留其他文件夹的音频 key；
  // 无音频包时保留旧基线全部音频（不误删 IndexedDB 已缓存音频）。
  const incomingAudioFiles = newB.audioManifest?.files || []
  const hasIncomingAudio = Boolean(incoming.audio) || incomingAudioFiles.length > 0
  const keptOldAudioKeys = new Set(
    (oldB.audioManifest?.files || [])
      .filter((f) => keptOldArticleIds.has(f.articleId))
      .map((f) => f.key)
  )
  const audioFiles = hasIncomingAudio
    ? dedupByKey([
        ...incomingAudioFiles,
        ...(oldB.audioManifest?.files || []).filter((f) => keptOldAudioKeys.has(f.key)),
      ], 'key')
    : dedupByKey([...(oldB.audioManifest?.files || []), ...incomingAudioFiles], 'key')
  const audio = dedupByKey([
    ...(incoming.audio?.audio || []),
    ...(cached.audio?.audio || []).filter((it) => hasIncomingAudio ? keptOldAudioKeys.has(it.key) : true),
  ], 'key')

  const bundle = {
    ...newB,
    source: { ...(newB.source || {}), folderId: 'root', folderName: '全部文件夹' },
    folders,
    articles,
    annotations,
    favorites,
    canvasStrokes,
    audioManifest: newB.audioManifest
      ? { ...newB.audioManifest, files: audioFiles }
      : oldB.audioManifest
        ? { ...oldB.audioManifest, files: audioFiles }
        : null,
    counts: {
      folders: folders.length,
      articles: articles.length,
      annotations: annotations.length,
      favorites: favorites.length,
      canvasStrokes: canvasStrokes.length,
      audioFiles: audioFiles.length,
    },
  }
  const sidecar = {
    format: incoming.audio?.format || 'language-learning/tts-audio-bundle',
    version: incoming.audio?.version || 1,
    exportedAt: newB.exportedAt,
    source: { bundleExportedAt: newB.exportedAt, folderId: 'root' },
    audio,
    bytes: audio.reduce((s, it) => s + (it.audio?.length || 0), 0),
  }
  return { bundle, audio: sidecar }
}

// 单篇文章合并：以 IndexedDB 基线为底，只替换 incoming.source.articleId 那一篇的
// 文章本体 + 其批注/收藏/笔迹/音频，其余文章、文件夹、音频原样保留。幂等。
export function mergeArticleSnapshot(cached, incoming) {
  const oldB = cached?.bundle
  const newB = incoming?.bundle
  const articleId = newB?.source?.articleId
  if (!oldB || !newB || !articleId ||
      oldB.format !== newB.format || oldB.version !== newB.version) {
    return incoming
  }

  const oldArticles = oldB.articles || []
  const keptOldArticles = oldArticles.filter((a) => a.id !== articleId)
  const keptOldArticleIds = new Set(keptOldArticles.map((a) => a.id))
  const articles = dedupByKey([...(newB.articles || []), ...keptOldArticles], 'id')

  // 文件夹：新包的祖先链并入旧基线（保留原有层级，不删任何文件夹）
  const folders = dedupByKey([...(newB.folders || []), ...(oldB.folders || [])], 'id')

  const keepOldRefs = (arr) => (arr || []).filter((x) => keptOldArticleIds.has(x.articleId))
  const annotations = dedupByKey([...(newB.annotations || []), ...keepOldRefs(oldB.annotations)], 'id')
  const favorites = dedupByKey([...(newB.favorites || []), ...keepOldRefs(oldB.favorites)], 'articleId')
  const canvasStrokes = dedupByKey([...(newB.canvasStrokes || []), ...keepOldRefs(oldB.canvasStrokes)], 'articleId')

  // 音频：有音频包时目标文章的旧 key 由新包覆盖；其余文章的音频 key 全部保留。
  // 无音频包时保留旧基线全部音频（含目标文章已缓存音频），不误删 IndexedDB。
  const incomingAudioFiles = newB.audioManifest?.files || []
  const hasIncomingAudio = Boolean(incoming.audio) || incomingAudioFiles.length > 0
  const oldAudioFiles = (oldB.audioManifest?.files || []).filter((f) => keptOldArticleIds.has(f.articleId))
  const audioFiles = hasIncomingAudio
    ? dedupByKey([...incomingAudioFiles, ...oldAudioFiles], 'key')
    : dedupByKey([...(oldB.audioManifest?.files || []), ...incomingAudioFiles], 'key')
  const keptOldAudioKeys = new Set(oldAudioFiles.map((f) => f.key))
  const audio = dedupByKey([
    ...(incoming.audio?.audio || []),
    ...(cached.audio?.audio || []).filter((it) => hasIncomingAudio ? keptOldAudioKeys.has(it.key) : true),
  ], 'key')

  const bundle = {
    ...newB,
    source: { ...(newB.source || {}), folderId: 'root', folderName: '全部文件夹', articleId: null },
    folders,
    articles,
    annotations,
    favorites,
    canvasStrokes,
    audioManifest: newB.audioManifest
      ? { ...newB.audioManifest, files: audioFiles }
      : oldB.audioManifest
        ? { ...oldB.audioManifest, files: audioFiles }
        : null,
    counts: {
      folders: folders.length,
      articles: articles.length,
      annotations: annotations.length,
      favorites: favorites.length,
      canvasStrokes: canvasStrokes.length,
      audioFiles: audioFiles.length,
    },
  }
  const sidecar = {
    format: incoming.audio?.format || 'language-learning/tts-audio-bundle',
    version: incoming.audio?.version || 1,
    exportedAt: newB.exportedAt,
    source: { bundleExportedAt: newB.exportedAt, folderId: 'root' },
    audio,
    bytes: audio.reduce((s, it) => s + (it.audio?.length || 0), 0),
  }
  return { bundle, audio: sidecar }
}

async function resolveSnapshot() {
  if (previewSource) return previewSource.bundle

  // 文章清单每次全量读（约 4 MB / 7 ms）；音频不在这里读。
  const bundleResp = await fetch('/data/bundle.json')
  if (!bundleResp.ok) throw new Error('未找到本地 bundle.json，请先扫码同步')
  const diskBundle = await bundleResp.json()
  const sig = bundleSignature(diskBundle)

  let meta = null
  let cachedBundle = null
  try {
    ;[meta, cachedBundle] = await Promise.all([readMeta(), readBundle()])
  } catch (_) { /* IndexedDB 不可用时按新包处理 */ }

  // 无新同步包：直接用已落库的完整基线 + 按 key 音频，绝不碰 194 MB 的 audio.json
  if (meta && meta.signature === sig && cachedBundle) {
    // 签名相同说明该包已完整落库；补删上次可能残留的磁盘 audio.json
    // （removeAudioFile 调用失败或落库后被杀进程），幂等、零读取开销。
    try { window.NativeBridge?.removeAudioFile?.() } catch (_) { /* 桌面调试无 Bridge */ }
    return cachedBundle
  }

  // 有新包：勾选「同步音频」时才有 audio.json，才重建音频库；
  // 无音频包时 sidecar 为 null，跳过音频写入，保留 IndexedDB 已缓存音频且不算数据不完整。
  const audioResp = await fetch('/data/audio.json')
  const sidecar = audioResp.ok ? await audioResp.json() : null

  let finalBundle = diskBundle
  const articleId = diskBundle.source?.articleId
  const folderId = diskBundle.source?.folderId
  if (articleId && cachedBundle) {
    // 单篇文章包：仅替换该篇及其附属数据，音频由 syncAudioStore 按最终清单白名单统一处理
    finalBundle = mergeArticleSnapshot(
      { bundle: cachedBundle, audio: null },
      { bundle: diskBundle, audio: sidecar },
    ).bundle
  } else if (folderId && folderId !== 'root' && cachedBundle) {
    // 单文件夹包：以基线合并，音频由 syncAudioStore 按最终清单白名单统一处理
    finalBundle = mergeFolderSnapshot(
      { bundle: cachedBundle, audio: null },
      { bundle: diskBundle, audio: sidecar },
    ).bundle
  }

  try {
    // 顺序要紧：音频与基线都落库成功后，才让 APK 删除磁盘 audio.json
    if (sidecar) await syncAudioStore(sidecar.audio || [], finalBundle.audioManifest?.files || [])
    await idbPut(STORE_BUNDLE, finalBundle, DATA_KEY)
    await idbPut(STORE_META, { signature: sig }, DATA_KEY)
    try { window.NativeBridge?.removeAudioFile?.() } catch (_) { /* 桌面调试无 Bridge */ }
  } catch (_) {
    // 落库失败（如配额不足）：保留磁盘 audio.json，下次启动重试；有基线则降级显示
    if (cachedBundle) return cachedBundle
  }
  return finalBundle
}

function getSnapshot() {
  if (!snapshotPromise) snapshotPromise = resolveSnapshot()
  return snapshotPromise
}

export function setPreviewSource(bundle, audioItems = []) {
  previewSource = { bundle, audioMap: new Map((audioItems || []).map((it) => [it.key, it])) }
  resetLocalCache()
}

export function loadBundle() {
  return getSnapshot()
}

// 兼容导出：预览页返回注入的音频表；手机端从 IndexedDB 按 key 读，默认不整包加载。
export async function loadAudioMap() {
  if (previewSource) return previewSource.audioMap
  return sidecarToMap({ audio: await getAllAudio() })
}

async function getAllAudio() {
  const db = await openBaselineDb()
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE_AUDIO, 'readonly').objectStore(STORE_AUDIO).getAll()
    req.onsuccess = () => resolve(req.result || [])
    req.onerror = () => reject(req.error)
  })
}

export { getAudio, putAudio }

export function resetLocalCache() {
  snapshotPromise = null
  cachedDb?.close()
  cachedDb = null
  cachedDbPromise = null
}

// 与 server/ttsCache.js 的 normalizeTtsText / readTtsKey 保持一致
export function normalizeTtsText(text) {
  return String(text == null ? '' : text)
    .replace(/[‘’]|&lsquo;|&rsquo;|&#8216;|&#8217;/g, "'")
    .replace(/[“”]|&ldquo;|&rdquo;|&#8220;|&#8221;/g, '"')
}

export async function readTtsKey(text, voice = MOBILE_VOICE, rate = MOBILE_RATE) {
  const str = `${text}\u0000${voice}\u0000${rate}`
  if (globalThis.crypto?.subtle) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str))
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  return sha256Utf8(str) // file:// 等非安全上下文兜底
}

// 纯 JS SHA-256（UTF-8），仅当 WebView 未暴露 crypto.subtle 时使用
function sha256Utf8(ascii) {
  const bytes = new TextEncoder().encode(ascii)
  const K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]
  const bitLen = bytes.length * 8
  const padded = [...bytes, 0x80]
  while (padded.length % 64 !== 56) padded.push(0)
  const hi = Math.floor(bitLen / 0x100000000), lo = bitLen >>> 0
  padded.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
    (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255)
  let h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]
  const rotr = (x, n) => (x >>> n) | (x << (32 - n))
  for (let off = 0; off < padded.length; off += 64) {
    const w = new Array(64)
    for (let i = 0; i < 16; i++) {
      w[i] = (padded[off + i * 4] << 24) | (padded[off + i * 4 + 1] << 16) |
        (padded[off + i * 4 + 2] << 8) | padded[off + i * 4 + 3]
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      hh = g; g = f; f = e; e = (d + t1) >>> 0
      d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    h = [a, b, c, d, e, f, g, hh].map((v, i) => (h[i] + v) >>> 0)
  }
  return h.map((v) => v.toString(16).padStart(8, '0')).join('')
}

export function normalizeQuotes(s) {
  return String(s == null ? '' : s)
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
}

// 正文段落（与 ArticlePage.paragraphs 一致：归一引号 + 去空行）
export function splitParagraphs(content) {
  return normalizeQuotes(content)
    .split('\n')
    .filter((l) => l.trim())
}

// 按正文段落索引组织批注与红线，便于逐段渲染
export function indexAnnotations(annotations = []) {
  const byPara = new Map()
  for (const a of annotations) {
    const k = a.paragraphIndex
    if (!byPara.has(k)) byPara.set(k, [])
    byPara.get(k).push(a)
  }
  return byPara
}

export function indexStrokes(canvasStrokes = []) {
  // strokes_data 里每条 stroke 带 t:{pIdx,start,end}；pIdx 是 overlay 块下标（含标题，故 +1 对应正文段）
  // 与 ArticlePage.paragraphs 的偏移见 RedLineOverlay.vue:755（pIdx = paragraphIndex + 1）
  const byPara = new Map()
  for (const rec of canvasStrokes) {
    for (const s of rec.strokes || []) {
      if (!s.t || !Number.isInteger(s.t.pIdx)) continue
      const para = s.t.pIdx - 1
      if (para < 0) continue
      if (!byPara.has(para)) byPara.set(para, [])
      byPara.get(para).push({ start: s.t.start, end: s.t.end })
    }
  }
  return byPara
}

// 把一段文本按批注区间切成片段，供高亮/下划线渲染。
// 与网页 useAnnotations.js一致：覆盖同一片段的多条批注按 highlight > underline 优先级取主批注，
// 同时保留所有命中的 type，方便叠加样式（如黄底 + 红下划线）。
const ANN_PRIORITY = { highlight: 3, underline: 2, sentence: 1 }
// extra: { reading: {start,end}|null, noteSpans: [{start,end,noteIndex}] }
//   reading 为朗读逐词高亮区间；noteSpans 为笔记英文行在正文的定位区间（点击唤起笔记卡片）
export function segmentParagraph(text, anns = [], reds = [], extra = {}) {
  const reading = extra.reading || null
  const noteSpans = extra.noteSpans || []
  const favoriteSpans = extra.favoriteSpans || []
  const cuts = new Set([0, text.length])
  for (const a of anns) {
    if (a.startOffset >= 0 && a.endOffset <= text.length && a.endOffset > a.startOffset) {
      cuts.add(a.startOffset)
      cuts.add(a.endOffset)
    }
  }
  for (const r of reds) {
    if (r.start >= 0 && r.end <= text.length && r.end > r.start) {
      cuts.add(r.start)
      cuts.add(r.end)
    }
  }
  if (reading && reading.start >= 0 && reading.end <= text.length && reading.end > reading.start) {
    cuts.add(reading.start)
    cuts.add(reading.end)
  }
  for (const ns of noteSpans) {
    if (ns.start >= 0 && ns.end <= text.length && ns.end > ns.start) {
      cuts.add(ns.start)
      cuts.add(ns.end)
    }
  }
  for (const fs of favoriteSpans) {
    if (fs.start >= 0 && fs.end <= text.length && fs.end > fs.start) {
      cuts.add(fs.start)
      cuts.add(fs.end)
    }
  }
  const points = [...cuts].sort((a, b) => a - b)
  const segs = []
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i]
    const end = points[i + 1]
    if (end <= start) continue
    const hitAnns = anns.filter((a) => a.startOffset <= start && a.endOffset >= end)
    const hitReds = reds.filter((r) => r.start <= start && r.end >= end)
    const ordered = hitAnns.slice().sort((a, b) => (ANN_PRIORITY[b.type] || 0) - (ANN_PRIORITY[a.type] || 0))
    const hitNote = noteSpans.find((ns) => ns.start <= start && ns.end >= end)
    const hitFav = favoriteSpans.some((fs) => fs.start <= start && fs.end >= end)
    const isReading = !!(reading && reading.start <= start && reading.end >= end)
    // 与网页 buildParagraphSegments / englishSegments 一致：key 编码片段起点与覆盖批注 id，
    // 叠加 / 删除批注改变覆盖集合时强制重建 DOM，避免索引 key 复用旧节点导致样式不刷新
    const annKey = ordered.map((a) => a.id || `${a.type}:${a.startOffset}:${a.endOffset}`).join(',')
    const key = [
      ordered.length ? 'a' + start + '_' + annKey : 't' + start,
      hitReds.length ? 'r' : '',
      isReading ? 'g' : '',
      hitNote ? 'n' + hitNote.noteIndex : '',
      hitFav ? 'f' : '',
    ].join('_')
    segs.push({
      text: text.slice(start, end),
      start,
      key,
      anns: ordered,
      types: [...new Set(ordered.map((a) => a.type))],
      red: hitReds.length > 0,
      note: ordered.find((a) => a.note && a.note.trim())?.note || '',
      reading: isReading,
      noteIndex: hitNote ? hitNote.noteIndex : -1,
      favorite: hitFav,
    })
  }
  return segs
}

// Edge TTS WordBoundary 时间戳（offset/duration 单位 100ns tick）→ 段内字符区间。
// 与网页 selectionText.locateTtsWords 同源：顺序游标逐词定位，找不到的词丢弃（音频照播、不高亮）。
export function locateTtsWords(words, fullText) {
  let cursor = 0
  const result = []
  for (const w of words || []) {
    const raw = (w.text || '').trim()
    if (!raw) continue
    const pos = normKey(fullText.slice(cursor)).indexOf(normKey(raw))
    if (pos < 0) continue
    const start = cursor + pos
    const end = start + raw.length
    cursor = end
    result.push({ start, end, timeMs: (w.offset || 0) / 10000, durMs: (w.duration || 0) / 10000 })
  }
  return result
}

// 搜索结果正文命中片段（对齐网页 server /api/articles/search 与 useArticleSearch.highlightedSnippet）：
// 首个命中段落取命中词前 40 / 后 100 字符，两端加 …，返回分段数组供 <mark class="search-hit"> 渲染。
export function searchSnippetParts(content, q) {
  const paras = splitParagraphs(content)
  const key = normKey(q)
  if (!key) return []
  const hitIndex = paras.findIndex((p) => normKey(p).includes(key))
  if (hitIndex < 0) return []
  const para = paras[hitIndex]
  const pos = normKey(para).indexOf(key)
  const start = Math.max(0, pos - 40)
  const end = Math.min(para.length, pos + q.length + 100)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < para.length ? '…' : ''
  const snippet = prefix + para.slice(start, end) + suffix
  const a = prefix.length + (pos - start)
  const b = a + q.length
  return [
    { text: snippet.slice(0, a), hit: false },
    { text: snippet.slice(a, b), hit: true },
    { text: snippet.slice(b), hit: false },
  ].filter((p) => p.text)
}

// 笔记英文行内按整词边界查找子串（对齐网页 NotePanel.findWholeWordMatches，回退定位用）
function findWholeWordMatches(text, query) {
  const out = []
  const lowerText = normKey(text)
  const lowerQ = normKey(query)
  if (!lowerQ) return out
  let from = 0
  while (from < lowerText.length) {
    const idx = lowerText.indexOf(lowerQ, from)
    if (idx === -1) break
    const end = idx + lowerQ.length
    const before = idx === 0 ? '' : lowerText[idx - 1]
    const after = end >= lowerText.length ? '' : lowerText[end]
    if (!/\w/.test(before) && !/\w/.test(after)) out.push([idx, end])
    from = idx + 1
  }
  return out
}

// 把正文批注（高亮/下划线）与红线区间投影到笔记英文行，返回与正文一致的片段数组。
// 与网页 NotePanel.englishSegments 同源：先定位英文行在正文中的落点再投影，
// 定位不到时按整词匹配批注文本回退，保证笔记英文行与弹出笔记卡片都显示正文的全部标记。
export function segmentEnglishLine(text, paragraphs = [], annIndex = null, redIndex = null) {
  const anchor = findTextInParagraphs(text, paragraphs)
  const hits = []
  const redHits = []
  if (anchor) {
    const base = anchor.startOffset
    for (const a of annIndex?.get(anchor.paragraphIndex) || []) {
      const s = Math.max(0, (a.startOffset || 0) - base)
      const e = Math.min(text.length, (a.endOffset || 0) - base)
      if (e > s) hits.push({ id: a.id, startOffset: s, endOffset: e, type: a.type, note: a.note })
    }
    for (const r of redIndex?.get(anchor.paragraphIndex) || []) {
      const s = Math.max(0, (r.start || 0) - base)
      const e = Math.min(text.length, (r.end || 0) - base)
      if (e > s) redHits.push({ start: s, end: e })
    }
  }
  if (!anchor && !hits.length) {
    // 与网页 NotePanel.englishSegments 回退一致：normKey 等长归一后按整词边界取全部命中
    const key = normKey(text)
    for (const list of annIndex?.values() || []) {
      for (const a of list) {
        const k = normKey(a.text)
        if (!k) continue
        for (const [s, e] of findWholeWordMatches(key, k)) {
          hits.push({ id: a.id, startOffset: s, endOffset: e, type: a.type, note: a.note })
        }
      }
    }
  }
  return segmentParagraph(text, hits, redHits)
}

// 汇总收藏面板三类只读数据（对齐网页 NotePanel 的 markedPanel，数据全部来自同步包）：
//   - 重点词汇 markedItems：notes 的 vocabItems 中被 marks 标记的词
//   - 收藏句子 favoriteList：articles[].noteFavorites 的 {english, chinese, vocabItems}
//   - 批注 annotationItems：annotations 按正文顺序
export function collectMarkedPanel(article, annotations = []) {
  const notes = parseNoteCards(article?.notes)
  const marks = article?.marks || {}
  const markedItems = []
  notes.forEach((n, i) => {
    const vocab = n.vocabRaw ? n.vocabRaw.split('\\').map((s) => s.trim()).filter(Boolean) : []
    vocab.forEach((v) => {
      if (marks[i + '__' + v]) markedItems.push({ key: i + '__' + v, noteIndex: i, vocab: v })
    })
  })
  const favoriteList = (article?.noteFavorites || []).map((f) => ({
    english: (f && f.english) || '',
    chinese: (f && f.chinese) || '',
    vocabItems: (f && f.vocabItems) || [],
  }))
  const annotationItems = annotations
    .slice()
    .sort((a, b) => {
      const p = (a.paragraphIndex || 0) - (b.paragraphIndex || 0)
      if (p) return p
      const s = (a.startOffset || 0) - (b.startOffset || 0)
      if (s) return s
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
    })
  return { markedItems, favoriteList, annotationItems }
}

// 查找词清洗：与网页 useArticleSearch.normalizeQuery 一致，去除首尾连续标点与空白
export function normalizeQuery(q) {
  return String(q ?? '').trim().replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '')
}

export { parseNoteCards, findTextInParagraphs, normKey, compareArticlesByTitle }

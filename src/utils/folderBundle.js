// 文件夹数据包（.llfolder.json / .llfolder.zip）：前端下载与快速预检
// 契约见 markdown/FOLDER_IMPORT_EXPORT.md，后端为准的校验在 server/folderBundle.js
import JSZip from 'jszip'

export const BUNDLE_FORMAT = 'language-learning/folder-bundle'
export const BUNDLE_VERSION = 2
export const SUPPORTED_BUNDLE_VERSIONS = [1, 2]
export const AUDIO_SIDECAR_FORMAT = 'language-learning/tts-audio-bundle'
export const AUDIO_SIDECAR_VERSION = 1
export const MAX_BUNDLE_BYTES = 500 * 1024 * 1024

export function formatBytes(n) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function limitText() {
  return `${MAX_BUNDLE_BYTES / 1024 / 1024} MB`
}

function textBytes(text) {
  return new Blob([text]).size
}

function safeFileName(name) {
  return String(name || '文件夹')
    .replace(/[\\/:*?"<>|\r\n]/g, '_')
    .slice(0, 60)
}

function dateTag() {
  const d = new Date()
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return blob.size
}

function parseBundleText(text, bytes) {
  let bundle
  try {
    bundle = JSON.parse(text)
  } catch (_) {
    throw new Error('文件不是有效 JSON')
  }
  if (bundle?.format !== BUNDLE_FORMAT) throw new Error('不是有效的文件夹数据包（format 不匹配）')
  if (!SUPPORTED_BUNDLE_VERSIONS.includes(bundle.version)) {
    throw new Error(`不支持的数据包版本：${bundle.version}（当前支持 v${SUPPORTED_BUNDLE_VERSIONS.join('/')}）`)
  }
  if (!Array.isArray(bundle.folders) || !Array.isArray(bundle.articles)) {
    throw new Error('数据包缺少 folders / articles 数组')
  }
  return { bundle, bytes }
}

function parseSidecarText(text, bytes, bundle) {
  let sidecar
  try {
    sidecar = JSON.parse(text)
  } catch (_) {
    throw new Error('音频边车不是有效 JSON')
  }
  if (sidecar?.format !== AUDIO_SIDECAR_FORMAT) throw new Error('不是有效的音频边车文件（format 不匹配）')
  if (sidecar.version !== AUDIO_SIDECAR_VERSION) {
    throw new Error(`不支持的音频边车版本：${sidecar.version}（当前支持 v${AUDIO_SIDECAR_VERSION}）`)
  }
  if (!Array.isArray(sidecar.audio)) throw new Error('音频边车缺少 audio 数组')
  if (bundle && sidecar.source?.bundleExportedAt !== bundle.exportedAt) {
    throw new Error('音频边车与主包不匹配（导出时间不一致），请确认二者来自同一次导出')
  }
  return { sidecar, bytes }
}

// 前端快速预检（不替代后端 validate）：避免把明显不合法的文件发到服务端
export async function readBundleFile(file) {
  if (!file) throw new Error('请先选择 .llfolder.json 文件')
  if (file.size > MAX_BUNDLE_BYTES) {
    throw new Error(`文件 ${formatBytes(file.size)} 超过 ${limitText()} 上限，请按子文件夹分批导出`)
  }
  return parseBundleText(await file.text(), file.size)
}

// 音频边车独立预检：bundle 为空时跳过 bundleExportedAt 对齐（可稍后单独补导）
export async function readAudioSidecarFile(file, bundle) {
  if (!file) return null
  if (file.size > MAX_BUNDLE_BYTES) {
    throw new Error(`音频边车 ${formatBytes(file.size)} 超过 ${limitText()} 上限，请按子文件夹分别导出`)
  }
  const parsed = parseSidecarText(await file.text(), file.size, bundle)
  return { ...parsed, fileName: file.name }
}

// 单文件 ZIP：内含 <名称>.llfolder.json，含音频时再内含 <名称>.llaudio.json
export async function readBundleZipFile(file) {
  if (!file) throw new Error('请先选择 .llfolder.zip 文件')
  if (!/\.llfolder\.zip$/i.test(file.name)) throw new Error('请选择 .llfolder.zip 数据包')
  if (file.size > MAX_BUNDLE_BYTES) {
    throw new Error(`压缩包 ${formatBytes(file.size)} 超过 ${limitText()} 上限，请按子文件夹分别导出`)
  }
  let zip
  try {
    zip = await JSZip.loadAsync(file)
  } catch (_) {
    throw new Error('压缩包不是有效 ZIP 文件')
  }
  const entries = Object.values(zip.files).filter((f) => !f.dir)
  const mainEntry = entries.find((f) => /\.llfolder\.json$/i.test(f.name))
  if (!mainEntry) throw new Error('ZIP 内缺少 .llfolder.json 主数据包')
  const mainText = await mainEntry.async('string')
  const parsedBundle = parseBundleText(mainText, textBytes(mainText))

  let sidecarInfo = null
  const sidecarEntry = entries.find((f) => /\.llaudio\.json$/i.test(f.name))
  if (sidecarEntry) {
    const sidecarText = await sidecarEntry.async('string')
    sidecarInfo = {
      ...parseSidecarText(sidecarText, textBytes(sidecarText), parsedBundle.bundle),
      fileName: sidecarEntry.name,
    }
  }
  return {
    bundle: parsedBundle.bundle,
    sidecar: sidecarInfo?.sidecar || null,
    sidecarInfo,
    bytes: file.size,
    fileName: file.name,
  }
}

// 导出：后端返回纯 JSON，这里保留单文件下载能力（ZIP 导出走 exportBundleZip）
export async function exportFolderBundle(folderId, fallbackName = '') {
  const { bundle, text } = await fetchBundleJson(folderId)
  const fileName = `${safeFileName(bundle.source?.folderName || fallbackName)}-${dateTag()}.llfolder.json`
  const bytes = downloadBlob(new Blob([text], { type: 'application/json;charset=utf-8' }), fileName)
  return { bundle, bytes, fileName }
}

async function fetchBundleJson(folderId) {
  const res = await fetch(`/api/folders/${encodeURIComponent(folderId)}/export`)
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const data = await res.json()
      if (data?.message) msg += `：${data.message}`
    } catch (_) {
      /* 非 JSON 错误页忽略 */
    }
    throw new Error(msg)
  }
  const text = await res.text()
  const parsed = parseBundleText(text, textBytes(text))
  return { bundle: parsed.bundle, text }
}

// 音频边车导出（P3）：用刚下载主包的字段回传，保证与主包严格对齐。
// 超限（413）直接抛后端提示「请按子文件夹分别导出」，不做自动分片。
async function fetchAudioSidecar(bundle) {
  if (!bundle?.audioManifest?.files?.length) return null
  const res = await fetch('/api/folders/export-audio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      exportedAt: bundle.exportedAt,
      source: bundle.source,
      audioManifest: bundle.audioManifest,
    }),
  })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const data = await res.json()
      if (data?.message) msg = data.message
    } catch (_) { /* 非 JSON 错误页忽略 */ }
    throw new Error(msg)
  }
  const text = await res.text()
  return { sidecar: parseSidecarText(text, textBytes(text), bundle).sidecar, text }
}

export async function exportAudioSidecar(bundle) {
  const audio = await fetchAudioSidecar(bundle)
  if (!audio) return null
  const fileName = `${safeFileName(bundle.source?.folderName || '文件夹')}-${dateTag()}.llaudio.json`
  const bytes = downloadBlob(new Blob([audio.text], { type: 'application/json;charset=utf-8' }), fileName)
  return { sidecar: audio.sidecar, bytes, fileName }
}

// 始终导出一个 .llfolder.zip；有音频时把原双文件（主包 + 边车）一起打进 ZIP。
export async function exportBundleZip(folderId, fallbackName = '', withAudio = false) {
  const { bundle, text: mainText } = await fetchBundleJson(folderId)
  const stem = `${safeFileName(bundle.source?.folderName || fallbackName)}-${dateTag()}`
  const mainName = `${stem}.llfolder.json`
  const zip = new JSZip()
  zip.file(mainName, mainText)

  let sidecar = null
  let sidecarName = ''
  let audioError = ''
  if (withAudio) {
    try {
      const audio = await fetchAudioSidecar(bundle)
      if (audio) {
        sidecar = audio.sidecar
        sidecarName = `${stem}.llaudio.json`
        zip.file(sidecarName, audio.text)
      }
    } catch (err) {
      audioError = err.message || '未知错误'
    }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  })
  if (blob.size > MAX_BUNDLE_BYTES) {
    throw new Error(`压缩包 ${formatBytes(blob.size)} 超过 ${limitText()} 上限，请按子文件夹分别导出`)
  }
  const fileName = `${stem}.llfolder.zip`
  downloadBlob(blob, fileName)
  return {
    bundle,
    sidecar,
    audioError,
    entries: [mainName, ...(sidecarName ? [sidecarName] : [])],
    bytes: blob.size,
    fileName,
  }
}

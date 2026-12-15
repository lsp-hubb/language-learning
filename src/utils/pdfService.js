// PDF / 图片导出服务同源前缀：本机由 Vite/nginx 把 /pdf-api 反代到 127.0.0.1:5057。
// 不写死 127.0.0.1:5057 —— 公网/LAN 访问时浏览器看到的必须是同源地址，
// 否则请求打回用户自己的机器；改前缀时同步 vite.config.js proxy 与 nginx 配置。
export const PDF_SERVICE_URL = '/pdf-api'

// 前端生成的文件（视频 / 字幕）交给后端直接落盘，避免走浏览器下载。
// 文件名走 query（中文需编码），请求体是原始字节，不引入 multipart 依赖。
export async function saveExportFile(name, blob) {
  const url = `${PDF_SERVICE_URL}/api/save-export-file?name=${encodeURIComponent(name)}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: blob,
  })
  if (!res.ok) {
    const d = await res.json().catch(() => ({}))
    throw new Error((d && d.error) || `服务返回 ${res.status}`)
  }
  return await res.json()
}

// RFC 5987：优先取 filename*=UTF-8''...，兼容老式 filename="..."
export function parseHeaderFilename(header, fallback = '') {
  if (!header) return fallback
  const m = /filename\*=UTF-8''([^;]+)/i.exec(header)
  if (m) {
    try {
      return decodeURIComponent(m[1])
    } catch {
      /* 忽略，退回普通 filename */
    }
  }
  const m2 = /filename="?([^";]+)"?/i.exec(header)
  return m2 ? m2[1].trim() : fallback
}

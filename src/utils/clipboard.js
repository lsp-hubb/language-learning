// 复制文本到剪贴板：优先 Clipboard API，失败时降级到 textarea + execCommand
export async function copyText(text) {
  const value = String(text ?? '').trim()
  if (!value) return false
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {}
  try {
    const ta = document.createElement('textarea')
    ta.value = value
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

// 轻提示：在右键位置附近短暂显示一段文字（与 NotePanel 词汇右键复制提示同款）
export function showCopyTip(x, y, msg = '已复制', duration = 1200) {
  const tip = document.createElement('div')
  tip.textContent = msg
  tip.style.cssText =
    'position:fixed;z-index:10001;left:' + (x + 8) +
    'px;top:' + (y + 8) +
    'px;background:rgba(0,0,0,.75);color:#fff;' +
    'padding:4px 10px;border-radius:4px;font-size:12px;pointer-events:none;'
  document.body.appendChild(tip)
  setTimeout(() => {
    if (tip.parentNode === document.body) document.body.removeChild(tip)
  }, duration)
}

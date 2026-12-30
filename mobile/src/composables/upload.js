import {
  bundle, articleEdits, readerArticle, uploadBusy,
} from './state.js'
import {
  loadBundle, getAllArticleEdits, collectFolderArticleIds, applyUploadedEdits,
} from '../data.js'
import { showToast } from './toast.js'

// ===== 手机 → 电脑回传：扫码拿到电脑端范围地址，上报本机 IndexedDB edits =====
let uploadCallbackSeq = 0

export function requestUploadScan() {
  if (window.NativeBridge?.requestUploadScan) window.NativeBridge.requestUploadScan()
  else showToast('请在手机 APK 中使用回传功能')
}

export async function handleMobileUploadReady(url) {
  if (uploadBusy.value) { showToast('正在回传，请稍候'); return }
  let uploadTimer = 0
  let u
  try { u = new URL(url) } catch (_) { showToast('回传地址无效'); return }
  const scope = u.searchParams.get('scope')
  const articleId = u.searchParams.get('articleId')
  const folderId = u.searchParams.get('folderId')
  if (scope !== 'article' && scope !== 'folder') {
    showToast('回传范围无效，仅支持单篇或单文件夹')
    return
  }
  try {
    const all = await getAllArticleEdits()
    const b = bundle.value || (await loadBundle())
    const allowed = scope === 'article'
      ? new Set(articleId ? [articleId] : [])
      : (folderId ? collectFolderArticleIds(b, folderId) : new Set())
    const edits = all.filter((e) => allowed.has(e.articleId))
    if (!edits.length) {
      showToast('所选范围内没有待回传的收藏 / 重点修改')
      return
    }
    if (!window.NativeBridge?.postJson) {
      showToast('当前 APK 不支持回传，请更新版本')
      return
    }
    const payload = {
      scope,
      articleId: scope === 'article' ? articleId : undefined,
      folderId: scope === 'folder' ? folderId : undefined,
      edits,
    }
    const callbackId = 'u' + (++uploadCallbackSeq)
    uploadBusy.value = true
    showToast('正在回传…')
    // H5 侧 15s 兜底（与原生 postJson 的 15s 总超时一致），防止桥接回调丢失时按钮一直转圈
    uploadTimer = setTimeout(() => {
      delete window.__mobileUploadCb
      uploadBusy.value = false
      showToast('回传超时（15s），请检查同一 WiFi 与 5173 端口')
    }, 15000)
    window.__mobileUploadCb = (id, res) => {
      if (String(id) !== callbackId) return
      clearTimeout(uploadTimer)
      delete window.__mobileUploadCb
      uploadBusy.value = false
      if (res && res.ok) {
        applyUploadedEdits(edits).then((next) => {
          bundle.value = next
          articleEdits.value = { favoriteAdd: [], favoriteDel: [], marks: {} }
          if (readerArticle.value) {
            readerArticle.value = (next.articles || []).find((a) => a.id === readerArticle.value.id) || readerArticle.value
          }
          showToast(`已回传 ${res.data?.count || edits.length} 篇的收藏与重点`)
        }).catch(() => showToast('回传成功，但刷新本机状态失败'))
      } else {
        showToast('回传失败：' + (res?.message || res?.error || '请检查同一 WiFi 与 5173 端口'))
      }
    }
    window.NativeBridge.postJson(url, JSON.stringify(payload), callbackId)
  } catch (e) {
    clearTimeout(uploadTimer)
    uploadBusy.value = false
    delete window.__mobileUploadCb
    showToast('回传失败：' + (e.message || '未知错误'))
  }
}

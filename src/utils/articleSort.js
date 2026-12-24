// 标题排序键：前导数字（"27 Business..." → 27）与 Page 页码（"Page11-Lighting the Way" → 11）
// 都按数值排，其余标题回退为整串比较；文件夹列表、文章页书签列表与手机端文章列表共用，
// 避免桌面网页与手机页面两处排序规则漂移。
export function articleSortKey(title) {
  const m = String(title || '').match(/^(?:page\s*)?(\d+)/i)
  return m ? parseInt(m[1], 10) : title || ''
}

export function compareArticlesByTitle(a, b) {
  const ka = articleSortKey(a.title)
  const kb = articleSortKey(b.title)
  if (typeof ka === 'number' && typeof kb === 'number') {
    // 页码 / 前导数字相同时不能靠稳定排序保留接口原始顺序，再按完整标题定序
    if (ka !== kb) return ka - kb
    return String(a.title || '').localeCompare(String(b.title || ''))
  }
  return String(ka).localeCompare(String(kb))
}

// 有道 result 页面解析（纯函数，便于单测）
// 说明：有道解析依赖 CSS class 正则，页面改版可能失效；这里对空释义做「明确返回空」
// 而非抛异常，由上层 doLookup 统一转成「未找到释义」提示，避免静默失败。

// 常见 HTML 实体（含释义里实测出现的 &lt; / &gt;）
const NAMED_ENTITIES = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
}

/** 解码 HTML 实体：命名实体 + 十进制/十六进制数字实体。未知实体原样保留。 */
export function decodeHtmlEntities(input = '') {
  return String(input).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] === '#') {
      const isHex = code[1]?.toLowerCase() === 'x'
      const num = parseInt(code.slice(isHex ? 2 : 1), isHex ? 16 : 10)
      if (Number.isFinite(num) && num > 0 && num <= 0x10ffff) {
        return String.fromCodePoint(num)
      }
      return match
    }
    const key = code.toLowerCase()
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key)
      ? NAMED_ENTITIES[key]
      : match
  })
}

/**
 * 取音标文本：先去外层空白、再剥首尾斜杠、最后再去一次内侧空白。
 * 修复 "/ həˈləʊ /" → "həˈləʊ"（旧实现只 trim 外侧，斜杠内侧空格残留）。
 */
function normalizePhoneText(raw = '') {
  return String(raw)
    .replace(/^\s+|\s+$/g, '')
    .replace(/^\/+\s*|\s*\/*$/g, '')
    .replace(/^\s+|\s+$/g, '')
}

export function extractYoudaoPhonetic(html = '') {
  const result = { uk: '', us: '' }

  // 方法1（首选）：div.phone_con > div.per-phone > span + span.phonetic
  const phoneConRe = /<div[^>]*class="phone_con"[^>]*>([\s\S]*?)<\/div>/i
  const phoneConMatch = phoneConRe.exec(html)
  if (phoneConMatch) {
    const perPhoneRe = /<div[^>]*class="per-phone"[^>]*>([\s\S]*?)<\/div>/gi
    let m
    while ((m = perPhoneRe.exec(phoneConMatch[1])) !== null) {
      const block = m[1]
      const langMatch = /<span[^>]*>([^<]*)<\/span>/i.exec(block)
      const phoneMatch = /<span[^>]*class="phonetic"[^>]*>([^<]+)<\/span>/i.exec(block)
      if (langMatch && phoneMatch) {
        const lang = langMatch[1].trim()
        const phone = normalizePhoneText(phoneMatch[1])
        if (phone) {
          if (lang.includes('英')) result.uk = `/${phone}/`
          else if (lang.includes('美')) result.us = `/${phone}/`
        }
      }
    }
  }

  // 方法2（备选）：直接取所有 span.phonetic
  if (!result.uk && !result.us) {
    const phoneRe = /<span[^>]*class="phonetic"[^>]*>([^<]+)<\/span>/gi
    const phonetics = []
    let m
    while ((m = phoneRe.exec(html)) !== null) {
      const phone = normalizePhoneText(m[1])
      if (phone) phonetics.push(phone)
    }
    if (phonetics[0]) result.uk = `/${phonetics[0]}/`
    if (phonetics[1]) result.us = `/${phonetics[1]}/`
  }

  return result
}

// 人名条目判定：有道把人名 / 姓氏译名混进普通词性（如「【名】 （Dull）（罗、匈）杜尔…（英）达尔（人名）」，
// 或「n. 特拉弗斯（英语姓氏，也用作男子名；通常写作 Travers，首字母大写）」，
// 或新版「n. （英）人名：Shirk，舍克」/「n. （Borne，大写）人名（姓氏），（德、西、法）博尔内」）。
// 满足任一即剔除：词性含「【名】」、译文含「（人名）」，或音译名强特征（「X语姓氏」/「也用作男/女子名」/
// 「通常写作 Xxx，首字母大写」/「（Xxx，大写）」/「人名（姓氏）」/「人名：」或「姓氏：」标签 /
// 多国别音译与人名提示同现）。不单独匹配「姓氏」，以免误删 surname="姓氏" 这类正常释义。
function isPersonNameDef(partOfSpeech, translation) {
  if (partOfSpeech.includes('【名】') || translation.includes('（人名）')) return true
  if (/[\u4e00-\u9fa5]语姓氏/.test(translation)) return true
  if (/用作(?:男|女|人)子?名/.test(translation)) return true
  if (/通常写作\s*[A-Za-z][A-Za-z\s]*[，,]\s*首字母大写/.test(translation)) return true
  // 新版格式「（英）人名：Shirk，舍克」：带冒号的「人名 / 姓氏」标签，不误伤「姓，姓氏」
  if (/(?:人名|姓氏)\s*[:：]/.test(translation)) return true
  // 新版格式「（Borne，大写）人名（姓氏），（德、西、法）博尔内」：括号内英文专名 + 大写提示
  if (/[（(]\s*[A-Za-z][A-Za-z\s'-]*\s*[，,]\s*(?:首)?(?:字母)?大写\s*[）)]/.test(translation)) return true
  // 无冒号但带括号补充的「人名（姓氏）」标签
  if (/(?:人名|姓氏)\s*[（(]\s*(?:人名|姓氏)[）)]/.test(translation)) return true
  // 多国别音译（如「（德、西、法）博尔内」）与人名 / 姓氏 / 大写提示同现
  if (
    /(?:人名|姓氏|大写)/.test(translation) &&
    /[（(](?:[\u4e00-\u9fa5]{1,2}[、,，])+[\u4e00-\u9fa5]{1,2}[）)]\s*[\u4e00-\u9fa5]{2,}/.test(
      translation,
    )
  ) {
    return true
  }
  return false
}

export function extractYoudaoDefs(html = '') {
  const defs = []
  const blockRe = /<li[^>]*class="word-exp"[^>]*>([\s\S]*?)<\/li>/gi
  let block
  while ((block = blockRe.exec(html)) !== null) {
    const content = block[1]
    const posMatch = /<span[^>]*class="pos"[^>]*>([^<]*)<\/span>/i.exec(content)
    const transMatch = /<span[^>]*class="trans"[^>]*>([^<]*)<\/span>/i.exec(content)
    if (transMatch) {
      const partOfSpeech = decodeHtmlEntities(posMatch ? posMatch[1].trim() : '')
      const translation = decodeHtmlEntities(transMatch[1].trim())
      if (isPersonNameDef(partOfSpeech, translation)) continue
      defs.push({ part_of_speech: partOfSpeech, translation })
    }
  }
  return defs
}

export function extractYoudaoTranslation(html = '') {
  const re = /<p[^>]*class="trans-content"[^>]*>([\s\S]*?)<\/p>/i
  const m = re.exec(html)
  return m ? decodeHtmlEntities(String(m[1]).replace(/<[^>]+>/g, '').trim()) : ''
}

/** 一次解析出音标 / 释义 / 翻译，供 doLookup 使用。 */
export function parseYoudaoResult(html = '') {
  const { uk, us } = extractYoudaoPhonetic(html)
  const definitions = extractYoudaoDefs(html)
  const translation = definitions.length ? '' : extractYoudaoTranslation(html)
  return { phonetic_uk: uk, phonetic_us: us, definitions, translation }
}

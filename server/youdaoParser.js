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

// 人名条目判定：有道把人名 / 姓氏译名混进普通词性，常见格式：
// - 「【名】 （Dull）（罗、匈）杜尔…（英）达尔（人名）」
// - 「n. 特拉弗斯（英语姓氏，也用作男子名；通常写作 Travers，首字母大写）」
// - 「n. （英）人名：Shirk，舍克」/「n. （Borne，大写）人名（姓氏），（德、西、法）博尔内」
// - 「n. （Ardu）人名；（意）阿尔杜」/「n. （英）人名；阿尔杜」（英文专名括号或单国别音译 + 分号）
// 满足任一强特征即剔除。刻意不单独匹配「姓氏」二字，以免误删 surname="姓，姓氏" 这类正常释义。
const PERSON_NAME_PATTERNS = [
  /[\u4e00-\u9fa5]语姓氏/, // 英语姓氏
  /用作(?:男|女|人)子?名/, // 也用作男子名
  /通常写作\s*[A-Za-z][A-Za-z\s]*[，,]\s*首字母大写/,
  /(?:人名|姓氏)\s*[:：]/, // 人名：/ 姓氏：标签
  // 括号内英文专名 + 大写提示，如「（Borne，大写）」
  /[（(]\s*[A-Za-z][A-Za-z\s'-]*\s*[，,]\s*(?:首)?(?:字母)?大写\s*[）)]/,
  // 括号内英文专名紧接人名 / 姓氏标签，如「（Ardu）人名；（意）阿尔杜」
  /[（(]\s*[A-Za-z][A-Za-z\s'-]*\s*[）)]\s*(?:人名|姓氏|男子名|女子名|男名|女名)/,
  // 人名（姓氏）/ 人名（男子名）/ 姓氏（人名）等括号补充说明
  /(?:人名|姓氏)\s*[（(]\s*(?:人名|姓氏|男子名|女子名|男名|女名|姓|名)\s*[）)]/,
  // 国别括号紧接人名 / 姓氏 + 标点（含分号），如「（英）人名；阿尔杜」
  /[（(]\s*[\u4e00-\u9fa5]{1,2}\s*[）)]\s*(?:人名|姓氏)\s*[:：;；,，]/,
  // 「人名 / 姓氏；<音译>」或「人名 / 姓氏，<音译>」（音译可带单国别括号，如「；（意）阿尔杜」）
  /(?:人名|姓氏)\s*[;；,，]\s*(?:[（(]\s*[\u4e00-\u9fa5]{1,2}\s*[）)]\s*)?[\u4e00-\u9fa5]{2,}/,
]
// 多国别音译（如「（德、西、法）博尔内」）与人名 / 姓氏 / 大写提示同现
const MULTI_COUNTRY_TRANSLIT =
  /[（(](?:[\u4e00-\u9fa5]{1,2}[、,，])+[\u4e00-\u9fa5]{1,2}[）)]\s*[\u4e00-\u9fa5]{2,}/

function isPersonNameDef(partOfSpeech, translation) {
  if (partOfSpeech.includes('【名】') || partOfSpeech.includes('人名')) return true
  if (translation.includes('（人名）') || translation.includes('(人名)')) return true
  if (PERSON_NAME_PATTERNS.some((re) => re.test(translation))) return true
  if (/(?:人名|姓氏|大写)/.test(translation) && MULTI_COUNTRY_TRANSLIT.test(translation)) return true
  return false
}

export function extractYoudaoDefs(html = '') {
  const defs = []
  const blockRe = /<li[^>]*class="word-exp"[^>]*>([\s\S]*?)<\/li>/gi
  let block
  while ((block = blockRe.exec(html)) !== null) {
    const content = block[1]
    const posMatch = /<span[^>]*class="pos"[^>]*>([^<]*)<\/span>/i.exec(content)
    const transMatch = /<span[^>]*class="trans"[^>]*>([\s\S]*?)<\/span>/i.exec(content)
    if (transMatch) {
      const partOfSpeech = decodeHtmlEntities(
        String(posMatch ? posMatch[1] : '').replace(/<[^>]+>/g, '').trim(),
      )
      const translation = decodeHtmlEntities(
        String(transMatch[1]).replace(/<[^>]+>/g, '').trim(),
      )
      if (!translation || isPersonNameDef(partOfSpeech, translation)) continue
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
  // 回退段落翻译同样要过人名过滤，避免仅人名释义通过 translation 漏进原型词区
  const rawTranslation = definitions.length ? '' : extractYoudaoTranslation(html)
  const translation = rawTranslation && !isPersonNameDef('', rawTranslation) ? rawTranslation : ''
  return { phonetic_uk: uk, phonetic_us: us, definitions, translation }
}

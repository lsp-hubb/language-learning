// 英文词形「反向原型」推断 + 相似度排序。
// 思路移植自 d:/PythonFiles/Python/YouDaoNew/word_prototypes.py 与 inflection_rules.py：
// 宁错杀不放漏——生成的是候选集，是否是真词由有道查词结果（音标/释义/翻译）筛选。
// 纯字符串规则、不依赖词典，大小写按原词还原。

const VOWELS = new Set('aeiou')

// ───────────────────── 正向词表（反向映射的来源） ─────────────────────
const IRREGULAR_PLURALS = {
  man: 'men', woman: 'women', foot: 'feet', tooth: 'teeth',
  mouse: 'mice', child: 'children', ox: 'oxen', goose: 'geese',
}
const SAME_FORM_PLURALS = new Set(['sheep', 'deer', 'fish', 'chinese', 'japanese'])
const FOREIGN_PLURALS = {
  analysis: 'analyses', basis: 'bases', crisis: 'crises',
  phenomenon: 'phenomena', criterion: 'criteria', datum: 'data',
}
const COMPOUND_HEAD_FIRST = ['-in-law', '-by', '-in-chief', '-at-arms', '-of-war']
const ING_IRREGULARS = { be: 'being', die: 'dying', lie: 'lying' }

const IRREGULAR_SINGULAR = {}
for (const [single, plural] of Object.entries(IRREGULAR_PLURALS)) {
  ;(IRREGULAR_SINGULAR[plural] ||= []).push(single)
}
const FOREIGN_SINGULAR = {}
for (const [single, plural] of Object.entries(FOREIGN_PLURALS)) {
  ;(FOREIGN_SINGULAR[plural] ||= []).push(single)
}

const IRREGULAR_ADJ = {
  better: ['good', 'well'], best: ['good', 'well'],
  worse: ['bad', 'badly'], worst: ['bad', 'badly'],
  more: ['many', 'much'], most: ['many', 'much'],
  less: ['little'], least: ['little'],
  farther: ['far'], farthest: ['far'], further: ['far'], furthest: ['far'],
}

const DERIVATION_SUFFIXES = [
  'tion', 'sion', 'ation', 'ition',
  'ment', 'ness', 'ance', 'ence',
  'ity', 'ty', 'ship', 'hood', 'dom',
  'age', 'al', 'ing',
  'er', 'or', 'ar', 'ist', 'ee',
  'ful', 'less', 'able', 'ible',
  'ive', 'ous', 'ic', 'ish',
  'ant', 'ent', 'some',
  'ly',
  'en', 'ify', 'ize', 'ise',
]
const NEGATIVE_PREFIXES = ['un', 'in', 'im', 'il', 'ir', 'dis', 'non', 'mis']

// ───────────────────── 工具 ─────────────────────
function dedupe(seq) {
  const seen = new Set()
  const out = []
  for (const x of seq) {
    if (!seen.has(x)) { seen.add(x); out.push(x) }
  }
  return out
}
function restoreCase(original, base) {
  if (original === original.toUpperCase()) return base.toUpperCase()
  if (original[0] === original[0].toUpperCase()) return base.charAt(0).toUpperCase() + base.slice(1)
  return base
}
function isDoubleEnd(stem) {
  return stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]
}

// ───────────────────── 名词：复数 → 单数 ─────────────────────
function singularizeCompound(w) {
  let head, rest
  if (COMPOUND_HEAD_FIRST.some((s) => w.endsWith(s))) {
    ;[head, rest] = w.split('-')
  } else {
    const parts = w.split('-')
    rest = parts.pop()
    head = parts.join('-')
  }
  const s = singularizeNoun(head)
  return (s[0] || head) + '-' + rest
}
function singularizeNoun(word) {
  const w = word.toLowerCase().trim()
  const results = []
  if (w.includes('-')) return dedupe([singularizeCompound(w)])
  if (SAME_FORM_PLURALS.has(w)) results.push(w)
  if (IRREGULAR_SINGULAR[w]) results.push(...IRREGULAR_SINGULAR[w])
  if (FOREIGN_SINGULAR[w]) results.push(...FOREIGN_SINGULAR[w])
  if (w.endsWith('ves')) {
    results.push(w.slice(0, -3) + 'f')
    results.push(w.slice(0, -3) + 'fe')
    if (w.slice(0, -3).endsWith('v')) results.push(w.slice(0, -3) + 'f')
  }
  if (w.endsWith('es')) {
    const stem = w.slice(0, -2)
    results.push(stem)
    if (/[sx]|(ch)|(sh)$/.test(stem)) results.push(stem.slice(0, -1) + 'e')
    if (stem.endsWith('o') || w.slice(0, -3).endsWith('o')) {
      results.push(stem)
      results.push(stem + 'e')
    }
  }
  if (w.endsWith('ies') && w.length > 3) results.push(w.slice(0, -3) + 'y')
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) {
    results.push(w.slice(0, -1))
    results.push(w.slice(0, -1) + 'e')
  }
  results.push(w)
  return dedupe(results)
}

// ───────────────────── 动词：-ing / -s / -ed → 原形 ─────────────────────
function verbBase(word) {
  const w = word.toLowerCase().trim()
  const results = []
  for (const [ingForm, base] of Object.entries(ING_IRREGULARS)) {
    if (w === ingForm + 'ing' || w === ingForm) results.push(base)
  }
  if (w.endsWith('ying') && w.length > 4) results.push(w.slice(0, -4) + 'ie')
  if (w.endsWith('ing') && w.length > 3) {
    const stem = w.slice(0, -3)
    results.push(stem)
    if (isDoubleEnd(stem)) results.push(stem.slice(0, -1))
    results.push(stem + 'e')
  }
  if (w.endsWith('ies') && w.length > 3) {
    results.push(w.slice(0, -3) + 'y')
  } else if (w.endsWith('es') && w.length >= 3) {
    results.push(w.slice(0, -2))
    results.push(w.slice(0, -2) + 'e')
  } else if (w.endsWith('s') && w.length >= 3) {
    results.push(w.slice(0, -1))
    results.push(w.slice(0, -1) + 'e')
  }
  if (w.endsWith('ied') && w.length >= 4) {
    results.push(w.slice(0, -3) + 'y')
  } else if (w.endsWith('ed') && w.length >= 3) {
    results.push(w.slice(0, -2))
    results.push(w.slice(0, -2) + 'e')
    if (w.length >= 4 && w[w.length - 3] === w[w.length - 4]) results.push(w.slice(0, -3))
  }
  results.push(w)
  return dedupe(results)
}

// ───────────────────── 形容词：比较级/最高级 → 原级 ─────────────────────
function adjBase(word) {
  const w = word.toLowerCase().trim()
  const results = []
  if (w.endsWith('ier') && w.length > 3) results.push(w.slice(0, -3) + 'y')
  if (w.endsWith('er') && w.length > 2) {
    const stem = w.slice(0, -2)
    results.push(stem)
    results.push(stem + 'e')
    if (isDoubleEnd(stem)) results.push(stem.slice(0, -1))
  }
  if (w.endsWith('est') && w.length > 3) {
    const stem = w.slice(0, -3)
    results.push(stem)
    results.push(stem + 'e')
    if (isDoubleEnd(stem)) results.push(stem.slice(0, -1))
  }
  if (IRREGULAR_ADJ[w]) results.push(...IRREGULAR_ADJ[w])
  results.push(w)
  return dedupe(results)
}

// ───────────────────── 派生词 / 否定前缀 ─────────────────────
function stripDerivation(word, depth = 0) {
  const w = word.toLowerCase().trim()
  const results = [w]
  if (depth > 4) return dedupe(results)
  for (const suf of DERIVATION_SUFFIXES) {
    if (w.endsWith(suf) && w.length > suf.length + 1) {
      const stem = w.slice(0, -suf.length)
      results.push(stem)
      results.push(stem + 'e')
      if (stem.endsWith('i')) results.push(stem.slice(0, -1) + 'y')
      results.push(...stripDerivation(stem, depth + 1))
      results.push(...stripDerivation(stem + 'e', depth + 1))
    }
  }
  return dedupe(results)
}
function stripNegation(word) {
  const w = word.toLowerCase().trim()
  const results = [w]
  for (const p of NEGATIVE_PREFIXES) {
    if (w.startsWith(p) && w.length > p.length + 1) results.push(w.slice(p.length))
  }
  return dedupe(results)
}

// 总入口：原词打头，候选按规则生成顺序排列、去重、过滤空串并还原大小写。
export function findPrototypes(word) {
  const w = String(word || '').toLowerCase().trim()
  if (!w) return []
  const results = [w]
  results.push(...singularizeNoun(w))
  results.push(...verbBase(w))
  results.push(...adjBase(w))
  results.push(...stripDerivation(w))
  results.push(...stripNegation(w))
  return dedupe(results.filter(Boolean)).map((x) => restoreCase(word, x))
}

// ───────────────────── 相似度（对标 difflib.SequenceMatcher.ratio） ─────────────────────
// 递归求最长公共连续块（Ratcliff/Obershelp），ratio = 2 * 匹配字符数 / 两串长度和。
// 单词很短（<=30），DP 求最长公共后缀即可，性能无关紧要。
function collectMatches(a, b, alo, ahi, blo, bhi, blocks) {
  let best = { size: 0, i: alo, j: blo }
  const rows = ahi - alo + 1
  const cols = bhi - blo + 1
  const dp = Array.from({ length: rows + 1 }, () => new Array(cols + 1).fill(0))
  for (let i = ahi - 1; i >= alo; i--) {
    for (let j = bhi - 1; j >= blo; j--) {
      if (a[i] === b[j]) {
        dp[i - alo][j - blo] = dp[i - alo + 1][j - blo + 1] + 1
        const size = dp[i - alo][j - blo]
        if (size > best.size || (size === best.size && (i < best.i || (i === best.i && j < best.j)))) {
          best = { size, i, j }
        }
      }
    }
  }
  if (best.size === 0) return
  blocks.push(best)
  collectMatches(a, b, alo, best.i, blo, best.j, blocks)
  collectMatches(a, b, best.i + best.size, ahi, best.j + best.size, bhi, blocks)
}
export function sequenceRatio(a, b) {
  const x = String(a || '').toLowerCase()
  const y = String(b || '').toLowerCase()
  if (!x.length && !y.length) return 1
  const blocks = []
  collectMatches(x, y, 0, x.length, 0, y.length, blocks)
  const matched = blocks.reduce((s, blk) => s + blk.size, 0)
  return (2 * matched) / (x.length + y.length)
}

// 单个单词判定（原型词功能只对此生效）：纯字母或连字符复合词，长度 <= 30。
export function isSingleWord(word) {
  return /^[a-z]+(?:-[a-z]+)*$/.test(String(word || '').toLowerCase()) && word.length <= 30
}

// 生成原型候选：排除目标词本身，按优先级 + 与目标词的序列相似度降序（同分保留规则生成顺序），最多 max 个。
// -ies → -y 是规则强原型（industries→industry、studies→study），但其序列相似度常低于 -ie/-i 形式
// （industrie/industri），单靠相似度会把 y 形式排在后面；故给 y 形式最高优先级，保证真词过滤后排最前。
const VALID_CANDIDATE = /^[a-z]+(?:-[a-z]+)*$/
export function buildPrototypeCandidates(word, max = 4) {
  if (!isSingleWord(word)) return []
  const w = word.toLowerCase()
  const iesY = w.endsWith('ies') && w.length > 3 ? w.slice(0, -3) + 'y' : null
  const seen = new Set([w])
  const ranked = []
  let order = 0
  for (const raw of findPrototypes(w)) {
    const c = String(raw).toLowerCase().trim()
    if (!c || seen.has(c) || !VALID_CANDIDATE.test(c)) continue
    seen.add(c)
    ranked.push({
      word: c,
      order: order++,
      priority: iesY && c === iesY ? 1 : 0,
      score: sequenceRatio(w, c),
    })
  }
  ranked.sort((a, b) => b.priority - a.priority || b.score - a.score || a.order - b.order)
  return ranked.slice(0, max).map((x) => x.word)
}

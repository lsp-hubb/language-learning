// 数字听力训练题库：A/B/C 三类模板动态随机生成（只含整数与字母，不含小数）。
// 音频文本统一写成英文单词 / 字母（Edge TTS 合成，避免数字串读法歧义）；
// 答案保持标准数字 / 字母格式，判分时由 normalizeField 做等价归一（前导零、千分位、全角等）。

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
export const CATEGORIES = [
  {
    id: 'A',
    name: '孤立数字听辨',
    desc: '基础八级数级（个/十/百/千/万/million/billion/trillion）+ 13/30 易混，千分位 3,000 格式',
    mode: 'dictation',
    subs: [
      { id: 'ones', name: '个（0–9）' },
      { id: 'tens', name: '十（10–99）' },
      { id: 'hundreds', name: '百（100–999）' },
      { id: 'thousands', name: '千（1,000–9,999）' },
      { id: 'ten_thousands', name: '万（10,000–99,999）' },
      { id: 'million', name: 'million' },
      { id: 'billion', name: 'billion' },
      { id: 'trillion', name: 'trillion' },
      { id: 'teen_ty', name: '13/30 易混' },
    ],
  },
  {
    id: 'B',
    name: '连续数字记忆',
    desc: '10–20 位连续号码逐位拼读听写，长度可自定义',
    mode: 'dictation',
    subs: [{ id: 'number', name: '连续号码' }],
  },
  {
    id: 'C',
    name: '连续字母记忆',
    desc: '26 个字母的 10–20 位连续字母逐位拼读听写，长度可自定义（不区分大小写）',
    mode: 'dictation',
    subs: [{ id: 'letters', name: '连续字母' }],
  },
]

export const NUMBER_LENGTH_MIN = 10
export const NUMBER_LENGTH_MAX = 20

export const ALL_VOICES = [
  { id: 'en-US-AndrewNeural', name: 'Andrew' },
  { id: 'en-US-EmmaMultilingualNeural', name: 'Emma' },
  { id: 'en-GB-RyanNeural', name: 'Ryan' },
]

// 26 个大写字母（C 类连续字母记忆的积木，与桌面/手机共用）
export const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i))

// ===== 读法与积木拆解 =====
// 支持到 trillion（3 位一组，最高 999,999,999,999,999，仍在 Number 安全整数内）。
const BIG_SCALES = ['', 'thousand', 'million', 'billion', 'trillion']
const MAX_BIG_INT = 999999999999999

function normalizeBig(value) {
  const n = Math.floor(Number(value) || 0)
  if (n < 0) return 0
  if (n > MAX_BIG_INT) throw new RangeError('数字超出支持范围（最大 999,999,999,999,999）')
  return n
}
// 单个 0..999 组内读法（百位以内）
function groupToWords(v) {
  if (v < 20) return ONES[v]
  if (v < 100) return TENS[Math.floor(v / 10)] + (v % 10 ? '-' + ONES[v % 10] : '')
  return ONES[Math.floor(v / 100)] + ' hundred' + (v % 100 ? ' ' + groupToWords(v % 100) : '')
}
// 按 3 位一组拆分数位（低位在前）
function splitGroups3(v) {
  const groups = []
  let n = v
  while (n > 0) { groups.push(n % 1000); n = Math.floor(n / 1000) }
  return groups
}
// 完整英文读法（0 到 999,999,999,999,999，任意数级与低位自由组合）
export function bigIntToWords(value) {
  const v = normalizeBig(value)
  if (v < 1000) return groupToWords(v)
  const groups = splitGroups3(v)
  const parts = []
  for (let g = groups.length - 1; g >= 0; g--) {
    if (!groups[g]) continue
    parts.push(g === 0 ? groupToWords(groups[g]) : `${groupToWords(groups[g])} ${BIG_SCALES[g]}`)
  }
  return parts.join(' ')
}
// intToWords 与 bigIntToWords 同一实现，支持整个范围（不再有千级上限）
export function intToWords(n) {
  return bigIntToWords(n)
}
// 0..999 组的积木：0..99 单字积木；100..999 用「X hundred」+ 余数
function blocksForGroup(g) {
  if (g < 100) return [groupToWords(g)]
  const rem = g % 100
  return [`${ONES[Math.floor(g / 100)]} hundred`, ...(rem ? [groupToWords(rem)] : [])]
}
// 整千组积木：1..99 用「X thousand」复合格；100..999 拆成「X hundred」+「YY thousand」/「thousand」
function blocksForThousandGroup(grp) {
  if (grp < 100) return [`${groupToWords(grp)} thousand`]
  const rem = grp % 100
  const out = [`${ONES[Math.floor(grp / 100)]} hundred`]
  out.push(rem ? `${groupToWords(rem)} thousand` : 'thousand')
  return out
}
// 任意整数的积木序列（million/billion/trillion 及低位全部自由组合），积木均在 AUDIO_BLOCKS 内
export function blocksForBigInt(value) {
  const v = normalizeBig(value)
  if (v < 1000) return blocksForGroup(v)
  const groups = splitGroups3(v)
  const blocks = []
  for (let g = groups.length - 1; g >= 0; g--) {
    const grp = groups[g]
    if (!grp) continue
    if (g === 0) blocks.push(...blocksForGroup(grp))
    else if (g === 1) blocks.push(...blocksForThousandGroup(grp))
    else blocks.push(...blocksForGroup(grp), BIG_SCALES[g])
  }
  return blocks
}
export function blocksForInt(n) {
  return blocksForBigInt(n)
}

// 固定积木清单（238 个）：0–99、整百 1–9 hundred、整千 1–99 thousand、
// 数级单位词 thousand/million/billion/trillion、26 个字母 A–Z。
// 首次下载入 MySQL 后，A/B/C 类任意题目本地拼接、不再重新合成。
export const AUDIO_BLOCKS = [
  ...Array.from({ length: 100 }, (_, i) => groupToWords(i)),
  ...Array.from({ length: 9 }, (_, i) => `${ONES[i + 1]} hundred`),
  ...Array.from({ length: 99 }, (_, i) => `${groupToWords(i + 1)} thousand`),
  'thousand', 'million', 'billion', 'trillion',
  ...LETTERS,
]

// ===== 基础工具 =====
// 兼容返回 0..1 边界的自定义 rng：钳制到 [0, 1) 避免取到越界下标 / max+1
function clampRng(rng) {
  const x = Number(rng())
  if (!Number.isFinite(x) || x <= 0) return 0
  return x >= 1 ? 1 - Number.EPSILON : x
}
const pick = (arr, rng) => arr[Math.min(arr.length - 1, Math.floor(clampRng(rng) * arr.length))]
const randInt = (min, max, rng) => min + Math.floor(clampRng(rng) * (max - min + 1))
function randDigits(len, rng, firstNonZero = false) {
  let s = firstNonZero ? String(randInt(1, 9, rng)) : ''
  for (let i = s.length; i < len; i++) s += String(randInt(0, 9, rng))
  return s
}
// 千分位展示：3000 → 3,000（非纯数字原样返回）
export function formatThousands(value) {
  const s = String(value ?? '')
  return /^\d+$/.test(s) ? s.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : s
}

// ===== 判分归一：同一数值 / 字母的不同写法视为等价 =====
// format: digits(仅数字串) | letters(仅字母) | int(非负整数，可带千分位逗号，不接受小数)
export function normalizeField(value, format) {
  const s = String(value ?? '')
    .trim()
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .toLowerCase()
  if (format === 'digits') return s.replace(/\D/g, '')
  if (format === 'letters') return s.replace(/[^a-z]/g, '')
  if (format === 'int') {
    const t = s.replace(/,/g, '')
    // 仅接受纯数字（含小数点、字母、正负号等一律判无效）；去掉前导零但不经 Number() 以免大数丢精度
    return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, '') : ''
  }
  return s.replace(/\s+/g, '')
}

// ===== A. 孤立数字听辨（听写输入，答案一律为完整展开整数）=====
const PLACE_RANGES = {
  ones: [0, 9],
  tens: [10, 99],
  hundreds: [100, 999],
  thousands: [1000, 9999],
  ten_thousands: [10000, 99999],
}
const SCALES = {
  million: { min: 1e6, max: 999999999 },
  billion: { min: 1e9, max: 999999999999 },
  trillion: { min: 1e12, max: 999999999999999 },
}
const SMALL_SUBS = new Set(['ones', 'tens', 'teen_ty'])

function genPlaceValue(subType, rng) {
  const [min, max] = PLACE_RANGES[subType]
  let correct
  if (subType === 'tens' && rng() < 0.4) {
    correct = pick([[13, 30], [14, 40], [15, 50], [16, 60], [17, 70], [18, 80], [19, 90]].flat(), rng)
  } else {
    correct = randInt(min, max, rng)
  }
  const s = String(correct)
  const audioText = intToWords(correct)
  return {
    correct: s,
    audioText,
    blocks: blocksForInt(correct),
    explanation: `${audioText} = ${s}`,
  }
}

function genScale(subType, rng) {
  const { min, max } = SCALES[subType]
  // 最高数级为该单位（million/billion/trillion）的任意整数，低位千/百/十/个自由组合
  const answer = randInt(min, max, rng)
  const audioText = bigIntToWords(answer)
  return {
    correct: String(answer),
    audioText,
    blocks: blocksForBigInt(answer),
    explanation: `${audioText} = ${answer}（完整展开数字）`,
  }
}

function genA(inputSubType, rng) {
  const cat = CATEGORIES[0]
  let subType = inputSubType === 'all' ? pick(cat.subs, rng).id : inputSubType
  const known = PLACE_RANGES[subType] || SCALES[subType] || subType === 'teen_ty'
  if (!known) subType = 'ones'
  const subName = cat.subs.find((s) => s.id === subType)?.name || cat.subs[0].name
  let correct, audioText, blocks, explanation

  if (PLACE_RANGES[subType]) {
    ;({ correct, audioText, blocks, explanation } = genPlaceValue(subType, rng))
  } else if (SCALES[subType]) {
    ;({ correct, audioText, blocks, explanation } = genScale(subType, rng))
  } else if (subType === 'teen_ty') {
    const pairs = [[13, 30], [14, 40], [15, 50], [16, 60], [17, 70], [18, 80], [19, 90]]
    const pair = pick(pairs, rng)
    const contrast = pick(pair, rng)
    const other = pair[0] === contrast ? pair[1] : pair[0]
    correct = String(contrast)
    audioText = intToWords(contrast)
    blocks = [audioText]
    explanation = `${audioText} = ${contrast}；注意与 ${intToWords(other)}（${other}）区分 -teen / -ty`
  } else {
    correct = String(randInt(0, 9, rng))
    audioText = intToWords(Number(correct))
    blocks = [audioText]
    explanation = `${audioText} = ${correct}`
  }

  return {
    category: cat.id,
    categoryName: cat.name,
    subType,
    subName,
    mode: 'dictation',
    prompt: SMALL_SUBS.has(subType) ? '听音频，输入对应数字' : '听音频，输入完整数字（千分位格式，如 3,000）',
    audioText: blocks.join(' '),
    blocks,
    transcript: formatThousands(correct),
    options: [],
    answer: correct,
    fields: [{ label: '数字', answer: correct, format: 'int' }],
    explanation: explanation.replace(/= (\d+)/g, (_, n) => `= ${formatThousands(n)}`),
  }
}

// ===== B. 连续数字记忆（10–20 位号码，逐位拼读听写）=====
const digitBlocks = (str) => String(str).split('').map((d) => ONES[Number(d)])

function genB(subType, rng, options = {}) {
  const cat = CATEGORIES[1]
  const sub = cat.subs.find((s) => s.id === subType) || cat.subs[0]
  const len = Math.min(NUMBER_LENGTH_MAX, Math.max(NUMBER_LENGTH_MIN,
    Math.round(Number(options.numberLength) || 15)))
  const digits = randDigits(len, rng, true)
  const blocks = digitBlocks(digits)
  return {
    category: cat.id,
    categoryName: cat.name,
    subType: sub.id,
    subName: sub.name,
    mode: 'dictation',
    prompt: `听连续号码，输入完整 ${len} 位数字`,
    audioText: blocks.join(' '),
    blocks,
    transcript: digits,
    options: [],
    answer: digits,
    fields: [{ label: `${len} 位号码`, answer: digits, format: 'digits' }],
    explanation: `逐位拼读：${digits}`,
  }
}

// ===== C. 连续字母记忆（10–20 位字母，逐位拼读听写，同 B 类）=====
function genC(subType, rng, options = {}) {
  const cat = CATEGORIES[2]
  const sub = cat.subs.find((s) => s.id === subType) || cat.subs[0]
  const len = Math.min(NUMBER_LENGTH_MAX, Math.max(NUMBER_LENGTH_MIN,
    Math.round(Number(options.numberLength) || 15)))
  const blocks = Array.from({ length: len }, () => LETTERS[randInt(0, 25, rng)])
  const letters = blocks.join('')
  return {
    category: cat.id,
    categoryName: cat.name,
    subType: sub.id,
    subName: sub.name,
    mode: 'dictation',
    prompt: `听连续字母，输入完整 ${len} 位字母（不区分大小写）`,
    audioText: blocks.join(' '),
    blocks,
    transcript: blocks.join(' '),
    options: [],
    answer: letters,
    fields: [{ label: `${len} 位字母`, answer: letters, format: 'letters' }],
    explanation: `逐位拼读：${blocks.join(' ')}`,
  }
}

let questionSeq = 0
export function generateQuestion(category = 'A', subType = 'all', rng = Math.random, options = {}) {
  const cat = CATEGORIES.find((c) => c.id === category) || CATEGORIES[0]
  const q = cat.id === 'A'
    ? genA(subType === 'all' ? 'all' : subType, rng)
    : cat.id === 'B'
      ? genB(subType, rng, options)
      : genC(subType, rng, options)
  q.key = `nl-${Date.now()}-${++questionSeq}`
  return q
}

export function generateQuestions(category, subType, count, rng = Math.random, options = {}) {
  return Array.from({ length: count }, () => generateQuestion(category, subType, rng, options))
}

// 判分：听写逐项按 format 归一后比对
export function gradeQuestion(question, submitted) {
  const values = submitted?.fields || []
  const fieldResults = question.fields.map((f, i) => {
    const raw = values[i] ?? ''
    const ok = normalizeField(raw, f.format) === normalizeField(f.answer, f.format)
    return { label: f.label, answer: f.answer, value: String(raw), ok }
  })
  return { correct: fieldResults.every((r) => r.ok), fieldResults }
}

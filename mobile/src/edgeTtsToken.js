// Edge TTS v2 Sec-MS-GEC token 生成，移植自 Python edge_tts/drm.py（无需密钥）。
// 用于 APK 原生层 OkHttp WebSocket 合成前鉴权；常量与算法与 edge-tts 一致，
// 已用 Python 生成的多组测试向量逐字节校验。使用 BigInt 保证 64 位乘法精度。
const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const WIN_EPOCH = 11644473600
const U = (arr) => arr.map((x) => BigInt(x))

const SHA256_INITIAL = U([0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19])
const SHA256_STATE = U([0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2])
const SHA256_SCHEDULE = U([0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6, 0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564])
const SHA256_ROUND_CONSTANTS = U([0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5, 0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174, 0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA, 0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967, 0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85, 0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070, 0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3, 0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2])
const SHA256_BLOCK_CONSTANTS = U([0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5, 0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0xC9DC06A7, 0xC19BF174, 0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA, 0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967, 0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85, 0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070, 0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3, 0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2])
const SHA256_SIGMA0_ADJUSTMENT = 0x059C0B80n
const SHA256_SIGMA1_ADJUSTMENT = 0x000B92C0n
const SHA256_ADJUSTMENT = 0xC9DC06A7n
const CS64_FACTOR = 0x82893933n
const CS64_ADJUSTMENT0 = 0xF2F90B1An
const CS64_ADJUSTMENT1 = 0x0B1A0000n
const CS64_COEFFICIENTS = [[0xE82E91B1n, 0xB32700D0n], [0x44DE24C6n, 0x88DFF51Dn], [0x3BEB65BCn, 0x29514038n], [0xC89C5933n, 0xB328CBDFn], [0x8D1EC211n, 0xD405B4D5n], [0x314EF5D5n, 0x26E55F3Cn], [0xE92491B1n, 0x607801C6n], [0xF0A5B9D5n, 0x82B2C1FBn], [0x06064CF3n, 0xFA51A3DAn], [0xDA79FA60n, 0x207CC464n], [0xBED20560n, 0x3C3C74F3n], [0x89F9C9F8n, 0xD2D14B61n], [0x35FA38C6n, 0xBB04A2C1n], [0xCB49E3C6n, 0xC5626167n]]

const M = 0xFFFFFFFFn
const mul32 = (x, y) => (x * y) & M
const rol16 = (v) => ((v << 16n) | (v >> 16n)) & M
const sigma0 = (v) => ((v >> 7n) ^ (v << 25n) ^ (v >> 18n) ^ (v << 14n) ^ (v >> 3n)) & M
const sigma1 = (v) => ((v >> 17n) ^ (v << 15n) ^ (v >> 19n) ^ (v << 13n) ^ (v >> 10n)) & M

function beInt(bytes) {
  let v = 0n
  for (let i = 0; i < bytes.length; i++) v = (v << 8n) | BigInt(bytes[i])
  return v
}
function leInt(bytes) {
  let v = 0n
  for (let i = bytes.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i])
  return v
}
function leWordsEven(bytes) {
  let len = Math.ceil(bytes.length / 4) * 4
  if (!bytes.length) return []
  if ((len / 4) % 2) len += 4
  const p = new Uint8Array(len)
  p.set(bytes)
  const out = []
  for (let i = 0; i < len; i += 4) {
    out.push(BigInt(p[i]) | (BigInt(p[i + 1]) << 8n) | (BigInt(p[i + 2]) << 16n) | (BigInt(p[i + 3]) << 24n))
  }
  return out
}
function beWords(bytes) {
  const out = []
  for (let i = 0; i < bytes.length; i += 4) {
    out.push((BigInt(bytes[i]) << 24n) | (BigInt(bytes[i + 1]) << 16n) | (BigInt(bytes[i + 2]) << 8n) | BigInt(bytes[i + 3]))
  }
  return out
}
function toHex(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0')
  return s.toUpperCase()
}
function wordsToBytesBE(words) {
  const out = new Uint8Array(words.length * 4)
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    out[i * 4] = Number((w >> 24n) & 255n)
    out[i * 4 + 1] = Number((w >> 16n) & 255n)
    out[i * 4 + 2] = Number((w >> 8n) & 255n)
    out[i * 4 + 3] = Number(w & 255n)
  }
  return out
}
function wordsToBytesLE(words) {
  const out = new Uint8Array(words.length * 4)
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    out[i * 4] = Number(w & 255n)
    out[i * 4 + 1] = Number((w >> 8n) & 255n)
    out[i * 4 + 2] = Number((w >> 16n) & 255n)
    out[i * 4 + 3] = Number((w >> 24n) & 255n)
  }
  return out
}

function sha256Rounds(state, words, firstRound = 0) {
  let [a, b, c, d, e, f, g, h] = state
  const constants = firstRound === 14 ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS
  const aligned = Math.min(64, Math.floor((firstRound + 7) / 8) * 8)
  for (let i = firstRound; i < aligned; i++) {
    const rotE = e * 0x100000001n
    const rotA = a * 0x100000001n
    const t1 = (h + ((rotE >> 6n) ^ (rotE >> 11n) ^ (rotE >> 25n)) + (g ^ (e & (f ^ g))) + constants[i] + words[i]) & M
    const t2 = ((rotA >> 2n) ^ (rotA >> 13n) ^ (rotA >> 22n)) + ((a & b) | (c & (a | b)))
    ;[a, b, c, d, e, f, g, h] = [(t1 + t2) & M, a, b, c, (d + t1) & M, e, f, g]
  }
  for (let i = aligned; i < 64; i += 8) {
    let rotE = e * 0x100000001n
    let rotA = a * 0x100000001n
    let t1 = (h + ((rotE >> 6n) ^ (rotE >> 11n) ^ (rotE >> 25n)) + (g ^ (e & (f ^ g))) + constants[i] + words[i]) & M
    d = (d + t1) & M
    h = (t1 + ((rotA >> 2n) ^ (rotA >> 13n) ^ (rotA >> 22n)) + ((a & b) | (c & (a | b)))) & M

    rotE = d * 0x100000001n
    rotA = h * 0x100000001n
    t1 = (g + ((rotE >> 6n) ^ (rotE >> 11n) ^ (rotE >> 25n)) + (f ^ (d & (e ^ f))) + constants[i + 1] + words[i + 1]) & M
    c = (c + t1) & M
    g = (t1 + ((rotA >> 2n) ^ (rotA >> 13n) ^ (rotA >> 22n)) + ((h & a) | (b & (h | a)))) & M

    rotE = c * 0x100000001n
    rotA = g * 0x100000001n
    t1 = (f + ((rotE >> 6n) ^ (rotE >> 11n) ^ (rotE >> 25n)) + (e ^ (c & (d ^ e))) + constants[i + 2] + words[i + 2]) & M
    b = (b + t1) & M
    f = (t1 + ((rotA >> 2n) ^ (rotA >> 13n) ^ (rotA >> 22n)) + ((g & h) | (a & (g | h)))) & M

    rotE = b * 0x100000001n
    rotA = f * 0x100000001n
    t1 = (e + ((rotE >> 6n) ^ (rotE >> 11n) ^ (rotE >> 25n)) + (d ^ (b & (c ^ d))) + constants[i + 3] + words[i + 3]) & M
    a = (a + t1) & M
    e = (t1 + ((rotA >> 2n) ^ (rotA >> 13n) ^ (rotA >> 22n)) + ((f & g) | (h & (f | g)))) & M

    rotE = a * 0x100000001n
    rotA = e * 0x100000001n
    t1 = (d + ((rotE >> 6n) ^ (rotE >> 11n) ^ (rotE >> 25n)) + (c ^ (a & (b ^ c))) + constants[i + 4] + words[i + 4]) & M
    h = (h + t1) & M
    d = (t1 + ((rotA >> 2n) ^ (rotA >> 13n) ^ (rotA >> 22n)) + ((e & f) | (g & (e | f)))) & M

    rotE = h * 0x100000001n
    rotA = d * 0x100000001n
    t1 = (c + ((rotE >> 6n) ^ (rotE >> 11n) ^ (rotE >> 25n)) + (b ^ (h & (a ^ b))) + constants[i + 5] + words[i + 5]) & M
    g = (g + t1) & M
    c = (t1 + ((rotA >> 2n) ^ (rotA >> 13n) ^ (rotA >> 22n)) + ((d & e) | (f & (d | e)))) & M

    rotE = g * 0x100000001n
    rotA = c * 0x100000001n
    t1 = (b + ((rotE >> 6n) ^ (rotE >> 11n) ^ (rotE >> 25n)) + (a ^ (g & (h ^ a))) + constants[i + 6] + words[i + 6]) & M
    f = (f + t1) & M
    b = (t1 + ((rotA >> 2n) ^ (rotA >> 13n) ^ (rotA >> 22n)) + ((c & d) | (e & (c | d)))) & M

    rotE = f * 0x100000001n
    rotA = b * 0x100000001n
    t1 = (a + ((rotE >> 6n) ^ (rotE >> 11n) ^ (rotE >> 25n)) + (h ^ (f & (g ^ h))) + constants[i + 7] + words[i + 7]) & M
    e = (e + t1) & M
    a = (t1 + ((rotA >> 2n) ^ (rotA >> 13n) ^ (rotA >> 22n)) + ((b & c) | (d & (b | c)))) & M
  }
  return [a, b, c, d, e, f, g, h]
}

function expandSchedule(words, firstWord = 16) {
  for (let i = firstWord; i < 64; i++) {
    const x = words[i - 2]
    const y = words[i - 15]
    const s1 = (x >> 17n) ^ (x << 15n) ^ (x >> 19n) ^ (x << 13n) ^ (x >> 10n)
    const s0 = (y >> 7n) ^ (y << 25n) ^ (y >> 18n) ^ (y << 14n) ^ (y >> 3n)
    words.push((s1 + words[i - 7] + s0 + words[i - 16]) & M)
  }
}

const _sha256InitCache = new Map()
function sha256Init(data) {
  const key = toHex(data)
  if (_sha256InitCache.has(key)) return _sha256InitCache.get(key)
  const words = new Array(14).fill(0n)
  words.push(beInt(data.slice(0, 3)))
  words.push(beInt(data.slice(3, 7)))
  for (let i = 16; i < 30; i++) {
    let value = SHA256_SCHEDULE[i - 16]
    if (i - 2 >= 14) value += i === 16 ? (sigma1(words[i - 2]) ^ SHA256_SIGMA1_ADJUSTMENT) : sigma1(words[i - 2])
    if (i - 7 >= 14) value += words[i - 7]
    if (i - 15 >= 14) value += i === 29 ? (sigma0(words[i - 15]) ^ SHA256_SIGMA0_ADJUSTMENT) : sigma0(words[i - 15])
    words.push(value & M)
  }
  words.push((sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] + SHA256_ADJUSTMENT - SHA256_ROUND_CONSTANTS[14]) & M)
  expandSchedule(words, 31)
  const working = sha256Rounds(SHA256_STATE, words, 14)
  const result = SHA256_INITIAL.map((x, i) => (x + working[i]) & M)
  _sha256InitCache.set(key, result)
  return result
}

function sha256Digest(data) {
  const length = 57 + data.length
  const zeros = ((55 - length) % 64 + 64) % 64
  const padded = new Uint8Array(data.length - 7 + 1 + zeros + 8)
  let p = 0
  padded.set(data.slice(7), p); p += data.length - 7
  padded[p++] = 0x80
  p += zeros
  const bitLen = BigInt(length * 8)
  padded[p++] = Number((bitLen >> 56n) & 255n)
  padded[p++] = Number((bitLen >> 48n) & 255n)
  padded[p++] = Number((bitLen >> 40n) & 255n)
  padded[p++] = Number((bitLen >> 32n) & 255n)
  padded[p++] = Number((bitLen >> 24n) & 255n)
  padded[p++] = Number((bitLen >> 16n) & 255n)
  padded[p++] = Number((bitLen >> 8n) & 255n)
  padded[p++] = Number(bitLen & 255n)
  let state = sha256Init(data.slice(0, 7))
  for (let off = 0; off < padded.length; off += 64) {
    const words = beWords(padded.slice(off, off + 64))
    expandSchedule(words)
    const working = sha256Rounds(state, words)
    state = state.map((x, i) => (x + working[i]) & M)
  }
  return wordsToBytesBE(state)
}

function cs64Digest(data, digest) {
  let keyA = (leInt(digest.slice(0, 4)) | 1n) & M
  let keyB = (leInt(digest.slice(4, 8)) | 1n) & M
  const factors = [mul32(keyA, CS64_FACTOR), mul32(keyB, CS64_FACTOR)]
  const terms = CS64_COEFFICIENTS.map(([coeff], i) => mul32(coeff, factors[i % 2]))
  const offsets = CS64_COEFFICIENTS.map(([, off]) => off)
  const withZero = new Uint8Array(data.length + 1)
  withZero.set(data, 1)
  leWordsEven(withZero).forEach((word, i) => {
    let term = word * (i % 2 === 0 ? keyA : keyB)
    let offset = rol16(word) * (i % 2 === 0 ? 0xEF0569FBn : 0xC31713DBn)
    if (i === 0) {
      term += CS64_ADJUSTMENT0 * factors[0]
      offset += CS64_ADJUSTMENT1
    }
    terms.push(term & M)
    offsets.push(offset & M)
  })
  let swapAcc = 0n, swapLast = 0n, state = 0n, acc = 0n
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i], y = terms[i + 1]
    let t = rol16((offsets[i] + x) & M)
    let q = mul32(t, 0x76F50F34n)
    swapAcc += (mul32(rol16(q), 0xC3EFEA97n) + q) & M
    t = rol16((offsets[i + 1] + y) & M)
    q = mul32(t, 0x1881CE3Cn)
    swapLast = (mul32(rol16(q), 0x35BD1EC9n) + q) & M
    swapAcc = (swapAcc + swapLast) & M

    state = mul32(state, keyA)
    state = (state + x) & M
    state = mul32(rol16(state), 0xCF98B111n)
    state = mul32(rol16(state), 0x87085B9Fn)
    state = mul32(rol16(state), 0x12CEB96Dn)
    state = mul32(rol16(state), 0x257E1D83n)
    acc += state
    t = (mul32(state, keyB) + y) & M
    t = mul32(rol16(t), 0xA27416F5n)
    t = mul32(rol16(t), 0xD38396FFn)
    state = mul32(rol16(mul32(rol16(t), 0x7C932B89n)), 0xBFA49F69n)
    acc = (acc + state) & M
  }
  return [swapLast ^ state, swapAcc ^ acc]
}

function tokenHash(data) {
  const digest = sha256Digest(data)
  const cs64 = toHex(wordsToBytesLE(cs64Digest(data, digest)))
  return [cs64, toHex(digest)]
}

export function generateSecMsGecV2(unixTimestamp) {
  let ticks = (unixTimestamp == null ? Date.now() / 1000 : unixTimestamp) + WIN_EPOCH
  ticks -= ticks % 300
  ticks *= 1e9 / 100
  const strToHash = Math.round(ticks).toFixed(0) + TRUSTED_CLIENT_TOKEN
  const [cs64, sha256] = tokenHash(new TextEncoder().encode(strToHash))
  return `${cs64}-${sha256}`
}

export const EDGE_TTS_GEC_VERSION = '2-143.0.3650.75'

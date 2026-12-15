import express from 'express'
import crypto from 'node:crypto'

// 公网表单登录：nginx auth_request 调 /api/auth/check，通过后放行；登录接口下发签名 Cookie。
// 凭据只存哈希（.env 的 AUTH_USER / AUTH_PW_SALT / AUTH_PW_HASH），明文不入库、不写前端。

const COOKIE_NAME = 'll_session'
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const PBKDF2_ITERATIONS = 120000
const AUTH_USER = (process.env.AUTH_USER || 'llreader').trim()
const AUTH_PW_SALT = process.env.AUTH_PW_SALT || ''
const AUTH_PW_HASH = process.env.AUTH_PW_HASH || ''
const SESSION_SECRET = process.env.AUTH_SESSION_SECRET || ''
const COOKIE_SECURE = process.env.AUTH_COOKIE_SECURE !== '0'

const FAILED_WINDOW_MS = 10 * 60 * 1000
const FAILED_MAX = 10
const failedLogins = new Map()

function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

function passwordMatches(password) {
  if (!AUTH_PW_SALT || !AUTH_PW_HASH) return false
  const salt = Buffer.from(AUTH_PW_SALT, 'hex')
  const expected = Buffer.from(AUTH_PW_HASH, 'hex')
  if (!salt.length || expected.length !== 32) return false
  const actual = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, 'sha256')
  return crypto.timingSafeEqual(actual, expected)
}

function sign(payload) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url')
}

function makeToken(username) {
  const payload = Buffer.from(JSON.stringify({
    u: username,
    exp: Date.now() + SESSION_TTL_MS,
    v: 1,
  })).toString('base64url')
  return `${payload}.${sign(payload)}`
}

function parseCookies(header) {
  const result = {}
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key) result[key] = value
  }
  return result
}

function sessionUser(req) {
  if (!SESSION_SECRET) return null
  const raw = parseCookies(req.headers.cookie)[COOKIE_NAME]
  if (!raw) return null
  const dot = raw.lastIndexOf('.')
  if (dot < 1) return null
  const payload = raw.slice(0, dot)
  const signature = raw.slice(dot + 1)
  if (!safeEqual(signature, sign(payload))) return null
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (data?.v !== 1 || data?.u !== AUTH_USER || typeof data?.exp !== 'number') return null
    if (Date.now() >= data.exp) return null
    return data.u
  } catch {
    return null
  }
}

function clientKey(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown'
}

function isThrottled(req) {
  const now = Date.now()
  const entry = failedLogins.get(clientKey(req))
  if (!entry || now - entry.startedAt >= FAILED_WINDOW_MS) return false
  return entry.count >= FAILED_MAX
}

function recordFailure(req) {
  const now = Date.now()
  const key = clientKey(req)
  const entry = failedLogins.get(key)
  if (!entry || now - entry.startedAt >= FAILED_WINDOW_MS) {
    failedLogins.set(key, { startedAt: now, count: 1 })
  } else {
    entry.count += 1
  }
  // 顺手清理过期项，避免长期运行后 Map 无限增长。
  for (const [k, v] of failedLogins) {
    if (now - v.startedAt >= FAILED_WINDOW_MS) failedLogins.delete(k)
  }
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    path: '/',
    maxAge: SESSION_TTL_MS,
  }
}

const router = express.Router()

router.post('/login', express.json({ limit: '4kb' }), (req, res) => {
  res.set('Cache-Control', 'no-store')
  if (!SESSION_SECRET || !AUTH_PW_SALT || !AUTH_PW_HASH) {
    return res.status(503).json({ status: 'error', message: '登录凭据未配置，请先运行 deploy/set-auth-password.py' })
  }
  if (isThrottled(req)) {
    return res.status(429).json({ status: 'error', message: '尝试次数过多，请稍后再试' })
  }
  const { username, password } = req.body || {}
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ status: 'error', message: '请输入用户名和密码' })
  }
  if (username.trim() !== AUTH_USER || !passwordMatches(password)) {
    recordFailure(req)
    return res.status(401).json({ status: 'error', message: '用户名或密码错误' })
  }
  failedLogins.delete(clientKey(req))
  res.cookie(COOKIE_NAME, makeToken(AUTH_USER), cookieOptions())
  return res.json({ status: 'ok', username: AUTH_USER })
})

// nginx auth_request 子请求：只返回 200/401，不返回页面。
router.get('/check', (req, res) => {
  const user = sessionUser(req)
  res.set('Cache-Control', 'no-store')
  if (!user) return res.status(401).json({ status: 'error', message: 'login required' })
  res.set('X-Auth-User', user)
  return res.json({ status: 'ok', username: user })
})

router.post('/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(), maxAge: undefined })
  return res.json({ status: 'ok' })
})

export default router

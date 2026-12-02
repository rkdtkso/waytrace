import { randomBytes, createHash, scryptSync, timingSafeEqual } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

export const COOKIE = 'waytrace_session'
export const SESSION_SECONDS = 30 * 24 * 60 * 60
export const tokenHash = token => createHash('sha256').update(token).digest('hex')
export const validPasswordHash = value => typeof value === 'string' && /^[a-f0-9]{32}:[a-f0-9]{128}$/i.test(value)

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || password.length > 1024 || !validPasswordHash(storedHash)) return false
  const [salt, hash] = storedHash.split(':')
  if (!/^[a-f0-9]{32}$/i.test(salt || '') || !/^[a-f0-9]{128}$/i.test(hash || '')) return false
  return timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(password, salt, 64))
}

export function passwordVerifier(config) {
  if (config.auth?.passwordHash !== undefined) {
    if (!validPasswordHash(config.auth.passwordHash)) throw new Error('로그인 비밀번호 설정이 올바르지 않습니다. npm run setup을 실행하세요.')
    return password => verifyPassword(password, config.auth.passwordHash)
  }
  if (config.daylineDbPath && config.daylineUserId) return daylineVerifier(config)
  throw new Error('로그인 설정이 없습니다. npm run setup을 실행하세요.')
}

// Reads only the configured Dayline owner's hash. Password changes there apply here immediately.
export function daylineVerifier(config) {
  return password => {
    const db = new DatabaseSync(config.daylineDbPath, { readOnly: true })
    try { return verifyPassword(password, db.prepare('SELECT password_hash FROM users WHERE id=?').get(config.daylineUserId)?.password_hash) }
    finally { db.close() }
  }
}
export function createSession(store) {
  const token = randomBytes(32).toString('base64url')
  store.db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now())
  store.db.prepare('INSERT INTO sessions VALUES (?, ?)').run(tokenHash(token), Date.now() + SESSION_SECONDS * 1000)
  return token
}
export function sessionToken(request) {
  return /(?:^|;\s*)waytrace_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(request.headers.cookie || '')?.[1] || ''
}
export function authenticated(store, request) {
  const token = sessionToken(request)
  return Boolean(token && store.db.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?').get(tokenHash(token), Date.now()))
}
export function cookie(token, secure = true) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? SESSION_SECONDS : 0}${secure ? '; Secure' : ''}`
}

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { passwordVerifier } from './auth.mjs'

export const defaultConfigPath = () => join(homedir(), '.config', 'waytrace', 'server.json')

export function validateConfig(config) {
  let origin
  try { origin = new URL(config.origin) } catch { throw new Error('설정의 origin에 접속 주소를 입력하세요.') }
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== config.origin) throw new Error('origin에는 경로 없이 http(s) 접속 주소만 입력하세요.')
  if (origin.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) throw new Error('외부 접속 주소에는 HTTPS가 필요합니다.')
  if (origin.protocol === 'https:' && config.secureCookies === false) throw new Error('HTTPS에서는 secureCookies를 true로 설정하세요.')
  if (typeof config.databasePath !== 'string' || !isAbsolute(config.databasePath)) throw new Error('databasePath에 저장소 밖의 절대 경로를 입력하세요.')
  if (config.port !== undefined && (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)) throw new Error('port는 1부터 65535 사이의 정수여야 합니다.')
  passwordVerifier(config)
  return config
}

export function loadConfig(path = process.env.WAYTRACE_CONFIG || defaultConfigPath()) {
  let config
  try { config = JSON.parse(readFileSync(path, 'utf8')) }
  catch { throw new Error('서버 설정 파일을 읽지 못했습니다. npm run setup으로 먼저 설정하세요.') }
  return validateConfig(config)
}

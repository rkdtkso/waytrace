import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import { delimiter } from 'node:path'
import { HttpError } from './store.mjs'

const execFileAsync = promisify(execFile)
export const CODEX_HOME = join(homedir(), '.codex')
export const CODEX_BIN = [...(process.env.PATH || '').split(delimiter).filter(Boolean).map(path => join(path, 'codex')), join(CODEX_HOME, 'packages/standalone/current/bin/codex')].find(path => existsSync(path)) || 'codex'
export const CODEX_MODEL = 'gpt-6.1-sol'

function environment(homePath) {
  return { HOME: homedir(), PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', CODEX_HOME: homePath, NODE_ENV: 'production' }
}

export async function checkCodex({ binPath = CODEX_BIN, homePath = CODEX_HOME } = {}) {
  try {
    const result = await execFileAsync(binPath, ['login', 'status'], { env: environment(homePath), timeout: 5000, maxBuffer: 16384 })
    return /Logged in using ChatGPT/.test(result.stdout + result.stderr)
  } catch { return false }
}

/** Same saved-account/structured-output integration as Dayline; one turn reviews the whole batch. */
export async function runCodexJson({ prompt, schema, model, binPath = CODEX_BIN, homePath = CODEX_HOME, timeoutMs = 240000 }) {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-codex-'))
  const schemaPath = join(dir, 'schema.json'), output = join(dir, 'result.json')
  try {
    await writeFile(schemaPath, JSON.stringify(schema), { mode: 0o600 })
    await new Promise((resolve, reject) => {
      const child = spawn(binPath, ['exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check',
        '-m', model, '-c', 'model_reasoning_effort="medium"', '-c', 'web_search="disabled"',
        '-c', 'features.shell_tool=false', '-c', 'features.view_image=false', '-c', 'features.multi_agent=false',
        '-c', 'features.plugins=false', '-c', 'features.hooks=false', '-c', 'features.memories=false',
        '-c', 'approval_policy="never"', '-s', 'read-only', '--json', '--color', 'never', '-C', dir,
        '--output-schema', schemaPath, '-o', output, '-'], { stdio: 'pipe', detached: true, env: environment(homePath) })
      let settled = false, failure = '', pending = ''
      const finish = error => {
        if (settled) return
        settled = true; clearTimeout(timer)
        if (error) { try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch {} reject(error) } else resolve()
      }
      const scan = line => {
        try {
          const event = JSON.parse(line)
          if (event.type !== 'error' && event.type !== 'turn.failed') return
          const text = JSON.stringify(event.error || event.message || '')
          if (/quota|usage[_ -]?limit|rate[_ -]?limit|credits/i.test(text)) failure = 'quota'
          else if (/auth|unauthorized|login/i.test(text)) failure = 'auth'
        } catch {}
      }
      const timer = setTimeout(() => finish(new HttpError(504, 'Codex 검토 시간이 초과됐습니다. 잠시 후 다시 시도해 주세요.')), timeoutMs)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', chunk => {
        pending += chunk
        let newline
        while ((newline = pending.indexOf('\n')) >= 0) { scan(pending.slice(0, newline)); pending = pending.slice(newline + 1) }
        if (pending.length > 1024 * 1024) pending = ''
      })
      child.stderr.resume()
      child.on('error', () => finish(new HttpError(503, '서버의 Codex 연결을 확인해 주세요.')))
      child.stdin.on('error', () => finish(new HttpError(503, 'Codex에 검토 내용을 전달하지 못했습니다.')))
      child.on('close', code => {
        if (pending) scan(pending)
        if (code === 0) return finish()
        finish(new HttpError(failure === 'quota' ? 429 : 503, failure === 'quota' ? 'Codex 사용 한도에 도달했습니다. 검토 결과를 새로 만들지 않았습니다.' : failure === 'auth' ? '서버의 Codex 로그인을 확인해 주세요.' : 'Codex 검토를 완료하지 못했습니다.'))
      })
      child.stdin.end(prompt)
    })
    try { return JSON.parse(await readFile(output, 'utf8')) }
    catch { throw new HttpError(502, 'Codex 검토 결과를 읽을 수 없습니다.') }
  } finally { await rm(dir, { recursive: true, force: true }) }
}

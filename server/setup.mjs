import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { hashPassword } from './auth.mjs'
import { defaultConfigPath, validateConfig } from './config.mjs'

export function initialConfig({ password, origin = 'http://127.0.0.1:5173', dataDirectory = join(homedir(), '.local', 'share', 'waytrace'), vworldKey = '' }) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) throw new Error('비밀번호는 12자 이상, 1024자 이하로 입력하세요.')
  const enabled = Boolean(vworldKey.trim())
  return validateConfig({
    origin, host: '127.0.0.1', port: 5207,
    secureCookies: new URL(origin).protocol === 'https:',
    databasePath: join(resolve(dataDirectory), 'waytrace.db'),
    auth: { passwordHash: hashPassword(password) },
    tagoKey: '', opensky: { clientId: '', clientSecret: '' }, codex: false,
    // Importing coordinates must not start third-party analysis without opting in.
    enrichment: false,
    mapTileCache: { maxBytes: 536870912, memoryLimit: 67108864, preload: true, esriEnabled: false },
    vworld: { apiKey: vworldKey.trim(), enabled, sourceAddress: '', proxyUrl: '', search: enabled, imagery: enabled, preload: true, cache: { maxBytes: 536870912, memoryLimit: 134217728 } },
    groundTerrain: { enabled: false },
    koreaPrecache: { enabled: false, minFreeBytes: 16106127360 },
  })
}

export async function writeInitialConfig(path, config) {
  validateConfig(config)
  await mkdir(dirname(resolve(path)), { recursive: true, mode: 0o700 })
  // Never replace an existing account or its configuration during setup.
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  await mkdir(dirname(config.databasePath), { recursive: true, mode: 0o700 })
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('터미널에서 npm run setup을 실행하세요. 비밀번호를 명령행 인자로 전달하지 않습니다.')
  process.umask(0o077)
  const output = new Writable({ write(chunk, _encoding, done) { if (!output.muted) process.stdout.write(chunk); done() } })
  output.muted = false
  const rl = createInterface({ input: process.stdin, output, terminal: true })
  const hidden = async prompt => {
    output.muted = false
    const answer = rl.question(prompt)
    output.muted = true
    try { return await answer }
    finally { output.muted = false; process.stdout.write('\n') }
  }
  rl.on('SIGINT', () => { rl.close(); process.stdout.write('\n'); process.exit(130) })
  try {
    const origin = (await rl.question('접속 주소 [http://127.0.0.1:5173]: ')).trim() || 'http://127.0.0.1:5173'
    const password = await hidden('로그인 비밀번호 (12자 이상, 화면에 표시되지 않음): ')
    const confirmation = await hidden('비밀번호 확인: ')
    if (password !== confirmation) throw new Error('입력한 비밀번호가 서로 다릅니다.')
    const vworldKey = await hidden('브이월드 API 키 (없으면 Enter, 나중에 추가 가능): ')
    const config = initialConfig({ password, origin, vworldKey, ...(process.env.WAYTRACE_DATA_DIR ? { dataDirectory: process.env.WAYTRACE_DATA_DIR } : {}) })
    const path = process.env.WAYTRACE_CONFIG || defaultConfigPath()
    await writeInitialConfig(path, config)
    console.log(`설정을 저장했습니다: ${path}\n터미널 두 개에서 npm run server와 npm run dev를 각각 실행하고 ${origin}을 여세요.`)
  } finally { rl.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => {
  console.error(error.code === 'EEXIST' ? '기존 설정이 있어 덮어쓰지 않았습니다. 설정 파일을 직접 수정하세요.' : error.message)
  process.exitCode = 1
})

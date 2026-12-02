import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initialConfig, writeInitialConfig } from './setup.mjs'
import { validateConfig, loadConfig } from './config.mjs'
import { hashPassword, verifyPassword, passwordVerifier } from './auth.mjs'
import { TimelineStore } from './store.mjs'
import { createApiServer } from './app.mjs'

test('standalone setup stores a salted password hash and refuses unsafe configuration', () => {
  const password = 'fictional-setup-password'
  const a = initialConfig({ password }), b = initialConfig({ password })
  assert.notEqual(a.auth.passwordHash, b.auth.passwordHash)
  assert(!JSON.stringify(a).includes(password))
  assert(passwordVerifier(a)(password))
  assert(!passwordVerifier(a)('incorrect-password'))
  assert(!verifyPassword(password, `${a.auth.passwordHash}:extra`))
  assert(!verifyPassword('x'.repeat(1025), a.auth.passwordHash))
  assert.equal(a.secureCookies, false)
  assert.equal(a.codex, false)
  assert.equal(a.enrichment, false)
  assert.equal(a.vworld.enabled, false)
  assert.throws(() => initialConfig({ password: 'short' }))
  assert.throws(() => initialConfig({ password, origin: 'http://example.com' }))
  assert.throws(() => initialConfig({ password, origin: 'https://example.com/subpath' }))
  assert.throws(() => validateConfig({ ...a, auth: { passwordHash: 'invalid' } }))
  assert.throws(() => validateConfig({ ...a, databasePath: './waytrace.db' }))
  const tls = initialConfig({ password, origin: 'https://example.com', vworldKey: 'fixture-key' })
  assert.equal(tls.secureCookies, true)
  assert.equal(tls.vworld.enabled, true)
  assert.equal(tls.vworld.sourceAddress, '')
  assert.throws(() => validateConfig({ ...tls, secureCookies: false }))
})

test('setup writes private files outside source and never overwrites an existing account', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-setup-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'config', 'server.json')
  const config = initialConfig({ password: 'fictional-setup-password', dataDirectory: join(dir, 'data') })
  await writeInitialConfig(path, config)
  assert.deepEqual(loadConfig(path), config)
  if (process.platform !== 'win32') {
    assert.equal((await stat(path)).mode & 0o777, 0o600)
    assert.equal((await stat(join(dir, 'config'))).mode & 0o777, 0o700)
    assert.equal((await stat(join(dir, 'data'))).mode & 0o777, 0o700)
  }
  await assert.rejects(() => writeInitialConfig(path, config), { code: 'EEXIST' })
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), config)
  assert.throws(() => loadConfig(join(dir, 'missing.json')), /npm run setup/)
})

test('a fresh standalone server can log in without Dayline and keeps hashes out of responses', async t => {
  const store = new TimelineStore(':memory:')
  const config = initialConfig({ password: 'fictional-setup-password' })
  config.mapTileCache.preload = false
  config.maintenance = false
  const server = createApiServer({ config, store, fetchImpl: () => { throw new Error('Unexpected external request') } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close() })
  const url = `http://127.0.0.1:${server.address().port}`
  const login = (password, origin = config.origin) => fetch(`${url}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password }) })
  assert.equal((await fetch(`${url}/api/session`)).status, 401)
  assert.equal((await login('incorrect-password')).status, 401)
  assert.equal((await login('fictional-setup-password', 'https://elsewhere.test')).status, 403)
  const response = await login('fictional-setup-password')
  assert.equal(response.status, 200)
  const text = await response.text()
  assert(!text.includes('passwordHash') && !text.includes(config.auth.passwordHash))
  assert.equal(JSON.parse(text).timeline.days.length, 0)
  assert.deepEqual(JSON.parse(text).providers, { tago: false, opensky: false, codex: false })
  const cookie = response.headers.get('set-cookie').split(';')[0]
  assert.equal((await fetch(`${url}/api/timeline`, { headers: { Cookie: cookie } })).status, 200)
})

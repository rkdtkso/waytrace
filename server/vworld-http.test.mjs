import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TimelineStore } from './store.mjs'
import { createApiServer } from './app.mjs'
import { createSession, COOKIE } from './auth.mjs'

test('missing models, provider outages and malformed files return distinct authenticated responses', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-vworld-errors-')), store = new TimelineStore(join(dir, 'test.db'))
  const server = createApiServer({ config: { origin: 'https://waytrace.test', enrichment: false, codex: false, vworld: { apiKey: '00000000-0000-4000-8000-000000000001' } }, store, verify: () => true, vworldDownload: async url => {
    const name = url.pathname.split('/').at(-1)
    if (name === 'timeout.b3dm') throw new Error('provider network details must remain private')
    return { status: name === 'missing.b3dm' ? 404 : name === 'empty.b3dm' ? 204 : name === 'outage.b3dm' ? 503 : 200, headers: { 'cache-control': 'no-store' }, body: Buffer.from(name === 'not-a-tileset.json' ? '{"error":"provider error"}' : '<html>invalid provider data</html>') }
  } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); store.close(); await rm(dir, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`, headers = { Cookie: `${COOKIE}=${createSession(store)}` }
  for (const [name, expected, code] of [['missing.b3dm', 404], ['empty.b3dm', 404], ['outage.b3dm', 502], ['timeout.b3dm', 502], ['broken.b3dm', 502, 'MODEL_INVALID'], ['broken.json', 502, 'MODEL_INVALID'], ['not-a-tileset.json', 502, 'MODEL_INVALID']]) {
    const response = await fetch(`${base}/api/map/vworld/tiles/TG9ENA/${name}`, { headers }), body = await response.json()
    assert.equal(response.status, expected); assert.equal(body.code, code)
    assert.equal(JSON.stringify(body).includes('network details'), false)
    assert.match(response.headers.get('cache-control'), /no-store/)
  }
})

test('3D routes require a session, hide the key, relay original bytes and respect provider no-store', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-vworld-http-')), store = new TimelineStore(join(dir, 'test.db'))
  const key = '00000000-0000-4000-8000-000000000001', model = Buffer.from('b3dm original bytes')
  let downloads = 0
  const server = createApiServer({ config: { origin: 'https://waytrace.test', enrichment: false, codex: false, vworld: { apiKey: key } }, store, verify: () => true, vworldDownload: async url => {
    downloads++; return { status: 200, headers: { 'cache-control': 'no-store' }, body: url.hostname === 'map.vworld.kr' ? Buffer.from("var vworldIsValid = 'true';") : model }
  } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close(); await rm(dir, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`, headers = { Cookie: `${COOKIE}=${createSession(store)}` }
  assert.equal((await fetch(base + '/api/map/vworld/config')).status, 401)
  assert.equal(downloads, 0)
  const config = await fetch(base + '/api/map/vworld/config', { headers })
  assert.deepEqual(await config.json(), { enabled: true }); assert.equal(downloads, 0)
  const response = await fetch(base + '/api/map/vworld/tiles/TG9ENA/test.b3dm', { headers })
  assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /private, no-store/)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), model)
  assert.equal((await fetch(base + '/api/map/vworld/tiles/TG9ENA/test.exe', { headers })).status, 400)
  assert.equal((await fetch(base + '/api/map/vworld/tilesets?west=127&south=37&east=128&north=38', { headers })).status, 400)
})

test('cached 3D files support private conditional/HEAD requests and authenticated background preloading', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-vworld-cached-http-')), store = new TimelineStore(join(dir, 'test.db'))
  const key = '00000000-0000-4000-8000-000000000001', model = Buffer.from('b3dm retained provider bytes'), calls = []
  const volume = { region: [126.99, 37.49, 127.01, 37.51].map(n => n * Math.PI / 180).concat([0, 100]) }
  const server = createApiServer({ config: { origin: 'https://waytrace.test', enrichment: false, codex: false, mapTileCache: { directory: join(dir, 'tiles') }, vworld: { apiKey: key, cache: { directory: join(dir, 'models') } } }, store, verify: () => true, vworldDownload: async url => {
    calls.push(url.pathname)
    const body = url.hostname === 'map.vworld.kr' ? Buffer.from("var vworldIsValid = 'true';") : url.pathname.endsWith('TG9ENA.json') ? Buffer.from(JSON.stringify({ root: { children: [{ boundingVolume: volume, content: { uri: 'TG9ENA/test/tileset.json' } }] } })) : url.pathname.endsWith('tileset.json') ? Buffer.from(JSON.stringify({ root: { boundingVolume: volume, content: { uri: 'preloaded.b3dm' } } })) : model
    return { status: 200, headers: { 'cache-control': 'max-age=3600' }, body }
  }, fetchImpl: async () => { throw new Error('No imagery needed in this test') } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); store.close(); await rm(dir, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`, headers = { Cookie: `${COOKIE}=${createSession(store)}` }, path = '/api/map/vworld/tiles/TG9ENA/test/preloaded.b3dm'
  assert.equal((await fetch(base + path)).status, 401)
  const warm = await fetch(base + '/api/map/preload', { method: 'POST', headers: { ...headers, Origin: 'https://waytrace.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ center: [127, 37.5], zoom: 15 }) })
  assert.equal(warm.status, 202); assert.equal((await warm.json()).modelsQueued, 1)
  for (let i = 0; i < 100 && !calls.some(path => path.endsWith('preloaded.b3dm')); i++) await new Promise(resolve => setTimeout(resolve, 10))
  const first = await fetch(base + path, { headers })
  assert.match(first.headers.get('x-waytrace-3d-cache'), /^(HIT|MISS)$/); assert.match(first.headers.get('cache-control'), /private, max-age=\d+/)
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), model)
  const etag = first.headers.get('etag'), before = calls.length
  const conditional = await fetch(base + path, { headers: { ...headers, 'If-None-Match': `W/${etag}` } })
  assert.equal(conditional.status, 304); assert.equal((await conditional.text()).length, 0)
  const head = await fetch(base + path, { method: 'HEAD', headers })
  assert.equal(head.status, 200); assert.equal(head.headers.get('x-waytrace-3d-cache'), 'HIT'); assert.equal(Number(head.headers.get('content-length')), model.length); assert.equal((await head.text()).length, 0)
  assert.equal(calls.filter(path => path.endsWith('preloaded.b3dm')).length, 1)
  assert.equal(calls.length, before)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TimelineStore } from './store.mjs'
import { createApiServer } from './app.mjs'

test('tile routes stay authenticated, preserve pixels, support browser cache/HEAD/304, and guard prefetch origin', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-map-http-'))
  const store = new TimelineStore(join(dir, 'timeline.db'))
  let calls = 0
  const jpeg = Buffer.from([255, 216, 1, 2, 255, 217])
  const webp = Buffer.from('UklGRi4AAABXRUJQVlA4TCIAAAAv/8F/AAdQgQIWsP8BgUCyv/cMRfQ/4z//+c9//vOf//wf', 'base64')
  const config = { origin: 'http://waytrace.test', enrichment: false, codex: false, secureCookies: false, mapTileCache: { directory: join(dir, 'tiles') } }
  const server = createApiServer({ config, store, verify: password => password === 'test', fetchImpl: async url => { calls++; return new Response(url.includes('mapterhorn') ? webp : jpeg, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' } }) } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }) })
  const base = `http://127.0.0.1:${server.address().port}`, path = '/api/map/tiles/imagery/14/13900/6450'
  const guest = await fetch(base + path)
  assert.equal(guest.status, 401); assert.match(guest.headers.get('cache-control'), /no-store/); assert.equal(calls, 0)
  const login = await fetch(base + '/api/session', { method: 'POST', headers: { Origin: config.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test' }) })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const request = (route, headers = {}, method = 'GET', body) => fetch(base + route, { method, headers: { Cookie: cookie, ...headers }, body })
  const first = await request(path)
  assert.equal(first.status, 200); assert.equal(first.headers.get('content-type'), 'image/jpeg')
  assert.equal(first.headers.get('x-waytrace-tile-cache'), 'MISS'); assert.match(first.headers.get('cache-control'), /private, max-age=\d+/)
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), jpeg)
  const etag = first.headers.get('etag'), hit = await request(path)
  assert.equal(hit.headers.get('x-waytrace-tile-cache'), 'HIT'); assert.equal(calls, 1)
  const unchanged = await request(path, { 'If-None-Match': `W/${etag}` })
  assert.equal(unchanged.status, 304); assert.equal(await unchanged.text(), '')
  const head = await request(path, {}, 'HEAD')
  assert.equal(head.status, 200); assert.equal(head.headers.get('content-length'), String(jpeg.length)); assert.equal(await head.text(), '')
  assert.equal((await request('/api/map/tiles/imagery/14/999999/1')).status, 400)
  assert.equal((await request('/api/map/tiles/untrusted/14/1/1')).status, 404)
  const forbidden = await request('/api/map/preload', { Origin: 'http://other.test', 'Content-Type': 'application/json' }, 'POST', JSON.stringify({ center: [127, 37], zoom: 15 }))
  assert.equal(forbidden.status, 403)
  const invalid = await request('/api/map/preload', { Origin: config.origin, 'Content-Type': 'application/json' }, 'POST', JSON.stringify({ center: [127, 37], zoom: 1 }))
  assert.equal(invalid.status, 400); assert.equal(calls, 1)
  const terrainPath = '/api/map/tiles/terrain/12/3515/1619'
  assert.equal((await fetch(base + terrainPath)).status, 401)
  const terrain = await request(terrainPath)
  assert.equal(terrain.status, 200); assert.equal(terrain.headers.get('content-type'), 'image/webp')
  assert.equal(terrain.headers.get('x-waytrace-imagery-source'), null)
  assert.deepEqual(Buffer.from(await terrain.arrayBuffer()), webp)
  assert.equal((await request(terrainPath, { 'If-None-Match': terrain.headers.get('etag') })).status, 304)
  assert.equal((await request('/api/map/tiles/terrain/13/7030/3238')).status, 400)
  const groundPath = '/api/map/tiles/ground/12/3515/1619'
  assert.equal((await fetch(base + groundPath)).status, 401)
  const ground = await request(groundPath)
  assert.equal(ground.status, 200); assert.equal(ground.headers.get('x-waytrace-terrain-revision'), 'mapterhorn-v1')
  assert.equal(ground.headers.get('x-waytrace-imagery-source'), null)
  assert.deepEqual(Buffer.from(await ground.arrayBuffer()), webp)
  assert.equal((await request(groundPath, { 'If-None-Match': ground.headers.get('etag') })).status, 304)
  const visible = [{ provider: 'imagery', z: 15, x: 27943, y: 12697 }, { provider: 'ground', z: 12, x: 3493, y: 1587 }]
  const warm = await request('/api/map/preload', { Origin: config.origin, 'Content-Type': 'application/json' }, 'POST', JSON.stringify({ center: [127, 37.5], zoom: 14.6, visible, bounds: [126.99, 37.49, 127.01, 37.51] }))
  assert.equal(warm.status, 202)
  const plan = await warm.json()
  assert.ok(plan.tiles.length > 0 && plan.tiles.length <= 96)
  assert.ok(plan.tiles.every(url => /^\/api\/map\/tiles\/(imagery|ground)\//.test(url)))
  assert.equal(plan.tiles.includes('/api/map/tiles/imagery/15/27943/12697'), false)
  const unsafe = await request('/api/map/preload', { Origin: config.origin, 'Content-Type': 'application/json' }, 'POST', JSON.stringify({ center: [127, 37.5], zoom: 15, visible: [{ provider: 'untrusted', z: 15, x: 1, y: 1 }] }))
  assert.equal(unsafe.status, 400)
})

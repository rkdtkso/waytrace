import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createVworldAssetCache } from './vworld-cache.mjs'

const asset = (control = 'max-age=60') => ({ status: 200, headers: { 'cache-control': control, etag: 'provider-etag' }, body: Buffer.from('b3dm cached model') })
test('3D cache coalesces downloads, survives restart and uses private hashed files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-3d-cache-')); t.after(() => rm(dir, { recursive: true, force: true }))
  const cache = createVworldAssetCache({ directory: dir }); let downloads = 0
  const load = async () => { downloads++; return asset() }
  await Promise.all([cache.get('TG9ENA/Seoul/a.b3dm', load), cache.get('TG9ENA/Seoul/a.b3dm', load)])
  assert.equal(downloads, 1); assert.equal((await cache.get('TG9ENA/Seoul/a.b3dm', load)).cache, 'HIT'); cache.close()
  const restarted = createVworldAssetCache({ directory: dir })
  assert.equal((await restarted.get('TG9ENA/Seoul/a.b3dm', load)).cache, 'HIT'); assert.equal(downloads, 1)
  for (const name of await readdir(dir)) { assert.match(name, /^[a-f\d]{64}\.(asset|json)$/); assert.equal((await stat(join(dir, name))).mode & 0o777, 0o600) }
  restarted.close()
})

test('expiry revalidates with provider headers and retains the body on 304', async () => {
  let now = 1000; const cache = createVworldAssetCache({ now: () => now })
  const first = await cache.get('a.b3dm', async () => asset()); now += 61000
  const second = await cache.get('a.b3dm', async headers => { assert.equal(headers.etag, 'provider-etag'); return { status: 304, headers: { 'cache-control': 'max-age=120' } } })
  assert.equal(second.cache, 'REVALIDATED'); assert.deepEqual(second.body, first.body); assert.equal(second.etag, first.etag)
  assert.equal((await cache.get('a.b3dm', async () => { throw Error('must remain cached') })).cache, 'HIT'); cache.close()
})

test('no-store never persists and outage fallback respects revalidation requirements', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-3d-policy-')); t.after(() => rm(dir, { recursive: true, force: true }))
  let now = 1000; const cache = createVworldAssetCache({ directory: dir, now: () => now })
  await cache.get('private.b3dm', async () => asset('no-store')); assert.deepEqual(await readdir(dir), [])
  await cache.get('stale.b3dm', async () => asset('max-age=1')); now += 2000
  assert.equal((await cache.get('stale.b3dm', async () => { throw Error('offline') })).cache, 'STALE')
  await cache.get('strict.b3dm', async () => asset('max-age=1, must-revalidate')); now += 2000
  await assert.rejects(cache.get('strict.b3dm', async () => { throw Error('offline') }), /offline/); cache.close()
})

test('disk and memory budgets evict old models instead of growing without limit', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-3d-bounds-')); t.after(() => rm(dir, { recursive: true, force: true }))
  const cache = createVworldAssetCache({ directory: dir, maxBytes: 24, memoryLimit: 24 })
  await cache.get('a.b3dm', async () => asset()); await cache.get('b.b3dm', async () => asset()); await cache.prune()
  assert.ok(cache.stats().memoryBytes <= 24)
  const bodies = (await readdir(dir)).filter(name => name.endsWith('.asset'))
  let bytes = 0; for (const file of bodies) bytes += (await stat(join(dir, file))).size
  assert.ok(bytes <= 24); cache.close()
})

test('expired heuristic cache survives restart and returns before its coalesced refresh finishes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-3d-refresh-')); t.after(() => rm(dir, { recursive: true, force: true }))
  let now = 1000, downloads = 0
  const old = { ...asset(), headers: {} }, first = createVworldAssetCache({ directory: dir, now: () => now })
  await first.get('catalog.json', async () => old); first.close(); now += 31 * 60000
  const cache = createVworldAssetCache({ directory: dir, now: () => now }); t.after(() => cache.close())
  let release
  const gate = new Promise(resolve => { release = resolve })
  const load = async (_headers, options) => { downloads++; assert.equal(options.background, true); await gate; return { ...old, body: Buffer.from('updated catalog') } }
  const cached = await cache.get('catalog.json', load)
  assert.equal(cached.cache, 'STALE'); assert.deepEqual(cached.body, old.body)
  await Promise.all(Array.from({ length: 8 }, () => cache.get('catalog.json', load)))
  assert.equal(downloads, 1); assert.equal(cache.stats().refreshing, 1)
  release(); await cache.drain()
  const updated = await cache.get('catalog.json', async () => { throw Error('already refreshed') })
  assert.equal(updated.cache, 'HIT'); assert.equal(updated.body.toString(), 'updated catalog')
})

test('declared stale windows stay bounded and refresh failures back off', async t => {
  let now = 1000, downloads = 0
  const cache = createVworldAssetCache({ now: () => now }); t.after(() => cache.close())
  await cache.get('tile.b3dm', async () => asset('max-age=1, stale-while-revalidate=40')); now += 2000
  const fail = async () => { downloads++; throw Error('provider offline') }
  assert.equal((await cache.get('tile.b3dm', fail)).cache, 'STALE'); await cache.drain()
  assert.equal((await cache.get('tile.b3dm', fail)).cache, 'STALE'); assert.equal(downloads, 1)
  now += 31000
  await cache.get('tile.b3dm', fail); await cache.drain(); assert.equal(downloads, 2)
  now += 40000
  let foreground = false
  await cache.get('tile.b3dm', async (_headers, options) => { foreground = !options.background; return asset() })
  assert.equal(foreground, true)
})

test('strict cache policies cannot opt into stale display and a refreshed no-store response is removed', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-3d-refresh-policy-')); t.after(() => rm(dir, { recursive: true, force: true }))
  let now = 1000
  const cache = createVworldAssetCache({ directory: dir, now: () => now }); t.after(() => cache.close())
  for (const strict of ['no-cache', 'must-revalidate']) {
    const path = `${strict}.b3dm`
    await cache.get(path, async () => asset(`max-age=1, stale-while-revalidate=60, ${strict}`)); now += 2000
    await assert.rejects(cache.get(path, async (_headers, options) => { assert.equal(options.background, false); throw Error('strict offline') }), /strict offline/)
  }
  await cache.get('discard.json', async () => ({ ...asset(), headers: {} })); now += 31 * 60000
  await cache.get('discard.json', async () => asset('no-store')); await cache.drain()
  let downloaded = false
  await cache.get('discard.json', async () => { downloaded = true; return asset('no-store') })
  assert.equal(downloaded, true)
})

test('a larger memory budget keeps a neighbourhood of compact model tiles hot', async t => {
  const cache = createVworldAssetCache({ memoryLimit: 128 * 1024 * 1024 }); t.after(() => cache.close())
  for (let i = 0; i < 200; i++) await cache.get(`tile-${i}.b3dm`, async () => asset())
  assert.equal((await cache.get('tile-0.b3dm', async () => { throw Error('must still be in memory') })).cache, 'HIT')
})

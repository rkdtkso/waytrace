import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMapTileCache, mapTilePlan, recordMapCenters, validTile } from './map-tiles.mjs'

const jpeg = Buffer.from([0xff, 0xd8, 1, 2, 3, 4, 0xff, 0xd9])
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
const webp = Buffer.from('UklGRi4AAABXRUJQVlA4TCIAAAAv/8F/AAdQgQIWsP8BgUCyv/cMRfQ/4z//+c9//vOf//wf', 'base64') // lossless, 512px
const tile = { provider: 'imagery', z: 14, x: 13900, y: 6450 }
const image = (body = jpeg, headers = {}) => new Response(body, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400', ETag: '"upstream"', ...headers } })

async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-map-cache-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('concurrent requests share one download; memory and a new disk-cache instance reuse its bytes', async t => {
  const dir = await directory(t)
  let calls = 0
  const fetchImpl = async url => { calls++; assert.equal(url, 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/14/6450/13900'); await new Promise(resolve => setTimeout(resolve, 10)); return image() }
  const cache = createMapTileCache({ directory: dir, fetchImpl })
  const values = await Promise.all(Array.from({ length: 12 }, () => cache.get(tile)))
  assert.equal(calls, 1); assert.ok(values.every(value => value.body.equals(jpeg)))
  assert.equal((await cache.get(tile)).cache, 'HIT')
  await cache.drain(); cache.close()
  const second = createMapTileCache({ directory: dir, fetchImpl: () => { throw new Error('must use disk') } })
  assert.equal((await second.get(tile)).cache, 'HIT'); second.close()
})

test('fresh memory and disk hits bypass an occupied upstream slot', async t => {
  const dir = await directory(t)
  const seeded = createMapTileCache({ directory: dir, fetchImpl: async () => image() })
  await seeded.get(tile); seeded.close()
  let release, started
  const begun = new Promise(resolve => { started = resolve })
  const cache = createMapTileCache({ directory: dir, concurrency: 1, fetchImpl: async () => {
    started(); await new Promise(resolve => { release = resolve }); return image()
  } })
  const slow = cache.get({ ...tile, x: tile.x+100 })
  await begun
  const timeout = new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('Cache hit waited for upstream download')), 200); timer.unref() })
  try {
    assert.equal((await Promise.race([cache.get(tile), timeout])).cache, 'HIT')
    assert.equal((await Promise.race([cache.get(tile), timeout])).cache, 'HIT')
  } finally { release(); await slow; cache.close() }
})

test('a foreground request promotes its queued background download without duplicating it', async () => {
  let release, started
  const begun = new Promise(resolve => { started = resolve }), order = []
  const cache = createMapTileCache({ concurrency: 1, fetchImpl: async url => {
    const x = Number(url.split('/').at(-1)); order.push(x)
    if (order.length === 1) { started(); await new Promise(resolve => { release = resolve }) }
    return image()
  } })
  const busy = cache.get(tile); await begun
  const background = cache.get({ ...tile, x: tile.x+1 }, 'warm')
  const target = cache.get({ ...tile, x: tile.x+2 }, 'warm')
  await new Promise(resolve => setImmediate(resolve))
  const foreground = cache.get({ ...tile, x: tile.x+2 })
  release(); await Promise.all([busy, background, target, foreground])
  assert.deepEqual(order, [tile.x, tile.x+2, tile.x+1]); cache.close()
})

test('viewport prefetch includes pitched visible tiles, adjacent tiles and the next full-resolution zoom', () => {
  const visible = [{ provider: 'imagery', z: 18, x: 223000, y: 103000 }, { provider: 'ground', z: 12, x: 3493, y: 1587 }]
  const plan = mapTilePlan([127, 37.5], 17, 'vworld', visible)
  assert.ok(plan.some(t => t.provider === 'vworld' && t.z === 18 && t.x === 223000 && t.y === 103000))
  assert.ok(plan.some(t => t.provider === 'vworld' && t.z === 19 && t.x === 446000 && t.y === 206000))
  assert.ok(plan.some(t => t.provider === 'vworld' && t.z === 18 && t.x === 223001 && t.y === 103000))
  assert.ok(plan.some(t => t.provider === 'ground' && t.z === 12 && t.x === 3493 && t.y === 1587))
  assert.ok(plan.length <= 320 && plan.every(t => validTile(t.provider, t.z, t.x, t.y)))
  assert.throws(() => mapTilePlan([127, 37.5], 17, 'imagery', Array(129).fill(visible[0])), { status: 400 })
  assert.throws(() => mapTilePlan([127, 37.5], 17, 'imagery', [{ provider: 'untrusted', z: 1, x: 1, y: 1 }]), { status: 400 })
})

test('expiry sends the provider ETag; a 304 refreshes the cached image without downloading it again', async t => {
  let clock = 1000000, calls = 0
  const cache = createMapTileCache({ directory: await directory(t), now: () => clock, fetchImpl: async (_url, options) => {
    if (++calls === 1) return image(jpeg, { 'Cache-Control': 'max-age=1' })
    assert.equal(options.headers['If-None-Match'], '"upstream"')
    return new Response(null, { status: 304, headers: { 'Cache-Control': 'max-age=3600' } })
  } })
  await cache.get(tile); clock += 2000
  const refreshed = await cache.get(tile)
  assert.equal(refreshed.cache, 'REVALIDATED'); assert.deepEqual(refreshed.body, jpeg)
  assert.equal((await cache.get(tile)).cache, 'HIT'); assert.equal(calls, 2); cache.close()
})

test('provider no-store and invalid image responses are not retained', async t => {
  let calls = 0
  const dir = await directory(t), cache = createMapTileCache({ directory: dir, fetchImpl: async () => { calls++; return image(jpeg, { 'Cache-Control': 'no-store' }) } })
  assert.equal((await cache.get(tile)).cacheable, false); await cache.get(tile)
  assert.equal(calls, 2); assert.equal(cache.stats().memory, 0); assert.deepEqual(await readdir(dir), [])
  cache.close()
  const invalid = createMapTileCache({ fetchImpl: async () => new Response('<html>upstream error</html>') })
  await assert.rejects(invalid.get(tile), { status: 502 }); assert.equal(invalid.stats().memory, 0); invalid.close()
})

test('bad paths, providers, zooms and out-of-world tile coordinates never reach the network', async () => {
  const cache = createMapTileCache({ fetchImpl: () => { throw new Error('network must not run') } })
  for (const bad of [{ ...tile, provider: '../session' }, { ...tile, z: 20 }, { ...tile, x: 2 ** 14 }, { ...tile, y: -1 }, { ...tile, x: 1.1 }]) await assert.rejects(cache.get(bad), { status: 400 })
  assert.equal(cache.stats().misses, 0); cache.close()
})

test('warm-up deduplicates requests, covers adjacent imagery/terrain levels and respects the disk budget', async t => {
  const dir = await directory(t), cache = createMapTileCache({ directory: dir, maxBytes: 250, fetchImpl: async url => image(url.includes('mapterhorn') ? webp : jpeg) })
  const plan = mapTilePlan([127, 37.5], 14.6)
  assert.ok(plan.length > 50 && plan.length <= 128)
  assert.ok(plan.every(value => validTile(value.provider, value.z, value.x, value.y)))
  assert.deepEqual([...new Set(plan.filter(t => t.provider === 'ground').map(t => t.z))], [12, 11, 10])
  assert.equal(plan.some(t => t.provider === 'elevation'), false)
  assert.equal(new Set(plan.map(value => `${value.provider}/${value.z}/${value.x}/${value.y}`)).size, plan.length)
  assert.ok(cache.warm([127, 37.5], 14.6) > 0)
  assert.equal(cache.warm([127, 37.5], 14.6), 0)
  await cache.drain(); await cache.prune()
  const { stat } = await import('node:fs/promises')
  const sizes = await Promise.all((await readdir(dir)).filter(name => name.endsWith('.tile')).map(name => stat(join(dir, name))))
  assert.ok(sizes.reduce((sum, info) => sum + info.size, 0) <= 250)
  assert.equal(cache.stats().active, 0); cache.close()
})

test('new terrain cache preserves lossless DEM bytes and stays separate from legacy SRTM', async t => {
  const calls = [], dir = await directory(t)
  const cache = createMapTileCache({ directory: dir, fetchImpl: async (url, options) => {
    calls.push(url); assert.equal(options.headers['User-Agent'], 'Waytrace/1.0')
    return image(url.includes('mapterhorn') ? webp : png)
  } })
  const position = { z: 12, x: 3515, y: 1619 }
  await cache.get({ provider: 'elevation', ...position })
  const result = await cache.get({ provider: 'terrain', ...position })
  assert.equal(result.contentType, 'image/webp'); assert.deepEqual(result.body, webp)
  assert.equal((await cache.get({ provider: 'terrain', ...position })).cache, 'HIT')
  assert.equal(calls.length, 2); assert.equal(calls[1], 'https://tiles.mapterhorn.com/12/3515/1619.webp')
  await assert.rejects(cache.get({ provider: 'terrain', z: 13, x: 7030, y: 3238 }), { status: 400 })
  assert.equal(calls.length, 2); cache.close()
})

test('terrain rejects wrong encodings, truncated images and wrong dimensions instead of corrupting height', async () => {
  const wrongSize = Buffer.from(webp); wrongSize[21] = 0
  for (const body of [jpeg, png, webp.subarray(0, -1), wrongSize, Buffer.from('RIFF0000WEBPVP8 ')]) {
    const cache = createMapTileCache({ fetchImpl: async () => image(body) })
    await assert.rejects(cache.get({ provider: 'terrain', z: 12, x: 3515, y: 1619 }), { status: 502 })
    assert.equal(cache.stats().memory, 0); cache.close()
  }
})

test('ground requests share work, reuse baseline cache without a nested queue deadlock, and persist the revision', async t => {
  const dir = await directory(t), position = { z: 12, x: 3493, y: 1587 }
  let downloads = 0, transforms = 0
  const fetchImpl = async () => { downloads++; return image(webp) }
  const cache = createMapTileCache({ directory: dir, concurrency: 1, fetchImpl, groundVersion: 'test-ground-v1', groundTransform: async (_tile, body) => { transforms++; assert.deepEqual(body, webp); return body } })
  await cache.get({ provider: 'terrain', ...position })
  const values = await Promise.all(Array.from({ length: 8 }, () => cache.get({ provider: 'ground', ...position })))
  assert.ok(values.every(v => v.body.equals(webp))); assert.equal(downloads, 1); assert.equal(transforms, 1)
  assert.equal((await cache.get({ provider: 'ground', ...position })).cache, 'HIT'); cache.close()
  const changed = createMapTileCache({ directory: dir, fetchImpl, groundVersion: 'test-ground-v2', groundTransform: async (_tile, body) => { transforms++; return body } })
  await changed.get({ provider: 'ground', ...position }); assert.equal(downloads, 1); assert.equal(transforms, 2); changed.close()
  const reopened = createMapTileCache({ directory: dir, groundVersion: 'test-ground-v2', fetchImpl: () => { throw new Error('must use disk') }, groundTransform: () => { throw new Error('must not reprocess') } })
  assert.equal((await reopened.get({ provider: 'ground', ...position })).cache, 'HIT'); reopened.close()
})

test('ground respects no-store and keeps a processing failure distinct from unmodified surface terrain', async () => {
  const cache = createMapTileCache({ fetchImpl: async () => image(webp, { 'Cache-Control': 'no-store' }) })
  assert.equal((await cache.get({ provider: 'ground', z: 12, x: 3493, y: 1587 })).cacheable, false)
  assert.equal(cache.stats().memory, 0); cache.close()
  const failed = createMapTileCache({ fetchImpl: async () => image(webp), groundTransform: () => { throw new Error('worker failed') } })
  await assert.rejects(failed.get({ provider: 'ground', z: 12, x: 3493, y: 1587 }), { status: 502 })
  failed.close()
})

test('prefetch centers include the initial screen and recent records without duplicates or whole-world plans', () => {
  const day = (date, coordinate) => ({ date, items: [{ kind: 'stay', stay: { coordinate } }] })
  assert.deepEqual(recordMapCenters([day('2026-01-01', [127, 37.5]), day('2026-12-01', [129.3, 35.5])]), [[127, 37.5], [129.3, 35.5]])
  assert.deepEqual(recordMapCenters([]), [])
  assert.throws(() => mapTilePlan([127, 37], 4), { status: 400 })
  assert.throws(() => mapTilePlan([Infinity, 37], 15), { status: 400 })
  assert.ok(mapTilePlan([180, 90], 18).every(value => validTile(value.provider, value.z, value.x, value.y)))
})

test('a transient provider failure serves stale stored pixels; rate limiting does not trigger a fetch storm', async () => {
  let clock = 0, calls = 0
  const cache = createMapTileCache({ now: () => clock, fetchImpl: async () => ++calls === 1 ? image(jpeg, { 'Cache-Control': 'max-age=1' }) : new Response(null, { status: 429 }) })
  await cache.get(tile); clock = 2000
  assert.equal((await cache.get(tile)).cache, 'STALE')
  await assert.rejects(cache.get({ ...tile, x: tile.x + 1 }), { status: 503 })
  assert.equal(calls, 2); cache.close()
})

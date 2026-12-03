import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile, utimes, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMapTileCache } from './map-tiles.mjs'
import { createVworldAssetCache } from './vworld-cache.mjs'
import { pruneCachedFiles } from './cache-budget.mjs'

const tile = { provider: 'imagery', z: 1, x: 0, y: 0 }
const jpeg = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9])
const response = (control = 'max-age=60') => new Response(jpeg, { headers: { 'cache-control': control, etag: 'upstream' } })
const model = (control = 'max-age=60') => ({ status: 200, headers: { 'cache-control': control, etag: 'upstream' }, body: Buffer.from('model bytes') })
const id = createHash('sha256').update('a.b3dm').digest('hex')
async function directory(t) { const dir = await mkdtemp(join(tmpdir(), 'archive-cache-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir }
function archiveWith(value) {
  const events = []
  return { events, async read(ns, key) { events.push(['read', ns, key]); return value }, async note(...args) { events.push(['note', ...args]) }, async forget(...args) { events.push(['forget', ...args]) }, async canEvict() { return false } }
}

test('both caches restore bytes and original metadata from archive to disk', async t => {
  for (const kind of ['raster', 'models']) {
    const dir = await directory(t), body = kind === 'raster' ? jpeg : Buffer.from('model bytes')
    const value = { body, size: body.length, expires: 90000, cacheable: true, etag: 'durable', headers: { etag: 'upstream' }, allowStale: false, upstreamETag: 'upstream' }
    const archive = archiveWith(value)
    const cache = kind === 'raster' ? createMapTileCache({ directory: dir, archive, now: () => 1000 }) : createVworldAssetCache({ directory: dir, archive, now: () => 1000 })
    t.after(() => cache.close())
    const result = kind === 'raster' ? await cache.get(tile) : await cache.get('a.b3dm', () => { throw Error('provider called') })
    assert.equal(result.cache, 'HIT'); assert.deepEqual(result.body, body); assert.equal(result.expires, value.expires)
    const key = kind === 'raster' ? 'imagery-1-0-0' : id
    assert.deepEqual(await readFile(join(dir, `${key}.${kind === 'raster' ? 'tile' : 'asset'}`)), body)
    assert.equal(JSON.parse(await readFile(join(dir, `${key}.json`))).expires, value.expires)
    assert.deepEqual(archive.events, [['read', kind, key]])
  }
})

test('archive miss or failure falls back to providers and notes persisted versions', async t => {
  for (const kind of ['raster', 'models']) for (const fail of [false, true]) {
    const dir = await directory(t), archive = archiveWith(null)
    if (fail) archive.read = async () => { throw Error('offline') }
    const cache = kind === 'raster' ? createMapTileCache({ directory: dir, archive, fetchImpl: async () => response() }) : createVworldAssetCache({ directory: dir, archive })
    t.after(() => cache.close())
    const result = kind === 'raster' ? await cache.get(tile) : await cache.get('a.b3dm', async () => model())
    assert.equal(result.cache, 'MISS')
    const note = archive.events.find(e => e[0] === 'note')
    assert.equal(note[1], kind); assert.equal(note[3], result.etag); assert.equal(note[5], result.size)
    assert.equal(note[6].expires, result.expires); assert.equal(note[6].etag, result.etag); assert.equal(note[6].body, undefined)
  }
})

test('expired archive entries revalidate with provider validators', async t => {
  for (const kind of ['raster', 'models']) {
    const dir = await directory(t), body = kind === 'raster' ? jpeg : Buffer.from('model bytes')
    const archive = archiveWith({ body, size: body.length, expires: 100, cacheable: true, etag: 'old', upstreamETag: 'upstream', headers: { etag: 'upstream', 'cache-control': 'max-age=1' }, allowStale: false })
    const cache = kind === 'raster' ? createMapTileCache({ directory: dir, archive, now: () => 5000, fetchImpl: async (_url, opts) => { assert.equal(opts.headers['If-None-Match'], 'upstream'); return new Response(null, { status: 304, headers: { 'cache-control': 'max-age=60' } }) } }) : createVworldAssetCache({ directory: dir, archive, now: () => 5000 })
    t.after(() => cache.close())
    const result = kind === 'raster' ? await cache.get(tile) : await cache.get('a.b3dm', async headers => { assert.equal(headers.etag, 'upstream'); return { status: 304, headers: { 'cache-control': 'max-age=60' } } })
    assert.equal(result.cache, 'REVALIDATED'); assert.deepEqual(result.body, body)
  }
})

test('no-store responses invalidate archive and are never noted', async t => {
  for (const kind of ['raster', 'models']) {
    const dir = await directory(t), archive = archiveWith(null)
    const cache = kind === 'raster' ? createMapTileCache({ directory: dir, archive, fetchImpl: async () => response('no-store') }) : createVworldAssetCache({ directory: dir, archive })
    t.after(() => cache.close())
    if (kind === 'raster') await cache.get(tile); else await cache.get('a.b3dm', async () => model('no-store'))
    assert.ok(archive.events.some(e => e[0] === 'forget' && e[1] === kind)); assert.ok(!archive.events.some(e => e[0] === 'note'))
  }
})

test('prune accounts for protected bodies and skips unarchived and changed versions', async t => {
  const dir = await directory(t)
  for (const [name, etag, time] of [['old', 'new-version', 1000], ['next', 'durable', 2000]]) {
    await writeFile(join(dir, `${name}.tile`), '1234'); await writeFile(join(dir, `${name}.json`), JSON.stringify({ etag }))
    await utimes(join(dir, `${name}.tile`), new Date(time), new Date(time))
  }
  await pruneCachedFiles({ directory: dir, extension: '.tile', maxBytes: 4, candidateLimit: 1, canEvict: async (key, meta) => key === 'next' && meta.etag === 'durable' })
  assert.equal(await readFile(join(dir, 'old.tile'), 'utf8'), '1234'); await assert.rejects(stat(join(dir, 'next.tile')))
  for (const kind of ['raster', 'models']) {
    const cacheDir = await directory(t), archive = archiveWith(null)
    let checkedMetadata
    archive.canEvict = async (_ns, _key, etag, metadata) => { checkedMetadata = metadata; return etag === 'outdated-version' }
    const cache = kind === 'raster' ? createMapTileCache({ directory: cacheDir, archive, maxBytes: 1, fetchImpl: async () => response() }) : createVworldAssetCache({ directory: cacheDir, archive, maxBytes: 1 })
    t.after(() => cache.close())
    if (kind === 'raster') await cache.get(tile); else await cache.get('a.b3dm', async () => model())
    await cache.prune()
    const key = kind === 'raster' ? 'imagery-1-0-0.tile' : `${id}.asset`
    assert.ok((await stat(join(cacheDir, key))).size > 1)
    assert.ok(checkedMetadata?.expires); assert.equal(checkedMetadata.etag, JSON.parse(await readFile(join(cacheDir, `${kind === 'raster' ? 'imagery-1-0-0' : id}.json`))).etag)
  }
})

test('allocated-byte accounting includes metadata while default counts only body', async t => {
  const dir = await directory(t)
  await writeFile(join(dir, 'a.tile'), 'x'); await writeFile(join(dir, 'a.json'), '{}')
  await pruneCachedFiles({ directory: dir, extension: '.tile', maxBytes: 1 }); assert.ok(await stat(join(dir, 'a.tile')))
  await pruneCachedFiles({ directory: dir, extension: '.tile', maxBytes: 1, allocatedBytes: true }); await assert.rejects(stat(join(dir, 'a.tile')))
})

test('archive status requires login and returns disabled or worker status', async t => {
  const { createApiServer } = await import('./app.mjs')
  const { TimelineStore } = await import('./store.mjs')
  const { COOKIE, createSession } = await import('./auth.mjs')
  for (const enabled of [false, true]) {
    const dir = await directory(t), archiveDir = join(dir, 'archive'), store = new TimelineStore(join(dir, 'timeline.db'))
    const config = { databasePath: join(dir, 'timeline.db'), origin: 'https://waytrace.test', enrichment: false, codex: false, mapTileCache: { preload: false }, mapArchive: enabled ? { enabled: true, directory: archiveDir, remote: 'fixture:maps' } : {} }
    const server = createApiServer({ config, store, verify: () => true })
    if (enabled) await writeFile(join(archiveDir, 'status.json'), JSON.stringify({ state: 'ready', pending: 2 }))
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const url = `http://127.0.0.1:${server.address().port}/api/map/archive/status`
      assert.equal((await fetch(url)).status, 401)
      const result = await fetch(url, { headers: { Cookie: `${COOKIE}=${createSession(store)}` } })
      assert.equal(result.status, 200); assert.deepEqual(await result.json(), enabled ? { state: 'ready', pending: 2 } : { enabled: false })
    } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); store.close() }
  }
})

test('VWorld uses the injected archive without closing it', async t => {
  const { createVworldSource } = await import('./vworld.mjs')
  const dir = await directory(t), body = Buffer.from('b3dm archive bytes'), path = 'TG9ENA/a.b3dm'
  const archive = archiveWith({ body, size: body.length, expires: Date.now() + 60000, cacheable: true, etag: 'archived', headers: {} })
  let closed = false; archive.close = () => { closed = true }
  const source = createVworldSource({ config: { databasePath: join(dir, 'db'), origin: 'https://waytrace.test', vworld: { apiKey: '00000000-0000-4000-8000-000000000001' } }, archive, downloadImpl: () => { throw Error('provider called') } })
  const result = await source.get(path); assert.deepEqual(result.body, body)
  assert.equal(archive.events[0][1], 'models'); source.close(); assert.equal(closed, false)
})

test('precache resumes after archive eviction marker signals reduced disk usage', async t => {
  const { runKoreaPrecache } = await import('./precache-korea.mjs')
  const { mkdir } = await import('node:fs/promises')
  const dir = await directory(t), tilesDir = join(dir, 'tiles'), archiveDir = join(dir, 'archive')
  await mkdir(tilesDir); await writeFile(join(tilesDir, 'old.tile'), 'occupied')
  const controller = new AbortController(), calls = []
  const config = { databasePath: join(dir, 'db'), koreaPrecache: { enabled: true, directory: join(dir, 'worker'), minFreeBytes: 0 }, mapTileCache: { directory: tilesDir, maxBytes: 128 * 1024 ** 2 + 1 }, vworld: { cache: { maxBytes: 1024 ** 3 } }, mapArchive: { enabled: true, directory: archiveDir, remote: 'fixture:maps' } }
  const result = { body: Buffer.from('tile'), cache: 'HIT', cacheable: true, expires: Date.now() + 60000 }
  const services = { source: { imageryEnabled: true, close() {}, async drain() {}, async get() { return { ...result, body: Buffer.from('{"root":{}}') } } }, ground: { close() {}, version: 'test' }, tiles: { close() {}, async drain() {}, async get(tile) { calls.push(tile); controller.abort(); return result } } }
  const running = runKoreaPrecache(config, { signal: controller.signal, services })
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    await new Promise(resolve => setTimeout(resolve, 1000)); assert.equal(calls.length, 0)
    await rm(join(tilesDir, 'old.tile')); await writeFile(join(archiveDir, 'evicted'), '')
    await running; assert.ok(calls.length > 0)
  } finally { clearTimeout(timer); controller.abort(); await running }
})

test('eviction holds the entry lock until deletion and the new writer survives', async t => {
  for (const kind of ['raster', 'models']) {
    const dir = await directory(t), key = kind === 'raster' ? 'imagery-1-0-0' : id, ext = kind === 'raster' ? 'tile' : 'asset'
    const oldBody = kind === 'raster' ? jpeg : Buffer.from('old model'), newBody = kind === 'raster' ? Buffer.from([255, 216, 9, 8, 7, 255, 217]) : Buffer.from('new model')
    const oldEtag = `"${createHash('sha256').update(oldBody).digest('hex')}"`
    await writeFile(join(dir, `${key}.${ext}`), oldBody)
    await writeFile(join(dir, `${key}.json`), JSON.stringify({ size: oldBody.length, expires: 1, cacheable: true, etag: oldEtag, headers: {} }))
    let checks = 0, unlock, entered
    const gate = new Promise(resolve => { unlock = resolve }), inside = new Promise(resolve => { entered = resolve })
    const archive = archiveWith(null)
    archive.canEvict = async (_ns, _key, etag) => { if (++checks === 2) { entered(); await gate } return etag === oldEtag }
    const prune = pruneCachedFiles({ directory: dir, extension: `.${ext}`, maxBytes: 0, canEvict: (k, meta) => archive.canEvict(kind, k, meta.etag) })
    await inside
    const cache = kind === 'raster' ? createMapTileCache({ directory: dir, archive, fetchImpl: async () => new Response(newBody, { headers: { 'cache-control': 'max-age=60' } }) }) : createVworldAssetCache({ directory: dir, archive })
    t.after(() => cache.close())
    const writing = kind === 'raster' ? cache.get(tile) : cache.get('a.b3dm', async () => ({ ...model(), body: newBody }))
    await new Promise(resolve => setTimeout(resolve, 50)); unlock()
    await prune; await writing
    assert.deepEqual(await readFile(join(dir, `${key}.${ext}`)), newBody)
    assert.equal(JSON.parse(await readFile(join(dir, `${key}.json`))).etag, `"${createHash('sha256').update(newBody).digest('hex')}"`)
  }
})

test('locks coordinate across processes, permit other keys and recover after a crash', async t => {
  const { spawn } = await import('node:child_process')
  const { withCacheLock } = await import('./cache-lock.mjs')
  const dir = await directory(t), helper = new URL('./cache-lock.mjs', import.meta.url).href
  const script = `import { withCacheLock } from ${JSON.stringify(helper)}; await withCacheLock(process.argv[1], 'same', async () => { process.stdout.write('ready\\n'); await new Promise(() => {}) })`
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, dir], { stdio: ['ignore', 'pipe', 'ignore'] })
  t.after(() => child.kill('SIGKILL'))
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(Error('lock holder exited early'))) })
  await withCacheLock(dir, 'other', async () => {})
  await assert.rejects(withCacheLock(dir, 'same', async () => {}, { timeoutMs: 80 }), /timed out/)
  const exited = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGKILL'); await exited
  await withCacheLock(dir, 'same', async () => {})
})

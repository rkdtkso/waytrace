import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const compiled = await build({ stdin: { contents: "export * from './src/components/map/preloadMapTiles'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false })
const { mapPreloadView, connectMapPreloading } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const flush = () => new Promise(resolve => setImmediate(resolve))

function mapFixture() {
  const listeners = new Map(), coverCalls = []
  return {
    moving: true, offset: 0, coverCalls,
    getCenter: () => ({ toArray: () => [127, 37.5] }), getZoom: () => 16,
    getBounds: () => ({ getWest: () => 126.99, getSouth: () => 37.49, getEast: () => 127.02, getNorth: () => 37.51 }),
    getSource: () => ({}), getCanvas: () => ({ dataset: {} }), isMoving() { return this.moving },
    coveringTiles(options) { coverCalls.push(options); const canonical = options.tileSize === 256 ? { z: 17, x: 111000+this.offset, y: 51000 } : { z: 12, x: 3493, y: 1587 }; return [{ canonical }, { canonical }] },
    on(name, callback) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(callback) },
    off(name, callback) { listeners.get(name)?.delete(callback) },
    emit(name) { for (const callback of listeners.get(name) ?? []) callback() },
  }
}

test('viewport planning uses both native source resolutions, deduplicates wrapped tiles and retains bounds', () => {
  const map = mapFixture(), result = mapPreloadView(map, 'vworld')
  assert.deepEqual(result.visible, [{ provider: 'imagery', z: 17, x: 111000, y: 51000 }, { provider: 'ground', z: 12, x: 3493, y: 1587 }])
  assert.deepEqual(map.coverCalls.map(c => [c.tileSize, c.maxzoom, c.roundZoom]), [[256, 19, true], [512, 12, true]])
  assert.deepEqual(result.bounds, [126.99, 37.49, 127.02, 37.51]); assert.equal(result.imagerySource, 'vworld')
})

test('browser prefetch waits for idle, stays at two requests, rejects foreign URLs and resumes after movement cancellation', async t => {
  const oldFetch = globalThis.fetch, oldWindow = globalThis.window
  globalThis.window = { setTimeout, clearTimeout }
  const map = mapFixture(), requests = [], pending = []; let plans = 0, active = 0, peak = 0
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    if (url === '/api/map/preload') {
      plans++
      return Response.json({ tiles: [1, 2, 3].map(i => `/api/map/tiles/imagery/17/${100+plans}/${i}`).concat(['https://foreign.invalid/tile', '/api/session']) })
    }
    active++; peak = Math.max(peak, active)
    return await new Promise((resolve, reject) => {
      let done = false
      const finish = fn => { if (!done) { done = true; active--; fn() } }
      options.signal.addEventListener('abort', () => finish(() => reject(new DOMException('Aborted', 'AbortError'))), { once: true })
      pending.push(() => finish(() => resolve(new Response(new Uint8Array([1, 2, 3]), { headers: { 'Cache-Control': 'private, max-age=3600' } }))))
    })
  }
  const disconnect = connectMapPreloading(map, () => ({ satellite: true, imagerySource: 'esri' }))
  t.after(async () => { disconnect(); await flush(); globalThis.fetch = oldFetch; globalThis.window = oldWindow })
  await flush(); assert.equal(plans, 1); assert.equal(active, 0)
  map.emit('idle'); await flush(); assert.equal(active, 0)
  map.moving = false; map.emit('moveend'); map.emit('idle'); await flush()
  assert.equal(active, 2); assert.equal(plans, 1)
  assert.ok(requests.filter(r => r.url !== '/api/map/preload').every(r => r.url.startsWith('/api/map/tiles/') && r.options.priority === 'low'))
  map.moving = true; map.emit('movestart'); map.offset++
  map.moving = false; map.emit('moveend'); map.emit('idle'); await flush()
  assert.equal(plans, 2); assert.equal(active, 2)
  pending.forEach(resolve => resolve()); await flush()
  pending.forEach(resolve => resolve()); await flush()
  assert.ok(peak <= 2)
  const before = requests.length; disconnect(); map.emit('idle'); await flush(); assert.equal(requests.length, before)
})

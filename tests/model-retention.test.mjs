import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
const compiled = await build({ stdin: { contents: "export * from './src/components/map/modelRetention'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false })
const { createModelRetention } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const model = (id, bounds, parent = null) => ({ id, parent, tileDrawn: true, contentAvailable: true, header: { boundingVolume: { region: [...bounds.map(n => n * Math.PI / 180), 0, 100] } }, gpuMemoryUsageInBytes: 100 })
const bounds = [126.9, 37.4, 127.1, 37.6]

test('an empty zoom-transition selection keeps previously drawn buildings until a replacement is drawn', () => {
  const old = model('old', [126.99, 37.49, 127.01, 37.51]), next = model('coarse', [126.98, 37.48, 127.02, 37.52]), activated = []
  const retention = createModelRetention({ view: () => bounds, photographed: () => true, settled: () => true, activate: t => activated.push(t.id), maxBytes: 1000 })
  retention.select([old]); assert.deepEqual(retention.select([]).map(t => t.id), ['old']); assert.deepEqual(activated, ['old'])
  next.tileDrawn = false; assert.deepEqual(retention.select([next]).map(t => t.id), ['coarse', 'old'])
  next.tileDrawn = true; assert.deepEqual(retention.select([next]).map(t => t.id), ['coarse'])
})

test('zooming in keeps a covering parent until descendants finish and drops offscreen/unloaded geometry', () => {
  const old = model('parent', [126.99, 37.49, 127.01, 37.51]), child = model('child', [126.995, 37.495, 127.005, 37.505], old)
  let loaded = false, view = bounds
  const retention = createModelRetention({ view: () => view, photographed: () => true, settled: () => loaded, activate: () => {}, maxBytes: 1000 })
  retention.select([old]); assert.equal(retention.select([child]).length, 2)
  loaded = true; assert.deepEqual(retention.select([child]).map(t => t.id), ['child'])
  view = [129, 35, 130, 36]; assert.deepEqual(retention.select([]), [])
})

test('retained geometry has a memory budget and unloaded models are never resurrected', () => {
  const tiles = [model('a', [126.99, 37.49, 127.001, 37.501]), model('b', [127, 37.5, 127.01, 37.51])]
  const retention = createModelRetention({ view: () => bounds, photographed: () => true, settled: () => false, activate: () => {}, maxBytes: 100 })
  retention.select(tiles); const held = retention.select([]); assert.equal(held.length, 1)
  held[0].contentAvailable = false; assert.deepEqual(retention.select([]), [])
})

test('a model first drawn after traversal survives the following empty selection', () => {
  const tile = model('late-draw', [126.99, 37.49, 127.01, 37.51])
  const retention = createModelRetention({ view: () => bounds, photographed: () => true, settled: () => false, activate: () => {}, maxBytes: 1000 })
  tile.tileDrawn = false; retention.select([tile])
  tile.tileDrawn = true; retention.remember([tile])
  assert.deepEqual(retention.select([]).map(t => t.id), ['late-draw'])
})

test('replacement tiles share the retention budget before their first draw', () => {
  const old = model('old', [126.99, 37.49, 127.01, 37.51])
  const next = model('next', [127, 37.5, 127.02, 37.52])
  next.tileDrawn = false
  const retention = createModelRetention({ view: () => bounds, photographed: () => true, settled: () => false, activate: () => {}, maxBytes: 150 })
  retention.select([old])
  assert.deepEqual(retention.select([next]).map(t => t.id), ['next'])
  // Repeated references to one selected GPU allocation must be counted once.
  const room = createModelRetention({ view: () => bounds, photographed: () => true, settled: () => false, activate: () => {}, maxBytes: 200 })
  room.select([old])
  assert.deepEqual(room.select([next, next]).map(t => t.id), ['next', 'next', 'old'])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { createVworldPreloader } from './vworld-preload.mjs'
import { createVworldSource } from './vworld.mjs'
const region = bounds => ({ region: [...bounds.map(n => n * Math.PI / 180), 0, 100] })

test('nearby preloading follows metadata, skips distant models and bounds parallel downloads', async () => {
  const calls = [], root = 'TG9ENA/test/tileset.json'; let active = 0, peak = 0
  const loader = createVworldPreloader({ regions: async () => [{ path: root }], get: async (path, priority) => {
    calls.push({ path, priority }); active++; peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 2)); active--
    const data = path === root ? { root: { children: [
      { boundingVolume: region([126.99, 37.49, 127.01, 37.51]), content: { uri: 'near.json' } },
      { boundingVolume: region([129, 35, 130, 36]), content: { uri: 'far.b3dm' } },
    ] } } : { root: { children: Array.from({ length: 80 }, (_, i) => ({ boundingVolume: region([126.999, 37.499, 127.001, 37.501]), content: { uri: `model-${i}.b3dm` } })) } }
    return { body: path.endsWith('.json') ? Buffer.from(JSON.stringify(data)) : Buffer.from('b3dm model') }
  } })
  assert.equal(loader.warm([127, 37.5], 15), 1); assert.equal(loader.warm([127, 37.5], 15.5), 0)
  await loader.drain(); assert.equal(calls.filter(call => call.path.endsWith('.b3dm')).length, 32)
  assert.ok(calls.every(call => call.priority === 'warm' && !call.path.includes('far'))); assert.ok(peak <= 2)
  assert.equal(loader.warm([127, 37.5], 8), 0); loader.close()
})

test('3D warm-up populates the same cache used by foreground requests', async () => {
  const key = '00000000-0000-4000-8000-000000000001', calls = []
  const root = 'TG9ENA/test/tileset.json', model = 'TG9ENA/test/near.b3dm'
  const source = createVworldSource({ config: { origin: 'https://waytrace.test', vworld: { apiKey: key } }, downloadImpl: async url => {
    calls.push(url.pathname)
    let body
    if (url.hostname === 'map.vworld.kr') body = Buffer.from("var vworldIsValid = 'true';")
    else if (url.pathname.endsWith('TG9ENA.json')) body = Buffer.from(JSON.stringify({ root: { children: [{ boundingVolume: region([126, 37, 128, 38]), content: { uri: root } }] } }))
    else if (url.pathname.endsWith('tileset.json')) body = Buffer.from(JSON.stringify({ root: { boundingVolume: region([126.99, 37.49, 127.01, 37.51]), content: { uri: 'near.b3dm' } } }))
    else body = Buffer.from('b3dm cached model')
    return { status: 200, headers: { 'cache-control': 'max-age=3600' }, body }
  } })
  source.warm([127, 37.5], 15); await source.drain()
  const before = calls.length, result = await source.get(model)
  assert.equal(result.cache, 'HIT'); assert.equal(calls.length, before); assert.ok(source.stats().preload.assets > 0)
  assert.equal((await source.regions([126.99, 37.49, 127.01, 37.51], 11.5, [127, 37.5])).length, 1)
  source.close()
})

test('models start downloading before unrelated metadata finishes; the combined background pool remains bounded', async () => {
  let release, modelStarted
  const blocked = new Promise(resolve => { release = resolve }), firstModel = new Promise(resolve => { modelStarted = resolve })
  let active = 0, peak = 0
  const loader = createVworldPreloader({ regions: async () => [{ path: 'TG9ENA/test/root.json' }], get: async path => {
    active++; peak = Math.max(peak, active)
    try {
      if (path.endsWith('slow.json')) await blocked
      if (path.endsWith('.b3dm')) modelStarted()
      const json = { root: { children: [{ content: { uri: 'slow.json' } }, { content: { uri: 'ready.b3dm' } }] } }
      return { body: Buffer.from(path.endsWith('root.json') ? JSON.stringify(json) : path.endsWith('.json') ? '{"root":{}}' : 'b3dm model') }
    } finally { active-- }
  } })
  loader.warm([127, 37.5], 15)
  try { await Promise.race([firstModel, new Promise((_, reject) => setTimeout(() => reject(new Error('Model waited for all metadata')), 200))]) }
  finally { release(); await loader.drain(); loader.close() }
  assert.ok(peak <= 2)
})

test('viewport bounds include buildings beyond the old centre-only radius without a whole-city crawl', async () => {
  const calls = []
  const loader = createVworldPreloader({ regions: async bounds => { assert.ok(bounds[2] >= 127.02); return [{ path: 'TG9ENA/test/root.json' }] }, get: async path => {
    calls.push(path)
    return { body: Buffer.from(path.endsWith('.json') ? JSON.stringify({ root: { children: [{ boundingVolume: region([127.015, 37.499, 127.02, 37.501]), content: { uri: 'edge.b3dm' } }] } }) : 'b3dm model') }
  } })
  assert.equal(loader.warm([127, 37.5], 18, [126.99, 37.49, 127.025, 37.51]), 1)
  await loader.drain(); loader.close()
  assert.ok(calls.includes('TG9ENA/test/edge.b3dm'))
})

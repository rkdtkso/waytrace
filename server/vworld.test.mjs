import test from 'node:test'
import assert from 'node:assert/strict'
import { createVworldSource, normalizeVworldJson, normalizeVworldCatalog, selectVworldRegions, validVworldPath, vworldRegionIndex } from './vworld.mjs'

const key = '00000000-0000-4000-8000-000000000001'
const radians = n => n * Math.PI / 180
const path = 'TG9ENA/Seoul/Seocho-gu/tileset.json'
const catalog = { root: { children: [{ boundingVolume: { region: [126.9, 37.4, 127.1, 37.6, 0, 200].map((n, i) => i < 4 ? radians(n) : n) }, content: { uri: path } }] } }

test('only provider-relative model paths and supported assets are accepted', () => {
  for (const value of [path, 'TG9ENA/Seoul/Seocho-gu/$S_1_9_from_tileset.json', 'TG9ENA/Seoul/model.b3dm']) assert.equal(validVworldPath(value), true)
  for (const value of ['https://other.test/a.json', '../a.json', 'TG9ENA/../../a.json', 'TG9ENA/%2e%2e/a.json', 'TG9ENA/a\\b.json', 'TG9ENA/a.json?url=http://other', 'TG9ENA/a.exe']) assert.equal(validVworldPath(value), false)
})

test('legacy BOM/version metadata is normalized without changing geometry; regions follow real bounds', () => {
  const normalized = normalizeVworldJson(Buffer.from('\uFEFF'+JSON.stringify({ asset: { version: '0.0' }, ...catalog })))
  assert.equal(normalized.asset.version, '1.0')
  assert.deepEqual(normalized.root.children[0].boundingVolume, catalog.root.children[0].boundingVolume)
  assert.deepEqual(normalized.root.children[0].content, catalog.root.children[0].content)
  assert.ok(Math.abs(normalized.root.children[0].mbs[0] - 127) < 1e-10)
  const regions = vworldRegionIndex(normalized)
  assert.equal(regions.length, 1)
  assert.equal(selectVworldRegions(regions, [126.95, 37.45, 127, 37.55], 15).length, 1)
  assert.deepEqual(selectVworldRegions(regions, [129, 35, 130, 36], 15), [])
  assert.deepEqual(selectVworldRegions(regions, [126, 36, 128, 38], 6), [])
  assert.throws(() => selectVworldRegions(regions, [NaN, 37, 127, 38], 15), { status: 400 })
  const ranked = selectVworldRegions([{ path: 'neighbour', bounds: [126.99, 37.49, 127.01, 37.499] }, { path: 'containing', bounds: [126.9, 37.4, 127.5, 37.9] }], [126.99, 37.49, 127.01, 37.51], 16)
  assert.equal(ranked[0].path, 'containing')
})

test('configured 3D relay uses the Korean CDN directly without a browser SDK dependency', async () => {
  const calls = [], model = Buffer.from('b3dm original provider bytes')
  const source = createVworldSource({ config: { origin: 'https://waytrace.test', vworld: { apiKey: key, sourceAddress: '192.0.2.10' } }, downloadImpl: async (url, options) => {
    calls.push({ url, options })
    return { status: 200, headers: {}, body: url.hostname === 'map.vworld.kr' ? Buffer.from("var vworldIsValid = 'true';") : url.pathname.endsWith('TG9ENA.json') ? Buffer.from(JSON.stringify(catalog)) : model }
  } })
  assert.equal(source.enabled, true)
  assert.equal((await source.regions([126.95, 37.45, 127, 37.55], 15)).length, 1)
  const results = await Promise.all([source.get('TG9ENA/Seoul/model.b3dm'), source.get('TG9ENA/Seoul/model.b3dm')])
  assert.equal(calls.length, 2); assert.ok(results.every(result => result.body.equals(model)))
  assert.ok(calls.every(call => call.options.localAddress === '192.0.2.10' && call.options.origin === 'https://waytrace.test'))
  assert.ok(calls.every(call => call.url.hostname === 'cdn.vworld.kr' && call.url.pathname.startsWith('/TDServer/services/map4/') && !call.url.href.includes(key)))
})

test('world catalog exposes every region under a safe global bound, including cached legacy metadata', async () => {
  const nested = { asset: { version: '0.0' }, root: { boundingVolume: { region: [-1, -1.3, 2.8, .9, -300, 1000] }, children: [{ children: catalog.root.children }] } }
  const normalized = normalizeVworldCatalog(normalizeVworldJson(Buffer.from(JSON.stringify(nested))))
  assert.deepEqual(normalized.root.boundingVolume, { sphere: [0, 0, 0, 6400000] })
  assert.equal(normalized.root.children.length, 1)
  assert.deepEqual(normalized.root.children[0].boundingVolume, catalog.root.children[0].boundingVolume)
  assert.equal(normalized.root.children[0].content.uri, path)
  assert.ok(normalized.root.children[0].geometricError >= 1024)
  let downloads = 0
  const source = createVworldSource({ config: { origin: 'https://waytrace.test', vworld: { apiKey: key } }, downloadImpl: async url => {
    downloads++
    return { status: 200, headers: { 'cache-control': 'max-age=3600' }, body: Buffer.from(url.hostname === 'map.vworld.kr' ? "var vworldIsValid = 'true';" : JSON.stringify(nested)) }
  } })
  try {
    assert.equal((await source.regions([126.9, 37.4, 127.1, 37.6], 15)).length, 1)
    const first = await source.get('TG9ENA.json'), second = await source.get('TG9ENA.json')
    assert.equal(downloads, 1)
    assert.equal(first.cache, 'HIT'); assert.equal(second.etag, first.etag)
    assert.deepEqual(JSON.parse(second.body).root.children, normalized.root.children)
  } finally { source.close() }
})

test('invalid keys, upstream failures and bad bounds fail without exposing credentials', async () => {
  assert.equal(createVworldSource({ config: {} }).enabled, false)
  const source = createVworldSource({ config: { origin: 'https://waytrace.test', vworld: { apiKey: key } }, downloadImpl: async () => { throw new Error('request failed '+key) } })
  await assert.rejects(source.get('TG9ENA/a.b3dm'), error => error.status === 502 && !error.message.includes(key))
  await assert.rejects(source.regions([180, 0, 0, 20], 15), { status: 400 })
})

test('background cache work reserves connections for visible models', async () => {
  const started = []
  let release
  const gate = new Promise(resolve => { release = resolve })
  const source = createVworldSource({ config: { origin: 'https://waytrace.test', vworld: { apiKey: key } }, downloadImpl: async url => {
    started.push(url.pathname)
    if (url.pathname.includes('warm-')) await gate
    return { status: 200, headers: { 'cache-control': 'max-age=60' }, body: Buffer.from('b3dm cached model') }
  } })
  const warm = Array.from({ length: 4 }, (_, i) => source.get(`TG9ENA/warm-${i}.b3dm`, 'warm'))
  try {
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(started.length, 2)
    const foreground = await source.get('TG9ENA/visible.b3dm')
    assert.equal(foreground.cache, 'MISS')
    assert.equal(started.filter(path => path.includes('warm-')).length, 2)
  } finally { release(); await Promise.allSettled(warm); source.close() }
})

test('national collector can use six background connections and preserve foreground capacity',async()=>{
 const started=[];let release;const gate=new Promise(r=>{release=r})
 const source=createVworldSource({config:{vworld:{apiKey:key}},warmConcurrency:6,downloadImpl:async url=>{started.push(url.pathname);if(url.pathname.includes('warm-'))await gate;return{status:200,headers:{'cache-control':'max-age=60'},body:Buffer.from('b3dm original')}}})
 const jobs=Array.from({length:8},(_,i)=>source.get(`TG9ENA/warm-${i}.b3dm`,'warm'))
 try{await new Promise(r=>setImmediate(r));assert.equal(started.length,6);await source.get('TG9ENA/visible.b3dm');assert.equal(started.length,7)}finally{release();await Promise.all(jobs);source.close()}
})

test('large collector pool retains its own cap and reserves foreground slots',async()=>{
 let active=0,peak=0,release;const gate=new Promise(r=>{release=r})
 const source=createVworldSource({config:{vworld:{apiKey:key}},warmConcurrency:36,connectionLimit:38,downloadImpl:async url=>{peak=Math.max(peak,++active);if(url.pathname.includes('warm'))await gate;active--;return{status:200,headers:{'cache-control':'max-age=60'},body:Buffer.from('b3dm pixels')}}})
 const jobs=Array.from({length:40},(_,i)=>source.get(`TG9ENA/warm-${i}.b3dm`,'warm'))
 try{await new Promise(r=>setImmediate(r));assert.equal(peak,36);await source.get('TG9ENA/foreground.b3dm');assert.equal(peak,37)}finally{release();await Promise.all(jobs);source.close()}
 assert.throws(()=>createVworldSource({config:{},warmConcurrency:40,connectionLimit:40}))
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createVworldSource } from './vworld.mjs'
import { vworldImageryCoverage } from './vworld-services.mjs'
import { createMapTileCache, mapTilePlan } from './map-tiles.mjs'
import { createApiServer } from './app.mjs'
import { TimelineStore } from './store.mjs'
import { createSession, COOKIE } from './auth.mjs'

const key = '00000000-0000-4000-8000-000000000001'
const config = { origin: 'https://waytrace.test', enrichment: false, codex: false, vworld: { apiKey: key, sourceAddress: '192.0.2.9', search: true, imagery: true } }
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
const point = { x: '127.0018', y: '37.5043' }, item = { id: 'public-place', title: '반포 아파트', address: { road: '서울 서초구 반포대로 275' }, point }
const tileAt = (lng, lat, z = 17) => ({ z, x: Math.floor((lng + 180) / 360 * 2 ** z), y: Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z) })
const tile = tileAt(127.0018, 37.5043)
const json = result => ({ status: 200, headers: {}, body: Buffer.from(JSON.stringify({ response: { status: 'OK', result } })) })

test('WMTS HTTP-200 FileNotFound exceptions are missing imagery; auth and quota exceptions remain retryable',async t=>{
  for(const code of ['FileNotFound','InvalidKey','AccessDenied','NoApplicableCode','QuotaExceeded']){
    const source=createVworldSource({config,archive:null,downloadImpl:async()=>({status:200,headers:{'content-type':'application/xml;charset=UTF-8'},body:Buffer.from(`<?xml version="1.0"?><ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/1.1"><ows:Exception locator="" exceptionCode='${code}'><ows:ExceptionText>provider detail ${key}</ows:ExceptionText></ows:Exception></ows:ExceptionReport>`)})})
    try{await assert.rejects(source.imagery(tile.z,tile.x,tile.y),error=>error.status===(code==='FileNotFound'?404:502)&&!error.message.includes(key))}finally{source.close()}
  }
})

test('place search uses private Korean transport, coalesces requests and excludes unsafe/missing points', async () => {
  const calls = []
  const source = createVworldSource({ config, downloadImpl: async (url, options) => {
    calls.push({ url, options }); return json({ items: [item, item, { ...item, point: { x: '', y: '' } }, { ...item, point: { x: '999', y: '37' } }] })
  } })
  const results = await Promise.all([source.search('반포 아파트'), source.search('반포 아파트')])
  assert.equal(calls.length, 1); assert.equal(results[0].length, 1)
  assert.deepEqual(results[0][0].coordinate, [127.0018, 37.5043]); assert.equal(results[0][0].address, item.address.road)
  assert.equal(calls[0].url.hostname, 'api.vworld.kr'); assert.equal(calls[0].url.searchParams.get('key'), key)
  assert.equal(calls[0].options.localAddress, config.vworld.sourceAddress); assert.equal(calls[0].options.origin, config.origin)
  assert.ok(calls[0].options.signal instanceof AbortSignal)
  assert.ok(!JSON.stringify(results).includes(key))
  await source.search('반포 아파트'); assert.equal(calls.length, 1)
  for (const query of ['', 'a', 'x'.repeat(121), '\u0000서울']) await assert.rejects(source.search(query), { status: 400 })
})

test('road and parcel addresses use the geocoder and tolerate a failed place service', async () => {
  const requests = []
  const source = createVworldSource({ config, downloadImpl: async url => {
    requests.push(url)
    if (url.pathname.endsWith('/search')) throw new Error('upstream '+key)
    return json({ point })
  } })
  assert.equal((await source.search('서울 서초구 반포대로 275')).length, 1)
  assert.equal((await source.search('서울 서초구 반포동 18-1')).length, 1)
  assert.deepEqual(requests.filter(url => url.pathname.endsWith('/address')).map(url => url.searchParams.get('type')), ['road', 'parcel'])
  await assert.rejects(source.search('서울역'), error => error.status === 502 && !error.message.includes(key))
  const disabled = createVworldSource({ config: { ...config, vworld: { apiKey: key } } })
  await assert.rejects(disabled.search('서울역'), { status: 503 })
})

test('VWorld imagery has a separate cache and stores no credential-bearing URLs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-vworld-imagery-')); t.after(() => rm(dir, { recursive: true, force: true }))
  const requests = []
  const source = createVworldSource({ config, downloadImpl: async url => {
    requests.push(url); return { status: 200, body: jpeg, headers: { 'content-type': 'image/jpeg', 'cache-control': 'max-age=3600', etag: 'public-tile' } }
  } })
  const cache = createMapTileCache({ directory: dir, vworldFetch: source.imagery, fetchImpl: async () => new Response(jpeg, { headers: { 'cache-control': 'max-age=3600' } }) }); t.after(() => cache.close())
  assert.equal((await cache.get({ provider: 'vworld', ...tile })).cache, 'MISS')
  assert.equal((await cache.get({ provider: 'vworld', ...tile })).cache, 'HIT')
  assert.equal((await cache.get({ provider: 'imagery', ...tile })).cache, 'MISS')
  assert.equal(requests.length, 1); assert.match(requests[0].pathname, /\/Satellite\/17\//)
  for (const file of await readdir(dir)) assert.ok(!file.includes(key) && !(await readFile(join(dir, file))).includes(Buffer.from(key)))
  assert.equal(vworldImageryCoverage(...Object.values(tile)), true)
  const abroad = tileAt(-0.12, 51.5)
  assert.equal(vworldImageryCoverage(abroad.z, abroad.x, abroad.y), false)
  assert.equal(vworldImageryCoverage(5, 27, 11), false)
  const plan = mapTilePlan([127, 37.5], 15, 'vworld')
  assert.ok(plan.some(tile => tile.provider === 'vworld')); assert.ok(plan.every(tile => tile.provider !== 'imagery'))
})

test('HTTP search/imagery require login and imagery failures fall back to Esri', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-vworld-services-')), store = new TimelineStore(join(dir, 'test.db'))
  let imageFailure = false, calls = 0
  const server = createApiServer({ config: { ...config, mapTileCache: { preload: false } }, store, verify: () => true,
    fetchImpl: async () => new Response(jpeg, { headers: { 'cache-control': 'max-age=60' } }),
    vworldDownload: async url => {
      calls++
      if (url.pathname.includes('/wmts/')) return { status: imageFailure ? 503 : 200, body: jpeg, headers: { 'cache-control': 'no-store' } }
      return json({ items: [item] })
    },
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close(); await rm(dir, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`, headers = { Cookie: `${COOKIE}=${createSession(store)}` }
  const path = `/api/map/tiles/vworld/${tile.z}/${tile.x}/${tile.y}`
  assert.equal((await fetch(base + '/api/map/search?q=서울역')).status, 401)
  assert.equal((await fetch(base + path)).status, 401); assert.equal(calls, 0)
  assert.deepEqual(await (await fetch(base + '/api/map/vworld/config', { headers })).json(), { enabled: true, search: true, imagery: true })
  const places = await (await fetch(base + '/api/map/search?q=반포', { headers })).json()
  assert.equal(places.places.length, 1); assert.ok(!JSON.stringify(places).includes(key))
  assert.equal((await fetch(base + '/api/map/search?q=x', { headers })).status, 400)
  assert.equal((await fetch(base + path, { headers })).headers.get('x-waytrace-imagery-source'), 'vworld')
  imageFailure = true
  const fallback = await fetch(base + path, { headers })
  assert.equal(fallback.status, 200); assert.equal(fallback.headers.get('x-waytrace-imagery-source'), 'esri')
  assert.ok(Number(fallback.headers.get('cache-control').match(/max-age=(\d+)/)[1]) <= 60)
  assert.equal((await fetch(base + path + '?vworldOnly=1', { headers })).status, 502)
  const abroad = tileAt(-0.12, 51.5), before = calls
  assert.equal((await fetch(`${base}/api/map/tiles/vworld/${abroad.z}/${abroad.x}/${abroad.y}`, { headers })).headers.get('x-waytrace-imagery-source'), 'esri')
  assert.equal(calls, before)
})

test('disabling Esri blocks direct tiles, fallback and speculative imagery requests', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-vworld-only-')), store = new TimelineStore(join(dir, 'test.db'))
  let esriCalls = 0, failure = true
  const server = createApiServer({ config: { ...config, mapTileCache: { esriEnabled: false } }, store, verify: () => true,
    fetchImpl: async url => { if (String(url).includes('World_Imagery')) esriCalls++; return new Response(jpeg, { headers: { 'cache-control': 'no-store' } }) },
    vworldDownload: async url => ({ status: failure ? 503 : 200, body: jpeg, headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } }),
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); store.close(); await rm(dir, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`, headers = { Cookie: `${COOKIE}=${createSession(store)}` }
  const path = `/api/map/tiles/vworld/${tile.z}/${tile.x}/${tile.y}`
  assert.equal((await fetch(base + path, { headers })).status, 502)
  assert.equal((await fetch(base + path.replace('/vworld/', '/imagery/'), { headers })).status, 503)
  const abroad = tileAt(-0.12, 51.5)
  assert.equal((await fetch(`${base}/api/map/tiles/vworld/${abroad.z}/${abroad.x}/${abroad.y}`, { headers })).status, 404)
  failure = false
  const image = await fetch(base + path + '?vworldOnly=1', { headers })
  assert.equal(image.status, 200); assert.equal(image.headers.get('x-waytrace-imagery-source'), 'vworld')
  const planned = await fetch(base + '/api/map/preload', { method: 'POST', headers: { ...headers, Origin: config.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ center: [127.0018, 37.5043], zoom: 16, imagerySource: 'esri' }) })
  assert.equal(planned.status, 202)
  const plan = await planned.json()
  assert.ok(plan.tiles.some(url => url.includes('/vworld/') && url.endsWith('?vworldOnly=1')))
  assert.ok(plan.tiles.every(url => !url.includes('/imagery/')))
  assert.equal(esriCalls, 0)
})

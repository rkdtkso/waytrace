import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createKoreaMask, nextKoreaTile, koreaModelLinks } from './korea-precache-plan.mjs'
import { KoreaPrecacheStore } from './korea-precache-store.mjs'
import { createMapActivity, mapRecentlyActive } from './map-activity.mjs'
import { runKoreaPrecache, cachePauseReason, vworldRouteReady } from './precache-korea.mjs'
import { createApiServer } from './app.mjs'
import { TimelineStore } from './store.mjs'
import { COOKIE, createSession } from './auth.mjs'
import { DatabaseSync } from 'node:sqlite'
import { ArchiveCatalog } from './archive-store.mjs'

const GiB = 1024 ** 3
const square = (a, b, c, d) => [[a,b],[c,b],[c,d],[a,d],[a,b]]
const geometry = rings => ({ features: [{ geometry: { type: 'Polygon', coordinates: rings } }] })
const area = [126, 33, 130, 39].map(n => n * Math.PI / 180)

test('a large live archive backlog pauses requests before scanning, then collection resumes',async t=>{
 const config=await parallelFixture(t),mock=services([]),controller=new AbortController()
 config.mapArchive={enabled:true,directory:join(config.koreaPrecache.directory,'archive'),remote:'fixture:maps'}
 const catalog=new ArchiveCatalog(join(config.mapArchive.directory,'catalog.db'));t.after(()=>catalog.close())
 const key='a'.repeat(64),tag='"'+'b'.repeat(64)+'"';catalog.note('models',key,tag,'',21e9)
 let scans=0,requests=0;mock.cacheDiskBytes=async()=>{scans++;return 0}
 mock.tiles.get=async()=>{requests++;controller.abort();return{body:Buffer.from('pixels'),cache:'HIT',cacheable:true,expires:Date.now()+60000}}
 const timer=setTimeout(()=>controller.abort(),15000),running=runKoreaPrecache(config,{signal:controller.signal,services:mock})
 try{
  let status
  for(let i=0;i<200;i++){try{status=JSON.parse(await readFile(join(config.koreaPrecache.directory,'status.json')));break}catch{await new Promise(r=>setTimeout(r,10))}}
  assert.equal(status.archiveBacklog.paused,true);assert.equal(status.lanes.satellite.state,'archive-first');assert.equal(scans,0);assert.equal(requests,0)
  catalog.note('models',key,tag,'',14e9)
  await running
  assert.equal(requests,1);assert.equal(scans,2)
 }finally{controller.abort();await running;clearTimeout(timer)}
})

test('upload mode shares one raw and staging budget instead of enforcing hot-cache partitions',async t=>{
 const config=await parallelFixture(t),mock=services([]),controller=new AbortController()
 config.mapTileCache.maxBytes=1024**2;config.vworld.cache.maxBytes=1024**2
 config.mapArchive={enabled:true,directory:join(config.koreaPrecache.directory,'archive'),remote:'fixture:maps',uploadSpool:{maxBytes:60*1024**3}}
 mock.cacheDiskBytes=async()=>100*1024**2
 let requests=0
 mock.tiles.get=async()=>{requests++;controller.abort();return{body:Buffer.from('pixels'),cache:'HIT',cacheable:true,expires:Date.now()+60000}}
 const timer=setTimeout(()=>controller.abort(),3000)
 try{await runKoreaPrecache(config,{signal:controller.signal,services:mock})}finally{clearTimeout(timer)}
 assert.equal(requests,1)
 const status=JSON.parse(await readFile(join(config.koreaPrecache.directory,'status.json')))
 assert.equal(status.cachePool.mode,'upload-spool');assert.equal(status.cachePool.maxBytes,60*1024**3)
})

async function parallelFixture(t,extra={}){
 const dir=await mkdtemp(join(tmpdir(),'waytrace-parallel-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 const config={databasePath:join(dir,'timeline.db'),koreaPrecache:{enabled:true,directory:join(dir,'worker'),minFreeBytes:0,requestDelayMs:0,...extra},mapTileCache:{maxBytes:GiB},vworld:{cache:{maxBytes:GiB}}}
 const store=new KoreaPrecacheStore(join(config.koreaPrecache.directory,'progress.db'));store.add([{path:'TG9ENA.json',kind:'metadata',priority:-1}]);store.finish('TG9ENA.json');store.set('satelliteCursor',{z:15,x:28064,y:12576});store.close()
 return config
}

test('raster slots refill before a slow head request finishes without advancing its checkpoint',async t=>{
 const config=await parallelFixture(t,{satelliteConcurrency:3}),mock=services([]),controller=new AbortController()
 let release,notify,count=0;const head=new Promise(r=>{release=r}),fourth=new Promise(r=>{notify=r})
 mock.tiles.get=async()=>{const index=count++;if(index===0)await head;else await new Promise(r=>setTimeout(r,5));if(index===3)notify();return{body:Buffer.from('pixels'),cache:'MISS',cacheable:true,expires:Date.now()+60000}}
 const run=runKoreaPrecache(config,{signal:controller.signal,services:mock})
 const timeout=setTimeout(()=>{controller.abort();release()},3000)
 try{await fourth;const db=new DatabaseSync(join(config.koreaPrecache.directory,'progress.db'),{readOnly:true});try{assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM state WHERE key='satelliteCursor'").get().value),{z:15,x:28064,y:12576})}finally{db.close()};assert.ok(count>3)}finally{controller.abort();release();await run;clearTimeout(timeout)}
})

test('downloads continue while the periodic cache inventory is still scanning',async t=>{
 const config=await parallelFixture(t),mock=services([]),controller=new AbortController()
 let clock=0,scans=0,downloads=0,release
 const slow=new Promise(resolve=>{release=resolve})
 mock.inventoryNow=()=>clock
 mock.cacheDiskBytes=async()=>{if(++scans>2)await slow;return 0}
 mock.tiles.get=async()=>{
  downloads++;clock=600000
  if(downloads===4)setImmediate(()=>{controller.abort();release()})
  return{body:Buffer.from('pixels'),cache:'MISS',cacheable:true,expires:Date.now()+60000}
 }
 const timer=setTimeout(()=>{controller.abort();release()},3000)
 try{await runKoreaPrecache(config,{signal:controller.signal,services:mock})}finally{clearTimeout(timer)}
 assert.equal(scans,4)
 assert.equal(downloads,4,'The fourth download must finish before the scan is released')
 const status=JSON.parse(await readFile(join(config.koreaPrecache.directory,'status.json')))
 assert.ok(status.cacheBytes.satellite>=Buffer.byteLength('pixels')+8192)
 assert.equal(status.cacheInventory.scanning,false)
})

test('parallel raster commits only the successful prefix and retries an out-of-order failure',async t=>{
 const config=await parallelFixture(t,{satelliteConcurrency:3}),mock=services([]),calls=[]
 mock.tiles.get=async tile=>{const i=calls.push(tile)-1;await new Promise(r=>setTimeout(r,[30,5,1][i]));if(i===1)throw Error('temporary failure');return{body:Buffer.from('pixels'),cache:'MISS',cacheable:true,expires:Date.now()+60000}}
 await runKoreaPrecache(config,{maxSteps:3,services:mock})
 const mask=createKoreaMask(JSON.parse(await readFile(new URL('./data/korea-preload-boundary.geojson',import.meta.url)))),first=nextKoreaTile({z:15,x:28064,y:12576},mask)
 let store=new KoreaPrecacheStore(join(config.koreaPrecache.directory,'progress.db'))
 assert.equal(calls.length,3);assert.deepEqual(store.get('satelliteCursor'),first.cursor);assert.equal(store.get('counters').satellite,2);store.close()
 const retries=[],second=services([]);second.tiles.get=async tile=>{retries.push(tile);return{body:Buffer.from('pixels'),cache:'HIT',cacheable:true,expires:Date.now()+60000}}
 await runKoreaPrecache(config,{maxSteps:3,services:second});assert.deepEqual(retries[0],calls[1])
})

test('model batch claims distinct jobs and downloads them concurrently',async t=>{
 const config=await parallelFixture(t,{modelConcurrency:3}),store=new KoreaPrecacheStore(join(config.koreaPrecache.directory,'progress.db'))
 store.add(Array.from({length:3},(_,i)=>({path:`TG9ENA/test-${i}.b3dm`,kind:'model',priority:0})));store.close()
 const mock=services([]),seen=[];let active=0,peak=0
 mock.source.get=async path=>{seen.push(path);peak=Math.max(peak,++active);await new Promise(r=>setTimeout(r,20));active--;return{body:Buffer.from('b3dm'),cache:'MISS',cacheable:true,expires:Date.now()+60000}}
 mock.tiles.get=async()=>{await new Promise(r=>setTimeout(r,80));return{body:Buffer.from('pixels'),cache:'MISS',cacheable:true,expires:Date.now()+60000}}
 await runKoreaPrecache(config,{maxSteps:3,services:mock});assert.equal(peak,3);assert.equal(new Set(seen).size,3)
 const after=new KoreaPrecacheStore(join(config.koreaPrecache.directory,'progress.db'));try{assert.equal(after.counts().find(r=>r.kind==='model'&&r.status==='done').count,3)}finally{after.close()}
})

test('healthy model slots keep refilling while one model remains stuck',async t=>{
 const config=await parallelFixture(t,{modelConcurrency:2}),store=new KoreaPrecacheStore(join(config.koreaPrecache.directory,'progress.db'))
 store.add(Array.from({length:5},(_,i)=>({path:`TG9ENA/slot-${i}.b3dm`,kind:'model',priority:0})));store.close()
 const mock=services([]),controller=new AbortController();let release,healthy=0
 const stuck=new Promise(resolve=>{release=resolve})
 mock.source.get=async path=>{if(path.endsWith('slot-0.b3dm'))await stuck;else{healthy++;if(healthy===4)setImmediate(()=>{controller.abort();release()})}return{body:Buffer.from('b3dm'),cache:'MISS',cacheable:true,expires:Date.now()+60000}}
 const timer=setTimeout(()=>{controller.abort();release()},3000)
 try{await runKoreaPrecache(config,{signal:controller.signal,services:mock})}finally{clearTimeout(timer)}
 assert.equal(healthy,4)
})

test('request diagnostics survive restart and omit raw provider secrets',async t=>{
 const config=await parallelFixture(t),store=new KoreaPrecacheStore(join(config.koreaPrecache.directory,'progress.db'))
 store.add([{path:'TG9ENA/bad.b3dm',kind:'model',priority:0}]);store.close()
 const mock=services([]),controller=new AbortController()
 mock.source.get=async()=>{setImmediate(()=>controller.abort());throw Object.assign(new Error('https://provider/?key=private-fixture-secret'),{status:502,upstream:{stage:'http',status:503}})}
 mock.tiles.get=async()=>{await new Promise(r=>setTimeout(r,20));return{body:Buffer.from('pixels'),cache:'MISS',cacheable:true,expires:Date.now()+60000}}
 await runKoreaPrecache(config,{signal:controller.signal,services:mock})
 const after=new KoreaPrecacheStore(join(config.koreaPrecache.directory,'progress.db'))
 try{const [event]=after.recentErrors();assert.equal(event.upstreamStatus,503);assert.equal(event.kind,'model');assert.equal(event.target,'TG9ENA/bad.b3dm');assert.equal(event.attempt,1);assert.ok(event.retryAt);assert.equal(JSON.stringify(event).includes('private-fixture-secret'),false)}finally{after.close()}
 const status=JSON.parse(await readFile(join(config.koreaPrecache.directory,'status.json')))
 assert.equal(status.recentErrors[0].upstreamStatus,503)
})

test('a raster failure does not pause healthy model downloads',async t=>{
 const config=await parallelFixture(t),store=new KoreaPrecacheStore(join(config.koreaPrecache.directory,'progress.db'));store.add(Array.from({length:3},(_,i)=>({path:`TG9ENA/healthy-${i}.b3dm`,kind:'model',priority:0})));store.close()
 const mock=services([]),controller=new AbortController();let downloaded=0
 mock.tiles.get=async()=>{throw Error('imagery temporarily offline')}
 mock.source.get=async()=>{await new Promise(r=>setTimeout(r,5));downloaded++;if(downloaded===3)setImmediate(()=>controller.abort());return{body:Buffer.from('b3dm'),cache:'MISS',cacheable:true,expires:Date.now()+60000}}
 const timer=setTimeout(()=>controller.abort(),3000)
 try{await runKoreaPrecache(config,{signal:controller.signal,services:mock})}finally{clearTimeout(timer)}
 assert.equal(downloaded,3)
})

test('stopping a parallel batch retains its cursor when unfinished requests resolve after close',async t=>{
 const config=await parallelFixture(t,{satelliteConcurrency:3}),mock=services([]),controller=new AbortController()
 mock.tiles.get=async()=>{controller.abort();return{body:Buffer.from('pixels'),cache:'MISS',cacheable:true,expires:Date.now()+60000}}
 await runKoreaPrecache(config,{signal:controller.signal,services:mock})
 const store=new KoreaPrecacheStore(join(config.koreaPrecache.directory,'progress.db'));try{assert.deepEqual(store.get('satelliteCursor'),{z:15,x:28064,y:12576})}finally{store.close()}
})

test('land mask handles islands, coastline crossings and holes without downloading the surrounding sea', () => {
  const island = createKoreaMask(geometry([square(2,2,3,3)]), 0)
  assert.equal(island([0,0,10,10]), true)
  assert.equal(island([3.5,0,5,4]), false)
  const hole = createKoreaMask(geometry([square(0,0,10,10), square(4,4,8,8)]), 0)
  assert.equal(hole([5,5,6,6]), false)
  assert.equal(hole([3,5,5,6]), true)
})

test('the national mask covers Seoul, Busan, Jeju and Dokdo and excludes Japan and Pyongyang', async () => {
  const mask = createKoreaMask(JSON.parse(await readFile(new URL('./data/korea-preload-boundary.geojson', import.meta.url))))
  for (const [x,y] of [[127.0255,37.6385],[129.0756,35.1796],[126.5312,33.4996],[131.865,37.241]]) assert.ok(mask([x-.001,y-.001,x+.001,y+.001]))
  for (const [x,y] of [[135.77,35.01],[139.7,35.7],[125.75,39.03]]) assert.equal(mask([x-.001,y-.001,x+.001,y+.001]), false)
})

test('raster traversal resumes its exact cursor and keeps all requested zoom levels', () => {
  const options = { minZoom: 6, maxZoom: 8, bounds: [127,37,127.01,37.01] }, seen = new Set(), levels = new Set()
  let cursor = null
  for (;;) {
    const next = nextKoreaTile(cursor, () => true, options)
    if (!next) break
    const key = `${next.tile.z}/${next.tile.x}/${next.tile.y}`
    assert.ok(!seen.has(key)); seen.add(key); levels.add(next.tile.z)
    cursor = JSON.parse(JSON.stringify(next.cursor))
  }
  assert.deepEqual([...levels], [6,7,8])
  assert.equal(nextKoreaTile(null, () => false, options), null)
})

test('3D discovery includes nested relative models but excludes foreign regions and external URLs', () => {
  const children = [
    { boundingVolume: { region: area }, content: { uri: 'B_0_1.b3dm' } },
    { boundingVolume: { region: area }, content: { uri: '$S_nested.json' } },
    { content: { uri: 'https://untrusted.test/a.b3dm' } },
    { content: { uri: '../../../../outside.b3dm' } },
    { boundingVolume: { region: [139,35,140,36].map(n=>n*Math.PI/180) }, content: { uri: 'foreign.b3dm' } },
  ]
  const links = koreaModelLinks({ root: { children } }, 'TG9ENA/Seoul/tileset.json')
  assert.deepEqual(links.map(link=>link.path), ['TG9ENA/Seoul/B_0_1.b3dm','TG9ENA/Seoul/$S_nested.json'])
  assert.deepEqual(links.map(link=>link.kind), ['model','metadata'])
})

test('model jobs deduplicate, recover interrupted work and respect retry timing after restart', async t => {
  const dir = await mkdtemp(join(tmpdir(),'waytrace-korea-state-')); t.after(()=>rm(dir,{recursive:true,force:true}))
  const path = join(dir,'progress.db'), job = { path:'TG9ENA/Seoul/a.b3dm', kind:'model', priority:0 }
  const first = new KoreaPrecacheStore(path); first.add([job,job]); assert.equal(first.counts()[0].count,1)
  assert.equal(first.next(true,1000).path,job.path); first.set('satelliteCursor',{z:12,x:34,y:56}); first.close()
  const resumed = new KoreaPrecacheStore(path); t.after(()=>resumed.close())
  assert.deepEqual(resumed.get('satelliteCursor'),{z:12,x:34,y:56}); assert.equal(resumed.next(true,1000).path,job.path)
  resumed.retry(job.path,1000); assert.equal(resumed.next(true,2000),undefined)
  assert.equal(resumed.next(true,61001).path,job.path); resumed.finish(job.path); assert.equal(resumed.next(true,70000),undefined)
  assert.equal((await stat(path)).mode&0o777,0o600)
})

test('the worker yields to map activity, disk reserve, cache budget and unavailable routes', () => {
  const base={used:0,limit:15*GiB,freeBytes:70*GiB,minFreeBytes:15*GiB,active:false,now:1000}
  assert.equal(cachePauseReason(base),null)
  assert.equal(cachePauseReason({...base,used:15*GiB}), 'cache-budget')
  assert.equal(cachePauseReason({...base,freeBytes:14*GiB}), 'disk-reserve')
  assert.equal(cachePauseReason({...base,active:true}), 'waiting-for-map')
  assert.equal(cachePauseReason({...base,retryAt:2000}), 'network-wait')
  assert.equal(cachePauseReason({...base,hasRoute:false}), 'network-wait')
})

test('route readiness respects direct bindings and bypasses them for a configured proxy', () => {
  const interfaces = { test: [{ address: '192.0.2.1' }], empty: undefined }
  assert.equal(vworldRouteReady({}, interfaces), true)
  assert.equal(vworldRouteReady({ sourceAddress: '192.0.2.1' }, interfaces), true)
  assert.equal(vworldRouteReady({ sourceAddress: '192.0.2.2' }, interfaces), false)
  assert.equal(vworldRouteReady({ sourceAddress: '192.0.2.2', proxyUrl: '   ' }, interfaces), false)
  assert.equal(vworldRouteReady({ sourceAddress: '192.0.2.2', proxyUrl: 'socks5h://proxy.test:1080' }, interfaces), true)
})

function services(calls) {
  const result=body=>({body:Buffer.from(body),cache:'MISS',cacheable:true,expires:Date.now()+3600000})
  return {
    source:{imageryEnabled:true,close(){},async drain(){},async get(path){calls.push(path);return result(path.endsWith('.json')?JSON.stringify({root:{boundingVolume:{region:area},content:{uri:'TG9ENA/a.b3dm'}}}):'b3dm model')}},
    tiles:{close(){},async drain(){},async get(tile){calls.push(`${tile.provider}/${tile.z}/${tile.x}/${tile.y}`);return result('pixels')}},
    ground:{close(){},version:'test'},
  }
}
test('the worker prepares both sources without opening timeline records and resumes after stopping', async t => {
  const dir=await mkdtemp(join(tmpdir(),'waytrace-korea-run-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const config={databasePath:join(dir,'timeline.db'),koreaPrecache:{enabled:true,directory:join(dir,'worker'),minFreeBytes:0},mapTileCache:{maxBytes:GiB},vworld:{sourceAddress:'192.0.2.2',proxyUrl:'socks5h://proxy.test:1080',cache:{maxBytes:GiB}}}
  const first=[];await runKoreaPrecache(config,{maxSteps:4,services:services(first)})
  assert.ok(first.some(p=>p.startsWith('vworld/')));assert.ok(first.includes('TG9ENA.json'))
  assert.ok(first.includes('TG9ENA/a.b3dm'))
  const before=JSON.parse(await readFile(join(dir,'worker/status.json')))
  const second=[];await runKoreaPrecache(config,{maxSteps:2,services:services(second)})
  assert.ok(!second.includes('TG9ENA.json'))
  const after=JSON.parse(await readFile(join(dir,'worker/status.json')))
  assert.ok(after.counters.satellite>before.counters.satellite);assert.notDeepEqual(after.cursor,before.cursor)
  await assert.rejects(stat(config.databasePath),{code:'ENOENT'})
})

test('missing satellite tile is recorded and traversal resumes at the next valid tile', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'waytrace-korea-missing-')); t.after(() => rm(dir, { recursive: true, force: true }))
  const worker = join(dir, 'worker'), db = join(worker, 'progress.db')
  const config = { databasePath: join(dir, 'timeline.db'), koreaPrecache: { enabled: true, directory: worker, minFreeBytes: 0 }, mapTileCache: { maxBytes: GiB }, vworld: { cache: { maxBytes: GiB } } }
  const mask = createKoreaMask(JSON.parse(await readFile(new URL('./data/korea-preload-boundary.geojson', import.meta.url))))
  const start = { z: 15, x: 28064, y: 12576 }, missing = nextKoreaTile(start, mask), next = nextKoreaTile(missing.cursor, mask)
  assert.deepEqual(missing.tile, { provider: 'vworld', ...start }); assert.ok(next)
  await mkdir(worker, { recursive: true })
  const initial = new KoreaPrecacheStore(db); initial.set('satelliteCursor', start); initial.close()
  const calls = []
  async function runTile(expectMissing) {
    const controller = new AbortController(), mock = services([])
    let timer
    mock.source.get = async () => ({ body: Buffer.from('{"root":{}}'), cache: 'MISS', cacheable: true, expires: Date.now() + 60000 })
    mock.tiles.get = async tile => {
      assert.equal(tile.provider, 'vworld'); calls.push(tile)
      timer = setTimeout(() => controller.abort(), 30)
      if (expectMissing) throw Object.assign(new Error('service area unavailable'), { status: 404 })
      return { body: Buffer.from('pixels'), cache: 'MISS', cacheable: true, expires: Date.now() + 60000 }
    }
    try { await runKoreaPrecache(config, { signal: controller.signal, services: mock }) }
    finally { clearTimeout(timer) }
  }
  await runTile(true)
  let store = new KoreaPrecacheStore(db)
  try {
    assert.deepEqual(store.get('satelliteCursor'), missing.cursor)
    assert.deepEqual(store.db.prepare('SELECT key FROM missing_tiles').all().map(row => row.key), ['vworld-15-28064-12576'])
    assert.equal(store.get('counters').missing, 1); assert.equal(store.get('counters').errors, 0)
  } finally { store.close() }
  await runTile(false)
  store = new KoreaPrecacheStore(db)
  try {
    assert.deepEqual(calls, [missing.tile, next.tile]); assert.deepEqual(store.get('satelliteCursor'), next.cursor)
    assert.equal(store.get('counters').satellite, 1); assert.equal(store.get('counters').missing, 1); assert.equal(store.get('counters').errors, 0)
    assert.deepEqual(store.db.prepare('SELECT key FROM missing_tiles').all().map(row => row.key), ['vworld-15-28064-12576'])
  } finally { store.close() }
  const status = JSON.parse(await readFile(join(worker, 'status.json')))
  assert.notEqual(status.lanes.satellite.state, 'complete')
})

test('proxy failures preserve the cursor and leave model jobs pending for retry', async t => {
  const dir=await mkdtemp(join(tmpdir(),'waytrace-korea-proxy-failure-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const config={databasePath:join(dir,'timeline.db'),koreaPrecache:{enabled:true,directory:join(dir,'worker'),minFreeBytes:0},mapTileCache:{maxBytes:GiB},vworld:{sourceAddress:'192.0.2.2',proxyUrl:'socks5h://proxy.test:1080',cache:{maxBytes:GiB}}}
  const mock=services([]), calls=[]
  let release
  const bothStarted=new Promise(resolve=>{release=resolve})
  const fail=async kind=>{calls.push(kind);if(calls.length===2)release();await bothStarted;throw Error('proxy unavailable')}
  mock.source.get=()=>fail('model')
  mock.tiles.get=()=>fail('satellite')
  await runKoreaPrecache(config,{maxSteps:2,services:mock})
  const status=JSON.parse(await readFile(join(dir,'worker/status.json')))
  assert.deepEqual(calls.sort(),['model','satellite'])
  assert.equal(status.counters.errors,2);assert.equal(status.counters.satellite,0);assert.equal(status.cursor,null)
  assert.equal(status.lanes.satellite.state,'network-wait');assert.equal(status.lanes.models.state,'network-wait')
  const store=new KoreaPrecacheStore(join(dir,'worker/progress.db'))
  try { assert.equal(store.get('counters').errors,2);assert.equal(store.get('satelliteCursor'),null);assert.equal(store.counts().find(row=>row.status==='pending').count,1);assert.equal(store.next(),undefined) } finally { store.close() }
})

test('a live map pauses national requests and a stop signal releases the worker', async t => {
  const dir=await mkdtemp(join(tmpdir(),'waytrace-korea-active-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const config={databasePath:join(dir,'timeline.db'),koreaPrecache:{enabled:true,directory:join(dir,'worker'),minFreeBytes:0},mapTileCache:{maxBytes:GiB},vworld:{cache:{maxBytes:GiB}}}
  const activity=createMapActivity(config.koreaPrecache.directory);activity.touch();await activity.drain()
  assert.equal(await mapRecentlyActive(config.koreaPrecache.directory),true)
  assert.equal(await mapRecentlyActive(config.koreaPrecache.directory,Date.now()+16000),false)
  const calls=[],controller=new AbortController(),timer=setTimeout(()=>controller.abort(),80)
  try{await runKoreaPrecache(config,{signal:controller.signal,services:services(calls)})}finally{clearTimeout(timer)}
  assert.deepEqual(calls,[])
})

test('only authenticated map requests signal foreground priority to the background worker', async t => {
  const dir=await mkdtemp(join(tmpdir(),'waytrace-korea-http-')),store=new TimelineStore(join(dir,'test.db'))
  const directory=join(dir,'worker')
  const server=createApiServer({store,verify:()=>true,config:{origin:'https://waytrace.test',enrichment:false,codex:false,koreaPrecache:{enabled:true,directory},mapTileCache:{preload:false}},fetchImpl:async()=>new Response(Buffer.from([255,216,255,217]),{headers:{'cache-control':'no-store'}})})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));store.close();await rm(dir,{recursive:true,force:true})})
  const url=`http://127.0.0.1:${server.address().port}/api/map/tiles/imagery/15/27944/12662`
  assert.equal((await fetch(url)).status,401);assert.equal(await mapRecentlyActive(directory),false)
  assert.equal((await fetch(url,{headers:{Cookie:`${COOKIE}=${createSession(store)}`}})).status,200)
  for(let i=0;i<20&&!await mapRecentlyActive(directory);i++)await new Promise(resolve=>setTimeout(resolve,10))
  assert.equal(await mapRecentlyActive(directory),true)
})

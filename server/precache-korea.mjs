import { readFile, writeFile, rename, mkdir, opendir, stat, statfs } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { networkInterfaces } from 'node:os'
import { createMapTileCache } from './map-tiles.mjs'
import { createVworldSource } from './vworld.mjs'
import { createMapArchive } from './map-archive.mjs'
import { createGroundTerrain } from './ground-terrain.mjs'
import { createKoreaMask, nextKoreaTile, koreaModelLinks } from './korea-precache-plan.mjs'
import { KoreaPrecacheStore } from './korea-precache-store.mjs'
import { mapRecentlyActive } from './map-activity.mjs'
import { createCacheInventory } from './cache-inventory.mjs'
import { archiveFirst, ARCHIVE_PAUSE_BYTES, ARCHIVE_RESUME_BYTES } from './archive-priority.mjs'

const MiB = 1024 ** 2, GiB = 1024 ** 3
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
export async function cacheDiskBytes(directory, { signal } = {}) {
  let bytes = 0
  try {
    const inspect = async names => Promise.all(names.map(async name => {
      try { const info = await stat(join(directory, name)); if (info.isFile()) bytes += info.blocks * 512 } catch {}
    }))
    let batch = []
    for await (const file of await opendir(directory)) {
      signal?.throwIfAborted()
      if (!file.isFile()) continue
      batch.push(file.name)
      if (batch.length === 16) { await inspect(batch); batch = [] }
    }
    await inspect(batch)
    signal?.throwIfAborted()
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  return bytes
}
export function precacheDirectory(config) { return config.koreaPrecache?.directory ?? join(dirname(config.databasePath), 'korea-precache') }
export function vworldRouteReady(vworld = {}, interfaces) {
  if (typeof vworld.proxyUrl === 'string' && vworld.proxyUrl.trim()) return true
  return !vworld.sourceAddress || Object.values(interfaces ?? networkInterfaces()).flat().some(info => info?.address === vworld.sourceAddress)
}
export function cachePauseReason({ used, limit, freeBytes, minFreeBytes, active, retryAt = 0, hasRoute = true, now = Date.now() }) {
  if (freeBytes < minFreeBytes) return 'disk-reserve'
  if (used >= limit - Math.max(128 * MiB, limit * .05)) return 'cache-budget'
  if (active) return 'waiting-for-map'
  if (now < retryAt || !hasRoute) return 'network-wait'
  return null
}

/** Separate, resumable worker. It shares the existing expiring cache files, not the API's memory or records. */
export async function runKoreaPrecache(config, { signal, maxSteps = Infinity, services = {} } = {}) {
  const directory = precacheDirectory(config), options = config.koreaPrecache ?? {}
  if (options.enabled !== true) throw Error('Korea pre-cache is not enabled in the private server configuration.')
  const concurrency={satellite:options.satelliteConcurrency??1,models:options.modelConcurrency??1},requestDelayMs=options.requestDelayMs??150
  if(!Number.isInteger(concurrency.satellite)||concurrency.satellite<1||concurrency.satellite>32||!Number.isInteger(concurrency.models)||concurrency.models<1||concurrency.models>8||!Number.isInteger(requestDelayMs)||requestDelayMs<0||requestDelayMs>10000)throw Error('Invalid national download concurrency')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const store = new KoreaPrecacheStore(join(directory, 'progress.db'))
  const boundary = JSON.parse(await readFile(new URL('./data/korea-preload-boundary.geojson', import.meta.url)))
  const mask = createKoreaMask(boundary)
  const archive = createMapArchive(config)
  const source = services.source ?? createVworldSource({ archive,warmConcurrency:concurrency.satellite+concurrency.models,connectionLimit:Math.max(8,concurrency.satellite+concurrency.models+2),config: { ...config, vworld: { ...config.vworld, cache: { ...config.vworld?.cache, memoryLimit: 32 * MiB } } } })
  if (!source.imageryEnabled) { store.close(); source.close(); archive?.close(); throw Error('VWorld satellite imagery must be configured before pre-caching.') }
  const ground = services.ground ?? createGroundTerrain(config.groundTerrain)
  const tileDir = config.mapTileCache?.directory ?? join(dirname(config.databasePath), 'map-tiles')
  const modelDir = config.vworld?.cache?.directory ?? join(dirname(config.databasePath), 'vworld-3d')
  const tiles = services.tiles ?? createMapTileCache({ archive, directory: tileDir, maxBytes: config.mapTileCache?.maxBytes, memoryLimit: 8 * MiB, vworldFetch: source.imagery, groundTransform: ground.transform, groundVersion: ground.version, concurrency: concurrency.satellite })
  const limits = { satellite: config.mapTileCache?.maxBytes ?? 512 * MiB, models: config.vworld?.cache?.maxBytes ?? 512 * MiB }
  const inventoryController = new AbortController()
  const scan = services.cacheDiskBytes ?? cacheDiskBytes
  const inventory = createCacheInventory({ now: services.inventoryNow ?? Date.now, scan: async () => {
    const [satellite, models] = await Promise.all([scan(tileDir, { signal: inventoryController.signal }), scan(modelDir, { signal: inventoryController.signal })])
    return { satellite, models }
  } })
  const counters = store.get('counters', { satellite: 0, ground: 0, models: 0, metadata: 0, hits: 0, missing: 0, unstorable: 0, errors: 0, downloadedBytes: 0 })
  const lanes = { satellite: { state: 'starting' }, models: { state: 'starting' } }
  const retryAt={satellite:0,models:0}
  const activeJobs = new Map()
  const archiveBacklog = { paused: !!archive && store.get('archivePaused',false), bytes: 0, pauseBytes: ARCHIVE_PAUSE_BYTES, resumeBytes: ARCHIVE_RESUME_BYTES }
  let stagingBytes = 0, stagingCheckedAt = 0
  let backlogCheckedAt = 0
  function checkBacklog() {
    if (!archive || Date.now() - backlogCheckedAt < 5000) return
    archiveBacklog.bytes = archive.backlogBytes()
    const paused = archiveFirst(archiveBacklog.bytes, archiveBacklog.paused)
    if (paused !== archiveBacklog.paused) store.set('archivePaused',paused)
    archiveBacklog.paused = paused
    backlogCheckedAt = Date.now()
  }
  function failure(error, { lane, kind, target, startedAt, attempt = 1, retryAt: retry = null }) {
    // Never persist raw error text, URLs, headers or credentials from providers.
    const safeCode = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,39}$/.test(value) ? value : null
    const status = value => Number.isInteger(value) && value >= 100 && value <= 599 ? value : null
    const event = { time: new Date().toISOString(), lane, kind, target,
      status: status(error?.status), upstreamStatus: status(error?.upstream?.status),
      code: safeCode(error?.code), transportCode: safeCode(error?.upstream?.code),
      stage: ['http','transport','deadline'].includes(error?.upstream?.stage) ? error.upstream.stage : error?.code === 'MODEL_INVALID' ? 'validation' : 'request',
      attempt, elapsedMs: Date.now() - startedAt, retryAt: retry ? new Date(retry).toISOString() : null }
    store.recordError(event)
    console.error(JSON.stringify({ event: 'precache-error', ...event }))
  }
  let closed = false, steps = 0, markerCheckedAt = 0, evictedAt = 0, statusAt = 0, publishing = null, preferModel = false
  const stop = () => { closed = true; inventoryController.abort(); source.close(); tiles.close(); ground.close() }
  signal?.addEventListener('abort', stop, { once: true })
  store.add([{ path: 'TG9ENA.json', kind: 'metadata', priority: -1 }])
  function refreshInBackground() {
    const startedAt = Date.now()
    void inventory.refresh().catch(error => {
      if (closed) return
      counters.errors++
      failure(error, { lane: 'inventory', kind: 'inventory', target: 'cache-inventory', startedAt })
    })
  }
  async function publish(force = false) {
    if (publishing) return publishing
    if (!force && Date.now() - statusAt < 5000) return
    statusAt = Date.now()
    const status = { updatedAt: new Date().toISOString(), lanes, counters, concurrency,requestDelayMs,cacheBytes: inventory.bytes(), cacheInventory: inventory.status(), archiveBacklog, cacheLimits: limits,
      cachePool: { mode:archive?.spoolActive()?'upload-spool':'local-cache', maxBytes:archive?.spoolActive()?archive.options.uploadSpool.maxBytes:limits.satellite+limits.models, stagingBytes }, queue: store.counts(), cursor: store.get('satelliteCursor'), maxSatelliteZoom: 19,
      activeModels: [...activeJobs].map(([path, startedAt]) => ({ path, startedAt: new Date(startedAt).toISOString(), elapsedMs: Date.now() - startedAt })), recentErrors: store.recentErrors() }
    publishing = writeFile(join(directory, 'status.next.json'), JSON.stringify(status, null, 2) + '\n', { mode: 0o600 })
      .then(() => rename(join(directory, 'status.next.json'), join(directory, 'status.json'))).finally(() => { publishing = null })
    return publishing
  }
  async function ready(kind) {
    if (closed || signal?.aborted || steps >= maxSteps) return false
    checkBacklog()
    if (archiveBacklog.paused) { lanes[kind].state = 'archive-first'; return false }
    if (archive && Date.now() - markerCheckedAt >= 5000) {
      markerCheckedAt = Date.now()
      try { evictedAt = (await stat(join(archive.options.directory, 'evicted'))).mtimeMs } catch (error) { if (error.code !== 'ENOENT') throw error }
    }
    if (inventory.due(evictedAt)) refreshInBackground()
    const spool = archive?.spoolActive()
    if (spool && Date.now()-stagingCheckedAt>=5000) { stagingBytes=await cacheDiskBytes(join(archive.options.directory,'staging'));stagingCheckedAt=Date.now() }
    const bytes=inventory.bytes()
    const disk = await statfs(directory)
    const reason = cachePauseReason({ used: spool?bytes.satellite+bytes.models+stagingBytes:bytes[kind], limit: spool?archive.options.uploadSpool.maxBytes:limits[kind], freeBytes: disk.bavail * disk.bsize,
      minFreeBytes: options.minFreeBytes ?? 15 * GiB, active: await mapRecentlyActive(directory), retryAt:retryAt[kind],
      hasRoute: vworldRouteReady(config.vworld) })
    if (reason) { lanes[kind].state = reason; return false }
    lanes[kind].state = 'running'; return true
  }
  function record(kind, result) {
    counters[kind]++
    if (result.cache === 'HIT' || result.cache === 'STALE') counters.hits++
    if (result.cacheable === false || result.expires <= Date.now()) counters.unstorable++
    else if (result.cache === 'MISS') {
      counters.downloadedBytes += result.body.length
      inventory.add(kind === 'models' || kind === 'metadata' ? 'models' : 'satellite', result.body.length + 8192)
    }
  }
  async function satelliteStep() {
    const entries=[];let cursor=store.get('satelliteCursor'),committed=0,failed=false
    const window=Number.isFinite(maxSteps)||concurrency.satellite===1?concurrency.satellite:concurrency.satellite*4
    const claim=()=>{
      if(closed||signal?.aborted||failed||entries.length>=window)return null
      const next=nextKoreaTile(cursor,mask);if(!next)return null
      cursor=next.cursor;const entry={...next,done:false};entries.push(entry);lanes.satellite.zoom=next.tile.z;return entry
    }
    const fetchTile=async next=>{
      const startedAt=Date.now(),target=`${next.tile.z}/${next.tile.x}/${next.tile.y}`
      try{
        const result=await tiles.get(next.tile,'warm');if(closed||signal?.aborted)return false;record('satellite',result)
        if(next.tile.z<=12&&!closed){try{record('ground',await tiles.get({...next.tile,provider:'ground'},'warm'))}catch(error){counters.errors++;failure(error,{lane:'satellite',kind:'ground',target,startedAt})}}
        return true
      }catch(error){
        if(closed)return false
        if(error.status===404){counters.missing++;store.missingTile(next.tile);return true}
        counters.errors++;retryAt.satellite=Date.now()+30000;failure(error,{lane:'satellite',kind:'satellite',target,startedAt,retryAt:retryAt.satellite});lanes.satellite.state='network-wait';failed=true;return false
      }
    }
    await Promise.all(Array.from({length:concurrency.satellite},async()=>{
      for(;;){const entry=claim();if(!entry)return;entry.done=await fetchTile(entry)
        // Other slots keep flowing while the checkpoint waits for its earliest gap.
        let checkpoint=null
        while(committed<entries.length&&entries[committed].done)checkpoint=entries[committed++].cursor
        if(checkpoint)store.set('satelliteCursor',checkpoint)
      }
    }))
    if(!entries.length){lanes.satellite.state='complete';return false}
    return entries.length
  }
  async function modelJob(job) {
    const startedAt=Date.now();activeJobs.set(job.path,startedAt)
    try {
      const result = await source.get(job.path, 'warm')
      if(closed||signal?.aborted){store.retry(job.path,Date.now()-60000);return false}
      if (result.cacheable === false || result.expires <= Date.now()) { counters.unstorable++; store.finish(job.path, 'unstorable') }
      else {
        record(job.kind === 'model' ? 'models' : 'metadata', result)
        if (job.kind === 'metadata') store.add(koreaModelLinks(JSON.parse(result.body.toString('utf8')), job.path))
        store.finish(job.path)
      }
    } catch (error) {
      if (closed) { store.retry(job.path, Date.now() - 60000); return false }
      if (error.status === 404) { counters.missing++; store.finish(job.path, 'missing') }
      else if (error.code === 'MODEL_INVALID') { counters.errors++; store.finish(job.path, 'invalid'); failure(error,{lane:'models',kind:job.kind,target:job.path,startedAt,attempt:job.attempts+1}) }
      else { counters.errors++; store.retry(job.path); retryAt.models = Date.now() + 30000; failure(error,{lane:'models',kind:job.kind,target:job.path,startedAt,attempt:job.attempts+1,retryAt:retryAt.models+30000});lanes.models.state = 'network-wait' }
    } finally { activeJobs.delete(job.path) }
    return true
  }
  async function modelStep(){
    const job=store.next(preferModel)
    if(!job){const counts=store.counts();lanes.models.state=counts.some(row=>row.status==='pending'||row.status==='running')?'retry-wait':'complete';return false}
    preferModel=job.kind!=='model'
    await modelJob(job);return 1
  }
  async function lane(kind, step) {
    while (!closed && !signal?.aborted && steps < maxSteps) {
      if (await ready(kind)) {
        const processed=await step()
        if (processed) { steps+=Number(processed); store.set('counters', counters) }
        else if (lanes[kind].state === 'complete') { await publish(true); return }
      }
      await publish()
      await pause(lanes[kind].state === 'running' ? requestDelayMs : 1000)
    }
  }
  const heartbeat = setInterval(() => { void publish().catch(() => console.error('Precache status update failed')) }, 5000)
  try {
    checkBacklog()
    while (archiveBacklog.paused && !closed) {
      lanes.satellite.state = lanes.models.state = 'archive-first'
      await publish(); await pause(1000); checkBacklog()
    }
    if (closed) return
    lanes.satellite.state = lanes.models.state = 'checking-cache'
    await publish(true)
    try { await inventory.refresh() } catch (error) { if (!closed) throw error; return }
    await publish(true)
    // Each slot refills independently; a slow model cannot hold the other slots.
    await Promise.all([lane('satellite', satelliteStep), ...Array.from({length:concurrency.models},()=>lane('models', modelStep))])
  } finally {
    clearInterval(heartbeat)
    stop(); await source.drain(); await tiles.drain(); await inventory.drain().catch(() => {}); await publishing
    if (signal?.aborted) for (const lane of Object.values(lanes)) lane.state = 'stopped'
    store.set('counters', counters); await publish(true); archive?.close(); store.close()
    signal?.removeEventListener('abort', stop)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077)
  const config = JSON.parse(await readFile(process.env.WAYTRACE_CONFIG || `${process.env.HOME}/.config/waytrace/server.json`, 'utf8'))
  if (process.argv[2] === 'status') {
    try { console.log(await readFile(join(precacheDirectory(config), 'status.json'), 'utf8')) }
    catch (error) { if (error.code === 'ENOENT') console.log(JSON.stringify({ state: 'not-started' })); else throw error }
  } else if (process.argv[2] === 'run') {
    const controller = new AbortController()
    for (const name of ['SIGTERM', 'SIGINT']) process.on(name, () => controller.abort())
    await runKoreaPrecache(config, { signal: controller.signal })
  } else throw Error('Use precache-korea.mjs run or status.')
}

import { readFile, writeFile, mkdir, opendir, stat, statfs, open, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { ArchiveCatalog, archiveKey, archiveRevision } from './archive-store.mjs'
import { archiveOptions, rawCachePaths, encodeArchiveRecord, RECORD_LIMIT } from './map-archive.mjs'
import { createArchiveRemote, rcloneServeArgs } from './archive-remote.mjs'
import { pruneCachedFiles } from './cache-budget.mjs'
import { cacheDiskBytes } from './precache-korea.mjs'
import { archiveFirst } from './archive-priority.mjs'
import { withCacheLock } from './cache-lock.mjs'

const MiB = 1024 ** 2
const MANIFEST_LIMIT=4*MiB
const sleep = (ms, signal) => new Promise(resolve => {
  if (signal?.aborted) { resolve(); return }
  const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', finish); resolve() }
  const timer = setTimeout(finish, ms)
  signal?.addEventListener('abort', finish, { once: true })
})
export function validateManifest(value) {
  if(Buffer.byteLength(JSON.stringify(value)??'')>MANIFEST_LIMIT)throw Error('Archive manifest is too large')
  if (value?.version !== 1 || !/^[a-z0-9-]{1,100}$/.test(value.id) || !Number.isSafeInteger(value.createdAt) || !Number.isSafeInteger(value.bytes) || value.bytes < 0 || value.bytes > 1024 * MiB || !/^[a-f0-9]{32}$/.test(value.md5) || !Array.isArray(value.entries) || value.entries.length > 20000 || (value.invalidations!==undefined&&(!Array.isArray(value.invalidations)||value.invalidations.length>2000)) || !(value.entries.length||(value.invalidations?.length??0))) throw Error('Invalid archive manifest')
  let end = 0
  for (const e of value.entries) {
    if (!archiveKey(e.namespace, e.key) || e.offset !== end || !Number.isSafeInteger(e.length) || e.length < 4 || e.length > RECORD_LIMIT || !/^"[a-f0-9]{64}"$/.test(e.etag) || !/^[a-f0-9]{64}$/.test(e.checksum)) throw Error('Invalid archive manifest entry')
    if ((e.revision!==undefined&&!/^[a-f0-9]{64}$/.test(e.revision))||(e.notedAt!==undefined&&(!Number.isSafeInteger(e.notedAt)||e.notedAt<1))) throw Error('Invalid archive revision')
    end += e.length
  }
  if (end !== value.bytes) throw Error('Invalid archive manifest length')
  for(const e of value.invalidations??[])if(!archiveKey(e.namespace,e.key)||!Number.isSafeInteger(e.at)||e.at<1)throw Error('Invalid archive invalidation')
  return value
}

async function atomicJson(path, value) {
  const temp = `${path}.next`
  await writeFile(temp, `${JSON.stringify(value)}\n`, { mode: 0o600 }); await rename(temp, path)
}
async function seedCaches(catalog, paths, signal) {
  for (const [namespace, directory] of Object.entries(paths)) {
    try {
      let batch = []
      const collect = async () => {
        const records = await Promise.all(batch.map(async name => {
          const key = name.slice(0, -5)
          if (!archiveKey(namespace, key)) return null
          try {
            const meta = JSON.parse(await readFile(join(directory, name), 'utf8'))
            if (meta.cacheable !== true || !Number.isFinite(meta.expires) || !/^"[a-f0-9]{64}"$/.test(meta.etag) || /no-store/i.test(meta.headers?.['cache-control'] || '')) return null
            return { namespace, key, etag: meta.etag, size:meta.size,meta }
          } catch { return null }
        }))
        catalog.db.exec('BEGIN IMMEDIATE')
        try { for (const r of records) if (r) catalog.note(r.namespace,r.key,r.etag,'',r.size,r.meta); catalog.db.exec('COMMIT') }
        catch (error) { catalog.db.exec('ROLLBACK'); throw error }
        batch = []
      }
      for await (const file of await opendir(directory)) {
        if (signal?.aborted) return
        if (file.isFile() && file.name.endsWith('.json')) batch.push(file.name)
        if (batch.length === 32) await collect()
      }
      if (batch.length) await collect()
    } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}

export async function sealArchivePack(catalog, options, paths, { signal } = {}) {
  const rows = catalog.next(12000),invalidations=catalog.invalidations()
  if (!rows.length&&!invalidations.length) return null
  const id = `${Date.now().toString(36)}-${randomUUID()}`, staging = join(options.directory, 'staging')
  await mkdir(staging, { recursive: true, mode: 0o700 })
  const partial = join(staging, `${id}.partial`), file = await open(partial, 'wx', 0o600)
  const md5 = createHash('md5'), entries = []
  let bytes=0,sealed=false,manifestBytes=1024+Buffer.byteLength(JSON.stringify(invalidations))
  try {
    for (const row of rows) {
      if (signal?.aborted) break
      let record
      try {
        const extension = row.namespace === 'models' ? '.asset' : '.tile'
        const meta = JSON.parse(await readFile(join(paths[row.namespace], `${row.key}.json`), 'utf8'))
        if (meta.etag !== row.etag || archiveRevision(row.namespace,meta)!==row.revision) { catalog.drop(row.namespace,row.key,row.etag,row.revision,row.noted_at); catalog.note(row.namespace,row.key,meta.etag,'',meta.size,meta); continue }
        const source = join(paths[row.namespace], row.key + extension), info = await stat(source)
        if (info.size > 64 * MiB || info.size !== meta.size) throw Error('Invalid raw cache size')
        record = encodeArchiveRecord(row.namespace, meta, await readFile(source))
      } catch (error) {
        if (error.code === 'ENOENT') catalog.drop(row.namespace,row.key,row.etag,row.revision,row.noted_at)
        else catalog.retry(row.namespace,row.key)
        continue
      }
      if (bytes && bytes + record.length > options.packBytes) break
      const entry={namespace:row.namespace,key:row.key,offset:bytes,length:record.length,etag:record.etag,checksum:record.checksum,revision:record.revision,notedAt:row.noted_at}
      const entryBytes=Buffer.byteLength(JSON.stringify(entry))+1
      if(manifestBytes+entryBytes>MANIFEST_LIMIT)break
      for (const chunk of record.chunks) { await file.writeFile(chunk); md5.update(chunk) }
      entries.push(entry);bytes+=record.length;manifestBytes+=entryBytes
      if (bytes >= options.packBytes) break
    }
    if (!entries.length&&!invalidations.length) return null
    await file.sync(); await file.close()
    const manifest = validateManifest({ version:1,id,createdAt:Date.now(),bytes,md5:md5.digest('hex'),entries,...(invalidations.length?{invalidations}:{}) })
    await rename(partial, join(staging, `${id}.pack`))
    await atomicJson(join(staging, `${id}.json`), manifest)
    catalog.addPack(manifest); sealed = true
    return manifest
  } finally { await file.close().catch(() => {}); if (!sealed) await rm(partial, { force: true }) }
}

export async function uploadArchivePack(catalog, options, remote, pack, { signal } = {}) {
  const staging = join(options.directory, 'staging')
  const manifest = validateManifest(JSON.parse(await readFile(join(staging, `${pack.id}.json`), 'utf8')))
  const result = await remote.upload(join(staging, `${pack.id}.pack`), `packs/${pack.id}.pack`, { signal })
  if (result.size !== manifest.bytes || result.md5 !== manifest.md5) throw Error('Uploaded map pack mismatch')
  await remote.upload(join(staging, `${pack.id}.json`), `manifests/${pack.id}.json`, { signal })
  // Both immutable objects are verified before local copies become evictable.
  catalog.verified(pack.id)
  await Promise.all([rm(join(staging, `${pack.id}.pack`), { force: true }), rm(join(staging, `${pack.id}.json`), { force: true })])
  return manifest
}

/** Remove only the exact local version protected by a verified remote record. */
export async function evictVerifiedEntries(catalog, paths, entries, signal) {
  let removed=0
  for(const entry of entries){
    if(signal?.aborted)break
    if(!archiveKey(entry.namespace,entry.key))continue
    const directory=paths[entry.namespace],body=join(directory,entry.key+(entry.namespace==='models'?'.asset':'.tile')),meta=join(directory,entry.key+'.json')
    try{
      await withCacheLock(directory,entry.key,async()=>{
        if(signal?.aborted)return
        const value=JSON.parse(await readFile(meta,'utf8')),info=await stat(body),metaInfo=await stat(meta)
        if(value.etag!==entry.etag||entry.revision&&archiveRevision(entry.namespace,value)!==entry.revision||info.size!==value.size||metaInfo.mtimeMs<info.mtimeMs||!catalog.canEvict(entry.namespace,entry.key,value.etag,value))return
        await Promise.all([rm(body,{force:true}),rm(meta,{force:true})]);removed++
      })
    }catch{ /* Missing, locked, changed and unverified entries remain protected. */ }
  }
  return removed
}

async function evictExistingSpool(catalog,paths,signal,onRemoved){
  for(const namespace of ['raster','models']){
    let cursor=''
    while(!signal?.aborted&&!catalog.getState('uploadSpoolComplete',false)){
      const rows=catalog.db.prepare("SELECT i.namespace,i.key,i.etag,i.revision FROM items i JOIN packs p ON p.id=i.pack WHERE i.namespace=? AND i.key>? AND i.blocked=0 AND p.state='verified' ORDER BY i.key LIMIT 128").all(namespace,cursor)
      if(!rows.length)break
      cursor=rows.at(-1).key
      await onRemoved(await evictVerifiedEntries(catalog,paths,rows,signal))
    }
  }
}

export async function finishUploadSpool(catalog,config,options,scanning=false){
  if(catalog.getState('uploadSpoolComplete',false))return true
  if(!options.uploadSpool||scanning||catalog.backlogBytes()||catalog.stats().invalidations)return false
  try{
    const progress=JSON.parse(await readFile(join(config.koreaPrecache?.directory??join(dirname(config.databasePath),'korea-precache'),'status.json'),'utf8'))
    if(progress.maxSatelliteZoom!==19||progress.lanes?.satellite?.state!=='complete'||progress.lanes?.models?.state!=='complete'||progress.counters?.unstorable)return false
    catalog.setState('uploadSpoolComplete',true);return true
  }catch{return false}
}

async function recoverStaging(catalog, options) {
  const staging = join(options.directory, 'staging')
  await mkdir(staging, { recursive: true, mode: 0o700 })
  for await (const entry of await opendir(staging)) {
    if (!entry.isFile()) continue
    const path = join(staging, entry.name)
    if (entry.name.endsWith('.partial') || entry.name.endsWith('.next')) { await rm(path, { force: true }); continue }
    if (entry.name.endsWith('.pack')) {
      const id=entry.name.slice(0,-5)
      try { await stat(join(staging,`${id}.json`)) }
      catch(error) { if(error.code==='ENOENT'&&!catalog.db.prepare('SELECT 1 FROM packs WHERE id=?').get(id)) await rm(path,{force:true});else if(error.code!=='ENOENT')throw error }
      continue
    }
    if (!entry.name.endsWith('.json')) continue
    const manifest = validateManifest(JSON.parse(await readFile(path, 'utf8')))
    const existing = catalog.db.prepare('SELECT state FROM packs WHERE id=?').get(manifest.id)
    if (existing?.state === 'verified') { await rm(path, { force: true }); await rm(join(staging,`${manifest.id}.pack`),{force:true}); continue }
    const info = await stat(join(staging,`${manifest.id}.pack`))
    if (info.size !== manifest.bytes) throw Error('Staged archive is incomplete; raw cache retained')
    catalog.addPack(manifest)
  }
}

export async function pruneArchivedCaches(catalog, config, options, signal) {
  const paths = rawCachePaths(config), budgets = { raster: config.mapTileCache?.maxBytes ?? 512 * MiB, models: config.vworld?.cache?.maxBytes ?? 512 * MiB }
  let removed = 0
  for (const [namespace,directory] of Object.entries(paths)) {
    if (signal?.aborted) break
    const disk=await statfs(options.directory),deficit=options.minFreeBytes+2*options.packBytes-disk.bavail*disk.bsize
    let target=Math.floor(budgets[namespace]*.8)
    if(deficit>0)target=Math.max(0,Math.min(target,await cacheDiskBytes(directory)-deficit))
    await pruneCachedFiles({ directory, extension: namespace === 'models' ? '.asset' : '.tile', maxBytes: target, allocatedBytes: true, closed: () => signal?.aborted,
      canEvict: (key,meta) => catalog.canEvict(namespace,key,meta.etag,meta), evicted: () => { removed++ } })
  }
  if (removed) await writeFile(join(options.directory,'evicted'),String(Date.now()),{mode:0o600})
  return removed
}

export async function runArchiveWorker(config, { signal, maxCycles = Infinity, remote: injectedRemote, pauseMs = 2000 } = {}) {
  const options = archiveOptions(config)
  if (!options) throw Error('Map archive is not enabled')
  await mkdir(options.directory,{recursive:true,mode:0o700})
  const catalog = new ArchiveCatalog(join(options.directory,'catalog.db')), remote = injectedRemote ?? createArchiveRemote(options), paths = rawCachePaths(config)
  const statusPath = join(options.directory,'status.json')
  const state = { state:'starting',scanning:true,uploads:0,uploadErrors:0,uploadedBytes:0,localEvictions:0 }
  let seed, sweep, cycles = 0, prunedAt = 0, sealedAt=Date.now()
  const spoolActive=()=>!!options.uploadSpool&&!catalog.getState('uploadSpoolComplete',false)
  const publish = async () => atomicJson(statusPath,{...state,...catalog.stats(),updatedAt:new Date().toISOString()})
  const maybePrune=async()=>{
    if(Date.now()-prunedAt<=60000)return
    const free = await statfs(options.directory)
    // Drain the existing backlog before expensive full-cache housekeeping.
    // Low-disk recovery still takes priority over packing another file.
    if ((state.archiveFirst||spoolActive()) && free.bavail*free.bsize >= options.minFreeBytes+2*options.packBytes) return
    let needsPrune=true
    try {
      const progress=JSON.parse(await readFile(join(config.koreaPrecache?.directory??join(dirname(config.databasePath),'korea-precache'),'status.json'),'utf8')),disk=await statfs(options.directory)
      needsPrune=Date.now()-Date.parse(progress.updatedAt)>600000||progress.cacheBytes.satellite>(config.mapTileCache?.maxBytes??512*MiB)*.8||progress.cacheBytes.models>(config.vworld?.cache?.maxBytes??512*MiB)*.8||disk.bavail*disk.bsize<options.minFreeBytes+2*options.packBytes
    }catch{}
    if(needsPrune)state.localEvictions+=await pruneArchivedCaches(catalog,config,options,signal)
    prunedAt=Date.now()
  }
  try {
    await remote.ensure({signal}); await recoverStaging(catalog,options)
    const startSeed = () => { state.scanning=true;seed = seedCaches(catalog,paths,signal).then(()=>{state.scanning=false}).catch(()=>{state.scanning=false;state.scanError=true}) }
    state.archiveFirst = archiveFirst(catalog.backlogBytes(), catalog.getState('archiveFirst',false))
    state.storageMode=spoolActive()?'upload-spool':'local-cache'
    if(spoolActive())sweep=evictExistingSpool(catalog,paths,signal,async n=>{state.localEvictions+=n;if(n)await writeFile(join(options.directory,'evicted'),String(Date.now()),{mode:0o600})}).catch(()=>{state.spoolSweepError=true})
    if (!state.archiveFirst) startSeed(); else state.scanning=false
    await publish()
    while (!signal?.aborted && cycles++ < maxCycles) {
      try {
        state.archiveFirst = archiveFirst(catalog.backlogBytes(), state.archiveFirst)
        catalog.setState('archiveFirst',state.archiveFirst)
        if (!state.archiveFirst && !seed) startSeed()
        // Prune before all pause paths so low disk cannot prevent its own recovery.
        await maybePrune()
        let pack = catalog.sealed()[0]
        if (!pack) {
          const pending=catalog.stats()
          if(!pending.invalidations&&pending.pending&&pending.pendingBytes<options.packBytes&&Date.now()-sealedAt<15*60000&&maxCycles===Infinity){state.state='accumulating';await publish();await sleep(pauseMs,signal);continue}
          const disk = await statfs(options.directory), staged = await cacheDiskBytes(join(options.directory,'staging'))
          if (disk.bavail * disk.bsize < options.minFreeBytes + options.packBytes) { state.state='disk-reserve'; await publish(); await sleep(pauseMs,signal); continue }
          if (staged > options.maxStagingBytes - options.packBytes) { state.state='staging-limit'; await publish(); await sleep(pauseMs,signal); continue }
          state.state='packing'
          const manifest = await sealArchivePack(catalog,options,paths,{signal})
          if (manifest) { pack = catalog.sealed().find(p=>p.id===manifest.id);sealedAt=Date.now() }
        }
        if (pack && !signal?.aborted) {
          state.state='uploading'; await publish()
          const manifest = await uploadArchivePack(catalog,options,remote,pack,{signal})
          if(spoolActive()){
            const n=await evictVerifiedEntries(catalog,paths,manifest.entries,signal)
            state.localEvictions+=n
            if(n)await writeFile(join(options.directory,'evicted'),String(Date.now()),{mode:0o600})
          }
          state.uploads++; state.uploadedBytes += manifest.bytes
          state.state='running'; delete state.lastError
        } else state.state=state.scanning?'scanning':'idle'
      } catch {
        if (signal?.aborted) break
        state.uploadErrors++; state.state='retry-wait'; state.lastError='Drive upload or verification failed; local copies retained'
        await publish(); await sleep(30000,signal)
      }
      await finishUploadSpool(catalog,config,options,state.scanning)
      state.storageMode=spoolActive()?'upload-spool':'local-cache'
      await publish(); await sleep(state.archiveFirst ? 0 : pauseMs,signal)
    }
  } finally {
    await seed;await sweep
    state.state=signal?.aborted?'stopped':state.state
    await publish(); catalog.close()
  }
}

async function main() {
  process.umask(0o077)
  const config = JSON.parse(await readFile(process.env.WAYTRACE_CONFIG || `${process.env.HOME}/.config/waytrace/server.json`,'utf8')), options=archiveOptions(config)
  if (!options) throw Error('Map archive is not enabled')
  const command=process.argv[2] ?? 'status'
  if (command==='status') { console.log(await readFile(join(options.directory,'status.json'),'utf8')); return }
  if (command==='serve') {
    const child=spawn(options.rclonePath ?? 'rclone',rcloneServeArgs(options),{stdio:'inherit'})
    for (const name of ['SIGTERM','SIGINT']) process.on(name,()=>child.kill(name))
    child.once('error',()=>{console.error('Archive HTTP server could not start');process.exitCode=1})
    child.once('exit',code=>{process.exitCode=code??1});return
  }
  const controller=new AbortController()
  for (const name of ['SIGTERM','SIGINT']) process.on(name,()=>controller.abort())
  if (command==='run') { await runArchiveWorker(config,{signal:controller.signal}); return }
  if (command==='restore-index') {
    const remote=createArchiveRemote(options)
    const { execFile } = await import('node:child_process'),{promisify}=await import('node:util')
    const {stdout}=await promisify(execFile)(options.rclonePath??'rclone',['lsf',`${options.remote}/manifests`,'--files-only'],{signal:controller.signal,timeout:60000,maxBuffer:8*MiB})
    const catalog=new ArchiveCatalog(join(options.directory,'catalog.db'))
    try {
      for(const name of stdout.trim().split('\n').filter(Boolean)) {
        if(!/^[a-z0-9-]{1,100}\.json$/.test(name))throw Error('Invalid manifest name')
        const body=await remote.downloadManifest(`manifests/${name}`,{signal:controller.signal})
        const manifest=validateManifest(JSON.parse(body.toString('utf8')))
        if(name!==manifest.id+'.json')throw Error('Manifest name mismatch')
        catalog.addPack(manifest,'verified');catalog.verified(manifest.id)
      }
      console.log('Archive index restored from verified manifests')
    } finally { catalog.close() }
    return
  }
  throw Error('Use status, run, serve or restore-index')
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) main().catch(()=>{console.error('Map archive operation failed; check private configuration and rclone connection');process.exitCode=1})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { ArchiveCatalog } from './archive-store.mjs'
import { createMapArchive, archiveOptions, encodeArchiveRecord, decodeArchiveRecord } from './map-archive.mjs'
import { sealArchivePack, uploadArchivePack, pruneArchivedCaches, validateManifest, runArchiveWorker, evictVerifiedEntries, finishUploadSpool } from './archive-worker.mjs'

const etag = body => `"${createHash('sha256').update(body).digest('hex')}"`
async function fixture(t) {
  const directory=await mkdtemp(join(tmpdir(),'waytrace-archive-'))
  t.after(()=>rm(directory,{recursive:true,force:true}))
  const config={databasePath:join(directory,'timeline.db'),mapTileCache:{directory:join(directory,'raster'),maxBytes:1024},vworld:{cache:{directory:join(directory,'models'),maxBytes:1024}},mapArchive:{enabled:true,remote:'test:map-archive',directory:join(directory,'archive'),packBytes:1024*1024,maxStagingBytes:128*1024*1024,minFreeBytes:1,httpOrigin:'http://127.0.0.1:5208'}}
  const options=archiveOptions(config),paths={raster:config.mapTileCache.directory,models:config.vworld.cache.directory}
  for(const path of [options.directory,...Object.values(paths)])await mkdir(path,{recursive:true})
  const catalog=new ArchiveCatalog(join(options.directory,'catalog.db'));t.after(()=>catalog.close())
  const make=async(key,expires=Date.now()+3600000)=>{
    const body=Buffer.concat([Buffer.from([255,216,255]),Buffer.from('original provider pixels '+key)]),meta={size:body.length,expires,cacheable:true,contentType:'image/jpeg',etag:etag(body)}
    await writeFile(join(paths.raster,key+'.tile'),body);await writeFile(join(paths.raster,key+'.json'),JSON.stringify(meta));catalog.note('raster',key,meta.etag,'',meta.size,meta)
    return {body,meta}
  }
  return {config,options,paths,catalog,make}
}

test('map records preserve exact bytes and freshness while rejecting corruption or no-store',()=>{
 const body=Buffer.from('b3dm original bytes'),meta={size:body.length,expires:1,cacheable:true,etag:etag(body),headers:{'cache-control':'max-age=5'},allowStale:false}
 const record=encodeArchiveRecord('models',meta,body),bytes=Buffer.concat(record.chunks)
 const value=decodeArchiveRecord('models',bytes,record)
 assert(value.body.equals(body));assert.equal(value.expires,1);assert.equal(value.allowStale,false)
 const damaged=Buffer.from(bytes);damaged[damaged.length-1]^=1
 assert.throws(()=>decodeArchiveRecord('models',damaged,record))
 assert.throws(()=>encodeArchiveRecord('models',{...meta,headers:{'cache-control':'no-store'}},body))
 assert.throws(()=>encodeArchiveRecord('models',{...meta,cacheable:false},body))
 const html=Buffer.from('<script>untrusted archived content</script>')
 assert.throws(()=>encodeArchiveRecord('raster',{cacheable:true,expires:Date.now()+10000,size:html.length,etag:etag(html),contentType:'text/html'},html))
 assert.throws(()=>encodeArchiveRecord('raster',{cacheable:true,expires:Date.now()+10000,size:html.length,etag:etag(html),contentType:'image/jpeg'},html))
})

test('pending byte accounting deduplicates notifications and follows updates and removals',async t=>{
 const f=await fixture(t),key='vworld-14-14000-6300',tag='"'+'a'.repeat(64)+'"'
 f.catalog.note('raster',key,tag,'',4096)
 assert.equal(f.catalog.stats().pending,1);assert.equal(f.catalog.stats().pendingBytes,5120)
 f.catalog.note('raster',key,tag,'',8192)
 assert.equal(f.catalog.stats().pending,1);assert.equal(f.catalog.stats().pendingBytes,9216)
 f.catalog.forget('raster',key)
 assert.equal(f.catalog.stats().pending,0);assert.equal(f.catalog.stats().pendingBytes,0)
})

test('archive-first uploads sealed packs before routine pruning and cache seeding',async t=>{
 const f=await fixture(t),old='vworld-14-14000-6300',next='vworld-14-14000-6301'
 const remote={ensure:async()=>{},upload:async(path)=>{const b=await readFile(path);return{size:b.length,md5:createHash('md5').update(b).digest('hex')}}}
 await f.make(old);await sealArchivePack(f.catalog,f.options,f.paths);await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 await f.make(next);await sealArchivePack(f.catalog,f.options,f.paths)
 f.catalog.note('models','a'.repeat(64),'"'+'b'.repeat(64)+'"','',21e9)
 assert.ok(f.catalog.backlogBytes()>21e9)
 await runArchiveWorker(f.config,{maxCycles:1,remote,pauseMs:1})
 const status=JSON.parse(await readFile(join(f.options.directory,'status.json'),'utf8'))
 assert.equal(status.archiveFirst,true);assert.equal(status.uploads,1);assert.equal(status.scanning,false)
 assert.equal(status.localEvictions,0);assert.ok((await stat(join(f.paths.raster,old+'.tile'))).isFile())
})

test('spool eviction retains unverified and changed files and removes only verified exact versions',async t=>{
 const f=await fixture(t),key='vworld-14-14000-6300',value=await f.make(key)
 const manifest=await sealArchivePack(f.catalog,f.options,f.paths)
 assert.equal(await evictVerifiedEntries(f.catalog,f.paths,manifest.entries),0)
 const remote={upload:async path=>{const b=await readFile(path);return{size:b.length,md5:createHash('md5').update(b).digest('hex')}}}
 await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 await writeFile(join(f.paths.raster,key+'.json'),JSON.stringify({...value.meta,expires:value.meta.expires+10000}))
 assert.equal(await evictVerifiedEntries(f.catalog,f.paths,manifest.entries),0)
 await writeFile(join(f.paths.raster,key+'.json'),JSON.stringify(value.meta))
 assert.equal(await evictVerifiedEntries(f.catalog,f.paths,manifest.entries),1)
 await assert.rejects(stat(join(f.paths.raster,key+'.tile')),{code:'ENOENT'})
})

test('the upload spool changes phase only after national source and remote verification complete',async t=>{
 const f=await fixture(t);f.options.uploadSpool={maxBytes:60*1024**3}
 const source=join(f.options.directory,'source');await mkdir(source);f.config.koreaPrecache={directory:source}
 const progress={maxSatelliteZoom:19,lanes:{satellite:{state:'running'},models:{state:'complete'}},counters:{unstorable:0}}
 const save=()=>writeFile(join(source,'status.json'),JSON.stringify(progress))
 await save();assert.equal(await finishUploadSpool(f.catalog,f.config,f.options),false)
 progress.lanes.satellite.state='complete';await save()
 await f.make('vworld-14-14000-6300');await sealArchivePack(f.catalog,f.options,f.paths)
 assert.equal(await finishUploadSpool(f.catalog,f.config,f.options),false)
 const remote={upload:async path=>{const b=await readFile(path);return{size:b.length,md5:createHash('md5').update(b).digest('hex')}}}
 await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 assert.equal(await finishUploadSpool(f.catalog,f.config,f.options,true),false)
 assert.equal(await finishUploadSpool(f.catalog,f.config,f.options),true)
 assert.equal(f.catalog.getState('uploadSpoolComplete'),true)
})

test('a failed manifest upload keeps both local copies and eviction protection, then resumes safely',async t=>{
 const f=await fixture(t),key='vworld-14-14000-6300',value=await f.make(key)
 const manifest=await sealArchivePack(f.catalog,f.options,f.paths)
 assert.equal(f.catalog.canEvict('raster',key,value.meta.etag),false)
 const remoteObjects=new Map();let fail=true
 const remote={upload:async(path,name)=>{if(fail&&name.startsWith('manifests/'))throw Error('offline');const body=await readFile(path);remoteObjects.set(name,body);return{size:body.length,md5:createHash('md5').update(body).digest('hex')}}}
 await assert.rejects(()=>uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0]))
 assert.equal(f.catalog.canEvict('raster',key,value.meta.etag),false)
 assert((await stat(join(f.options.directory,'staging',manifest.id+'.pack'))).isFile())
 assert((await stat(join(f.paths.raster,key+'.tile'))).isFile())
 fail=false;await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 assert.equal(f.catalog.canEvict('raster',key,value.meta.etag),true)
 const archive=createMapArchive(f.config,{remote:{readRange:async(name,offset,length)=>remoteObjects.get(name).subarray(offset,offset+length)}})
 t.after(()=>archive.close())
 const restored=await archive.read('raster',key)
 assert(restored.body.equals(value.body));assert.equal(restored.expires,value.meta.expires)
 await archive.forget('raster',key);assert.equal(await archive.read('raster',key),null)
 assert.equal(f.catalog.stats().items,0)
})

test('only verified versions are pruned; unarchived and changed records remain local',async t=>{
 const f=await fixture(t),oldKey='vworld-14-14000-6300',otherKey='vworld-14-14001-6300'
 const archived=await f.make(oldKey)
 await sealArchivePack(f.catalog,f.options,f.paths)
 const remote={upload:async(path)=>{const b=await readFile(path);return{size:b.length,md5:createHash('md5').update(b).digest('hex')}}}
 await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 await f.make(otherKey)
 const removed=await pruneArchivedCaches(f.catalog,f.config,f.options)
 assert.equal(removed,1)
 await assert.rejects(()=>stat(join(f.paths.raster,oldKey+'.tile')),{code:'ENOENT'})
 assert((await stat(join(f.paths.raster,otherKey+'.tile'))).isFile())
 const newer=await f.make(oldKey);newer.meta.etag='"'+'a'.repeat(64)+'"';await writeFile(join(f.paths.raster,oldKey+'.json'),JSON.stringify(newer.meta))
 assert.equal(await pruneArchivedCaches(f.catalog,f.config,f.options),0)
 assert((await stat(join(f.paths.raster,oldKey+'.tile'))).isFile())
 assert.equal(f.catalog.canEvict('raster',oldKey,archived.meta.etag),true)
})

test('manifests rebuild the complete lookup without account files and reject unsafe entries',async t=>{
 const f=await fixture(t),key='vworld-19-450000-200000',value=await f.make(key,1)
 const manifest=await sealArchivePack(f.catalog,f.options,f.paths)
 const rebuilt=new ArchiveCatalog(join(f.options.directory,'rebuilt.db'));t.after(()=>rebuilt.close())
 rebuilt.addPack(manifest,'verified')
 assert.equal(rebuilt.canEvict('raster',key,value.meta.etag),true)
 assert.equal(rebuilt.stats().items,1)
 rebuilt.addPack(manifest,'verified');assert.equal(rebuilt.stats().items,1)
 assert.throws(()=>validateManifest({...manifest,id:'../outside'}))
 assert.throws(()=>validateManifest({...manifest,entries:[{...manifest.entries[0],key:'../../server.json'}]}))
 const wideEntries=Array.from({length:12000},(_,i)=>({...manifest.entries[0],namespace:'models',key:'a'.repeat(64),offset:i*manifest.bytes}))
 assert.throws(()=>validateManifest({...manifest,bytes:manifest.bytes*wideEntries.length,entries:wideEntries}),/too large/)
 assert.equal(createMapArchive({}),null)
})

test('unchanged pixels with a new freshness policy remain protected until the new metadata is archived',async t=>{
 const f=await fixture(t),key='vworld-14-14000-6300',value=await f.make(key,1)
 const old=await sealArchivePack(f.catalog,f.options,f.paths)
 const objects=new Map(),remote={upload:async(path,name)=>{const b=await readFile(path);objects.set(name,b);return{size:b.length,md5:createHash('md5').update(b).digest('hex')}}}
 await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 const meta={...value.meta,expires:Date.now()+7200000}
 await writeFile(join(f.paths.raster,key+'.json'),JSON.stringify(meta))
 f.catalog.note('raster',key,meta.etag,'',meta.size,meta)
 f.catalog.addPack(old)
 assert.equal(f.catalog.stats().pending,1)
 assert.equal(f.catalog.canEvict('raster',key,meta.etag,meta),false)
 assert.equal(await pruneArchivedCaches(f.catalog,f.config,f.options),0)
 await sealArchivePack(f.catalog,f.options,f.paths)
 await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 assert.equal(f.catalog.stats().pending,0)
 assert.equal(f.catalog.canEvict('raster',key,meta.etag,meta),true)
 const archive=createMapArchive(f.config,{remote:{readRange:async(name,offset,length)=>objects.get(name).subarray(offset,offset+length)}});t.after(()=>archive.close())
 assert.equal((await archive.read('raster',key)).expires,meta.expires)
})

test('late packing and out-of-order cloud reconstruction cannot undo a no-store invalidation',async t=>{
 const f=await fixture(t),key='vworld-14-14000-6300'
 await f.make(key)
 const old=await sealArchivePack(f.catalog,f.options,f.paths)
 f.catalog.forget('raster',key)
 f.catalog.addPack(old)
 assert.equal(f.catalog.get('raster',key),null)
 const remote={upload:async(path)=>{const b=await readFile(path);return{size:b.length,md5:createHash('md5').update(b).digest('hex')}}}
 await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 const invalidation=await sealArchivePack(f.catalog,f.options,f.paths)
 assert.equal(invalidation.bytes,0);assert.equal(invalidation.invalidations.length,1)
 await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 assert.equal(f.catalog.stats().invalidations,0)
 const rebuilt=new ArchiveCatalog(join(f.options.directory,'invalidated.db'));t.after(()=>rebuilt.close())
 rebuilt.addPack(invalidation,'verified');rebuilt.addPack(old,'verified')
 assert.equal(rebuilt.get('raster',key),null)
 const fresh=await f.make(key)
 const newer=await sealArchivePack(f.catalog,f.options,f.paths)
 rebuilt.addPack(newer,'verified')
 assert.equal(rebuilt.canEvict('raster',key,fresh.meta.etag,fresh.meta),true)
 rebuilt.addPack(invalidation,'verified');rebuilt.addPack(old,'verified')
 assert.equal(rebuilt.canEvict('raster',key,fresh.meta.etag,fresh.meta),true)
})

test('disk reserve pauses still prune verified copies before waiting for more space',async t=>{
 const f=await fixture(t),key='vworld-14-14000-6300'
 await f.make(key);await sealArchivePack(f.catalog,f.options,f.paths)
 const remote={ensure:async()=>{},upload:async(path)=>{const b=await readFile(path);return{size:b.length,md5:createHash('md5').update(b).digest('hex')}}}
 await uploadArchivePack(f.catalog,f.options,remote,f.catalog.sealed()[0])
 f.config.mapArchive.minFreeBytes=2**52
 f.catalog.note('models','a'.repeat(64),'"'+'b'.repeat(64)+'"','',21e9)
 await runArchiveWorker(f.config,{maxCycles:1,remote,pauseMs:1})
 const status=JSON.parse(await readFile(join(f.options.directory,'status.json'),'utf8'))
 assert.equal(status.state,'disk-reserve');assert.equal(status.localEvictions,1)
 await assert.rejects(stat(join(f.paths.raster,key+'.tile')),{code:'ENOENT'})
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,mkdir,readFile,writeFile,rm,chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { minecraftReadiness,minecraftOptions,runMinecraftExport,nextMinecraftRegion,MinecraftExportStore,flushMinecraftParts,prepareMinecraftModelIndex } from './minecraft-export.mjs'
import { projectKorea,unprojectKorea,ecefToWorld } from './minecraft-geo.mjs'
import { writeJavaRegion } from './minecraft-world.mjs'
import { fileHash,uploadMinecraftArtifact,modelKey } from './minecraft-archive.mjs'
import { identityMatrix } from './minecraft-geo.mjs'
import { ArchiveCatalog } from './archive-store.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

async function fixture(t){
 const directory=await mkdtemp(join(tmpdir(),'minecraft-export-'));t.after(()=>rm(directory,{recursive:true,force:true}))
 const config={databasePath:join(directory,'private-timeline-never-created.db'),koreaPrecache:{enabled:true,directory:join(directory,'precache')},mapArchive:{enabled:true,directory:join(directory,'archive'),remote:'fixture:map-cache'},minecraftExport:{enabled:true,directory:join(directory,'export'),remote:'fixture:minecraft-world'}}
 for(const dir of [config.koreaPrecache.directory,config.mapArchive.directory])await mkdir(dir)
 const catalog=new ArchiveCatalog(join(config.mapArchive.directory,'catalog.db'));catalog.close()
 const source={updatedAt:new Date().toISOString(),maxSatelliteZoom:19,lanes:{satellite:{state:'complete'},models:{state:'complete'}},queue:[{kind:'model',status:'done',count:2}]}
 const archive={scanning:false,pending:0,invalidations:0,packs:[{state:'verified',entries:5}]}
 const save=async()=>{await writeFile(join(config.koreaPrecache.directory,'status.json'),JSON.stringify(source));await writeFile(join(config.mapArchive.directory,'status.json'),JSON.stringify(archive))}
 await save();return{directory,config,source,archive,save}
}

test('national completion and cloud verification are both required before Minecraft starts',async t=>{
 const f=await fixture(t)
 assert.equal((await minecraftReadiness(f.config)).ready,true)
 for(const state of ['running','cache-budget','network-wait']){f.source.lanes.satellite.state=state;await f.save();assert.equal((await minecraftReadiness(f.config)).ready,false)}
 f.source.lanes.satellite.state='complete'
 for(const state of ['pending','running','unstorable','invalid']){f.source.queue=[{status:state,count:1}];await f.save();assert.equal((await minecraftReadiness(f.config)).ready,false)}
 f.source.queue=[{status:'done',count:1},{status:'missing',count:1}]
 for(const change of [{pending:1},{scanning:true},{invalidations:1},{packs:[{state:'sealed',entries:1}]},{scanError:true}]){const old={...f.archive};Object.assign(f.archive,change);await f.save();assert.equal((await minecraftReadiness(f.config)).ready,false);Object.assign(f.archive,old)}
 delete f.archive.scanError;await f.save()
 const catalog=new ArchiveCatalog(join(f.config.mapArchive.directory,'catalog.db'));catalog.note('raster','vworld-19-450000-200000','"'+'a'.repeat(64)+'"');catalog.close()
 assert.equal((await minecraftReadiness(f.config)).reason,'waiting-for-drive-verification')
 f.source.counters={unstorable:1};await f.save()
 assert.equal((await minecraftReadiness(f.config)).reason,'source-policy-prevents-complete-archive')
})

test('a queued export persists a waiting status and does not open timeline data or make artifacts',async t=>{
 const f=await fixture(t);f.source.lanes.models.state='running';await f.save()
 f.config.minecraftExport.roads={enabled:true}
 await runMinecraftExport(f.config,{maxSteps:1,pollMs:1})
 const status=JSON.parse(await readFile(join(f.config.minecraftExport.directory,'status.json'),'utf8'))
 assert.equal(status.state,'waiting-for-maps');assert.equal(status.reason,'waiting-for-national-cache');assert.equal(status.regions,0)
 await assert.rejects(readFile(f.config.databasePath),{code:'ENOENT'})
 await assert.rejects(readFile(join(f.config.minecraftExport.directory,'world.tar.gz')),{code:'ENOENT'})
 await assert.rejects(readFile(join(f.config.minecraftExport.directory,'roads','source.json')),{code:'ENOENT'})
})

test('map and Minecraft cloud storage cannot overlap',async t=>{
 const f=await fixture(t)
 assert.equal(minecraftOptions({}),null)
 for(const remote of [f.config.mapArchive.remote,f.config.mapArchive.remote+'/world'])assert.throws(()=>minecraftOptions({...f.config,minecraftExport:{...f.config.minecraftExport,remote}}))
 assert.throws(()=>minecraftOptions({...f.config,minecraftExport:{...f.config.minecraftExport,edition:'bedrock'}}))
})

test('road recipe updates are allowed while waiting but never silently mixed into an existing world',async t=>{
 const f=await fixture(t);f.source.lanes.satellite.state='running';await f.save();await mkdir(f.config.minecraftExport.directory)
 let store=new MinecraftExportStore(join(f.config.minecraftExport.directory,'progress.db'));store.set('fingerprint','older-roadless-recipe');store.close()
 await runMinecraftExport(f.config,{maxSteps:1,pollMs:1})
 store=new MinecraftExportStore(join(f.config.minecraftExport.directory,'progress.db'));store.set('started','existing-world');store.set('fingerprint','older-roadless-recipe');store.close()
 await assert.rejects(runMinecraftExport(f.config,{maxSteps:1,pollMs:1}),/World settings changed/)
})

test('Korean metre projection agrees with independent GDAL checkpoints and round trips',()=>{
 const samples=[[[127.5,38],[0,0]],[[126.978,37.5665],[-46098.83468784846,47967.919020912144]],[[129.0756,35.1796],[143467.37966457335,311718.0179284923]],[[126.53,33.36],[-90245.29812814272,514197.1889302535]]]
 for(const [point,expected] of samples){const position=projectKorea(...point);for(let i=0;i<2;i++)assert.ok(Math.abs(position[i]-expected[i])<.001);const back=unprojectKorea(...position);for(let i=0;i<2;i++)assert.ok(Math.abs(back[i]-point[i])<1e-7)}
 const p=37.5*Math.PI/180,l=127*Math.PI/180,a=6378137,e2=.0066943799901413165,n=a/Math.sqrt(1-e2*Math.sin(p)**2),h=100
 const ecef=[(n+h)*Math.cos(p)*Math.cos(l),(n+h)*Math.cos(p)*Math.sin(l),(n*(1-e2)+h)*Math.sin(p)]
 assert.ok(Math.abs(ecefToWorld(ecef)[1]-164)<.001)
 const next=nextMinecraftRegion(null,()=>true);assert.deepEqual(nextMinecraftRegion({x:next.rx,z:next.rz},()=>true),next)
})

test('world parts retain local regions through failed cloud manifest verification and resume without uploading twice',async t=>{
 const f=await fixture(t),options=minecraftOptions(f.config)
 await mkdir(options.directory)
 const store=new MinecraftExportStore(join(options.directory,'progress.db'));t.after(()=>store.close())
 const region=join(options.directory,'build','Waytrace-Korea','region','r.-1.2.mca')
 await writeJavaRegion({path:region,regionX:-1,regionZ:2,columns:[{x:-1,y:100,z:1024,block:'minecraft:white_concrete'}]})
 store.db.prepare('INSERT INTO regions(rx,rz,hash) VALUES(?,?,?)').run(-1,2,await fileHash(region))
 let fail=true;const calls=[]
 const upload=async(_config,path,name)=>{calls.push(name);if(name==='manifest.json'&&fail)throw Error('cloud manifest verification failed');return{size:(await readFile(path)).length,md5:await fileHash(path,'md5'),sha256:await fileHash(path)}}
 await assert.rejects(flushMinecraftParts(f.config,options,store,undefined,true,upload),/verification failed/)
 assert.ok((await readFile(region)).length>8192)
 assert.equal(store.db.prepare('SELECT state FROM parts').get().state,'uploaded')
 const tar=join(options.directory,'parts','part-00000001.tar.gz')
 const {stdout}=await promisify(execFile)('tar',['-tzf',tar])
 assert.equal(stdout.trim(),'Waytrace-Korea/region/r.-1.2.mca')
 fail=false
 await flushMinecraftParts(f.config,options,store,undefined,true,upload)
 assert.deepEqual(calls,['parts/part-00000001.tar.gz','manifest.json','manifest.json'])
 assert.deepEqual({...store.db.prepare('SELECT state,cleaned FROM parts').get()},{state:'published',cleaned:1})
 await assert.rejects(readFile(region),{code:'ENOENT'});await assert.rejects(readFile(tar),{code:'ENOENT'})
 assert.equal(JSON.parse(await readFile(join(options.directory,'manifest.json'),'utf8')).parts.length,1)
})

test('omitted world destination resolves to a Drive remote and upload hashes are checked',async t=>{
 const f=await fixture(t),fake=join(f.directory,'rclone.mjs'),artifact=join(f.directory,'artifact.tar.gz'),stored=join(f.directory,'remote-object')
 await writeFile(artifact,'generated-world-only')
 await writeFile(fake,'#!'+process.execPath+'\n'+`import{readFileSync,writeFileSync,statSync}from'node:fs';import{createHash}from'node:crypto';const a=process.argv.slice(2),prefix='gdrive:Waytrace-Minecraft-Korea-1m-v1/';if(a[0]==='copyto'){if(!a[2].startsWith(prefix))process.exit(5);writeFileSync(${JSON.stringify(stored)},readFileSync(a[1]));}else if(a[0]==='lsjson'){if(!a[1].startsWith(prefix))process.exit(5);const data=readFileSync(${JSON.stringify(stored)});console.log(JSON.stringify({Size:data.length,Hashes:{md5:createHash('md5').update(data).digest('hex')}}))}else process.exit(6);`)
 await chmod(fake,0o700)
 f.config.mapArchive.rclonePath=fake;delete f.config.minecraftExport.remote
 const result=await uploadMinecraftArtifact(f.config,artifact,'world.tar.gz')
 assert.equal(result.sha256,await fileHash(artifact));assert.equal(result.size,20)
 await assert.rejects(uploadMinecraftArtifact(f.config,artifact,'../server.json'))
})

test('building indexing retains instanced metadata and inherited additive geometry',async t=>{
 const f=await fixture(t),options=minecraftOptions(f.config);await mkdir(options.directory)
 const store=new MinecraftExportStore(join(options.directory,'progress.db'));t.after(()=>store.close())
 const first=identityMatrix(),second=identityMatrix();second[12]=10
 const documents=new Map([
  [modelKey('TG9ENA.json'),{root:{refine:'ADD',children:[{transform:first,content:{uri:'TG9ENA/shared.json'}},{transform:second,content:{uri:'TG9ENA/shared.json'}}]}}],
  [modelKey('TG9ENA/shared.json'),{root:{content:{uri:'parent.b3dm'},children:[{content:{uri:'child.b3dm'}}]}}],
 ])
 const reader={read:async(_ns,key)=>documents.has(key)?Buffer.from(JSON.stringify(documents.get(key))):null,entry:()=>({state:'verified'})}
 await prepareMinecraftModelIndex(store,reader)
 assert.equal(store.db.prepare('SELECT count(*) AS n FROM metadata').get().n,3)
 const models=store.db.prepare('SELECT path,transform FROM models').all()
 assert.equal(models.length,4);assert.equal(models.filter(m=>m.path.endsWith('/parent.b3dm')).length,2)
 assert.equal(store.get('indexed'),true)
})

test('unsupported 3D links block completion rather than silently dropping a building',async t=>{
 const f=await fixture(t),options=minecraftOptions(f.config);await mkdir(options.directory)
 const store=new MinecraftExportStore(join(options.directory,'progress.db'));t.after(()=>store.close())
 const reader={read:async()=>Buffer.from(JSON.stringify({root:{content:{uri:'https://other.invalid/missing.b3dm'}}})),entry:()=>null}
 await assert.rejects(prepareMinecraftModelIndex(store,reader),/Unsupported 3D content link/)
 assert.equal(store.get('indexed'),null)
})

import { readFile,writeFile,rename,mkdir,rm,stat,statfs } from 'node:fs/promises'
import { dirname,join,resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { MinecraftArchive,modelKey,fileHash,uploadMinecraftArtifact } from './minecraft-archive.mjs'
import { archiveOptions } from './map-archive.mjs'
import { validateArchiveOptions } from './archive-remote.mjs'
import { createKoreaMask,KOREA_BOUNDS,tileRange,tileBounds } from './korea-precache-plan.mjs'
import { validVworldPath } from './vworld.mjs'
import { projectKorea,regionBounds,ecefToWorld,identityMatrix,multiplyMatrices,transformPoint } from './minecraft-geo.mjs'
import { minecraftPalette,blockForColor } from './minecraft-palette.mjs'
import { writeJavaRegion,writeJavaWorld } from './minecraft-world.mjs'
import { voxelizeB3dm } from './minecraft-model.mjs'
import { prepareMinecraftRoads,ROAD_SOURCE } from './minecraft-roads.mjs'

const execute=promisify(execFile),WORLD='Waytrace-Korea',GiB=1024**3
const pause=(ms,signal)=>new Promise(resolve=>{if(signal?.aborted)return resolve();const done=()=>{clearTimeout(timer);signal?.removeEventListener('abort',done);resolve()},timer=setTimeout(done,ms);signal?.addEventListener('abort',done,{once:true})})
async function atomicJson(path,value){await writeFile(path+'.next',JSON.stringify(value,null,2)+'\n',{mode:0o600});await rename(path+'.next',path)}
export function minecraftOptions(config){
  if(config.minecraftExport?.enabled!==true)return null
  const archive=archiveOptions(config)
  if(!archive)throw Error('Minecraft export requires the Drive archive')
  const options={directory:join(dirname(config.databasePath),'minecraft-export'),remote:'gdrive:Waytrace-Minecraft-Korea-1m-v1',edition:'java',packCacheBytes:GiB,regionsPerPart:32,minFreeBytes:15*GiB,...config.minecraftExport}
  const checked=validateArchiveOptions({...archive,...options,enabled:true})
  if(options.edition!=='java'||options.remote===archive.remote||options.remote.startsWith(archive.remote+'/')||archive.remote.startsWith(options.remote+'/'))throw Error('A separate Java world output folder is required')
  if(checked.directory===archive.directory||checked.directory.startsWith(archive.directory+'/')||archive.directory.startsWith(checked.directory+'/'))throw Error('World output must be separate from map storage')
  if(!Number.isSafeInteger(options.packCacheBytes)||options.packCacheBytes<512*1024**2||options.packCacheBytes>8*GiB||!Number.isInteger(options.regionsPerPart)||options.regionsPerPart<1||options.regionsPerPart>64)throw Error('Invalid world staging limits')
  return{...options,directory:checked.directory,rclonePath:archive.rclonePath}
}

/** Check completion, never a percentage or a timer estimate. No user/timeline DB is opened. */
export async function minecraftReadiness(config){
  const options=minecraftOptions(config)
  if(!options||config.koreaPrecache?.enabled!==true)return{ready:false,reason:'source-not-configured'}
  const source=join(config.koreaPrecache.directory??join(dirname(config.databasePath),'korea-precache'),'status.json')
  let progress,archive
  try{progress=JSON.parse(await readFile(source,'utf8'));archive=JSON.parse(await readFile(join(archiveOptions(config).directory,'status.json'),'utf8'))}catch{return{ready:false,reason:'waiting-for-source-status'}}
  if(progress.maxSatelliteZoom!==19||progress.lanes?.satellite?.state!=='complete'||progress.lanes?.models?.state!=='complete')return{ready:false,reason:'waiting-for-national-cache'}
  if(progress.counters?.unstorable)return{ready:false,reason:'source-policy-prevents-complete-archive'}
  if(progress.queue?.some(row=>!['done','missing'].includes(row.status)))return{ready:false,reason:'source-has-unfinished-or-invalid-models'}
  if(archive.scanning||archive.scanError||archive.pending||archive.invalidations||archive.packs?.some(p=>p.state!=='verified'))return{ready:false,reason:'waiting-for-drive-verification'}
  if(!archive.packs?.some(p=>p.state==='verified'&&p.entries>0))return{ready:false,reason:'waiting-for-drive-data'}
  let catalog
  try{
    catalog=new DatabaseSync(join(archiveOptions(config).directory,'catalog.db'),{readOnly:true})
    if(catalog.prepare("SELECT value FROM counters WHERE key='pending'").get()?.value||catalog.prepare("SELECT 1 FROM packs WHERE state<>'verified' LIMIT 1").get()||catalog.prepare('SELECT 1 FROM tombstones WHERE at>uploaded_at LIMIT 1').get())return{ready:false,reason:'waiting-for-drive-verification'}
  }catch{return{ready:false,reason:'waiting-for-drive-index'}}finally{catalog?.close()}
  return{ready:true,reason:'ready',sourceUpdatedAt:progress.updatedAt}
}

export class MinecraftExportStore{
  constructor(path){this.db=new DatabaseSync(path);this.db.exec(`PRAGMA journal_mode=WAL;PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS metadata(id INTEGER PRIMARY KEY,path TEXT NOT NULL,transform TEXT NOT NULL,bounds TEXT,refine TEXT NOT NULL DEFAULT 'REPLACE',done INTEGER NOT NULL DEFAULT 0,UNIQUE(path,transform,refine));
    CREATE TABLE IF NOT EXISTS models(id INTEGER PRIMARY KEY,path TEXT NOT NULL,transform TEXT NOT NULL,UNIQUE(path,transform));
    CREATE VIRTUAL TABLE IF NOT EXISTS model_bounds USING rtree(id,minx,maxx,minz,maxz);
    CREATE TABLE IF NOT EXISTS regions(rx INTEGER NOT NULL,rz INTEGER NOT NULL,hash TEXT NOT NULL,part INTEGER,PRIMARY KEY(rx,rz));
    CREATE TABLE IF NOT EXISTS parts(id INTEGER PRIMARY KEY,state TEXT NOT NULL,info TEXT,cleaned INTEGER NOT NULL DEFAULT 0);`)}
  get(key,fallback=null){const row=this.db.prepare('SELECT value FROM state WHERE key=?').get(key);return row?JSON.parse(row.value):fallback}
  set(key,value){this.db.prepare('INSERT INTO state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value))}
  close(){this.db.close()}
}
function projectedBounds(bounds){const points=[];for(const lon of [bounds[0],(bounds[0]+bounds[2])/2,bounds[2]])for(const lat of [bounds[1],(bounds[1]+bounds[3])/2,bounds[3]])points.push(projectKorea(lon,lat));return[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))]}
function nodeBounds(node,transform,fallback){
  const region=node.boundingVolume?.region
  if(region?.length>=4)return region.slice(0,4).map(n=>n*180/Math.PI)
  const box=node.boundingVolume?.box
  if(box?.length===12){const points=[];for(const a of [-1,1])for(const b of [-1,1])for(const c of [-1,1]){const ecef=transformPoint(transform,[box[0]+a*box[3]+b*box[6]+c*box[9],box[1]+a*box[4]+b*box[7]+c*box[10],box[2]+a*box[5]+b*box[8]+c*box[11]]);const [x,,z]=ecefToWorld(ecef);points.push([x,z])}return{projected:[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))]}}
  return fallback
}
function modelLink(uri,path){if(typeof uri!=='string')return null;const url=new URL(uri,'https://models.invalid/'+path),next=decodeURIComponent(url.pathname.slice(1));return url.origin==='https://models.invalid'&&!url.search&&!url.hash&&validVworldPath(next)?next:null}

export async function prepareMinecraftModelIndex(store,reader,signal){
  if(store.get('indexed'))return
  const sourceDirectory=store.get('sourceDirectory')
  const source=sourceDirectory?new DatabaseSync(join(sourceDirectory,'progress.db'),{readOnly:true}):null
  try{
  store.db.prepare('INSERT OR IGNORE INTO metadata(path,transform,bounds) VALUES(?,?,?)').run('TG9ENA.json',JSON.stringify(identityMatrix()),JSON.stringify(KOREA_BOUNDS))
  for(;;){
    if(signal?.aborted)return
    const job=store.db.prepare('SELECT * FROM metadata WHERE done=0 ORDER BY id LIMIT 1').get()
    if(!job)break
    const raw=await reader.read('models',modelKey(job.path))
    if(!raw)throw Error('A completed metadata tile is absent from the verified Drive archive')
    const doc=JSON.parse(raw.toString('utf8')),parent=JSON.parse(job.transform),fallback=job.bounds?JSON.parse(job.bounds):KOREA_BOUNDS
    const visit=(node,transform,bounds,depth=0,inheritedRefine='REPLACE')=>{
      if(!node||depth>64)throw Error('Invalid 3D hierarchy')
      if(node.transform&&(!Array.isArray(node.transform)||node.transform.length!==16||!node.transform.every(Number.isFinite)))throw Error('Invalid tile transform')
      const matrix=node.transform?multiplyMatrices(transform,node.transform):transform,nextBounds=nodeBounds(node,matrix,bounds)
      const geographic=Array.isArray(nextBounds)?nextBounds:null
      if(geographic&&(geographic[2]<KOREA_BOUNDS[0]||geographic[0]>KOREA_BOUNDS[2]||geographic[3]<KOREA_BOUNDS[1]||geographic[1]>KOREA_BOUNDS[3]))return false
      const refine=node.refine??inheritedRefine
      if(!['ADD','REPLACE'].includes(refine)||node.contents)throw Error('Unsupported 3D refinement or multiple contents')
      let children=false
      for(const child of node.children??[])children=visit(child,matrix,nextBounds,depth+1,refine)||children
      const uri=node.content?.uri??node.content?.url,path=modelLink(uri,job.path)
      if(uri&&(!path||!/(?:\.json|\.b3dm|\.glb|\.gltf)$/.test(path)))throw Error('Unsupported 3D content link')
      if(path?.endsWith('.json')){store.db.prepare('INSERT OR IGNORE INTO metadata(path,transform,bounds,refine) VALUES(?,?,?,?)').run(path,JSON.stringify(matrix),JSON.stringify(nextBounds),refine);return true}
      if(path&&/\.(b3dm|glb|gltf)$/.test(path)&&(!children||refine==='ADD')){
        if(!reader.entry('models',modelKey(path))){
          if(source?.prepare('SELECT status FROM jobs WHERE path=?').get(path)?.status==='missing')return children
          throw Error('A source building is not yet verified in Drive')
        }
        const b=geographic?projectedBounds([Math.max(geographic[0],KOREA_BOUNDS[0]),Math.max(geographic[1],KOREA_BOUNDS[1]),Math.min(geographic[2],KOREA_BOUNDS[2]),Math.min(geographic[3],KOREA_BOUNDS[3])]):nextBounds.projected
        store.db.prepare('INSERT OR IGNORE INTO models(path,transform) VALUES(?,?)').run(path,JSON.stringify(matrix))
        const id=store.db.prepare('SELECT id FROM models WHERE path=? AND transform=?').get(path,JSON.stringify(matrix)).id
        store.db.prepare('INSERT OR REPLACE INTO model_bounds VALUES(?,?,?,?,?)').run(id,b[0]-1,b[2]+1,b[1]-1,b[3]+1)
        return true
      }
      return children
    }
    store.db.exec('BEGIN IMMEDIATE')
    try{visit(doc.root??doc,parent,fallback,0,job.refine);store.db.prepare('UPDATE metadata SET done=1 WHERE id=?').run(job.id);store.db.exec('COMMIT')}catch(error){store.db.exec('ROLLBACK');throw error}
  }
  store.set('indexed',true)
  }finally{source?.close()}
}

function worldRange(){const b=projectedBounds(KOREA_BOUNDS);return{x0:Math.floor(b[0]/512),z0:Math.floor(b[1]/512),x1:Math.floor(b[2]/512),z1:Math.floor(b[3]/512)}}
export function nextMinecraftRegion(cursor,mask){const r=worldRange();let x=cursor?.x??r.x0,z=cursor?.z??r.z0;while(z<=r.z1){const rx=x,rz=z;x++;if(x>r.x1){x=r.x0;z++}if(mask(regionBounds(rx,rz)))return{rx,rz,cursor:{x,z}}}return null}

async function buildRegion(config,options,store,reader,region,signal){
  const directory=join(options.directory,'build',WORLD),imageDir=join(options.directory,'images')
  await mkdir(join(directory,'region'),{recursive:true,mode:0o700});await rm(imageDir,{recursive:true,force:true});await mkdir(imageDir,{recursive:true,mode:0o700})
  const images=[],bounds=regionBounds(region.rx,region.rz),range=tileRange(19,bounds)
  const boundary=JSON.parse(await readFile(new URL('./data/korea-preload-boundary.geojson',import.meta.url))),mask=createKoreaMask(boundary)
  const source=new DatabaseSync(join(store.get('sourceDirectory'),'progress.db'),{readOnly:true})
  try{
  for(let x=range.x0;x<=range.x1;x++)for(let y=range.y0;y<=range.y1;y++){
    if(signal?.aborted)throw Error('World conversion stopped')
    const key=`vworld-19-${x}-${y}`,body=await reader.read('raster',key)
    if(body){const path=join(imageDir,key+'.image');await writeFile(path,body,{mode:0o600});images.push({z:19,x,y,path})}
    else if(mask(tileBounds(19,x,y))&&!source.prepare('SELECT 1 FROM missing_tiles WHERE key=?').get(key))throw Error('A required satellite tile is absent from the verified Drive archive')
  }
  }finally{source.close()}
  const rasterPath=join(options.directory,'surface.bin')
  // The raster process uses an explicit request file so no large data travels in command arguments.
  const request={regionX:region.rx,regionZ:region.rz,size:512,groundDirectory:config.groundTerrain?.directory,images,palette:minecraftPalette,outputPath:rasterPath,...(store.get('roads')?{roadsDatabase:store.get('roads').database}:{})}
  const requestPath=join(options.directory,'raster-request.json');await atomicJson(requestPath,request)
  await execute(config.groundTerrain?.pythonPath??'python3',[fileURLToPath(new URL('./minecraft-raster.py',import.meta.url)),requestPath],{signal,timeout:120000,maxBuffer:1024**2})
  const surface=await readFile(rasterPath);if(surface.length!==512*512*3)throw Error('Invalid generated terrain')
  const columns=function*(){for(let z=0;z<512;z++)for(let x=0;x<512;x++){const i=(z*512+x)*3,index=surface[i+2];if(!minecraftPalette[index])throw Error('Invalid terrain palette');yield{x:region.rx*512+x,z:region.rz*512+z,y:surface.readInt16LE(i),block:minecraftPalette[index].block}}}
  const blocks=new Map(),clip={x0:region.rx*512,z0:region.rz*512,x1:(region.rx+1)*512,z1:(region.rz+1)*512,minY:-64,maxY:2031}
  const models=store.db.prepare('SELECT m.* FROM models m JOIN model_bounds b ON b.id=m.id WHERE b.minx<? AND b.maxx>=? AND b.minz<? AND b.maxz>=? ORDER BY m.id').all(clip.x1,clip.x0,clip.z1,clip.z0)
  for(const model of models){
    const body=await reader.read('models',modelKey(model.path));if(!body)throw Error('Indexed building is absent from Drive')
    await voxelizeB3dm(body,{transform:JSON.parse(model.transform),project:ecefToWorld,clip,pythonPath:config.groundTerrain?.pythonPath??'python3',emit:voxel=>{if(blocks.size>=4000000)throw Error('Building voxel staging limit reached');const {x,y,z,color}=voxel;blocks.set(`${x},${y},${z}`,{x,y,z,block:blockForColor(color)})}})
  }
  const path=join(directory,'region',`r.${region.rx}.${region.rz}.mca`)
  await writeJavaRegion({path,regionX:region.rx,regionZ:region.rz,columns:columns(),blocks:blocks.values(),minY:-64,height:2096})
  const hash=await fileHash(path)
  store.db.exec('BEGIN IMMEDIATE')
  try{store.db.prepare('INSERT INTO regions(rx,rz,hash) VALUES(?,?,?)').run(region.rx,region.rz,hash);store.set('regions',store.get('regions',0)+1);store.set('cursor',region.cursor);store.db.exec('COMMIT')}catch(error){store.db.exec('ROLLBACK');throw error}
  await rm(imageDir,{recursive:true,force:true});await rm(rasterPath,{force:true});await rm(requestPath,{force:true})
}

async function publishManifest(config,options,store,signal,upload=uploadMinecraftArtifact){
  const path=join(options.directory,'manifest.json'),parts=store.db.prepare("SELECT id,info FROM parts WHERE state IN ('uploaded','published') ORDER BY id").all().map(row=>({name:`parts/part-${String(row.id).padStart(8,'0')}.tar.gz`,...JSON.parse(row.info)}))
  const roads=store.get('roads'),roadInfo=roads?Object.fromEntries(Object.entries(roads).filter(([key])=>key!=='database')):null
  await atomicJson(path,{version:1,edition:'java',scaleMetersPerBlock:1,projection:'EPSG:5179',world:WORLD,state:store.get('complete')?'complete':'building',bootstrap:store.get('bootstrap'),parts,roads:roadInfo,attribution:'Satellite/3D: VWorld, MOLIT. Ground: FABDEM V1-2, CC BY-NC-SA 4.0. Roads: © OpenStreetMap contributors, ODbL 1.0, Geofabrik extract. Personal noncommercial use.'})
  await upload(config,path,'manifest.json',{signal})
}
export async function flushMinecraftParts(config,options,store,signal,force=false,upload=uploadMinecraftArtifact){
  const build=join(options.directory,'build'),spool=join(options.directory,'parts')
  const cleanup=async()=>{
    for(const part of store.db.prepare("SELECT id FROM parts WHERE state='published' AND cleaned=0").all()){
      for(const row of store.db.prepare('SELECT rx,rz FROM regions WHERE part=?').all(part.id))await rm(join(build,WORLD,'region',`r.${row.rx}.${row.rz}.mca`),{force:true})
      await rm(join(spool,`part-${String(part.id).padStart(8,'0')}.tar.gz`),{force:true})
      store.db.prepare('UPDATE parts SET cleaned=1 WHERE id=?').run(part.id)
    }
  }
  await cleanup()
  let part=store.db.prepare("SELECT * FROM parts WHERE state<>'published' ORDER BY id LIMIT 1").get()
  if(!part){
    const rows=store.db.prepare('SELECT * FROM regions WHERE part IS NULL ORDER BY rz,rx LIMIT ?').all(options.regionsPerPart)
    if(!rows.length||!force&&rows.length<options.regionsPerPart)return
    for(const row of rows)if(await fileHash(join(build,WORLD,'region',`r.${row.rx}.${row.rz}.mca`))!==row.hash)throw Error('Generated region integrity check failed')
    const id=store.db.prepare('SELECT coalesce(max(id),0)+1 AS id FROM parts').get().id
    await mkdir(spool,{recursive:true,mode:0o700})
    const path=join(spool,`part-${String(id).padStart(8,'0')}.tar.gz`)
    await execute('tar',['--sort=name','--mtime=@0','--owner=0','--group=0','--numeric-owner','-czf',path,'-C',build,'--',...rows.map(r=>`${WORLD}/region/r.${r.rx}.${r.rz}.mca`)],{signal,timeout:600000,maxBuffer:1024**2})
    store.db.exec('BEGIN IMMEDIATE')
    try{store.db.prepare("INSERT INTO parts(id,state) VALUES(?,'ready')").run(id);for(const row of rows)store.db.prepare('UPDATE regions SET part=? WHERE rx=? AND rz=?').run(id,row.rx,row.rz);store.db.exec('COMMIT')}catch(error){store.db.exec('ROLLBACK');throw error}
    part={id,state:'ready'}
  }
  const name=`part-${String(part.id).padStart(8,'0')}.tar.gz`,path=join(spool,name)
  if(part.state==='ready'){const info=await upload(config,path,'parts/'+name,{signal});store.db.prepare("UPDATE parts SET state='uploaded',info=? WHERE id=?").run(JSON.stringify(info),part.id)}
  await publishManifest(config,options,store,signal,upload)
  store.db.prepare("UPDATE parts SET state='published' WHERE id=?").run(part.id)
  store.set('uploadedParts',store.get('uploadedParts',0)+1)
  await cleanup()
}

async function bootstrap(config,options,store,signal){
  if(store.get('bootstrap'))return
  const base=join(options.directory,'bootstrap'),world=join(base,WORLD),[x,z]=projectKorea(126.978,37.5665)
  await mkdir(world,{recursive:true,mode:0o700});await writeJavaWorld(world,{name:'Waytrace Korea 1m',spawn:[Math.round(x),160,Math.round(z)],minY:-64,height:2096})
  await writeFile(join(world,'README.txt'),'Waytrace Korea — Java Edition. One block is one projected metre (EPSG:5179).\nExtract world.tar.gz and ALL parts/*.tar.gz into the same folder, then move Waytrace-Korea into Minecraft saves. manifest.json must say complete before the nationwide world is finished.\nOriginal 3D models determine building shape and wall colours; unavailable models are not invented. Missing imagery/terrain uses stone.\nTerrain: FABDEM V1-2, https://doi.org/10.5523/bris.s5hqmjcdj8yo2ibzi9b4ew3sn — CC BY-NC-SA 4.0. Personal noncommercial use.\nSatellite/3D: VWorld (MOLIT), https://www.vworld.kr/.\n',{mode:0o600})
  if(store.get('roads'))await writeFile(join(world,'ROADS.txt'),'Road layout: © OpenStreetMap contributors, ODbL 1.0. https://www.openstreetmap.org/copyright\nSource: Geofabrik South Korea extract, '+ROAD_SOURCE+'\nCarriageways, mapped sidewalks, crossings and lane separators are approximated at 1m. Missing widths/lane counts are estimated. Bridge/tunnel markings without reliable heights are left to original 3D geometry.\n',{mode:0o600})
  const path=join(options.directory,'world.tar.gz');await execute('tar',['--sort=name','--mtime=@0','--owner=0','--group=0','--numeric-owner','-czf',path,'-C',base,WORLD],{signal,timeout:60000,maxBuffer:1024**2})
  const info=await uploadMinecraftArtifact(config,path,'world.tar.gz',{signal});store.set('bootstrap',info)
  await publishManifest(config,options,store,signal);await rm(base,{recursive:true,force:true});await rm(path,{force:true})
}

export async function runMinecraftExport(config,{signal,maxSteps=Infinity,pollMs=60000}={}){
  const options=minecraftOptions(config);if(!options)throw Error('Minecraft export is not enabled')
  await mkdir(options.directory,{recursive:true,mode:0o700})
  const statusPath=join(options.directory,'status.json'),store=new MinecraftExportStore(join(options.directory,'progress.db'))
  let reader,steps=0
  const publish=async(state,extra={})=>atomicJson(statusPath,{state,edition:'java',scaleMetersPerBlock:1,regions:store.get('regions',0),uploadedParts:store.get('uploadedParts',0),roads:store.get('roads')?{prepared:true,ways:store.get('roads').ways,preparedAt:store.get('roads').preparedAt}:null,...extra,updatedAt:new Date().toISOString()})
  try{
    if(store.get('finalPublished')){await publish('complete');return}
    store.set('sourceDirectory',config.koreaPrecache?.directory??join(dirname(config.databasePath),'korea-precache'))
    const fingerprint=createHash('sha256').update(JSON.stringify({remote:options.remote,version:2,height:2096,projection:'EPSG:5179',palette:minecraftPalette,roads:options.roads?.enabled===true?ROAD_SOURCE:null})).digest('hex')
    if(store.get('fingerprint',fingerprint)!==fingerprint&&store.get('started'))throw Error('World settings changed; a new output folder is required')
    store.set('fingerprint',fingerprint)
    const boundary=JSON.parse(await readFile(new URL('./data/korea-preload-boundary.geojson',import.meta.url))),mask=createKoreaMask(boundary)
    while(!signal?.aborted&&steps++<maxSteps){
      try{
        if(options.roads?.enabled===true&&!store.get('roads')){await publish('preparing-roads');store.set('roads',await prepareMinecraftRoads(config,options,{signal}))}
        if(!store.get('started')){const ready=await minecraftReadiness(config);if(!ready.ready){await publish('waiting-for-maps',{reason:ready.reason});await pause(pollMs,signal);continue}store.set('started',new Date().toISOString())}
        const disk=await statfs(options.directory)
        const space=disk.bavail*disk.bsize>=options.minFreeBytes+512*1024**2
        // Finish durable uploads before pausing; their cleanup can restore free space.
        await flushMinecraftParts(config,options,store,signal,!space)
        const after=await statfs(options.directory)
        if(after.bavail*after.bsize<options.minFreeBytes+512*1024**2){await publish('disk-reserve');await pause(pollMs,signal);continue}
        if(!reader){reader=new MinecraftArchive(config,join(options.directory,'map-packs'),{maxBytes:options.packCacheBytes,minFreeBytes:options.minFreeBytes,signal});await reader.prepare()}
        await publish('indexing-models');await prepareMinecraftModelIndex(store,reader,signal)
        if(signal?.aborted)break
        await bootstrap(config,options,store,signal);await flushMinecraftParts(config,options,store,signal)
        const next=nextMinecraftRegion(store.get('cursor'),mask)
        if(!next){await flushMinecraftParts(config,options,store,signal,true);store.set('complete',true);await publishManifest(config,options,store,signal);store.set('finalPublished',true);await publish('complete');return}
        await publish('building',{region:[next.rx,next.rz]});await buildRegion(config,options,store,reader,next,signal);await flushMinecraftParts(config,options,store,signal)
      }catch(error){if(signal?.aborted)break;await publish('retry-wait',{reason:error.message});await pause(pollMs,signal)}
    }
    if(signal?.aborted)await publish('stopped')
  }finally{reader?.close();store.close()}
}
async function main(){process.umask(0o077);const config=JSON.parse(await readFile(process.env.WAYTRACE_CONFIG??`${process.env.HOME}/.config/waytrace/server.json`,'utf8'));if(process.argv[2]==='status'){const options=minecraftOptions(config);console.log(await readFile(join(options.directory,'status.json'),'utf8'));return}if(process.argv[2]!=='run')throw Error('Use minecraft-export.mjs run or status');const controller=new AbortController();for(const s of ['SIGTERM','SIGINT'])process.on(s,()=>controller.abort());await runMinecraftExport(config,{signal:controller.signal})}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(()=>{console.error('Minecraft export failed; check the private configuration and export status');process.exitCode=1})

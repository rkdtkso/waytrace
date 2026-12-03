import { readFile,mkdir,open,stat,statfs,readdir,rm,rename,chmod,utimes } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { ArchiveCatalog,archiveKey } from './archive-store.mjs'
import { archiveOptions,rawCachePaths,decodeArchiveRecord,RECORD_LIMIT } from './map-archive.mjs'

const execute=promisify(execFile)
export async function fileHash(path,algorithm='sha256'){const hash=createHash(algorithm);for await(const bytes of createReadStream(path))hash.update(bytes);return hash.digest('hex')}
export const modelKey=path=>createHash('sha256').update(path).digest('hex')

/** Read only archived map bytes. Large immutable packs avoid a Drive request per small tile. */
export class MinecraftArchive {
  constructor(config,directory,{maxBytes=1024**3,minFreeBytes=15*1024**3,signal}={}){
    this.options=archiveOptions(config)
    if(!this.options)throw Error('A verified Drive map archive is required')
    this.catalog=new ArchiveCatalog(join(this.options.directory,'catalog.db'))
    this.paths=rawCachePaths(config);this.directory=directory;this.maxBytes=maxBytes;this.minFreeBytes=minFreeBytes;this.signal=signal;this.recent=new Map()
  }
  entry(namespace,key){const entry=this.catalog.get(namespace,key);return entry?.state==='verified'?entry:null}
  async prepare(){await mkdir(this.directory,{recursive:true,mode:0o700});for(const name of await readdir(this.directory))if(name.endsWith('.partial'))await rm(join(this.directory,name),{force:true})}
  async read(namespace,key){
    if(!archiveKey(namespace,key))throw Error('Invalid map identifier')
    const entry=this.entry(namespace,key)
    if(!entry)return null
    const raw=join(this.paths[namespace],key+(namespace==='models'?'.asset':'.tile'))
    try{const info=await stat(raw);if(info.size<=64*1024**2){const body=await readFile(raw);if('"'+createHash('sha256').update(body).digest('hex')+'"'===entry.etag)return body}}catch{}
    const path=await this.pack(entry.pack)
    if(entry.length<4||entry.length>RECORD_LIMIT||entry.offset<0||entry.offset+entry.length>entry.pack_bytes)throw Error('Invalid archived record')
    const file=await open(path,'r')
    try{const bytes=Buffer.alloc(entry.length);const result=await file.read(bytes,0,bytes.length,entry.offset);if(result.bytesRead!==bytes.length)throw Error('Incomplete map archive');return decodeArchiveRecord(namespace,bytes,entry).body}
    finally{await file.close()}
  }
  async pack(id){
    if(!/^[a-z0-9-]{1,100}$/.test(id))throw Error('Invalid map pack')
    const metadata=this.catalog.db.prepare("SELECT bytes,md5 FROM packs WHERE id=? AND state='verified'").get(id)
    if(!metadata||metadata.bytes>this.maxBytes)throw Error('Map pack exceeds conversion cache capacity')
    const path=join(this.directory,id+'.pack')
    if(this.recent.has(id)){const value=this.recent.get(id);this.recent.delete(id);if(Date.now()-value.touched>60000){await utimes(path,new Date(),new Date());value.touched=Date.now()}this.recent.set(id,value);return path}
    const entries=[];let total=0
    for(const name of await readdir(this.directory))if(name.endsWith('.pack')){const info=await stat(join(this.directory,name));entries.push({name,bytes:info.size,time:info.mtimeMs});total+=info.size}
    const additional=entries.some(e=>e.name===id+'.pack')?0:metadata.bytes
    for(const e of entries.sort((a,b)=>a.time-b.time)){if(total+additional<=this.maxBytes)break;if(e.name===id+'.pack')continue;await rm(join(this.directory,e.name),{force:true});this.recent.delete(e.name.slice(0,-5));total-=e.bytes}
    let valid=false
    try{valid=(await stat(path)).size===metadata.bytes&&await fileHash(path,'md5')===metadata.md5}catch{}
    if(!valid){
      const disk=await statfs(this.directory)
      if(disk.bavail*disk.bsize<this.minFreeBytes+metadata.bytes)throw Error('Disk reserve prevents map pack staging')
      const temp=path+'.partial'
      try{
        await execute(this.options.rclonePath,['copyto',`${this.options.remote}/packs/${id}.pack`,temp,'--checksum','--retries','3','--low-level-retries','3'],{signal:this.signal,timeout:600000,maxBuffer:1024**2})
        if((await stat(temp)).size!==metadata.bytes||await fileHash(temp,'md5')!==metadata.md5)throw Error('Map pack checksum mismatch')
        await rename(temp,path);await chmod(path,0o600)
      }catch{await rm(temp,{force:true});throw Error('Archived map download failed; conversion checkpoint retained')}
    }
    await utimes(path,new Date(),new Date());this.recent.set(id,{bytes:metadata.bytes,touched:Date.now()})
    return path
  }
  close(){this.catalog.close()}
}

/** Upload only generated artifacts; never synchronise a cache/config directory. */
export async function uploadMinecraftArtifact(config,path,name,{signal}={}){
  if(!/^(?:parts\/part-[0-9]{8}\.tar\.gz|world\.tar\.gz|manifest\.json|README\.txt)$/.test(name))throw Error('Invalid world artifact name')
  const options=config.minecraftExport,archive=archiveOptions(config),remote=options.remote??'gdrive:Waytrace-Minecraft-Korea-1m-v1'
  if(!/^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(remote))throw Error('Invalid Minecraft Drive destination')
  const size=(await stat(path)).size,md5=await fileHash(path,'md5')
  try{
    await execute(archive.rclonePath,['copyto',path,`${remote}/${name}`,'--checksum','--retries','3','--low-level-retries','3',...(name.startsWith('parts/')?['--immutable']:[])],{signal,timeout:600000,maxBuffer:1024**2})
    const {stdout}=await execute(archive.rclonePath,['lsjson',`${remote}/${name}`,'--stat','--hash'],{signal,timeout:60000,maxBuffer:1024**2})
    const value=JSON.parse(stdout),hashes=Object.fromEntries(Object.entries(value.Hashes??{}).map(([k,v])=>[k.toLowerCase(),v]))
    if(value.Size!==size||hashes.md5!==md5)throw Error('World upload verification failed')
    return{size,md5,sha256:await fileHash(path)}
  }catch{throw Error('World upload or verification failed; local part retained')}
}

import { mkdir,readFile,writeFile,rename,rm,stat,statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

const execute=promisify(execFile)
export const ROAD_SOURCE='https://download.geofabrik.de/asia/south-korea-latest.osm.pbf'
export async function prepareMinecraftRoads(config,options,{signal}={}){
  if(options.roads?.enabled!==true)return null
  const directory=join(options.directory,'roads'),database=join(directory,'roads.db'),manifest=join(directory,'source.json')
  await mkdir(directory,{recursive:true,mode:0o700})
  try{const existing=JSON.parse(await readFile(manifest,'utf8'));if(existing.version===1&&existing.ways>0&&(await stat(database)).size>0)return{...existing,database}}catch{}
  const free=await statfs(directory)
  if(free.bavail*free.bsize<options.minFreeBytes+4*1024**3)throw Error('Road preparation needs 4GiB temporary space above the disk reserve')
  const {stdout}=await execute('curl',['--fail','--location','--silent','--show-error','--max-time','60',ROAD_SOURCE+'.md5'],{signal,timeout:65000,maxBuffer:65536}).catch(()=>{throw Error('Road source checksum is unavailable')})
  const checksum=stdout.match(/^([a-f0-9]{32})\s+/i)?.[1]?.toLowerCase()
  if(!checksum)throw Error('Invalid road source checksum')
  const pbf=join(directory,'south-korea.osm.pbf'),temp=pbf+'.partial'
  try{
    const matches=async path=>{try{const hash=createHash('md5');for await(const bytes of createReadStream(path))hash.update(bytes);return hash.digest('hex')===checksum}catch{return false}}
    if(!await matches(pbf)){
      await execute('curl',['--fail','--location','--silent','--show-error','--max-time','1200','--max-filesize','1073741824','--output',temp,ROAD_SOURCE],{signal,timeout:1210000,maxBuffer:65536}).catch(()=>{throw Error('Road data download failed; retry retained')})
      if(!await matches(temp))throw Error('Road data checksum mismatch; retry a consistent snapshot')
      await rename(temp,pbf)
    }
    const {stdout}=await execute(config.groundTerrain?.pythonPath??'python3',[fileURLToPath(new URL('./minecraft_roads.py',import.meta.url)),'index',pbf,database],{signal,timeout:7200000,maxBuffer:1024**2,env:{...process.env,OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',GDAL_NUM_THREADS:'1'}})
    const info=JSON.parse(stdout.trim())
    if(info.version!==1||!Number.isSafeInteger(info.ways)||info.ways<1)throw Error('Invalid road index result')
    const metadata={...info,source:ROAD_SOURCE,md5:checksum,preparedAt:new Date().toISOString(),license:'ODbL-1.0',attribution:'© OpenStreetMap contributors; Geofabrik extract',rendering:'1m block approximation; missing widths/lane counts use class estimates'}
    await writeFile(manifest+'.next',JSON.stringify(metadata,null,2)+'\n',{mode:0o600});await rename(manifest+'.next',manifest)
    await rm(pbf,{force:true});return{...metadata,database}
  }finally{await rm(temp,{force:true})}
}

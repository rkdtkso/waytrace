import { mkdirSync } from 'node:fs'
import { readFile, open, utimes } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { ArchiveCatalog, archiveKey, archiveRevision } from './archive-store.mjs'
import { createArchiveRemote, validateArchiveOptions } from './archive-remote.mjs'

export const RECORD_LIMIT = 65 * 1024 * 1024
export function archiveOptions(config) {
  if (config.mapArchive?.enabled !== true) return null
  if(process.platform!=='linux')throw Error('The multi-process map archive requires Linux; ordinary disk caching is still available')
  const options = { directory: join(dirname(config.databasePath), 'map-archive'), packBytes: 128 * 1024 * 1024, maxStagingBytes: 512 * 1024 * 1024, minFreeBytes: 15 * 1024 ** 3, httpOrigin: 'http://127.0.0.1:5208', ...config.mapArchive }
  return validateArchiveOptions(options)
}
export function rawCachePaths(config) {
  const data = dirname(config.databasePath)
  return { raster: resolve(config.mapTileCache?.directory ?? join(data, 'map-tiles')), models: resolve(config.vworld?.cache?.directory ?? join(data, 'vworld-3d')) }
}
export function normalizeArchiveMeta(namespace, value, body) {
  if (!value || value.cacheable !== true || !Number.isFinite(value.expires) || value.size !== body.length || body.length > 64 * 1024 * 1024) return null
  if(namespace==='raster'){
    const jpeg=body.length>=3&&body[0]===255&&body[1]===216&&body[2]===255
    const png=body.length>=8&&body.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    const webp=body.length>=12&&body.toString('ascii',0,4)==='RIFF'&&body.toString('ascii',8,12)==='WEBP'
    if(!(value.contentType==='image/jpeg'&&jpeg||value.contentType==='image/png'&&png||value.contentType==='image/webp'&&webp))return null
  }
  const etag = `"${createHash('sha256').update(body).digest('hex')}"`
  if (etag !== value.etag || /no-store/i.test(value.headers?.['cache-control'] || '')) return null
  const allowed = namespace === 'raster' ? ['size','contentType','etag','upstreamETag','expires','cacheable'] : ['headers','cacheable','expires','allowStale','size','etag']
  const meta = Object.fromEntries(allowed.filter(k => value[k] !== undefined).map(k => [k, value[k]]))
  if (meta.headers) meta.headers = Object.fromEntries(Object.entries(meta.headers).filter(([k,v]) => ['cache-control','etag','last-modified','expires','age'].includes(k) && typeof v === 'string'))
  return meta
}
export function encodeArchiveRecord(namespace, value, body) {
  const meta = normalizeArchiveMeta(namespace, value, body)
  if (!meta) throw new Error('Map cache entry cannot be archived')
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(4)
  if (json.length > 16384) throw new Error('Map cache metadata is too large')
  header.writeUInt32LE(json.length)
  const chunks = [header, json, body], length = chunks.reduce((n,b) => n+b.length,0)
  return { chunks, length, etag: meta.etag, revision:archiveRevision(namespace,meta), checksum: createHash('sha256').update(header).update(json).update(body).digest('hex') }
}
export function decodeArchiveRecord(namespace, body, entry) {
  if (body.length !== entry.length || body.length < 4 || body.length > RECORD_LIMIT || createHash('sha256').update(body).digest('hex') !== entry.checksum) throw new Error('Archived map checksum mismatch')
  const size = body.readUInt32LE(0)
  if (size > 16384 || size + 4 > body.length) throw new Error('Invalid archived map record')
  const value = JSON.parse(body.toString('utf8', 4, 4 + size)), data = body.subarray(4 + size)
  const meta = normalizeArchiveMeta(namespace, value, data)
  if (!meta || meta.etag !== entry.etag || entry.revision&&archiveRevision(namespace,meta)!==entry.revision) throw new Error('Invalid archived map metadata')
  return { ...meta, body: data }
}

export function createMapArchive(config, { remote: injectedRemote } = {}) {
  const options = archiveOptions(config)
  if (!options) return null
  mkdirSync(options.directory, { recursive: true, mode: 0o700 })
  const catalog = new ArchiveCatalog(join(options.directory, 'catalog.db'))
  const remote = injectedRemote ?? createArchiveRemote(options)
  const paths = rawCachePaths(config), controller = new AbortController(), pending = new Map()
  const touched = new Map()
  let closed = false
  return {
    backlogBytes: () => catalog.backlogBytes(),
    spoolActive: () => !!options.uploadSpool && !catalog.getState('uploadSpoolComplete',false),
    async read(namespace, key) {
      if (closed || !archiveKey(namespace, key)) return null
      const token = `${namespace}:${key}`
      if (!pending.has(token)) pending.set(token, (async () => {
        const entry = catalog.get(namespace, key)
        if (!entry) return null
        if (entry.length < 4 || entry.length > RECORD_LIMIT || entry.offset < 0 || entry.offset + entry.length > entry.pack_bytes) return null
        let bytes
        if (entry.state === 'sealed') {
          let file
          try { file = await open(join(options.directory, 'staging', `${entry.pack}.pack`), 'r'); bytes = Buffer.alloc(entry.length); const { bytesRead } = await file.read(bytes, 0, entry.length, entry.offset); if (bytesRead !== bytes.length) return null }
          finally { await file?.close() }
        } else bytes = await remote.readRange(`packs/${entry.pack}.pack`, entry.offset, entry.length, { signal: AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]) })
        const current=catalog.get(namespace,key)
        if (!current||current.pack!==entry.pack||current.checksum!==entry.checksum) return null
        return decodeArchiveRecord(namespace, bytes, entry)
      })().catch(() => null).finally(() => pending.delete(token)))
      return pending.get(token)
    },
    async note(namespace,key,etag,group='',size=0,metadata) { if(!closed)catalog.note(namespace,key,etag,group,size,metadata) },
    async touch(namespace,key) {
      if(closed||!archiveKey(namespace,key))return
      const id=namespace+':'+key,now=Date.now()
      if(now-(touched.get(id)??0)<60000)return
      touched.delete(id);touched.set(id,now);if(touched.size>2048)touched.delete(touched.keys().next().value)
      const time=new Date(now),extension=namespace==='models'?'.asset':'.tile'
      await Promise.all([utimes(join(paths[namespace],key+extension),time,time),utimes(join(paths[namespace],key+'.json'),time,time)]).catch(()=>{})
    },
    async canEvict(namespace,key,etag,metadata) { return !closed&&catalog.canEvict(namespace,key,etag,metadata) },
    async forget(namespace, key) { if (!closed) catalog.forget(namespace, key) },
    async status() {
      try { return JSON.parse(await readFile(join(options.directory, 'status.json'), 'utf8')) }
      catch { return { state: 'starting', ...catalog.stats() } }
    },
    close() { if (!closed) { closed = true; controller.abort(); catalog.close() } },
    options, paths,
  }
}

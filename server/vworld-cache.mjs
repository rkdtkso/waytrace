import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HttpError } from './store-errors.mjs'
import { pruneCachedFiles } from './cache-budget.mjs'
import { withCacheLock } from './cache-lock.mjs'

const DAY = 86400000
function staleWindow(headers = {}) {
  const control = headers['cache-control'] || ''
  if (/no-cache|must-revalidate|proxy-revalidate|no-store/i.test(control)) return 0
  const declared = /(?:^|,)\s*stale-while-revalidate=(\d+)/i.exec(control)?.[1]
  if (declared !== undefined) return Math.min(DAY, Number(declared) * 1000)
  // With no provider freshness policy, our existing heuristic cache may serve
  // yesterday's copy while checking for a replacement. Explicit lifetimes win.
  return /(?:s-maxage|max-age)=/i.test(control) || Number.isFinite(Date.parse(headers.expires)) ? 0 : DAY
}
function policy(headers, path, now) {
  const control = headers['cache-control'] || '', age = Number(headers.age) || 0
  const seconds = /(?:^|,)\s*max-age=(\d+)/i.exec(control)?.[1]
  let ttl = seconds === undefined ? Date.parse(headers.expires) - now : (Number(seconds) - age) * 1000
  if (!Number.isFinite(ttl)) ttl = path.endsWith('.json') ? 1800000 : DAY
  if (/no-cache/i.test(control)) ttl = 0
  return { cacheable: !/no-store/i.test(control), expires: now + Math.max(0, Math.min(DAY, ttl)), allowStale: !/no-cache|must-revalidate|no-store/i.test(control) }
}

/** Private, bounded 3D asset cache. Keys are path hashes and never contain API credentials. */
export function createVworldAssetCache({ directory = null, maxBytes = 512 * 1024 * 1024, memoryLimit = 32 * 1024 * 1024, now = Date.now, archive = null } = {}) {
  const memory = new Map(), pending = new Map(), refreshing = new Map(), refreshAfter = new Map()
  const entryLimit = Math.min(1024, Math.max(128, Math.floor(memoryLimit / (256 * 1024))))
  let memoryBytes = 0, written = 0, closed = false, pruning = null, prunedAt = -Infinity
  const ready = directory ? mkdir(directory, { recursive: true, mode: 0o700 }) : Promise.resolve()
  ready.catch(() => {})
  const files = id => ({ body: join(directory, `${id}.asset`), meta: join(directory, `${id}.json`) })
  const counters = { hits: 0, misses: 0, downloads: 0, revalidated: 0, stale: 0, backgroundRefreshes: 0 }
  function forgetMemory(id) { memoryBytes -= memory.get(id)?.body.length ?? 0; memory.delete(id) }
  function remember(id, asset) {
    forgetMemory(id)
    if (asset.body.length > memoryLimit || closed) return
    memory.set(id, asset); memoryBytes += asset.body.length
    if(archive?.touch)void archive.touch('models',id).catch(()=>{})
    while (memoryBytes > memoryLimit || memory.size > entryLimit) forgetMemory(memory.keys().next().value)
  }
  async function read(id) {
    if (!directory) return null
    try {
      const f = files(id), meta = JSON.parse(await readFile(f.meta, 'utf8'))
      if (!Number.isFinite(meta.expires) || meta.size > 64 * 1024 * 1024) return null
      const body = await readFile(f.body)
      return body.length === meta.size ? { ...meta, body } : null
    } catch { return null }
  }
  async function forget(id) {
    forgetMemory(id)
    const invalidate = async () => {
      if (directory) await Promise.all([rm(files(id).body, { force: true }), rm(files(id).meta, { force: true })])
      if (archive) await Promise.resolve().then(() => archive.forget('models', id)).catch(() => {})
    }
    if (directory) { await ready; await withCacheLock(directory, id, invalidate) }
    else await invalidate()
  }
  async function archiveRead(id) {
    if (!archive) return null
    try {
      const asset = await archive.read('models', id)
      if (!asset || !Buffer.isBuffer(asset.body) || asset.body.length !== asset.size || asset.size > 64 * 1024 * 1024 || !Number.isFinite(asset.expires) || !asset.cacheable) return null
      await persist(id, asset, true)
      return asset
    } catch { return null }
  }
  async function prune() {
    if (!directory || closed) return
    if (pruning) return pruning
    prunedAt = now()
    pruning = (async () => {
      await ready
      await pruneCachedFiles({ directory, extension: '.asset', maxBytes, evicted: forgetMemory, closed: () => closed, ...(archive ? { canEvict: (id, meta) => meta.etag ? archive.canEvict('models', id, meta.etag, meta) : false } : {}) })
    })().finally(() => { pruning = null })
    return pruning
  }
  async function persist(id, asset, restored = false) {
    if (!directory || closed) return
    try {
      await ready
      if (closed) return
      await withCacheLock(directory, id, async () => {
        const f = files(id), suffix = `.tmp-${randomUUID()}`, { body, ...meta } = asset
        await writeFile(f.body + suffix, body, { mode: 0o600 }); await rename(f.body + suffix, f.body)
        await writeFile(f.meta + suffix, JSON.stringify(meta), { mode: 0o600 }); await rename(f.meta + suffix, f.meta)
        if (archive && !restored) await Promise.resolve().then(() => archive.note('models', id, meta.etag, id.slice(0, 2), meta.size, meta)).catch(() => {})
      })
      written += asset.body.length
      if (written >= Math.min(32 * 1024 * 1024, maxBytes) && now() - prunedAt >= 300000) { written = 0; void prune().catch(() => {}) }
    } catch { /* A disk failure must not prevent valid models from being displayed. */ }
  }
  async function revalidate(id, path, loader, cached, background = false) {
    try {
      const result = await loader(cached?.headers ?? {}, { background })
      if (result.status === 304 && !cached) throw new HttpError(502, '3D 자료를 다시 확인하지 못했습니다.')
      const body = result.status === 304 ? cached.body : result.body
      const headers = { ...(result.status === 304 ? cached.headers : {}), ...Object.fromEntries(Object.entries(result.headers ?? {}).filter(([name, value]) => ['cache-control', 'etag', 'last-modified', 'expires', 'age'].includes(name) && typeof value === 'string')) }
      if (result.status === 304 && !result.headers?.age) delete headers.age
      const value = { body, headers, ...policy(headers, path, now()), size: body.length, etag: `"${createHash('sha256').update(body).digest('hex')}"` }
      if (result.status === 304) counters.revalidated++; else counters.downloads++
      if (value.cacheable) { remember(id, value); await persist(id, value) } else await forget(id)
      refreshAfter.delete(id)
      return { ...value, cache: result.status === 304 ? 'REVALIDATED' : 'MISS' }
    } catch (error) {
      if (background) {
        refreshAfter.set(id, now() + 30000)
        while (refreshAfter.size > 256) refreshAfter.delete(refreshAfter.keys().next().value)
        throw error
      }
      if (cached?.allowStale && now() - cached.expires < 7 * DAY && !closed) { counters.stale++; remember(id, cached); return { ...cached, expires: now() + 60000, cache: 'STALE' } }
      throw error
    }
  }
  async function load(id, path, loader) {
    const cached = memory.get(id) ?? await read(id) ?? await archiveRead(id)
    if (closed) throw new HttpError(503, '3D 연결이 종료되었습니다.')
    if (cached && cached.expires > now()) { counters.hits++; remember(id, cached); return { ...cached, cache: 'HIT' } }
    counters.misses++
    const remaining = cached ? cached.expires + staleWindow(cached.headers) - now() : 0
    if (cached?.allowStale && remaining > 0) {
      if (!refreshing.has(id) && refreshing.size < 32 && (refreshAfter.get(id) ?? 0) <= now()) {
        counters.backgroundRefreshes++
        const job = revalidate(id, path, loader, cached, true).catch(() => null).finally(() => refreshing.delete(id))
        refreshing.set(id, job)
      }
      counters.stale++; remember(id, cached)
      return { ...cached, expires: now() + Math.min(60000, remaining), cache: 'STALE' }
    }
    const underway = await refreshing.get(id)
    return underway ?? revalidate(id, path, loader, cached)
  }
  return {
    get(path, loader) {
      if (closed) return Promise.reject(new HttpError(503, '3D 연결이 종료되었습니다.'))
      const id = createHash('sha256').update(path).digest('hex')
      if (!pending.has(id)) pending.set(id, load(id, path, loader).finally(() => pending.delete(id)))
      return pending.get(id)
    },
    async drain() { while (pending.size || refreshing.size) await Promise.allSettled([...pending.values(), ...refreshing.values()]) },
    prune,
    stats: () => ({ ...counters, memoryBytes, pending: pending.size, refreshing: refreshing.size }),
    close() { closed = true; memory.clear(); refreshAfter.clear(); memoryBytes = 0 },
  }
}

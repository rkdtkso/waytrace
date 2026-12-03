import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { HttpError } from './store-errors.mjs'
import { pruneCachedFiles } from './cache-budget.mjs'
import { withCacheLock } from './cache-lock.mjs'

const DAY = 86400000
const PROVIDERS = {
  imagery: { maxZoom: 19, type: 'image/jpeg', url: (z, x, y) => `https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}` },
  elevation: { maxZoom: 15, type: 'image/png', url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png` },
  // Global coverage ends at z12 (512px); z13+ exists only for selected regions.
  // A separate provider/cache key keeps old SRTM pixels out of the new DEM.
  terrain: { maxZoom: 12, type: 'image/webp', url: (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp` },
  ground: { maxZoom: 12, type: 'image/png' },
  vworld: { maxZoom: 19, type: 'image/jpeg' },
}

export function validTile(provider, z, x, y) {
  return Boolean(PROVIDERS[provider]) && [z, x, y].every(Number.isInteger) && z >= 0 && z <= PROVIDERS[provider].maxZoom && x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z
}

function tileAt([lng, lat], z) {
  const limit = 2 ** z, latitude = Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180
  return [Math.max(0, Math.min(limit - 1, Math.floor((lng + 180) / 360 * limit))), Math.max(0, Math.min(limit - 1, Math.floor((1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2 * limit)))]
}

/** A few nearby levels and neighbours, never a global/offline imagery download. */
export function mapTilePlan(center, zoom = 14.6, imagery = 'imagery', visible = []) {
  if (!['imagery', 'vworld'].includes(imagery)) throw new HttpError(400, '지도 영상이 올바르지 않습니다.')
  if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite) || Math.abs(center[0]) > 180 || Math.abs(center[1]) > 90 || !Number.isFinite(zoom) || zoom < 8 || zoom > 20) throw new HttpError(400, '지도 위치가 올바르지 않습니다.')
  if (!Array.isArray(visible) || visible.length > 128) throw new HttpError(400, '지도 미리 받기 범위가 올바르지 않습니다.')
  const view = visible.map(tile => {
    const provider = tile?.provider === 'imagery' ? imagery : tile?.provider === 'ground' ? 'ground' : ''
    if (!validTile(provider, tile?.z, tile?.x, tile?.y)) throw new HttpError(400, '지도 미리 받기 타일이 올바르지 않습니다.')
    return { provider, z: tile.z, x: tile.x, y: tile.y }
  })
  const main = Math.max(9, Math.min(18, Math.floor(zoom) + 1)), result = new Map()
  const add = tile => { if (validTile(tile.provider, tile.z, tile.x, tile.y) && result.size < 320) result.set(`${tile.provider}-${tile.z}-${tile.x}-${tile.y}`, tile) }
  // The rendered footprint includes the pitched horizon and varies by screen.
  // Warm those exact tiles before any guessed centre ring.
  for (const tile of view) add(tile)
  const near = [...view].sort((a, b) => {
    const distance = tile => { const [x, y] = tileAt(center, tile.z); return ((tile.x-x)**2 + (tile.y-y)**2) / 4**tile.z }
    return distance(a) - distance(b)
  })
  for (const tile of near.slice(0, 16)) if (tile.provider !== 'ground' && tile.z < 19) {
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) add({ provider: tile.provider, z: tile.z+1, x: tile.x*2+dx, y: tile.y*2+dy })
  }
  for (const tile of near) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    add({ ...tile, x: ((tile.x+dx) % 2**tile.z + 2**tile.z) % 2**tile.z, y: tile.y+dy })
  }
  for (const [provider, levels] of [[imagery, [main, main - 1, main + 1, main - 2]], ['ground', [Math.min(main, 12), Math.min(main, 12) - 1, Math.min(main, 12) - 2]]]) {
    for (const z of new Set(levels)) {
      const [cx, cy] = tileAt(center, z), radius = provider === imagery && (z === main || z === main - 1) ? 2 : 1
      const ring = []
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
        const x = ((cx + dx) % 2 ** z + 2 ** z) % 2 ** z, y = cy + dy
        if (validTile(provider, z, x, y)) ring.push({ provider, z, x, y, distance: dx * dx + dy * dy })
      }
      ring.sort((a, b) => a.distance - b.distance).forEach(add)
    }
  }
  return [...result.values()]
}

export function recordMapCenters(days) {
  if (!Array.isArray(days)) return []
  const candidates = [days[0], ...[...days].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 2)]
  const result = new Map()
  for (const day of candidates) {
    const stays = day?.items?.filter(item => item.kind === 'stay') ?? []
    const rides = day?.items?.filter(item => item.kind === 'journey') ?? []
    const center = stays.at(-1)?.stay?.coordinate ?? rides.at(-1)?.journey?.coordinates?.at(-1)
    if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite) || Math.abs(center[0]) > 180 || Math.abs(center[1]) > 90) continue
    const key = tileAt(center, 13).join('/')
    if (!result.has(key)) result.set(key, center)
  }
  return [...result.values()]
}

function freshness(headers, now) {
  const control = headers.get('cache-control') || ''
  if (/no-store|no-cache/i.test(control)) return 0
  const age = Number(headers.get('age')) || 0
  const seconds = /(?:^|,)\s*max-age=(\d+)/i.exec(control)?.[1]
  const until = seconds === undefined ? Date.parse(headers.get('expires')) : now + (Number(seconds) - age) * 1000
  return Math.max(0, Math.min(DAY, Number.isFinite(until) ? until - now : DAY))
}

/** Authenticated online tile cache, with foreground requests ahead of a bounded warm-up queue. */
export function createMapTileCache({ directory = null, fetchImpl = fetch, vworldFetch, groundTransform = async (_tile, body) => body, groundVersion = 'mapterhorn-v1', now = Date.now, maxBytes = 512 * 1024 * 1024, memoryLimit = 64 * 1024 * 1024, concurrency = 8, archive = null } = {}) {
  const memory = new Map(), pending = new Map(), foreground = [], background = [], warmQueue = [], warmKeys = new Set()
  const controller = new AbortController()
  let active = 0, warming = 0, closed = false, trimPromise = null, bytesSinceTrim = 32 * 1024 * 1024, memoryBytes = 0, lastViewWarm = -Infinity, prunedAt = -Infinity
  const blockedUntil = new Map()
  const stats = { hits: 0, misses: 0, downloads: 0, revalidated: 0, stale: 0, generated: 0 }
  if (!/^[a-z0-9-]{1,80}$/.test(groundVersion)) throw new Error('Invalid terrain cache revision')
  const keyFor = ({ provider, z, x, y }) => `${provider}${provider === 'ground' ? `-${groundVersion}` : ''}-${z}-${x}-${y}`
  const paths = key => ({ body: join(directory, `${key}.tile`), meta: join(directory, `${key}.json`) })
  const ensureDirectory = directory ? mkdir(directory, { recursive: true, mode: 0o700 }) : Promise.resolve()
  ensureDirectory.catch(() => {})
  const remember = (key, value) => {
    forgetMemory(key); memory.set(key, value); memoryBytes += value.body.length
    if(archive?.touch)void archive.touch('raster',key).catch(()=>{})
    while (memory.size > 512 || memoryBytes > memoryLimit) forgetMemory(memory.keys().next().value)
  }
  function forgetMemory(key) { memoryBytes -= memory.get(key)?.body.length ?? 0; memory.delete(key) }
  async function forget(key) {
    forgetMemory(key)
    const invalidate = async () => {
      if (directory) await Promise.all([rm(paths(key).body, { force: true }), rm(paths(key).meta, { force: true })])
      if (archive) await Promise.resolve().then(() => archive.forget('raster', key)).catch(() => {})
    }
    if (directory) { await ensureDirectory; await withCacheLock(directory, key, invalidate) }
    else await invalidate()
  }
  const pump = () => {
    while (!closed && active < concurrency && (foreground.length || background.length)) {
      const task = foreground.shift() ?? background.shift()
      active++
      Promise.resolve().then(task.run).then(task.resolve, task.reject).finally(() => { active--; pump() })
    }
  }
  const schedule = (run, priority, tag) => new Promise((resolve, reject) => {
    if (closed) { reject(new HttpError(503, '지도 연결이 종료되었습니다.')); return }
    ;(priority === 'warm' ? background : foreground).push({ run, resolve, reject, tag }); pump()
  })
  async function diskRead(key) {
    if (!directory) return null
    try {
      const file = paths(key), meta = JSON.parse(await readFile(file.meta, 'utf8')), body = await readFile(file.body)
      if (!Number.isFinite(meta.expires) || body.length !== meta.size) return null
      return { ...meta, body }
    } catch { return null }
  }
  async function archiveRead(key) {
    if (!archive) return null
    try {
      const value = await archive.read('raster', key)
      if (!value || !Buffer.isBuffer(value.body) || value.body.length !== value.size || !Number.isFinite(value.expires) || !value.cacheable) return null
      await persist(key, value, true)
      return value
    } catch { return null }
  }
  async function prune() {
    if (!directory || trimPromise) return trimPromise
    prunedAt = now()
    trimPromise = (async () => {
      await ensureDirectory
      await pruneCachedFiles({ directory, extension: '.tile', maxBytes, evicted: forgetMemory, closed: () => closed, ...(archive ? { canEvict: (key, meta) => meta.etag ? archive.canEvict('raster', key, meta.etag, meta) : false } : {}) })
    })().finally(() => { trimPromise = null })
    return trimPromise
  }
  async function persist(key, value, restored = false) {
    if (!directory || closed || (!restored && value.expires <= now())) return
    try {
      await ensureDirectory
      if (closed) return
      await withCacheLock(directory, key, async () => {
        const file = paths(key), suffix = `.tmp-${randomUUID()}`
        const { body, ...meta } = value
        await writeFile(file.body + suffix, body, { mode: 0o600 }); await rename(file.body + suffix, file.body)
        await writeFile(file.meta + suffix, JSON.stringify(meta), { mode: 0o600 }); await rename(file.meta + suffix, file.meta)
        if (archive && !restored) await Promise.resolve().then(() => archive.note('raster', key, meta.etag, '', meta.size, meta)).catch(() => {})
      })
      bytesSinceTrim += value.body.length
      if (bytesSinceTrim >= 32 * 1024 * 1024 && now() - prunedAt >= 300000) { bytesSinceTrim = 0; void prune().catch(() => {}) }
    } catch { /* Disk caching is optional; valid upstream pixels can still be served. */ }
  }
  async function load(tile, known) {
    const { provider, z, x, y } = tile, key = keyFor(tile)
    const cached = memory.get(key) ?? (known !== undefined ? known : await diskRead(key) ?? await archiveRead(key))
    if (cached && cached.expires > now()) { stats.hits++; remember(key, cached); return { ...cached, cache: 'HIT' } }
    stats.misses++
    let upstream
    try {
      if (provider === 'ground') {
        // Keep the baseline within this queue slot: a nested scheduled get()
        // would deadlock when every foreground slot waits for a terrain tile.
        const baseline = await load({ ...tile, provider: 'terrain' })
        const body = await groundTransform(tile, baseline.body)
        const png = body.length >= 24 && body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && body.readUInt32BE(16) === 512 && body.readUInt32BE(20) === 512
        if (body.length > 4 * 1024 * 1024 || (!png && !body.equals(baseline.body))) throw new HttpError(502, '지면 고도 이미지 형식이 올바르지 않습니다.')
        const value = { ...baseline, body, size: body.length, contentType: png ? 'image/png' : baseline.contentType, etag: `"${createHash('sha256').update(body).digest('hex')}"` }
        stats.generated++
        if (value.cacheable) { remember(key, value); await persist(key, value) } else await forget(key)
        return { ...value, cache: 'MISS' }
      }
      if ((blockedUntil.get(provider) ?? 0) > now()) throw new HttpError(503, '지도 서버가 잠시 혼잡합니다.')
      if (provider === 'vworld') {
        if (!vworldFetch) throw new HttpError(503, '브이월드 위성사진이 설정되지 않았습니다.')
        upstream = await vworldFetch(z, x, y)
      } else upstream = await fetchImpl(PROVIDERS[provider].url(z, x, y), { headers: { 'User-Agent': 'Waytrace/1.0', ...(cached?.upstreamETag ? { 'If-None-Match': cached.upstreamETag } : {}) }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]) })
      if (upstream.status === 304 && cached) {
        const ttl = freshness(upstream.headers, now()), value = { ...cached, expires: now() + ttl, cacheable: ttl > 0 }
        stats.revalidated++
        if (value.cacheable) { remember(key, value); await persist(key, value) } else await forget(key)
        return { ...value, cache: 'REVALIDATED' }
      }
      if (upstream.status === 429) blockedUntil.set(provider, now() + Math.min(300000, Number(upstream.headers.get('retry-after')) * 1000 || 30000))
      if (!upstream.ok) throw new HttpError(upstream.status === 404 ? 404 : 502, '지도 타일을 불러오지 못했습니다.')
      if (Number(upstream.headers.get('content-length')) > 4 * 1024 * 1024) throw new HttpError(502, '지도 타일이 너무 큽니다.')
      const reader = upstream.body.getReader(), chunks = []
      let size = 0
      try {
        while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 4 * 1024 * 1024) throw new HttpError(502, '지도 타일이 너무 큽니다.'); chunks.push(value) }
      } catch (error) { await reader.cancel().catch(() => {}); throw error }
      const body = Buffer.concat(chunks), jpeg = body[0] === 0xff && body[1] === 0xd8, png = body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      // DEM RGB channels are numbers: lossy WebP would turn compression noise into cliffs.
      const webp = body.length >= 25 && body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 16) === 'WEBPVP8L' && body[20] === 0x2f && body.readUInt32LE(4) + 8 === body.length
      const dimensions = webp ? body.readUInt32LE(21) : 0
      const terrain = webp && (dimensions & 0x3fff) + 1 === 512 && ((dimensions >>> 14) & 0x3fff) + 1 === 512
      if (!(provider === 'terrain' ? terrain : provider === 'elevation' ? png : jpeg || png)) throw new HttpError(502, '지도 이미지 형식이 올바르지 않습니다.')
      const ttl = freshness(upstream.headers, now()), value = { body, size, contentType: webp ? 'image/webp' : png ? 'image/png' : 'image/jpeg', etag: `"${createHash('sha256').update(body).digest('hex')}"`, upstreamETag: upstream.headers.get('etag'), expires: now() + ttl, cacheable: ttl > 0 }
      stats.downloads++
      if (value.cacheable) { remember(key, value); await persist(key, value) } else await forget(key)
      return { ...value, cache: 'MISS' }
    } catch (error) {
      if (cached && now() - cached.expires < 7 * DAY && !closed) { stats.stale++; return { ...cached, expires: now() + 60000, cache: 'STALE' } }
      throw error instanceof HttpError ? error : new HttpError(502, '지도 서버에 연결하지 못했습니다.')
    }
  }
  function get(tile, priority = 'foreground') {
    if (!validTile(tile.provider, tile.z, tile.x, tile.y)) return Promise.reject(new HttpError(400, '지도 타일 좌표가 올바르지 않습니다.'))
    if (closed) return Promise.reject(new HttpError(503, '지도 연결이 종료되었습니다.'))
    const key = keyFor(tile)
    const hot = memory.get(key)
    if (hot && hot.expires > now()) { stats.hits++; remember(key, hot); return Promise.resolve({ ...hot, cache: 'HIT' }) }
    if (!pending.has(key)) {
      const entry = { priority, promise: null }
      entry.promise = Promise.resolve().then(async () => {
        const cached = memory.get(key) ?? await diskRead(key) ?? await archiveRead(key)
        if (closed) throw new HttpError(503, '지도 연결이 종료되었습니다.')
        // A cache hit must never wait behind slow upstream downloads.
        if (cached && cached.expires > now()) { stats.hits++; remember(key, cached); return { ...cached, cache: 'HIT' } }
        return schedule(() => load(tile, cached), entry.priority, key)
      }).finally(() => pending.delete(key))
      pending.set(key, entry)
    } else if (priority !== 'warm') {
      pending.get(key).priority = 'foreground'
      const index = background.findIndex(task => task.tag === key)
      if (index >= 0) { foreground.unshift(background.splice(index, 1)[0]); pump() }
    }
    return pending.get(key).promise
  }
  function pumpWarm() {
    while (!closed && warming < 2 && warmQueue.length) {
      const tile = warmQueue.shift(); warming++
      get(tile, 'warm').catch(() => {}).finally(() => { warming--; warmKeys.delete(keyFor(tile)); pumpWarm() })
    }
  }
  function warm(center, zoom, imagery = 'imagery', visible = []) {
    const plan = mapTilePlan(center, zoom, imagery, visible)
    if (visible.length) {
      lastViewWarm = now()
      const wanted = new Set(plan.map(keyFor))
      for (let i = warmQueue.length - 1; i >= 0; i--) if (!wanted.has(keyFor(warmQueue[i]))) { warmKeys.delete(keyFor(warmQueue[i])); warmQueue.splice(i, 1) }
    }
    let queued = 0
    for (const tile of plan) {
      const key = keyFor(tile)
      if (warmQueue.length >= 384) break
      if (warmKeys.has(key) || memory.get(key)?.expires > now()) continue
      warmKeys.add(key); warmQueue.push(tile); queued++
    }
    pumpWarm(); return queued
  }
  async function drain() { while (warming || warmQueue.length || pending.size) await new Promise(resolve => setTimeout(resolve, 20)); if (trimPromise) await trimPromise }
  return {
    get, warm, drain, prune,
    warmRecords(days, imagery = 'imagery') { return now() - lastViewWarm < 60000 ? 0 : recordMapCenters(days).reduce((sum, center) => sum + warm(center, 14.6, imagery), 0) },
    stats() { return { ...stats, queued: warmQueue.length, active, memory: memory.size, memoryBytes } },
    close() { closed = true; warmQueue.length = 0; controller.abort(); for (const task of [...foreground.splice(0), ...background.splice(0)]) task.reject(new HttpError(503, '지도 연결이 종료되었습니다.')) },
  }
}

import { request as httpsRequest } from 'node:https'
import { gunzipSync, brotliDecompressSync, inflateSync } from 'node:zlib'
import { HttpError } from './store-errors.mjs'
import { createVworldServices } from './vworld-services.mjs'
import { createVworldAssetCache } from './vworld-cache.mjs'
import { createMapArchive } from './map-archive.mjs'
import { createVworldPreloader } from './vworld-preload.mjs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { SocksProxyAgent } from 'socks-proxy-agent'

const ROOT = 'https://cdn.vworld.kr/TDServer/services/map4/'
const LIMIT = 64 * 1024 * 1024
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i

async function download(url, { localAddress, agent, origin, signal, headers = {} }) {
  return new Promise((resolve, reject) => {
    let request, settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true; signal?.removeEventListener('abort', abort)
      if (error) reject(error); else resolve(value)
    }
    const abort = () => {
      const error = signal?.reason instanceof Error ? signal.reason : new Error('Provider request aborted')
      request?.destroy(error); finish(error)
    }
    if (signal?.aborted) { abort(); return }
    // A ClientRequest can defer its error until an agent finishes connecting.
    // Settle cancellation immediately even while the SOCKS handshake is pending.
    signal?.addEventListener('abort', abort, { once: true })
    request = httpsRequest(url, { localAddress: localAddress || undefined, agent, family: 4, headers: { Referer: `${origin}/`, 'User-Agent': 'Waytrace/1.0', 'Accept-Encoding': 'identity', ...headers }, timeout: 25000 }, response => {
      const chunks = []; let size = 0
      response.on('data', chunk => { size += chunk.length; if (size > LIMIT) request.destroy(new Error('Resource too large')); else chunks.push(chunk) })
      response.on('error', error => finish(error))
      response.on('end', () => {
        try {
          let body = Buffer.concat(chunks)
          const encoding = response.headers['content-encoding'], options = { maxOutputLength: LIMIT }
          if (encoding === 'gzip') body = gunzipSync(body, options)
          else if (encoding === 'br') body = brotliDecompressSync(body, options)
          else if (encoding === 'deflate') body = inflateSync(body, options)
          finish(null, { status: response.statusCode, headers: response.headers, body })
        } catch (error) { finish(error) }
      })
    })
    request.on('timeout', () => request.destroy(Object.assign(new Error('Provider socket timeout'), { code: 'ESOCKETTIMEDOUT' })))
    request.on('error', error => finish(error)); request.end()
  })
}

export function validVworldPath(path) {
  return typeof path === 'string' && path.length < 1200 && (path === 'TG9ENA.json' || path.startsWith('TG9ENA/')) && !/[\\\x00-\x20?#%]/.test(path) && !path.split('/').some(part => part === '.' || part === '..' || !part) && /\.(?:json|b3dm|glb|gltf|bin|png|jpe?g|webp|ktx2?|basis|dds|crn)$/i.test(path)
}

/** VWorld's legacy metadata labels standard b3dm/glTF 2 models as tileset version 0.0. */
export function normalizeVworldJson(body) {
  const value = JSON.parse(body.toString('utf8').replace(/^\uFEFF/, ''))
  if (value.asset?.version === '0.0') value.asset.version = '1.0'
  // The renderer's bounded selection expects a geographic centre on legacy tiles.
  // Derive it from the provider's bounds; the model geometry and bounds stay intact.
  function centers(node) {
    const region = node.boundingVolume?.region
    if (Array.isArray(region) && region.length >= 4 && region.slice(0, 4).every(Number.isFinite)) node.mbs = [(region[0] + region[2]) * 90 / Math.PI, (region[1] + region[3]) * 90 / Math.PI]
    for (const child of node.children ?? []) centers(child)
  }
  if (value.root) centers(value.root)
  return value
}

export function vworldRegionIndex(catalog) {
  const result = [], seen = new Set()
  function visit(node) {
    const uri = node.content?.uri ?? node.content?.url
    const region = node.boundingVolume?.region
    if (typeof uri === 'string' && uri.endsWith('/tileset.json') && validVworldPath(uri) && Array.isArray(region) && region.length >= 4 && region.slice(0, 4).every(Number.isFinite) && !seen.has(uri)) {
      const bounds = region.slice(0, 4).map(n => n * 180 / Math.PI)
      if (bounds[0] <= bounds[2] && bounds[1] <= bounds[3] && Math.abs(bounds[0]) <= 180 && Math.abs(bounds[2]) <= 180 && Math.abs(bounds[1]) <= 90 && Math.abs(bounds[3]) <= 90) {
        result.push({ path: uri, bounds }); seen.add(uri)
      }
    }
    for (const child of node.children ?? []) visit(child)
  }
  if (catalog.root) visit(catalog.root)
  return result
}

/** The legacy world-spanning region cannot be represented by the renderer's local OBB. */
export function normalizeVworldCatalog(catalog) {
  const children = [], seen = new Set()
  function visit(node) {
    const uri = node.content?.uri ?? node.content?.url
    if (typeof uri === 'string' && uri.endsWith('/tileset.json') && validVworldPath(uri) && node.boundingVolume?.region && !seen.has(uri)) {
      children.push({ ...node, geometricError: Math.max(node.geometricError || 0, 1024), refine: 'ADD' }); seen.add(uri)
    }
    for (const child of node.children ?? []) visit(child)
  }
  if (catalog.root) visit(catalog.root)
  return { ...catalog, geometricError: 1e7, root: { boundingVolume: { sphere: [0, 0, 0, 6400000] }, geometricError: 1e7, refine: 'ADD', children } }
}

export function selectVworldRegions(regions, bounds, zoom, focus) {
  if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite) || bounds[0] > bounds[2] || bounds[1] > bounds[3] || Math.abs(bounds[0]) > 180 || Math.abs(bounds[2]) > 180 || Math.abs(bounds[1]) > 90 || Math.abs(bounds[3]) > 90 || !Number.isFinite(zoom) || zoom < 0 || zoom > 24) throw new HttpError(400, '지도 영역이 올바르지 않습니다.')
  if (focus && (!Array.isArray(focus) || focus.length !== 2 || !focus.every(Number.isFinite) || Math.abs(focus[0]) > 180 || Math.abs(focus[1]) > 90)) throw new HttpError(400, '지도 중심이 올바르지 않습니다.')
  if (zoom < 10) return []
  const [w, s, e, n] = bounds, [x, y] = focus ?? [(w + e) / 2, (s + n) / 2]
  const distance = region => ((region.bounds[0] + region.bounds[2]) / 2 - x) ** 2 + ((region.bounds[1] + region.bounds[3]) / 2 - y) ** 2
  const contains = region => Number(region.bounds[0] <= x && region.bounds[2] >= x && region.bounds[1] <= y && region.bounds[3] >= y)
  const bridge = region => Number(region.path.includes('-bridge/'))
  return regions.filter(region => region.bounds[0] <= e && region.bounds[2] >= w && region.bounds[1] <= n && region.bounds[3] >= s).sort((a, b) => bridge(a) - bridge(b) || contains(b) - contains(a) || distance(a) - distance(b)).slice(0, 6)
}

/** Authenticated, fixed-provider relay with private, bounded model caching. */
export function createVworldSource({ config, downloadImpl = download, archive: providedArchive,warmConcurrency=2,connectionLimit=8,requestTimeoutMs=60000 }) {
  if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1 || requestTimeoutMs > 300000) throw Error('Invalid provider request deadline')
  if(!Number.isInteger(connectionLimit)||connectionLimit<4||connectionLimit>42||!Number.isInteger(warmConcurrency)||warmConcurrency<1||warmConcurrency>connectionLimit-2)throw Error('Invalid model warm concurrency')
  const options = config.vworld || {}, key = options.apiKey
  const enabled = options.enabled !== false && typeof key === 'string' && UUID.test(key)
  const controller = new AbortController()
  let agent
  if (options.proxyUrl) {
    try {
      const proxy = new URL(options.proxyUrl)
      if (proxy.protocol !== 'socks5h:' || !proxy.hostname || proxy.pathname && proxy.pathname !== '/' || proxy.search || proxy.hash) throw new Error('Invalid proxy')
      // Resolve provider names inside the Korean tunnel. Never fall back to a direct connection.
      agent = new SocksProxyAgent(proxy, { keepAlive: true, timeout: 25000, maxSockets: connectionLimit, maxTotalSockets: connectionLimit, maxFreeSockets: Math.max(2,warmConcurrency) })
    } catch { throw new HttpError(503, '브이월드 프록시 설정을 확인해 주세요. socks5h:// 형식이 필요합니다.') }
  }
  const ownsArchive = providedArchive === undefined
  const archive = ownsArchive ? createMapArchive(config) : providedArchive
  const transport = { localAddress: agent ? undefined : options.sourceAddress, ...(agent ? { agent } : {}), origin: config.origin, signal: controller.signal }
  const foreground = [], background = []
  const cache = createVworldAssetCache({ archive, directory: enabled ? options.cache?.directory ?? (config.databasePath ? join(dirname(config.databasePath), 'vworld-3d') : null) : null, maxBytes: options.cache?.maxBytes, memoryLimit: options.cache?.memoryLimit })
  let active = 0, activeWarm = 0, closed = false, catalogPromise = null, catalogUntil = 0
  const pump = () => {
    while (!closed && active < connectionLimit && (foreground.length || (background.length && activeWarm < warmConcurrency))) {
      const warm = !foreground.length, task = warm ? background.shift() : foreground.shift(); active++
      if (warm) activeWarm++
      Promise.resolve().then(task.run).then(task.resolve, task.reject).finally(() => { active--; if (warm) activeWarm--; pump() })
    }
  }
  const schedule = (run, priority, tag) => new Promise((resolve, reject) => {
    if (closed || foreground.length + background.length >= 256) { reject(new HttpError(503, '3D 지도 요청이 많습니다. 잠시 후 다시 시도해 주세요.')); return }
    ;(priority === 'warm' ? background : foreground).push({ run, resolve, reject, tag }); pump()
  })
  async function receive(url, { priority, tag, headers } = {}) {
    try {
      const result = await schedule(async () => {
        // Socket inactivity alone does not bound agent queues, SOCKS/TLS setup,
        // or a response that never ends. Release the slot even on these stalls.
        const deadline = new AbortController()
        const timeout = setTimeout(() => deadline.abort(Object.assign(new Error('Provider request deadline exceeded'), { code: 'ETIMEDOUT' })), requestTimeoutMs)
        const signal = AbortSignal.any([controller.signal, deadline.signal])
        let abort
        try {
          return await new Promise((resolve, reject) => {
            abort = () => reject(signal.reason)
            signal.addEventListener('abort', abort, { once: true })
            if (signal.aborted) { abort(); return }
            Promise.resolve().then(() => downloadImpl(url, { ...transport, signal, ...(headers ? { headers } : {}) })).then(resolve, reject)
          })
        } finally { clearTimeout(timeout); signal.removeEventListener('abort', abort) }
      }, priority, tag)
      if (result.status !== 200 && !(result.status === 304 && headers)) {
        const error = new HttpError(result.status === 404 || result.status === 204 ? 404 : 502, '브이월드 3D 데이터를 불러오지 못했습니다.')
        error.upstream = { provider: 'vworld', stage: 'http', status: result.status }
        throw error
      }
      return result
    } catch (error) {
      if (error instanceof HttpError) throw error
      const wrapped = new HttpError(502, '브이월드 3D 지도에 연결하지 못했습니다.')
      wrapped.upstream = { provider: 'vworld', stage: error?.code === 'ETIMEDOUT' ? 'deadline' : 'transport', code: typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : 'CONNECTION_FAILED' }
      throw wrapped
    }
  }
  async function asset(path, priority = 'foreground') {
    if (!enabled) throw new HttpError(503, '실제 3D 지도가 설정되지 않았습니다.')
    if (priority !== 'warm') {
      const index = background.findIndex(task => task.tag === path)
      if (index >= 0) { foreground.unshift(background.splice(index, 1)[0]); pump() }
    }
    return cache.get(path, async (cached, { background: refresh = false } = {}) => {
      // These public 3D Tiles do not use VWorld's browser SDK. An unrelated SDK
      // bootstrap outage must not block the fixed CDN. REST services still use the key.
      const headers = cached.etag ? { 'If-None-Match': cached.etag } : cached['last-modified'] ? { 'If-Modified-Since': cached['last-modified'] } : undefined
      const result = await receive(new URL(path.split('/').map(encodeURIComponent).join('/'), ROOT), { priority: refresh ? 'warm' : priority, tag: refresh ? undefined : path, headers })
      if (result.status === 200 && path.endsWith('.json')) {
        try {
          const value = normalizeVworldJson(result.body)
          if (!value.root || typeof value.root !== 'object' || Array.isArray(value.root)) throw new Error('Invalid tileset')
          return { ...result, body: Buffer.from(JSON.stringify(value)) }
        }
        catch { throw new HttpError(502, '3D 메타데이터 형식이 올바르지 않습니다.', 'MODEL_INVALID') }
      }
      if (result.status === 200 && /\.b3dm$/i.test(path) && result.body.subarray(0, 4).toString() !== 'b3dm') throw new HttpError(502, '3D 모델 형식이 올바르지 않습니다.', 'MODEL_INVALID')
      return result
    })
  }
  async function get(path, priority = 'foreground') {
    if (!validVworldPath(path)) throw new HttpError(400, '3D 지도 경로가 올바르지 않습니다.')
    let value = await asset(path, priority)
    // Transform after the private cache read, including metadata cached by earlier versions.
    if (path === 'TG9ENA.json') {
      const body = Buffer.from(JSON.stringify(normalizeVworldCatalog(JSON.parse(value.body.toString('utf8')))))
      value = { ...value, body, etag: `"${createHash('sha256').update(body).digest('hex')}"` }
    }
    const type = path.endsWith('.json') ? 'application/json; charset=utf-8' : /\.png$/i.test(path) ? 'image/png' : /\.jpe?g$/i.test(path) ? 'image/jpeg' : 'application/octet-stream'
    return { ...value, type }
  }
  async function regions(bounds, zoom, focus) {
    selectVworldRegions([], bounds, zoom, focus)
    if (zoom < 10) return []
    if (!catalogPromise || catalogUntil <= Date.now()) {
      catalogUntil = Date.now() + 3600000
      catalogPromise = asset('TG9ENA.json').then(result => vworldRegionIndex(JSON.parse(result.body.toString('utf8')))).catch(error => { catalogPromise = null; throw error })
    }
    return selectVworldRegions(await catalogPromise, bounds, zoom, focus)
  }
  const preloader = createVworldPreloader({ regions, get })
  return {
    enabled, get, regions,
    ...createVworldServices({ key, origin: config.origin, enabled, options, receive }),
    warm: (center, zoom, bounds) => enabled && options.preload !== false ? preloader.warm(center, zoom, bounds) : 0,
    drain: async () => { await preloader.drain(); await cache.drain() },
    stats: () => ({ cache: cache.stats(), preload: preloader.stats() }),
    close() { closed = true; controller.abort(); agent?.destroy(); preloader.close(); cache.close(); if (ownsArchive) archive?.close(); for (const task of [...foreground.splice(0), ...background.splice(0)]) task.reject(new HttpError(503, '3D 연결이 종료되었습니다.')) },
  }
}

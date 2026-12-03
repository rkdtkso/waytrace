import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { HttpError } from './store.mjs'
import { authenticated, cookie, createSession, passwordVerifier, sessionToken, tokenHash } from './auth.mjs'
import { createRoadRouter } from './road-routing.mjs'
import { createBusRouteReviewer } from './bus-route-review.mjs'
import { createPlaceResolver } from './place-names.mjs'
import { createEnricher } from './enrichment.mjs'
import { createDwellReviewer } from './dwell-review.mjs'
import { createModeReviewer } from './mode-review.mjs'
import { createOpenDataGateway } from './open-data.mjs'
import { createTrainRunMatcher } from './train-runs.mjs'
import { createRailRouter } from './rail-routing.mjs'
import { dirname, join } from 'node:path'
import { createMapTileCache, mapTilePlan, recordMapCenters } from './map-tiles.mjs'
import { createVworldSource } from './vworld.mjs'
import { createMapArchive } from './map-archive.mjs'
import { vworldImageryCoverage } from './vworld-services.mjs'
import { createMapActivity } from './map-activity.mjs'
import { createGroundTerrain } from './ground-terrain.mjs'

const BODY_LIMIT = 25 * 1024 * 1024

async function readJson(request) {
  if (!request.headers['content-type']?.includes('application/json')) throw new HttpError(415, 'JSON 요청이 필요합니다.')
  if (Number(request.headers['content-length']) > BODY_LIMIT) { request.resume(); throw new HttpError(413, '파일이 너무 큽니다. 25 MB 이하로 나누어 올려 주세요.') }
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > BODY_LIMIT) throw new HttpError(413, '파일이 너무 큽니다. 25 MB 이하로 나누어 올려 주세요.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new HttpError(400, 'JSON 형식을 읽을 수 없습니다.') }
}

export function createApiServer({ config, store, fetchImpl = fetch, verify = passwordVerifier(config), runCodex, codexCheck, vworldDownload }) {
  const attempts = new Map()
  const requests = new Map()
  const mapOptions = config.mapTileCache || {}
  const mapActivity = createMapActivity(config.koreaPrecache?.enabled === true ? config.koreaPrecache.directory ?? join(dirname(config.databasePath), 'korea-precache') : null)
  const ground = createGroundTerrain(config.groundTerrain)
  const archive = createMapArchive(config)
  const vworld = createVworldSource({ config, archive, downloadImpl: vworldDownload })
  const mapTiles = createMapTileCache({ archive, directory: mapOptions.directory ?? (config.databasePath ? join(dirname(config.databasePath), 'map-tiles') : null), fetchImpl, vworldFetch: vworld.imagery, groundTransform: ground.transform, groundVersion: ground.version, maxBytes: mapOptions.maxBytes ?? 512 * 1024 * 1024, memoryLimit: mapOptions.memoryLimit ?? 64 * 1024 * 1024 })
  const warmMaps = Boolean(config.databasePath) && mapOptions.preload !== false
  const esriEnabled = mapOptions.esriEnabled !== false
  const warmImagery = esriEnabled ? 'imagery' : vworld.imageryEnabled ? 'vworld' : null
  const warmTiles = days => warmMaps && warmImagery ? mapTiles.warmRecords(days, warmImagery) : 0
  const warm3d = days => { if (warmMaps) for (const center of recordMapCenters(days)) vworld.warm(center, 14.6) }
  let openskyToken = null
  let tokenPromise = null
  const codex = createBusRouteReviewer({ config, store, runModel: runCodex, checkStatus: codexCheck })
  const providers = { tago: Boolean(config.tagoKey), opensky: Boolean(config.opensky?.clientId && config.opensky?.clientSecret), codex: codex.available }
  const bootstrap = () => {
    const timeline = store.snapshot()
    warmTiles(timeline.days)
    warm3d(timeline.days)
    return { authenticated: true, providers, timeline }
  }
  const openData = createOpenDataGateway({ store, fetchImpl, key: config.tagoKey })
  const roadRoute = createRoadRouter({ store, fetchImpl, origin: config.origin })
  // Place names and road shapes are filled in by the server after an import. Tests switch this off.
  const enricher = config.enrichment === false ? null : createEnricher({ store, places: createPlaceResolver({ store, fetchImpl, origin: config.origin }), roadRoute, trainRuns: createTrainRunMatcher({ gateway: openData }), railRoute: createRailRouter({ store, fetchImpl, origin: config.origin }), dwellReview: createDwellReviewer({ config, runModel: runCodex }), modeReview: createModeReviewer({ config, runModel: runCodex }), railLineReview: codex, usedRailLines: new Set(config.usedRailLines ?? []), log: message => console.error(`enrichment: ${message}`) })
  const getOpenSkyToken = async () => {
    if (openskyToken && openskyToken.until > Date.now() + 60000) return openskyToken.token
    if (tokenPromise) return tokenPromise
    tokenPromise = (async () => {
      if (!providers.opensky) throw new HttpError(503, '항공 API가 설정되지 않았습니다.')
      const response = await fetchImpl('https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: config.opensky.clientId, client_secret: config.opensky.clientSecret }),
        signal: AbortSignal.timeout(20000),
      })
      if (!response.ok) throw new HttpError(502, '항공 API 인증에 실패했습니다. 잠시 후 다시 확인해 주세요.')
      const payload = await response.json()
      if (!payload.access_token) throw new HttpError(502, '항공 API 응답을 읽을 수 없습니다.')
      openskyToken = { token: payload.access_token, until: Date.now() + Number(payload.expires_in || 300) * 1000 }
      return openskyToken.token
    })().finally(() => { tokenPromise = null })
    return tokenPromise
  }

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'private, no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    const json = (status, payload, headers = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
      response.end(JSON.stringify(payload))
    }
    try {
      const url = new URL(request.url, config.origin)
      if (request.method !== 'GET' && request.method !== 'HEAD' && request.headers.origin !== config.origin) throw new HttpError(403, '이 웹사이트에서 다시 시도해 주세요.')
      if (url.pathname === '/api/session' && request.method === 'POST') {
        const ip = String(request.headers['x-forwarded-for'] || request.socket.remoteAddress).split(',')[0].trim()
        const recent = (attempts.get(ip) || []).filter(time => time > Date.now() - 15 * 60000)
        if (recent.length >= 5) { json(429, { error: '로그인을 여러 번 시도했습니다. 15 min 뒤에 다시 시도해 주세요.' }, { 'Retry-After': '900' }); return }
        const body = await readJson(request)
        if (typeof body.password !== 'string' || body.password.length > 1024 || !verify(body.password)) {
          attempts.set(ip, [...recent, Date.now()])
          throw new HttpError(401, '비밀번호를 확인해 주세요.')
        }
        attempts.delete(ip)
        json(200, bootstrap(), { 'Set-Cookie': cookie(createSession(store), config.secureCookies !== false) })
        return
      }
      if (!authenticated(store, request)) throw new HttpError(401, '로그인이 필요합니다.')
      if (url.pathname === '/api/map/archive/status' && request.method === 'GET') { json(200, archive ? await archive.status() : { enabled: false }); return }
      if(url.pathname==='/api/map/minecraft/status'&&request.method==='GET'){
        if(config.minecraftExport?.enabled!==true){json(200,{enabled:false});return}
        try{json(200,JSON.parse(await readFile(join(config.minecraftExport.directory??join(dirname(config.databasePath),'minecraft-export'),'status.json'),'utf8')))}
        catch{json(200,{state:'not-started'})}
        return
      }
      if (url.pathname === '/api/map/vworld/config' && request.method === 'GET') { json(200, { enabled: vworld.enabled, ...(vworld.searchEnabled ? { search: true } : {}), ...(vworld.imageryEnabled ? { imagery: true } : {}) }); return }
      if (url.pathname === '/api/map/search' && request.method === 'GET') { json(200, { places: await vworld.search(url.searchParams.get('q')) }); return }
      if (url.pathname === '/api/map/vworld/tilesets' && request.method === 'GET') {
        const bounds = ['west', 'south', 'east', 'north'].map(key => url.searchParams.has(key) ? Number(url.searchParams.get(key)) : NaN)
        const zoom = url.searchParams.has('zoom') ? Number(url.searchParams.get('zoom')) : NaN
        const focus = url.searchParams.has('lng') || url.searchParams.has('lat') ? [Number(url.searchParams.get('lng') ?? NaN), Number(url.searchParams.get('lat') ?? NaN)] : undefined
        const regions = await vworld.regions(bounds, zoom, focus)
        json(200, { regions: regions.map(region => ({ ...region, url: `/api/map/vworld/tiles/${region.path.split('/').map(encodeURIComponent).join('/')}` })) }); return
      }
      if (url.pathname.startsWith('/api/map/vworld/tiles/') && (request.method === 'GET' || request.method === 'HEAD')) {
        mapActivity.touch()
        let path
        try { path = decodeURIComponent(url.pathname.slice('/api/map/vworld/tiles/'.length)) } catch { throw new HttpError(400, '3D 지도 경로가 올바르지 않습니다.') }
        const model = await vworld.get(path)
        const headers = { 'Content-Type': model.type, 'Cache-Control': model.cacheable ? `private, max-age=${Math.max(0, Math.floor((model.expires - Date.now()) / 1000))}` : 'private, no-store', ETag: model.etag, 'X-Waytrace-3D-Cache': model.cache, Vary: 'Cookie' }
        if (String(request.headers['if-none-match'] || '').split(/,\s*/).some(value => value.replace(/^W\//, '') === model.etag || value === '*')) { response.writeHead(304, headers); response.end(); return }
        response.writeHead(200, { ...headers, 'Content-Length': model.body.length })
        response.end(request.method === 'HEAD' ? undefined : model.body); return
      }
      const tileMatch = /^\/api\/map\/tiles\/(imagery|elevation|terrain|ground|vworld)\/(\d{1,2})\/(\d{1,10})\/(\d{1,10})$/.exec(url.pathname)
      if (tileMatch && (request.method === 'GET' || request.method === 'HEAD')) {
        mapActivity.touch()
        const [, provider, z, x, y] = tileMatch
        if (provider === 'imagery' && !esriEnabled) throw new HttpError(503, 'Esri 위성사진은 현재 비활성화되어 있습니다.')
        if (provider === 'vworld' && !vworld.imageryEnabled) throw new HttpError(503, '브이월드 위성사진이 설정되지 않았습니다.')
        const vworldOnly = !esriEnabled || url.searchParams.get('vworldOnly') === '1'
        if (provider === 'vworld' && vworldOnly && !vworldImageryCoverage(Number(z), Number(x), Number(y))) throw new HttpError(404, '브이월드 위성사진 제공 범위 밖입니다.')
        let selected = provider === 'vworld' && !vworldImageryCoverage(Number(z), Number(x), Number(y)) ? 'imagery' : provider
        const position = { z: Number(z), x: Number(x), y: Number(y) }
        let tile
        try { tile = await mapTiles.get({ provider: selected, ...position }) }
        catch (error) { if (selected !== 'vworld' || vworldOnly || error.status === 400) throw error; selected = 'imagery'; tile = await mapTiles.get({ provider: selected, ...position }) }
        if (!['elevation', 'terrain', 'ground'].includes(provider)) response.setHeader('X-Waytrace-Imagery-Source', selected === 'vworld' ? 'vworld' : 'esri')
        if (provider === 'ground') response.setHeader('X-Waytrace-Terrain-Revision', ground.version)
        response.setHeader('Content-Type', tile.contentType)
        const ttl = Math.max(0, Math.floor((tile.expires - Date.now()) / 1000))
        const retryVworld = provider === 'vworld' && selected === 'imagery' && vworldImageryCoverage(position.z, position.x, position.y)
        response.setHeader('Cache-Control', tile.cacheable === false ? 'private, no-store' : `private, max-age=${retryVworld ? Math.min(ttl, 60) : ttl}`)
        response.setHeader('ETag', tile.etag)
        response.setHeader('Vary', 'Cookie')
        response.setHeader('X-Waytrace-Tile-Cache', tile.cache)
        if (String(request.headers['if-none-match'] || '').split(/,\s*/).some(value => value.replace(/^W\//, '') === tile.etag || value === '*')) { response.writeHead(304); response.end(); return }
        response.setHeader('Content-Length', tile.body.length)
        response.writeHead(200); response.end(request.method === 'HEAD' ? undefined : tile.body); return
      }
      if (url.pathname === '/api/map/preload' && request.method === 'POST') {
        const body = await readJson(request)
        const imagery = (body?.imagerySource === 'vworld' || !esriEnabled) && vworld.imageryEnabled ? 'vworld' : 'imagery'
        if (imagery === 'imagery' && !esriEnabled) throw new HttpError(503, '사용할 수 있는 위성사진이 없습니다.')
        const visible = body?.visible ?? []
        const planned = mapTilePlan(body?.center, body?.zoom, imagery, visible)
        const plan = mapOptions.preload === false ? [] : planned
        const queued = mapOptions.preload === false ? 0 : mapTiles.warm(body?.center, body?.zoom, imagery, visible)
        const modelsQueued = mapOptions.preload === false ? 0 : vworld.warm(body?.center, body?.zoom, body?.bounds)
        const inView = new Set(visible.map(tile => `${tile.provider === 'imagery' ? imagery : 'ground'}/${tile.z}/${tile.x}/${tile.y}`))
        const tiles = plan.filter(tile => !inView.has(`${tile.provider}/${tile.z}/${tile.x}/${tile.y}`)).slice(0, 96).map(tile => `/api/map/tiles/${tile.provider}/${tile.z}/${tile.x}/${tile.y}${tile.provider === 'vworld' && !esriEnabled ? '?vworldOnly=1' : ''}`)
        json(202, { queued, modelsQueued, tiles }); return
      }
      if (url.pathname === '/api/route' && request.method === 'POST') { json(200, await roadRoute(await readJson(request))); return }
      if (url.pathname === '/api/bus-routes/review' && request.method === 'POST') { json(200, await codex.review({ ...await readJson(request), kind: 'bus' })); return }
      if (url.pathname === '/api/rail-routes/review' && request.method === 'POST') { json(200, await codex.review({ ...await readJson(request), kind: 'rail' })); return }
      if (url.pathname === '/api/providers/codex/check' && request.method === 'POST') {
        const ready = await codex.check()
        json(200, { ready, model: codex.model, message: ready ? '서버의 Codex 계정에 연결되어 있어요. 여러 구간을 묶어서 검토합니다.' : '서버의 Codex 로그인을 확인해 주세요.' }); return
      }
      if (url.pathname === '/api/session' && request.method === 'GET') { json(200, bootstrap()); return }
      if (url.pathname === '/api/session' && request.method === 'DELETE') {
        store.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(sessionToken(request)))
        json(200, { ok: true }, { 'Set-Cookie': cookie('', config.secureCookies !== false) }); return
      }
      // A device asks this small question first and downloads the whole timeline only when it has changed.
      if (url.pathname === '/api/timeline/revision' && request.method === 'GET') { json(200, { revision: store.revision() }); return }
      if (url.pathname === '/api/timeline' && request.method === 'GET') { json(200, store.snapshot()); return }
      if (url.pathname === '/api/timeline' && request.method === 'POST') {
        const operation = await readJson(request)
        const result = store.mutate(operation)
        if (['import', 'place', 'place-delete'].includes(operation.kind)) enricher?.start()
        json(200, result); return
      }
      if (url.pathname === '/api/enrichment' && request.method === 'GET') { json(200, enricher ? { enabled: true, ...enricher.status() } : { enabled: false }); return }
      if (url.pathname === '/api/enrichment/run' && request.method === 'POST') {
        if (!enricher) throw new HttpError(503, '장소 이름 채우기가 꺼져 있습니다.')
        enricher.start()
        json(200, { enabled: true, ...enricher.status() }); return
      }
      if (url.pathname === '/api/enrichment/stop' && request.method === 'POST') {
        enricher?.stop()
        json(200, enricher ? { enabled: true, ...enricher.status() } : { enabled: false }); return
      }
      if (url.pathname === '/api/timeline/source' && request.method === 'GET') {
        const source = store.latestSource()
        if (!source) throw new HttpError(404, '저장된 원본 파일이 없습니다.')
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="Timeline.json"; filename*=UTF-8''${encodeURIComponent(source.name)}` })
        response.end(source.content); return
      }
      if ((url.pathname.startsWith('/api/tago/') || url.pathname.startsWith('/api/korail/')) && request.method === 'GET') {
        const [, , provider, ...rest] = url.pathname.split('/')
        const params = Object.fromEntries(url.searchParams)
        if (provider === 'korail') { json(200, await openData.ask('korail', rest.join('/'), params)); return }
        const operation = rest.join('/')
        // The dated bus services share the path style of the others, so the one that lists the operation answers.
        const owner = ['tago', 'tagoDated'].find(name => openData.has(name, operation))
        if (!owner) throw new HttpError(404, '지원하지 않는 교통 조회입니다.')
        json(200, await openData.ask(owner, operation, params)); return
      }
      if (url.pathname === '/api/providers/opensky/check' && request.method === 'POST') {
        await getOpenSkyToken()
        json(200, { ok: true, message: '항공 API 인증이 정상입니다.' }); return
      }
      if (url.pathname.startsWith('/api/opensky/') && request.method === 'GET') {
        const path = url.pathname.slice('/api/opensky/'.length)
        if (!['flights/all', 'flights/arrival', 'flights/departure', 'flights/aircraft', 'tracks/all', 'states/all'].includes(path)) throw new HttpError(404, '지원하지 않는 항공 조회입니다.')
        const allowed = new Set(['begin', 'end', 'airport', 'icao24', 'time'])
        for (const [key, value] of url.searchParams) if (!allowed.has(key) || !/^[\w-]{1,32}$/.test(value)) throw new HttpError(400, '항공 조회 조건을 확인해 주세요.')
        const token = await getOpenSkyToken()
        const upstream = await fetchImpl(`https://opensky-network.org/api/${path}?${url.searchParams}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(25000) })
        if (upstream.status === 401) openskyToken = null
        if (upstream.status === 404) { json(200, []); return }
        if (!upstream.ok) throw new HttpError(502, '항공 정보를 불러오지 못했습니다. 조회 기간과 API 호출 한도를 확인해 주세요.')
        json(200, await upstream.json()); return
      }
      throw new HttpError(404, '요청한 기능을 찾을 수 없습니다.')
    } catch (error) {
      // Upstream URLs and request bodies may contain credentials, so errors are never reflected or logged.
      json(error instanceof HttpError ? error.status : 503, { error: error instanceof HttpError ? error.message : '서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.', ...(error instanceof HttpError && error.code ? { code: error.code } : {}) })
    }
  })
  server.on('close', () => { mapTiles.close(); ground.close(); vworld.close(); archive?.close() })
  if (warmMaps) server.once('listening', () => { const days = store.snapshot().days; warmTiles(days); warm3d(days) })
  return server
}

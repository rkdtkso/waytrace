import { createHash } from 'node:crypto'
import { HttpError } from './store-errors.mjs'

/** Only the Korean service area uses VWorld imagery; the global map remains available. */
export function vworldImageryCoverage(z, x, y) {
  if (![z, x, y].every(Number.isInteger) || z < 6 || z > 19 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return false
  const lng = (x + 0.5) / 2 ** z * 360 - 180
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / 2 ** z))) * 180 / Math.PI
  return lng >= 124 && lng <= 132 && lat >= 32 && lat <= 39
}

function place(title, address, point, identity = '') {
  const coordinate = [Number(point?.x), Number(point?.y)]
  if (typeof title !== 'string' || !title.trim() || !coordinate.every(Number.isFinite) || Math.abs(coordinate[0]) > 180 || Math.abs(coordinate[1]) > 90 || point?.x == null || point?.y == null || String(point.x).trim() === '' || String(point.y).trim() === '') return null
  return { id: createHash('sha256').update(`${identity}|${title}|${coordinate}`).digest('hex').slice(0, 20), title: String(title).slice(0, 200), address: String(address || '').slice(0, 300), coordinate }
}

/** The caller owns the fixed-origin transport, private credentials and Korean source binding. */
export function createVworldServices({ key, origin, enabled, options, receive }) {
  const searchEnabled = enabled && options.search === true, imageryEnabled = enabled && options.imagery === true
  const cache = new Map(), pending = new Map()
  async function json(path, params) {
    const url = new URL(path, 'https://api.vworld.kr')
    for (const [name, value] of Object.entries({ ...params, key, domain: origin, version: '2.0', format: 'json', crs: 'EPSG:4326' })) url.searchParams.set(name, String(value))
    try {
      const response = JSON.parse((await receive(url)).body.toString('utf8').replace(/^\uFEFF/, '')).response
      if (response?.status === 'NOT_FOUND') return null
      if (response?.status !== 'OK') throw new Error('Provider error')
      return response.result
    } catch { throw new HttpError(502, '지도 장소 검색을 잠시 사용할 수 없습니다.') }
  }
  async function lookup(query) {
    const jobs = [json('/req/search', { service: 'search', request: 'search', query, type: 'place', size: 5, page: 1 }).then(result => (result?.items ?? []).map(item => place(item.title, item.address?.road || item.address?.parcel, item.point, item.id)).filter(Boolean))]
    // Address input also uses the geocoder, which handles road and parcel addresses separately.
    if (/\d/.test(query)) jobs.unshift(json('/req/address', { service: 'address', request: 'getCoord', address: query, type: /(?:로|길)\s*\d/.test(query) ? 'road' : 'parcel', simple: true }).then(result => {
      const item = result && place(query, query, result.point, 'address')
      return item ? [item] : []
    }))
    const settled = await Promise.allSettled(jobs)
    if (settled.every(result => result.status === 'rejected')) throw new HttpError(502, '지도 장소 검색을 잠시 사용할 수 없습니다.')
    const places = []
    for (const result of settled) if (result.status === 'fulfilled') for (const item of result.value) {
      if (!places.some(other => other.title === item.title && Math.abs(other.coordinate[0] - item.coordinate[0]) < 0.00001 && Math.abs(other.coordinate[1] - item.coordinate[1]) < 0.00001)) places.push(item)
    }
    return places.slice(0, 6)
  }
  return {
    searchEnabled, imageryEnabled,
    async search(value) {
      if (!searchEnabled) throw new HttpError(503, '지도 장소 검색이 설정되지 않았습니다.')
      if (typeof value !== 'string' || value.trim().length < 2 || value.trim().length > 120 || /[\x00-\x1f\x7f]/.test(value)) throw new HttpError(400, '장소나 주소를 2~120자로 입력해 주세요.')
      const query = value.trim(), id = createHash('sha256').update(query).digest('hex'), cached = cache.get(id)
      if (cached?.until > Date.now()) return cached.places
      if (!pending.has(id)) pending.set(id, lookup(query).then(places => {
        cache.delete(id); cache.set(id, { places, until: Date.now() + 300000 })
        while (cache.size > 64) cache.delete(cache.keys().next().value)
        return places
      }).finally(() => pending.delete(id)))
      return pending.get(id)
    },
    async imagery(z, x, y) {
      if (!imageryEnabled) throw new HttpError(503, '브이월드 위성사진이 설정되지 않았습니다.')
      if (!vworldImageryCoverage(z, x, y)) throw new HttpError(404, '이 지역은 세계 위성사진으로 표시합니다.')
      const url = new URL(`https://api.vworld.kr/req/wmts/1.0.0/${key}/Satellite/${z}/${y}/${x}.jpeg`)
      const result = await receive(url), headers = {}
      // WMTS reports unavailable imagery as HTTP 200 + an OWS XML exception.
      // Only an explicit missing-file code is absence; auth/quota failures must retry.
      const text=result.body.subarray(0,65536).toString('utf8').replace(/^\uFEFF/,'')
      if(/<(?:[\w-]+:)?ExceptionReport\b/i.test(text)){
        if(/<(?:[\w-]+:)?Exception\b[^>]*\bexceptionCode\s*=\s*["']FileNotFound["']/i.test(text))throw new HttpError(404,'이 지역에는 브이월드 위성사진이 없습니다.','IMAGERY_MISSING')
        throw new HttpError(502,'브이월드 위성사진 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.','IMAGERY_PROVIDER_ERROR')
      }
      for (const name of ['content-type', 'cache-control', 'etag', 'expires', 'age']) if (typeof result.headers?.[name] === 'string') headers[name] = result.headers[name]
      return new Response(result.body, { status: 200, headers })
    },
  }
}

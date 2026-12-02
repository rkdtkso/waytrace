import { setTimeout as delay } from 'node:timers/promises'

/** About 60 metres. Points in the same cell share one lookup, so a home visited a hundred times costs one request. */
const CELL_DEGREES = 0.0006
const SUCCESS_DAYS = 365
const FAILURE_DAYS = 1

export const cellKeyOf = point => `${Math.round(point[0] / CELL_DEGREES)},${Math.round(point[1] / CELL_DEGREES)}`

/** Turns a Nominatim answer into the short label shown in the list and the address facts kept with a stay. */
export function describePlace(result) {
  const address = result?.address ?? {}
  const pointOfInterest = result?.name && result.name !== address.road ? result.name : ''
  const road = address.road ? `${address.road}${address.house_number ? ` ${address.house_number}` : ''}` : ''
  const area = address.suburb ?? address.neighbourhood ?? address.quarter ?? address.village ?? address.borough ?? ''
  const label = pointOfInterest || (road ? `${area} ${road}`.trim() : area) || address.city || address.town || address.county || ''
  if (!label) return null
  const city = address.city ?? address.town ?? address.county ?? address.state ?? ''
  const district = address.borough ?? address.city_district ?? ''
  return {
    name: label,
    detail: [city, district, address.suburb ?? address.neighbourhood].filter(Boolean).join(' '),
    city,
    country: address.country ?? '',
  }
}

/**
 * Looks up place names with the OpenStreetMap Nominatim service, following its usage policy: one request per
 * second at most, an identifying User-Agent, and every answer kept so a place is never asked about twice.
 */
export function createPlaceResolver({ store, fetchImpl = fetch, origin, intervalMs = 1100 }) {
  let lastStart = 0

  async function lookup(point) {
    const wait = lastStart + intervalMs - Date.now()
    if (wait > 0) await delay(wait)
    lastStart = Date.now()
    const query = new URLSearchParams({ format: 'jsonv2', lat: String(point[1]), lon: String(point[0]), zoom: '18', addressdetails: '1', 'accept-language': 'ko' })
    const response = await fetchImpl(`https://nominatim.openstreetmap.org/reverse?${query}`, {
      headers: { 'User-Agent': `Waytrace/1.0 (+${origin}; personal timeline)`, Referer: origin },
      signal: AbortSignal.timeout(20000),
    })
    if (response.status === 429 || response.status >= 500) {
      const error = new Error('장소 이름 서비스가 잠시 응답하지 않습니다.')
      error.retryable = true
      throw error
    }
    if (!response.ok) return null
    const payload = await response.json()
    return payload.error ? null : describePlace(payload)
  }

  /** Resolves each distinct cell once. Returns a map from cell key to place, or to null where nothing is known. */
  async function resolveCells(points, { shouldStop = () => false, onProgress = () => {} } = {}) {
    const cells = new Map()
    for (const point of points) if (!cells.has(cellKeyOf(point))) cells.set(cellKeyOf(point), point)
    const results = new Map()
    let done = 0
    for (const [key, point] of cells) {
      if (shouldStop()) break
      const cacheKey = `place-v1:${key}`
      const cached = store.db.prepare('SELECT payload FROM api_cache WHERE key=? AND expires_at>?').get(cacheKey, Date.now())
      if (cached) {
        results.set(key, JSON.parse(cached.payload))
      } else {
        let place
        try { place = await lookup(point) }
        catch (error) {
          if (!error.retryable) throw error
          // The service asked us to slow down. Wait a minute and try this place once more before giving up.
          await delay(60000)
          place = await lookup(point)
        }
        store.db.prepare('INSERT OR REPLACE INTO api_cache VALUES (?, ?, ?)').run(cacheKey, JSON.stringify(place), Date.now() + (place ? SUCCESS_DAYS : FAILURE_DAYS) * 86400000)
        results.set(key, place)
      }
      onProgress(++done, cells.size)
    }
    return results
  }

  return { resolveCells }
}

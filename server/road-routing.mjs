import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { HttpError } from './store.mjs'

const coordinate = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
const meters = (a, b) => {
  const r = Math.PI / 180
  const h = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(h)))
}
const unavailable = { source: 'unavailable', paths: [] }

/** FOSSGIS's light-use service: identify the app, cache results and start at most one request per second. */
export function createRoadRouter({ store, fetchImpl = fetch, origin, intervalMs = 1100 }) {
  const pending = new Map()
  let queue = Promise.resolve(), lastStart = 0

  /** One request at a time and at most one a second, whatever asks. Both the lines and the walking times go through here. */
  function requestRoute(profile, points) {
    const task = queue.then(async () => {
      await delay(Math.max(0, lastStart + intervalMs - Date.now()))
      lastStart = Date.now()
      const coords = points.map(p => p.join(',')).join(';')
      const response = await fetchImpl(`https://routing.openstreetmap.de/routed-${profile}/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false&continue_straight=false`, {
        headers: { 'User-Agent': `Waytrace/1.0 (+${origin})`, Referer: origin }, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) throw new HttpError(502, '도로 경로를 확인하지 못했습니다.')
      return response.json()
    })
    queue = task.catch(() => {})
    return task
  }

  const roadRoute = async body => {
    if (!body || !['walk', 'car', 'bus'].includes(body.mode) || !Array.isArray(body.coordinates) || body.coordinates.length < 2 || body.coordinates.length > 80 || !body.coordinates.every(coordinate)) throw new HttpError(400, '도로 경로를 확인할 위치가 올바르지 않습니다.')
    const profile = body.mode === 'walk' ? 'foot' : 'car'
    const points = body.coordinates.map(p => p.map(v => +v.toFixed(6)))
    const length = points.reduce((sum, p, i) => sum + (i ? meters(points[i - 1], p) : 0), 0)
    if (length > 1000000) return unavailable
    const key = `road-v1:${createHash('sha256').update(JSON.stringify([profile, points])).digest('hex')}`
    const cached = store.db.prepare('SELECT payload FROM api_cache WHERE key=? AND expires_at>?').get(key, Date.now())
    if (cached) return JSON.parse(cached.payload)
    if (pending.has(key)) return pending.get(key)
    if (pending.size >= 4) throw new HttpError(429, '경로를 순서대로 확인하고 있습니다. 잠시 후 다시 시도해 주세요.')
    const task = (async () => {
      const payload = await requestRoute(profile, points)
      if (payload.code !== 'Ok' && payload.code !== 'NoRoute' && payload.code !== 'NoSegment') throw new HttpError(502, '도로 경로 응답을 읽을 수 없습니다.')
      const route = payload.routes?.[0], path = route?.geometry?.coordinates
      const maxSnap = body.mode === 'walk' ? 100 : 250
      const snapped = payload.waypoints?.length === points.length && payload.waypoints.every(p => Number.isFinite(p.distance) && p.distance <= maxSnap)
      const valid = payload.code === 'Ok' && route?.geometry?.type === 'LineString' && Array.isArray(path) && path.length >= 2 && path.length <= 50000 && path.every(coordinate)
        && snapped && Number.isFinite(route.distance) && route.distance > 2 && route.distance <= Math.max(1000, length * 4)
      const geometry = valid ? { source: 'road', paths: [path] } : unavailable
      store.db.prepare('INSERT OR REPLACE INTO api_cache VALUES (?, ?, ?)').run(key, JSON.stringify(geometry), Date.now() + (valid ? 30 : 1) * 86400000)
      return geometry
    })()
    pending.set(key, task)
    try { return await task } finally { pending.delete(key) }
  }

  /**
   * How long the given places take to travel in order, in seconds, or null when the service finds no way between them.
   * The answer is kept for a month, so a place pair is asked about once.
   */
  const travelSeconds = async (profile, maxSnapMeters, coordinates) => {
    if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > 80 || !coordinates.every(coordinate)) throw new HttpError(400, '이동 시간을 확인할 위치가 올바르지 않습니다.')
    const points = coordinates.map(p => p.map(v => +v.toFixed(6)))
    const length = points.reduce((sum, p, i) => sum + (i ? meters(points[i - 1], p) : 0), 0)
    const key = `${profile}-time-v1:${createHash('sha256').update(JSON.stringify(points)).digest('hex')}`
    const cached = store.db.prepare('SELECT payload FROM api_cache WHERE key=? AND expires_at>?').get(key, Date.now())
    if (cached) return JSON.parse(cached.payload).seconds
    const payload = await requestRoute(profile, points)
    if (payload.code !== 'Ok' && payload.code !== 'NoRoute' && payload.code !== 'NoSegment') throw new HttpError(502, '이동 시간 응답을 읽을 수 없습니다.')
    const route = payload.routes?.[0]
    const snapped = payload.waypoints?.length === points.length && payload.waypoints.every(p => Number.isFinite(p.distance) && p.distance <= maxSnapMeters)
    const valid = payload.code === 'Ok' && snapped && Number.isFinite(route?.duration) && route.duration >= 0 && Number.isFinite(route.distance) && route.distance <= Math.max(1000, length * 4)
    const seconds = valid ? Math.round(route.duration) : null
    store.db.prepare('INSERT OR REPLACE INTO api_cache VALUES (?, ?, ?)').run(key, JSON.stringify({ seconds }), Date.now() + (valid ? 30 : 1) * 86400000)
    return seconds
  }
  roadRoute.walkingSeconds = coordinates => travelSeconds('foot', 100, coordinates)
  roadRoute.drivingSeconds = coordinates => travelSeconds('car', 250, coordinates)
  return roadRoute
}

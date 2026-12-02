import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { HttpError } from './store-errors.mjs'
import { metersBetween } from './place-geometry.mjs'
import { createMetroRouter, isTrackLength, MAX_SERVICE_SNAP_METERS } from './metro-routing.mjs'

const BASE_URL = 'https://brouter.de/brouter'
const SIMPLIFY_METERS = 6
const ACCEPTED_DAYS = 90
const REFUSED_DAYS = 14
const RAILWAY_TAG = /(?:^|\s)railway=(rail|subway|light_rail|narrow_gauge|monorail|funicular)(?:\s|$)/

const coordinate = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90
const round = point => point.map(value => Math.round(value * 1e5) / 1e5)

/** Drops points that lie within `tolerance` metres of the line between their neighbours (Douglas-Peucker). */
export function simplify(points, tolerance = SIMPLIFY_METERS) {
  if (points.length <= 2) return points
  const keep = new Array(points.length).fill(false)
  keep[0] = keep[points.length - 1] = true
  const stack = [[0, points.length - 1]]
  while (stack.length) {
    const [first, last] = stack.pop()
    let farthest = -1
    let farthestDistance = tolerance
    const metersPerLng = Math.cos(points[first][1] * Math.PI / 180) * 111320
    const [ax, ay] = [points[first][0] * metersPerLng, points[first][1] * 110540]
    const [bx, by] = [points[last][0] * metersPerLng, points[last][1] * 110540]
    const span = Math.hypot(bx - ax, by - ay)
    for (let index = first + 1; index < last; index++) {
      const [px, py] = [points[index][0] * metersPerLng, points[index][1] * 110540]
      const distance = span === 0 ? Math.hypot(px - ax, py - ay) : Math.abs((by - ay) * (px - ax) - (bx - ax) * (py - ay)) / span
      if (distance > farthestDistance) { farthest = index; farthestDistance = distance }
    }
    if (farthest !== -1) { keep[farthest] = true; stack.push([first, farthest], [farthest, last]) }
  }
  return points.filter((_, index) => keep[index])
}

/**
 * Finds the way along railway tracks between two recorded positions with the public BRouter service. It is asked one
 * pair of positions at a time, because a route over a long stretch picks whichever line is shortest and not the one
 * that was ridden. An answer that detours, ends away from the positions or leaves the tracks is refused, and the
 * recorded positions stay joined by a straight line. The service answers 403 when it is asked too fast, so requests
 * are spaced out and a refused request waits before it is repeated.
 */
let bundledMetro = null
/** The way along the tracks of a subway or light rail line from the bundled track ways, whose graph is built on first use. */
const bundledMetroRoute = (from, to) => (bundledMetro ??= createMetroRouter())(from, to)

export function createRailRouter({ store, fetchImpl = fetch, origin, intervalMs = 2500, retryWaitMs = 60000, maxRetries = 3, metroRoute = bundledMetroRoute }) {
  let queue = Promise.resolve()
  let lastStart = 0

  function request(from, to) {
    const task = queue.then(async () => {
      for (let attempt = 0; ; attempt++) {
        await delay(Math.max(0, lastStart + intervalMs - Date.now()))
        lastStart = Date.now()
        const response = await fetchImpl(`${BASE_URL}?lonlats=${from.join(',')}|${to.join(',')}&profile=rail&alternativeidx=0&format=geojson`, {
          headers: { 'User-Agent': `Waytrace/1.0 (+${origin}; personal timeline)`, Referer: origin }, signal: AbortSignal.timeout(30000),
        })
        if (response.status === 403 || response.status === 429 || response.status >= 500) {
          if (attempt >= maxRetries) { const error = new HttpError(503, '철도 길찾기 서비스가 잠시 요청을 받지 않습니다.'); error.retryable = true; throw error }
          await delay(retryWaitMs)
          continue
        }
        return { ok: response.ok, text: await response.text() }
      }
    })
    queue = task.catch(() => {})
    return task
  }

  /** The path the service finds between the two positions, or null when it has no acceptable way along the tracks. */
  async function serviceRoute(start, end) {
    const key = `rail-v1:${createHash('sha256').update(JSON.stringify([start, end])).digest('hex')}`
    const cached = store.db.prepare('SELECT payload FROM api_cache WHERE key=? AND expires_at>?').get(key, Date.now())
    if (cached) return JSON.parse(cached.payload).path
    const { ok, text } = await request(start, end)
    let path = null
    if (ok) {
      let answer = null
      try {
        answer = JSON.parse(text)
      } catch {
        // A cut-off answer says nothing about the tracks, so it is not remembered and the bundled ways are tried.
        return null
      }
      const feature = answer?.features?.[0]
      const points = feature?.geometry?.type === 'LineString' ? feature.geometry.coordinates.map(point => [point[0], point[1]]) : []
      const messages = feature?.properties?.messages ?? []
      const tagColumn = messages[0]?.indexOf('WayTags') ?? -1
      const onTracks = tagColumn >= 0 && messages.length > 1 && messages.slice(1).every(row => RAILWAY_TAG.test(String(row[tagColumn])))
      const straight = metersBetween(start, end)
      const length = Number(feature?.properties?.['track-length'])
      const shaped = points.length >= 2 && onTracks && Number.isFinite(length) && isTrackLength(length, straight)
        && metersBetween(points[0], start) <= MAX_SERVICE_SNAP_METERS && metersBetween(points[points.length - 1], end) <= MAX_SERVICE_SNAP_METERS
      path = shaped ? simplify(points.map(round)) : null
    }
    // The service said "not mapped" or "no track" in plain text. That is a stable answer, so it is kept for a shorter while.
    store.db.prepare('INSERT OR REPLACE INTO api_cache VALUES (?, ?, ?)').run(key, JSON.stringify({ path }), Date.now() + (path ? ACCEPTED_DAYS : REFUSED_DAYS) * 86400000)
    return path
  }

  /** The path between the two positions, or null when no acceptable way along the tracks exists. A subway or light rail line the service cannot follow is followed on the bundled track ways. */
  return async function route(from, to) {
    if (!coordinate(from) || !coordinate(to)) throw new HttpError(400, '철도 경로 요청을 확인해 주세요.')
    const [start, end] = [round(from), round(to)]
    const found = await serviceRoute(start, end)
    if (found) return found
    const bundled = metroRoute(start, end)
    return bundled ? simplify(bundled.map(round)) : null
  }
}

import test from 'node:test'
import assert from 'node:assert/strict'
import { TimelineStore } from './store.mjs'
import { createRailRouter, simplify } from './rail-routing.mjs'
import { applyRailDistances, applyRailShapes, buildRailShape, railGaps, RAIL_FIT_VERSION, ridesNeedingRailShape } from './rail-shapes.mjs'
import { createMetroRouter } from './metro-routing.mjs'
import { createEnricher } from './enrichment.mjs'

const a = [129.0, 35.5]
const b = [129.05, 35.5]
const bend = [129.025, 35.502]
const TAGS = ['Longitude', 'Latitude', 'Elevation', 'Distance', 'CostPerKm', 'ElevCost', 'TurnCost', 'NodeCost', 'InitialCost', 'WayTags']
const answer = (points, { length = 4600, tags = 'railway=rail electrified=yes', snap = 0 } = {}) => Response.json({
  features: [{ geometry: { type: 'LineString', coordinates: points.map(point => [point[0] + snap, point[1], 10]) }, properties: { 'track-length': String(length), messages: [TAGS, ...points.slice(1).map(() => ['0', '0', '0', '0', '0', '0', '0', '0', '0', tags])] } }],
})
function fixture(t, fetchImpl) {
  const store = new TimelineStore(':memory:')
  t.after(() => store.close())
  return { store, route: createRailRouter({ store, fetchImpl, origin: 'https://waytrace.example', intervalMs: 0, retryWaitMs: 0, maxRetries: 2, metroRoute: () => null }) }
}

test('the way along the tracks is kept, simplified and remembered, and the call identifies the app', async t => {
  const calls = []
  const f = fixture(t, async (url, options) => { calls.push({ url, options }); return answer([a, [129.01, 35.5004], [129.02, 35.5008], bend, [129.03, 35.5008], b]) })
  const path = await f.route(a, b)
  assert.deepEqual([path[0], path.at(-1)], [a, b]); assert(path.length >= 2)
  assert.match(calls[0].url, /profile=rail/); assert.match(calls[0].options.headers['User-Agent'], /Waytrace/)
  assert.deepEqual(await f.route(a, b), path); assert.equal(calls.length, 1)
})

test('a route that detours, misses the places, leaves the tracks or is not found gives nothing', async t => {
  const detour = fixture(t, async () => answer([a, bend, b], { length: 9000 }))
  assert.equal(await detour.route(a, b), null)
  const offSnap = fixture(t, async () => answer([a, bend, b], { snap: 0.05 }))
  assert.equal(await offSnap.route(a, b), null)
  const road = fixture(t, async () => answer([a, bend, b], { tags: 'highway=residential' }))
  assert.equal(await road.route(a, b), null)
  const none = fixture(t, async () => new Response('no track found', { status: 500 }))
  await assert.rejects(none.route(a, b), { retryable: true })
  const missing = fixture(t, async () => new Response('from-position not mapped in existing datafile', { status: 400 }))
  assert.equal(await missing.route(a, b), null)
})

test('a service that asks to be left alone is waited for and a lasting refusal is not remembered', async t => {
  let calls = 0
  const f = fixture(t, async () => { calls++; return calls < 3 ? new Response('Please, retry later!', { status: 403 }) : answer([a, bend, b]) })
  assert.notEqual(await f.route(a, b), null); assert.equal(calls, 3)
  let refused = 0
  const g = fixture(t, async () => { refused++; return new Response('Please, retry later!', { status: 403 }) })
  await assert.rejects(g.route(a, b), { retryable: true, status: 503 })
  assert.equal(refused, 3)
  assert.equal(g.store.db.prepare('SELECT COUNT(*) AS count FROM api_cache').get().count, 0)
  await assert.rejects(f.route([200, 0], b), { status: 400 })
})

test('simplifying keeps the ends and the bends and drops points on a straight line', () => {
  const line = [[0, 0], [0.0001, 0], [0.0002, 0], [0.0003, 0.0003], [0.0004, 0.0003]]
  assert.deepEqual(simplify(line, 6), [[0, 0], [0.0002, 0], [0.0003, 0.0003], [0.0004, 0.0003]].filter((_, index) => index >= 0))
})

const ride = (extra = {}) => ({ id: 'r', mode: 'subway', startTime: '09:00', endTime: '09:30', durationMinutes: 30, distanceKm: 8, originName: '출발 지점', destinationName: '도착 지점', coordinates: [a, [129.05, 35.5], [129.1, 35.5]], confidence: 'estimated', geometry: { source: 'recorded', paths: [[a, [129.05, 35.5], [129.1, 35.5]]] }, ...extra })
const day = journeys => ({ date: '2026-03-01', weekdayLabel: '일', title: '기록', summaryRoute: '', cities: [], countries: [], totalDistanceKm: 0, totalDurationMinutes: 0, items: journeys.map(journey => ({ kind: 'journey', journey })) })

test('only straight stretches of a rail ride are replaced and the recorded positions stay the ends', () => {
  const journey = ride()
  assert.deepEqual(railGaps(journey).map(gap => `${gap.pathIndex}:${gap.index}`), ['0:1', '0:2'])
  const routed = new Map([['0:1', [a, bend, [129.05, 35.5]]], ['0:2', null]])
  const shape = buildRailShape(journey, routed)
  assert.deepEqual(shape.paths[0], [a, bend, [129.05, 35.5], [129.1, 35.5]]); assert.deepEqual([shape.routedCount, shape.keptCount], [1, 1])
  const untouched = buildRailShape(journey, new Map())
  assert.deepEqual(untouched.paths[0], journey.geometry.paths[0])
})

test('rides without a long straight stretch, set by hand, already fitted or by other modes are not asked about', () => {
  const days = [day([ride(), ride({ id: 'edit', userCorrected: true }), ride({ id: 'done', railChecked: true, railFitVersion: RAIL_FIT_VERSION }), ride({ id: 'fitted', railFitVersion: RAIL_FIT_VERSION, geometry: { source: 'rail', paths: [[a, b]] } }), ride({ id: 'bus', mode: 'bus' }),
    ride({ id: 'tight', coordinates: [a, [129.001, 35.5]], geometry: { source: 'recorded', paths: [[a, [129.001, 35.5]]] } }), ride({ id: 'far', coordinates: [a, [132.0, 35.5]], geometry: { source: 'unavailable', paths: [] } })])]
  assert.deepEqual(ridesNeedingRailShape(days).map(entry => entry.journey.id), ['r'])
})

test('a ride checked under an older version is fitted again, and a short ride with its two ends only is fitted too', () => {
  const sole = [a, [129.004, 35.5]]
  const days = [day([ride({ id: 'old', railChecked: true }), ride({ id: 'short', coordinates: sole, geometry: { source: 'unavailable', paths: [] } }), ride({ id: 'tiny', coordinates: [a, [129.001, 35.5]], geometry: { source: 'unavailable', paths: [] } })])]
  assert.deepEqual(ridesNeedingRailShape(days).map(entry => entry.journey.id), ['old', 'short'])
  assert.deepEqual(railGaps(days[0].items[1].journey).map(gap => [gap.from, gap.to]), [sole])
  // A shape that kept a straight stretch is fitted again for it, and the stretches already followed are kept in the count.
  const partly = ride({ id: 'partly', railChecked: true, geometry: { source: 'rail', paths: [[a, b]], routed: { stretches: 3, straight: 1 } } })
  assert.deepEqual(ridesNeedingRailShape([day([partly])]).map(entry => entry.journey.id), ['partly'])
  const { days: out } = applyRailShapes([day([partly])], new Map([['2026-03-01/partly', { paths: [[a, bend, b]], routedCount: 1, keptCount: 0 }]]))
  assert.deepEqual(out[0].items[0].journey.geometry.routed, { stretches: 4, straight: 0 })
})

test('a stretch where the chosen line changes runs through the station of the change, and a station off the stretch is left out', async () => {
  const [change, away] = [[129.025, 35.5003], [129.025, 35.6]]
  const leg = (from, to) => ({ from: { coordinate: from }, to: { coordinate: to } })
  const journey = ride({ coordinates: [a, b], geometry: { source: 'unavailable', paths: [] }, transit: { legs: [leg(a, change), leg(change, b)] } })
  assert.deepEqual(railGaps(journey).map(gap => gap.via), [[change]])
  assert.deepEqual(railGaps({ ...journey, transit: { legs: [leg(a, away), leg(away, b)] } }).map(gap => gap.via), [[]])
  const asked = []
  const store = new TimelineStore(':memory:')
  store.mutate({ id: 'seed', kind: 'import', days: [day([journey])] })
  const railRoute = async (from, to) => { asked.push([from, to]); return [from, [(from[0] + to[0]) / 2, 35.4999], to] }
  const enricher = createEnricher({ store, places: { resolveCells: async () => new Map() }, roadRoute: async () => ({ source: 'unavailable', paths: [] }), railRoute })
  enricher.start()
  while (enricher.status().running) await new Promise(resolve => setTimeout(resolve, 5))
  assert.deepEqual(asked, [[a, change], [change, b]])
  const [fitted] = store.snapshot().days[0].items.map(item => item.journey)
  assert.ok(fitted.geometry.paths[0].some(point => point[0] === change[0] && point[1] === change[1]))
  store.close()
})

test('an answer that is cut off is not remembered and gives nothing', async t => {
  const f = fixture(t, async () => new Response('{"features":[{"geometry":{"type":"LineString","coordinates":[[129.0,35.5,10],', { status: 200 }))
  assert.equal(await f.route(a, b), null)
  assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM api_cache').get().n, 0)
})

test('a line the service cannot follow is followed on the bundled track ways, and a place away from them gives nothing', async t => {
  // Two parallel one-way tracks of a line, as OpenStreetMap maps them, with a short way across between them.
  const track = (lat, lons) => lons.flatMap(lon => [lon, lat])
  const ways = [track(35.5, [129.0, 129.01, 129.02, 129.03]), track(35.5002, [129.03, 129.02, 129.01, 129.0])]
  const { store } = fixture(t, async () => new Response('', { status: 404 }))
  const route = createRailRouter({ store, fetchImpl: async () => new Response('', { status: 404 }), origin: 'https://waytrace.example', intervalMs: 0, retryWaitMs: 0, maxRetries: 2, metroRoute: createMetroRouter(ways) })
  const path = await route([129.0004, 35.5001], [129.0296, 35.5001])
  assert.ok(path && path.length >= 2 && path.at(-1)[0] > 129.029)
  assert.ok(path.every(point => point[1] >= 35.4999 && point[1] <= 35.5003))
  assert.equal(await route([129.0004, 35.52], [129.0296, 35.52]), null)
})

test('a fitted ride keeps its recorded positions and a ride with nothing found is only marked as checked', () => {
  const days = [day([ride(), ride({ id: 'none' })])]
  const shapes = new Map([['2026-03-01/r', { paths: [[a, bend, b]], routedCount: 1, keptCount: 0 }], ['2026-03-01/none', { paths: [], routedCount: 0, keptCount: 2 }]])
  const { days: out, changed } = applyRailShapes(days, shapes)
  const [fitted, unfitted] = out[0].items.map(item => item.journey)
  assert.equal(changed, 2)
  assert.deepEqual(fitted.coordinates, ride().coordinates); assert.deepEqual([fitted.geometry.source, fitted.geometry.routed, fitted.railChecked], ['rail', { stretches: 1, straight: 0 }, true])
  assert.deepEqual([unfitted.geometry.source, unfitted.railChecked], ['recorded', true])
  assert.equal(applyRailShapes(out, shapes).changed, 0)
})

test('the enricher saves the rides it fitted and stays unfinished when the service refuses', async () => {
  const store = new TimelineStore(':memory:')
  store.mutate({ id: 'seed', kind: 'import', days: [day([ride(), ride({ id: 'second' })])] })
  let asked = 0
  const railRoute = async () => { asked++; if (asked > 2) { const error = new Error('busy'); error.retryable = true; throw error } return [a, bend, b] }
  const enricher = createEnricher({ store, places: { resolveCells: async () => new Map() }, roadRoute: async () => ({ source: 'unavailable', paths: [] }), railRoute })
  enricher.start()
  while (enricher.status().running) await new Promise(resolve => setTimeout(resolve, 5))
  const [first, second] = store.snapshot().days[0].items.map(item => item.journey)
  assert.equal(first.geometry.source, 'rail'); assert.equal(first.railChecked, true)
  assert.equal(second.railChecked, undefined); assert.equal(enricher.status().remaining.rails, 1); assert.match(enricher.status().error, /busy/)
  store.close()
})

test('the distance of a fitted rail ride follows its route, keeps what Google gave, and is left alone when Google gave more or the ride was set by hand', () => {
  const fitted = (id, distanceKm, paths, extra = {}) => ({ kind: 'journey', journey: { id, mode: 'train', startTime: '08:00', endTime: '09:00', durationMinutes: 60, distanceKm, originName: '가', destinationName: '나', coordinates: [paths[0][0], paths[0].at(-1)], confidence: 'estimated', geometry: { source: 'rail', paths }, ...extra } })
  const route = [[129.0, 35.5], [129.05, 35.5], [129.1, 35.5]]
  const day = items => [{ date: '2026-03-01', weekdayLabel: '일', title: '기록', summaryRoute: '', cities: [], countries: [], totalDistanceKm: 0, totalDurationMinutes: 0, items }]
  const items = [
    fitted('sparse', 5, [route]), fitted('generous', 27.1, [route]), fitted('edited', 5, [route], { userCorrected: true }),
    { kind: 'journey', journey: { ...fitted('road', 5, [route]).journey, geometry: { source: 'road', paths: [route] } } },
  ]
  const { days, changed } = applyRailDistances(day(items))
  const [sparse, generous, edited, road] = days[0].items.map(item => item.journey)
  assert.equal(changed, 1)
  assert.ok(Math.abs(sparse.distanceKm - 9.1) < 0.1, `${sparse.distanceKm}`); assert.equal(sparse.recordedDistanceKm, 5)
  assert.deepEqual([generous.distanceKm, 'recordedDistanceKm' in generous, edited.distanceKm, road.distanceKm], [27.1, false, 5, 5])
  assert.equal(applyRailDistances(days).changed, 0)
  // A route fitted again, shorter, never takes the distance below what Google gave.
  const refit = day([fitted('sparse', sparse.distanceKm, [[route[0], route[1]]], { recordedDistanceKm: 5 })])
  assert.deepEqual([applyRailDistances(refit).days[0].items[0].journey.distanceKm, applyRailDistances(refit).days[0].items[0].journey.recordedDistanceKm], [5, 5])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { TimelineStore } from './store.mjs'
import { createEnricher } from './enrichment.mjs'
import { railCatalog } from './rail-candidates.mjs'
import { applyRailLinks, planRailLinks } from './rail-links.mjs'

const at = (name, region) => railCatalog.stations.find(station => station.name === name && station.region === region).coordinate
const seoul = at('서울', '수도권'), osong = at('오송', '한국'), dongdaegu = at('동대구', '한국'), ulsan = at('울산', '한국')
const nearby = ([longitude, latitude]) => [longitude + 0.0005, latitude]
const stay = (id, placeName, coordinate, arrivalTime, departureTime, durationMinutes) => ({ kind: 'stay', stay: { id, placeName, subtitle: '', city: '', country: '대한민국', arrivalTime, departureTime, durationMinutes, coordinate, category: 'landmark', geocoded: true } })
const ride = (id, mode, coordinates, startTime, endTime, durationMinutes, distanceKm, extra = {}) => ({ kind: 'journey', journey: { id, mode, startTime, endTime, durationMinutes, distanceKm, originName: '가', destinationName: '나', coordinates, confidence: 'estimated', ...extra } })
const day = items => ({ date: '2026-02-27', weekdayLabel: '금', title: '기록', summaryRoute: '', cities: [], countries: [], totalDistanceKm: 0, totalDurationMinutes: 0, items })

/** The evening of 2026-02-27, as Google recorded it. The two trains between Seoul, Osong and Dongdaegu are inside the stays. */
const evening = () => day([
  stay('s1', '맥도날드', nearby(seoul), '20:30', '21:31', 61), ride('w', 'walk', [osong, nearby(osong)], '21:31', '21:39', 8, 0.1),
  stay('s2', '오송역', osong, '21:39', '22:21', 42), stay('s3', '동대구역', dongdaegu, '22:21', '23:23', 62),
  ride('k', 'train', [dongdaegu, ulsan], '23:23', '23:49', 26, 59, { geometry: { source: 'rail', paths: [[dongdaegu, ulsan]] } }),
])

test('two stations far apart with nothing between them become a train ride taken out of the stay that held the time', () => {
  const plan = planRailLinks([evening()])
  assert.deepEqual(plan.map(link => [link.kind, link.stationFrom.name, link.stationTo.name, link.host, link.leg.mode, link.leg.minutes]), [['insert', '서울', '오송', 'before', 'train', 42], ['insert', '오송', '동대구', 'after', 'train', 54]])
  const { days, changed } = applyRailLinks([evening()], plan, new Map())
  const [mcdonalds, first, walk, osongStay, second, dongdaeguStay, express] = days[0].items
  assert.equal(changed, 2)
  assert.deepEqual([mcdonalds.stay.departureTime, mcdonalds.stay.durationMinutes], ['20:49', 19])
  assert.deepEqual([first.journey.mode, first.journey.startTime, first.journey.endTime, first.journey.durationMinutes, first.journey.originName, first.journey.destinationName], ['train', '20:49', '21:31', 42, '서울역', '오송역'])
  assert.ok(first.journey.distanceKm > 100 && first.journey.inferred.source === 'rail-gap' && first.journey.confidence === 'estimated')
  assert.deepEqual([osongStay.stay.durationMinutes, second.journey.startTime, second.journey.endTime, dongdaeguStay.stay.arrivalTime, dongdaeguStay.stay.durationMinutes], [42, '22:21', '23:15', '23:15', 8])
  assert.equal(walk.journey.id, 'w'); assert.equal(express.journey.id, 'k')
  // The ride begins where the stay ended and ends where the next place begins, so nothing more is planned.
  assert.deepEqual(planRailLinks(days), [])
  const total = days[0].items.reduce((sum, item) => sum + (item.kind === 'stay' ? item.stay.durationMinutes : item.journey.durationMinutes), 0)
  assert.equal(total, evening().items.reduce((sum, item) => sum + (item.kind === 'stay' ? item.stay.durationMinutes : item.journey.durationMinutes), 0))
})

test('a ride that begins at a recorded place right after a stay holds the stay at the departing end, and one that cannot hold the jump gets a hidden leg', () => {
  const centum = at('센텀시티', '부산'), deokha = at('덕하', '부산'), gaeunpo = at('개운포', '부산')
  // Four kilometres in eight minutes cannot also cover the thirty-nine kilometres from the station before it.
  const hidden = planRailLinks([day([stay('c', '센텀시티역', centum, '17:02', '18:21', 79), ride('d', 'train', [deokha, gaeunpo], '18:21', '18:29', 8, 4)])])
  assert.deepEqual(hidden.map(link => [link.kind, link.stationFrom.name, link.stationTo.name, link.host]), [['insert', '센텀시티', '덕하', 'before']])
  assert.equal(hidden[0].leg.minutes, 59)
  // A ride whose shape lost the start of its recording still begins at the station it left, so nothing is hidden before it.
  const gwangan = at('광안', '부산'), bexco = at('벡스코', '부산')
  const shapeShort = day([stay('g', '광안역', gwangan, '16:02', '17:27', 85), ride('b', 'train', [bexco, deokha, gaeunpo], '17:27', '18:39', 72, 42, { geometry: { source: 'rail', paths: [[deokha, gaeunpo]] } })])
  assert.deepEqual(planRailLinks([shapeShort]), [])
  // A stay that is too short to hold the leg leaves it unmade, and a flight or two rail rides in a row are left alone.
  assert.deepEqual(planRailLinks([day([stay('c', '센텀시티역', centum, '18:20', '18:21', 1), ride('d', 'train', [deokha, gaeunpo], '18:21', '18:29', 8, 4)])]), [])
  assert.deepEqual(planRailLinks([day([stay('s', '서울역', seoul, '10:00', '12:00', 120), ride('f', 'flight', [osong, dongdaegu], '12:00', '13:00', 60, 143)])]), [])
  assert.deepEqual(planRailLinks([day([ride('a', 'train', [seoul, osong], '10:00', '11:00', 60, 109), ride('b', 'train', [dongdaegu, ulsan], '11:00', '12:00', 60, 59)])]), [])
})

test('a ride that stops short of the station is stretched to it along the tracks, and without a way found it stays as it was', () => {
  const [mid, from] = [[127.45, 36.318], seoul]
  const departing = day([stay('u', '울산역', ulsan, '07:29', '08:32', 63), ride('t', 'train', [[126.95, 37.36], mid, from], '08:32', '11:42', 190, 27.1, { geometry: { source: 'rail', paths: [[mid, from]], routed: { stretches: 3, straight: 0 } } })])
  const [link] = planRailLinks([departing])
  assert.deepEqual([link.kind, link.side, link.journeyId], ['extend', 'start', 't'])
  const way = [ulsan, [128.3, 36.0], mid]
  const joined = applyRailLinks([departing], [link], new Map([[link.key, way]])).days[0].items[1].journey
  assert.deepEqual(joined.geometry.paths[0], [ulsan, [128.3, 36.0], mid, from]); assert.equal(joined.geometry.routed.stretches, 4)
  assert.deepEqual(joined.coordinates[0], ulsan)
  // A line chosen for the old ends is dropped, so it is asked about again.
  const lined = applyRailLinks([{ ...departing, items: [departing.items[0], { kind: 'journey', journey: { ...departing.items[1].journey, confidence: 'high', transit: { id: 'x' }, transitReview: { provider: 'codex' }, transitCandidates: [{ id: 'x' }] } }] }], [link], new Map([[link.key, way]])).days[0].items[1].journey
  assert.deepEqual(['transit' in lined, 'transitReview' in lined, 'transitCandidates' in lined, lined.confidence], [false, false, false, 'estimated'])
  assert.equal(applyRailLinks([departing], [link], new Map([[link.key, null]])).changed, 0)
  assert.deepEqual(planRailLinks(applyRailLinks([departing], [link], new Map([[link.key, way]])).days), [])
  // A recording that never reaches the station, with only its two ends, takes the way into its positions.
  const sparse = day([stay('u', '울산역', ulsan, '07:29', '08:32', 63), ride('t', 'train', [mid, from], '08:32', '11:42', 190, 27.1)])
  const [sparseLink] = planRailLinks([sparse])
  assert.deepEqual(applyRailLinks([sparse], [sparseLink], new Map([[sparseLink.key, way]])).days[0].items[1].journey.coordinates, [ulsan, [128.3, 36.0], mid, from])
  // A ride set by hand is never stretched.
  assert.deepEqual(planRailLinks([day([departing.items[0], { kind: 'journey', journey: { ...departing.items[1].journey, userCorrected: true } }])]), [])
})

test('a short jump to the station is joined when the recorded end of the ride is a stray, and left to the usual fitting otherwise', () => {
  const [shapeStart, shapeEnd, stray] = [[dongdaegu[0] + 0.035, dongdaegu[1]], [129.3627, 35.5578], [128.9406, 35.9592]]
  const drawn = { geometry: { source: 'rail', paths: [[shapeStart, shapeEnd]] } }
  const before = stay('d', '동대구역', dongdaegu, '17:24', '17:36', 12)
  const [link] = planRailLinks([day([before, ride('t', 'train', [stray, shapeStart, shapeEnd], '17:36', '19:02', 86, 99.9, drawn)])])
  assert.deepEqual([link.kind, link.side, link.journeyId], ['extend', 'start', 't'])
  // The end that reaches the station takes its name, and the other end keeps the one it had.
  const joined = applyRailLinks([day([before, ride('t', 'train', [stray, shapeStart, shapeEnd], '17:36', '19:02', 86, 99.9, drawn)])], [link], new Map([[link.key, [dongdaegu, shapeStart]]])).days[0].items[1].journey
  assert.deepEqual([joined.originName, joined.destinationName], ['동대구역', '나'])
  assert.deepEqual(planRailLinks([day([before, ride('t', 'train', [shapeStart, shapeEnd], '17:36', '19:02', 86, 99.9, drawn)])]), [])
})

test('the separate shapes of one rail ride are joined along the tracks where they are far apart, and left when no way is found', () => {
  const [first, second, third] = [[dongdaegu, [128.7, 35.8]], [[128.9, 35.7], [129.0, 35.6]], [[129.0, 35.6], [129.1, 35.55], ulsan]]
  const split = day([ride('k', 'train', [dongdaegu, ulsan], '23:23', '23:49', 26, 59, { geometry: { source: 'rail', paths: [first, second, third], routed: { stretches: 2, straight: 0 } } })])
  const plan = planRailLinks([split])
  // The second and third shapes meet, so only the gap between the first and second is joined.
  assert.deepEqual(plan.map(link => [link.kind, link.pathIndex]), [['bridge', 0]])
  const way = [[128.7, 35.8], [128.8, 35.75], [128.9, 35.7]]
  const joined = applyRailLinks([split], plan, new Map([[plan[0].key, way]])).days[0].items[0].journey
  assert.deepEqual(joined.geometry.paths, [[dongdaegu, [128.7, 35.8], [128.8, 35.75], [128.9, 35.7], [129.0, 35.6]], third]); assert.equal(joined.geometry.routed.stretches, 3)
  assert.equal(applyRailLinks([split], plan, new Map([[plan[0].key, null]])).changed, 0)
  assert.deepEqual(planRailLinks(applyRailLinks([split], plan, new Map([[plan[0].key, way]])).days), [])
  const edited = day([{ kind: 'journey', journey: { ...split.items[0].journey, userCorrected: true } }])
  assert.deepEqual(planRailLinks([edited]), [])
})

test('the enricher routes only the extensions, makes the hidden legs, saves what it found and is quiet when run again', async t => {
  const store = new TimelineStore(':memory:')
  t.after(() => store.close())
  const [mid, from] = [[127.45, 36.318], seoul]
  store.mutate({ id: 'seed', kind: 'import', days: [evening(), { ...day([stay('u', '울산역', ulsan, '07:29', '08:32', 63), ride('t', 'train', [mid, from], '08:32', '11:42', 190, 27.1)]), date: '2026-02-26' }] })
  const asked = []
  let refuse = true
  const railRoute = async (a, b) => { asked.push([a, b]); if (refuse) throw Object.assign(new Error('거절'), { status: 503 }); return [a, [128.3, 36.0], b] }
  const roadRoute = async () => ({ source: 'unavailable', paths: [] })
  const run = async () => { const enricher = createEnricher({ store, places: { resolveCells: async () => new Map() }, roadRoute, railRoute }); enricher.start(); while (enricher.status().running) await new Promise(resolve => setTimeout(resolve, 5)); return enricher.status() }
  const first = await run()
  assert.match(first.error, /거절/)
  const afterRefusal = store.snapshot().days
  assert.equal(afterRefusal.find(entry => entry.date === '2026-02-27').items.filter(item => item.journey?.inferred).length, 2)
  assert.deepEqual(afterRefusal.find(entry => entry.date === '2026-02-26').items[1].journey.coordinates, [mid, from])
  refuse = false
  const second = await run()
  assert.equal(second.error, '')
  assert.deepEqual(store.snapshot().days.find(entry => entry.date === '2026-02-26').items[1].journey.coordinates.slice(0, 3), [ulsan, [128.3, 36.0], mid])
  const stretchesAsked = asked.filter(([a]) => JSON.stringify(a) === JSON.stringify(ulsan))
  assert.ok(stretchesAsked.length >= 2)
  const calls = asked.length
  await run()
  assert.equal(asked.length, calls)
})

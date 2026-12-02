import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const built = await build({ stdin: { contents: "export * from './src/data/stats'; export * from './src/data/journeyInsights'; export { formatDuration, getConfidenceMeta } from './src/data/geoUtils'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false })
const { computeStats, availablePeriodKeys, daysInPeriod, periodLabel, describeModes, journeyWarnings, withChangedMode, crossesMidnight, isPlaceholderName, formatDuration, getConfidenceMeta } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`)

const ride = (id, mode, extra = {}) => ({ id, mode, startTime: '09:00', endTime: '09:30', durationMinutes: 30, distanceKm: 2, originName: '출발 지점', destinationName: '도착 지점', coordinates: [[129, 35], [129.01, 35.01]], confidence: 'estimated', ...extra })
const day = (date, journeys, stays = []) => ({ date, weekdayLabel: '월', title: '기록', summaryRoute: '', cities: [], countries: [], totalDistanceKm: 0, totalDurationMinutes: 0, items: [...stays.map(stay => ({ kind: 'stay', stay })), ...journeys.map(journey => ({ kind: 'journey', journey }))] })
const days = [
  day('2026-10-05', [ride('a', 'bus', { bus: { routeNumber: '5004', region: '울산' } }), ride('b', 'walk', { distanceKm: 1.5 })]),
  day('2026-11-02', [ride('c', 'subway', { transit: { lineName: '부산 2호선', legs: [] } }), ride('d', 'bus'), ride('e', 'train', { distanceKm: 280, transit: { lineName: 'SRT', legs: [{ from: { name: '수서' }, to: { name: '울산' } }] } })]),
]

test('statistics count only the recorded days of the chosen month, year or all time', () => {
  assert.deepEqual(availablePeriodKeys(days, 'month'), ['2026-11', '2026-10'])
  assert.deepEqual(availablePeriodKeys(days, 'year'), ['2026'])
  const november = computeStats(daysInPeriod(days, 'month', '2026-11'))
  assert.equal(november.tripCount, 3); assert.equal(november.distanceKm, 284); assert.equal(november.dayCount, 1)
  assert.deepEqual(november.modeTrips, { subway: 1, bus: 1, train: 1, flight: 0 })
  assert.deepEqual(november.longestRail, { label: '수서 → 울산', date: '2026-11-02', km: 280 })
  assert.equal(computeStats(days).tripCount, 5); assert.equal(daysInPeriod(days, 'all', 'all').length, 2)
  assert.equal(periodLabel('month', '2026-11'), '2026년 11월'); assert.equal(periodLabel('year', '2026'), '2026년')
  assert.equal(describeModes(november), '철도 · 지하철 위주')
})

test('nothing is added from outside the records: no archive trips, no invented cities or countries', () => {
  const empty = computeStats([])
  assert.equal(empty.tripCount, 0); assert.equal(empty.distanceKm, 0); assert.equal(empty.cityCount, 0); assert.equal(empty.countryCount, 0)
  assert.deepEqual(empty.topBusRoutes, []); assert.equal(empty.longestFlight, null)
  const unnamed = computeStats([day('2026-11-03', [], [{ id: 's', city: '기록 지역', country: '대한민국', coordinate: [1, 1] }])])
  assert.equal(unnamed.cityCount, 0, 'placeholder places do not count')
  const named = computeStats([day('2026-11-03', [], [{ id: 's', city: '울산광역시', country: '대한민국', geocoded: true, coordinate: [1, 1] }, { id: 't', city: '신주쿠구', country: '일본', geocoded: true, coordinate: [2, 2] }])])
  assert.equal(named.cityCount, 2); assert.equal(named.countryCount, 2)
  assert.deepEqual(computeStats(days).topBusRoutes, [{ route: '5004번', region: '울산', count: 1 }])
})

test('rides that look wrong are flagged, midnight crossings are named and placeholders are recognised', () => {
  assert.deepEqual(journeyWarnings(ride('ok', 'walk', { distanceKm: 1, durationMinutes: 15 })), [])
  assert.equal(journeyWarnings(ride('fast', 'walk', { distanceKm: 4.2, durationMinutes: 16 }))[0].id, 'implausible-speed')
  assert.equal(journeyWarnings(ride('car', 'car', { distanceKm: 96.6, durationMinutes: 34 }))[0].id, 'implausible-speed')
  assert.equal(journeyWarnings(ride('stayed', 'walk', { distanceKm: 0.4, durationMinutes: 393 }))[0].id, 'long-walk')
  assert.deepEqual(journeyWarnings(ride('short', 'walk', { distanceKm: 0.1, durationMinutes: 1 })), [])
  assert(crossesMidnight(ride('n', 'walk', { startTime: '20:49', endTime: '03:22' }))); assert(!crossesMidnight(ride('d', 'walk')))
  assert(isPlaceholderName('도착 지점')); assert(!isPlaceholderName('울산역'))
})

test('changing the way of travelling drops details of the old way and keeps the recorded positions', () => {
  const bus = ride('bus', 'bus', { bus: { routeNumber: '5004' }, busRouteReview: { reason: 'x' }, geometry: { source: 'stops', paths: [] } })
  const car = withChangedMode(bus, 'car')
  assert.equal(car.mode, 'car'); assert.equal(car.userCorrected, true); assert.equal(car.confidence, 'confirmed')
  assert.equal(car.bus, undefined); assert.equal(car.busRouteReview, undefined)
  assert.deepEqual(car.geometry, { source: 'unavailable', paths: [] }); assert.deepEqual(car.coordinates, bus.coordinates)
  const recorded = ride('walk', 'walk', { geometry: { source: 'recorded', paths: [[[129, 35], [129.01, 35.01]]] } })
  assert.deepEqual(withChangedMode(recorded, 'car').geometry, recorded.geometry)
})

test('long totals read in days and the labels avoid jargon', () => {
  assert.equal(formatDuration(45), '45min'); assert.equal(formatDuration(130), '2h 10min'); assert.equal(formatDuration(120), '2h')
  assert.equal(formatDuration(3459 * 60 + 43), '144d 3h'); assert.equal(formatDuration(48 * 60), '2d')
  assert.equal(getConfidenceMeta('high').label, '신뢰도 높음')
})

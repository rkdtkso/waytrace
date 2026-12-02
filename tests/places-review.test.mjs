import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const built = await build({ stdin: { contents: "export * from './src/data/myPlaces'; export * from './src/data/reviewQueue'; export { withChangedMode } from './src/data/journeyInsights'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false })
const { frequentPlaces, countStaysWithin, draftFromStay, draftFromFrequentPlace, reviewItems, withChangedMode } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`)

const stay = (id, coordinate, extra = {}) => ({ kind: 'stay', stay: { id, placeName: '감성커피', city: '부산', country: '대한민국', arrivalTime: '09:00', departureTime: '10:00', durationMinutes: 60, coordinate, category: 'landmark', ...extra } })
const ride = (id, extra = {}) => ({ kind: 'journey', journey: { id, mode: 'bus', startTime: '09:00', endTime: '09:30', durationMinutes: 30, distanceKm: 5, originName: '출발 지점', destinationName: '도착 지점', coordinates: [[129, 35], [129.1, 35.1]], confidence: 'unconfirmed', ...extra } })
const day = (date, items) => ({ date, weekdayLabel: '월', title: '기록', summaryRoute: '', cities: [], countries: [], totalDistanceKm: 0, totalDurationMinutes: 0, items })

const home = [129.1002, 35.1004]
const days = [
  day('2026-03-01', [stay('a', home), stay('b', [129.1003, 35.1004], { placeName: '용소로' })]),
  day('2026-03-02', [stay('c', home), stay('d', [129.2, 35.2], { placeName: '한 번 간 곳' })]),
  day('2026-03-03', [stay('e', home, { placeId: 'home' })]),
]

test('frequent places group nearby stays, skip named ones and need repeated visits', () => {
  const found = frequentPlaces(days, 5)
  assert.equal(found.length, 1)
  const [first] = found
  assert.deepEqual([first.visits, first.name, first.totalMinutes], [3, '감성커피', 180])
  assert.equal(frequentPlaces(days.slice(0, 1), 5).length, 0)
  assert.deepEqual(draftFromFrequentPlace(first), { id: null, name: '감성커피', coordinate: first.coordinate, radiusMeters: 100, category: 'landmark' })
})

test('stays inside a range are counted and a stay opens its saved place or a new draft', () => {
  assert.equal(countStaysWithin(days, home, 100), 4)
  assert.equal(countStaysWithin(days, home, 5), 3)
  const saved = { id: 'home', name: '집', coordinate: home, radiusMeters: 200, category: 'home' }
  assert.deepEqual(draftFromStay(days[2].items[0].stay, [saved]), saved)
  assert.equal(draftFromStay(days[0].items[0].stay, [saved]).id, null)
})

test('the review list holds rides without a route or with an odd record and skips settled ones', () => {
  const list = [
    day('2026-03-01', [ride('bus-unknown'), ride('bus-known', { bus: { routeNumber: '5004', region: '울산' } }), ride('fast-walk', { mode: 'walk', distanceKm: 30, durationMinutes: 30 })]),
    day('2026-03-05', [ride('rail', { mode: 'train', startTime: '08:00' }), ride('matched-rail', { mode: 'train', trainRun: { trainNo: '334' } }), ride('skipped', { reviewDismissed: true }), ride('fixed', { userCorrected: true }), ride('normal-walk', { mode: 'walk', distanceKm: 1, durationMinutes: 20 })]),
  ]
  assert.deepEqual(reviewItems(list, false).map(item => [item.journey.id, item.reason]), [['rail', 'route'], ['bus-unknown', 'route'], ['fast-walk', 'record']])
  assert.deepEqual(reviewItems(list, true).map(item => item.journey.id), ['skipped'])
  const changed = withChangedMode(list[0].items[2].journey, 'car')
  assert.equal(reviewItems([day('2026-03-01', [{ kind: 'journey', journey: changed }])], false).length, 0)
})

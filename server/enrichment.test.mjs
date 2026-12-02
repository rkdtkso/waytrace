import test from 'node:test'
import assert from 'node:assert/strict'
import { TimelineStore } from './store.mjs'
import { cellKeyOf, createPlaceResolver, describePlace } from './place-names.mjs'
import { applyPlaceNames, applyRoadShapes, createEnricher, pointsNeedingNames, ridesNeedingRoadShape, roadWaypointsOf } from './enrichment.mjs'

const home = [129.3146, 35.5242]
const shop = [129.3300, 35.5400]
const stay = (id, coordinate, extra = {}) => ({ kind: 'stay', stay: { id, placeName: '방문 장소', subtitle: 'Google Timeline 복원 위치', city: '기록 지역', country: '대한민국', arrivalTime: '09:00', departureTime: '10:00', durationMinutes: 60, coordinate, category: 'landmark', ...extra } })
const ride = (id, coordinates, extra = {}) => ({ kind: 'journey', journey: { id, mode: 'walk', startTime: '10:00', endTime: '10:20', durationMinutes: 20, distanceKm: 1, originName: '출발 지점', destinationName: '도착 지점', coordinates, confidence: 'estimated', ...extra } })
const day = (date, items) => ({ date, weekdayLabel: '수', title: '기록', summaryRoute: 'Google Timeline JSON에서 복원됨', cities: ['복원 지역'], countries: ['대한민국'], totalDistanceKm: 1, totalDurationMinutes: 20, isImported: true, items })
const places = new Map([[cellKeyOf(home), { name: '수암동 ○○길 3', detail: '울산광역시 남구 수암동', city: '울산광역시', country: '대한민국' }], [cellKeyOf(shop), { name: '편의점', detail: '울산광역시 남구', city: '울산광역시', country: '대한민국' }]])
const placeAt = point => places.get(cellKeyOf(point)) ?? null

test('describePlace prefers a named place, then the street, then the neighbourhood', () => {
  assert.equal(describePlace({ name: '쉐프밀', address: { amenity: '쉐프밀', road: '하늘길', city: '서울특별시', borough: '강서구', suburb: '방화2동', country: '대한민국' } }).name, '쉐프밀')
  const street = describePlace({ name: '', address: { road: '진장길', house_number: '3', suburb: '수암동', city: '울산광역시', country: '대한민국' } })
  assert.equal(street.name, '수암동 진장길 3'); assert.equal(street.city, '울산광역시')
  assert.equal(describePlace({ name: '', address: { suburb: '수암동', city: '울산광역시' } }).name, '수암동')
  assert.equal(describePlace({ name: '', address: {} }), null)
})

test('rides take the name of the stay they begin or end at, known stops, or their own lookup', () => {
  const days = [day('2026-02-01', [
    stay('s1', home), ride('r1', [home, shop]), stay('s2', shop),
    ride('bus', [shop, home], { mode: 'bus', bus: { boardingStop: '공업탑', alightingStop: '울산역' } }),
    ride('manual', [home, shop], { originName: '내가 적은 곳' }),
  ])]
  assert.deepEqual([...new Set(pointsNeedingNames(days).map(cellKeyOf))].sort(), [cellKeyOf(home), cellKeyOf(shop)].sort())
  const { days: named, changed } = applyPlaceNames(days, placeAt)
  const [first, second, third, bus, manual] = named[0].items
  assert.equal(first.stay.placeName, '수암동 ○○길 3'); assert.equal(first.stay.geocoded, true); assert.equal(first.stay.city, '울산광역시')
  assert.equal(second.journey.originName, '수암동 ○○길 3'); assert.equal(second.journey.destinationName, '편의점')
  assert.equal(third.stay.placeName, '편의점')
  assert.equal(bus.journey.originName, '공업탑'); assert.equal(bus.journey.destinationName, '울산역')
  assert.equal(manual.journey.originName, '내가 적은 곳'); assert.equal(manual.journey.destinationName, '편의점')
  assert.deepEqual(named[0].cities, ['울산광역시']); assert.equal(named[0].summaryRoute, '수암동 ○○길 3 → 편의점')
  assert(changed > 0)
  // Running again changes nothing, and unknown places leave their placeholders.
  assert.equal(applyPlaceNames(named, placeAt).changed, 0)
  const unknown = applyPlaceNames([day('2026-02-02', [ride('r', [[127, 37], [127.1, 37.1]])])], () => null)
  assert.equal(unknown.changed, 0); assert.equal(unknown.days[0].items[0].journey.originName, '출발 지점')
})

test('a ride beside a stay that could not be named is not renamed after the stay', () => {
  const days = [day('2026-02-03', [stay('s', home), ride('r', [home, [129.4, 35.6]])])]
  const { days: named } = applyPlaceNames(days, point => (cellKeyOf(point) === cellKeyOf([129.4, 35.6]) ? { name: '도착지', detail: '', city: '', country: '' } : null))
  assert.equal(named[0].items[1].journey.originName, '출발 지점'); assert.equal(named[0].items[1].journey.destinationName, '도착지')
})

test('road shapes are only added to rides without a drawn line and never to edited or long rides', () => {
  const plain = ride('plain', [home, shop], { geometry: { source: 'unavailable', paths: [] } })
  const drawn = ride('drawn', [home, shop], { geometry: { source: 'recorded', paths: [[home, shop]] } })
  const edited = ride('edited', [home, shop], { userCorrected: true })
  const far = ride('far', [home, shop], { distanceKm: 400, mode: 'car' })
  const train = ride('train', [home, shop], { mode: 'train' })
  const days = [day('2026-02-04', [plain, drawn, edited, far, train])]
  assert.deepEqual(ridesNeedingRoadShape(days).map(r => r.journey.id), ['plain'])
  const shape = { source: 'road', paths: [[home, shop]] }
  const { days: shaped, changed } = applyRoadShapes(days, new Map([['2026-02-04/plain', shape], ['2026-02-04/edited', shape], ['2026-02-04/drawn', shape]]))
  assert.equal(changed, 1); assert.deepEqual(shaped[0].items[0].journey.geometry, shape)
  assert.equal(shaped[0].items[1].journey, drawn.journey); assert.equal(shaped[0].items[2].journey, edited.journey)
  assert.equal(roadWaypointsOf({ coordinates: Array.from({ length: 300 }, (_, i) => [129 + i * 0.001, 35]) }).length, 80)
})

test('the resolver asks once per cell, keeps answers and backs off when the service is busy', async () => {
  const store = new TimelineStore(':memory:'); const calls = []
  const answer = { name: '', address: { suburb: '수암동', city: '울산광역시', country: '대한민국' } }
  const resolver = createPlaceResolver({ store, origin: 'https://sim.test', intervalMs: 0, fetchImpl: async url => { calls.push(String(url)); return { ok: true, status: 200, json: async () => answer } } })
  const results = await resolver.resolveCells([home, [home[0] + 0.00005, home[1]], shop])
  assert.equal(calls.length, 2); assert.equal(results.get(cellKeyOf(home)).name, '수암동')
  assert(calls[0].includes('accept-language=ko') && calls[0].includes('nominatim.openstreetmap.org'))
  await resolver.resolveCells([home, shop]); assert.equal(calls.length, 2)
  const failing = createPlaceResolver({ store, origin: 'https://sim.test', intervalMs: 0, fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) })
  assert.equal((await failing.resolveCells([[130, 36]])).get(cellKeyOf([130, 36])), null)
  store.close()
})

test('transform bumps the revision only when something changed and keeps concurrent edits', () => {
  const store = new TimelineStore(':memory:')
  store.mutate({ id: 'seed', kind: 'import', days: [day('2026-02-05', [stay('s', home), ride('r', [home, shop])])] })
  const before = store.snapshot().revision
  assert.equal(store.transform(days => ({ days, changed: 0 })), 0); assert.equal(store.snapshot().revision, before)
  const original = store.snapshot().days[0].items[1].journey
  store.mutate({ id: 'edit', kind: 'journey', date: '2026-02-05', segmentId: 'r', before: original, journey: { ...original, note: '직접 적음' } })
  store.transform(days => applyPlaceNames(days, placeAt))
  const [, saved] = store.snapshot().days[0].items
  assert.equal(saved.journey.note, '직접 적음'); assert.equal(saved.journey.originName, '수암동 ○○길 3')
  assert.equal(store.snapshot().revision, before + 2)
  assert.throws(() => store.transform(() => { throw new Error('stop') }))
  assert.equal(store.snapshot().revision, before + 2)
  store.close()
})

test('the enricher names places and draws road shapes in the background, then reports nothing left', async () => {
  const store = new TimelineStore(':memory:')
  store.mutate({ id: 'seed', kind: 'import', days: [day('2026-02-06', [stay('s', home), ride('r', [home, shop], { geometry: { source: 'unavailable', paths: [] } })])] })
  const roadCalls = []
  const enricher = createEnricher({
    store,
    places: { resolveCells: async points => new Map(points.map(point => [cellKeyOf(point), placeAt(point)])) },
    roadRoute: async body => { roadCalls.push(body.mode); return { source: 'road', paths: [[home, shop]] } },
  })
  enricher.start()
  while (enricher.status().running) await new Promise(resolve => setTimeout(resolve, 5))
  const [first, second] = store.snapshot().days[0].items
  assert.equal(first.stay.placeName, '수암동 ○○길 3'); assert.equal(second.journey.destinationName, '편의점')
  assert.equal(second.journey.geometry.source, 'road'); assert.deepEqual(roadCalls, ['walk'])
  assert.deepEqual(enricher.status().remaining, { names: 0, routes: 0, trains: 0, modes: 0, lines: 0, dwells: 0, rails: 0 }); assert.equal(enricher.status().error, '')
  store.close()
})

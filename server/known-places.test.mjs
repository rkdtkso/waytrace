import test from 'node:test'
import assert from 'node:assert/strict'
import { applyKnownPlaces, landmarkPlaces, nearestPlace, validPlace } from './known-places.mjs'
import { TimelineStore } from './store.mjs'

const home = [129.3146, 35.5242]
const nearHome = [129.3149, 35.5244]
const farAway = [129.4, 35.6]
const seoulStation = [126.972559, 37.554648]

const stay = (id, coordinate, extra = {}) => ({ kind: 'stay', stay: { id, placeName: '감성커피', subtitle: '울산광역시 남구', city: '울산광역시', country: '대한민국', arrivalTime: '09:00', departureTime: '10:00', durationMinutes: 60, coordinate, category: 'landmark', geocoded: true, ...extra } })
const ride = (id, coordinates, extra = {}) => ({ kind: 'journey', journey: { id, mode: 'walk', startTime: '10:00', endTime: '10:20', durationMinutes: 20, distanceKm: 1, originName: '감성커피', destinationName: '도착 지점', coordinates, confidence: 'estimated', ...extra } })
const day = (date, items, extra = {}) => ({ date, weekdayLabel: '수', title: '기록', summaryRoute: '감성커피', cities: ['울산광역시'], countries: ['대한민국'], totalDistanceKm: 1, totalDurationMinutes: 20, isImported: true, items, ...extra })
const myHome = { id: 'home', name: '집', coordinate: home, radiusMeters: 100, category: 'home' }

test('a saved place renames every stay and walking end inside its range, and nothing outside', () => {
  const days = [day('2026-02-01', [stay('s1', home), ride('r1', [nearHome, farAway]), stay('s2', farAway, { placeName: '맘스터치' })], { summaryRoute: '감성커피 → 맘스터치' })]
  const { days: named, staysChanged } = applyKnownPlaces(days, [myHome])
  const [first, walk, other] = named[0].items
  assert.equal(staysChanged, 1)
  assert.deepEqual([first.stay.placeName, first.stay.placeId, first.stay.category], ['집', 'home', 'home'])
  assert.equal(walk.journey.originName, '집'); assert.equal(walk.journey.originPlaceId, 'home')
  assert.equal(walk.journey.destinationName, '도착 지점')
  assert.equal(other.stay.placeName, '맘스터치')
  assert.equal(named[0].summaryRoute, '집 → 맘스터치')
})

test('running again changes nothing and an unknown place keeps its geocoded name', () => {
  const days = [day('2026-02-02', [stay('s1', home)])]
  const once = applyKnownPlaces(days, [myHome])
  const again = applyKnownPlaces(once.days, [myHome])
  assert.equal(again.changed, 0); assert.equal(again.days[0], once.days[0])
})

test('rides by bus keep their stop names but placeholders still take the place name', () => {
  const bus = ride('b', [home, farAway], { mode: 'bus', originName: '공업탑', destinationName: '도착 지점' })
  const named = applyKnownPlaces([day('2026-02-03', [bus])], [myHome]).days[0].items[0].journey
  assert.equal(named.originName, '공업탑'); assert.equal(named.originPlaceId, undefined)
  const blank = ride('b2', [home, farAway], { mode: 'bus', originName: '출발 지점' })
  assert.equal(applyKnownPlaces([day('2026-02-03', [blank])], [myHome]).days[0].items[0].journey.originName, '집')
})

test('deleting a place sends its stays and rides back to be looked up again', () => {
  const named = applyKnownPlaces([day('2026-02-04', [stay('s1', home), ride('r1', [home, farAway])])], [myHome]).days
  const reverted = applyKnownPlaces(named, []).days[0].items
  assert.deepEqual([reverted[0].stay.placeName, reverted[0].stay.geocoded, reverted[0].stay.placeId, reverted[0].stay.category], ['방문 장소', false, undefined, 'landmark'])
  assert.equal(reverted[1].journey.originName, '출발 지점'); assert.equal(reverted[1].journey.originPlaceId, undefined)
})

test('stations and airports name the stays inside them and a saved place wins over them', () => {
  const atStation = applyKnownPlaces([day('2026-02-05', [stay('s', seoulStation, { placeName: '서울역프라자극장' })])], []).days[0].items[0].stay
  assert.deepEqual([atStation.placeName, atStation.category], ['서울역', 'station'])
  const airport = applyKnownPlaces([day('2026-02-05', [stay('a', [126.4407, 37.4602], { placeName: '쉐프밀' })])], []).days[0].items[0].stay
  assert.deepEqual([airport.placeName, airport.category], ['인천국제공항', 'airport'])
  const mine = { id: 'office', name: '사무실', coordinate: seoulStation, radiusMeters: 60, category: 'landmark' }
  assert.equal(applyKnownPlaces([day('2026-02-05', [stay('s', seoulStation)])], [mine]).days[0].items[0].stay.placeName, '사무실')
  assert.equal(nearestPlace(landmarkPlaces(), farAway), null)
})

test('a long stay near a station keeps its own name and a ride follows the stay it begins at', () => {
  const long = applyKnownPlaces([day('2026-02-05', [stay('s', seoulStation, { placeName: '맘스터치', durationMinutes: 400 })])], []).days[0].items[0].stay
  assert.deepEqual([long.placeName, long.placeId], ['맘스터치', undefined])
  const outside = [seoulStation[0] + 0.0012, seoulStation[1]]
  const named = applyKnownPlaces([day('2026-02-05', [stay('s', seoulStation, { placeName: '서울역프라자극장' }), ride('r', [outside, farAway], { originName: '서울역프라자극장' })])], []).days[0].items
  assert.equal(named[0].stay.placeName, '서울역'); assert.equal(named[1].journey.originName, '서울역'); assert.equal(named[1].journey.originPlaceId, named[0].stay.placeId)
  const walk = applyKnownPlaces([day('2026-02-05', [ride('w', [seoulStation, farAway], { originName: '서울역프라자극장' })])], []).days[0].items[0].journey
  assert.equal(walk.originName, '서울역프라자극장')
})

test('a place is checked before it is stored', () => {
  assert.deepEqual(validPlace({ id: 'p-1', name: '  집  ', coordinate: home, radiusMeters: 100, category: 'home' }).name, '집')
  for (const bad of [{ name: '' }, { radiusMeters: 5 }, { radiusMeters: 100.5 }, { category: 'moon' }, { coordinate: [500, 0] }, { id: '../x' }, { name: 'x'.repeat(41) }]) {
    assert.throws(() => validPlace({ id: 'p-1', name: '집', coordinate: home, radiusMeters: 100, category: 'home', ...bad }), { status: 400 })
  }
})

test('the store saves places, renames stays, shares them in the snapshot and removes them again', () => {
  const store = new TimelineStore(':memory:')
  store.mutate({ id: 'import-1', kind: 'import', days: [day('2026-02-06', [stay('s1', home), ride('r1', [home, farAway])])] })
  const saved = store.mutate({ id: 'place-1', kind: 'place', place: { id: 'home', name: '집', coordinate: home, radiusMeters: 100, category: 'home' } })
  assert.equal(saved.staysChanged, 1); assert.equal(saved.places.length, 1); assert.equal(saved.days[0].items[0].stay.placeName, '집')
  const renamed = store.mutate({ id: 'place-2', kind: 'place', place: { id: 'home', name: '우리집', coordinate: home, radiusMeters: 100, category: 'home' } })
  assert.equal(renamed.places.length, 1); assert.equal(renamed.days[0].items[0].stay.placeName, '우리집'); assert(renamed.revision > saved.revision)
  assert.equal(store.mutate({ id: 'place-2', kind: 'place', place: { id: 'home', name: '다른 이름', coordinate: home, radiusMeters: 100, category: 'home' } }).days[0].items[0].stay.placeName, '우리집')
  const removed = store.mutate({ id: 'place-3', kind: 'place-delete', placeId: 'home' })
  assert.equal(removed.places.length, 0); assert.equal(removed.days[0].items[0].stay.placeName, '방문 장소')
  assert.throws(() => store.mutate({ id: 'place-4', kind: 'place', place: { id: 'x', name: '', coordinate: home, radiusMeters: 100, category: 'home' } }), { status: 400 })
  store.close()
})

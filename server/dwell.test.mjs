import test from 'node:test'
import assert from 'node:assert/strict'
import { TimelineStore } from './store.mjs'
import { createEnricher } from './enrichment.mjs'
import { allowedRideMinutes, applyDwellSplits, dwellReviewTasks, expectedRideMinutes, reopenSplits, ridesNeedingDwellCheck, splitsAwaitingReview } from './dwell.mjs'

const home = [129.3146, 35.5242]
const nearHome = [129.3148, 35.5243]
const shop = [129.33, 35.54]
const stay = (id, coordinate, arrivalTime, departureTime, durationMinutes) => ({ kind: 'stay', stay: { id, placeName: '집', subtitle: '', city: '울산', country: '대한민국', arrivalTime, departureTime, durationMinutes, coordinate, category: 'home', geocoded: true } })
const walk = (id, coordinates, startTime, endTime, durationMinutes, extra = {}) => ({ kind: 'journey', journey: { id, mode: 'walk', startTime, endTime, durationMinutes, distanceKm: 0.1, originName: '출발 지점', destinationName: '도착 지점', coordinates, confidence: 'estimated', ...extra } })
const drive = (id, coordinates, startTime, endTime, durationMinutes, extra = {}) => ({ kind: 'journey', journey: { ...walk(id, coordinates, startTime, endTime, durationMinutes, extra).journey, mode: 'car' } })
const day = (date, items) => ({ date, weekdayLabel: '수', title: '기록', summaryRoute: '', cities: [], countries: [], totalDistanceKm: 0, totalDurationMinutes: 0, items })
const expected = (...entries) => new Map(entries)

test('a ride is allowed two and a half times the time it needs and at least thirty minutes more', () => {
  assert.deepEqual([1, 10, 30, 60].map(allowedRideMinutes), [31, 40, 75, 150])
  assert.equal(expectedRideMinutes({ mode: 'walk', distanceKm: 1 }, 600), 12)
  assert.equal(expectedRideMinutes({ mode: 'walk', distanceKm: 1 }, 1800), 30)
  assert.equal(expectedRideMinutes({ mode: 'walk', distanceKm: 1 }, null), 15)
  assert.equal(expectedRideMinutes({ mode: 'walk', distanceKm: 0 }, 0), 1)
  assert.equal(expectedRideMinutes({ mode: 'car', distanceKm: 20 }, 900), 30)
  assert.equal(expectedRideMinutes({ mode: 'car', distanceKm: 20 }, 2400), 40)
  assert.equal(expectedRideMinutes({ mode: 'car', distanceKm: 15 }, null), 30)
  // A stray position that makes the recording look long does not lengthen the walk, because only the ends are asked about.
  assert.equal(expectedRideMinutes({ mode: 'walk', distanceKm: 0.2 }, 180), 3)
})

test('only unusually long walks of the owner are looked at and a checked walk is not looked at again', () => {
  const days = [day('2026-03-01', [
    walk('short', [home, shop], '09:00', '09:30', 30), walk('long', [home, nearHome], '09:00', '15:00', 360),
    walk('edited', [home, nearHome], '09:00', '15:00', 360, { userCorrected: true }), walk('done', [home, nearHome], '09:00', '15:00', 360, { dwellChecked: true }),
    walk('split', [home, nearHome], '09:00', '15:00', 360, { dwellSplit: {} }), { kind: 'journey', journey: { ...walk('bus', [home, shop], '09:00', '15:00', 360).journey, mode: 'bus' } },
    drive('quick', [home, shop], '09:00', '10:00', 60), drive('long drive', [home, shop], '09:00', '15:00', 360), drive('edited drive', [home, shop], '09:00', '15:00', 360, { userCorrected: true }),
  ])]
  assert.deepEqual(ridesNeedingDwellCheck(days).map(entry => entry.journey.id), ['long', 'long drive'])
})

test('the wait is added to the stay the walk began at, and the walk takes only the time it needs', () => {
  const days = [day('2026-03-02', [stay('s1', home, '22:00', '08:00', 600), walk('w', [nearHome, nearHome], '08:00', '17:00', 540)])]
  const { days: out, changed } = applyDwellSplits(days, expected(['2026-03-02/w', 2]))
  const [previous, journey] = out[0].items
  assert.equal(changed, 1)
  assert.deepEqual([previous.stay.departureTime, previous.stay.durationMinutes], ['16:58', 1138])
  assert.deepEqual([journey.journey.startTime, journey.journey.endTime, journey.journey.durationMinutes], ['16:58', '17:00', 2])
  assert.deepEqual(journey.journey.dwellSplit, { recordedMinutes: 540, stayMinutes: 538, placedAt: 'before' })
  assert.equal(out[0].items.length, 2)
})

test('the wait is added to the stay the walk ended at when the walk began somewhere else', () => {
  const days = [day('2026-03-03', [walk('w', [shop, nearHome], '09:00', '15:00', 360, { distanceKm: 2.4 }), stay('s2', home, '15:00', '23:00', 480)])]
  const { days: out } = applyDwellSplits(days, expected(['2026-03-03/w', 30]))
  const [journey, following] = out[0].items
  assert.deepEqual([journey.journey.startTime, journey.journey.endTime, journey.journey.dwellSplit.placedAt], ['09:00', '09:30', 'after'])
  assert.deepEqual([following.stay.arrivalTime, following.stay.departureTime, following.stay.durationMinutes], ['09:30', '23:00', 810])
})

test('without a stay beside the walk a new stay is made where the person was, in front or behind', () => {
  const samePlace = applyDwellSplits([day('2026-03-04', [walk('w', [home, nearHome], '08:00', '12:00', 240)])], expected(['2026-03-04/w', 1])).days[0].items
  assert.deepEqual(samePlace.map(item => item.kind), ['stay', 'journey'])
  assert.deepEqual([samePlace[0].stay.coordinate, samePlace[0].stay.arrivalTime, samePlace[0].stay.departureTime, samePlace[0].stay.durationMinutes, samePlace[0].stay.placeName, samePlace[0].stay.geocoded], [home, '08:00', '11:59', 239, '방문 장소', undefined])
  assert.deepEqual([samePlace[1].journey.startTime, samePlace[1].journey.endTime], ['11:59', '12:00'])
  const apart = applyDwellSplits([day('2026-03-05', [walk('w', [home, shop], '08:00', '12:00', 240, { distanceKm: 2.5 })])], expected(['2026-03-05/w', 40])).days[0].items
  assert.deepEqual(apart.map(item => item.kind), ['journey', 'stay'])
  assert.deepEqual([apart[1].stay.coordinate, apart[1].stay.arrivalTime, apart[1].stay.departureTime, apart[1].stay.durationMinutes], [shop, '08:40', '12:00', 200])
})

test('a walk as long as the way takes is only marked as checked and running again changes nothing', () => {
  const days = [day('2026-03-06', [walk('w', [home, shop], '08:00', '09:10', 70, { distanceKm: 3.1 })])]
  const first = applyDwellSplits(days, expected(['2026-03-06/w', 40]))
  assert.equal(first.changed, 1); assert.equal(first.days[0].items[0].journey.dwellChecked, true); assert.equal(first.days[0].items[0].journey.durationMinutes, 70)
  const again = applyDwellSplits(first.days, expected(['2026-03-06/w', 5]))
  assert.equal(again.changed, 0); assert.equal(again.days[0], first.days[0])
})

test('a walk edited by hand is never split and a walk that spans days keeps the right clock times', () => {
  const edited = applyDwellSplits([day('2026-03-07', [walk('w', [home, nearHome], '08:00', '17:00', 540, { userCorrected: true })])], expected(['2026-03-07/w', 1]))
  assert.equal(edited.changed, 0)
  const spanning = applyDwellSplits([day('2026-03-08', [stay('s', home, '06:00', '08:09', 129), walk('w', [home, nearHome], '08:09', '17:15', 9186)])], expected(['2026-03-08/w', 2])).days[0].items
  assert.deepEqual([spanning[0].stay.departureTime, spanning[0].stay.durationMinutes, spanning[1].journey.startTime, spanning[1].journey.endTime, spanning[1].journey.durationMinutes], ['17:13', 9313, '17:13', '17:15', 2])
})

test('a drive keeps the time it needs from when it left and the rest is time at the destination', () => {
  const days = [day('2026-03-10', [stay('s1', home, '07:00', '19:57', 777), drive('d', [home, shop], '19:57', '08:14', 737, { distanceKm: 11 })])]
  const [previous, journey, dwell] = applyDwellSplits(days, expected(['2026-03-10/d', 17])).days[0].items
  assert.equal(previous.stay.durationMinutes, 777)
  assert.deepEqual([journey.journey.startTime, journey.journey.endTime, journey.journey.durationMinutes], ['19:57', '20:14', 17])
  assert.deepEqual(journey.journey.dwellSplit, { recordedMinutes: 737, stayMinutes: 720, placedAt: 'after' })
  assert.deepEqual([dwell.stay.coordinate, dwell.stay.arrivalTime, dwell.stay.departureTime, dwell.stay.durationMinutes], [shop, '20:14', '08:14', 720])
  const joined = applyDwellSplits([day('2026-03-11', [drive('d2', [home, shop], '09:00', '15:00', 360, { distanceKm: 4 }), stay('s2', shop, '15:00', '23:00', 480)])], expected(['2026-03-11/d2', 10])).days[0].items
  assert.deepEqual([joined[1].stay.arrivalTime, joined[1].stay.durationMinutes], ['09:10', 830])
  const real = applyDwellSplits([day('2026-03-12', [drive('d3', [home, shop], '09:00', '10:15', 75, { distanceKm: 30 })])], expected(['2026-03-12/d3', 45]))
  assert.equal(real.days[0].items[0].journey.dwellChecked, true); assert.equal(real.days[0].items[0].journey.durationMinutes, 75)
})

test('a split ride is put back exactly as recorded, whether its wait was joined to a stay or made a new one', () => {
  const cases = [
    [stay('s1', home, '22:00', '08:00', 600), walk('w', [nearHome, nearHome], '08:00', '17:00', 540)],
    [walk('w', [shop, nearHome], '09:00', '15:00', 360, { distanceKm: 2.4 }), stay('s2', home, '15:00', '23:00', 480)],
    [walk('w', [home, nearHome], '08:00', '12:00', 240)],
    [drive('w', [home, shop], '08:00', '12:00', 240, { distanceKm: 4 })],
    [drive('w', [home, shop], '09:00', '15:00', 360, { distanceKm: 4 }), stay('s3', shop, '15:00', '23:00', 480)],
  ]
  cases.forEach((items, number) => {
    const recorded = [day(`2026-04-0${number + 1}`, items)]
    const key = `2026-04-0${number + 1}/w`
    const split = applyDwellSplits(recorded, expected([key, 3])).days
    assert.notDeepEqual(split, recorded)
    assert.deepEqual(reopenSplits(split, new Set([key])), recorded)
  })
  const untouched = applyDwellSplits([day('2026-04-09', [walk('w', [home, nearHome], '08:00', '12:00', 240)])], expected(['2026-04-09/w', 3])).days
  assert.equal(reopenSplits(untouched, new Set())[0], untouched[0])
})

test('Codex chooses where a drive waited, and the choice is kept with its reason', () => {
  const overnight = [day('2026-04-10', [stay('s1', home, '20:00', '23:35', 215), drive('d', [home, shop], '23:35', '10:22', 647, { distanceKm: 2.6 })])]
  const judged = new Map([['2026-04-10/d', { placedAt: 'before', review: { confidence: 'high', reason: '밤새 집에 있었습니다.' } }]])
  const [previous, journey] = applyDwellSplits(overnight, expected(['2026-04-10/d', 5]), judged).days[0].items
  assert.deepEqual([previous.stay.departureTime, previous.stay.durationMinutes], ['10:17', 857])
  assert.deepEqual([journey.journey.startTime, journey.journey.endTime, journey.journey.durationMinutes], ['10:17', '10:22', 5])
  assert.deepEqual(journey.journey.dwellSplit, { recordedMinutes: 647, stayMinutes: 642, placedAt: 'before', review: { confidence: 'high', reason: '밤새 집에 있었습니다.' } })
  const ruled = applyDwellSplits(overnight, expected(['2026-04-10/d', 5])).days[0].items
  assert.deepEqual([ruled[1].journey.dwellSplit.placedAt, ruled[1].journey.dwellSplit.review], ['after', undefined])
})

test('only drives the rule placed and Codex has not judged are put forward again, with what surrounds them', () => {
  const days = [day('2026-04-11', [
    stay('s1', home, '07:00', '08:00', 60),
    drive('rule', [home, shop], '08:00', '20:00', 720, { distanceKm: 3 }), drive('judged', [home, shop], '08:00', '20:00', 720, { distanceKm: 3, dwellSplit: { review: {} } }),
    walk('walked', [home, nearHome], '08:00', '15:00', 420, { dwellSplit: { recordedMinutes: 420, stayMinutes: 400, placedAt: 'before' } }),
    drive('edited', [home, shop], '08:00', '20:00', 720, { dwellSplit: {}, userCorrected: true }),
  ])]
  const split = applyDwellSplits(days, expected(['2026-04-11/rule', 6])).days
  assert.deepEqual(splitsAwaitingReview([...split, ...days]).map(entry => entry.journey.id), ['rule'])
  const [task] = dwellReviewTasks(days, expected(['2026-04-11/rule', 6]))
  assert.deepEqual(task, {
    taskId: '2026-04-11/rule', date: '2026-04-11', weekday: '수', mode: 'car', recordedStart: '08:00', recordedEnd: '20:00', recordedMinutes: 720, endsNextDay: false,
    distanceKm: 3, driveMinutes: 6, origin: '출발 지점', destination: '도착 지점',
    previous: { kind: 'stay', place: '집', category: 'home', arrival: '07:00', departure: '08:00', minutes: 60 }, next: { kind: 'journey', mode: 'car', from: '출발 지점', to: '도착 지점', start: '08:00', end: '20:00' },
  })
})

test('the enricher judges long walks and drives by the route service time and keeps the totals right', async () => {
  const store = new TimelineStore(':memory:')
  store.mutate({ id: 'seed', kind: 'import', days: [day('2026-03-09', [stay('s', home, '07:00', '08:00', 60), walk('w', [home, nearHome], '08:00', '16:00', 480), walk('real', [home, shop], '17:00', '18:00', 60, { distanceKm: 2.9 }), drive('far', [shop, home], '19:00', '22:00', 180, { distanceKm: 3 })])] })
  const asked = []
  const roadRoute = async () => ({ source: 'unavailable', paths: [] })
  roadRoute.walkingSeconds = async points => { asked.push(points.length); return asked.length === 1 ? 70 : 2400 }
  roadRoute.drivingSeconds = async points => { asked.push(`car${points.length}`); return 600 }
  // Only the two ends of a ride are asked about.
  const enricher = createEnricher({ store, places: { resolveCells: async () => new Map() }, roadRoute })
  enricher.start()
  while (enricher.status().running) await new Promise(resolve => setTimeout(resolve, 5))
  const [first, split, real, far, parked] = store.snapshot().days[0].items
  assert.equal(split.journey.dwellSplit.placedAt, 'before'); assert.equal(split.journey.durationMinutes, 2); assert.equal(first.stay.durationMinutes, 538)
  assert.equal(real.journey.dwellChecked, true); assert.equal(real.journey.durationMinutes, 60)
  assert.deepEqual([far.journey.durationMinutes, far.journey.dwellSplit.stayMinutes, parked.stay.coordinate], [10, 170, home])
  assert.equal(store.snapshot().days[0].totalDurationMinutes, 72)
  assert.deepEqual(asked, [2, 2, 'car2']); assert.deepEqual(enricher.status().remaining.dwells, 0); assert.equal(enricher.status().error, '')
  store.close()
})

test('the enricher asks Codex once for all long drives, re-judges drives the rule placed and falls back to the rule when Codex fails', async () => {
  const seed = () => [day('2026-04-12', [
    stay('s', home, '20:00', '23:35', 215), drive('night', [home, shop], '23:35', '10:22', 647, { distanceKm: 2.6 }),
    drive('noon', [shop, home], '12:00', '18:00', 360, { distanceKm: 4 }),
  ])]
  const store = new TimelineStore(':memory:')
  store.mutate({ id: 'seed', kind: 'import', days: seed() })
  const roadRoute = async () => ({ source: 'unavailable', paths: [] })
  roadRoute.walkingSeconds = async () => 60
  roadRoute.drivingSeconds = async () => 300
  const asked = []
  let outage = true
  const dwellReview = { available: true, review: async tasks => {
    asked.push(tasks.map(task => task.taskId))
    if (outage) return { results: new Map(), failure: new Error('한도') }
    return { results: new Map(tasks.map(task => [task.taskId, { placedAt: task.taskId.endsWith('night') ? 'before' : 'after', review: { confidence: 'medium', reason: task.taskId } }])), failure: null }
  } }
  const run = async () => { const enricher = createEnricher({ store, places: { resolveCells: async () => new Map() }, roadRoute, dwellReview }); enricher.start(); while (enricher.status().running) await new Promise(resolve => setTimeout(resolve, 5)); return enricher.status() }

  const first = await run()
  assert.deepEqual(asked, [['2026-04-12/night', '2026-04-12/noon']])
  assert.match(first.error, /Codex 판단을 일부 받지 못해/); assert.equal(first.remaining.dwells, 2)
  const ruled = store.snapshot().days[0].items.filter(item => item.kind === 'journey')
  assert.deepEqual(ruled.map(item => [item.journey.durationMinutes, item.journey.dwellSplit.placedAt, item.journey.dwellSplit.review]), [[5, 'after', undefined], [6, 'after', undefined]])

  outage = false
  const second = await run()
  assert.deepEqual(asked[1], ['2026-04-12/night', '2026-04-12/noon'])
  assert.equal(second.error, ''); assert.equal(second.remaining.dwells, 0)
  const items = store.snapshot().days[0].items
  assert.deepEqual(items.map(item => item.kind), ['stay', 'journey', 'journey', 'stay'])
  const [home1, night, noon, parked] = items
  assert.deepEqual([night.journey.startTime, night.journey.dwellSplit.placedAt, night.journey.dwellSplit.review.reason, home1.stay.durationMinutes], ['10:17', 'before', '2026-04-12/night', 857])
  assert.deepEqual([noon.journey.dwellSplit.placedAt, noon.journey.durationMinutes, parked.stay.durationMinutes], ['after', 6, 354])
  await run()
  assert.equal(asked.length, 2)
  store.close()
})

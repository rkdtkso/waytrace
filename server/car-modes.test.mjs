import test from 'node:test'
import assert from 'node:assert/strict'
import { TimelineStore } from './store.mjs'
import { createEnricher } from './enrichment.mjs'
import { applyDwellSplits } from './dwell.mjs'
import { applyModeReviews, MODE_REVIEW_VERSION, modeReviewTasks, ridesToReview } from './car-modes.mjs'
import { createModeReviewer } from './mode-review.mjs'
import { railCatalog } from './rail-candidates.mjs'

const station = (name, region) => railCatalog.stations.find(candidate => candidate.name === name && candidate.region === region)
const ulsanStation = [129.1385, 35.5514]
const seoul = [126.9704, 37.5537]
const midway = [127.45, 36.318]
// Coarse fictional test points; the "home" category tests matching, not an address.
const home = [129.30, 35.52]
const shop = [129.33, 35.54]
const stay = (id, placeName, coordinate, category, arrivalTime, departureTime, durationMinutes) => ({ kind: 'stay', stay: { id, placeName, subtitle: '', city: '울산', country: '대한민국', arrivalTime, departureTime, durationMinutes, coordinate, category, geocoded: true } })
const ride = (id, mode, coordinates, startTime, endTime, durationMinutes, extra = {}) => ({ kind: 'journey', journey: { id, mode, startTime, endTime, durationMinutes, distanceKm: 27.1, originName: '출발 지점', destinationName: '도착 지점', coordinates, confidence: 'estimated', ...extra } })
const day = (date, items) => ({ date, weekdayLabel: '목', title: '기록', summaryRoute: '', cities: [], countries: [], totalDistanceKm: 0, totalDurationMinutes: 0, items })
const bexco = [129.1385, 35.1693]
const ilgwang = [129.2326, 35.2616]
const wolnae = [129.2828, 35.3176]
const nopo = [129.0950, 35.2838]
const idsOf = days => ridesToReview(days).map(entry => entry.journey.id)

test('car rides beside a station, named for one, far from their neighbours or keeping to a railway, and long bus rides, are put forward unless reviewed under the current question', () => {
  const days = [day('2026-02-26', [
    stay('s1', '울산역', ulsanStation, 'station', '07:29', '08:32', 62), ride('far', 'car', [midway, seoul], '08:32', '11:41', 190),
    stay('s2', '맥도날드', seoul, 'landmark', '11:41', '12:00', 19),
    ride('named', 'car', [home, shop], '12:00', '12:30', 30, { destinationName: '울산역' }), stay('s3', '집', shop, 'home', '12:30', '13:00', 30),
    ride('plain', 'car', [home, shop], '13:00', '13:30', 30), stay('s4', '집', shop, 'home', '13:30', '14:00', 30),
    ride('apart', 'car', [midway, seoul], '14:00', '16:00', 120), stay('s5', '집', shop, 'home', '16:00', '17:00', 60),
    ride('reviewed', 'car', [home, shop], '17:00', '17:30', 30, { destinationName: '울산역', modeReview: { version: MODE_REVIEW_VERSION, recordedMode: 'car', confidence: 'low', reason: '택시' } }),
    ride('edited', 'car', [home, shop], '18:00', '18:30', 30, { destinationName: '울산역', userCorrected: true }),
    ride('bus', 'bus', [home, shop], '19:00', '19:30', 30, { destinationName: '울산역', distanceKm: 5 }),
  ]), ...[
    ride('coast', 'car', [bexco, ilgwang, wolnae], '20:00', '20:50', 50, { distanceKm: 40 }), ride('inland', 'car', [home, nopo, shop], '21:00', '21:50', 50, { distanceKm: 40 }),
    ride('longBus', 'bus', [bexco, wolnae], '22:00', '22:50', 50, { distanceKm: 40 }), ride('cityBus', 'bus', [bexco, wolnae], '23:00', '23:20', 20, { distanceKm: 5 }),
    ride('old', 'car', [home, shop], '23:30', '23:50', 20, { destinationName: '울산역', modeReview: { recordedMode: 'car', confidence: 'low', reason: '택시', version: 1 } }),
  ].map((alone, number) => day(`2026-03-0${number + 1}`, [alone]))]
  assert.deepEqual(idsOf(days), ['far', 'named', 'apart', 'coast', 'longBus', 'old'])
})

test('Codex is shown the ride with the stations around it and how far it sits from them', () => {
  const days = [day('2026-02-26', [stay('s1', '울산역', ulsanStation, 'station', '07:29', '08:32', 62), ride('far', 'car', [midway, seoul], '08:32', '11:41', 190)])]
  const [task] = modeReviewTasks(days, new Set(['2026-02-26/far']))
  assert.deepEqual([task.taskId, task.recordedStart, task.recordedMinutes, task.googleDistanceKm, task.positionCount], ['2026-02-26/far', '08:32', 190, 27.1, 2])
  assert.ok(task.positionPathKm > 100 && task.gapFromPreviousPlaceKm > 150)
  assert.deepEqual([task.gapToNextPlaceKm, task.next], [0, null])
  assert.deepEqual(task.previous, { kind: 'stay', place: '울산역', category: 'station', arrival: '07:29', departure: '08:32', minutes: 62 })
  assert.equal(task.recordedMode, 'car')
  const [coast] = modeReviewTasks([day('2026-03-02', [ride('coast', 'car', [bexco, ilgwang, nopo], '20:00', '20:50', 50)])], new Set(['2026-03-02/coast']))
  assert.equal(coast.positionsNearStationPercent, 100)
  assert.deepEqual(coast.stations.filter(station => station.lines.includes('부산:동해선')).map(station => station.name).sort(), ['벡스코', '일광'])
  assert.ok(coast.stations.some(station => station.name === '노포' && station.closestMeters < 1500))
})

test('a rail answer drops what only suits a car or bus, a bus answer keeps the shape, and a doubtful or unchanged answer only records the review', () => {
  const recorded = { source: 'recorded', paths: [[midway, seoul]] }
  const road = { source: 'road', paths: [[home, shop]] }
  const stops = { source: 'stops', paths: [[home, shop]] }
  const days = [day('2026-02-26', [
    ride('kept', 'car', [midway, seoul], '08:00', '10:00', 120, { geometry: recorded }), ride('onRoad', 'car', [home, shop], '10:00', '10:30', 30, { geometry: road }),
    ride('doubt', 'car', [home, shop], '11:00', '11:30', 30), ride('taxi', 'car', [home, shop], '12:00', '12:30', 30), ride('edited', 'car', [home, shop], '13:00', '13:30', 30, { userCorrected: true }),
    ride('expressBus', 'car', [home, shop], '14:00', '15:00', 60, { geometry: road }), ride('coastBus', 'bus', [bexco, wolnae], '16:00', '17:00', 60, { geometry: stops, bus: { routeNumber: '1' } }),
    ride('realBus', 'bus', [bexco, wolnae], '18:00', '19:00', 60, { geometry: stops }),
  ])]
  const answer = (mode, confidence) => ({ mode, confidence, reason: `${mode} ${confidence}` })
  const reviews = new Map([['2026-02-26/kept', answer('train', 'high')], ['2026-02-26/onRoad', answer('subway', 'medium')], ['2026-02-26/doubt', answer('train', 'low')],
    ['2026-02-26/taxi', answer('car', 'high')], ['2026-02-26/edited', answer('train', 'high')], ['2026-02-26/expressBus', answer('bus', 'high')],
    ['2026-02-26/coastBus', answer('train', 'high')], ['2026-02-26/realBus', answer('bus', 'high')]])
  const { days: out, changed } = applyModeReviews(days, reviews)
  const [kept, onRoad, doubt, taxi, edited, expressBus, coastBus, realBus] = out[0].items.map(item => item.journey)
  assert.equal(changed, 7)
  assert.deepEqual([kept.mode, kept.geometry, kept.modeReview], ['train', recorded, { version: MODE_REVIEW_VERSION, recordedMode: 'car', confidence: 'high', reason: 'train high' }])
  assert.deepEqual([onRoad.mode, 'geometry' in onRoad, onRoad.modeReview.recordedMode], ['subway', false, 'car'])
  assert.deepEqual([doubt.mode, doubt.modeReview.confidence, taxi.mode, taxi.modeReview.reason], ['car', 'low', 'car', 'car high'])
  assert.deepEqual([edited.mode, edited.modeReview], ['car', undefined])
  assert.deepEqual([expressBus.mode, expressBus.geometry, expressBus.modeReview.recordedMode], ['bus', road, 'car'])
  assert.deepEqual([coastBus.mode, 'geometry' in coastBus, 'bus' in coastBus, coastBus.modeReview.recordedMode], ['train', false, false, 'bus'])
  assert.deepEqual([realBus.mode, realBus.geometry, realBus.modeReview.recordedMode], ['bus', stops, 'bus'])
  assert.equal(applyModeReviews(out, reviews).changed, 0)
  // A review made under the earlier question is made again, and the mode Google recorded is kept.
  const earlier = [day('2026-02-27', [ride('old', 'car', [home, shop], '08:00', '08:30', 30, { modeReview: { recordedMode: 'car', confidence: 'low', reason: '택시' } })])]
  const [again] = applyModeReviews(earlier, new Map([['2026-02-27/old', answer('bus', 'medium')]])).days[0].items
  assert.deepEqual([again.journey.mode, again.journey.modeReview], ['bus', { version: MODE_REVIEW_VERSION, recordedMode: 'car', confidence: 'medium', reason: 'bus medium' }])
})

test('the mode reviewer accepts car, bus, train and subway only', async () => {
  const answerFor = mode => async ({ prompt }) => ({ reviews: [{ taskId: 'a/b', mode, confidence: 'high', reason: '역에서 역으로 이동했습니다.' }] })
  for (const mode of ['car', 'bus', 'train', 'subway']) {
    const { results, failure } = await createModeReviewer({ config: {}, runModel: answerFor(mode) }).review([{ taskId: 'a/b' }])
    assert.equal(failure, null); assert.equal(results.get('a/b').mode, mode)
  }
  const flight = await createModeReviewer({ config: {}, runModel: answerFor('flight') }).review([{ taskId: 'a/b' }])
  assert.equal(flight.results.size, 0); assert.equal(flight.failure.status, 502)
})

test('the enricher asks once, puts a split train ride back as recorded and asks again about rides Codex missed', async () => {
  const seed = () => [day('2026-02-26', [
    stay('s1', '울산역', ulsanStation, 'station', '07:29', '08:32', 62), ride('train', 'car', [midway, seoul], '08:32', '11:41', 189),
    stay('s2', '맥도날드', seoul, 'landmark', '11:41', '12:00', 19), ride('taxi', 'car', [seoul, [126.98, 37.56]], '12:00', '12:20', 20, { destinationName: '서울역' }),
  ])]
  const store = new TimelineStore(':memory:')
  store.mutate({ id: 'seed', kind: 'import', days: applyDwellSplits(seed(), new Map([['2026-02-26/train', 41]])).days })
  const before = store.snapshot().days[0].items.find(item => item.journey?.id === 'train').journey
  assert.equal(before.dwellSplit.recordedMinutes, 189)
  const roadRoute = async () => ({ source: 'unavailable', paths: [] })
  roadRoute.walkingSeconds = async () => 60
  roadRoute.drivingSeconds = async () => 300
  const asked = []
  let outage = true
  const modeReview = { available: true, review: async tasks => {
    asked.push(tasks.map(task => [task.taskId, task.recordedMinutes]))
    if (outage) return { results: new Map(), failure: new Error('한도') }
    return { results: new Map(tasks.map(task => [task.taskId, task.taskId.endsWith('train') ? { mode: 'train', confidence: 'high', reason: '울산역에서 열차를 탔습니다.' } : { mode: 'car', confidence: 'medium', reason: '택시' }])), failure: null }
  } }
  const run = async () => { const enricher = createEnricher({ store, places: { resolveCells: async () => new Map() }, roadRoute, modeReview }); enricher.start(); while (enricher.status().running) await new Promise(resolve => setTimeout(resolve, 5)); return enricher.status() }

  const first = await run()
  assert.deepEqual(asked[0], [['2026-02-26/train', 189], ['2026-02-26/taxi', 20]])
  assert.match(first.error, /Codex 판단을 받지 못한/); assert.equal(first.remaining.modes, 2)
  outage = false
  const second = await run()
  assert.equal(second.error, ''); assert.equal(second.remaining.modes, 0)
  const rides = store.snapshot().days[0].items.filter(item => item.kind === 'journey').map(item => item.journey)
  const train = rides.find(journey => journey.id === 'train')
  assert.deepEqual([train.mode, train.durationMinutes, train.startTime, train.endTime, train.dwellSplit], ['train', 189, '08:32', '11:41', undefined])
  assert.equal(store.snapshot().days[0].items.filter(item => item.kind === 'stay').length, 2)
  assert.deepEqual(rides.map(journey => journey.mode), ['train', 'car'])
  await run()
  assert.equal(asked.length, 2)
  store.close()
})

test('a car ride between two different stations is put forward with the lines that join them and the owner lines among them', () => {
  const millak = station('민락', '부산'), gyeongseong = station('경성대·부경대', '부산'), owner = new Set(['부산:2호선'])
  const days = [day('2026-04-25', [ride('metro', 'car', [millak.coordinate, gyeongseong.coordinate], '22:37', '22:54', 17, { distanceKm: 3.8, originName: '민락동 수영로', destinationName: '맘스터치' })]),
    day('2026-04-26', [ride('sameStation', 'car', [millak.coordinate, [millak.coordinate[0] + 0.001, millak.coordinate[1]]], '22:37', '22:54', 17, { distanceKm: 3.8 })])]
  assert.deepEqual(idsOf(days), ['metro'])
  const [task] = modeReviewTasks(days, new Set(['2026-04-25/metro']), owner)
  assert.deepEqual(task.railOptions.map(option => [option.line, option.usesOwnerLines]), [['부산 2호선', true]])
  assert.equal(modeReviewTasks(days, new Set(['2026-04-25/metro']))[0].railOptions[0].usesOwnerLines, undefined)
})

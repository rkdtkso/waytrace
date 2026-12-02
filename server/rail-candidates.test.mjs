import test from 'node:test'
import assert from 'node:assert/strict'
import { railCandidates, railCatalog } from './rail-candidates.mjs'
import { createBusRouteReviewer } from './bus-route-review.mjs'
import { TimelineStore } from './store.mjs'

const station = (name, region) => railCatalog.stations.find(s => s.name === name && (!region || s.region === region))
const ride = (id, from, to, mode = 'subway') => ({ id, mode, startTime: '09:00', endTime: '09:40', durationMinutes: 40, distanceKm: 20,
  originName: from.name, destinationName: to.name, coordinates: [from.coordinate, to.coordinate], confidence: 'unconfirmed' })
const busan = id => ride(id, station('노포', '부산'), station('서면', '부산'))
const day = rides => ({ date: '2026-11-01', weekdayLabel: '일', title: '기록', summaryRoute: '이동', cities: [], countries: [], totalDistanceKm: 20, totalDurationMinutes: 40, isImported: true, items: rides.map(journey => ({ kind: 'journey', journey })) })

test('generates actual regional line memberships and valid transfer legs without fabricated geometry', () => {
  assert.match(railCandidates(busan('a'))[0].lineName, /부산 1호선/)
  const seoul = ride('s', station('서울', '수도권'), station('수유', '수도권'))
  assert.match(railCandidates(seoul)[0].lineName, /수도권 4호선/)
  const transfer = railCandidates(ride('t', station('사직', '부산'), station('경성대·부경대', '부산')))[0]
  assert.equal(transfer.legs.length, 2)
  assert.equal(transfer.legs[0].to.id, transfer.legs[1].from.id)
  for (const leg of transfer.legs) {
    for (const s of [leg.from, leg.to]) assert(railCatalog.stations.find(x => x.id === s.id).lines.includes(leg.lineId))
  }
  assert.equal(transfer.geometry, undefined); assert.equal(transfer.trainNumber, undefined)
  assert.deepEqual(railCandidates({ ...busan('x'), coordinates: [[-74,40.7],[-73.9,40.8]] }), [])
})

test('joins the operating Line 8 extension but never bridges the disconnected GTX-A sections directly', () => {
  const line8 = railCandidates(ride('8', station('다산'), station('석촌')))
  assert(line8.some(c => c.legs.length === 1 && c.legs[0].lineName === '8호선'))
  const gtx = railCandidates(ride('g', station('운정중앙'), station('동탄')))
  assert(!gtx.some(c => c.legs.length === 1 && c.lineName.includes('GTX-A')))
})

test('exposes SRT at Suseo and retains KTX/SRT ambiguity on their shared corridor', () => {
  assert(railCandidates(ride('srt', station('수서'), station('울산'), 'train'))[0].lineName.includes('SRT'))
  const shared = railCandidates(ride('shared', station('울산'), station('동대구'), 'train'))
  assert(shared.some(c => c.lineName.includes('SRT')))
  assert(shared.some(c => c.lineName.includes('KTX')))
})

test('covers AREX Terminal 2 and separates same-named Donghae/Line 1 stations', () => {
  const arex=railCandidates(ride('arex',station('서울'),station('인천공항2터미널')))
  assert(arex.some(c=>c.legs.length===1&&c.lineName.includes('공항철도')))
  for(const name of ['좌천','동래']) {
    const sameNames=railCatalog.stations.filter(s=>s.name===name&&s.region==='부산')
    assert.equal(sameNames.length,2)
    assert(!sameNames.some(s=>s.lines.includes('부산:1호선')&&s.lines.includes('부산:동해선')))
  }
})

test('covers the conventional lines, joins them at their junctions, and leaves the Busan Donghae line to the metro data', () => {
  const named = (name, line) => railCatalog.stations.find(s => s.name === name && s.lines.includes(line))
  const through = (from, to) => railCandidates({ id: 'c', mode: 'train', coordinates: [from.coordinate, to.coordinate] })
  assert(through(named('대전', '한국:경부선'), named('목포', '한국:호남선')).some(c => c.legs.length === 1 && c.legs[0].lineName === '호남선'))
  assert(through(named('영천', '한국:중앙선'), named('경주', '한국:동해선')).some(c => c.legs.length === 1 && c.legs[0].lineName === '중앙선'))
  assert(through(named('태화강', '한국:동해선'), named('포항', '한국:동해선')).some(c => c.legs[0].lineName === '동해선'))
  assert(railCatalog.stations.find(s => s.name === '태화강').lines.includes('부산:동해선'))
  assert(!railCatalog.stations.some(s => s.lines.includes('한국:동해선') && s.region === '부산' && s.name !== '태화강'))
  assert(!railCatalog.stations.find(s => s.name === '덕하').lines.includes('한국:동해선'))
  assert(railCatalog.lines.filter(line => line.kind === 'conventional').every(line => railCatalog.stations.some(s => s.lines.includes(line.id))))
})

test('rail review batches rides once, caps endpoint-only confidence, saves and reuses decisions after reimport', async t => {
  const store = new TimelineStore(':memory:'); t.after(() => store.close())
  const rides = [busan('a'), busan('b')]
  store.mutate({ id: 'seed', kind: 'import', days: [day(rides)] })
  let calls = 0
  const reviewer = createBusRouteReviewer({ store, config: {}, debounceMs: 0, runModel: async ({ prompt }) => {
    calls++
    const { tasks } = JSON.parse(prompt.slice(prompt.indexOf('자료: ') + 4))
    assert.equal(tasks.length, 2); assert.equal(tasks[0].kind, 'rail'); assert(tasks[0].observations.length)
    return { reviews: tasks.map(task => ({ taskId: task.taskId, candidateIndex: 0, confidence: 'high', reason: '양 끝 역이 부산 1호선에 속합니다. 중간 위치 기록은 부족합니다.' })) }
  } })
  const task = j => ({ date: '2026-11-01', journeyId: j.id, before: j })
  const first = await reviewer.review({ kind: 'rail', tasks: rides.map(task) })
  assert.equal(calls, 1); assert.equal(first.modelCalls, 1)
  assert(first.reviews.every(r => r.review.confidence === 'medium' && r.candidates.length))
  const updated = rides.map((j, i) => ({ ...j, transitReview: first.reviews[i].review, transit: first.reviews[i].candidates[0], confidence: 'estimated' }))
  store.mutate({ id: 'save', kind: 'journeys', changes: updated.map((journey, i) => ({ date: '2026-11-01', segmentId: journey.id, before: rides[i], journey })) })
  const cached = await reviewer.review({ kind: 'rail', tasks: updated.map(task) })
  assert.equal(cached.modelCalls, 0); assert.equal(cached.cachedCount, 2); assert.equal(calls, 1)
  store.mutate({ id: 'reimport', kind: 'import', days: [day(rides)] })
  assert(store.snapshot().days[0].items.every(i => i.journey.transit))
  const corrected = { ...updated[0], userCorrected: true }
  store.mutate({ id: 'correct', kind: 'journey', date: '2026-11-01', segmentId: corrected.id, before: updated[0], journey: corrected })
  await assert.rejects(reviewer.review({ kind: 'rail', tasks: [task(corrected)] }), e => e.status === 409)
  assert.equal(calls, 1)
})

test('outside catalog coverage abstains with zero model calls and no timeline mutations', async t => {
  const store = new TimelineStore(':memory:'); t.after(() => store.close())
  const j = { ...busan('none'), coordinates: [[-74,40.7],[-73.9,40.8]] }
  store.mutate({ id: 'seed', kind: 'import', days: [day([j])] })
  const before = store.snapshot()
  const reviewer = createBusRouteReviewer({ store, config: {}, runModel: async () => { throw new Error('must not call') } })
  const result = await reviewer.review({ kind: 'rail', tasks: [{ date: '2026-11-01', journeyId: j.id, before: j }] })
  assert.equal(result.modelCalls, 0); assert.equal(result.reviews[0].review.provider, 'catalog')
  assert.equal(result.reviews[0].review.candidateIndex, null); assert.deepEqual(store.snapshot(), before)
})

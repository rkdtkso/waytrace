import test from 'node:test'
import assert from 'node:assert/strict'
import { TimelineStore } from './store.mjs'
import { createEnricher } from './enrichment.mjs'
import { createBusRouteReviewer } from './bus-route-review.mjs'
import { railCandidates, railCatalog, railLineLabels } from './rail-candidates.mjs'
import { defaultToKtx } from './rail-defaults.mjs'
import { applyKtxDefaults, applyRailLineReviews, ridesNeedingRailLine } from './rail-lines.mjs'

const station = (name, region) => railCatalog.stations.find(s => s.name === name && s.region === region)
const ride = (id, from, to, extra = {}) => ({ kind: 'journey', journey: { id, mode: 'subway', startTime: '09:00', endTime: '09:30', durationMinutes: 30, distanceKm: 12, originName: from.name, destinationName: to.name,
  coordinates: [from.coordinate, to.coordinate], confidence: 'unconfirmed', ...extra } })
const day = (date, items) => ({ date, weekdayLabel: '목', title: '기록', summaryRoute: '', cities: [], countries: [], totalDistanceKm: 0, totalDurationMinutes: 0, items })
const [seoul, suyu, hyehwa] = [station('서울', '수도권'), station('수유', '수도권'), station('혜화', '수도권')]
const owner = new Set(['수도권:4호선', '부산:동해선'])

test('a line the owner rides scores higher and is marked, and nothing changes without such a list', () => {
  const plain = railCandidates(ride('r', seoul, suyu).journey)
  assert.ok(plain.every(candidate => !('usesOwnerLines' in candidate)))
  const withOwner = railCandidates(ride('r', seoul, suyu).journey, owner)
  const line4 = withOwner.find(candidate => candidate.lineName === '수도권 4호선')
  assert.equal(line4.usesOwnerLines, true)
  assert.equal(line4.score, Math.min(100, plain.find(candidate => candidate.lineName === '수도권 4호선').score + 8))
  assert.ok(withOwner.filter(candidate => candidate.lineName !== '수도권 4호선').every(candidate => candidate.usesOwnerLines === false))
  assert.deepEqual(railLineLabels(['수도권:4호선', '부산:동해선', '없는:노선']), ['수도권 4호선', '부산 동해선'])
})

test('rail rides without a line are picked, and rides judged before the owner lines were known are picked again', () => {
  const judgedCandidates = railCandidates(ride('r', seoul, suyu).journey)
  const days = [day('2026-03-01', [
    ride('none', seoul, suyu), ride('known', seoul, suyu, { transit: { legs: [{}] } }), ride('edited', seoul, suyu, { userCorrected: true }), ride('dismissed', seoul, suyu, { reviewDismissed: true }),
    ride('oldLow', seoul, suyu, { transitReview: { provider: 'codex', confidence: 'low' }, transitCandidates: judgedCandidates }), ride('newLow', seoul, suyu, { transitReview: { provider: 'codex', confidence: 'low', ownerLines: true }, transitCandidates: judgedCandidates }),
    { kind: 'journey', journey: { ...ride('bus', seoul, suyu).journey, mode: 'bus' } },
  ])]
  assert.deepEqual(ridesNeedingRailLine(days, new Set()).map(entry => entry.journey.id), ['none'])
  assert.deepEqual(ridesNeedingRailLine(days, owner).map(entry => entry.journey.id), ['none', 'oldLow'])
})

test('the chosen line is attached with the review, and a doubtful or missing choice only records the review', () => {
  const candidates = railCandidates(ride('r', seoul, suyu).journey, owner)
  const days = [day('2026-03-01', [ride('chosen', seoul, suyu), ride('medium', seoul, suyu), ride('low', seoul, suyu), ride('edited', seoul, suyu, { userCorrected: true })])]
  const review = (candidateIndex, confidence) => ({ provider: 'codex', candidateIndex, confidence, reason: '근거', ownerLines: true })
  const entry = (journeyId, candidateIndex, confidence) => ({ date: '2026-03-01', journeyId, review: review(candidateIndex, confidence), candidates })
  const { days: out, changed } = applyRailLineReviews(days, [entry('chosen', 0, 'high'), entry('medium', 0, 'medium'), entry('low', 0, 'low'), entry('edited', 0, 'high')])
  const [chosen, medium, low, edited] = out[0].items.map(item => item.journey)
  assert.equal(changed, 3)
  assert.deepEqual([chosen.transit.lineName, chosen.confidence, medium.confidence, 'transit' in low, low.confidence, low.transitReview.confidence], [candidates[0].lineName, 'high', 'estimated', false, 'unconfirmed', 'low'])
  assert.deepEqual([edited.transit, edited.transitReview], [undefined, undefined])
})

test('Codex is told the owner lines and marks its review, and an owner without a list gets neither', async t => {
  const prompts = []
  const run = config => {
    const store = new TimelineStore(':memory:')
    t.after(() => store.close())
    store.mutate({ id: 'seed', kind: 'import', days: [day('2026-03-01', [ride('r1', seoul, suyu)])] })
    const reviewer = createBusRouteReviewer({ store, config, debounceMs: 0, checkStatus: async () => true, runModel: async options => {
      prompts.push(options.prompt)
      const tasks = JSON.parse(options.prompt.slice(options.prompt.indexOf('자료: ') + 4)).tasks
      return { reviews: tasks.map(task => ({ taskId: task.taskId, candidateIndex: 0, confidence: 'high', reason: '역 순서와 시간이 부합합니다.' })) }
    } })
    return { store, reviewer }
  }
  const withOwner = run({ usedRailLines: ['수도권:4호선', '수도권:GTX-A 북부'] })
  const { reviews } = await withOwner.reviewer.review({ kind: 'rail', tasks: [{ date: '2026-03-01', journeyId: 'r1', before: withOwner.store.snapshot().days[0].items[0].journey }] })
  assert.match(prompts[0], /소유자가 이용했다고 직접 밝힌 철도·지하철 노선은 수도권 4호선, 수도권 GTX-A 북부 등/); assert.match(prompts[0], /"usesOwnerLines":true/)
  assert.equal(reviews[0].review.ownerLines, true)
  const without = run({})
  const second = await without.reviewer.review({ kind: 'rail', tasks: [{ date: '2026-03-01', journeyId: 'r1', before: without.store.snapshot().days[0].items[0].journey }] })
  assert.doesNotMatch(prompts[1], /소유자가 이용했다고/); assert.doesNotMatch(prompts[1], /usesOwnerLines/)
  assert.equal('ownerLines' in second.reviews[0].review, false)
})

test('the enricher picks lines for rail rides in one request, keeps the rides Codex missed for the next run and is quiet afterwards', async t => {
  const store = new TimelineStore(':memory:')
  t.after(() => store.close())
  store.mutate({ id: 'seed', kind: 'import', days: [day('2026-03-01', [ride('a', seoul, suyu), ride('b', hyehwa, suyu)])] })
  let outage = true
  const asked = []
  const railLineReview = { available: true, review: async body => {
    asked.push(body.tasks.map(task => task.journeyId))
    if (outage) throw Object.assign(new Error('한도'), { status: 429 })
    return { reviews: body.tasks.map(task => ({ date: task.date, journeyId: task.journeyId, review: { provider: 'codex', candidateIndex: 0, confidence: 'high', reason: '근거', ownerLines: true }, candidates: railCandidates(task.before, owner) })) }
  } }
  const roadRoute = async () => ({ source: 'unavailable', paths: [] })
  const run = async () => { const enricher = createEnricher({ store, places: { resolveCells: async () => new Map() }, roadRoute, railLineReview, usedRailLines: owner }); enricher.start(); while (enricher.status().running) await new Promise(resolve => setTimeout(resolve, 5)); return enricher.status() }
  const first = await run()
  assert.match(first.error, /Codex 노선 판단을 받지 못한/); assert.equal(first.remaining.lines, 2)
  outage = false
  const second = await run()
  assert.equal(second.error, ''); assert.equal(second.remaining.lines, 0)
  assert.deepEqual(asked, [['a', 'b'], ['a', 'b']])
  const rides = store.snapshot().days[0].items.map(item => item.journey)
  assert.ok(rides.every(journey => journey.transit?.legs.length && journey.confidence === 'high'))
  await run()
  assert.equal(asked.length, 2)
})

/** The point `meters` east of a place. At Busan's latitude a degree of longitude is about 91 km. */
const eastOf = ([longitude, latitude], meters) => [longitude + meters / 91000, latitude]

test('a ride with no station near its ends is looked at again with a wider reach and the candidates say so', () => {
  const [nopo, seomyeon] = [station('노포', '부산'), station('서면', '부산')]
  const atReach = meters => ({ ...ride('r', nopo, seomyeon).journey, coordinates: [nopo.coordinate, eastOf(seomyeon.coordinate, meters)] })
  assert.ok(railCandidates(atReach(0)).every(candidate => !('widerSearch' in candidate)))
  const wide = railCandidates(atReach(2000))
  assert.ok(wide.length > 0 && wide.every(candidate => candidate.widerSearch === true))
  assert.match(wide[0].lineName, /부산 1호선/); assert.ok(wide[0].alightingDistanceMeters > 1000)
  assert.deepEqual(railCandidates({ ...atReach(0), coordinates: [[127.5, 36.0], [127.6, 36.1]] }), [])
  assert.deepEqual(railCandidates({ ...atReach(2000), mode: 'train' }).length > 0, true)
})

test('a ride whose candidate lines would be other than the ones it was judged with is looked at again, and one whose lines are the same is left alone', () => {
  const current = railCandidates(ride('r', seoul, suyu).journey, owner)
  const judged = transitCandidates => ride('r', seoul, suyu, { transitReview: { provider: 'codex', candidateIndex: null, confidence: 'low', ownerLines: true }, transitCandidates })
  const days = [day('2026-03-01', [{ ...judged([]), journey: { ...judged([]).journey, id: 'before' } }, { ...judged(current), journey: { ...judged(current).journey, id: 'same' } }])]
  assert.deepEqual(ridesNeedingRailLine(days, owner).map(entry => entry.journey.id), ['before'])
})

test('a ride with no candidates gets a catalog review', async t => {
  const store = new TimelineStore(':memory:')
  t.after(() => store.close())
  const far = { ...ride('far', seoul, suyu).journey, coordinates: [[127.5, 36.0], [127.6, 36.1]] }
  store.mutate({ id: 'seed', kind: 'import', days: [day('2026-03-01', [{ kind: 'journey', journey: far }])] })
  const reviewer = createBusRouteReviewer({ store, config: {}, debounceMs: 0, checkStatus: async () => true, runModel: async () => ({ reviews: [] }) })
  const { reviews } = await reviewer.review({ kind: 'rail', tasks: [{ date: '2026-03-01', journeyId: 'far', before: far }] })
  assert.deepEqual([reviews[0].review.provider, reviews[0].candidates], ['catalog', []])
})

test('the ends of a drawn shape are used for the candidates when the recorded ends are far from any station', () => {
  const [dongdaegu, ulsan] = [station('동대구', '한국'), station('울산', '한국')]
  const stray = [128.8715, 35.8477]
  const journey = { ...ride('k', dongdaegu, ulsan, { mode: 'train' }).journey, coordinates: [stray, dongdaegu.coordinate, ulsan.coordinate], geometry: { source: 'rail', paths: [[dongdaegu.coordinate, ulsan.coordinate]] } }
  assert.deepEqual(railCandidates({ ...journey, geometry: undefined }), [])
  const found = railCandidates(journey)
  assert.ok(found.length > 0 && found.every(candidate => candidate.fromDrawnShape === true))
  assert.ok(found.some(candidate => candidate.legs[0].lineId === 'KTX'))
})

test('a long high-speed ride left without a line is taken for the KTX, and a line chosen with confidence is kept', () => {
  const [dongdaegu, ulsan] = [station('동대구', '한국'), station('울산', '한국')]
  const candidates = railCandidates(ride('k', dongdaegu, ulsan, { mode: 'train' }).journey)
  const ktx = candidates.findIndex(candidate => candidate.legs[0].lineId === 'KTX'), srt = candidates.findIndex(candidate => candidate.legs[0].lineId === 'SRT')
  assert.ok(ktx >= 0 && srt >= 0)
  const undecided = { provider: 'codex', candidateIndex: null, confidence: 'low', reason: '두 후보를 가를 근거가 없습니다.', model: 'm', reviewedAt: 't', batchId: 'b' }
  const chosen = defaultToKtx(undecided, candidates, 30)
  assert.deepEqual([chosen.candidateIndex, chosen.confidence, chosen.defaultedTo], [ktx, 'medium', 'KTX'])
  assert.match(chosen.reason, /^KTX와 SRT가 같은 선로를 달려/); assert.ok(chosen.reason.length <= 240)
  assert.equal(defaultToKtx({ ...undecided, candidateIndex: null, confidence: 'medium' }, candidates, 30).candidateIndex, ktx)
  const sure = { ...undecided, candidateIndex: srt, confidence: 'high' }
  assert.equal(defaultToKtx(sure, candidates, 30), sure)
  // A short ride, or one with no KTX among its candidates, is left as Codex judged it.
  const metro = railCandidates(ride('m', seoul, suyu).journey)
  assert.equal(defaultToKtx(undecided, metro, 30), undecided)
})

test('a long ride too slow for the KTX is left alone when a conventional line is a candidate, and taken for the KTX when fast enough', () => {
  const [seoulStation, busanStation] = [station('서울', '수도권'), station('부산', '부산')]
  const candidates = railCandidates(ride('c', seoulStation, busanStation, { mode: 'train' }).journey)
  assert.ok(candidates.some(candidate => candidate.legs[0].lineId === '한국:경부선'))
  const undecided = { provider: 'codex', candidateIndex: null, confidence: 'low', reason: '가를 근거가 없습니다.', model: 'm', reviewedAt: 't', batchId: 'b' }
  assert.equal(defaultToKtx(undecided, candidates, 330), undecided)
  assert.equal(defaultToKtx(undecided, candidates, 160).defaultedTo, 'KTX')
})

test('long high-speed rides judged without a line earlier take the KTX from their saved candidates, and nothing else changes', () => {
  const [dongdaegu, ulsan] = [station('동대구', '한국'), station('울산', '한국')]
  const candidates = railCandidates(ride('k', dongdaegu, ulsan, { mode: 'train' }).journey)
  const low = { provider: 'codex', candidateIndex: null, confidence: 'low', reason: '가를 근거가 없습니다.' }
  const judged = (id, extra = {}) => ride(id, dongdaegu, ulsan, { mode: 'train', transitReview: low, transitCandidates: candidates, confidence: 'unconfirmed', ...extra })
  const days = [day('2026-03-01', [judged('undecided'), judged('edited', { userCorrected: true }), judged('metro', { transitCandidates: railCandidates(ride('m', seoul, suyu).journey) }), ride('unjudged', dongdaegu, ulsan, { mode: 'train' })])]
  const { days: out, changed } = applyKtxDefaults(days)
  const [undecided, edited, metro, unjudged] = out[0].items.map(item => item.journey)
  assert.equal(changed, 1)
  assert.deepEqual([undecided.transit.lineName, undecided.confidence, undecided.transitReview.defaultedTo], [candidates.find(candidate => candidate.legs[0].lineId === 'KTX').lineName, 'estimated', 'KTX'])
  assert.deepEqual([edited.transit, metro.transit, unjudged.transit], [undefined, undefined, undefined])
  assert.equal(applyKtxDefaults(out).changed, 0)
})

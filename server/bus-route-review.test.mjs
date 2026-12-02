import test from 'node:test'
import assert from 'node:assert/strict'
import { TimelineStore, HttpError } from './store.mjs'
import { createBusRouteReviewer } from './bus-route-review.mjs'

const journey = id => ({ id, mode: 'bus', startTime: '09:00', endTime: '09:20', durationMinutes: 20, distanceKm: 5, originName: '출발', destinationName: '도착', coordinates: [[129.3,35.5],[129.4,35.6]], confidence: 'estimated' })
const candidate = { routeId: 'official-route', routeNumber: '5004', region: '26', direction: '공업탑 → 울산역', boardingStop: '공업탑', alightingStop: '울산역', stopCount: 8, score: 80, boardingDistanceMeters: 20, alightingDistanceMeters: 30, routeDistanceMeters: 5000, outsideServiceHours: false, gps: { count: 2, medianDeviationMeters: 40, within200mPercent: 100 } }
const tasksFrom = options => JSON.parse(options.prompt.slice(options.prompt.indexOf('자료: ') + '자료: '.length)).tasks
const answer = (options, overrides = {}) => ({ reviews: tasksFrom(options).map(task => ({ taskId: task.taskId, candidateIndex: 0, confidence: 'medium', reason: '제공된 후보와 이동 시간·거리가 부합합니다.', ...overrides })) })
function fixture(t, count = 3, runModel, config = {}) {
  const store = new TimelineStore(':memory:')
  t.after(() => store.close())
  const rides = Array.from({ length: count }, (_, i) => journey(`ride-${i}`))
  store.mutate({ id: 'seed', kind: 'import', days: [{ date: '2026-11-01', weekdayLabel: '일', title: '기록', summaryRoute: '이동', cities: [], countries: [], totalDistanceKm: count*5, totalDurationMinutes: count*20, isImported: true, items: rides.map(journey => ({kind:'journey',journey})) }] })
  const tasks = rides.map(ride => ({ date:'2026-11-01',journeyId:ride.id,before:ride,candidates:[structuredClone(candidate)] }))
  return { store, tasks, reviewer: createBusRouteReviewer({ store, config, runModel: runModel || (async options => answer(options)), debounceMs: 0, checkStatus: async () => true }) }
}

test('groups overlapping simultaneous requests into one inference and reuses per-ride results', async t => {
  let calls = 0, size = 0
  const f = fixture(t, 3, async options => { calls++; size = tasksFrom(options).length; return answer(options) })
  const before = f.store.snapshot()
  const [a,b] = await Promise.all([f.reviewer.review({tasks:f.tasks.slice(0,2)}),f.reviewer.review({tasks:f.tasks.slice(1)})])
  assert.equal(calls,1);assert.equal(size,3);assert.equal(a.modelCalls,1);assert.equal(b.modelCalls,1)
  assert.equal(a.reviews[1].review.batchId,b.reviews[0].review.batchId)
  const cached = await f.reviewer.review({tasks:f.tasks})
  assert.equal(calls,1);assert.equal(cached.modelCalls,0);assert.equal(cached.cachedCount,3)
  assert.deepEqual(f.store.snapshot(),before)
})

test('abstentions are cached even after their review metadata is saved', async t => {
  let calls=0
  const f=fixture(t,1,async options=>{calls++;return answer(options,{candidateIndex:null,confidence:'low',reason:'공용 구간을 지나는 후보를 구분할 근거가 부족합니다.'})})
  const first=await f.reviewer.review({tasks:f.tasks})
  const updated={...f.tasks[0].before,busRouteReview:first.reviews[0].review,confidence:'unconfirmed'}
  f.store.mutate({id:'annotate',kind:'journey',date:'2026-11-01',segmentId:updated.id,before:f.tasks[0].before,journey:updated})
  const again=await f.reviewer.review({tasks:[{...f.tasks[0],before:updated}]})
  assert.equal(calls,1);assert.equal(again.modelCalls,0);assert.equal(again.reviews[0].review.candidateIndex,null)
})

test('new GPS evidence invalidates the cache; stale or malformed submissions never invoke Codex', async t=>{
  let calls=0
  const f=fixture(t,1,async options=>{calls++;return answer(options)})
  await f.reviewer.review({tasks:f.tasks})
  const before=f.tasks[0].before,updated={...before,coordinates:[before.coordinates[0],[129.35,35.55],before.coordinates[1]]}
  f.store.mutate({id:'new-fix',kind:'journey',date:'2026-11-01',segmentId:updated.id,before,journey:updated})
  await assert.rejects(f.reviewer.review({tasks:f.tasks}),e=>e.status===409)
  const task={...f.tasks[0],before:updated,candidates:[{...candidate,gps:{...candidate.gps,count:3}}]}
  await f.reviewer.review({tasks:[task]});assert.equal(calls,2)
  await assert.rejects(f.reviewer.review({tasks:[task,task]}),e=>e.status===400)
  await assert.rejects(f.reviewer.review({tasks:[{...task,candidates:[]}]}),e=>e.status===400)
  await assert.rejects(f.reviewer.review({tasks:[{...task,candidates:[{...candidate,score:NaN}]}]}),e=>e.status===400)
  assert.equal(calls,2)
})

test('hallucinated candidates, duplicate answers and omitted rides are rejected before caching', async t=>{
  for(const response of [options=>answer(options,{candidateIndex:4}),options=>({reviews:[answer(options).reviews[0],answer(options).reviews[0]]}),()=>({reviews:[]})]){
    const f=fixture(t,2,async options=>response(options))
    await assert.rejects(f.reviewer.review({tasks:f.tasks}),e=>e.status===502)
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM api_cache').get().n,0)
    assert(f.store.snapshot().days[0].items.every(i=>!i.journey.bus))
  }
})

test('quota errors remain explicit and create no inferred records', async t=>{
  const f=fixture(t,2,async()=>{throw new HttpError(429,'Codex 사용 한도에 도달했습니다.')})
  await assert.rejects(f.reviewer.review({tasks:f.tasks}),e=>e.status===429)
  assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM api_cache').get().n,0)
  assert(f.store.snapshot().days[0].items.every(i=>!i.journey.bus))
})

test('empty requests use zero inference; larger concurrent requests use bounded batches', async t=>{
  const sizes=[]
  const f=fixture(t,100,async options=>{sizes.push(tasksFrom(options).length);return answer(options)})
  const empty=await f.reviewer.review({tasks:[]});assert.equal(empty.modelCalls,0);assert.equal(sizes.length,0)
  await Promise.all([f.reviewer.review({tasks:f.tasks.slice(0,50)}),f.reviewer.review({tasks:f.tasks.slice(50)})])
  assert.deepEqual(sizes,[96,4])
})

test('connection checks do not run an inference, and disabled integrations reject requests', async t=>{
  let calls=0
  const f=fixture(t,1,async options=>{calls++;return answer(options)})
  assert(await f.reviewer.check());assert.equal(calls,0)
  const disabled=fixture(t,1,undefined,{codex:false})
  assert(!disabled.reviewer.available);assert.equal(await disabled.reviewer.check(),false)
  await assert.rejects(disabled.reviewer.review({tasks:disabled.tasks}),e=>e.status===503)
})

test('reviewing a previously inferred bus uses its original GPS and reuses the saved decision',async t=>{
  let calls=0
  const f=fixture(t,1,async options=>{calls++;return answer(options)})
  const first=await f.reviewer.review({tasks:f.tasks})
  const before=f.tasks[0].before
  const updated={...before,coordinates:[before.coordinates[0],[129.35,35.55],before.coordinates[1]],bus:{gpsTrace:before.coordinates},busRouteReview:first.reviews[0].review}
  f.store.mutate({id:'inferred-bus',kind:'journey',date:'2026-11-01',segmentId:before.id,before,journey:updated})
  const result=await f.reviewer.review({tasks:[{...f.tasks[0],before:updated}]})
  assert.equal(calls,1);assert.equal(result.modelCalls,0);assert.equal(result.cachedCount,1)
})

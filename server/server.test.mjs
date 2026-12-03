import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scryptSync, randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { TimelineStore } from './store.mjs'
import { createApiServer } from './app.mjs'

const passwordHash = password => {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`
}
const journey = (id = 'ride-1') => ({ id, mode: 'bus', startTime: '09:00', endTime: '09:20', durationMinutes: 20, distanceKm: 5, originName: '출발', destinationName: '도착', coordinates: [[129.3, 35.5], [129.4, 35.6]], confidence: 'unconfirmed' })
const day = (date = '2026-11-01', id = 'ride-1') => ({ date, weekdayLabel: '일', title: '이동 기록', summaryRoute: '출발 → 도착', cities: ['울산'], countries: ['대한민국'], totalDistanceKm: 5, totalDurationMinutes: 20, isImported: true, items: [{ kind: 'journey', journey: journey(id) }] })

async function fixture(t, fetchImpl, codexOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'waytrace-test-'))
  const authPath = join(dir, 'dayline.db')
  const auth = new DatabaseSync(authPath)
  auth.exec('CREATE TABLE users (id TEXT PRIMARY KEY, password_hash TEXT)')
  auth.prepare('INSERT INTO users VALUES (?, ?)').run('owner', passwordHash('test-password'))
  const storePath = join(dir, 'timeline.db')
  const store = new TimelineStore(storePath)
  const config = { origin: 'http://waytrace.test', daylineDbPath: authPath, daylineUserId: 'owner', secureCookies: false, enrichment: false, tagoKey: 'test-tago-secret', opensky: { clientId: 'test-client', clientSecret: 'test-opensky-secret' }, codex: false, ...codexOptions.config }
  const server = createApiServer({ config, store, fetchImpl, runCodex: codexOptions.runModel, codexCheck: async () => true })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const request = (path, { method = 'GET', cookie, body, origin = config.origin, ip } = {}) => fetch(`${base}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  })
  const login = async (password = 'test-password', ip) => {
    const response = await request('/api/session', { method: 'POST', body: { password }, ip })
    return { response, cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close(); auth.close(); rmSync(dir, { recursive: true, force: true }) })
  return { store, storePath, auth, config, request, login }
}

test('private endpoints reject guests, enforce origin and revoke sessions on logout', async t => {
  const f = await fixture(t)
  for (const path of ['/api/timeline', '/api/timeline/revision', '/api/timeline/source', '/api/route', '/api/bus-routes/review', '/api/rail-routes/review', '/api/providers/codex/check', '/api/tago/BusRouteInfoInqireService/getRouteNoList', '/api/opensky/states/all']) {
    const response = await f.request(path)
    assert.equal(response.status, 401)
    assert.match(response.headers.get('cache-control'), /no-store/)
  }
  assert.equal((await f.request('/api/session', { method: 'POST', origin: 'https://elsewhere.test', body: { password: 'test-password' } })).status, 403)
  assert.equal((await f.request('/api/session', { method: 'POST', origin: null, body: { password: 'test-password' } })).status, 403)
  const { response, cookie } = await f.login()
  assert.equal(response.status, 200)
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/)
  const payload = await response.text()
  assert(!payload.includes(f.config.tagoKey) && !payload.includes(f.config.opensky.clientSecret))
  assert.equal((await f.request('/api/timeline', { cookie })).status, 200)
  assert.equal((await f.request('/api/map/archive/status')).status, 401)
  assert.deepEqual(await (await f.request('/api/map/archive/status',{cookie})).json(),{enabled:false})
  assert.equal((await f.request('/api/map/minecraft/status')).status,401)
  assert.deepEqual(await(await f.request('/api/map/minecraft/status',{cookie})).json(),{enabled:false})
  assert.equal((await f.request('/api/session', { cookie, method: 'DELETE' })).status, 200)
  assert.equal((await f.request('/api/timeline', { cookie })).status, 401)
})

test('road routing requires login, rejects rail modes and leaves timeline records untouched', async t => {
  const shape = [[129.3, 35.5], [129.32, 35.53], [129.4, 35.6]]
  const f = await fixture(t, async () => Response.json({ code: 'Ok', routes: [{ distance: 15000, geometry: { type: 'LineString', coordinates: shape } }], waypoints: [{ distance: 1 }, { distance: 1 }] }))
  const body = { mode: 'bus', coordinates: [shape[0], shape.at(-1)] }
  assert.equal((await f.request('/api/route', { method: 'POST', body })).status, 401)
  const { cookie } = await f.login()
  const before = f.store.snapshot()
  assert.equal((await f.request('/api/route', { method: 'POST', cookie, body: { ...body, mode: 'train' } })).status, 400)
  const response = await f.request('/api/route', { method: 'POST', cookie, body })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { source: 'road', paths: [shape] })
  assert.deepEqual(f.store.snapshot(), before)
})

test('uses the current Dayline owner password and limits failed attempts', async t => {
  const f = await fixture(t)
  assert.equal((await f.login()).response.status, 200)
  f.auth.prepare('UPDATE users SET password_hash=? WHERE id=?').run(passwordHash('changed-password'), 'owner')
  assert.equal((await f.login()).response.status, 401)
  assert.equal((await f.login('changed-password')).response.status, 200)
  for (let index = 0; index < 5; index++) assert.equal((await f.login('wrong', 'limited-client')).response.status, 401)
  assert.equal((await f.login('changed-password', 'limited-client')).response.status, 429)
})

test('uploads persist across devices and reopen, retain originals and make retries idempotent', async t => {
  const f = await fixture(t)
  const a = await f.login()
  const b = await f.login()
  const operation = { id: 'upload-1', kind: 'import', days: [day()], source: { name: 'Timeline.json', text: '{"semanticSegments":[]}' } }
  const first = await f.request('/api/timeline', { method: 'POST', cookie: a.cookie, body: operation })
  assert.equal(first.status, 200)
  const saved = await first.json()
  assert.equal(saved.days.length, 1)
  assert.equal((await (await f.request('/api/timeline', { cookie: b.cookie })).json()).revision, saved.revision)
  const repeated = await (await f.request('/api/timeline', { method: 'POST', cookie: a.cookie, body: operation })).json()
  assert.equal(repeated.revision, saved.revision)
  const original = await f.request('/api/timeline/source', { cookie: b.cookie })
  assert.equal(await original.text(), operation.source.text)
  assert.match(original.headers.get('content-disposition'), /attachment/)
  const reopened = new TimelineStore(f.storePath)
  assert.deepEqual(reopened.snapshot(), f.store.snapshot())
  reopened.close()
})

test('conflicting edits and stale deletion cannot overwrite newer records, while independent edits merge', async t => {
  const f = await fixture(t)
  const a = await f.login()
  const b = await f.login()
  const mutate = (cookie, body) => f.request('/api/timeline', { method: 'POST', cookie, body })
  const start = await (await mutate(a.cookie, { id: 'initial', kind: 'import', days: [day(), day('2026-11-02', 'ride-2')] })).json()
  const before = journey()
  const corrected = { ...before, userCorrected: true, confidence: 'confirmed', note: '직접 수정' }
  assert.equal((await mutate(a.cookie, { id: 'edit-a', kind: 'journey', date: '2026-11-01', segmentId: before.id, before, journey: corrected })).status, 200)
  assert.equal((await mutate(b.cookie, { id: 'edit-b', kind: 'journey', date: '2026-11-01', segmentId: before.id, before, journey: { ...before, note: '오래된 기기' } })).status, 409)
  assert.equal((await mutate(b.cookie, { id: 'edit-independent', kind: 'journey', date: '2026-11-02', segmentId: 'ride-2', before: journey('ride-2'), journey: { ...journey('ride-2'), note: '다른 구간' } })).status, 200)
  assert.equal((await mutate(a.cookie, { id: 'stale-clear', kind: 'clear', revision: start.revision })).status, 409)
  assert.equal(f.store.snapshot().days.length, 2)
  await mutate(a.cookie, { id: 'reimport', kind: 'import', days: [day()] })
  assert.equal(f.store.snapshot().days[0].items[0].journey.note, '직접 수정')
  assert.equal((await mutate(a.cookie, { id: 'clear', kind: 'clear', revision: f.store.snapshot().revision })).status, 200)
  assert.equal(f.store.snapshot().days.length, 0)
  assert.equal(f.store.latestSource(), undefined)
})

test('server injects API credentials, caches route responses, and never returns flight tokens', async t => {
  let routeCalls = 0
  let tokenCalls = 0
  const f = await fixture(t, async (target, options) => {
    const url = new URL(target)
    if (url.hostname === 'apis.data.go.kr') {
      routeCalls++
      assert.equal(url.searchParams.get('serviceKey'), 'test-tago-secret')
      return new Response(JSON.stringify({ response: { header: { resultCode: '00' }, body: { totalCount: 1, items: { item: { routeid: 'sample' } } } } }))
    }
    tokenCalls++
    assert.equal(options.body.get('client_secret'), 'test-opensky-secret')
    return new Response(JSON.stringify({ access_token: 'secret-access-token', expires_in: 1800 }))
  })
  const { cookie } = await f.login()
  const path = '/api/tago/BusRouteInfoInqireService/getRouteNoList?cityCode=26&numOfRows=5'
  assert.equal((await f.request(path, { cookie })).status, 200)
  assert.equal((await f.request(path, { cookie })).status, 200)
  assert.equal(routeCalls, 1)
  assert.equal((await f.request(`${path}&serviceKey=override`, { cookie })).status, 400)
  assert.equal((await f.request('/api/tago/UnapprovedService/getRouteNoList', { cookie })).status, 404)
  for (let index = 0; index < 2; index++) {
    const result = await f.request('/api/providers/opensky/check', { cookie, method: 'POST', body: {} })
    assert.equal(result.status, 200)
    assert(!(await result.text()).includes('secret-access-token'))
  }
  assert.equal(tokenCalls, 1)
})

test('invalid imports roll back and demo records never replace real imports', async t => {
  const f = await fixture(t)
  f.store.mutate({ id: 'actual', kind: 'import', days: [day()] })
  const initial = f.store.snapshot()
  assert.throws(() => f.store.mutate({ id: 'stale-reprocess', kind: 'import', expectedRevision: initial.revision - 1, days: [day()] }), error => error.status === 409)
  assert.deepEqual(f.store.snapshot(), initial)
  assert.throws(() => f.store.mutate({ id: 'invalid', kind: 'import', days: [{ date: 'invalid' }] }))
  assert.deepEqual(f.store.snapshot(), initial)
  const result = f.store.mutate({ id: 'demo', kind: 'demo', days: [{ ...day(), title: '시연' }, day('2026-11-03', 'demo-ride')] })
  assert.equal(result.days.length, 2)
  assert.equal(result.days[0].title, '이동 기록')
  assert.equal(result.keptCount, 1)
})

test('Codex batch endpoint is private, groups rides and returns cached results without inference', async t => {
  let calls=0
  const f=await fixture(t,undefined,{config:{codex:{}},runModel:async options=>{
    calls++
    const input=JSON.parse(options.prompt.slice(options.prompt.indexOf('자료: ')+'자료: '.length))
    return {reviews:input.tasks.map(task=>({taskId:task.taskId,candidateIndex:0,confidence:'medium',reason:'제공된 후보의 거리와 시각이 부합합니다.'}))}
  }})
  const days=[day(),day('2026-11-02','ride-2')]
  f.store.mutate({id:'seed-rides',kind:'import',days})
  const candidate={routeId:'route',routeNumber:'5004',region:'26',direction:'출발 → 도착',boardingStop:'출발',alightingStop:'도착',stopCount:4,score:80,boardingDistanceMeters:10,alightingDistanceMeters:10,routeDistanceMeters:5000,outsideServiceHours:false,gps:{count:2,medianDeviationMeters:30,within200mPercent:100}}
  const body={tasks:days.map(d=>({date:d.date,journeyId:d.items[0].journey.id,before:d.items[0].journey,candidates:[candidate]}))}
  assert.equal((await f.request('/api/bus-routes/review',{method:'POST',body})).status,401)
  const {cookie}=await f.login()
  assert.equal((await f.request('/api/bus-routes/review',{method:'POST',cookie,body,origin:'https://elsewhere.test'})).status,403)
  const check=await f.request('/api/providers/codex/check',{method:'POST',cookie,body:{}})
  assert.equal((await check.json()).ready,true);assert.equal(calls,0)
  const initial=f.store.snapshot()
  const response=await f.request('/api/bus-routes/review',{method:'POST',cookie,body})
  assert.equal(response.status,200)
  const first=await response.json();assert.equal(first.reviews.length,2);assert.equal(first.modelCalls,1)
  const again=await f.request('/api/bus-routes/review',{method:'POST',cookie,body})
  assert.equal((await again.json()).modelCalls,0);assert.equal(calls,1)
  assert.deepEqual(f.store.snapshot(),initial)
})

test('bulk journey saves are atomic, preserve concurrent independent edits and remain idempotent',async t=>{
  const f=await fixture(t)
  const originals=[day('2026-11-01','a'),day('2026-11-02','b'),day('2026-11-03','c')]
  f.store.mutate({id:'bulk-seed',kind:'import',days:originals})
  const change=(d,note)=>({date:d.date,segmentId:d.items[0].journey.id,before:d.items[0].journey,journey:{...d.items[0].journey,note}})
  const a=change(originals[0],'검토 A'),b=change(originals[1],'검토 B'),c=change(originals[2],'다른 기기 수정')
  const initial=f.store.snapshot()
  assert.throws(()=>f.store.mutate({id:'stale-bulk',kind:'journeys',changes:[a,{...b,before:{...b.before,note:'stale'}}]}),e=>e.status===409)
  assert.deepEqual(f.store.snapshot(),initial)
  assert.throws(()=>f.store.mutate({id:'duplicate-bulk',kind:'journeys',changes:[a,a]}),e=>e.status===400)
  f.store.mutate({id:'other-device',kind:'journey',...c})
  const operation={id:'bulk-ok',kind:'journeys',changes:[a,b]}
  const result=f.store.mutate(operation)
  assert.equal(result.days[2].items[0].journey.note,'다른 기기 수정')
  assert.equal(result.days[0].items[0].journey.note,'검토 A')
  assert.equal(result.revision,initial.revision+2)
  assert.equal(f.store.mutate(operation).revision,result.revision)
})

test('rail endpoint computes its own candidates, requires origin and saves only on an explicit bulk edit', async t => {
  let calls = 0
  const f = await fixture(t, undefined, { config: { codex: {} }, runModel: async ({ prompt }) => {
    calls++
    const { tasks } = JSON.parse(prompt.slice(prompt.indexOf('자료: ') + 4))
    assert.equal(tasks[0].kind, 'rail'); assert.match(tasks[0].candidates[0].lineName, /부산 1호선/)
    return { reviews: tasks.map(task => ({ taskId: task.taskId, candidateIndex: 0, confidence: 'medium', reason: '양 끝 역이 부산 1호선에 속합니다.' })) }
  } })
  const d = day(), j = { ...d.items[0].journey, mode: 'subway', coordinates: [[129.095,35.284],[129.059,35.158]] }
  d.items[0].journey = j
  f.store.mutate({ id: 'rail-seed', kind: 'import', days: [d] })
  const { cookie } = await f.login(), before = f.store.snapshot()
  const body = { tasks: [{ date: d.date, journeyId: j.id, before: j }], kind: 'bus' }
  assert.equal((await f.request('/api/rail-routes/review', { cookie, method: 'POST', body, origin: null })).status, 403)
  const response = await f.request('/api/rail-routes/review', { cookie, method: 'POST', body })
  assert.equal(response.status, 200)
  const result = await response.json(); assert.equal(result.modelCalls, 1); assert.equal(calls, 1)
  assert(result.reviews[0].candidates.length); assert.deepEqual(f.store.snapshot(), before)
})

test('the revision endpoint is private, small and follows every saved change', async t => {
  const f = await fixture(t)
  const { cookie } = await f.login()
  const read = async () => (await (await f.request('/api/timeline/revision', { cookie })).json())
  const first = await read()
  assert.deepEqual(Object.keys(first), ['revision'])
  f.store.mutate({ id: 'rev-seed', kind: 'import', days: [day()] })
  assert.equal((await read()).revision, first.revision + 1)
})

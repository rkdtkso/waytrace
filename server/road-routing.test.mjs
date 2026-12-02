import test from 'node:test'
import assert from 'node:assert/strict'
import { TimelineStore } from './store.mjs'
import { createRoadRouter } from './road-routing.mjs'

const points = [[129.33, 35.54], [129.3304, 35.5404]]
const geometry = [points[0], [129.3301, 35.5403], points[1]]
const payload = () => ({ code: 'Ok', routes: [{ distance: 90, geometry: { type: 'LineString', coordinates: geometry } }], waypoints: [{ distance: 2 }, { distance: 3 }] })
function fixture(t, fetchImpl) {
  const store = new TimelineStore(':memory:')
  t.after(() => store.close())
  return { store, route: createRoadRouter({ store, fetchImpl, origin: 'https://waytrace.example', intervalMs: 0 }) }
}

test('uses distinct foot/car services, coalesces requests and persists a shared cache', async t => {
  const calls = []
  const f = fixture(t, async (url, options) => { calls.push({url,options}); return Response.json(payload()) })
  const body = { mode: 'walk', coordinates: points }
  const [a, b] = await Promise.all([f.route(body), f.route(body)])
  assert.deepEqual(a, { source: 'road', paths: [geometry] })
  assert.deepEqual(a, b)
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /routed-foot\/route\/v1\/driving/)
  assert.match(calls[0].options.headers['User-Agent'], /Waytrace/)
  await f.route(body)
  assert.equal(calls.length, 1)
  await f.route({ ...body, mode: 'bus' })
  assert.match(calls[1].url, /routed-car\/route\/v1\/driving/)
  assert.equal(f.store.snapshot().days.length, 0)
})

test('refuses rail, invalid coordinates and oversized requests before upstream access', async t => {
  const f = fixture(t, () => { throw new Error('must not fetch') })
  for (const body of [{ mode: 'train', coordinates: points }, { mode: 'subway', coordinates: points }, { mode: 'walk', coordinates: [[190, 91], points[0]] }, { mode: 'car', coordinates: Array(81).fill(points[0]) }]) {
    await assert.rejects(f.route(body), error => error.status === 400)
  }
})

test('missing routes, excessive road snapping and implausible detours return no line', async t => {
  for (const change of [p => { p.code = 'NoRoute'; delete p.routes }, p => { p.waypoints[0].distance = 1000 }, p => { p.routes[0].distance = 30000 }]) {
    const p = payload(); change(p)
    const f = fixture(t, async () => Response.json(p))
    assert.deepEqual(await f.route({ mode: 'walk', coordinates: points }), { source: 'unavailable', paths: [] })
  }
})

test('upstream failure never fabricates a route or caches a false success', async t => {
  const f = fixture(t, async () => new Response('unavailable', { status: 503 }))
  await assert.rejects(f.route({ mode: 'car', coordinates: points }), error => error.status === 502)
  assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM api_cache').get().n, 0)
})

test('walking time comes from the foot service, is kept, and is null where no way exists', async t => {
  const calls = []
  const f = fixture(t, async url => { calls.push(url); return Response.json({ ...payload(), routes: [{ distance: 90, duration: 71.4, geometry: { type: 'LineString', coordinates: geometry } }] }) })
  assert.equal(await f.route.walkingSeconds(points), 71)
  assert.equal(await f.route.walkingSeconds(points), 71)
  assert.equal(calls.length, 1); assert.match(calls[0], /routed-foot\//)
  await assert.rejects(f.route.walkingSeconds([points[0]]), { status: 400 })
  const none = fixture(t, async () => Response.json({ code: 'NoRoute', routes: [], waypoints: [{ distance: 1 }, { distance: 1 }] }))
  assert.equal(await none.route.walkingSeconds(points), null)
  const far = fixture(t, async () => Response.json({ ...payload(), waypoints: [{ distance: 2 }, { distance: 900 }], routes: [{ distance: 90, duration: 70, geometry: { type: 'LineString', coordinates: geometry } }] }))
  assert.equal(await far.route.walkingSeconds(points), null)
})

test('driving time comes from the car service and is kept apart from the walking time', async t => {
  const calls = []
  const f = fixture(t, async url => { calls.push(url); return Response.json({ ...payload(), routes: [{ distance: 90, duration: 301.2, geometry: { type: 'LineString', coordinates: geometry } }] }) })
  assert.equal(await f.route.drivingSeconds(points), 301)
  assert.equal(await f.route.drivingSeconds(points), 301)
  assert.equal(calls.length, 1); assert.match(calls[0], /routed-car\//)
  assert.equal(await f.route.walkingSeconds(points), 301)
  assert.equal(calls.length, 2); assert.match(calls[1], /routed-foot\//)
})

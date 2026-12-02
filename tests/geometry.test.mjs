import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const built = await build({ stdin: { contents: "export * from './src/data/googleTimelineParser'; export * from './src/data/journeyGeometry'; export * from './src/data/busRouteReview'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false })
const { parseTimelineText, journeyPaths, recordedGeometry, needsRoadGeometry, roadWaypoints, reviewCandidate, applyReviewedBusEstimate } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`)
const point = 'geo:35.540000,129.330000', middle = 'geo:35.540200,129.330200', end = 'geo:35.540400,129.330400'
const activity = (overrides = {}) => ({ startTime: '2026-11-01T10:00:00+09:00', endTime: '2026-11-01T10:10:00+09:00', activity: { start: point, end, distanceMeters: '1100', topCandidate: { type: 'in bus' } }, ...overrides })
const parse = records => parseTimelineText(JSON.stringify(records), 'test.json').parsedDays
const rides = days => days.flatMap(day => day.items.flatMap(item => item.kind === 'journey' ? [item.journey] : []))

test('joins separate timestamped path records to activities without duplicate unknown rides', () => {
  const days = parse([activity(), { startTime: '2026-11-01T10:00:00+09:00', endTime: '2026-11-01T12:00:00+09:00', timelinePath: [
    { point: middle, durationMinutesOffsetFromStartTime: '4' },
    { point, durationMinutesOffsetFromStartTime: '1' },
    { point: end, durationMinutesOffsetFromStartTime: '9' },
  ] }])
  const [ride] = rides(days)
  assert.equal(rides(days).length, 1)
  assert.equal(ride.id, 'imp-j-0')
  assert.equal(ride.distanceKm, 1.1)
  assert(ride.coordinates.length >= 3)
  assert(ride.coordinates.some(p => p[0] === 129.3302))
  assert.equal(ride.geometry.source, 'recorded')
})

test('matches UTC instants across midnight and preserves the source local trip date', () => {
  const a = activity({ startTime: '2026-11-01T23:58:00+09:00', endTime: '2026-11-02T00:05:00+09:00' })
  const days = parse({ semanticSegments: [a, { startTime: '2026-11-01T23:00:00+09:00', endTime: '2026-11-02T01:00:00+09:00', timelinePath: [
    { point: middle, time: '2026-11-01T15:00:00Z' }, { point: 'invalid', time: 'invalid' },
  ] }] })
  assert.equal(days[0].date, '2026-11-01')
  assert.equal(rides(days)[0].coordinates.length, 3)
  assert.equal(rides(days)[0].endTime, '00:05')
})

test('endpoint-only imports retain locations but supply no display line', () => {
  const [ride] = rides(parse([activity()]))
  assert.equal(ride.coordinates.length, 2)
  assert.deepEqual(journeyPaths(ride), [])
  assert(needsRoadGeometry(ride))
  assert(!needsRoadGeometry({ ...ride, mode: 'train' }))
  assert(!needsRoadGeometry({ ...ride, mode: 'subway' }))
  assert(!needsRoadGeometry({ ...ride, mode: 'flight' }))
  assert.deepEqual(journeyPaths({ ...ride, geometry: undefined }), [])
})

test('splits recording gaps and impossible jumps rather than drawing connecting lines', () => {
  const geometry = recordedGeometry([
    { time: 0, point: [129.33, 35.54] }, { time: 60000, point: [129.3301, 35.5401] },
    { time: 3600000, point: [129.34, 35.55] }, { time: 3660000, point: [129.3401, 35.5501] },
    { time: 3661000, point: [128, 37] },
  ], 'walk')
  assert.equal(geometry.paths.length, 2)
  assert.equal(geometry.paths[0].length, 2)
  assert.equal(geometry.paths[1].length, 2)
})

test('sparse fixes of one ride stay joined, while hours of silence and impossible leaps still split', () => {
  const subway = recordedGeometry([
    { time: 0, point: [126.97, 37.55] }, { time: 7 * 60000, point: [127.0, 37.58] }, { time: 17 * 60000, point: [127.03, 37.61] },
  ], 'subway')
  assert.equal(subway.paths.length, 1)
  assert.equal(subway.paths[0].length, 3)
  const bus = recordedGeometry([{ time: 0, point: [126.97, 37.55] }, { time: 12 * 60000, point: [127.0, 37.58] }], 'bus')
  assert.equal(bus.paths.length, 1)
  const silent = recordedGeometry([{ time: 0, point: [126.97, 37.55] }, { time: 5 * 3600000, point: [126.98, 37.56] }], 'bus')
  assert.equal(silent.paths.length, 0)
  const leap = recordedGeometry([{ time: 0, point: [126.97, 37.55] }, { time: 60000, point: [128, 37] }], 'car')
  assert.equal(leap.paths.length, 0)
})

test('unclaimed GPS during a visit never creates a phantom journey', () => {
  const days = parse([{ startTime: '2026-11-01T10:00:00+09:00', endTime: '2026-11-01T11:00:00+09:00', visit: { topCandidate: { semanticType: 'HOME', placeLocation: point } } },
    { startTime: '2026-11-01T10:00:00+09:00', endTime: '2026-11-01T12:00:00+09:00', timelinePath: [ { point, durationMinutesOffsetFromStartTime: '1' }, { point: 'geo:35.542,129.332', durationMinutesOffsetFromStartTime: '2' } ] }])
  assert.equal(rides(days).length, 0)
  assert.equal(days[0].items[0].kind, 'stay')
})

test('Takeout imports keep intermediate waypoints instead of reducing to endpoints', () => {
  const [ride] = rides(parse({ timelineObjects: [{ activitySegment: {
    startLocation: { latitudeE7: 355400000, longitudeE7: 1293300000 }, endLocation: { latitudeE7: 355404000, longitudeE7: 1293304000 },
    duration: { startTimestamp: '2026-11-01T10:00:00+09:00', endTimestamp: '2026-11-01T10:10:00+09:00' }, activityType: 'WALKING',
    waypointPath: { waypoints: [{ latE7: 355402000, lngE7: 1293302000 }] },
  } }] }))
  assert.equal(ride.coordinates.length, 3)
  assert.equal(journeyPaths(ride).length, 1)
})

test('keeps a date whose GPS fixes all belong to an overnight visit', () => {
  const days = parse([{ startTime: '2026-11-01T22:00:00+09:00', endTime: '2026-11-03T10:00:00+09:00', visit: { topCandidate: { semanticType: 'HOME', placeLocation: point } } },
    { startTime: '2026-11-02T00:00:00+09:00', endTime: '2026-11-02T02:00:00+09:00', timelinePath: [{ point, durationMinutesOffsetFromStartTime: '2' }] }])
  assert.equal(days.length, 2)
  assert.equal(days[1].date, '2026-11-02')
  assert.equal(days[1].items.length, 0)
})

test('UTC-only path records use the viewer timezone instead of the literal UTC date', t => {
  const previous = process.env.TZ
  process.env.TZ = 'Asia/Seoul'
  t.after(() => { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous })
  const days = parse([{ startTime: '2026-11-01T22:00:00Z', endTime: '2026-11-02T00:00:00Z', timelinePath: [
    { point, durationMinutesOffsetFromStartTime: '1' }, { point: 'geo:35.542,129.332', durationMinutesOffsetFromStartTime: '3' },
  ] }])
  assert.equal(days[0].date, '2026-11-02')
  assert.equal(rides(days)[0].startTime, '07:01')
})

test('bus stop links require routing; verified road geometry can be displayed', () => {
  const [ride] = rides(parse([activity()]))
  const bus = { ...ride, bus: {}, geometry: { source: 'stops', paths: [] } }
  assert.deepEqual(journeyPaths(bus), [])
  assert(needsRoadGeometry(bus))
  const routed = { ...ride, geometry: { source: 'road', paths: [ride.coordinates] } }
  assert.equal(journeyPaths(routed).length, 1)
  assert(!needsRoadGeometry(routed))
})

test('routing preserves waypoint order and both endpoints when bounding request size', () => {
  const [ride] = rides(parse([activity()]))
  ride.coordinates = Array.from({ length: 200 }, (_, i) => [129 + i / 10000, 35.5])
  const points = roadWaypoints(ride)
  assert.equal(points.length, 80)
  assert.deepEqual(points[0], ride.coordinates[0])
  assert.deepEqual(points.at(-1), ride.coordinates.at(-1))
})

test('AI choices stay within the supplied candidates and keep GPS evidence after route selection',()=>{
  const [ride]=rides(parse([activity()]))
  ride.geometry={source:'recorded',paths:[[ride.coordinates[0],[129.3302,35.5402],ride.coordinates[1]]]}
  const stop=(id,coordinate)=>({nodeId:id,name:id,coordinate,order:0})
  const makeCandidate=(id)=>({route:{routeId:id,routeNo:id,routeType:'시내버스',cityCode:'26',startName:'출발',endName:'도착',firstDepartureMinutes:null,lastDepartureMinutes:null},boardingStop:stop('start',ride.coordinates[0]),alightingStop:stop('end',ride.coordinates[1]),stopsBetween:[stop('start',ride.coordinates[0]),stop('end',ride.coordinates[1])],boardingDistanceMeters:5,alightingDistanceMeters:5,isOutsideServiceHours:false,score:80})
  const candidates=[makeCandidate('1'),makeCandidate('2')]
  const review={provider:'codex',model:'fixture',candidateIndex:1,confidence:'medium',reason:'중간 위치 기록이 두 번째 후보를 지지합니다.',reviewedAt:'2026-11-01',batchId:'fixture'}
  const chosen=applyReviewedBusEstimate(ride,candidates,review)
  assert.equal(chosen.bus.routeNumber,'2');assert.equal(chosen.confidence,'estimated')
  assert.deepEqual(chosen.bus.gpsTrace,ride.coordinates);assert.deepEqual(journeyPaths(chosen),ride.geometry.paths)
  const uncertain=applyReviewedBusEstimate(ride,candidates,{...review,candidateIndex:null,confidence:'low'})
  assert(!uncertain.bus);assert.deepEqual(uncertain.coordinates,ride.coordinates)
  const rechecked=applyReviewedBusEstimate(chosen,candidates,{...review,candidateIndex:null,confidence:'low'})
  assert(!rechecked.bus);assert.deepEqual(rechecked.coordinates,ride.coordinates);assert.deepEqual(rechecked.geometry,ride.geometry)
  assert.throws(()=>applyReviewedBusEstimate(ride,candidates,{...review,candidateIndex:4}))
  const facts=reviewCandidate(ride,candidates[0]);assert.equal(facts.gps.count,ride.coordinates.length);assert(facts.gps.medianDeviationMeters<10)
})

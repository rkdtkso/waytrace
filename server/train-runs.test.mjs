import test from 'node:test'
import assert from 'node:assert/strict'
import { applyTrainRuns, createTrainRunMatcher, railEndNames, ridesNeedingTrainRun, stationKey } from './train-runs.mjs'

const row = (trainNo, sn, name, arrival, departure, extra = {}) => ({ trn_no: trainNo, trn_run_sn: String(sn), stn_nm: name, mrnt_nm: '경부고속선', trn_arvl_dt: arrival ? `2026-10-11 ${arrival}:00.0` : null, trn_dptre_dt: departure ? `2026-10-11 ${departure}:00.0` : null, ...extra })
const RUNS = {
  '00334': [row('00334', 1, '부산', null, '13:38'), row('00334', 2, '울산', '13:59', '14:02'), row('00334', 3, '동대구', '14:27', '14:29'), row('00334', 4, '대전', '15:11', '15:12')],
  '00124': [row('00124', 2, '울산', '13:38', '13:40'), row('00124', 3, '동대구', '14:04', '14:06')],
  '00336': [row('00336', 2, '울산', '14:03', '14:05'), row('00336', 3, '동대구', '14:28', '14:30')],
}
const gatewayFor = runs => ({
  ask: async (_provider, _operation, params) => {
    const trainNo = params['cond[trn_no::EQ]']
    const station = params['cond[stn_nm::EQ]']
    const rows = trainNo ? runs[trainNo] ?? [] : Object.values(runs).flat().filter(item => item.stn_nm === station)
    return { response: { header: { resultCode: '0' }, body: { items: { item: rows }, totalCount: rows.length } } }
  },
})
const ride = (extra = {}) => ({ id: 'r1', mode: 'train', startTime: '14:02', endTime: '14:31', durationMinutes: 29, distanceKm: 58.7, originName: '울산역', destinationName: '동대구역', coordinates: [[129.1386, 35.5514], [128.629, 35.879]], confidence: 'unconfirmed', ...extra })
const when = new Date('2026-11-26T00:00:00Z')

test('station names are compared the way a rider says them', () => {
  assert.deepEqual(['울산(통도사)', 'S수서', '울산역', '서울 역'].map(stationKey), ['울산', '수서', '울산', '서울'])
  assert.deepEqual(railEndNames(ride()), ['울산역', '동대구역'])
  assert.deepEqual(railEndNames(ride({ transit: { legs: [{ from: { name: '수서' }, to: { name: '부산' } }] } })), ['수서', '부산'])
})

test('the one train that left and arrived at the recorded times is chosen with its stops and times', async () => {
  const matcher = createTrainRunMatcher({ gateway: gatewayFor({ '00334': RUNS['00334'], '00124': RUNS['00124'] }), now: () => when })
  const run = await matcher.match('2026-10-11', ride())
  assert.deepEqual([run.trainNo, run.family, run.mainLine, run.boarding, run.alighting], ['334', 'KTX', '경부고속선', { name: '울산', time: '14:02' }, { name: '동대구', time: '14:27' }])
  assert.deepEqual(run.stops.map(stop => stop.name), ['울산', '동대구'])
  assert.deepEqual([run.stops[0].departureTime, run.stops[0].arrivalTime, run.stops[1].arrivalTime, run.stops[1].departureTime], ['14:02', undefined, '14:27', undefined])
  assert(run.stops.every(stop => Array.isArray(stop.coordinate)))
})

test('two trains that fit about equally leave the ride unmatched and a train at another time is ignored', async () => {
  const twoTrains = createTrainRunMatcher({ gateway: gatewayFor({ '00334': RUNS['00334'], '00336': RUNS['00336'] }) })
  assert.equal(await twoTrains.match('2026-10-11', ride()), null)
  const wrongTime = createTrainRunMatcher({ gateway: gatewayFor({ '00124': RUNS['00124'] }) })
  assert.equal(await wrongTime.match('2026-10-11', ride()), null)
  const late = createTrainRunMatcher({ gateway: gatewayFor({ '00334': RUNS['00334'] }) })
  assert.equal(await late.match('2026-10-11', ride({ endTime: '15:10' })), null)
})

test('only recent rail rides inside Korea without a match are asked about and a match is added once', () => {
  const day = (date, journeys) => ({ date, items: journeys.map(journey => ({ kind: 'journey', journey })) })
  const days = [
    day('2026-10-11', [ride(), ride({ id: 'done', trainRun: { trainNo: '1' } }), ride({ id: 'edited', userCorrected: true }), ride({ id: 'bus', mode: 'bus' })]),
    day('2025-02-19', [ride({ id: 'old' })]),
    day('2026-02-10', [ride({ id: 'japan', coordinates: [[139.3, 35.4], [139.7, 35.6]] })]),
  ]
  assert.deepEqual(ridesNeedingTrainRun(days).map(entry => entry.journey.id), ['r1'])
  const run = { trainNo: '334' }
  const { days: next, changed } = applyTrainRuns(days, new Map([['2026-10-11/r1', run], ['2026-10-11/edited', run], ['2026-10-11/done', run]]))
  assert.equal(changed, 1)
  assert.equal(next[0].items[0].journey.trainRun, run); assert.equal(next[0].items[2].journey.trainRun, undefined); assert.equal(next[0].items[1].journey.trainRun.trainNo, '1')
})

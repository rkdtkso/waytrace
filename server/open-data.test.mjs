import test from 'node:test'
import assert from 'node:assert/strict'
import { TimelineStore } from './store.mjs'
import { createOpenDataGateway, rowsOf } from './open-data.mjs'

const reply = body => new Response(JSON.stringify(body))
const tagoReply = items => reply({ response: { header: { resultCode: '00' }, body: { items: { item: items }, totalCount: items.length } } })

function gatewayWith(handler) {
  const calls = []
  const store = new TimelineStore(':memory:')
  const gateway = createOpenDataGateway({ store, key: 'secret-key', fetchImpl: async target => { calls.push(new URL(target)); return handler(new URL(target)) } })
  return { gateway, calls, store }
}

test('the key and the reply format are added by the server and every question is answered from the cache the second time', async () => {
  const { gateway, calls } = gatewayWith(() => tagoReply([{ nodename: '서울' }]))
  const params = { cityCode: '11', numOfRows: '60', _type: 'xml' }
  assert.deepEqual(rowsOf(await gateway.ask('tago', 'TrainInfo/GetCtyAcctoTrainSttnList', params)), [{ nodename: '서울' }])
  await gateway.ask('tago', 'TrainInfo/GetCtyAcctoTrainSttnList', params)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].searchParams.get('serviceKey'), 'secret-key')
  assert.equal(calls[0].searchParams.get('_type'), 'json')
  assert.equal(calls[0].pathname, '/1613000/TrainInfo/GetCtyAcctoTrainSttnList')
})

test('each provider is asked in its own way and a single row is still a list', async () => {
  const { gateway, calls } = gatewayWith(url => url.pathname.startsWith('/B551457')
    ? reply({ response: { header: { resultCode: '0' }, body: { items: { item: { trn_no: '00334' } } } } })
    : reply({ Response: { header: { resultCode: '200' }, body: { items: { item: [{ rte_no: '5004' }] } } } }))
  const run = await gateway.ask('korail', 'travelerTrainRunInfo2', { 'cond[run_ymd::EQ]': '20261011', pageNo: '1', numOfRows: '10' })
  assert.deepEqual(rowsOf(run), [{ trn_no: '00334' }])
  assert.equal(calls[0].searchParams.get('returnType'), 'JSON')
  const dated = await gateway.ask('tagoDated', 'BusRoute/getBusRoute', { opr_ymd: '20250219', ctpv_cd: '31' })
  assert.deepEqual(rowsOf(dated), [{ rte_no: '5004' }])
  assert.equal(calls[1].searchParams.get('dataType'), 'JSON')
})

test('anything outside the list is refused before the portal is asked', async () => {
  const { gateway, calls } = gatewayWith(() => tagoReply([]))
  const refused = [
    ['tago', 'TrainInfo/DeleteEverything', {}],
    ['tago', 'TrainInfo/GetCtyCodeList', { serviceKey: 'other' }],
    ['tago', 'TrainInfo/GetCtyAcctoTrainSttnList', { cityCode: '11;drop' }],
    ['tago', 'TrainInfo/GetCtyAcctoTrainSttnList', { numOfRows: '100000' }],
    ['korail', 'travelerTrainRunInfo2', { 'cond[secret::EQ]': 'x' }],
    ['korail', 'travelerTrainRunInfo2', { 'cond[trn_no::EQ]': '<script>' }],
    ['korail', 'somethingElse', {}],
  ]
  for (const [provider, operation, params] of refused) await assert.rejects(gateway.ask(provider, operation, params), error => [400, 404].includes(error.status), operation)
  assert.equal(calls.length, 0)
})

test('a service without approval gives a clear error and a bad answer is not kept', async () => {
  let attempts = 0
  const { gateway } = gatewayWith(() => {
    attempts++
    return attempts === 1 ? reply({ OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: '30' } } }) : reply({ response: { header: { resultCode: '99' }, body: {} } })
  })
  await assert.rejects(gateway.ask('tago', 'SubwayInfo/GetKwrdFndSubwaySttnList', { subwayStationName: '서울' }), error => error.status === 502 && /승인/.test(error.message) && !error.message.includes('secret-key'))
  await gateway.ask('tago', 'SubwayInfo/GetKwrdFndSubwaySttnList', { subwayStationName: '서울' })
  await gateway.ask('tago', 'SubwayInfo/GetKwrdFndSubwaySttnList', { subwayStationName: '서울' })
  assert.equal(attempts, 3)
})

test('identical questions asked together share one request and live positions are kept for seconds only', async () => {
  let calls = 0
  const { gateway, store } = gatewayWith(async () => { calls++; await new Promise(resolve => setTimeout(resolve, 20)); return tagoReply([{ vehicleno: '울산71자1722' }]) })
  const [first, second] = await Promise.all([1, 2].map(() => gateway.ask('tago', 'BusLcInfoInqireService/getRouteAcctoBusLcList', { cityCode: '26', routeId: 'USB196000439' })))
  assert.deepEqual(first, second); assert.equal(calls, 1)
  const kept = store.db.prepare('SELECT expires_at FROM api_cache').get().expires_at
  assert(kept - Date.now() <= 15000)
})

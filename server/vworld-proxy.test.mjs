import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { createVworldSource } from './vworld.mjs'

const key = '00000000-0000-4000-8000-000000000001'
const config = proxyUrl => ({ origin: 'https://waytrace.test', vworld: { apiKey: key, proxyUrl, sourceAddress: '192.0.2.99', search: true, imagery: true } })

async function socksFixture(t, stall = false) {
  const sockets = new Set(), destinations = []
  let connected
  const connection = new Promise(resolve => { connected = resolve })
  const server = createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {})
    let phase = 0, buffer = Buffer.alloc(0)
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk])
      if (!phase && buffer.length >= 2 && buffer.length >= 2 + buffer[1]) {
        buffer = buffer.subarray(2 + buffer[1]); phase = 1
        socket.write(Buffer.from([5, 0]))
      }
      if (phase === 1 && buffer.length >= 5) {
        // Remote DNS must send the provider name, never its locally resolved IP.
        if (buffer[3] !== 3) { socket.destroy(); connected(); return }
        const length = buffer[4]
        if (buffer.length < 7 + length) return
        destinations.push({ host: buffer.toString('utf8', 5, 5 + length), port: buffer.readUInt16BE(5 + length) })
        phase = 2; connected()
        if (!stall) socket.end(Buffer.from([5, 4, 0, 1, 0, 0, 0, 0, 0, 0]))
      }
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)) })
  return { proxyUrl: `socks5h://127.0.0.1:${server.address().port}`, destinations, connection }
}

test('all provider services share the SOCKS transport and ignore a removed source interface', async t => {
  const calls = []
  const source = createVworldSource({ config: config('socks5h://127.0.0.1:1080'), downloadImpl: async (url, options) => {
    calls.push({ url, options })
    return { status: 200, headers: {}, body: url.pathname === '/req/search' ? Buffer.from('{"response":{"status":"OK","result":{"items":[]}}}') : Buffer.from('b3dm original bytes') }
  } })
  t.after(() => source.close())
  await source.get('TG9ENA/proxy-model.b3dm')
  await source.imagery(8, 218, 99)
  await source.search('서울역')
  assert.equal(calls.length, 3)
  assert(calls.every(call => call.options.localAddress === undefined))
  assert(calls.every(call => call.options.agent === calls[0].options.agent && call.options.agent.shouldLookup === false))
  assert(calls.every(call => call.options.origin === 'https://waytrace.test' && !call.options.signal.aborted))
  source.close()
  assert(calls.every(call => call.options.signal.aborted))
})

test('actual SOCKS negotiation uses remote DNS and a tunnel failure becomes a retryable error', async t => {
  const fixture = await socksFixture(t)
  const source = createVworldSource({ config: config(fixture.proxyUrl) })
  t.after(() => source.close())
  await assert.rejects(source.get('TG9ENA/proxy-model.b3dm'), error => error.status === 502 && !error.message.includes(key) && !error.message.includes(fixture.proxyUrl))
  assert.deepEqual(fixture.destinations, [{ host: 'cdn.vworld.kr', port: 443 }])
  // An upstream proxy failure must not become a missing-model result or a direct fallback.
  assert.equal(source.stats().cache.memoryBytes, 0)
})

test('closing a source rejects pending proxy negotiation and drains promptly', async t => {
  const fixture = await socksFixture(t, true)
  const source = createVworldSource({ config: config(fixture.proxyUrl) })
  t.after(() => source.close())
  const pending = source.get('TG9ENA/proxy-model.b3dm')
  const rejected = assert.rejects(pending, { status: 502 })
  await fixture.connection
  const started = Date.now()
  source.close()
  await rejected
  await source.drain()
  assert(Date.now() - started < 1000, 'Shutdown must not wait for the proxy connection timeout')
})

test('invalid proxy settings fail closed without leaking proxy credentials', () => {
  for (const url of ['http://user:fixture-secret@localhost:1080', 'socks5://localhost:1080', 'socks5h://localhost:1080/?secret=fixture-secret', 'invalid-fixture-secret']) {
    assert.throws(() => createVworldSource({ config: config(url) }), error => error.status === 503 && !error.message.includes('fixture-secret'))
  }
})

test('a full request deadline releases stalled SOCKS negotiation without closing the source', async t => {
  const fixture = await socksFixture(t, true)
  const source = createVworldSource({ config: config(fixture.proxyUrl), requestTimeoutMs: 150 })
  t.after(() => source.close())
  await assert.rejects(source.get('TG9ENA/stalled.b3dm'), error => {
    assert.equal(error.status, 502)
    assert.deepEqual(error.upstream, { provider: 'vworld', stage: 'deadline', code: 'ETIMEDOUT' })
    return true
  })
  await source.drain()
  assert.equal(source.stats().cache.pending, 0)
})

test('provider deadlines free slots and preserve safe HTTP and transport diagnostics', async t => {
  let stalledSignal
  const source = createVworldSource({ config: config('socks5h://127.0.0.1:1080'), requestTimeoutMs: 25, downloadImpl: async (url, { signal }) => {
    if (url.pathname.endsWith('stalled.b3dm')) { stalledSignal = signal; return new Promise(() => {}) }
    if (url.pathname.endsWith('http.b3dm')) return { status: 503, headers: {}, body: Buffer.alloc(0) }
    throw Object.assign(new Error('secret URL and credentials must stay private'), { code: 'ECONNRESET' })
  } })
  t.after(() => source.close())
  await assert.rejects(source.get('TG9ENA/stalled.b3dm'), error => error.upstream?.code === 'ETIMEDOUT')
  assert.equal(stalledSignal.aborted, true)
  await assert.rejects(source.get('TG9ENA/http.b3dm'), error => error.upstream?.status === 503 && error.status === 502)
  await assert.rejects(source.get('TG9ENA/reset.b3dm'), error => error.upstream?.code === 'ECONNRESET' && !error.message.includes('secret'))
  await source.drain()
})

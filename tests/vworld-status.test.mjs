import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const compiled = await build({ stdin: { contents: "export * from './src/components/map/vworldStatus'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false })
const { createVworldStatus, createVworldFetch, vworldIssue } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const airport = [128.929, 35.165, 128.946, 35.196], seoul = [126.99, 37.49, 127.01, 37.51]
const tile = bounds => ({ header: { boundingVolume: { region: bounds.map(n => n * Math.PI / 180).concat([0, 100]) } } })
const state = (health, overrides = {}) => health.state({ view: airport, zoom: 16, models: 0, settled: true, covered: true, ...overrides })

test('404/204 is absent data; HTTP/server/auth errors and decoder failures remain distinct', async () => {
  for (const [code, expected] of [[404, 'missing'], [204, 'missing'], [502, 'unavailable'], [429, 'unavailable'], [401, 'unauthorized'], [403, 'unauthorized'], [400, 'invalid']]) {
    let calls = 0
    const fetcher = createVworldFetch(new AbortController().signal, async () => { calls++; return new Response(null, { status: code }) }, async () => {})
    await assert.rejects(fetcher('/api/map/vworld/tiles/test.b3dm'), error => vworldIssue(error.message) === expected)
    assert.equal(calls, expected === 'unavailable' ? 2 : 1)
  }
  assert.equal(vworldIssue('Invalid b3dm header'), 'invalid')
  let calls = 0
  const invalid = createVworldFetch(new AbortController().signal, async () => { calls++; return Response.json({ error: 'provider file malformed', code: 'MODEL_INVALID' }, { status: 502 }) })
  await assert.rejects(invalid('/broken.b3dm'), error => vworldIssue(error.message) === 'invalid')
  assert.equal(calls, 1)
})

test('a temporary connection error retries once and returns the recovered bytes', async () => {
  let calls = 0
  const fetcher = createVworldFetch(new AbortController().signal, async (_url, options) => {
    assert.equal(options.credentials, 'same-origin')
    if (++calls === 1) throw new TypeError('Failed to fetch')
    return new Response('recovered model')
  }, async () => {})
  assert.equal(await (await fetcher('/model.b3dm')).text(), 'recovered model'); assert.equal(calls, 2)
  const controller = new AbortController(); controller.abort()
  let pauses = 0
  await assert.rejects(createVworldFetch(controller.signal, async () => { throw controller.signal.reason }, async () => { pauses++ })('/model.b3dm'), { name: 'AbortError' })
  assert.equal(pauses, 0)
})

test('out-of-view failures and previous city failures never stick to an uncovered airport', () => {
  const health = createVworldStatus(), remote = tile(seoul)
  health.failed(remote, 'waytrace3d:unavailable')
  assert.equal(state(health), 'empty')
  assert.equal(state(health, { covered: false, settled: false }), 'empty')
  assert.equal(state(health, { view: seoul }), 'unavailable')
  health.loaded(remote)
  assert.equal(state(health, { view: seoul }), 'empty')
})

test('empty, loading, visible models and genuine current-view errors are classified separately', () => {
  for (const [message, expected] of [['waytrace3d:missing', 'empty'], ['waytrace3d:unavailable', 'unavailable'], ['waytrace3d:unauthorized', 'unauthorized'], ['broken model', 'invalid']]) {
    const health = createVworldStatus()
    health.failed(tile(airport), message)
    assert.equal(state(health), expected)
    assert.equal(state(health, { models: 1 }), 'ready')
    assert.equal(state(health, { zoom: 9 }), 'zoom')
    assert.equal(state(health, { covered: false }), 'empty')
    if (expected !== 'unauthorized') assert.equal(state(health, { settled: false }), 'loading')
  }
  assert.equal(state(createVworldStatus(), { settled: false, covered: undefined }), 'loading')
})

test('only current-view retryable failures expire for retry; missing data and auth do not loop', () => {
  const health = createVworldStatus(), local = tile(airport), far = tile(seoul)
  health.failed(local, 'waytrace3d:unavailable', 0); health.failed(far, 'broken model', 0)
  health.failed(tile(airport), 'waytrace3d:missing', 0); health.failed(tile(airport), 'waytrace3d:unauthorized', 0)
  assert.deepEqual(health.retry(airport, 29000), [])
  assert.deepEqual(health.retry(airport, 30000), [local])
  assert.deepEqual(health.retry(airport, 60000), [])
  assert.deepEqual(health.retry(seoul, 60000), [far])
})

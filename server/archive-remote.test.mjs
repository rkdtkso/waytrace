import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createArchiveRemote, validateArchiveOptions, rcloneServeArgs } from './archive-remote.mjs'

const options = { enabled: true, remote: 'gdrive:Waytrace-map-cache-v1', httpOrigin: 'http://127.0.0.1:5208', directory: '/tmp/waytrace-archive', packBytes: 134217728, maxStagingBytes: 536870912, minFreeBytes: 16106127360 }
const md5 = '900150983cd24fb0d6963f7d28e17f72'

test('validates configuration, safe names, and read-only serve arguments', async () => {
  assert.equal(validateArchiveOptions(options).rclonePath, 'rclone')
  for (const remote of ['gdrive:', ':foo', 'gdrive:/foo', 'gdrive:foo/../x', 'gdrive:foo\n']) assert.throws(() => validateArchiveOptions({ ...options, remote }))
  for (const httpOrigin of ['http://example.com:5208', 'http://user@127.0.0.1:5208', 'http://127.0.0.1:5208/a', 'http://127.0.0.1:5208/?q=x', 'https://127.0.0.1:5208']) assert.throws(() => validateArchiveOptions({ ...options, httpOrigin }))
  assert.throws(() => validateArchiveOptions({ ...options, directory: path.resolve('server') }))
  assert.deepEqual(rcloneServeArgs(options), ['serve', 'http', options.remote, '--addr', '127.0.0.1:5208', '--read-only', '--vfs-cache-mode', 'off', '--buffer-size', '1M', '--dir-cache-time', '5s'])
  for (const packBytes of [1024 * 1024 - 1, 512 * 1024 * 1024 + 1]) assert.throws(() => validateArchiveOptions({ ...options, packBytes, maxStagingBytes: 1024 ** 3 }))
  assert.doesNotThrow(() => validateArchiveOptions({ ...options, packBytes: 1024 ** 2, maxStagingBytes: 66 * 1024 ** 2 }))
  assert.throws(() => validateArchiveOptions({ ...options, maxStagingBytes: options.packBytes + 65 * 1024 ** 2 - 1 }))
  const remote = createArchiveRemote(options)
  for (const name of ['/packs/a.pack', 'packs/../x.pack', 'packs/x.pack?x', 'packs/a/b.pack', 'other/a.pack']) await assert.rejects(remote.readRange(name, 0, 1))
  for (const [offset, length] of [[-1, 1], [0, 0], [0, 65 * 1024 * 1024 + 1], [Number.MAX_SAFE_INTEGER, 2]]) await assert.rejects(remote.readRange('packs/a.pack', offset, length))
})

test('downloads bounded manifests and rejects invalid responses and names', async () => {
  let response = () => new Response('{"ok":true}', { status: 200 })
  const remote = createArchiveRemote(options, { fetchImpl: async () => response() })
  assert.equal((await remote.downloadManifest('manifests/a.json')).toString(), '{"ok":true}')
  await assert.rejects(remote.downloadManifest('packs/a.pack'))
  await assert.rejects(remote.downloadManifest('manifests/../a.json'))
  for (response of [() => new Response('x', { status: 206 }), () => new Response('x', { headers: { 'content-length': String(4 * 1024 ** 2 + 1) } }), () => new Response(Buffer.alloc(4 * 1024 ** 2 + 1))]) await assert.rejects(remote.downloadManifest('manifests/a.json'), /manifest download failed/)
  const controller = new AbortController(); controller.abort()
  await assert.rejects(remote.downloadManifest('manifests/a.json', { signal: controller.signal }), { name: 'AbortError' })
})

test('executes bounded immutable uploads and verifies size and MD5', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'archive-test-')); t.after(() => rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'a.pack'); await writeFile(file, 'abc')
  const calls = []; let metadata = { Size: 3, Hashes: { MD5: md5 } }; let fail = false
  const execFileImpl = (program, args, opts, cb) => {
    calls.push({ program, args, opts })
    if (fail) return cb(new Error('secret stderr token'), '', 'secret stderr token')
    cb(null, args[0] === 'lsjson' ? JSON.stringify(metadata) : '', '')
  }
  const remote = createArchiveRemote(options, { execFileImpl })
  await remote.ensure()
  assert.deepEqual(calls.slice(0, 2).map(c => c.args), [['mkdir', `${options.remote}/packs`], ['mkdir', `${options.remote}/manifests`]])
  assert.deepEqual(await remote.upload(file, 'packs/a.pack'), { size: 3, md5 })
  metadata={Size:3,Hashes:{md5}}
  assert.deepEqual(await remote.upload(file, 'packs/a.pack'), { size: 3, md5 })
  assert.deepEqual(calls[2].args, ['copyto', file, `${options.remote}/packs/a.pack`, '--immutable', '--checksum', '--retries', '3', '--low-level-retries', '3'])
  assert.equal(calls[2].opts.maxBuffer, 1024 * 1024); assert.ok(calls[2].opts.timeout > 0)
  for (metadata of [{ Size: 4, Hashes: { MD5: md5 } }, { Size: 3, Hashes: { MD5: 'bad' } }, { Size: 3 }]) await assert.rejects(remote.upload(file, 'packs/a.pack'), /verification failed/)
  fail = true
  await assert.rejects(remote.upload(file, 'packs/a.pack'), error => !error.message.includes('secret'))
  const controller = new AbortController(); controller.abort()
  await assert.rejects(remote.upload(file, 'packs/a.pack', { signal: controller.signal }), { name: 'AbortError' })
})

test('range reads enforce partial response and bound response bodies', async t => {
  let mode = 'ok'; let current = 0; let maximum = 0
  const server = createServer((req, res) => {
    current++; maximum = Math.max(maximum, current)
    res.on('close', () => { current-- })
    assert.equal(req.url, '/packs/a.pack'); assert.equal(req.headers.range, 'bytes=1-2')
    if (mode === 'status') { res.writeHead(200); return res.end('bc') }
    res.writeHead(206, { 'Content-Range': mode === 'range' ? 'bytes 0-1/3' : 'bytes 1-2/3' })
    setTimeout(() => res.end(mode === 'short' ? 'b' : mode === 'long' ? 'bcd' : 'bc'), 30)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close())
  const remote = createArchiveRemote({ ...options, httpOrigin: `http://127.0.0.1:${server.address().port}` })
  assert.equal((await remote.readRange('packs/a.pack', 1, 2)).toString(), 'bc')
  await Promise.all(Array.from({ length: 5 }, () => remote.readRange('packs/a.pack', 1, 2)))
  assert.ok(maximum <= 2)
  for (mode of ['status', 'range', 'short', 'long']) await assert.rejects(remote.readRange('packs/a.pack', 1, 2), /range read failed/)
  const controller = new AbortController(); controller.abort()
  await assert.rejects(remote.readRange('packs/a.pack', 1, 2, { signal: controller.signal }), { name: 'AbortError' })
})

test('aborting a queued range read does not start another request', async () => {
  let calls = 0; const releases = []
  const fetchImpl = () => { calls++; return new Promise(resolve => releases.push(() => resolve(new Response('x', { status: 206, headers: { 'Content-Range': 'bytes 0-0/1' } })))) }
  const remote = createArchiveRemote(options, { fetchImpl })
  const first = remote.readRange('packs/a.pack', 0, 1)
  const second = remote.readRange('packs/a.pack', 0, 1)
  await new Promise(resolve => setImmediate(resolve))
  const controller = new AbortController()
  const queued = remote.readRange('packs/a.pack', 0, 1, { signal: controller.signal })
  controller.abort()
  await assert.rejects(queued, { name: 'AbortError' })
  assert.equal(calls, 2)
  releases.forEach(release => release())
  await Promise.all([first, second])
})

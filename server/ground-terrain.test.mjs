import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGroundTerrain } from './ground-terrain.mjs'

const image = Buffer.from('original terrain pixels')
const korea = { z: 12, x: 3493, y: 1587 }
async function manifest(t) {
  const directory = await mkdtemp(join(tmpdir(), 'waytrace-ground-source-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({ version: 'fabdem12-korea-v1-0123456789abcdef', bounds: [124, 32, 132, 40], license: 'CC-BY-NC-SA-4.0', overview: { file: 'ground-low.tif', maxZoom: 8 } }))
  return directory
}

test('unconfigured terrain and coordinates outside Korea preserve baseline bytes without a worker', async t => {
  const disabled = createGroundTerrain()
  assert.equal(disabled.enabled, false)
  assert.deepEqual(await disabled.transform(korea, image), image); disabled.close()
  const source = createGroundTerrain({ enabled: true, directory: await manifest(t), pythonPath: '/no-worker-needed' })
  assert.equal(source.enabled, true)
  assert.deepEqual(await source.transform({ z: 12, x: 2048, y: 2048 }, image), image)
  source.close()
})

test('enabling an unprepared or invalid ground dataset fails explicitly', async t => {
  assert.throws(() => createGroundTerrain({ enabled: true, directory: '/unprepared-terrain' }), /invalid/)
  const directory = await manifest(t)
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({ version: '../../bad', bounds: [124, 32, 132, 40] }))
  assert.throws(() => createGroundTerrain({ enabled: true, directory }), /invalid/)
})

test('worker failure rejects all queued requests and observes a cooldown instead of spawning a storm', async t => {
  const source = createGroundTerrain({ enabled: true, directory: await manifest(t), pythonPath: '/no-such-terrain-python' })
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => source.transform(korea, image)))
  assert.ok(results.every(result => result.status === 'rejected' && result.reason.status === 503))
  await assert.rejects(source.transform(korea, image), { status: 503 })
  source.close()
})

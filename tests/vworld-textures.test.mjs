import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
const compiled = await build({ stdin: { contents: "export * from './src/components/map/vworldTextures'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false })
const { hasVworldPhoto } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const model = image => ({ textures: [{ source: { image } }] })

test('only decoded photo textures qualify; geometry and fallback pixels do not', () => {
  assert.equal(hasVworldPhoto(), false)
  assert.equal(hasVworldPhoto({ textures: [] }), false)
  assert.equal(hasVworldPhoto(model(null)), false)
  assert.equal(hasVworldPhoto(model({ width: 1, height: 1 })), false)
  assert.equal(hasVworldPhoto(model({ width: 2048, height: 2048 })), true)
  // loaders.gl wraps decoded KTX2 levels in image.data and may omit outer dimensions.
  assert.equal(hasVworldPhoto(model({ compressed: true, data: [{ width: 2048, height: 2048, data: new Uint8Array(16) }] })), true)
  assert.equal(hasVworldPhoto(model([[{ width: 512, height: 512 }]])), true)
  assert.equal(hasVworldPhoto(model({ compressed: true, data: [] })), false)
})

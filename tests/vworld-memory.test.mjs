import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
const compiled = await build({ stdin: { contents: "export * from './src/components/map/vworldMemory'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false })
const { vworldModelBytes } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)

test('compressed mip arrays account for decoded GPU bytes instead of producing NaN', () => {
  const textureView = { byteLength: 100000 }, geometryView = { byteLength: 200000 }
  const bytes = vworldModelBytes({ images: [{ bufferView: textureView, image: [[{ width: 2048, height: 2048, data: new Uint8Array(2097152) }, { width: 1024, height: 1024, data: new Uint8Array(524288) }]] }], bufferViews: [textureView, geometryView] })
  assert.equal(bytes, 2097152 + 524288 + 200000)
  assert.equal(vworldModelBytes({ images: [{ image: { compressed: true, data: [{ data: new Uint8Array(2097152) }, { data: new Uint8Array(524288) }] } }] }), 2621440)
  assert.equal(vworldModelBytes({ images: [{ image: { width: 2048, height: 2048, compressed: true, data: [{ width: 2048, height: 2048, data: new Uint8Array(2097152) }] } }] }), 2097152)
  assert.ok(Number.isFinite(vworldModelBytes({ images: [{ image: { width: 512, height: 512 } }] })))
})

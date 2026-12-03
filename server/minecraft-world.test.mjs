import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, inflateSync } from 'node:zlib'
import { writeJavaRegion, writeJavaWorld } from './minecraft-world.mjs'

// Independent NBT reader: checks the bytes emitted on disk rather than writer internals.
function decode(buffer) {
  let p = 0
  const u8 = () => buffer.readUInt8(p++), i32 = () => { const n = buffer.readInt32BE(p); p += 4; return n }
  const str = () => { const n = buffer.readUInt16BE(p); p += 2; const s = buffer.toString('utf8', p, p + n); p += n; return s }
  function value(type) {
    if (type === 1) { const n = buffer.readInt8(p); p++; return n }
    if (type === 3) return i32()
    if (type === 4) { const n = buffer.readBigInt64BE(p); p += 8; return n }
    if (type === 8) return str()
    if (type === 9) { const inner = u8(), length = i32(); return Array.from({ length }, () => value(inner)) }
    if (type === 10) { const result = {}; while (true) { const child = u8(); if (!child) break; const name = str(); result[name] = value(child) } return result }
    if (type === 12) { const length = i32(); return Array.from({ length }, () => { const n = buffer.readBigUInt64BE(p); p += 8; return n }) }
    throw Error(`Unexpected tag ${type}`)
  }
  assert.equal(u8(), 10); assert.equal(str(), ''); const parsed = value(10); assert.equal(p, buffer.length); return parsed
}
function sectionBlock(chunk, x, y, z) {
  const section = chunk.sections.find(s => s.Y === Math.floor(y / 16))
  if (!section) return 'minecraft:air'
  const palette = section.block_states.palette, index = (((y % 16 + 16) % 16) * 16 + ((z % 16 + 16) % 16)) * 16 + ((x % 16 + 16) % 16)
  if (palette.length === 1) return palette[0].Name
  const bits = Math.max(4, Math.ceil(Math.log2(palette.length))), per = Math.floor(64 / bits)
  const entry = Number((section.block_states.data[Math.floor(index / per)] >> BigInt((index % per) * bits)) & BigInt((1 << bits) - 1))
  return palette[entry].Name
}
function chunkAt(region, index) {
  const location = region.readUInt32BE(index * 4), sector = location >>> 8, count = location & 255
  if (!sector) return null
  const offset = sector * 4096, length = region.readUInt32BE(offset)
  assert.ok(length + 4 <= count * 4096); assert.equal(region[offset + 4], 2)
  assert.ok(region.length >= offset + count * 4096)
  return decode(inflateSync(region.subarray(offset + 5, offset + 4 + length)))
}
async function directory(t) { const dir = await mkdtemp(join(tmpdir(), 'minecraft-world-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir }

test('region stores negative coordinates, height, selected chunks and mesh overrides', async t => {
  const dir = await directory(t), path = join(dir, 'r.-1.-1.mca')
  await writeJavaRegion({ path, regionX: -1, regionZ: -1, columns: [{ x: -1, z: -1, y: 1950, block: 'minecraft:grass_block' }, { x: -16, z: -16, y: -62, block: 'minecraft:sand' }], blocks: [{ x: -1, z: -1, y: 1951, block: 'minecraft:glass' }, { x: -2, z: -1, y: 12, block: 'minecraft:bricks' }] })
  const data = await readFile(path); assert.equal(data.length % 4096, 0)
  const chunk = chunkAt(data, 1023); assert.equal(chunk.xPos, -1); assert.equal(chunk.zPos, -1); assert.equal(chunk.yPos, -4); assert.equal(chunk.DataVersion, 3465)
  assert.equal(sectionBlock(chunk, -1, -64, -1), 'minecraft:bedrock'); assert.equal(sectionBlock(chunk, -1, -63, -1), 'minecraft:stone')
  assert.equal(sectionBlock(chunk, -1, 1949, -1), 'minecraft:stone'); assert.equal(sectionBlock(chunk, -1, 1950, -1), 'minecraft:grass_block')
  assert.equal(sectionBlock(chunk, -1, 1951, -1), 'minecraft:glass'); assert.equal(sectionBlock(chunk, -2, 12, -1), 'minecraft:bricks')
  assert.equal(sectionBlock(chunk, -16, -62, -16), 'minecraft:sand'); assert.equal(sectionBlock(chunk, -3, -64, -1), 'minecraft:air')
  assert.equal(chunkAt(data, 0), null)
})

test('palette words do not cross long boundaries and handle more than sixteen blocks', async t => {
  const dir = await directory(t), path = join(dir, 'r.0.0.mca')
  const colors = ['white','orange','magenta','light_blue','yellow','lime','pink','gray','light_gray','cyan','purple','blue','brown','green','red','black']
  const palette = [...colors.map(color => `minecraft:${color}_concrete`), 'minecraft:stone', 'minecraft:glass', 'minecraft:bricks', 'minecraft:gold_block']
  const blocks = Array.from({ length: 128 }, (_, i) => ({ x: i % 16, z: Math.floor(i / 16), y: 7, block: palette[i % palette.length] }))
  await writeJavaRegion({ path, regionX: 0, regionZ: 0, columns: [], blocks, minY: 0, height: 32 })
  const chunk = chunkAt(await readFile(path), 0)
  for (const b of blocks) assert.equal(sectionBlock(chunk, b.x, b.y, b.z), b.block)
  assert.equal(sectionBlock(chunk, 0, 8, 0), 'minecraft:air')
})

test('world bootstrap embeds version, spawn and a tall dimension datapack', async t => {
  const dir = await directory(t); await writeJavaWorld(dir, { spawn: [-100, 1952, 99], name: '한국' })
  const data = decode(gunzipSync(await readFile(join(dir, 'level.dat')))).Data
  assert.equal(data.DataVersion, 3465); assert.equal(data.LevelName, '한국'); assert.deepEqual([data.SpawnX, data.SpawnY, data.SpawnZ], [-100, 1952, 99])
  assert.deepEqual(data.DataPacks.Enabled, ['vanilla', 'file/waytrace']); assert.equal(data.WorldGenSettings.dimensions['minecraft:overworld'].generator.type, 'minecraft:flat')
  const pack = JSON.parse(await readFile(join(dir, 'datapacks/waytrace/pack.mcmeta'))), dimension = JSON.parse(await readFile(join(dir, 'datapacks/waytrace/data/minecraft/dimension_type/overworld.json')))
  assert.equal(pack.pack.pack_format, 15); assert.equal(dimension.min_y, -64); assert.equal(dimension.height, 2096); assert.equal(dimension.logical_height, 2096)
})

test('rejects out-of-bounds or malformed input without truncating an existing region', async t => {
  const dir = await directory(t), path = join(dir, 'r.0.0.mca')
  await writeJavaRegion({ path, regionX: 0, regionZ: 0, columns: [] }); const original = await readFile(path)
  for (const column of [{ x: -1, y: 10, z: 0, block: 'minecraft:stone' }, { x: 0, y: 2032, z: 0, block: 'minecraft:stone' }, { x: 0, y: 10, z: 0, block: 'bad' }]) await assert.rejects(writeJavaRegion({ path, regionX: 0, regionZ: 0, columns: [column] }))
  await assert.rejects(writeJavaWorld(dir, { spawn: [0, 0, 0], minY: -64, height: 2112 }))
  assert.deepEqual(await readFile(path), original)
})

test('multi-sector chunk offsets and padding remain valid', async t => {
  const dir = await directory(t), path = join(dir, 'r.0.0.mca'), colors = ['white','orange','magenta','light_blue','yellow','lime','pink','gray','light_gray','cyan','purple','blue','brown','green','red','black']
  let seed = 12345
  const blocks = []
  for (let y = 0; y < 64; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    blocks.push({ x, y, z, block: `minecraft:${colors[(seed >>> 24) % colors.length]}_concrete` })
  }
  blocks.push({ x: 16, y: 0, z: 0, block: 'minecraft:gold_block' })
  await writeJavaRegion({ path, regionX: 0, regionZ: 0, columns: [], blocks, minY: 0, height: 64 })
  const file = await readFile(path), first = file.readUInt32BE(0), second = file.readUInt32BE(4)
  assert.ok((first & 255) > 1); assert.equal(second >>> 8, (first >>> 8) + (first & 255))
  const chunk = chunkAt(file, 0)
  for (const b of blocks.filter((_, i) => i % 1000 === 0)) assert.equal(sectionBlock(chunk, b.x, b.y, b.z), b.block)
  assert.equal(sectionBlock(chunkAt(file, 1), 16, 0, 0), 'minecraft:gold_block')
})

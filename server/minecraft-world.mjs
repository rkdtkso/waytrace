import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { deflateSync, gzipSync } from 'node:zlib'

// Minecraft Java 1.20.1: data version 3465, datapack format 15.
const DATA_VERSION = 3465
const encoder = new TextEncoder()
const int = n => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b }
const short = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b }
const long = n => { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(n)); return b }
const string = s => { const b = Buffer.from(encoder.encode(s)); if (b.length > 65535) throw Error('NBT string too long'); return Buffer.concat([short(b.length), b]) }
const byte = n => Buffer.from([n & 255])
const tag = (type, name, payload) => Buffer.concat([byte(type), string(name), payload])
const compound = entries => Buffer.concat([...entries, byte(0)])
const tByte = (name, n) => tag(1, name, byte(n))
const tInt = (name, n) => tag(3, name, int(n))
const tLong = (name, n) => tag(4, name, long(n))
const tString = (name, value) => tag(8, name, string(value))
const tCompound = (name, entries) => tag(10, name, compound(entries))
const tList = (name, type, values) => tag(9, name, Buffer.concat([byte(type), int(values.length), ...values]))
const tLongArray = (name, values) => tag(12, name, Buffer.concat([int(values.length), ...values]))
const root = entries => Buffer.concat([byte(10), string(''), compound(entries)])
const validInteger = n => Number.isSafeInteger(n) && n >= -2147483648 && n <= 2147483647
function dimensions(minY, height) {
  if (!validInteger(minY) || !validInteger(height) || minY % 16 || height % 16 || height < 16 || minY < -2032 || minY + height > 2032) throw Error('Invalid Java dimension height')
}
function blockId(value) {
  if (typeof value !== 'string' || !/^minecraft:[a-z0-9_]+$/.test(value)) throw Error('Block must be a minecraft namespaced block ID')
  return value
}
function position(item, regionX, regionZ, minY, height) {
  if (!item || ![item.x, item.y, item.z].every(validInteger) || Math.floor(item.x / 512) !== regionX || Math.floor(item.z / 512) !== regionZ || item.y < minY || item.y >= minY + height) throw Error('Block is outside the region or dimension')
  blockId(item.block)
}
function packed(values, bits) {
  // Since 1.16 each entry is wholly contained in one 64-bit word.
  const perWord = Math.floor(64 / bits), words = []
  for (let i = 0; i < values.length; i += perWord) {
    let v = 0n
    for (let j = 0; j < perWord && i + j < values.length; j++) v |= BigInt(values[i + j]) << BigInt(j * bits)
    const b = Buffer.alloc(8); b.writeBigUInt64BE(v); words.push(b)
  }
  return words
}
function section(y, blocks) {
  const palette = [], indices = new Uint16Array(4096), ids = new Map()
  for (let i = 0; i < blocks.length; i++) {
    const value = blocks[i], index = ids.get(value)
    if (index === undefined) { ids.set(value, palette.length); indices[i] = palette.length; palette.push(value) } else indices[i] = index
  }
  const states = [tList('palette', 10, palette.map(name => compound([tString('Name', name)])))]
  if (palette.length > 1) states.push(tLongArray('data', packed(indices, Math.max(4, Math.ceil(Math.log2(palette.length))))))
  return compound([tByte('Y', y), tCompound('block_states', states), tCompound('biomes', [tList('palette', 8, [string('minecraft:plains')])])])
}
function chunkNbt(cx, cz, columns, voxels, minY, height) {
  const sections = new Map()
  function put(x, y, z, block) {
    const sy = Math.floor(y / 16), lx = ((x % 16) + 16) % 16, lz = ((z % 16) + 16) % 16, ly = ((y % 16) + 16) % 16
    let values = sections.get(sy)
    if (!values) { values = new Array(4096).fill('minecraft:air'); sections.set(sy, values) }
    values[(ly * 16 + lz) * 16 + lx] = block
  }
  for (const col of columns.values()) {
    put(col.x, minY, col.z, 'minecraft:bedrock')
    for (let y = minY + 1; y < col.y; y++) put(col.x, y, col.z, 'minecraft:stone')
    put(col.x, col.y, col.z, col.block)
  }
  for (const v of voxels) put(v.x, v.y, v.z, v.block)
  // Minecraft rebuilds missing heightmaps from real block properties on load.
  const encoded = [...sections].filter(([, values]) => values.some(v => v !== 'minecraft:air')).sort((a, b) => a[0] - b[0]).map(([y, values]) => section(y, values))
  return root([tInt('DataVersion', DATA_VERSION), tInt('xPos', cx), tInt('zPos', cz), tInt('yPos', minY / 16), tString('Status', 'minecraft:full'), tLong('LastUpdate', 0), tLong('InhabitedTime', 0), tByte('isLightOn', 0), tList('sections', 10, encoded), tList('block_entities', 10, []), tList('block_ticks', 10, []), tList('fluid_ticks', 10, []), tCompound('Heightmaps', []), tCompound('structures', [tCompound('starts', []), tCompound('References', [])])])
}

/** Write one complete region; records use global integer block coordinates. */
export async function writeJavaRegion({ path, regionX, regionZ, columns, blocks = [], minY = -64, height = 2096 }) {
  dimensions(minY, height)
  if (typeof path !== 'string' || !validInteger(regionX) || !validInteger(regionZ) || !columns?.[Symbol.iterator] || !blocks?.[Symbol.iterator]) throw Error('Invalid region input')
  const chunks = new Map()
  const chunk = value => {
    const cx = Math.floor(value.x / 16), cz = Math.floor(value.z / 16), localX = ((cx % 32) + 32) % 32, localZ = ((cz % 32) + 32) % 32, index = localX + localZ * 32
    if (!chunks.has(index)) chunks.set(index, { cx, cz, columns: new Map(), blocks: [] })
    return chunks.get(index)
  }
  for (const value of columns) { position(value, regionX, regionZ, minY, height); if (value.y === minY) throw Error('Surface must be above bedrock'); chunk(value).columns.set(`${value.x},${value.z}`, value) }
  for (const value of blocks) { position(value, regionX, regionZ, minY, height); chunk(value).blocks.push(value) }
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.tmp-${randomUUID()}`, header = Buffer.alloc(8192)
  let file
  try {
    file = await open(temp, 'wx')
    await file.writeFile(header)
    let sector = 2
    for (const [index, value] of [...chunks].sort((a, b) => a[0] - b[0])) {
      const compressed = deflateSync(chunkNbt(value.cx, value.cz, value.columns, value.blocks, minY, height))
      const length = compressed.length + 1, sectors = Math.ceil((length + 4) / 4096)
      if (sectors > 255 || sector + sectors > 0x1000000) throw Error('Chunk exceeds Anvil region limits')
      const payload = Buffer.alloc(sectors * 4096); payload.writeUInt32BE(length); payload[4] = 2; compressed.copy(payload, 5)
      await file.writeFile(payload)
      header.writeUInt32BE((sector * 256) + sectors, index * 4)
      header.writeUInt32BE(Math.floor(Date.now() / 1000), 4096 + index * 4)
      sector += sectors
    }
    await file.write(header, 0, header.length, 0); await file.close(); file = null
    await rename(temp, path)
  } finally { if (file) await file.close(); await rm(temp, { force: true }) }
}

/** Bootstrap a Java 1.20.1 world with a tall overworld dimension datapack. */
export async function writeJavaWorld(directory, { spawn, minY = -64, height = 2096, name = 'Korea' } = {}) {
  dimensions(minY, height)
  if (typeof directory !== 'string' || !Array.isArray(spawn) || spawn.length !== 3 || !spawn.every(validInteger) || spawn[1] < minY || spawn[1] >= minY + height || typeof name !== 'string') throw Error('Invalid world settings')
  const pack = join(directory, 'datapacks', 'waytrace'), typeDir = join(pack, 'data', 'minecraft', 'dimension_type')
  await mkdir(typeDir, { recursive: true }); await mkdir(join(directory, 'region'), { recursive: true })
  const dimension = { ultrawarm: false, natural: true, coordinate_scale: 1, has_skylight: true, has_ceiling: false, ambient_light: 0, fixed_time: undefined, piglin_safe: false, bed_works: true, respawn_anchor_works: false, has_raids: true, min_y: minY, height, logical_height: height, infiniburn: '#minecraft:infiniburn_overworld', effects: 'minecraft:overworld', monster_spawn_block_light_limit: 0, monster_spawn_light_level: { type: 'minecraft:uniform', value: { min_inclusive: 0, max_inclusive: 7 } } }
  await writeFile(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 15, description: 'Waytrace tall overworld' } }))
  await writeFile(join(typeDir, 'overworld.json'), JSON.stringify(dimension))
  const emptyFlat = tCompound('generator', [tString('type', 'minecraft:flat'), tCompound('settings', [tString('biome', 'minecraft:plains'), tByte('lakes', 0), tByte('features', 0), tList('layers', 10, []), tList('structure_overrides', 8, [])])])
  const dimensionsTag = tCompound('dimensions', [tCompound('minecraft:overworld', [tString('type', 'minecraft:overworld'), emptyFlat]), tCompound('minecraft:the_nether', [tString('type', 'minecraft:the_nether'), tCompound('generator', [tString('type', 'minecraft:noise'), tString('settings', 'minecraft:nether'), tCompound('biome_source', [tString('type', 'minecraft:multi_noise'), tString('preset', 'minecraft:nether')])])]), tCompound('minecraft:the_end', [tString('type', 'minecraft:the_end'), tCompound('generator', [tString('type', 'minecraft:noise'), tString('settings', 'minecraft:end'), tCompound('biome_source', [tString('type', 'minecraft:the_end')])])])])
  const data = root([tCompound('Data', [tInt('DataVersion', DATA_VERSION), tCompound('Version', [tString('Name', '1.20.1'), tInt('Id', DATA_VERSION), tByte('Snapshot', 0), tString('Series', 'main')]), tInt('version', 19133), tString('LevelName', name), tLong('LastPlayed', Date.now()), tLong('Time', 0), tLong('DayTime', 0), tInt('GameType', 1), tByte('hardcore', 0), tByte('allowCommands', 1), tByte('initialized', 1), tInt('SpawnX', spawn[0]), tInt('SpawnY', spawn[1]), tInt('SpawnZ', spawn[2]), tCompound('DataPacks', [tList('Enabled', 8, [string('vanilla'), string('file/waytrace')]), tList('Disabled', 8, [])]), tCompound('WorldGenSettings', [tLong('seed', 0), tByte('generate_features', 0), tByte('bonus_chest', 0), dimensionsTag])])])
  await writeFile(join(directory, 'level.dat'), gzipSync(data))
}

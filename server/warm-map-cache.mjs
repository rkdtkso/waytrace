import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { performance } from 'node:perf_hooks'
import { createMapTileCache, mapTilePlan, recordMapCenters } from './map-tiles.mjs'
import { createGroundTerrain } from './ground-terrain.mjs'
import { createVworldSource } from './vworld.mjs'
import { createMapArchive } from './map-archive.mjs'

process.umask(0o077)
const configPath = process.env.WAYTRACE_CONFIG || `${process.env.HOME}/.config/waytrace/server.json`
const config = JSON.parse(readFileSync(configPath, 'utf8'))
const options = config.mapTileCache || {}
const database = new DatabaseSync(config.databasePath, { readOnly: true })
const days = JSON.parse(database.prepare('SELECT days FROM timeline WHERE id=1').get()?.days || '[]')
database.close()
const ground = createGroundTerrain(config.groundTerrain)
const archive = createMapArchive(config)
const vworld = createVworldSource({ config, archive })
const cache = createMapTileCache({ archive, directory: options.directory ?? join(dirname(config.databasePath), 'map-tiles'), maxBytes: options.maxBytes ?? 512 * 1024 * 1024, memoryLimit: options.memoryLimit, groundTransform: ground.transform, groundVersion: ground.version, vworldFetch: vworld.imagery })
const imagery = options.esriEnabled !== false ? 'imagery' : vworld.imageryEnabled ? 'vworld' : null
const started = performance.now()
try {
  const centers = recordMapCenters(days)
  let queued = imagery ? cache.warmRecords(days, imagery) : 0
  await cache.drain()
  for (const center of centers) { if (imagery) queued += cache.warm(center, 17, imagery); vworld.warm(center, 14.6) }
  await Promise.all([cache.drain(), vworld.drain()])
  const stats = cache.stats()
  let cachedReadMs = null
  if (centers.length && imagery) {
    const tile = mapTilePlan(centers[0], 14.6, imagery)[0], begin = performance.now()
    const result = await cache.get(tile)
    cachedReadMs = Math.round((performance.now() - begin) * 100) / 100
    if (result.cache !== 'HIT') throw new Error('Map cache warm-up did not produce a reusable tile.')
  }
  console.log(JSON.stringify({ preloaded: queued, ...stats, elapsedMs: Math.round(performance.now() - started), cachedReadMs, modelsPreloaded: vworld.stats().preload.assets }))
  if (queued && !stats.hits && !stats.downloads && !stats.revalidated) process.exitCode = 1
} finally { cache.close(); ground.close(); vworld.close(); archive?.close() }

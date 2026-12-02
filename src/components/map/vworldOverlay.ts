import { MapLibreOverlay } from '@deck.gl/maplibre'
import { Tile3DLayer, type Tile3DLayerProps } from '@deck.gl/geo-layers'
import { Tiles3DLoader } from '@loaders.gl/3d-tiles'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { Real3dStatus } from './connectVworldBuildings'
import { vworldModelBytes } from './vworldMemory'
import { hasVworldPhoto } from './vworldTextures'
import { createModelRetention } from './modelRetention'
import { createVworldFetch, createVworldStatus, tileInView, vworldIssue, type Bounds } from './vworldStatus'

type TileSet = Parameters<NonNullable<Tile3DLayerProps['onTilesetLoad']>>[0]
type Tile = Parameters<NonNullable<Tile3DLayerProps['onTileLoad']>>[0]
let overlaySequence = 0

class PhotographedBuildings extends Tile3DLayer {
  filterSubLayer(context: Parameters<Tile3DLayer['filterSubLayer']>[0]): boolean {
    const { tile } = context.layer.props as { tile?: { content?: { gltf?: Parameters<typeof hasVworldPhoto>[0] } } }
    return hasVworldPhoto(tile?.content?.gltf) && super.filterSubLayer(context)
  }
}

/** Traverse the entire provider hierarchy; region-count limits must not cut holes into the view. */
export function createVworldOverlay(map: MapLibreMap, status: (value: Real3dStatus) => void) {
  const instance = ++overlaySequence
  let alive = true, displaying = false, scheduled = 0, lastSync = -Infinity, generation = 0
  let tileset: TileSet | null = null
  let retained: ReturnType<typeof createModelRetention<Tile>> | null = null
  let health = createVworldStatus<Tile>(), requests: AbortController | null = null
  let rootFailure: Real3dStatus | null = null
  let rootFailureAt = 0
  // District views need room for both replacement tiles and their parents while
  // they load. The old budget forced the traverser back to tower-only LODs.
  const memoryMiB = window.matchMedia('(max-width: 767px)').matches ? 512 : 1024
  const canvas = map.getCanvas()
  const catalogUrl = new URL('/api/map/vworld/tiles/TG9ENA.json', window.location.origin).href
  const view = (): Bounds => { const b = map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] }
  const report = (value: Real3dStatus) => { if (canvas.dataset.real3d !== value) { canvas.dataset.real3d = value; status(value) } }
  const synchronize = () => {
    if (alive && displaying && tileset) retained?.remember(tileset.selectedTiles ?? [])
    if (!alive || scheduled) return
    scheduled = window.setTimeout(() => {
      scheduled = 0; lastSync = performance.now()
      if (!alive || !displaying) return
      const models = (tileset?.selectedTiles ?? []).filter(tile => tile.tileDrawn && hasVworldPhoto(tile.content?.gltf)).length
      canvas.dataset.real3dModels = String(models)
      canvas.dataset.real3dBusy = String(!rootFailure && !(tileset?.isLoaded() ?? false))
      const bounds = view(), covered = tileset?.root ? tileset.root.children.some(tile => tileInView(tile, bounds)) : undefined
      report(rootFailure ?? health.state({ models, zoom: map.getZoom(), settled: tileset?.isLoaded() ?? false, covered, view: bounds }))
    }, Math.max(0, 200 - (performance.now() - lastSync)))
  }
  const overlay = new MapLibreOverlay({ interleaved: true, layers: [], layerFilter: () => canvas.dataset.mapActive !== 'false', onAfterRender: synchronize, onError: (error, layer) => {
    if (!alive || !displaying) return
    if (layer && !layer.id.startsWith(`vworld-photographed-buildings-${instance}-${generation}`)) return
    const issue = vworldIssue(error.message)
    rootFailure = issue === 'missing' ? 'unavailable' : issue; rootFailureAt = Date.now()
    canvas.dataset.real3dBusy = 'false'
    report(rootFailure)
  } })
  map.addControl(overlay)

  function show() {
    if (displaying) return
    const current = ++generation
    displaying = true; rootFailure = null; health = createVworldStatus<Tile>()
    requests = new AbortController(); canvas.dataset.real3dBusy = 'true'; report('loading')
    const signal = requests.signal, fetchModel = createVworldFetch(signal)
    const fetchTiles: typeof fetch = async (input, init) => {
      try { return await fetchModel(input, init) }
      catch (error) {
        const url = input instanceof Request ? input.url : String(input)
        // The catalog loads before Tile3DLayer creates a tileset, so there is
        // no onTileError callback yet. Surface these failures here as well.
        if (alive && displaying && current === generation && !signal.aborted && new URL(url, window.location.origin).href === catalogUrl) {
          const issue = vworldIssue(error instanceof Error ? error.message : '')
          rootFailure = issue === 'missing' ? 'unavailable' : issue; rootFailureAt = Date.now()
          canvas.dataset.real3dBusy = 'false'
          report(rootFailure)
        }
        throw error
      }
    }
    retained = createModelRetention<Tile>({
      view,
      photographed: tile => hasVworldPhoto(tile.content?.gltf),
      settled: () => tileset?.isLoaded() ?? false,
      // These are the same selection/cache operations used by loaders.gl's traverser.
      // Touching retained tiles keeps their actual scenegraphs alive through an empty LOD frame.
      activate: tile => {
        tile._selectedFrame = tile.tileset.frameNumber
        const viewportIds = tile.tileset.root?.viewportIds
        if (viewportIds?.length) tile.viewportIds = [...viewportIds]
        tile.tileset._cache.touch(tile)
      },
      maxBytes: memoryMiB * 1024 * 1024,
    })
    const retention = retained
    const props: Tile3DLayerProps & { beforeId?: string } = {
      id: `vworld-photographed-buildings-${instance}-${current}`,
      data: catalogUrl,
      loaders: [Tiles3DLoader],
      beforeId: map.getLayer('wt-routes-solid') ? 'wt-routes-solid' : undefined,
      pickable: false,
      loadOptions: {
        core: { fetch: fetchTiles },
        tileset: { throttleRequests: true, maxRequests: 8, maximumMemoryUsage: memoryMiB, memoryCacheOverflow: 32, maximumScreenSpaceError: 4, memoryAdjustedScreenSpaceError: true, onTraversalComplete: retention.select },
        gltf: { decompressMeshes: true, loadImages: true },
      },
      onTilesetLoad: value => { if (alive && displaying && current === generation) { value.maximumMemoryUsage = memoryMiB; tileset = value; rootFailure = null; synchronize() } },
      onTileLoad: tile => {
        if (!alive || !displaying || current !== generation) return
        health.loaded(tile)
        if (tile.content?.gltf) {
          const bytes = vworldModelBytes(tile.content.gltf), before = Number.isFinite(tile.gpuMemoryUsageInBytes) ? tile.gpuMemoryUsageInBytes : 0
          tile.content.gpuMemoryUsageInBytes = bytes; tile.gpuMemoryUsageInBytes = bytes
          if (bytes !== before) { tile.tileset.gpuMemoryUsageInBytes += bytes - before; tile.tileset.adjustScreenSpaceError() }
        }
        tile.tileDrawn = false; map.triggerRepaint()
      },
      onTileUnload: tile => { retention.forget(tile); synchronize() },
      onTileError: (tile, message) => {
        if (!alive || !displaying || current !== generation) return
        health.failed(tile, message); synchronize(); map.triggerRepaint()
        // A failed request has no onTileLoad callback to finish the traversal.
        // Re-evaluate once so a stationary camera can leave the loading state.
        void tile.tileset.selectTiles().then(() => { if (alive && current === generation) { synchronize(); map.triggerRepaint() } }).catch(() => {})
      },
    }
    overlay.setProps({ layers: [new PhotographedBuildings(props)] })
  }
  const update = () => {
    if (!alive) return
    const zoom = map.getZoom()
    if (displaying && !tileset && rootFailure && rootFailure !== 'unauthorized' && Date.now() - rootFailureAt >= 30000) {
      requests?.abort(); displaying = false
      overlay.setProps({ layers: [] })
    }
    // Hysteresis: start at city scale, then keep existing models until a much wider view.
    if (zoom < 9.5) {
      requests?.abort(); requests = null; rootFailure = null
      displaying = false; tileset = null; retained = null
      overlay.setProps({ layers: [] }); canvas.dataset.real3dModels = '0'; canvas.dataset.real3dBusy = 'false'; report('zoom')
    } else if (zoom >= 11) show()
    else if (!displaying) report('zoom')
    if (displaying && tileset) {
      const retry = health.retry(view())
      for (const tile of retry) if (tile.contentFailed) tile.unloadContent()
      if (retry.length) void tileset.selectTiles().then(() => map.triggerRepaint())
    }
    synchronize()
  }
  map.on('moveend', update); update()
  return () => {
    alive = false; displaying = false; map.off('moveend', update)
    requests?.abort()
    if (scheduled) clearTimeout(scheduled)
    map.removeControl(overlay); tileset = null; retained = null
    delete canvas.dataset.real3d; delete canvas.dataset.real3dModels; delete canvas.dataset.real3dBusy
  }
}

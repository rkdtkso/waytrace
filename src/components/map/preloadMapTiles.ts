import type { Map as MapLibreMap } from 'maplibre-gl'
import type { Coordinate } from '../../types/waytrace'

export interface VisibleMapTile { provider: 'imagery' | 'ground'; z: number; x: number; y: number }
interface PreloadView { center: Coordinate; zoom: number; bounds: number[]; visible: VisibleMapTile[]; imagerySource: 'esri' | 'vworld' }
interface Plan { tiles?: string[] }

/** Use the renderer's public cover calculation, including pitch and screen size. */
export function mapPreloadView(map: MapLibreMap, imagerySource: 'esri' | 'vworld'): PreloadView {
  const center = map.getCenter().toArray() as Coordinate, b = map.getBounds()
  center[0] = ((center[0] + 180) % 360 + 360) % 360 - 180
  const visible: VisibleMapTile[] = [], seen = new Set<string>()
  for (const [provider, tileSize, maxzoom] of [['imagery', 256, 19], ['ground', 512, 12]] as const) {
    for (const tile of map.coveringTiles({ tileSize, minzoom: 0, maxzoom, roundZoom: true })) {
      const { z, x, y } = tile.canonical, key = `${provider}/${z}/${x}/${y}`
      if (!seen.has(key) && visible.length < (provider === 'imagery' ? 112 : 128)) { seen.add(key); visible.push({ provider, z, x, y }) }
    }
  }
  return { center, zoom: map.getZoom(), bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], visible, imagerySource }
}

/** Server warming starts during movement; speculative browser downloads run only while idle. */
export function connectMapPreloading(map: MapLibreMap, appearance: () => { satellite: boolean; imagerySource: 'esri' | 'vworld'; active?: boolean }) {
  const lifetime = new AbortController(), active = new Set<AbortController>(), loading = new Set<string>(), recent = new Map<string, number>()
  let alive = true, generation = 0, timer = 0, retry = 0, lastKey = '', lastSent = 0, lastRequest: Promise<Plan> | null = null
  let queue: string[] = []
  const enabled = () => alive && appearance().active !== false && appearance().satellite && Boolean(map.getSource('imagery')) && map.getZoom() >= 8 && map.getZoom() <= 20
  const stopSpeculation = () => { generation++; queue = []; if (retry) { clearTimeout(retry); retry = 0 }; for (const controller of active) controller.abort() }
  const pump = () => {
    if (!enabled() || map.isMoving()) return
    if (map.getCanvas().dataset.real3dBusy === 'true' || map.getCanvas().dataset.real3d === 'loading') {
      if (queue.length && !retry) retry = window.setTimeout(() => { retry = 0; pump() }, 500)
      return
    }
    while (active.size < 2 && queue.length) {
      const url = queue.shift()!
      if (loading.has(url) || Date.now() - (recent.get(url) ?? 0) < 60000) continue
      const controller = new AbortController(); active.add(controller); loading.add(url)
      void fetch(url, { credentials: 'same-origin', priority: 'low', signal: controller.signal }).then(async response => {
        if (!response.ok || /no-store/i.test(response.headers.get('cache-control') ?? '')) { await response.body?.cancel(); return }
        await response.arrayBuffer()
        recent.set(url, Date.now())
        while (recent.size > 256) recent.delete(recent.keys().next().value!)
      }).catch(() => {}).finally(() => { active.delete(controller); loading.delete(url); if (alive) pump() })
    }
  }
  const prepare = (idle = false) => {
    if (!enabled()) return
    let view: PreloadView
    try { view = mapPreloadView(map, appearance().imagerySource) } catch { return }
    const key = `${view.imagerySource}/${Math.floor(view.zoom)}/${view.visible.map(t => `${t.provider}/${t.z}/${t.x}/${t.y}`).sort().join('|')}`
    if (key !== lastKey || Date.now() - lastSent >= 30000 || !lastRequest) {
      lastKey = key; lastSent = Date.now()
      lastRequest = fetch('/api/map/preload', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(view), signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]) })
        .then(async response => { if (!response.ok) throw new Error('Preload unavailable'); return await response.json() as Plan })
        .catch(() => { lastRequest = null; return {} })
    }
    if (!idle) return
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (connection?.saveData) return
    const epoch = generation
    void lastRequest.then(plan => {
      if (!enabled() || epoch !== generation || map.isMoving()) return
      queue = [...new Set((plan.tiles ?? []).filter(url => /^\/api\/map\/tiles\/(?:imagery|vworld|ground)\/\d+\/\d+\/\d+(?:\?vworldOnly=1)?$/.test(url)))].slice(0, 96)
      pump()
    })
  }
  const schedule = () => {
    if (timer) return
    timer = window.setTimeout(() => { timer = 0; prepare() }, 350)
  }
  const ended = () => { if (timer) { clearTimeout(timer); timer = 0 }; prepare() }
  const idle = () => prepare(true)
  map.on('movestart', stopSpeculation); map.on('move', schedule); map.on('moveend', ended); map.on('style.load', ended); map.on('idle', idle)
  prepare()
  return () => {
    alive = false; lifetime.abort(); stopSpeculation()
    if (timer) clearTimeout(timer)
    map.off('movestart', stopSpeculation); map.off('move', schedule); map.off('moveend', ended); map.off('style.load', ended); map.off('idle', idle)
  }
}

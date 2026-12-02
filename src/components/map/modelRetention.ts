type Bounds = [number, number, number, number]
interface Model { id: string; parent?: Model | null; tileDrawn?: boolean; contentAvailable?: boolean; gpuMemoryUsageInBytes?: number; header: { boundingVolume?: { region?: number[] } } }
const box = (tile: Model) => tile.header.boundingVolume?.region?.slice(0, 4).map(n => n * 180 / Math.PI) as Bounds | undefined
const intersects = (a: Bounds, b: Bounds) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
const contains = (a: Bounds, b: Bounds) => a[0] <= b[0] + 1e-8 && a[1] <= b[1] + 1e-8 && a[2] >= b[2] - 1e-8 && a[3] >= b[3] - 1e-8
function ancestor(parent: Model, child: Model): boolean {
  let node = child.parent
  for (let depth = 0; node && depth < 40; depth++, node = node.parent) if (node.id === parent.id) return true
  return false
}

/** Keep genuine, already-drawn geometry while the next LOD loads, including empty selections. */
export function createModelRetention<T extends Model>({ view, photographed, settled, activate, maxBytes }: {
  view: () => Bounds; photographed: (tile: T) => boolean; settled: () => boolean; activate: (tile: T) => void; maxBytes: number
}) {
  const drawn = new Map<string, T>()
  return {
    remember(tiles: T[]) {
      for (const tile of tiles) if (tile.tileDrawn && tile.contentAvailable && photographed(tile)) drawn.set(tile.id, tile)
    },
    select(current: T[]): T[] {
      const bounds = view(), selected = new Set(current.map(tile => tile.id))
      const ready = current.filter(tile => tile.tileDrawn && tile.contentAvailable && photographed(tile))
      const complete = current.length > 0 && settled() && current.every(tile => tile.tileDrawn && photographed(tile))
      const centre = [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2]
      const distance = (tile: T) => { const b = box(tile); return b ? ((b[0] + b[2]) / 2 - centre[0]) ** 2 + ((b[1] + b[3]) / 2 - centre[1]) ** 2 : Infinity }
      // Replacement tiles already consume this budget, even before their first
      // draw. Holding another full budget would trigger coarser LODs again.
      const sizeOf = (tile: T) => tile.gpuMemoryUsageInBytes || 131072
      const held: T[] = []
      let bytes = [...new Map(current.map(tile => [tile.id, tile])).values()]
        .filter(tile => tile.contentAvailable).reduce((sum, tile) => sum + sizeOf(tile), 0)
      for (const tile of [...drawn.values()].sort((a, b) => distance(a) - distance(b))) {
        const old = box(tile)
        if (!old || !tile.contentAvailable || !photographed(tile) || !intersects(old, bounds)) { drawn.delete(tile.id); continue }
        if (selected.has(tile.id)) continue
        const replaced = ready.some(next => ancestor(next, tile) || (box(next) && contains(box(next)!, old)) || (complete && ancestor(tile, next)))
        if (replaced) { drawn.delete(tile.id); continue }
        const size = sizeOf(tile)
        if (held.length >= 24 || bytes + size > maxBytes) { drawn.delete(tile.id); continue }
        activate(tile); held.push(tile); bytes += size
      }
      for (const tile of ready) drawn.set(tile.id, tile)
      return [...current, ...held]
    },
    forget(tile: T) { drawn.delete(tile.id) },
  }
}

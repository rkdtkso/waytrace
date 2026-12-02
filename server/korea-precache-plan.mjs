import { validVworldPath } from './vworld.mjs'

export const KOREA_BOUNDS = [124.4, 32.9, 132, 38.8]
const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
const inside = (p, b) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]
const boxOf = ring => ring.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity])
export function tileBounds(z, x, y) {
  const lat = row => Math.atan(Math.sinh(Math.PI * (1 - 2 * row / 2 ** z))) * 180 / Math.PI
  return [x / 2 ** z * 360 - 180, lat(y + 1), (x + 1) / 2 ** z * 360 - 180, lat(y)]
}
export function tileRange(z, bounds = KOREA_BOUNDS) {
  const x = lng => Math.floor((lng + 180) / 360 * 2 ** z)
  const y = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z)
  return { x0: x(bounds[0]), x1: x(bounds[2]), y0: y(bounds[3]), y1: y(bounds[1]) }
}
function inRing(point, ring) {
  let result = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x, y] = ring[i], [a, b] = ring[j]
    if ((y > point[1]) !== (b > point[1]) && point[0] < (a - x) * (point[1] - y) / (b - y) + x) result = !result
  }
  return result
}
function segmentHits(a, b, box) {
  let lo = 0, hi = 1
  for (let axis = 0; axis < 2; axis++) {
    const d = b[axis] - a[axis]
    if (!d) { if (a[axis] < box[axis] || a[axis] > box[axis + 2]) return false; continue }
    const u = (box[axis] - a[axis]) / d, v = (box[axis + 2] - a[axis]) / d
    lo = Math.max(lo, Math.min(u, v)); hi = Math.min(hi, Math.max(u, v))
    if (lo > hi) return false
  }
  return true
}
/** Natural Earth controls download scope only; it never changes displayed map data. */
export function createKoreaMask(collection, margin = 0.01) {
  const polygons = collection.features.flatMap(f => f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates)
    .map(rings => ({ rings, bounds: boxOf(rings[0]) }))
  return bounds => {
    const b = [bounds[0] - margin, bounds[1] - margin, bounds[2] + margin, bounds[3] + margin]
    const corners = [[b[0], b[1]], [b[0], b[3]], [b[2], b[1]], [b[2], b[3]]]
    return polygons.some(p => intersects(b, p.bounds) && (
      corners.some(point => inRing(point, p.rings[0]) && !p.rings.slice(1).some(hole => inRing(point, hole))) ||
      p.rings[0].some(point => inside(point, b)) ||
      p.rings.some(ring => ring.some((point, i) => i > 0 && segmentHits(ring[i - 1], point, b)))
    ))
  }
}
/** A durable raster cursor avoids constructing a national list of millions of tiles. */
export function nextKoreaTile(cursor, mask, { minZoom = 6, maxZoom = 19, bounds = KOREA_BOUNDS } = {}) {
  let z = cursor?.z ?? minZoom, x = cursor?.x, y = cursor?.y
  for (;;) {
    if (z > maxZoom) return null
    const r = tileRange(z, bounds)
    x ??= r.x0; y ??= r.y0
    if (y > r.y1) { z++; x = undefined; y = undefined; continue }
    const tile = { provider: 'vworld', z, x, y }
    x++; if (x > r.x1) { x = r.x0; y++ }
    if (mask(tileBounds(tile.z, tile.x, tile.y))) return { tile, cursor: { z, x, y } }
  }
}
/** Follow only authenticated relay-compatible assets inside Korea, never arbitrary URLs. */
export function koreaModelLinks(document, path) {
  const result = new Map(), origin = 'https://models.invalid/'
  function visit(node, depth = 0) {
    if (!node || depth > 64) return
    const r = node.boundingVolume?.region
    if (r && !intersects(r.slice(0, 4).map(n => n * 180 / Math.PI), KOREA_BOUNDS)) return
    const uri = node.content?.uri ?? node.content?.url
    if (typeof uri === 'string') {
      try {
        const url = new URL(uri, origin + path), next = decodeURIComponent(url.pathname.slice(1))
        if (url.origin === origin.slice(0, -1) && !url.search && !url.hash && validVworldPath(next) && /\.(json|b3dm|glb|gltf)$/i.test(next)) {
          const kind = next.endsWith('.json') ? 'metadata' : 'model'
          const lod = Number(/\/B_(\d+)_/.exec(next)?.[1] ?? 0)
          result.set(next, { path: next, kind, priority: lod * 100 + (next.includes('/Seoul/') ? 0 : 10) })
        }
      } catch {}
    }
    for (const child of node.children ?? []) visit(child, depth + 1)
  }
  visit(document.root ?? document)
  return [...result.values()]
}

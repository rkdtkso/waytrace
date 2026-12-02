const ORIGIN = 'https://models.invalid/'
const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
const boundsOf = node => node?.boundingVolume?.region?.slice(0, 4).map(value => value * 180 / Math.PI)

/** Preload only nearby metadata and models, in a small background queue. Never crawl a whole city. */
export function createVworldPreloader({ regions, get, now = Date.now }) {
  const recent = new Map(), queue = []
  let active = false, closed = false, viewEpoch = 0
  const counters = { areas: 0, assets: 0, bytes: 0 }
  async function run({ center, zoom, view, epoch }) {
    const radius = Math.min(1200, Math.max(250, 800 * 2 ** (15 - zoom)))
    const dy = radius / 111320, dx = dy / Math.max(0.2, Math.cos(center[1] * Math.PI / 180))
    let bounds = [center[0] - dx, center[1] - dy, center[0] + dx, center[1] + dy]
    if (view) {
      const reach = 5000 / 111320, width = reach / Math.max(0.2, Math.cos(center[1] * Math.PI / 180))
      bounds = [Math.max(center[0]-width, Math.min(view[0], bounds[0])), Math.max(center[1]-reach, Math.min(view[1], bounds[1])), Math.min(center[0]+width, Math.max(view[2], bounds[2])), Math.min(center[1]+reach, Math.max(view[3], bounds[3]))]
    }
    const roots = await regions(bounds, zoom, center), metadata = roots.slice(0, 4).map(region => region.path), seen = new Set(), models = []
    let bytes = 0, jsonCount = 0, modelCount = 0, running = 0
    const waiting = new Set(), obsolete = () => closed || epoch !== viewEpoch
    const wake = () => { for (const resolve of waiting) resolve(); waiting.clear() }
    const distance = node => { const b = boundsOf(node); return b ? ((b[0] + b[2]) / 2 - center[0]) ** 2 + ((b[1] + b[3]) / 2 - center[1]) ** 2 : Infinity }
    function visit(node, path) {
      const box = boundsOf(node)
      if (box && !intersects(box, bounds)) return
      const uri = node.content?.uri ?? node.content?.url
      if (typeof uri === 'string') {
        const url = new URL(uri, ORIGIN + path)
        const next = decodeURIComponent(url.pathname.slice(1))
        if (url.origin === ORIGIN.slice(0, -1) && next.startsWith('TG9ENA/') && !seen.has(next)) {
          seen.add(next)
          if (next.endsWith('.json')) { if (metadata.length < 24) metadata.push(next) }
          else if (/\.(b3dm|glb|gltf)$/.test(next) && modelCount < 32) { models.push(next); modelCount++ }
        }
      }
      for (const child of [...(node.children ?? [])].sort((a, b) => distance(a) - distance(b))) visit(child, path)
    }
    const next = async () => {
      for (;;) {
        if (obsolete() || bytes >= 32 * 1024 * 1024) return null
        let path = models.shift()
        if (!path && metadata.length && jsonCount < 16) { path = metadata.shift(); jsonCount++ }
        if (path) { running++; return path }
        if (!running) return null
        await new Promise(resolve => waiting.add(resolve))
      }
    }
    const warm = async () => {
      for (;;) {
        const path = await next()
        if (!path) return
        try {
          const asset = await get(path, 'warm'); bytes += asset.body.length
          if (path.endsWith('.json')) { const json = JSON.parse(asset.body.toString('utf8')); visit(json.root ?? json, path) }
          else { counters.assets++; counters.bytes += asset.body.length }
        } catch {}
        finally { running--; wake() }
      }
    }
    await Promise.all([warm(), warm()]); counters.areas++
  }
  async function pump() {
    if (active || closed) return
    active = true
    try { while (queue.length && !closed) { try { await run(queue.shift()) } catch {} } } finally { active = false }
  }
  return {
    warm(center, zoom = 14.6, view) {
      if (closed || !Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite) || Math.abs(center[0]) > 180 || Math.abs(center[1]) > 85 || !Number.isFinite(zoom) || zoom < 11 || zoom > 20) return 0
      if (view && (!Array.isArray(view) || view.length !== 4 || !view.every(Number.isFinite) || view[0] > view[2] || view[1] > view[3] || Math.max(Math.abs(view[0]), Math.abs(view[2])) > 180 || Math.max(Math.abs(view[1]), Math.abs(view[3])) > 85)) return 0
      const key = `${Math.floor(zoom)}/${Math.round(center[0] * 1000)},${Math.round(center[1] * 1000)}/${view?.map(n => n.toFixed(3)).join(',') ?? ''}`
      if (now() - (recent.get(key) ?? -Infinity) < 120000) return 0
      if (view) { viewEpoch++; queue.length = 0 }
      else if (queue.length >= 3) return 0
      recent.set(key, now()); while (recent.size > 128) recent.delete(recent.keys().next().value)
      queue.push({ center, zoom, view, epoch: viewEpoch }); void pump(); return 1
    },
    async drain() { while (active || queue.length) await new Promise(resolve => setTimeout(resolve, 10)) },
    stats: () => ({ ...counters, queued: queue.length, active }),
    close() { closed = true; queue.length = 0 },
  }
}

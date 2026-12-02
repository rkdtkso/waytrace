import { readFileSync } from 'node:fs'
import { metersBetween } from './place-geometry.mjs'

/** The ends of a way must lie this close to the places asked about, or the way belongs to another track. */
export const MAX_SNAP_METERS = 300
/** A recording often puts the first or last position of a ride a kilometre from the station it left or reached, so the routing service may answer from the track that far away. */
export const MAX_SERVICE_SNAP_METERS = 1500
/** A way along the tracks may be this much longer than the straight line between its ends. Anything longer took a detour. */
export const MAX_DETOUR_RATIO = 1.4
/** The tracks of one subway line bend more than a railway between cities, and the bundled ways never join two lines where a rider changes, so a longer way along them is still one line. */
const METRO_DETOUR_RATIO = 2
/** Each end is tried on this many tracks, since the two directions of a line run on separate ways. */
const TRACKS_PER_END = 4
/** Segments are indexed in cells of this many degrees, about half a kilometre. */
const CELL_DEGREES = 0.005

/** Whether `lengthMeters` of track between two places `straightMeters` apart is a way along the tracks and not a detour or a shortcut. */
export const isTrackLength = (lengthMeters, straightMeters) => lengthMeters <= Math.max(straightMeters * MAX_DETOUR_RATIO, straightMeters + 200) && lengthMeters >= straightMeters * 0.9

const cellOf = point => [Math.floor(point[0] / CELL_DEGREES), Math.floor(point[1] / CELL_DEGREES)]

/** A min-heap of [distance, vertex] pairs. */
class Heap {
  items = []
  push(item) {
    const items = this.items
    items.push(item)
    for (let child = items.length - 1; child > 0;) {
      const parent = (child - 1) >> 1
      if (items[parent][0] <= items[child][0]) break
      ;[items[parent], items[child]] = [items[child], items[parent]]
      child = parent
    }
  }
  pop() {
    const items = this.items
    const top = items[0]
    const last = items.pop()
    if (items.length > 0) {
      items[0] = last
      for (let parent = 0; ;) {
        const [left, right] = [parent * 2 + 1, parent * 2 + 2]
        let smallest = parent
        if (left < items.length && items[left][0] < items[smallest][0]) smallest = left
        if (right < items.length && items[right][0] < items[smallest][0]) smallest = right
        if (smallest === parent) break
        ;[items[parent], items[smallest]] = [items[smallest], items[parent]]
        parent = smallest
      }
    }
    return top
  }
  get size() { return this.items.length }
}

/**
 * Finds the way along the tracks of a subway or light rail line between two places, from the track ways bundled in
 * `data/metro-ways.json`. Public routing services often answer for these lines with a trip around the whole network, because the
 * two directions of a line run on separate one-way tracks, so this is asked when they find no acceptable way. A way is only found
 * on the tracks of one line, since the tracks of two lines never meet where a rider could change, and none is found for a place
 * that is not beside a track.
 */
export function createMetroRouter(ways = JSON.parse(readFileSync(new URL('./data/metro-ways.json', import.meta.url), 'utf8')).ways) {
  const vertexOf = new Map()
  const vertices = []
  const neighbours = []
  const segments = []
  const cells = new Map()
  const vertexAt = (lon, lat) => {
    const key = `${lon},${lat}`
    if (!vertexOf.has(key)) { vertexOf.set(key, vertices.length); vertices.push([lon, lat]); neighbours.push([]) }
    return vertexOf.get(key)
  }
  ways.forEach((flat, wayIndex) => {
    for (let i = 2; i < flat.length; i += 2) {
      const [from, to] = [vertexAt(flat[i - 2], flat[i - 1]), vertexAt(flat[i], flat[i + 1])]
      if (from === to) continue
      const meters = metersBetween(vertices[from], vertices[to])
      neighbours[from].push([to, meters])
      neighbours[to].push([from, meters])
      const segment = { from, to, wayIndex, meters }
      segments.push(segment)
      const steps = Math.ceil(meters / 250)
      for (let step = 0; step <= steps; step++) {
        const point = [vertices[from][0] + (vertices[to][0] - vertices[from][0]) * step / steps, vertices[from][1] + (vertices[to][1] - vertices[from][1]) * step / steps]
        const key = cellOf(point).join(',')
        const inCell = cells.get(key) ?? []
        if (inCell.at(-1) !== segment) inCell.push(segment)
        cells.set(key, inCell)
      }
    }
  })

  /** The places on the nearest segment of each of the nearest tracks to `point`, within MAX_SNAP_METERS. */
  function snap(point) {
    const [cellX, cellY] = cellOf(point)
    const best = new Map()
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const segment of cells.get(`${cellX + dx},${cellY + dy}`) ?? []) {
          const [a, b] = [vertices[segment.from], vertices[segment.to]]
          const scale = Math.cos(point[1] * Math.PI / 180)
          const [ax, ay, bx, by] = [(a[0] - point[0]) * scale, a[1] - point[1], (b[0] - point[0]) * scale, b[1] - point[1]]
          const length = (bx - ax) ** 2 + (by - ay) ** 2
          const along = length === 0 ? 0 : Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / length))
          const place = [a[0] + (b[0] - a[0]) * along, a[1] + (b[1] - a[1]) * along]
          const meters = metersBetween(point, place)
          if (meters <= MAX_SNAP_METERS && meters < (best.get(segment.wayIndex)?.meters ?? Infinity)) best.set(segment.wayIndex, { segment, along, place, meters })
        }
      }
    }
    return [...best.values()].sort((a, b) => a.meters - b.meters).slice(0, TRACKS_PER_END)
  }

  /** The shortest way along the tracks from one snapped place to another, no longer than `limit`, or null. */
  function shortest(start, end, limit) {
    if (start.segment === end.segment) {
      const meters = Math.abs(start.along - end.along) * start.segment.meters
      return { meters, points: [start.place, end.place] }
    }
    const distances = new Map()
    const before = new Map()
    const queue = new Heap()
    const open = (vertex, meters, from) => {
      if (meters >= limit || meters >= (distances.get(vertex) ?? Infinity)) return
      distances.set(vertex, meters)
      before.set(vertex, from)
      queue.push([meters, vertex])
    }
    open(start.segment.from, start.along * start.segment.meters, null)
    open(start.segment.to, (1 - start.along) * start.segment.meters, null)
    const exits = [[end.segment.from, end.along * end.segment.meters], [end.segment.to, (1 - end.along) * end.segment.meters]]
    let best = null
    while (queue.size > 0) {
      const [meters, vertex] = queue.pop()
      if (meters > (distances.get(vertex) ?? Infinity) || meters >= (best?.meters ?? limit)) continue
      for (const [exit, toEnd] of exits) {
        if (exit === vertex && meters + toEnd < (best?.meters ?? limit)) best = { meters: meters + toEnd, last: vertex }
      }
      for (const [next, step] of neighbours[vertex]) open(next, meters + step, vertex)
    }
    if (!best) return null
    const trail = []
    for (let vertex = best.last; vertex !== null; vertex = before.get(vertex)) trail.push(vertices[vertex])
    return { meters: best.meters, points: [start.place, ...trail.reverse(), end.place] }
  }

  /** The path along the tracks between the two positions, or null when no acceptable way exists on the bundled ways. */
  return function route(from, to) {
    const straight = metersBetween(from, to)
    const limit = Math.max(straight * METRO_DETOUR_RATIO, straight + 500)
    let best = null
    for (const start of snap(from)) {
      for (const end of snap(to)) {
        const found = shortest(start, end, limit)
        const total = found && found.meters + start.meters + end.meters
        if (found && found.meters >= straight * 0.9 && total < (best?.total ?? Infinity)) best = { total, points: [from, ...found.points, to] }
      }
    }
    return best ? best.points.filter((point, index, all) => index === 0 || metersBetween(all[index - 1], point) > 0.5) : null
  }
}

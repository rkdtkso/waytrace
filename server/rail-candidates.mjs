import { readFileSync } from 'node:fs'
export const railCatalog = JSON.parse(readFileSync(new URL('./data/rail-catalog.json', import.meta.url), 'utf8'))
export const railLines = new Map(railCatalog.lines.map(l => [l.id, l]))
const members = new Map(railCatalog.lines.map(l => [l.id, railCatalog.stations.filter(s => s.lines.includes(l.id))]))
export const meters = (a, b) => {
  const r = Math.PI / 180,
    h =
      Math.sin(((b[1] - a[1]) * r) / 2) ** 2 +
      Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(h)))
}
/** How a line is named beside its city, as in "수도권 4호선". */
export const railLineLabel = line =>
  line.region === '수도권' || ['부산', '대구', '광주', '대전'].includes(line.region) ? `${line.region} ${line.name}` : line.name
/** The catalog lines among `ids`, named for people. */
export const railLineLabels = ids => ids.flatMap(id => (railLines.has(id) ? [railLineLabel(railLines.get(id))] : []))
/** Lines the owner said they have ridden score a little higher, since the owner is likelier to have taken them. */
const OWNER_LINE_BONUS = 8
const shared = (a, b) => (members.get(a) || []).filter(s => s.lines.includes(b))
const nearby = (p, radius) =>
  railCatalog.stations
    .map(s => ({ s, d: meters(s.coordinate, p) }))
    .filter(x => x.d <= radius)
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
export function observedRailStations(points) {
  const step = Math.max(1, Math.ceil(points.length / 24))
  return points
    .filter((_, i) => i % step === 0 || i === points.length - 1)
    .map(p => ({
      coordinate: p.map(v => +v.toFixed(4)),
      nearby: nearby(p, 1500)
        .slice(0, 2)
        .map(({ s, d }) => ({ name: s.name, region: s.region, distanceMeters: Math.round(d) })),
    }))
}

/** How far from where a ride began and ended a station still counts as the one it started from or arrived at. */
const standardReach = journey => (journey.mode === 'train' ? 1500 : 1000)
/** A ride with no line at the standard reach is tried again this far out, since a position taken just before boarding or after alighting can sit well away from the station. */
export const WIDE_STATION_REACH_METERS = 3000

/** Infer possible line memberships and transfers, never fabricate track geometry or train numbers. */
export function railCandidates(journey, ownerLines = new Set()) {
  const standard = candidatesWithin(journey, ownerLines, standardReach(journey))
  if (standard.length > 0 || journey.coordinates.length < 2) return standard
  const wide = candidatesWithin(journey, ownerLines, WIDE_STATION_REACH_METERS).map(candidate => ({ ...candidate, widerSearch: true }))
  if (wide.length > 0) return wide
  // A recording can begin with a position that is not where the ride began, so the ends of the drawn shape are tried last.
  const shape = (journey.geometry?.paths ?? []).filter(path => path.length >= 2)
  if (shape.length === 0) return []
  const ends = [shape[0][0], shape.at(-1).at(-1)]
  return candidatesWithin({ ...journey, coordinates: ends }, ownerLines, standardReach(journey)).map(candidate => ({ ...candidate, fromDrawnShape: true }))
}

function candidatesWithin(journey, ownerLines, reach) {
  const points = journey.coordinates
  if (points.length < 2) return []
  const starts = nearby(points[0], reach),
    ends = nearby(points.at(-1), reach)
  const candidates = []
  for (const a of starts)
    for (const b of ends) {
      if (a.s.id === b.s.id) continue
      const direct = a.s.lines.filter(l => b.s.lines.includes(l))
      const sequences = direct.map(l => [l])
      if (!direct.length)
        for (const l1 of a.s.lines)
          for (const l2 of b.s.lines) {
            if (shared(l1, l2).length) sequences.push([l1, l2])
            else
              for (const mid of railLines.keys())
                if (mid !== l1 && mid !== l2 && shared(l1, mid).length && shared(mid, l2).length)
                  sequences.push([l1, mid, l2])
          }
      for (const sequence of sequences) {
        let from = a.s,
          legs = [],
          distance = 0
        for (let i = 0; i < sequence.length; i++) {
          const line = railLines.get(sequence[i])
          const to =
            i === sequence.length - 1
              ? b.s
              : shared(sequence[i], sequence[i + 1]).sort(
                  (u, v) =>
                    meters(from.coordinate, u.coordinate) +
                    meters(u.coordinate, b.s.coordinate) -
                    (meters(from.coordinate, v.coordinate) + meters(v.coordinate, b.s.coordinate)),
                )[0]
          if (!to || from.id === to.id) continue
          if (line.kind === 'highspeed' && meters(from.coordinate, to.coordinate) < 30000) {
            legs = []
            break
          }
          distance += meters(from.coordinate, to.coordinate)
          legs.push({
            lineId: line.id,
            lineName: line.name,
            region: line.region,
            from: { id: from.id, name: from.name, coordinate: from.coordinate },
            to: { id: to.id, name: to.name, coordinate: to.coordinate },
            source: line.source,
          })
          from = to
        }
        if (!legs.length || from.id !== b.s.id) continue
        const allStations = [...new Map(sequence.flatMap(id => members.get(id)).map(s => [s.id, s])).values()]
        const deviations = points
          .map(p => Math.min(...allStations.map(s => meters(p, s.coordinate))))
          .sort((a, b) => a - b)
        const median = Math.round(deviations[Math.floor(deviations.length / 2)])
        const score = Math.max(
          0,
          Math.round(100 - (a.d + b.d) / 35 - (legs.length - 1) * 9 - Math.min(20, median / 100)),
        )
        const label = l => railLineLabel({ region: l.region, name: l.lineName })
        const ridden = ownerLines.size > 0 && legs.every(l => ownerLines.has(l.lineId))
        candidates.push({
          id: legs.map(l => `${l.lineId}:${l.from.id}:${l.to.id}`).join('/'),
          lineName: legs.map(label).join(' → '),
          legs,
          score: Math.min(100, score + (ridden ? OWNER_LINE_BONUS : 0)),
          ...(ownerLines.size > 0 ? { usesOwnerLines: ridden } : {}),
          boardingDistanceMeters: Math.round(a.d),
          alightingDistanceMeters: Math.round(b.d),
          minimumDistanceKm: +(distance / 1000).toFixed(1),
          medianStationDistanceMeters: median,
          sourceVersion: railCatalog.version,
        })
      }
    }
  candidates.sort((a, b) => b.score - a.score)
  return candidates.filter((c, i) => candidates.findIndex(o => o.lineName === c.lineName) === i).slice(0, 5)
}

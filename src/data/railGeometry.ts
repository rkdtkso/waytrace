import corridor from './srt-corridor.json'
import type { Coordinate, JourneySegment } from '../types/waytrace'

const meters = (a: Coordinate, b: number[]) => {
  const r = Math.PI / 180
  const h = Math.sin((b[1]-a[1])*r/2)**2 + Math.cos(a[1]*r)*Math.cos(b[1]*r)*Math.sin((b[0]-a[0])*r/2)**2
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** A reviewed public rail corridor can fill a missing shape; recorded fixes stay untouched.
 * Never route a train on roads or invent a line between unconnected station coordinates. */
export function withRailGeometry(journey: JourneySegment): JourneySegment {
  if (!['train', 'subway'].includes(journey.mode) || journey.coordinates.length !== 2 || journey.transit?.legs.length !== 1
    || journey.transit.legs[0].lineId !== corridor.lineId || journey.geometry?.paths.some(p => p.length >= 2)) return journey
  const leg = journey.transit.legs[0]
  const from = corridor.stations.find(s => s.name === leg.from.name)
  const to = corridor.stations.find(s => s.name === leg.to.name)
  if (!from || !to || from.index === to.index || meters(journey.coordinates[0], from.coordinate) > 1000
    || meters(journey.coordinates[1], to.coordinate) > 1000 || meters(leg.from.coordinate, from.coordinate) > 700 || meters(leg.to.coordinate, to.coordinate) > 700) return journey
  const path = corridor.coordinates.slice(Math.min(from.index, to.index), Math.max(from.index, to.index) + 1).map(p => [p[0], p[1]] as Coordinate)
  if (from.index > to.index) path.reverse()
  return { ...journey, geometry: { source: 'rail', paths: [path] } }
}

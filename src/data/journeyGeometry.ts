import type { Coordinate, JourneyGeometry, JourneySegment, TransportMode } from '../types/waytrace'

export interface TimedFix { time: number; point: Coordinate }

export function distanceMeters(a: Coordinate, b: Coordinate): number {
  const rad = Math.PI / 180
  const h = Math.sin((b[1] - a[1]) * rad / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Two recorded fixes of one ride are joined unless the pair is implausible for that way of travelling.
 * Google samples a few fixes per ride, so subway, bus and car fixes are often several kilometres and
 * many minutes apart. Only a leap no vehicle makes, or a silence of hours, leaves a break.
 */
const CONNECTION_LIMITS: Record<TransportMode, { legMeters: number; gapMinutes: number; maxKmh: number }> = {
  walk: { legMeters: 2000, gapMinutes: 30, maxKmh: 18 },
  bus: { legMeters: 20000, gapMinutes: 40, maxKmh: 180 },
  car: { legMeters: 60000, gapMinutes: 60, maxKmh: 200 },
  subway: { legMeters: 40000, gapMinutes: 60, maxKmh: 150 },
  train: { legMeters: 400000, gapMinutes: 240, maxKmh: 420 },
  flight: { legMeters: 20000000, gapMinutes: 720, maxKmh: 1300 },
  unknown: { legMeters: 10000, gapMinutes: 30, maxKmh: 200 },
}
/** Below this distance an apparent speed only reflects GPS noise. */
const JITTER_METERS = 30

/** A long missing interval or an impossible jump must not become a straight line. */
export function recordedGeometry(fixes: TimedFix[], mode: TransportMode): JourneyGeometry {
  const limits = CONNECTION_LIMITS[mode]
  const paths: Coordinate[][] = []
  let path: Coordinate[] = []
  const flush = () => { if (path.length >= 2) paths.push(path); path = [] }
  for (let i = 0; i < fixes.length; i++) {
    if (i > 0) {
      const meters = distanceMeters(fixes[i - 1].point, fixes[i].point)
      const gap = fixes[i].time - fixes[i - 1].time
      const tooFast = meters > JITTER_METERS && (gap <= 0 || meters / gap * 3600 > limits.maxKmh)
      if (gap > limits.gapMinutes * 60000 || meters > limits.legMeters || tooFast) flush()
    }
    if (!path.length || distanceMeters(path[path.length - 1], fixes[i].point) > 1) path.push(fixes[i].point)
  }
  flush()
  return { source: 'recorded', paths }
}

export function journeyPaths(journey: JourneySegment): Coordinate[][] {
  if (journey.geometry?.source === 'stops' && journey.bus?.gpsGeometry) return journey.bus.gpsGeometry.paths.filter(path => path.length >= 2)
  if (journey.geometry) return journey.geometry.paths.filter(path => path.length >= 2)
  // Older records with only endpoints contain no evidence of the intervening route.
  if (journey.coordinates.length < 3 || journey.bus) return []
  return [journey.coordinates]
}

export function needsRoadGeometry(journey: JourneySegment): boolean {
  if (!['walk', 'car', 'bus'].includes(journey.mode) || journey.coordinates.length < 2 || journey.geometry?.source === 'road') return false
  if (journey.bus || journey.geometry?.source === 'stops' || journeyPaths(journey).length !== 1 || journey.coordinates.length < 3) return true
  const threshold = journey.mode === 'walk' ? 80 : 200
  return journey.coordinates.some((p, i) => i > 0 && distanceMeters(journey.coordinates[i - 1], p) > threshold)
}

/** Only observed points or identified bus stops are sent as waypoints; no invented fixes. */
export function roadWaypoints(journey: JourneySegment): Coordinate[] {
  const points = journey.coordinates.filter((p, i, all) => i === 0 || distanceMeters(all[i - 1], p) > 2)
  if (points.length <= 80) return points
  return Array.from({ length: 80 }, (_, i) => points[Math.round(i * (points.length - 1) / 79)])
}

export function geometryKey(journey: JourneySegment): string {
  return JSON.stringify([journey.mode, roadWaypoints(journey).map(point => point.map(n => +n.toFixed(6)))])
}

/** Keep inferred road detours inside the map without changing recorded endpoints. */
export function journeyMapCoordinates(journey: JourneySegment): Coordinate[] {
  return journey.geometry && ['road', 'rail'].includes(journey.geometry.source) ? [...journey.coordinates, ...journeyPaths(journey).flat()] : journey.coordinates
}

export function roadExtentKey(segments: JourneySegment[]): string {
  return segments.filter(j => j.geometry && ['road', 'rail'].includes(j.geometry.source)).map(j => `${j.id}:${j.geometry!.source}:${j.geometry!.paths.map(path => path.length).join('.')}`).join(',')
}

const LINE_WIDTH: Record<TransportMode, number> = { train: 5.8, subway: 4.8, bus: 4.4, car: 3.8, flight: 3.4, walk: 2.8, unknown: 2.8 }
const OVERVIEW_LINE_WIDTH: Record<TransportMode, number> = { train: 4.2, subway: 3.8, bus: 3.6, car: 3.2, flight: 2.8, walk: 2.4, unknown: 2.4 }

/** Faster and busier ways of travelling are drawn thicker, so they read apart even where the colours are close. */
export function routeLineWidth(mode: TransportMode, { selected, overview }: { selected: boolean; overview: boolean }): number {
  if (overview) return OVERVIEW_LINE_WIDTH[mode]
  return LINE_WIDTH[mode] + (selected ? 1.4 : 0)
}

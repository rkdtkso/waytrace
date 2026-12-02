import type { BusCandidateRoute, BusDetails, BusStop, Coordinate, JourneySegment } from '../types/waytrace'
import { cityName } from './tagoCities'
import type { IndexedRoute, RouteStop, RouteSummary } from './tagoClient'

/** A stop farther than this from the recorded boarding or alighting point is not treated as the one used. */
export const MAX_STOP_DISTANCE_METERS = 400
const MAX_SHOWN_CANDIDATES = 5
/** A bus ride shorter than this is more likely a misdetected movement than a ride between two stops. */
const MIN_RIDE_METERS = 300
const DISTANCE_WEIGHT = 0.65
const LENGTH_WEIGHT = 0.35
/** Minutes a bus may run after its last departure from the first stop. */
const SERVICE_TAIL_MINUTES = 150
const OUT_OF_SERVICE_PENALTY = 30
const CONFIDENT_SCORE = 75
const CONFIDENT_GAP = 12
const EARTH_RADIUS_METERS = 6371008.8

export function haversineMeters(a: Coordinate, b: Coordinate): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180
  const deltaLat = toRadians(b[1] - a[1])
  const deltaLng = toRadians(b[0] - a[0])
  const h = Math.sin(deltaLat / 2) ** 2 + Math.cos(toRadians(a[1])) * Math.cos(toRadians(b[1])) * Math.sin(deltaLng / 2) ** 2
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h))
}

export interface RouteCandidate {
  route: RouteSummary
  boardingStop: RouteStop
  alightingStop: RouteStop
  /** Stops of the route from the boarding stop to the alighting stop, both included. */
  stopsBetween: RouteStop[]
  boardingDistanceMeters: number
  alightingDistanceMeters: number
  /** True when the ride took place outside the hours the route runs. */
  isOutsideServiceHours: boolean
  /** 0 to 100 */
  score: number
}

export type EstimateOutcome =
  | { status: 'estimated'; candidates: RouteCandidate[] }
  | { status: 'no-stops' | 'no-route'; message: string }

interface StopPair {
  boardingIndex: number
  alightingIndex: number
  boardingDistance: number
  alightingDistance: number
}

/** Finds the pair of stops on one route that lies closest to the two recorded points while the bus still runs from the first to the second. */
function bestStopPair(stops: RouteStop[], start: Coordinate, end: Coordinate): StopPair | null {
  let best: StopPair | null = null
  let closestBoardingIndex = -1
  let closestBoardingDistance = Infinity

  for (let index = 0; index < stops.length; index++) {
    const alightingDistance = haversineMeters(stops[index].coordinate, end)
    const isReachable = closestBoardingIndex >= 0 && closestBoardingDistance <= MAX_STOP_DISTANCE_METERS && alightingDistance <= MAX_STOP_DISTANCE_METERS
    if (isReachable && (best === null || closestBoardingDistance + alightingDistance < best.boardingDistance + best.alightingDistance)) {
      best = { boardingIndex: closestBoardingIndex, alightingIndex: index, boardingDistance: closestBoardingDistance, alightingDistance }
    }
    const boardingDistance = haversineMeters(stops[index].coordinate, start)
    if (boardingDistance < closestBoardingDistance) {
      closestBoardingIndex = index
      closestBoardingDistance = boardingDistance
    }
  }

  return best
}

function pathLengthMeters(stops: RouteStop[]): number {
  let total = 0
  for (let index = 0; index < stops.length - 1; index++) total += haversineMeters(stops[index].coordinate, stops[index + 1].coordinate)
  return total
}

function scoreCandidate(boardingDistance: number, alightingDistance: number, pathMeters: number, recordedMeters: number): number {
  const distanceScore = Math.max(0, 1 - (boardingDistance + alightingDistance) / (2 * MAX_STOP_DISTANCE_METERS))
  const lengthRatio = pathMeters / Math.max(recordedMeters, 1)
  const lengthScore = Math.max(0, 1 - Math.abs(Math.log(lengthRatio)) / Math.log(2))
  return Math.round(100 * (DISTANCE_WEIGHT * distanceScore + LENGTH_WEIGHT * lengthScore))
}

function minutesOfDay(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

/** Whether a ride at this clock time falls outside the hours a route is known to run. Unknown hours never count against a route. */
function isOutsideServiceHours(route: RouteSummary, rideStartTime: string): boolean {
  const ride = minutesOfDay(rideStartTime)
  const first = route.firstDepartureMinutes
  const last = route.lastDepartureMinutes
  if (ride === null || first === null || last === null || (first === 0 && last === 0)) return false
  const latestPass = last + SERVICE_TAIL_MINUTES
  // A route that runs past midnight has its last departure after 24:00 on the same service day.
  const candidates = [ride, ride + 24 * 60]
  return !candidates.some((minute) => minute >= first && minute <= latestPass)
}

/** "543(덕하 출발)" is a variant of route 543. The number without the note is what riders know the bus by. */
export function baseRouteNumber(routeNo: string): string {
  return routeNo.replace(/\s*\(.*\)\s*$/, '').trim() || routeNo
}

/** Estimates which bus routes serve a bus ride recorded as a start point, an end point and a distance. */
export function estimateBusRoute(journey: JourneySegment, routes: IndexedRoute[]): EstimateOutcome {
  const start = journey.coordinates[0]
  const end = journey.coordinates[journey.coordinates.length - 1]
  if (!start || !end) return { status: 'no-stops', message: '이 구간에는 출발·도착 좌표가 없습니다.' }

  const recordedMeters = journey.distanceKm * 1000
  if (recordedMeters < MIN_RIDE_METERS) return { status: 'no-route', message: '이동 거리가 너무 짧아 노선을 추정하지 않았습니다.' }
  let reachesStart = false
  let reachesEnd = false
  const candidates: RouteCandidate[] = []

  for (const { route, stops } of routes) {
    for (const stop of stops) {
      if (!reachesStart && haversineMeters(stop.coordinate, start) <= MAX_STOP_DISTANCE_METERS) reachesStart = true
      if (!reachesEnd && haversineMeters(stop.coordinate, end) <= MAX_STOP_DISTANCE_METERS) reachesEnd = true
    }
    const pair = bestStopPair(stops, start, end)
    if (!pair) continue

    const stopsBetween = stops.slice(pair.boardingIndex, pair.alightingIndex + 1)
    const outside = isOutsideServiceHours(route, journey.startTime)
    const baseScore = scoreCandidate(pair.boardingDistance, pair.alightingDistance, pathLengthMeters(stopsBetween), recordedMeters)
    candidates.push({
      route,
      boardingStop: stops[pair.boardingIndex],
      alightingStop: stops[pair.alightingIndex],
      stopsBetween,
      boardingDistanceMeters: pair.boardingDistance,
      alightingDistanceMeters: pair.alightingDistance,
      isOutsideServiceHours: outside,
      score: Math.max(0, baseScore - (outside ? OUT_OF_SERVICE_PENALTY : 0)),
    })
  }

  if (!reachesStart || !reachesEnd) {
    return { status: 'no-stops', message: `출발·도착 지점 ${MAX_STOP_DISTANCE_METERS}m 안에서 정류소를 찾지 못했습니다.` }
  }
  if (candidates.length === 0) return { status: 'no-route', message: '두 지점 근처를 순서대로 지나는 노선이 없습니다.' }

  candidates.sort((a, b) => b.score - a.score)
  // The same route number can appear as several route ids (directions, variants). Only the best of them is listed.
  const bestPerRouteNumber = candidates.filter(
    (candidate, index) => candidates.findIndex((other) => baseRouteNumber(other.route.routeNo) === baseRouteNumber(candidate.route.routeNo)) === index
  )
  return { status: 'estimated', candidates: bestPerRouteNumber.slice(0, MAX_SHOWN_CANDIDATES) }
}

/** "급행버스" becomes "급행" because the screens append "버스" themselves. */
function shortBusType(routeType: string): string {
  return routeType.replace(/버스$/, '') || '시내'
}

function describeCandidate(candidate: RouteCandidate): string {
  const direction = candidate.route.startName && candidate.route.endName ? `${candidate.route.startName} → ${candidate.route.endName}` : '노선 정보'
  const variant = candidate.route.routeNo !== baseRouteNumber(candidate.route.routeNo) ? ` (${candidate.route.routeNo})` : ''
  const hours = candidate.isOutsideServiceHours ? ' · 운행 시간 밖' : ''
  return `${direction}${variant} · ${candidate.boardingStop.name} → ${candidate.alightingStop.name}${hours}`
}

/** Writes the estimate into the journey. The best candidate becomes the route shown, the others stay as alternatives. */
export function applyBusEstimate(journey: JourneySegment, candidates: RouteCandidate[]): JourneySegment {
  const [top, runnerUp] = candidates
  const stops: BusStop[] = top.stopsBetween.map((stop, index) => ({
    name: stop.name,
    time: index === 0 ? journey.startTime : index === top.stopsBetween.length - 1 ? journey.endTime : '경유',
    coordinate: stop.coordinate,
    isBoarding: index === 0,
    isAlighting: index === top.stopsBetween.length - 1,
  }))
  const candidateRoutes: BusCandidateRoute[] = candidates.map((candidate) => ({
    routeNumber: baseRouteNumber(candidate.route.routeNo),
    busType: shortBusType(candidate.route.routeType),
    region: cityName(candidate.route.cityCode),
    matchScore: candidate.score,
    description: describeCandidate(candidate),
  }))
  const bus: BusDetails = {
    routeNumber: candidateRoutes[0].routeNumber,
    region: candidateRoutes[0].region,
    busType: candidateRoutes[0].busType,
    boardingStop: top.boardingStop.name,
    alightingStop: top.alightingStop.name,
    stops,
    gpsTrace: journey.bus?.gpsTrace ?? journey.coordinates,
    gpsGeometry: journey.bus?.gpsGeometry ?? journey.geometry,
    gpsMatchPercent: top.score,
    avgDeviationMeters: Math.round((top.boardingDistanceMeters + top.alightingDistanceMeters) / 2),
    candidateRoutes,
  }
  const isClearWinner = top.score >= CONFIDENT_SCORE && (!runnerUp || top.score - runnerUp.score >= CONFIDENT_GAP)

  return {
    ...journey,
    bus,
    originName: top.boardingStop.name,
    destinationName: top.alightingStop.name,
    coordinates: [journey.coordinates[0], ...top.stopsBetween.map((stop) => stop.coordinate), journey.coordinates[journey.coordinates.length - 1]],
    // Stops identify the service; they are not the road shape between stops.
    geometry: { source: 'stops', paths: [] },
    confidence: isClearWinner ? 'high' : 'estimated',
  }
}

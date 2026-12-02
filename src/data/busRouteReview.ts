import type { BusRouteReview, JourneySegment } from '../types/waytrace'
import type { RouteCandidate } from './busRouteEstimator'
import { applyBusEstimate, haversineMeters } from './busRouteEstimator'

export interface BusReviewCandidate {
  routeId: string
  routeNumber: string
  region: string
  direction: string
  boardingStop: string
  alightingStop: string
  stopCount: number
  score: number
  boardingDistanceMeters: number
  alightingDistanceMeters: number
  routeDistanceMeters: number
  outsideServiceHours: boolean
  gps: { count: number; medianDeviationMeters: number; within200mPercent: number }
}

/** Distance to the stop-to-stop corridor is evidence, not proof of a particular bus service. */
function deviation(point: [number, number], a: [number, number], b: [number, number]): number {
  const x = 111320 * Math.cos(point[1] * Math.PI / 180), y = 111320
  const ax = (a[0] - point[0]) * x, ay = (a[1] - point[1]) * y
  const bx = (b[0] - point[0]) * x, by = (b[1] - point[1]) * y
  const dx = bx - ax, dy = by - ay
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(ax + t * dx, ay + t * dy)
}

export function reviewCandidate(journey: JourneySegment, candidate: RouteCandidate): BusReviewCandidate {
  const stops = candidate.stopsBetween
  const fixes = journey.bus?.gpsTrace ?? journey.coordinates
  const deviations = fixes.map(point => {
    let nearest = Infinity
    for (let i = 1; i < stops.length; i++) nearest = Math.min(nearest, deviation(point, stops[i - 1].coordinate, stops[i].coordinate))
    return Math.round(nearest)
  }).sort((a, b) => a - b)
  const length = stops.reduce((sum, stop, i) => sum + (i ? haversineMeters(stops[i - 1].coordinate, stop.coordinate) : 0), 0)
  return {
    routeId: candidate.route.routeId, routeNumber: candidate.route.routeNo, region: candidate.route.cityCode,
    direction: `${candidate.route.startName} → ${candidate.route.endName}`,
    boardingStop: candidate.boardingStop.name, alightingStop: candidate.alightingStop.name, stopCount: stops.length,
    score: candidate.score, boardingDistanceMeters: Math.round(candidate.boardingDistanceMeters), alightingDistanceMeters: Math.round(candidate.alightingDistanceMeters),
    routeDistanceMeters: Math.round(length), outsideServiceHours: candidate.isOutsideServiceHours,
    gps: { count: fixes.length, medianDeviationMeters: deviations[Math.floor(deviations.length / 2)] ?? 0, within200mPercent: fixes.length ? Math.round(deviations.filter(d => d <= 200).length / fixes.length * 100) : 0 },
  }
}

export interface BusReviewTask { date: string; journeyId: string; before: JourneySegment; candidates: BusReviewCandidate[] }

export interface BusReviewResponse {
  reviews: { date: string; journeyId: string; review: BusRouteReview }[]
  cachedCount: number
  modelCalls: number
}

export function applyReviewedBusEstimate(journey: JourneySegment, candidates: RouteCandidate[], review?: BusRouteReview): JourneySegment {
  if (!review) { const result = applyBusEstimate(journey, candidates); delete result.busRouteReview; return result }
  if (review.candidateIndex === null || review.confidence === 'low') {
    const result: JourneySegment = { ...journey, busRouteReview: review, confidence: 'unconfirmed' }
    if (journey.bus) { result.coordinates = journey.bus.gpsTrace; result.geometry = journey.bus.gpsGeometry; delete result.bus }
    return result
  }
  const chosen = candidates[review.candidateIndex]
  if (!chosen) throw new Error('Codex가 선택한 노선 후보를 찾지 못했습니다.')
  return { ...applyBusEstimate(journey, [chosen, ...candidates.filter(candidate => candidate !== chosen)]), busRouteReview: review, confidence: review.confidence === 'high' ? 'high' : 'estimated' }
}

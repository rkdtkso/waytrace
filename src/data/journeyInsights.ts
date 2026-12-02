import type { JourneySegment, TransportMode } from '../types/waytrace'

/** Names the importers use while the real place is still unknown. */
const PLACEHOLDER_NAMES = new Set(['출발 지점', '도착 지점', '경로 시작', '경로 종료', '출발', '도착', ''])

export function isPlaceholderName(name: string): boolean {
  return PLACEHOLDER_NAMES.has(name.trim())
}

/** Above these speeds a ride is unlikely to be the way of travelling it is recorded as. */
const PLAUSIBLE_MAX_KMH: Record<TransportMode, number> = { walk: 12, bus: 90, subway: 100, car: 160, train: 350, flight: 1000, unknown: 1000 }
/** Walking for this long without covering ground usually means the person stayed somewhere. */
const LONG_WALK_MINUTES = 120

export interface JourneyWarning {
  id: 'implausible-speed' | 'long-walk'
  label: string
  detail: string
}

export function averageSpeedKmh(journey: JourneySegment): number {
  return journey.durationMinutes > 0 ? journey.distanceKm / (journey.durationMinutes / 60) : 0
}

/** The ride ends on a later calendar day than it starts. */
export function crossesMidnight(journey: JourneySegment): boolean {
  return journey.endTime < journey.startTime
}

/** Things in the record that look wrong. They help to spot a ride whose way of travelling should be changed. */
export function journeyWarnings(journey: JourneySegment): JourneyWarning[] {
  const warnings: JourneyWarning[] = []
  const speed = averageSpeedKmh(journey)
  if (journey.distanceKm >= 1 && speed > PLAUSIBLE_MAX_KMH[journey.mode]) {
    warnings.push({
      id: 'implausible-speed',
      label: '속도 이상',
      detail: `평균 ${Math.round(speed)}km/h로 기록돼 있어 이 이동 수단으로는 너무 빠릅니다. 다른 수단이거나 기록이 섞였을 수 있어요.`,
    })
  }
  if (journey.mode === 'walk' && journey.durationMinutes > LONG_WALK_MINUTES && speed < 2) {
    warnings.push({
      id: 'long-walk',
      label: '오래 걸은 기록',
      detail: `도보가 ${Math.floor(journey.durationMinutes / 60)}시간 넘게 이어지지만 거리는 ${journey.distanceKm}km입니다. 한 곳에 머문 시간이 섞였을 수 있어요.`,
    })
  }
  return warnings
}

/**
 * A manual change of the way of travelling. Details that belong to the old way (bus route, rail line, flight)
 * are dropped, the recorded positions stay, and the ride is marked as confirmed by the owner.
 */
export function withChangedMode(journey: JourneySegment, mode: TransportMode): JourneySegment {
  const {
    bus: _bus,
    busRouteReview: _busRouteReview,
    train: _train,
    flight: _flight,
    subway: _subway,
    transit: _transit,
    transitCandidates: _transitCandidates,
    transitReview: _transitReview,
    transitConfirmation: _transitConfirmation,
    trainRun: _trainRun,
    ...kept
  } = journey
  // A shape worked out for the old mode (a road, a rail corridor or bus stops) no longer applies.
  const derivedGeometry = journey.geometry && journey.geometry.source !== 'recorded' && journey.geometry.source !== 'imported'
  return {
    ...kept,
    mode,
    geometry: derivedGeometry ? { source: 'unavailable', paths: [] } : journey.geometry,
    userCorrected: true,
    confidence: 'confirmed',
  }
}

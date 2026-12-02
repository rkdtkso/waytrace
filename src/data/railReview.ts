import type { DayTimeline, JourneySegment, RailCandidate } from '../types/waytrace'

export type RailReviewEntry = { date: string; journeyId: string; review: NonNullable<JourneySegment['transitReview']>; candidates: RailCandidate[] }

export const pendingRailTargets = (days: DayTimeline[]) => days.flatMap(day => day.items.flatMap(item =>
  item.kind === 'journey' && ['train', 'subway'].includes(item.journey.mode) && !item.journey.userCorrected && !item.journey.reviewDismissed && !item.journey.train && !item.journey.transit ? [{ date: day.date, journey: item.journey }] : []))

/** Attach the candidate decision while retaining all original positions and display geometry. */
export function applyRailReview(journey: JourneySegment, entry: RailReviewEntry): JourneySegment {
  if (journey.userCorrected) return journey
  const index = entry.review.candidateIndex
  const chosen = index !== null && entry.review.confidence !== 'low' ? entry.candidates[index] : undefined
  if (index !== null && entry.review.confidence !== 'low' && !chosen) throw new Error('선택한 철도 후보가 없습니다.')
  return { ...journey, transitReview: entry.review, transitCandidates: entry.candidates, transit: chosen,
    confidence: chosen ? (entry.review.confidence === 'high' ? 'high' : 'estimated') : 'unconfirmed' }
}

export function railServiceMark(journey: JourneySegment): string | null {
  const legs = journey.transit?.legs
  return legs?.length === 1 && ['SRT', 'KTX'].includes(legs[0].lineId) ? legs[0].lineId : null
}

export function isRailConfirmed(journey: JourneySegment): boolean {
  return Boolean(journey.transit?.legs.length && journey.userCorrected && journey.confidence === 'confirmed' && journey.transitConfirmation?.source === 'user')
}

/** The owner's confirmation establishes the service, never an unrecorded GPS path or train number. */
export function confirmRailJourney(journey: JourneySegment, confirmedAt = new Date().toISOString()): JourneySegment {
  if (!['train', 'subway'].includes(journey.mode) || !journey.transit?.legs.length) throw new Error('확인할 철도 노선을 먼저 선택해 주세요.')
  return { ...journey, userCorrected: true, confidence: 'confirmed', transitConfirmation: { source: 'user', confirmedAt } }
}

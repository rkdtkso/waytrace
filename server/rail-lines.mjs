import { railCandidates } from './rail-candidates.mjs'
import { defaultToKtx } from './rail-defaults.mjs'

const candidateIds = candidates => (candidates ?? []).map(candidate => candidate.id).join('|')

/**
 * Rail rides that have no line yet, whose line was judged before the owner's lines were known, or whose candidate lines were
 * made from other positions than they would be now, as when the ride was joined to a station or the search for stations improved.
 */
export function ridesNeedingRailLine(days, ownerLines = new Set()) {
  return days.flatMap(day => day.items.flatMap(item => {
    const journey = item.kind === 'journey' ? item.journey : null
    const wanted = journey && ['train', 'subway'].includes(journey.mode) && !journey.userCorrected && !journey.reviewDismissed && !journey.train && !journey.transit
      && journey.coordinates.length >= 2 && (!journey.transitReview || (ownerLines.size > 0 && journey.transitReview.ownerLines !== true)
        || candidateIds(journey.transitCandidates) !== candidateIds(railCandidates(journey, ownerLines)))
    return wanted ? [{ date: day.date, journey }] : []
  }))
}

/** Attaches the line Codex chose, or the review alone when it chose none, as the app does when a ride is estimated there. */
function withRailReview(journey, { review, candidates }) {
  const chosen = review.candidateIndex !== null && review.confidence !== 'low' ? candidates[review.candidateIndex] : undefined
  const confidence = chosen ? (review.confidence === 'high' ? 'high' : 'estimated') : 'unconfirmed'
  return { ...journey, transitReview: review, transitCandidates: candidates, ...(chosen ? { transit: chosen } : {}), confidence }
}

/** Writes the reviews into their rides. `entries` hold { date, journeyId, review, candidates }. A ride edited by hand is never touched. */
export function applyRailLineReviews(days, entries) {
  let changed = 0
  const reviews = new Map(entries.map(entry => [`${entry.date}/${entry.journeyId}`, entry]))
  const next = days.map(day => ({
    ...day,
    items: day.items.map(item => {
      const entry = item.kind === 'journey' ? reviews.get(`${day.date}/${item.journey.id}`) : undefined
      if (!entry || item.journey.userCorrected) return item
      changed++
      return { kind: 'journey', journey: withRailReview(item.journey, entry) }
    }),
  }))
  return { days: next, changed }
}

/** Takes the KTX for the long rides that were judged without a line before the KTX was the default, from the candidates saved with them. */
export function applyKtxDefaults(days) {
  let changed = 0
  const next = days.map(day => ({
    ...day,
    items: day.items.map(item => {
      const journey = item.kind === 'journey' ? item.journey : null
      if (!journey || !['train', 'subway'].includes(journey.mode) || journey.userCorrected || journey.transit || !journey.transitReview || !journey.transitCandidates) return item
      const review = defaultToKtx(journey.transitReview, journey.transitCandidates, journey.durationMinutes)
      if (review === journey.transitReview) return item
      changed++
      return { kind: 'journey', journey: withRailReview(journey, { review, candidates: journey.transitCandidates }) }
    }),
  }))
  return { days: next, changed }
}

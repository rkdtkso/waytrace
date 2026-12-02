import type { DayTimeline, JourneySegment } from '../types/waytrace'
import { journeyWarnings } from './journeyInsights'

/** A ride whose route is still unknown, or one whose record looks wrong. */
export type ReviewReason = 'route' | 'record'

export interface ReviewItem {
  date: string
  journey: JourneySegment
  reason: ReviewReason
}

const routeIsUnknown = (journey: JourneySegment): boolean =>
  (journey.mode === 'bus' && !journey.bus) || ((journey.mode === 'train' || journey.mode === 'subway') && !journey.train && !journey.transit && !journey.trainRun)

/** Rides the owner has not settled yet. A ride that was corrected by hand is settled. */
function reviewReason(journey: JourneySegment): ReviewReason | null {
  if (journey.userCorrected) return null
  if (routeIsUnknown(journey)) return 'route'
  return journeyWarnings(journey).length > 0 ? 'record' : null
}

/** Rides that need a look, newest first. `dismissed` chooses between the open ones and the ones the owner skipped. */
export function reviewItems(days: DayTimeline[], dismissed: boolean): ReviewItem[] {
  const items = days.flatMap((day) =>
    day.items.flatMap((item): ReviewItem[] => {
      if (item.kind !== 'journey' || Boolean(item.journey.reviewDismissed) !== dismissed) return []
      const reason = reviewReason(item.journey)
      return reason ? [{ date: day.date, journey: item.journey, reason }] : []
    })
  )
  return items.sort((a, b) => b.date.localeCompare(a.date) || b.journey.startTime.localeCompare(a.journey.startTime))
}

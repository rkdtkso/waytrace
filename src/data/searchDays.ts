import type { DayTimeline } from '../types/waytrace'
import { getDayJourneys } from './geoUtils'

/** Lower-case text of a day that a search query is matched against. */
export function searchableText(day: DayTimeline): string {
  return [
    day.date,
    day.title,
    day.summaryRoute,
    ...day.cities,
    ...day.countries,
    ...getDayJourneys(day).flatMap((journey) => [
      journey.originName,
      journey.destinationName,
      journey.bus?.routeNumber ?? '',
      journey.bus?.boardingStop ?? '',
      journey.bus?.alightingStop ?? '',
      journey.train?.trainType ?? '',
      journey.train?.trainNumber ?? '',
      journey.flight?.airlineName ?? '',
      journey.flight?.flightNumber ?? '',
      journey.flight?.originCode ?? '',
      journey.flight?.destinationCode ?? '',
    ]),
  ]
    .join(' ')
    .toLowerCase()
}

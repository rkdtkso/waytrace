import type { DayTimeline, JourneySegment, StayRecord, TransportMode } from '../types/waytrace'
import { getDayJourneys } from './geoUtils'

export type StatsPeriod = 'month' | 'year' | 'all'

/** City and country names the import could not supply are stored as these placeholders. */
const UNKNOWN_PLACE_NAMES = new Set(['기록 지역', '복원 지역', ''])

export interface PeriodStats {
  dayCount: number
  tripCount: number
  distanceKm: number
  durationMinutes: number
  /** Only places whose name has been looked up are counted. Zero means the names are not known yet. */
  cityCount: number
  countryCount: number
  modeTrips: Record<'subway' | 'bus' | 'train' | 'flight', number>
  carDistanceKm: number
  walkDistanceKm: number
  topBusRoutes: { route: string; region: string; count: number }[]
  topRailLines: { name: string; count: number }[]
  longestRail: { label: string; date: string; km: number } | null
  longestFlight: { label: string; date: string; km: number } | null
  /** Trips per weekday, starting on Monday. */
  weekdayTrips: number[]
}

export function periodKeyOf(date: string, period: StatsPeriod): string {
  if (period === 'month') return date.slice(0, 7)
  if (period === 'year') return date.slice(0, 4)
  return 'all'
}

/** The months or years that hold recorded days, newest first. */
export function availablePeriodKeys(days: DayTimeline[], period: StatsPeriod): string[] {
  return [...new Set(days.map((day) => periodKeyOf(day.date, period)))].sort().reverse()
}

export function daysInPeriod(days: DayTimeline[], period: StatsPeriod, key: string): DayTimeline[] {
  return period === 'all' ? days : days.filter((day) => periodKeyOf(day.date, period) === key)
}

/** 2026-02-26 becomes 2026.2.26. */
export function shortDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return `${year}.${month}.${day}`
}

export function periodLabel(period: StatsPeriod, key: string): string {
  if (period === 'all') return '전체 누적 기록'
  if (period === 'year') return `${key}년`
  const [year, month] = key.split('-')
  return `${year}년 ${Number(month)}월`
}

function rideLabel(journey: JourneySegment): string {
  const legs = journey.transit?.legs
  if (legs?.length) return `${legs[0].from.name} → ${legs[legs.length - 1].to.name}`
  if (journey.train) return `${journey.train.departureStation} → ${journey.train.arrivalStation}`
  if (journey.flight) return `${journey.flight.originCode} → ${journey.flight.destinationCode}`
  return `${journey.startTime} 출발`
}

function railLineName(journey: JourneySegment): string | null {
  if (journey.transit) return journey.transit.lineName
  if (journey.subway) return journey.subway.lineName
  if (journey.train) return journey.train.lineName
  return null
}

function knownStays(days: DayTimeline[]): StayRecord[] {
  return days.flatMap((day) => day.items.flatMap((item) => (item.kind === 'stay' ? [item.stay] : [])))
}

/** Every figure comes from the recorded days. Nothing is added from outside the records. */
export function computeStats(days: DayTimeline[]): PeriodStats {
  const journeyDates = new Map(days.flatMap((day) => getDayJourneys(day).map((journey): [JourneySegment, string] => [journey, day.date])))
  const journeys = [...journeyDates.keys()]
  const stays = knownStays(days)
  const modeTrips = { subway: 0, bus: 0, train: 0, flight: 0 }
  const busCounts = new Map<string, { route: string; region: string; count: number }>()
  const railCounts = new Map<string, number>()
  const weekdayTrips = Array.from({ length: 7 }, () => 0)
  let carDistanceKm = 0
  let walkDistanceKm = 0
  let longestRail: PeriodStats['longestRail'] = null
  let longestFlight: PeriodStats['longestFlight'] = null

  for (const day of days) {
    const [year, month, date] = day.date.split('-').map(Number)
    weekdayTrips[(new Date(year, month - 1, date).getDay() + 6) % 7] += getDayJourneys(day).length
  }

  for (const journey of journeys) {
    const mode: TransportMode = journey.mode
    if (mode === 'subway' || mode === 'bus' || mode === 'train' || mode === 'flight') modeTrips[mode] += 1
    if (mode === 'car') carDistanceKm += journey.distanceKm
    if (mode === 'walk') walkDistanceKm += journey.distanceKm

    if (mode === 'bus' && journey.bus) {
      const key = `${journey.bus.region} ${journey.bus.routeNumber}`
      const known = busCounts.get(key)
      busCounts.set(key, { route: `${journey.bus.routeNumber}번`, region: journey.bus.region, count: (known?.count ?? 0) + 1 })
    }
    if (mode === 'subway' || mode === 'train') {
      const line = railLineName(journey)
      if (line) railCounts.set(line, (railCounts.get(line) ?? 0) + 1)
      if (mode === 'train' && (!longestRail || journey.distanceKm > longestRail.km)) longestRail = { label: rideLabel(journey), date: journeyDates.get(journey) ?? '', km: journey.distanceKm }
    }
    if (mode === 'flight' && (!longestFlight || journey.distanceKm > longestFlight.km)) longestFlight = { label: rideLabel(journey), date: journeyDates.get(journey) ?? '', km: journey.distanceKm }
  }

  const lookedUp = stays.filter((stay) => stay.geocoded)
  const cities = new Set(lookedUp.map((stay) => stay.city).filter((name) => !UNKNOWN_PLACE_NAMES.has(name)))
  const countries = new Set(lookedUp.map((stay) => stay.country).filter((name) => !UNKNOWN_PLACE_NAMES.has(name)))

  return {
    dayCount: days.length,
    tripCount: journeys.length,
    distanceKm: Number(journeys.reduce((sum, journey) => sum + journey.distanceKm, 0).toFixed(1)),
    durationMinutes: journeys.reduce((sum, journey) => sum + journey.durationMinutes, 0),
    cityCount: cities.size,
    countryCount: countries.size,
    modeTrips,
    carDistanceKm: Number(carDistanceKm.toFixed(1)),
    walkDistanceKm: Number(walkDistanceKm.toFixed(1)),
    topBusRoutes: [...busCounts.values()].sort((a, b) => b.count - a.count).slice(0, 5),
    topRailLines: [...railCounts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 5),
    longestRail,
    longestFlight,
    weekdayTrips,
  }
}

/** A short phrase on how a group of days was travelled, for the month and year cards. */
export function describeModes(stats: PeriodStats): string {
  const shares: [string, number][] = [
    ['철도', stats.modeTrips.train],
    ['지하철', stats.modeTrips.subway],
    ['버스', stats.modeTrips.bus],
    ['항공', stats.modeTrips.flight],
  ]
  const top = shares.filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([label]) => label)
  if (top.length > 0) return `${top.join(' · ')} 위주`
  return stats.walkDistanceKm > stats.carDistanceKm ? '도보 위주' : '자동차 위주'
}

import type { DayTimeline, JourneySegment } from '../types/waytrace'
import { INITIAL_DAYS } from './mockData'

/** The built-in sample days. A real import replaces them. */
export function isSampleDay(day: DayTimeline): boolean {
  return INITIAL_DAYS.some((sample) => sample.date === day.date && sample.title === day.title)
}

function isSameRide(a: JourneySegment, b: JourneySegment): boolean {
  const firstA = a.coordinates[0]
  const firstB = b.coordinates[0]
  return a.startTime === b.startTime && a.endTime === b.endTime && Boolean(firstA) && Boolean(firstB) && firstA[0] === firstB[0] && firstA[1] === firstB[1]
}

/** Keeps the bus routes already estimated or corrected on a day when the same file is imported again. */
export function carryOverBusRoutes(previous: DayTimeline, incoming: DayTimeline): DayTimeline {
  const knownRides = previous.items.flatMap((item) => (item.kind === 'journey' && item.journey.mode === 'bus' && item.journey.bus ? [item.journey] : []))
  if (knownRides.length === 0) return incoming

  return {
    ...incoming,
    items: incoming.items.map((item) => {
      if (item.kind !== 'journey' || item.journey.mode !== 'bus') return item
      const known = knownRides.find((ride) => isSameRide(ride, item.journey))
      return known ? { kind: 'journey' as const, journey: { ...item.journey, ...known, id: item.journey.id } } : item
    }),
  }
}

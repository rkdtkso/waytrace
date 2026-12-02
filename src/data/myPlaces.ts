import type { Coordinate, DayTimeline, MyPlace, StayCategory, StayRecord } from '../types/waytrace'
import { distanceMeters } from './journeyGeometry'

export const CATEGORY_LABELS: Record<StayCategory, string> = {
  home: '집',
  campus: '학교',
  cafe: '카페',
  station: '역',
  airport: '공항',
  landmark: '기타',
}

export const RADIUS_CHOICES = [50, 100, 200, 300]
export const DEFAULT_RADIUS_METERS = 100
/** Stays visited at least this often show up as places worth naming. */
const FREQUENT_VISITS = 3
/** About 100 m. Stays in the same cell count as one place. */
const CELL_DEGREES = 0.0009

/** What the place editor starts from. A new place takes its name and spot from a stay or a suggestion. */
export interface PlaceDraft {
  id: string | null
  name: string
  coordinate: Coordinate
  radiusMeters: number
  category: StayCategory
}

export interface FrequentPlace {
  key: string
  name: string
  coordinate: Coordinate
  visits: number
  totalMinutes: number
}

export function draftFromPlace(place: MyPlace): PlaceDraft {
  return { ...place }
}

/** Tapping a stay edits the saved place that named it, or starts a new place at the stay. */
export function draftFromStay(stay: StayRecord, places: MyPlace[]): PlaceDraft {
  const saved = places.find((place) => place.id === stay.placeId)
  if (saved) return draftFromPlace(saved)
  return { id: null, name: stay.placeName, coordinate: stay.coordinate, radiusMeters: DEFAULT_RADIUS_METERS, category: 'landmark' }
}

function allStays(days: DayTimeline[]): StayRecord[] {
  return days.flatMap((day) => day.items.flatMap((item) => (item.kind === 'stay' ? [item.stay] : [])))
}

export function countStaysWithin(days: DayTimeline[], coordinate: Coordinate, radiusMeters: number): number {
  return allStays(days).filter((stay) => distanceMeters(stay.coordinate, coordinate) <= radiusMeters).length
}

/** Places that are visited again and again and have no name of the owner's choosing yet. */
export function frequentPlaces(days: DayTimeline[], limit: number): FrequentPlace[] {
  const groups = new Map<string, StayRecord[]>()
  for (const stay of allStays(days)) {
    if (stay.placeId) continue
    const key = `${Math.round(stay.coordinate[0] / CELL_DEGREES)},${Math.round(stay.coordinate[1] / CELL_DEGREES)}`
    groups.set(key, [...(groups.get(key) ?? []), stay])
  }
  return [...groups.entries()]
    .filter(([, stays]) => stays.length >= FREQUENT_VISITS)
    .map(([key, stays]): FrequentPlace => {
      const names = new Map<string, number>()
      for (const stay of stays) names.set(stay.placeName, (names.get(stay.placeName) ?? 0) + 1)
      const [name] = [...names.entries()].sort((a, b) => b[1] - a[1])[0]
      const lng = stays.reduce((sum, stay) => sum + stay.coordinate[0], 0) / stays.length
      const lat = stays.reduce((sum, stay) => sum + stay.coordinate[1], 0) / stays.length
      return { key, name, coordinate: [lng, lat], visits: stays.length, totalMinutes: stays.reduce((sum, stay) => sum + stay.durationMinutes, 0) }
    })
    .sort((a, b) => b.visits - a.visits || b.totalMinutes - a.totalMinutes)
    .slice(0, limit)
}

export function draftFromFrequentPlace(place: FrequentPlace): PlaceDraft {
  return { id: null, name: place.name, coordinate: place.coordinate, radiusMeters: DEFAULT_RADIUS_METERS, category: 'landmark' }
}

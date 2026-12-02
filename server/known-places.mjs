import { readFileSync } from 'node:fs'
import { HttpError } from './store-errors.mjs'
import { DEFAULT_SUMMARY, endpointsOf, isPlaceholder, metersBetween, summaryRouteOf } from './place-geometry.mjs'

const readData = name => JSON.parse(readFileSync(new URL(`./data/${name}`, import.meta.url), 'utf8'))

const STATION_RADIUS_METERS = 100
const STAY_CATEGORIES = new Set(['home', 'station', 'airport', 'campus', 'cafe', 'landmark'])
const MIN_RADIUS_METERS = 30
const MAX_RADIUS_METERS = 500
const MAX_PLACES = 200
/** A longer stay near a station is more likely a place of its own than the station, so only short stays take a station or airport name. */
const MAX_LANDMARK_STAY_MINUTES = 120
const UNNAMED_STAY = { placeName: '방문 장소', category: 'landmark' }
const RIDE_ENDS = [
  { nameKey: 'originName', idKey: 'originPlaceId', placeholder: '출발 지점', pointOf: journey => endpointsOf(journey)[0] },
  { nameKey: 'destinationName', idKey: 'destinationPlaceId', placeholder: '도착 지점', pointOf: journey => endpointsOf(journey)[1] },
]

let landmarks = null

/** Stations and airports known from public data. They name stays that lie inside them. */
export function landmarkPlaces() {
  if (landmarks) return landmarks
  const stations = readData('rail-catalog.json').stations.map(station => ({
    id: `station:${station.id}`,
    name: station.name.endsWith('역') ? station.name : `${station.name}역`,
    coordinate: station.coordinate,
    radiusMeters: STATION_RADIUS_METERS,
    category: 'station',
    landmark: true,
  }))
  const airports = readData('airports.json').airports.map(airport => ({
    id: `airport:${airport.code}`,
    name: airport.name,
    coordinate: airport.coordinate,
    radiusMeters: airport.radiusMeters,
    category: 'airport',
    landmark: true,
  }))
  landmarks = [...stations, ...airports]
  return landmarks
}

/** Checks a place sent by the app and returns it in the shape that is stored. */
export function validPlace(value) {
  const name = typeof value?.name === 'string' ? value.name.trim() : ''
  const [lng, lat] = Array.isArray(value?.coordinate) ? value.coordinate : []
  const valid = typeof value?.id === 'string' && /^[\w-]{1,64}$/.test(value.id)
    && name.length >= 1 && name.length <= 40
    && Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90
    && Number.isInteger(value.radiusMeters) && value.radiusMeters >= MIN_RADIUS_METERS && value.radiusMeters <= MAX_RADIUS_METERS
    && STAY_CATEGORIES.has(value.category)
  if (!valid) throw new HttpError(400, '장소 이름, 위치, 범위를 확인해 주세요.')
  return { id: value.id, name, coordinate: [lng, lat], radiusMeters: value.radiusMeters, category: value.category }
}

export const placeLimit = MAX_PLACES

const METERS_PER_DEGREE = 111320

/** A cheap box test that rules out far places before the exact distance is worked out. */
function mayCover(place, point) {
  const northSouth = Math.abs(place.coordinate[1] - point[1]) * METERS_PER_DEGREE
  const eastWest = Math.abs(place.coordinate[0] - point[0]) * METERS_PER_DEGREE * Math.cos(point[1] * Math.PI / 180)
  return northSouth <= place.radiusMeters && eastWest <= place.radiusMeters
}

/** The place that covers a point. A place the owner made wins over a station or airport, and the nearest one wins among equals. */
export function nearestPlace(places, point) {
  let best = null
  for (const place of places) {
    if (!mayCover(place, point)) continue
    const distance = metersBetween(place.coordinate, point)
    if (distance > place.radiusMeters) continue
    const rank = place.landmark ? 1 : 0
    if (!best || rank < best.rank || (rank === best.rank && distance < best.distance)) best = { place, rank, distance }
  }
  return best?.place ?? null
}

function relabelStay(stay, places) {
  const candidates = stay.durationMinutes <= MAX_LANDMARK_STAY_MINUTES ? places : places.filter(place => !place.landmark)
  const place = nearestPlace(candidates, stay.coordinate)
  if (place) {
    if (stay.placeId === place.id && stay.placeName === place.name && stay.category === place.category) return stay
    return { ...stay, placeId: place.id, placeName: place.name, category: place.category }
  }
  if (!stay.placeId) return stay
  // The place is gone. The stay goes back to being looked up from the map.
  const { placeId: _removed, ...rest } = stay
  return { ...rest, ...UNNAMED_STAY, geocoded: false }
}

/**
 * A ride end takes the name of a place the owner saved when it was unnamed, named by a place before, or is a walk or a drive.
 * Walks and drives have no stops, while rides by bus, rail or air keep their stop names. A station or airport only names an end
 * that has no name yet, because the stay next to it decides the name otherwise.
 */
function takesPlaceName(journey, end, place) {
  if (journey[end.idKey] || isPlaceholder(journey[end.nameKey])) return true
  return !place.landmark && (journey.mode === 'walk' || journey.mode === 'car')
}

function relabelRide(journey, places) {
  let next = journey
  for (const end of RIDE_ENDS) {
    const place = nearestPlace(places, end.pointOf(journey))
    if (place) {
      if (!takesPlaceName(journey, end, place)) continue
      if (journey[end.idKey] === place.id && journey[end.nameKey] === place.name) continue
      next = { ...next, [end.nameKey]: place.name, [end.idKey]: place.id }
    } else if (journey[end.idKey]) {
      const { [end.idKey]: _removed, ...rest } = next
      next = { ...rest, [end.nameKey]: end.placeholder }
    }
  }
  return next
}

/** A ride that began or ended at a stay that was renamed takes the new name, if it still carries the old one. */
function followNeighbourStays(journey, before, after, index) {
  let next = journey
  RIDE_ENDS.forEach((end, endIndex) => {
    const offset = endIndex === 0 ? -1 : 1
    const oldItem = before[index + offset]
    const newItem = after[index + offset]
    if (oldItem?.kind !== 'stay' || newItem.stay === oldItem.stay || next[end.nameKey] !== oldItem.stay.placeName) return
    next = { ...next, [end.nameKey]: newItem.stay.placeName, ...(newItem.stay.placeId ? { [end.idKey]: newItem.stay.placeId } : {}) }
  })
  return next
}

/**
 * Names stays and rides after the places the owner saved and after stations and airports.
 * It is safe to run again. A stay or ride that already carries the right name is left as it is.
 */
export function applyKnownPlaces(days, myPlaces) {
  const places = [...myPlaces, ...landmarkPlaces()]
  let changed = 0
  let staysChanged = 0
  const next = days.map(day => {
    let touched = false
    const relabelled = day.items.map(item => {
      if (item.kind === 'stay') {
        const stay = relabelStay(item.stay, places)
        if (stay === item.stay) return item
        staysChanged++
        return { kind: 'stay', stay }
      }
      const journey = relabelRide(item.journey, places)
      return journey === item.journey ? item : { kind: 'journey', journey }
    })
    const items = relabelled.map((item, index) => {
      if (item.kind === 'stay') {
        touched ||= item !== day.items[index]
        return item
      }
      const journey = followNeighbourStays(item.journey, day.items, relabelled, index)
      touched ||= journey !== day.items[index].journey
      return journey === item.journey ? item : { kind: 'journey', journey }
    })
    if (!touched) return day
    changed++
    const before = summaryRouteOf(day.items)
    const after = summaryRouteOf(items)
    const summaryFollows = day.summaryRoute === before || day.summaryRoute === DEFAULT_SUMMARY
    return { ...day, items, summaryRoute: summaryFollows && after ? after : day.summaryRoute }
  })
  return { days: next, changed, staysChanged }
}

import { endpointsOf, metersBetween } from './place-geometry.mjs'
import { around } from './dwell.mjs'
import { railCandidates, railCatalog } from './rail-candidates.mjs'

/** Raised whenever the question put to Codex improves, so rides judged under an older one are asked about again. */
export const MODE_REVIEW_VERSION = 2
/** Google often labels a train or subway ride as a passenger vehicle, most of all where its positions are sparse. */
const TRANSIT_PLACE_CATEGORIES = new Set(['station', 'airport'])
const TRANSIT_NAME = /역$|역\s|터미널|공항/
/** A gap this wide between a ride and the place before or after it means part of the trip was not recorded. */
const UNRECORDED_GAP_METERS = 10000
/** A long drive whose positions keep to the stations of a railway is looked at even when no stay is at a station. */
const ALONG_RAIL_MIN_KM = 8
const ALONG_RAIL_MIN_PERCENT = 60
const STATION_RADIUS_METERS = 1500
/** A ride between two different stations at least this far apart, in about the time a train takes, may well have been one. */
const BETWEEN_STATIONS_RADIUS_METERS = 500
const BETWEEN_STATIONS_MIN_KM = 1.2
/** Google's long bus rides are looked at too, since they are often the train on a parallel route. */
const LONG_BUS_KM = 20
const RAIL_MODES = ['train', 'subway']
const CHANGEABLE_MODES = [...RAIL_MODES, 'bus']

const lastPlace = item => (item?.kind === 'stay' ? item.stay.coordinate : item ? endpointsOf(item.journey)[1] : null)
const firstPlace = item => (item?.kind === 'stay' ? item.stay.coordinate : item ? endpointsOf(item.journey)[0] : null)
const gapMeters = (from, to) => (from && to ? metersBetween(from, to) : 0)

/** The railway stations within reach of the recorded positions, nearest first, and how many positions have one in reach. */
function stationsAlongPath(coordinates) {
  const nearest = new Map()
  let positionsNearStation = 0
  for (const point of coordinates) {
    const reach = railCatalog.stations.map(station => ({ station, meters: metersBetween(station.coordinate, point) })).filter(entry => entry.meters <= STATION_RADIUS_METERS)
    positionsNearStation += reach.length > 0 ? 1 : 0
    for (const { station, meters } of reach) nearest.set(station.name, { name: station.name, lines: station.lines, closestMeters: Math.min(meters, nearest.get(station.name)?.closestMeters ?? Infinity) })
  }
  const stations = [...nearest.values()].sort((a, b) => a.closestMeters - b.closestMeters).slice(0, 8).map(entry => ({ ...entry, closestMeters: Math.round(entry.closestMeters) }))
  return { stations, positionsNearStationPercent: Math.round(positionsNearStation / coordinates.length * 100) }
}

/** The distance between the two ends of a ride when each is at a different station, and 0 when they are not. */
function stationPairKm(journey) {
  const [origin, destination] = endpointsOf(journey)
  const stationAt = point => railCatalog.stations.find(station => metersBetween(station.coordinate, point) <= BETWEEN_STATIONS_RADIUS_METERS)
  const [from, to] = [stationAt(origin), stationAt(destination)]
  return from && to && from.id !== to.id ? metersBetween(origin, destination) / 1000 : 0
}

/** Google car rides, and long bus rides, that touch a station, terminal or airport, keep to a railway or sit far from their neighbours, and have not been reviewed. */
export function ridesToReview(days) {
  return days.flatMap(day => day.items.flatMap((item, index) => {
    const journey = item.kind === 'journey' ? item.journey : null
    const reviewable = journey && !journey.userCorrected && (journey.modeReview?.version ?? 1) < MODE_REVIEW_VERSION && journey.coordinates.length >= 2
      && (journey.mode === 'car' || (journey.mode === 'bus' && journey.distanceKm >= LONG_BUS_KM))
    if (!reviewable) return []
    const [previous, next] = [day.items[index - 1], day.items[index + 1]]
    const [origin, destination] = endpointsOf(journey)
    const besideTransit = [previous, next].some(neighbour => neighbour?.kind === 'stay' && TRANSIT_PLACE_CATEGORIES.has(neighbour.stay.category))
      || TRANSIT_NAME.test(journey.originName) || TRANSIT_NAME.test(journey.destinationName)
    const unrecorded = gapMeters(lastPlace(previous), origin) > UNRECORDED_GAP_METERS || gapMeters(destination, firstPlace(next)) > UNRECORDED_GAP_METERS
    const alongRail = journey.distanceKm >= ALONG_RAIL_MIN_KM && stationsAlongPath(journey.coordinates).positionsNearStationPercent >= ALONG_RAIL_MIN_PERCENT
    const betweenStations = journey.mode === 'car' && railCandidates({ ...journey, mode: 'subway' }).length > 0 && stationPairKm(journey) >= BETWEEN_STATIONS_MIN_KM
    return besideTransit || unrecorded || alongRail || betweenStations ? [{ date: day.date, journey }] : []
  }))
}

const roundedKm = meters => Math.round(meters / 100) / 10

/** What Codex is shown about each ride under `keys` ("date/id"), taken from the days as they were recorded. */
export function modeReviewTasks(days, keys, ownerLines = new Set()) {
  return days.flatMap(day => day.items.flatMap((item, index) => {
    const journey = item.kind === 'journey' ? item.journey : null
    const taskId = journey ? `${day.date}/${journey.id}` : ''
    if (!keys.has(taskId)) return []
    const [previous, next] = [day.items[index - 1], day.items[index + 1]]
    const [origin, destination] = endpointsOf(journey)
    const pathMeters = journey.coordinates.reduce((sum, point, i) => sum + (i ? metersBetween(journey.coordinates[i - 1], point) : 0), 0)
    return [{
      taskId, date: day.date, weekday: day.weekdayLabel, recordedMode: journey.mode, recordedStart: journey.startTime, recordedEnd: journey.endTime, recordedMinutes: journey.durationMinutes,
      googleDistanceKm: journey.distanceKm, positionCount: journey.coordinates.length, positionPathKm: roundedKm(pathMeters),
      gapFromPreviousPlaceKm: roundedKm(gapMeters(lastPlace(previous), origin)), gapToNextPlaceKm: roundedKm(gapMeters(destination, firstPlace(next))),
      origin: journey.originName, destination: journey.destinationName, previous: around(previous), next: around(next), ...stationsAlongPath(journey.coordinates),
      railOptions: railCandidates({ ...journey, mode: 'subway' }, ownerLines).slice(0, 3).map(option => ({ line: option.lineName, score: option.score, ...(ownerLines.size > 0 ? { usesOwnerLines: option.usesOwnerLines } : {}) })),
    }]
  }))
}

/** Whether a review turns the ride into another way of travelling. A doubtful answer leaves the ride as Google recorded it. */
export const changesMode = (review, journey) => CHANGEABLE_MODES.includes(review.mode) && review.mode !== journey.mode && review.confidence !== 'low'
/** Whether a review turns the ride into a rail ride, whose time is all travel and so is never split into a stay. */
export const becomesRail = (review, journey) => changesMode(review, journey) && RAIL_MODES.includes(review.mode)

/**
 * Writes what Codex judged into the rides, by "date/id". Every reviewed ride keeps the review, so it is asked about again
 * only when the question improves. A ride that becomes a rail ride loses the bus details and any shape that was not recorded,
 * and the rail steps that follow fit it to the tracks. A ride edited by hand is never touched.
 */
export function applyModeReviews(days, reviews) {
  let changed = 0
  const next = days.map(day => ({
    ...day,
    items: day.items.map(item => {
      const review = item.kind === 'journey' ? reviews.get(`${day.date}/${item.journey.id}`) : undefined
      if (!review || item.journey.userCorrected || (item.journey.modeReview?.version ?? 1) >= MODE_REVIEW_VERSION) return item
      changed++
      const { journey } = item
      const modeReview = { version: MODE_REVIEW_VERSION, recordedMode: journey.modeReview?.recordedMode ?? journey.mode, confidence: review.confidence, reason: review.reason }
      if (!changesMode(review, journey)) return { kind: 'journey', journey: { ...journey, modeReview } }
      const { geometry, bus, ...withoutRoute } = journey
      const routeKept = RAIL_MODES.includes(review.mode) ? { ...withoutRoute, ...(geometry?.source === 'recorded' ? { geometry } : {}) } : journey
      return { kind: 'journey', journey: { ...routeKept, mode: review.mode, modeReview } }
    }),
  }))
  return { days: next, changed }
}

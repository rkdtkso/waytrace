import { metersBetween } from './place-geometry.mjs'

/** Positions closer than this are one stretch on the tracks already, and further apart are joined by a straight line that hides the way. */
export const MIN_GAP_METERS = 1000
/** A longer stretch would take a long route of its own, and the service would choose a line by length alone. */
export const MAX_GAP_METERS = 200000
/** A place this close to either end of a stretch is the end itself and no change of line along it. */
const MAX_ENDPOINT_SNAP_METERS = 300
/** A ride recorded with its two ends only has no line drawn at all, so even a short stretch between them is fitted. */
const SOLE_STRETCH_MIN_GAP_METERS = 200
/** Raised when rides can be fitted that could not be before, so rides checked under an older version are fitted again. Version 2 follows subway lines on bundled track ways, and version 3 also tries the stretches a shape kept straight and runs a stretch through the station where the ride's line changed. */
export const RAIL_FIT_VERSION = 3

/** The stretches of a journey that were recorded as separate shapes, or as the recorded positions in a single shape. */
const recordedPaths = journey => (journey.geometry?.paths?.some(path => path.length >= 2) ? journey.geometry.paths : [journey.coordinates])

/** A station where the chosen line of a ride changes counts as lying along a stretch when going through it adds no more than this share to the way. */
const TRANSFER_DETOUR_RATIO = 1.3

/** The stations where the ride's chosen lines change that lie along the straight line between two positions, nearest to `from` first. */
function transfersAlong(journey, from, to) {
  const direct = metersBetween(from, to)
  return (journey.transit?.legs ?? []).slice(1)
    .map(leg => leg.from.coordinate)
    .filter(station => metersBetween(from, station) > MAX_ENDPOINT_SNAP_METERS && metersBetween(station, to) > MAX_ENDPOINT_SNAP_METERS
      && metersBetween(from, station) + metersBetween(station, to) <= direct * TRANSFER_DETOUR_RATIO)
    .sort((a, b) => metersBetween(from, a) - metersBetween(from, b))
}

/**
 * Every straight line of a rail ride that spans enough ground to be hiding the way along the tracks. Where the ride changed from
 * one line to another between its two positions, the way runs through the station where it changed (`via`), since no way along
 * the tracks of one line reaches the other.
 */
export function railGaps(journey) {
  const paths = recordedPaths(journey)
  const minimum = paths.length === 1 && paths[0].length === 2 ? SOLE_STRETCH_MIN_GAP_METERS : MIN_GAP_METERS
  return paths.flatMap((path, pathIndex) => path.flatMap((point, index) => {
    if (index === 0) return []
    const distance = metersBetween(path[index - 1], point)
    return distance >= minimum && distance <= MAX_GAP_METERS ? [{ pathIndex, index, from: path[index - 1], to: point, via: transfersAlong(journey, path[index - 1], point) }] : []
  }))
}

/** How many stretches of the ride's drawn shape an earlier fitting followed along the tracks. */
const fittedBefore = journey => (journey.geometry?.source === 'rail' ? journey.geometry.routed?.stretches ?? 0 : 0)
const checkedThisVersion = journey => (journey.railFitVersion ?? 0) >= RAIL_FIT_VERSION

/**
 * A rail ride that still has a long straight stretch and has not been looked at by this version of the fitting. A shape whose
 * stretches all follow the tracks, or a ride set by hand, is left alone. A shape that kept some straight stretches is tried again
 * for those, since the stretches the fitting could not follow before may be followed now.
 */
export function ridesNeedingRailShape(days) {
  return days.flatMap(day => day.items.flatMap(item => {
    const journey = item.kind === 'journey' ? item.journey : null
    const wanted = journey && (journey.mode === 'train' || journey.mode === 'subway') && !journey.userCorrected && !checkedThisVersion(journey)
      && journey.coordinates.length >= 2 && railGaps(journey).length > 0
    return wanted ? [{ date: day.date, journey }] : []
  }))
}

/**
 * The shape of a ride with every routed stretch following the tracks and every other stretch left as it was recorded.
 * `routed` maps "pathIndex:index" to the path found for that stretch, or null when none was acceptable.
 */
export function buildRailShape(journey, routed) {
  let routedCount = 0
  let keptCount = 0
  const paths = recordedPaths(journey).map((path, pathIndex) => path.flatMap((point, index) => {
    if (index === 0) return [point]
    const found = routed.get(`${pathIndex}:${index}`)
    if (found === undefined) return [point]
    if (found === null) { keptCount++; return [point] }
    routedCount++
    // The recorded positions stay as the ends. Only the way between them follows the tracks.
    return [...found.slice(1, -1), point]
  }))
  return { paths, routedCount, keptCount }
}

/** Writes the fitted shapes into rides that still lack one. Every ride that was asked about is marked as checked. */
export function applyRailShapes(days, shapes) {
  let changed = 0
  const next = days.map(day => ({
    ...day,
    items: day.items.map(item => {
      const shape = item.kind === 'journey' ? shapes.get(`${day.date}/${item.journey.id}`) : undefined
      if (!shape || checkedThisVersion(item.journey) || item.journey.userCorrected) return item
      changed++
      const journey = shape.routedCount > 0
        ? { ...item.journey, railChecked: true, railFitVersion: RAIL_FIT_VERSION, geometry: { source: 'rail', paths: shape.paths, routed: { stretches: fittedBefore(item.journey) + shape.routedCount, straight: shape.keptCount } } }
        : { ...item.journey, railChecked: true, railFitVersion: RAIL_FIT_VERSION }
      return { kind: 'journey', journey }
    }),
  }))
  return { days: next, changed }
}

const pathLengthKm = path => path.reduce((sum, point, index) => sum + (index ? metersBetween(path[index - 1], point) : 0), 0) / 1000

/**
 * Lets the distance of a rail ride follow the route fitted to its tracks. Google gives the distance between the few positions it
 * recorded, which is a fraction of the trip when most of it went unrecorded. The longer of the two stands, the distance
 * Google gave is kept in `recordedDistanceKm`, and a ride edited by hand is never touched. Running this again changes nothing.
 */
export function applyRailDistances(days) {
  let changed = 0
  const next = days.map(day => ({
    ...day,
    items: day.items.map(item => {
      const journey = item.kind === 'journey' ? item.journey : null
      if (!journey || journey.userCorrected || journey.geometry?.source !== 'rail') return item
      const recordedKm = journey.recordedDistanceKm ?? journey.distanceKm
      const routeKm = journey.geometry.paths.reduce((sum, path) => sum + pathLengthKm(path), 0)
      const distanceKm = Math.max(recordedKm, Number(routeKm.toFixed(1)))
      if (distanceKm === journey.distanceKm) return item
      changed++
      return { kind: 'journey', journey: { ...journey, distanceKm, recordedDistanceKm: recordedKm } }
    }),
  }))
  return { days: next, changed }
}

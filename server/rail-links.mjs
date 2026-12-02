import { endpointsOf, metersBetween } from './place-geometry.mjs'
import { railCandidates, railCatalog, railLines } from './rail-candidates.mjs'
import { shiftClock } from './dwell.mjs'

/** A place within this far of a station counts as the station. */
const STATION_REACH_METERS = 600
/** A jump between two neighbouring items shorter than this is left to the usual rail fitting. */
const MIN_LINK_METERS = 5000
/** A shorter jump is still joined when the recorded position at that end of the ride is a stray, lying at least MIN_LINK_METERS from the drawn shape, since then the usual fitting never reaches the station. */
const MIN_STRAY_LINK_METERS = 1000
/** A hidden leg is only made for a jump this long, since a shorter one is more likely a walk or a short ride that went unrecorded. */
const HIDDEN_LEG_MIN_METERS = 15000
const MAX_LINK_METERS = 200000
/** No train on these lines averages more than this over a ride, so a ride that would need more cannot hold the jump. */
const MAX_RAIL_KMH = 320
/** Average speeds of a ride over the whole way, with the stops, by the kind of line. A metro line that is ridden for fifteen kilometres or more is a suburban one, which runs faster than the city lines. */
const LEG_SPEEDS = { highspeed: { kmh: 200, mode: 'train' }, conventional: { kmh: 80, mode: 'train' }, regional: { kmh: 60, mode: 'train' }, metro: { kmh: 50, mode: 'subway' } }
/** A stay that holds a hidden leg must keep at least this long. */
const STAY_KEPT_MINUTES = 5
/** Rail lines are longer than the straight line between their stations. */
const ROUTE_FACTOR = 1.15
const BOARDING_MINUTES = 4

const isRailRide = item => item.kind === 'journey' && ['train', 'subway'].includes(item.journey.mode) && !item.journey.userCorrected
const stationAt = point => railCatalog.stations.map(station => ({ station, meters: metersBetween(station.coordinate, point) })).filter(entry => entry.meters <= STATION_REACH_METERS).sort((a, b) => a.meters - b.meters)[0]?.station
const stationName = station => (station.name.endsWith('역') ? station.name : `${station.name}역`)
const itemKey = item => (item.kind === 'stay' ? item.stay.id : item.journey.id)

/** Where a ride really begins and ends on the map, which for a ride with a drawn shape is the shape and not the first position given. */
function routeEnds(journey) {
  const paths = journey.geometry?.paths?.filter(path => path.length >= 2) ?? []
  return paths.length > 0 ? [paths[0][0], paths.at(-1).at(-1)] : endpointsOf(journey)
}
const placeAfter = item => (item.kind === 'stay' ? item.stay.coordinate : routeEnds(item.journey)[1])
const placeBefore = item => (item.kind === 'stay' ? item.stay.coordinate : routeEnds(item.journey)[0])

/** Whether a ride could take the whole of the way, the recorded part and the part that was not recorded, in the time it has. */
const holdsJump = (journey, jumpMeters) => (jumpMeters / 1000 + journey.distanceKm) / (journey.durationMinutes / 60) <= MAX_RAIL_KMH

/** The ride that fills a jump between two stations, which line it is on and how long it takes. */
function hiddenLeg(from, to, meters) {
  const [first] = railCandidates({ mode: 'train', coordinates: [from, to] })
  const kinds = first?.legs.map(leg => railLines.get(leg.lineId).kind) ?? []
  const kind = ['highspeed', 'conventional', 'regional', 'metro'].find(name => kinds.includes(name))
  if (!kind) return null
  const { kmh, mode } = LEG_SPEEDS[kind]
  return { mode, minutes: Math.ceil(meters * ROUTE_FACTOR / 1000 / kmh * 60) + BOARDING_MINUTES }
}

/** The stay that holds the minutes of a hidden leg, and whether the leg sits at its end or its start. */
function hostOf(before, after, minutes) {
  const room = item => item.kind === 'stay' && item.stay.durationMinutes - minutes >= STAY_KEPT_MINUTES
  // The ride ends when the next recorded place begins, or starts when the last one ends, so it sits inside the stay on the other side.
  if (after.kind === 'journey') return room(before) ? 'before' : null
  if (before.kind === 'journey') return room(after) ? 'after' : null
  const [canBefore, canAfter] = [room(before), room(after)]
  if (canBefore && canAfter) return before.stay.durationMinutes > after.stay.durationMinutes ? 'before' : 'after'
  return canBefore ? 'before' : canAfter ? 'after' : null
}

/** Shapes that end and begin closer than this are one line to the eye already. */
const MIN_BRIDGE_METERS = 1000
/** Whether a jump of `meters` from the drawn shape is long enough to join to a station, given where the ride's recorded position at that end lies. */
function worthJoining(meters, recordedEnd, shapeEnd) {
  const stray = metersBetween(recordedEnd, shapeEnd) >= MIN_LINK_METERS
  return meters <= MAX_LINK_METERS && meters >= (stray ? MIN_STRAY_LINK_METERS : MIN_LINK_METERS)
}

/**
 * A rail ride that begins or ends far from the station it left or reached, when its recorded part plus the missing stretch could
 * be one ride in the time it has. The ride's drawn shape has to be the part nearer to that station, so a shape that dropped the
 * start of the recording for being too fast for a car is not joined to the wrong end.
 */
function planExtension(date, before, after) {
  if (isRailRide(after)) {
    const from = placeAfter(before)
    const [shapeStart] = routeEnds(after.journey)
    const meters = metersBetween(from, shapeStart)
    const nearerThanRecorded = meters <= metersBetween(from, endpointsOf(after.journey)[0])
    if (worthJoining(meters, endpointsOf(after.journey)[0], shapeStart) && nearerThanRecorded && stationAt(from) && holdsJump(after.journey, meters)) {
      return { kind: 'extend', date, journeyId: after.journey.id, side: 'start', from, to: shapeStart, placeName: stationName(stationAt(from)), key: `${date}/${after.journey.id}/start` }
    }
  }
  if (isRailRide(before)) {
    const to = placeBefore(after)
    const [, shapeEnd] = routeEnds(before.journey)
    const meters = metersBetween(shapeEnd, to)
    const nearerThanRecorded = meters <= metersBetween(endpointsOf(before.journey)[1], to)
    if (worthJoining(meters, endpointsOf(before.journey)[1], shapeEnd) && nearerThanRecorded && stationAt(to) && holdsJump(before.journey, meters)) {
      return { kind: 'extend', date, journeyId: before.journey.id, side: 'end', from: shapeEnd, to, placeName: stationName(stationAt(to)), key: `${date}/${before.journey.id}/end` }
    }
  }
  return null
}

/** Two stations far apart with nothing between them, as when Google lets a stay run on through a train trip. */
function planHiddenLeg(date, index, before, after) {
  // A rail ride that begins or ends at its recorded positions, and not only at the shape drawn from them, holds the time
  // between them, so the two places that matter are the nearest ones.
  const placesAfter = before.kind === 'stay' ? [before.stay.coordinate] : [routeEnds(before.journey)[1], endpointsOf(before.journey)[1]]
  const placesBefore = after.kind === 'stay' ? [after.stay.coordinate] : [routeEnds(after.journey)[0], endpointsOf(after.journey)[0]]
  const [from, to] = placesAfter.flatMap(place => placesBefore.map(other => [place, other])).sort((a, b) => metersBetween(a[0], a[1]) - metersBetween(b[0], b[1]))[0]
  const meters = metersBetween(from, to)
  const [stationFrom, stationTo] = [stationAt(from), stationAt(to)]
  const flight = item => item.kind === 'journey' && item.journey.mode === 'flight'
  if (meters < HIDDEN_LEG_MIN_METERS || meters > MAX_LINK_METERS || !stationFrom || !stationTo || stationFrom.id === stationTo.id || flight(before) || flight(after)) return null
  const leg = hiddenLeg(from, to, meters)
  const host = leg && hostOf(before, after, leg.minutes)
  return host ? { kind: 'insert', date, index, from, to, meters, leg, host, stationFrom, stationTo, key: `${date}/${itemKey(before)}/${itemKey(after)}` } : null
}

/**
 * The stretches between the separate shapes of one rail ride. A ride that began as a car or a bus was cut into shapes wherever the
 * speed was too high for either, which a train is not, so the recorded positions on both sides can be joined along the tracks.
 */
function planBridges(date, item) {
  if (!isRailRide(item)) return []
  const paths = item.journey.geometry?.paths?.filter(path => path.length >= 2) ?? []
  return paths.slice(1).flatMap((path, number) => {
    const [from, to] = [paths[number].at(-1), path[0]]
    const meters = metersBetween(from, to)
    return meters >= MIN_BRIDGE_METERS && meters <= MAX_LINK_METERS ? [{ kind: 'bridge', date, journeyId: item.journey.id, pathIndex: number, from, to, key: `${date}/${item.journey.id}/bridge${number}` }] : []
  })
}

/** The places where a train or subway ride went unrecorded or only partly recorded, as extensions of a ride, bridges between its shapes or hidden legs. */
export function planRailLinks(days) {
  return days.flatMap(day => day.items.flatMap((before, index) => {
    const after = day.items[index + 1]
    const bridges = planBridges(day.date, before)
    if (!after || (isRailRide(before) && isRailRide(after))) return bridges
    const link = planExtension(day.date, before, after) ?? planHiddenLeg(day.date, index, before, after)
    return link ? [...bridges, link] : bridges
  }))
}

/** The ride a hidden leg becomes and the stay it was taken out of, now shorter. */
function hiddenLegParts(before, after, link) {
  const { minutes } = link.leg
  const atEnd = link.host === 'before'
  const stay = (atEnd ? before : after).stay
  const startTime = atEnd ? shiftClock(stay.departureTime, -minutes) : stay.arrivalTime
  const endTime = atEnd ? stay.departureTime : shiftClock(stay.arrivalTime, minutes)
  const shorter = atEnd ? { ...stay, departureTime: startTime, durationMinutes: stay.durationMinutes - minutes } : { ...stay, arrivalTime: endTime, durationMinutes: stay.durationMinutes - minutes }
  const ride = {
    kind: 'journey',
    journey: {
      id: `link-${itemKey(before)}-${itemKey(after)}`, mode: link.leg.mode, startTime, endTime, durationMinutes: minutes,
      distanceKm: Number((link.meters / 1000).toFixed(1)), originName: stationName(link.stationFrom), destinationName: stationName(link.stationTo),
      coordinates: [link.from, link.to], confidence: 'estimated',
      inferred: { source: 'rail-gap', reason: '앞뒤 체류가 서로 먼 역인데 사이 이동 기록이 없어, 체류에 섞인 열차 이동으로 보고 이동 시간을 평균 속도로 계산해 나눴습니다.' },
    },
  }
  return { stayIndex: atEnd ? link.index : link.index + 1, stayItem: { kind: 'stay', stay: shorter }, ride }
}

/** Joins the recorded part of a ride to the station with the way along the tracks, `path` running from `from` to `to`. The end that now reaches the station takes its name. */
function extendRide(journey, side, path, placeName) {
  const paths = journey.geometry?.paths?.filter(candidate => candidate.length >= 2) ?? []
  const joined = side === 'start' ? path.slice(0, -1) : path.slice(1)
  const [nameKey, placeIdKey] = side === 'start' ? ['originName', 'originPlaceId'] : ['destinationName', 'destinationPlaceId']
  const { [placeIdKey]: _placeId, ...named } = { ...journey, [nameKey]: placeName }
  if (paths.length === 0) {
    return { ...named, coordinates: side === 'start' ? [...joined, ...journey.coordinates] : [...journey.coordinates, ...joined] }
  }
  const nextPaths = paths.map((candidate, number) => (side === 'start' && number === 0 ? [...joined, ...candidate] : side === 'end' && number === paths.length - 1 ? [...candidate, ...joined] : candidate))
  const coordinates = side === 'start' ? [path[0], ...journey.coordinates] : [...journey.coordinates, path.at(-1)]
  return { ...named, coordinates, geometry: { ...journey.geometry, paths: nextPaths, ...countedStretch(journey.geometry) } }
}

const countedStretch = geometry => (geometry.routed ? { routed: { ...geometry.routed, stretches: geometry.routed.stretches + 1 } } : {})

/** Joins the shape after `pathIndex` to the one before it along the tracks, `path` running from the end of the first to the start of the second. */
function bridgeRide(journey, pathIndex, path) {
  const paths = journey.geometry.paths.filter(candidate => candidate.length >= 2)
  const merged = [...paths[pathIndex], ...path.slice(1, -1), ...paths[pathIndex + 1]]
  const nextPaths = [...paths.slice(0, pathIndex), merged, ...paths.slice(pathIndex + 2)]
  return { ...journey, geometry: { ...journey.geometry, paths: nextPaths, ...countedStretch(journey.geometry) } }
}

/** Applies the stretches found along the tracks to one ride. The bridges go from the last to the first, so the shapes they name stay where they were. */
function linkRide(journey, links, routed) {
  const bridges = links.filter(link => link.kind === 'bridge').sort((a, b) => b.pathIndex - a.pathIndex)
  const bridged = bridges.reduce((ride, link) => bridgeRide(ride, link.pathIndex, routed.get(link.key)), journey)
  const extensions = links.filter(link => link.kind === 'extend')
  if (extensions.length === 0) return bridged
  // The ride now reaches another station, so a line chosen for the old ends no longer fits and is asked about again.
  const { transit, transitReview, transitCandidates, ...withoutLine } = bridged
  const extended = extensions.reduce((ride, link) => extendRide(ride, link.side, routed.get(link.key), link.placeName), withoutLine)
  return transit ? { ...extended, confidence: 'estimated' } : extended
}

/**
 * Writes the planned links into the days. `routed` holds the way along the tracks for each extension and bridge, by its key, or
 * null when none was found, and one without it is left alone so no new straight line is drawn. A hidden leg whose stay has
 * since been used up by another is left out.
 */
export function applyRailLinks(days, plan, routed) {
  let changed = 0
  const next = days.map(day => {
    const links = plan.filter(link => link.date === day.date)
    if (links.length === 0) return day
    const stretches = links.filter(link => link.kind !== 'insert' && routed.get(link.key))
    const items = day.items.map(item => {
      const mine = item.kind === 'journey' ? stretches.filter(link => link.journeyId === item.journey.id) : []
      if (mine.length === 0) return item
      changed += mine.length
      return { kind: 'journey', journey: linkRide(item.journey, mine, routed) }
    })
    const shortenedStays = new Map()
    const hiddenRides = new Map()
    for (const link of links.filter(candidate => candidate.kind === 'insert')) {
      const [before, after] = [shortenedStays.get(link.index) ?? items[link.index], shortenedStays.get(link.index + 1) ?? items[link.index + 1]]
      const host = link.host === 'before' ? before : after
      if (host.stay.durationMinutes - link.leg.minutes < STAY_KEPT_MINUTES) continue
      const { stayIndex, stayItem, ride } = hiddenLegParts(before, after, link)
      shortenedStays.set(stayIndex, stayItem)
      hiddenRides.set(link.index, ride)
      changed++
    }
    const withRides = items.flatMap((item, index) => [shortenedStays.get(index) ?? item, ...(hiddenRides.has(index) ? [hiddenRides.get(index)] : [])])
    return { ...day, items: withRides }
  })
  return { days: next, changed }
}

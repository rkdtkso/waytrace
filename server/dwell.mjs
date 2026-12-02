import { endpointsOf, metersBetween } from './place-geometry.mjs'

/**
 * How each way of travelling is judged. A ride shorter than `checkMinutes` is never checked, so only the unusually long
 * ones cost a lookup. `serviceKmh` turns the recorded distance into a time, and `fallbackKmh` is the pace used when the
 * service has no way between the two ends. `judgedByCodex` rides get the place they waited at from Codex, which reads
 * the clock times and the places around the ride. The others follow a fixed rule.
 */
const DWELL_RULES = {
  walk: { checkMinutes: 30, serviceKmh: 5, fallbackKmh: 4, judgedByCodex: false },
  car: { checkMinutes: 60, serviceKmh: 40, fallbackKmh: 30, judgedByCodex: true },
}
/** A stay next to the ride counts as the place the person waited at when it is this close to the end of the ride. */
const SAME_PLACE_METERS = 150
const UNNAMED_STAY = { placeName: '방문 장소', subtitle: 'Google Timeline 복원 위치', city: '기록 지역', country: '대한민국', category: 'landmark' }

/** The longest a ride may take before the rest is taken for time spent in one place. Slow walkers, traffic and short stops stay inside it. */
export const allowedRideMinutes = expectedMinutes => Math.max(expectedMinutes * 2.5, expectedMinutes + 30)

export function ridesNeedingDwellCheck(days) {
  return days.flatMap(day => day.items.flatMap(item => {
    const journey = item.kind === 'journey' ? item.journey : null
    const rule = journey && DWELL_RULES[journey.mode]
    const wanted = rule && !journey.userCorrected && !journey.dwellSplit && !journey.dwellChecked
      && journey.durationMinutes > rule.checkMinutes && journey.coordinates.length >= 2
    return wanted ? [{ date: day.date, journey }] : []
  }))
}

/**
 * The time the ride itself needs. It is the longer of the route service's time between the two ends and the time the
 * recorded distance takes, so a loop is not cut short and a stray position in the recording does not stretch it. When the
 * service knows no way between the ends, the recorded distance is covered at a slower pace.
 */
export function expectedRideMinutes(journey, routeSeconds) {
  const { serviceKmh, fallbackKmh } = DWELL_RULES[journey.mode]
  const distanceMinutes = journey.distanceKm / serviceKmh * 60
  const betweenEndsMinutes = routeSeconds === null ? journey.distanceKm / fallbackKmh * 60 : routeSeconds / 60
  return Math.max(1, Math.ceil(Math.max(distanceMinutes, betweenEndsMinutes)))
}

const clockMinutes = clock => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))
export function shiftClock(clock, minutes) {
  const total = (((clockMinutes(clock) + minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

const isStay = item => item?.kind === 'stay'
const stayNear = (item, point) => isStay(item) && metersBetween(item.stay.coordinate, point) <= SAME_PLACE_METERS

/** Where the waiting time goes when nothing else says so. A walk waits at the start when it begins where the person already was, and at the end otherwise. A drive leaves when the recording says the person left. */
function ruledPlacement(items, index) {
  const journey = items[index].journey
  const [origin, destination] = endpointsOf(journey)
  const waitsAtStart = journey.mode === 'walk'
    && (stayNear(items[index - 1], origin) || (!stayNear(items[index + 1], destination) && metersBetween(origin, destination) <= SAME_PLACE_METERS))
  return waitsAtStart ? 'before' : 'after'
}

/**
 * Cuts one long ride into the ride and the time spent in one place, and writes both into the day. Returns the day's new items.
 * `judged` holds the place Codex chose ({ placedAt, review }) and takes the place of the rule.
 */
function splitRide(items, index, rideMinutes, judged) {
  const journey = items[index].journey
  const [origin, destination] = endpointsOf(journey)
  const stayMinutes = journey.durationMinutes - rideMinutes
  const before = (judged?.placedAt ?? ruledPlacement(items, index)) === 'before'
  const startTime = before ? shiftClock(journey.startTime, stayMinutes) : journey.startTime
  const endTime = before ? journey.endTime : shiftClock(journey.startTime, rideMinutes)
  const ride = {
    ...journey, startTime, endTime, durationMinutes: rideMinutes,
    dwellSplit: { recordedMinutes: journey.durationMinutes, stayMinutes, placedAt: before ? 'before' : 'after', ...(judged ? { review: judged.review } : {}) },
  }
  const next = items.slice()
  next[index] = { kind: 'journey', journey: ride }

  const neighbourIndex = before ? index - 1 : index + 1
  const neighbour = next[neighbourIndex]
  if (stayNear(neighbour, before ? origin : destination)) {
    const stay = neighbour.stay
    next[neighbourIndex] = { kind: 'stay', stay: before
      ? { ...stay, departureTime: startTime, durationMinutes: stay.durationMinutes + stayMinutes }
      : { ...stay, arrivalTime: endTime, durationMinutes: stay.durationMinutes + stayMinutes } }
    return next
  }
  const dwell = {
    kind: 'stay',
    stay: { id: `${journey.id}-dwell`, ...UNNAMED_STAY, coordinate: before ? origin : destination, durationMinutes: stayMinutes,
      arrivalTime: before ? journey.startTime : endTime, departureTime: before ? startTime : journey.endTime },
  }
  next.splice(before ? index : index + 1, 0, dwell)
  return next
}

/**
 * Splits every walk and drive that took far longer than the way takes. `expectedMinutes` holds the time each ride needs, by
 * "date/id". The first stretch of that time is the ride and the rest is time spent where the ride began or ended.
 * `judgedPlacements` holds the place Codex chose for a ride, by the same key. A ride edited by hand or already checked is
 * never touched, so running this again changes nothing.
 */
export function applyDwellSplits(days, expectedMinutes, judgedPlacements = new Map()) {
  let changed = 0
  const next = days.map(day => {
    let items = day.items
    for (let index = 0; index < items.length; index++) {
      const journey = items[index].kind === 'journey' ? items[index].journey : null
      const key = journey ? `${day.date}/${journey.id}` : ''
      const expected = journey ? expectedMinutes.get(key) : undefined
      if (expected === undefined || !DWELL_RULES[journey.mode] || journey.userCorrected || journey.dwellSplit || journey.dwellChecked) continue
      if (journey.durationMinutes <= allowedRideMinutes(expected)) {
        // A ride that is as long as the way takes is remembered as checked, so it is not looked at again.
        items = items === day.items ? items.slice() : items
        items[index] = { kind: 'journey', journey: { ...journey, dwellChecked: true } }
        changed++
        continue
      }
      const before = items.length
      items = splitRide(items, index, Math.min(expected, journey.durationMinutes), judgedPlacements.get(key))
      changed++
      // A new stay in front of the ride moves the ride one place along.
      if (items.length > before && items[index].kind === 'stay') index++
    }
    return items === day.items ? day : { ...day, items }
  })
  return { days: next, changed }
}

/** Drives whose waiting time was put in place by the rule and has not been judged by Codex yet. */
export function splitsAwaitingReview(days) {
  return days.flatMap(day => day.items.flatMap(item => {
    const journey = item.kind === 'journey' ? item.journey : null
    const waiting = journey && DWELL_RULES[journey.mode]?.judgedByCodex && journey.dwellSplit && !journey.dwellSplit.review && !journey.userCorrected
    return waiting ? [{ date: day.date, journey }] : []
  }))
}

/** A ride that Codex places the waiting time of, once it has been found to be far too long. */
export const isJudgedByCodex = journey => DWELL_RULES[journey.mode]?.judgedByCodex === true

/** Puts one split ride back as it was recorded and takes the waiting time out of the stay it was added to. */
function reopenRide(items, index) {
  const { dwellSplit, ...journey } = items[index].journey
  const before = dwellSplit.placedAt === 'before'
  const neighbourIndex = before ? index - 1 : index + 1
  const neighbour = items[neighbourIndex]
  // A stay made for the wait holds the recorded times exactly. Otherwise they are worked out from the minutes.
  const made = isStay(neighbour) && neighbour.stay.id === `${journey.id}-dwell`
  const startTime = before ? (made ? neighbour.stay.arrivalTime : shiftClock(journey.startTime, -dwellSplit.stayMinutes)) : journey.startTime
  const endTime = before ? journey.endTime : (made ? neighbour.stay.departureTime : shiftClock(journey.startTime, dwellSplit.recordedMinutes))
  const next = items.slice()
  next[index] = { kind: 'journey', journey: { ...journey, startTime, endTime, durationMinutes: dwellSplit.recordedMinutes } }
  if (!isStay(neighbour)) return next
  if (made) {
    next.splice(neighbourIndex, 1)
    return next
  }
  const stayMinutes = neighbour.stay.durationMinutes - dwellSplit.stayMinutes
  next[neighbourIndex] = { kind: 'stay', stay: before
    ? { ...neighbour.stay, departureTime: startTime, durationMinutes: stayMinutes }
    : { ...neighbour.stay, arrivalTime: endTime, durationMinutes: stayMinutes } }
  return next
}

/** Puts the rides under `keys` ("date/id") back as they were recorded, so their waiting time can be placed again. */
export function reopenSplits(days, keys) {
  return days.map(day => {
    let items = day.items
    for (let index = 0; index < items.length; index++) {
      const journey = items[index].kind === 'journey' ? items[index].journey : null
      if (!journey?.dwellSplit || !keys.has(`${day.date}/${journey.id}`)) continue
      const count = items.length
      items = reopenRide(items, index)
      // A stay taken out in front of the ride moves the ride one place back.
      if (items.length < count && journey.dwellSplit.placedAt === 'before') index--
    }
    return items === day.items ? day : { ...day, items }
  })
}

export const around = item => {
  if (!item) return null
  if (item.kind === 'stay') return { kind: 'stay', place: item.stay.placeName, category: item.stay.category, arrival: item.stay.arrivalTime, departure: item.stay.departureTime, minutes: item.stay.durationMinutes }
  const { mode, originName, destinationName, startTime, endTime } = item.journey
  return { kind: 'journey', mode, from: originName, to: destinationName, start: startTime, end: endTime }
}

/** What Codex is shown about each ride under `expectedMinutes` ("date/id"), taken from the days as they were recorded. */
export function dwellReviewTasks(days, expectedMinutes) {
  return days.flatMap(day => day.items.flatMap((item, index) => {
    const journey = item.kind === 'journey' ? item.journey : null
    const taskId = journey ? `${day.date}/${journey.id}` : ''
    if (!expectedMinutes.has(taskId)) return []
    return [{
      taskId, date: day.date, weekday: day.weekdayLabel, mode: journey.mode,
      recordedStart: journey.startTime, recordedEnd: journey.endTime, recordedMinutes: journey.durationMinutes,
      endsNextDay: clockMinutes(journey.startTime) + journey.durationMinutes >= 1440,
      distanceKm: journey.distanceKm, driveMinutes: expectedMinutes.get(taskId),
      origin: journey.originName, destination: journey.destinationName,
      previous: around(day.items[index - 1]), next: around(day.items[index + 1]),
    }]
  }))
}

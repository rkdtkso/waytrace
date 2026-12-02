import { cellKeyOf } from './place-names.mjs'
import { applyKnownPlaces } from './known-places.mjs'
import { applyTrainRuns, ridesNeedingTrainRun } from './train-runs.mjs'
import { applyKtxDefaults, applyRailLineReviews, ridesNeedingRailLine } from './rail-lines.mjs'
import { applyModeReviews, becomesRail, modeReviewTasks, ridesToReview } from './car-modes.mjs'
import { allowedRideMinutes, applyDwellSplits, dwellReviewTasks, expectedRideMinutes, isJudgedByCodex, reopenSplits, ridesNeedingDwellCheck, splitsAwaitingReview } from './dwell.mjs'
import { applyRailLinks, planRailLinks } from './rail-links.mjs'
import { applyRailDistances, applyRailShapes, buildRailShape, railGaps, ridesNeedingRailShape } from './rail-shapes.mjs'
import { DEFAULT_SUMMARY, endpointsOf, hasRealName, isPlaceholder, metersBetween, summaryRouteOf } from './place-geometry.mjs'

/** A ride that starts or ends this close to a stay began or ended there. */
const NEAR_STAY_METERS = 150
const ROAD_MODES = new Set(['walk', 'car', 'bus'])
const MAX_ROAD_WAYPOINTS = 80
/** Rides longer than this are not routed over roads. A road shape over hundreds of kilometres would mostly be a guess. */
const MAX_ROAD_RIDE_KM = 150

/** The station or stop a ride is already known to start or end at, if any. */
function knownEndName(journey, end) {
  if (journey.bus) return end === 'origin' ? journey.bus.boardingStop : journey.bus.alightingStop
  const legs = journey.transit?.legs
  if (legs?.length) return end === 'origin' ? legs[0].from.name : legs[legs.length - 1].to.name
  return ''
}

function stayNear(items, index, step, point) {
  for (let i = index + step; i >= 0 && i < items.length; i += step) {
    if (items[i].kind !== 'stay') continue
    return metersBetween(items[i].stay.coordinate, point) <= NEAR_STAY_METERS ? items[i].stay : null
  }
  return null
}

/** Every point that still needs a place lookup. Rides whose ends are known from a stop, a station or a nearby stay need none. */
export function pointsNeedingNames(days) {
  const points = []
  for (const day of days) {
    day.items.forEach((item, index) => {
      if (item.kind === 'stay') {
        if (!item.stay.geocoded) points.push(item.stay.coordinate)
        return
      }
      const journey = item.journey
      const [origin, destination] = endpointsOf(journey)
      if (isPlaceholder(journey.originName) && !knownEndName(journey, 'origin') && !stayNear(day.items, index, -1, origin)) points.push(origin)
      if (isPlaceholder(journey.destinationName) && !knownEndName(journey, 'destination') && !stayNear(day.items, index, 1, destination)) points.push(destination)
    })
  }
  return points
}

/** Writes place names into stays and rides. Only placeholders are replaced, so a name chosen by hand is never overwritten. */
export function applyPlaceNames(days, placeAt) {
  let changed = 0
  const next = days.map(day => {
    const items = day.items.map(item => {
      if (item.kind !== 'stay' || item.stay.geocoded) return item
      const place = placeAt(item.stay.coordinate)
      if (!place) return item
      changed++
      // A stay named by a saved place, a station or an airport keeps that name. The lookup still fills in the city and country.
      const placeName = item.stay.placeId ? item.stay.placeName : place.name
      return { kind: 'stay', stay: { ...item.stay, placeName, subtitle: place.detail || item.stay.subtitle, city: place.city || item.stay.city, country: place.country || item.stay.country, geocoded: true } }
    })
    const named = items.map((item, index) => {
      if (item.kind !== 'journey') return item
      const journey = item.journey
      const [origin, destination] = endpointsOf(journey)
      const nameOf = (end, point, step) => {
        const nearStay = stayNear(items, index, step, point)
        return knownEndName(journey, end) || (nearStay && hasRealName(nearStay) ? nearStay.placeName : '') || placeAt(point)?.name || ''
      }
      const originName = isPlaceholder(journey.originName) ? nameOf('origin', origin, -1) : ''
      const destinationName = isPlaceholder(journey.destinationName) ? nameOf('destination', destination, 1) : ''
      if (!originName && !destinationName) return item
      changed++
      return { kind: 'journey', journey: { ...journey, originName: originName || journey.originName, destinationName: destinationName || journey.destinationName } }
    })
    const stays = named.flatMap(item => (item.kind === 'stay' && item.stay.geocoded ? [item.stay] : []))
    const cities = [...new Set(stays.map(stay => stay.city).filter(Boolean))]
    const countries = [...new Set(stays.map(stay => stay.country).filter(Boolean))]
    const chain = summaryRouteOf(named)
    return {
      ...day,
      items: named,
      cities: cities.length ? cities : day.cities,
      countries: countries.length ? countries : day.countries,
      summaryRoute: day.summaryRoute === DEFAULT_SUMMARY && chain ? chain : day.summaryRoute,
    }
  })
  return { days: next, changed }
}

const needsRoadShape = journey => ROAD_MODES.has(journey.mode) && !journey.userCorrected && journey.coordinates.length >= 2
  && !(journey.geometry?.paths ?? []).some(path => path.length >= 2) && journey.distanceKm <= MAX_ROAD_RIDE_KM

export function ridesNeedingRoadShape(days) {
  return days.flatMap(day => day.items.flatMap(item => (item.kind === 'journey' && needsRoadShape(item.journey) ? [{ date: day.date, journey: item.journey }] : [])))
}

/** Only observed positions go to the routing service, thinned to what one request accepts. */
export function roadWaypointsOf(journey) {
  const points = journey.coordinates.filter((point, index, all) => index === 0 || metersBetween(all[index - 1], point) > 2)
  if (points.length <= MAX_ROAD_WAYPOINTS) return points
  return Array.from({ length: MAX_ROAD_WAYPOINTS }, (_, index) => points[Math.round(index * (points.length - 1) / (MAX_ROAD_WAYPOINTS - 1))])
}

/** Puts road shapes into rides that were still without one. Rides edited in the meantime are left as they are. */
export function applyRoadShapes(days, shapes) {
  let changed = 0
  const next = days.map(day => ({
    ...day,
    items: day.items.map(item => {
      const shape = item.kind === 'journey' ? shapes.get(`${day.date}/${item.journey.id}`) : undefined
      if (!shape || !needsRoadShape(item.journey)) return item
      changed++
      return { kind: 'journey', journey: { ...item.journey, geometry: shape } }
    }),
  }))
  return { days: next, changed }
}

/** One request to Codex carries this many rail rides. */
const RAIL_LINE_BATCH_SIZE = 60

/**
 * Fills in what an import cannot supply by itself: place names and road shapes for rides that have no recorded line.
 * It runs one task at a time in the background and keeps its progress where the settings page can read it.
 */
export function createEnricher({ store, places, roadRoute, trainRuns, railRoute, dwellReview, modeReview, railLineReview, usedRailLines = new Set(), log = () => {} }) {
  const state = { running: false, phase: 'idle', done: 0, total: 0, error: '', finishedAt: '' }
  let stopRequested = false

  const remaining = () => {
    const { days } = store.snapshot()
    return { names: new Set(pointsNeedingNames(days).map(cellKeyOf)).size, routes: ridesNeedingRoadShape(days).length, trains: trainRuns ? ridesNeedingTrainRun(store.snapshot().days).length : 0, modes: modeReview?.available ? ridesToReview(days).length : 0, lines: railLineReview?.available ? ridesNeedingRailLine(days, usedRailLines).length : 0, dwells: roadRoute?.walkingSeconds && roadRoute.drivingSeconds ? ridesNeedingDwellCheck(days).length + (dwellReview?.available ? splitsAwaitingReview(days).length : 0) : 0, rails: railRoute ? ridesNeedingRailShape(store.snapshot().days).length : 0 }
  }

  /**
   * Asks Codex, in one request for all of them, which car rides and long bus rides Google recorded beside stations, along a
   * railway or across unrecorded stretches were really a train, subway or bus ride. A ride the rule had already split is shown
   * as it was recorded, and a ride that becomes a rail ride is put back that way. Rides Codex could not judge are asked about
   * again on the next run.
   */
  async function fillModes() {
    if (!modeReview?.available) return
    const days = store.snapshot().days
    const candidates = new Map(ridesToReview(days).map(({ date, journey }) => [`${date}/${journey.id}`, journey]))
    if (candidates.size === 0) return
    const keys = new Set(candidates.keys())
    state.phase = 'modes'
    state.done = 0
    state.total = keys.size
    const { results, failure } = await modeReview.review(modeReviewTasks(reopenSplits(days, keys), keys, usedRailLines))
    state.done = results.size
    const rail = new Set([...results].filter(([key, review]) => becomesRail(review, candidates.get(key))).map(([key]) => key))
    store.transform(current => applyModeReviews(reopenSplits(current, rail), results))
    if (failure) {
      state.error = `Codex 판단을 받지 못한 이동이 있습니다. 다음 실행에서 다시 판단합니다. ${failure.message}`
      log(state.error)
    }
  }

  /**
   * Has Codex pick the line of every rail ride that has none, as the app does when a ride is estimated there. The lines the
   * owner said they ride are put to Codex with each ride. Rides it could not judge are asked about again on the next run.
   */
  async function fillRailLines() {
    // Long high-speed rides judged without a line earlier take the KTX from the candidates saved with them, with no new request.
    store.transform(applyKtxDefaults)
    if (!railLineReview?.available) return
    const targets = ridesNeedingRailLine(store.snapshot().days, usedRailLines)
    if (targets.length === 0) return
    state.phase = 'lines'
    state.done = 0
    state.total = targets.length
    const entries = []
    let failure = null
    try {
      for (let start = 0; start < targets.length && !stopRequested; start += RAIL_LINE_BATCH_SIZE) {
        const batch = targets.slice(start, start + RAIL_LINE_BATCH_SIZE)
        const { reviews } = await railLineReview.review({ kind: 'rail', tasks: batch.map(({ date, journey }) => ({ date, journeyId: journey.id, before: journey })) })
        entries.push(...reviews)
        state.done += batch.length
      }
    } catch (error) {
      failure = error
    }
    store.transform(days => applyRailLineReviews(days, entries))
    if (failure) {
      state.error = `Codex 노선 판단을 받지 못한 이동이 있습니다. 다음 실행에서 다시 판단합니다. ${failure.message}`
      log(state.error)
    }
  }

  /**
   * Finds walks and drives that took far longer than the way takes, using the time the route service gives between the
   * two ends, and counts the rest as time spent in one place. Codex says which of the two places a drive's waiting time
   * belongs to, in one request for all the drives. Drives the rule placed while Codex was out of reach are judged later.
   * What was looked up is applied even when a later lookup fails.
   */
  async function fillDwells() {
    if (!roadRoute.walkingSeconds || !roadRoute.drivingSeconds) return
    state.phase = 'dwells'
    const secondsBetween = { walk: roadRoute.walkingSeconds, car: roadRoute.drivingSeconds }
    const rides = ridesNeedingDwellCheck(store.snapshot().days)
    state.done = 0
    state.total = rides.length
    const expected = new Map()
    const judged = new Map()
    try {
      for (const { date, journey } of rides) {
        if (stopRequested) break
        let seconds = null
        try {
          seconds = await secondsBetween[journey.mode](endpointsOf(journey))
        } catch (error) {
          // A ride the service cannot take (such as one place only) is judged by its distance. Other failures stop the run.
          if (error.status !== 400) throw error
        }
        expected.set(`${date}/${journey.id}`, expectedRideMinutes(journey, seconds))
        state.done++
      }
      if (dwellReview?.available && !stopRequested) await askCodexWhereDrivesWaited(rides, expected, judged)
    } finally {
      store.transform(days => applyDwellSplits(reopenSplits(days, new Set(judged.keys())), expected, judged))
    }
  }

  /** Puts the place Codex chose for every over-long drive into `judged`. A turn that fails leaves its drives to the rule. */
  async function askCodexWhereDrivesWaited(rides, expected, judged) {
    const days = store.snapshot().days
    const asked = new Map()
    for (const { date, journey } of rides) {
      const key = `${date}/${journey.id}`
      if (isJudgedByCodex(journey) && journey.durationMinutes > allowedRideMinutes(expected.get(key))) asked.set(key, expected.get(key))
    }
    // A drive the rule already split is asked about as it was recorded, with the minutes it was given as the time it needs.
    for (const { date, journey } of splitsAwaitingReview(days)) asked.set(`${date}/${journey.id}`, journey.durationMinutes)
    if (asked.size === 0) return
    for (const [key, minutes] of asked) expected.set(key, minutes)
    const recorded = reopenSplits(days, new Set(asked.keys()))
    const { results, failure } = await dwellReview.review(dwellReviewTasks(recorded, asked))
    for (const [key, placement] of results) judged.set(key, placement)
    if (failure) {
      state.error = `Codex 판단을 일부 받지 못해 규칙으로 나눴습니다. 다음 실행에서 다시 판단합니다. ${failure.message}`
      log(state.error)
    }
  }

  async function fillNames() {
    state.phase = 'names'
    // Places the owner saved, stations and airports are applied first, so only the rest needs a lookup.
    store.transform(days => applyKnownPlaces(days, store.places()))
    const points = pointsNeedingNames(store.snapshot().days)
    state.done = 0
    state.total = new Set(points.map(cellKeyOf)).size
    const results = await places.resolveCells(points, { shouldStop: () => stopRequested, onProgress: done => { state.done = done } })
    store.transform(days => applyPlaceNames(days, point => results.get(cellKeyOf(point)) ?? null))
  }

  async function fillRoads() {
    state.phase = 'routes'
    const rides = ridesNeedingRoadShape(store.snapshot().days)
    state.done = 0
    state.total = rides.length
    let pending = new Map()
    const save = () => {
      if (pending.size === 0) return
      const shapes = pending
      pending = new Map()
      store.transform(days => applyRoadShapes(days, shapes))
    }
    for (const { date, journey } of rides) {
      if (stopRequested) break
      try {
        const shape = await roadRoute({ mode: journey.mode, coordinates: roadWaypointsOf(journey) })
        if (shape.source === 'road' && shape.paths.length > 0) pending.set(`${date}/${journey.id}`, shape)
      } catch (error) {
        if (error.status !== 400) throw error
      }
      state.done++
      if (pending.size >= 25) save()
    }
    save()
  }

  /** Names the scheduled train of each rail ride from the run information. A ride that fits no single train stays as it is. */
  async function fillTrainRuns() {
    if (!trainRuns) return
    state.phase = 'trains'
    const rides = ridesNeedingTrainRun(store.snapshot().days)
    state.done = 0
    state.total = rides.length
    const matched = new Map()
    for (const { date, journey } of rides) {
      if (stopRequested) break
      try {
        const run = await trainRuns.match(date, journey)
        if (run) matched.set(`${date}/${journey.id}`, run)
      } catch (error) {
        // One failed lookup must not stop the others. The ride is tried again on the next run.
        log(`train lookup failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
      state.done++
    }
    store.transform(days => applyTrainRuns(days, matched))
  }

  /**
   * Joins train and subway rides to the stations Google left out of them. A ride that begins or ends far from the station it
   * left or reached is stretched to it along the tracks, the separate shapes of one ride are joined along the tracks, and where two stations lie far apart with nothing between them, as when
   * Google lets a stay run on through a train trip, the ride is made and its time taken out of the stay. What was routed
   * before a refusal is kept, and the rides made here are fitted to the tracks by the step that follows.
   */
  async function fillRailLinks() {
    if (!railRoute) return
    const plan = planRailLinks(store.snapshot().days)
    if (plan.length === 0) return
    state.phase = 'rails'
    state.done = 0
    state.total = plan.length
    const routed = new Map()
    try {
      for (const link of plan) {
        if (stopRequested) break
        if (link.kind !== 'insert') routed.set(link.key, await railRoute(link.from, link.to))
        state.done++
      }
    } finally {
      store.transform(days => applyRailLinks(days, planRailLinks(days), routed))
    }
  }

  /** The way along the tracks through every place in turn, or null when any part of it has none. */
  async function routeThrough(places) {
    const parts = []
    for (let index = 1; index < places.length; index++) {
      const part = await railRoute(places[index - 1], places[index])
      if (!part) return null
      parts.push(index === 1 ? part : part.slice(1))
    }
    return parts.flat()
  }

  /**
   * Fits rail rides to the tracks. A ride the service cannot be asked about right now stays unchecked and is tried on the
   * next run, and what was found before is saved, so a slow or refusing service never loses the work already done.
   */
  async function fillRailShapes() {
    if (!railRoute) return
    state.phase = 'rails'
    const rides = ridesNeedingRailShape(store.snapshot().days)
    state.done = 0
    state.total = rides.length
    let pending = new Map()
    const save = () => {
      if (pending.size === 0) return
      const shapes = pending
      pending = new Map()
      store.transform(days => applyRailShapes(days, shapes))
    }
    try {
      for (const { date, journey } of rides) {
        if (stopRequested) break
        const routed = new Map()
        for (const gap of railGaps(journey)) routed.set(`${gap.pathIndex}:${gap.index}`, await routeThrough([gap.from, ...gap.via, gap.to]))
        pending.set(`${date}/${journey.id}`, buildRailShape(journey, routed))
        state.done++
        if (pending.size >= 5) save()
      }
    } finally {
      save()
      // The distances follow the fitted routes, including those fitted in earlier runs.
      store.transform(applyRailDistances)
    }
  }

  async function run() {
    if (state.running) return
    Object.assign(state, { running: true, error: '', phase: 'names', done: 0, total: 0 })
    stopRequested = false
    try {
      await fillModes()
      await fillDwells()
      await fillNames()
      await fillRoads()
      await fillTrainRuns()
      await fillRailLinks()
      await fillRailShapes()
      // The lines are judged last, from the positions the earlier steps leave the rides with.
      await fillRailLines()
    } catch (error) {
      state.error = error instanceof Error ? error.message : '장소와 경로를 채우지 못했습니다.'
      log(state.error)
    } finally {
      Object.assign(state, { running: false, phase: 'idle', finishedAt: new Date().toISOString() })
    }
  }

  return {
    start: () => { void run() },
    stop: () => { stopRequested = true },
    status: () => ({ ...state, remaining: remaining() }),
  }
}

import { rowsOf } from './open-data.mjs'
import { landmarkPlaces } from './known-places.mjs'
import { endpointsOf, metersBetween } from './place-geometry.mjs'

/** The runs are published for about three months back, so older rides are not asked about. */
export const EARLIEST_RUN_DATE = '2026-08-20'
/** How far the recorded start and end may be from the timetable and still count as the same train, in minutes. */
const DEPARTURE_TOLERANCE_MINUTES = 8
const ARRIVAL_TOLERANCE_MINUTES = 10
/** A second train must be this much worse than the best one, or the ride stays unmatched instead of guessing. */
const AMBIGUITY_MARGIN_MINUTES = 3
/** Stops further than this from the line between boarding and alighting are not taken for the same station name. */
const CORRIDOR_METERS = 30000
/** Train numbers below 1000 are the high-speed KTX family in the timetable. Other numbers are named only by their line. */
const HIGH_SPEED_LIMIT = 1000

const KOREA_BOUNDS = { west: 124, east: 132, south: 33, north: 39 }
const inKorea = ([lng, lat]) => lng >= KOREA_BOUNDS.west && lng <= KOREA_BOUNDS.east && lat >= KOREA_BOUNDS.south && lat <= KOREA_BOUNDS.north

/** "울산(통도사)", "S수서" and "울산역" all become the name a rider would say. */
export function stationKey(name) {
  return String(name ?? '').replace(/\(.*?\)/g, '').replace(/^S(?=[가-힣])/, '').replace(/역$/, '').replace(/\s+/g, '')
}

/** Minutes after midnight of `date`, read from a timetable time such as "2026-10-11 14:02:00.0". */
function minutesFromMidnight(timetableTime, date) {
  const [datePart, timePart] = timetableTime.split(' ')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute] = timePart.split(':').map(Number)
  const [baseYear, baseMonth, baseDay] = date.split('-').map(Number)
  return (Date.UTC(year, month - 1, day, hour, minute) - Date.UTC(baseYear, baseMonth - 1, baseDay)) / 60000
}

const clock = timetableTime => timetableTime?.slice(11, 16)
const clockMinutes = text => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5))

function previousDay(date) {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10)
}

/** The station names the ride began and ended at, taken from the line it was matched to or from its own end names. */
export function railEndNames(journey) {
  const legs = journey.transit?.legs
  if (legs?.length) return [legs[0].from.name, legs[legs.length - 1].to.name]
  return [journey.originName, journey.destinationName]
}

export function ridesNeedingTrainRun(days) {
  return days.flatMap(day => day.date < EARLIEST_RUN_DATE ? [] : day.items.flatMap(item => {
    const journey = item.kind === 'journey' ? item.journey : null
    const wanted = journey && journey.mode === 'train' && !journey.trainRun && !journey.userCorrected && journey.coordinates.length >= 2 && journey.coordinates.every(inKorea)
    return wanted ? [{ date: day.date, journey }] : []
  }))
}

function corridorDistance(point, from, to) {
  // The point sits near the line when it is not much further from either end than the ends are from each other.
  const span = metersBetween(from, to)
  return Math.max(0, metersBetween(point, from) + metersBetween(point, to) - span) / 2
}

function stopCoordinate(name, boardingPoint, alightingPoint) {
  const key = stationKey(name)
  const found = landmarkPlaces().filter(place => place.category === 'station' && stationKey(place.name) === key)
    .map(place => ({ place, off: corridorDistance(place.coordinate, boardingPoint, alightingPoint) }))
    .filter(entry => entry.off <= CORRIDOR_METERS)
    .sort((a, b) => a.off - b.off)
  return found[0]?.place.coordinate
}

/**
 * Finds the scheduled train a ride was on, using the Korea Railroad Corporation run information. A train counts when it
 * left the boarding station and reached the alighting station close to the recorded times, and when no other train fits as well.
 */
export function createTrainRunMatcher({ gateway, now = () => new Date() }) {
  const ask = conditions => gateway.ask('korail', 'travelerTrainRunInfo2', { pageNo: '1', numOfRows: '1000', ...conditions }).then(rowsOf)

  const stopsAt = async (date, stationName) => {
    const key = stationKey(stationName)
    const answers = await Promise.all([key, `S${key}`].map(name => ask({ 'cond[run_ymd::EQ]': date.replaceAll('-', ''), 'cond[stn_nm::EQ]': name })))
    return answers.flat()
  }
  const wholeRun = (date, trainNo) => ask({ 'cond[run_ymd::EQ]': date.replaceAll('-', ''), 'cond[trn_no::EQ]': trainNo })
    .then(rows => rows.sort((a, b) => Number(a.trn_run_sn) - Number(b.trn_run_sn)))

  async function candidatesOn(runDate, rideDate, journey, [boardingName, alightingName]) {
    const startMinutes = clockMinutes(journey.startTime) + (runDate < rideDate ? 1440 : 0)
    const endMinutes = clockMinutes(journey.endTime) + (journey.endTime < journey.startTime ? 1440 : 0) + (runDate < rideDate ? 1440 : 0)
    const leaving = (await stopsAt(runDate, boardingName)).filter(row => row.trn_dptre_dt
      && Math.abs(minutesFromMidnight(row.trn_dptre_dt, runDate) - startMinutes) <= DEPARTURE_TOLERANCE_MINUTES)
    const found = []
    for (const row of leaving) {
      const run = await wholeRun(runDate, row.trn_no)
      const boardingStop = run.find(stop => stop.trn_run_sn === row.trn_run_sn)
      const alightingStop = run.find(stop => Number(stop.trn_run_sn) > Number(row.trn_run_sn) && stationKey(stop.stn_nm) === stationKey(alightingName) && stop.trn_arvl_dt)
      if (!boardingStop || !alightingStop) continue
      const departureGap = Math.abs(minutesFromMidnight(row.trn_dptre_dt, runDate) - startMinutes)
      const arrivalGap = Math.abs(minutesFromMidnight(alightingStop.trn_arvl_dt, runDate) - endMinutes)
      if (arrivalGap > ARRIVAL_TOLERANCE_MINUTES) continue
      found.push({ runDate, run, boardingStop, alightingStop, score: departureGap + arrivalGap })
    }
    return found
  }

  /** The matched train, or null when no train fits or two fit equally well. */
  async function match(date, journey) {
    const names = railEndNames(journey)
    const runDates = clockMinutes(journey.startTime) < 360 ? [date, previousDay(date)] : [date]
    const candidates = (await Promise.all(runDates.map(runDate => candidatesOn(runDate, date, journey, names)))).flat().sort((a, b) => a.score - b.score)
    const [best, second] = candidates
    if (!best || (second && second.score - best.score < AMBIGUITY_MARGIN_MINUTES)) return null

    const [boardingPoint, alightingPoint] = endpointsOf(journey)
    const from = Number(best.boardingStop.trn_run_sn)
    const to = Number(best.alightingStop.trn_run_sn)
    const stops = best.run.filter(stop => Number(stop.trn_run_sn) >= from && Number(stop.trn_run_sn) <= to).map(stop => {
      const coordinate = stopCoordinate(stop.stn_nm, boardingPoint, alightingPoint)
      return { name: stationKey(stop.stn_nm), ...(stop.trn_arvl_dt && stop.stn_nm !== best.boardingStop.stn_nm ? { arrivalTime: clock(stop.trn_arvl_dt) } : {}), ...(stop.trn_dptre_dt && stop.stn_nm !== best.alightingStop.stn_nm ? { departureTime: clock(stop.trn_dptre_dt) } : {}), ...(coordinate ? { coordinate } : {}) }
    })
    const trainNo = best.boardingStop.trn_no
    return {
      source: 'korail',
      trainNo: String(Number(trainNo)),
      family: Number(trainNo) < HIGH_SPEED_LIMIT ? 'KTX' : '',
      mainLine: best.boardingStop.mrnt_nm ?? '',
      runDate: best.runDate,
      boarding: { name: stationKey(best.boardingStop.stn_nm), time: clock(best.boardingStop.trn_dptre_dt) },
      alighting: { name: stationKey(best.alightingStop.stn_nm), time: clock(best.alightingStop.trn_arvl_dt) },
      stops,
      matchedAt: now().toISOString(),
    }
  }

  return { match }
}

/** Puts matched runs into rides that still lack one. A ride edited by hand in the meantime is left as it is. */
export function applyTrainRuns(days, runs) {
  let changed = 0
  const next = days.map(day => ({
    ...day,
    items: day.items.map(item => {
      const run = item.kind === 'journey' ? runs.get(`${day.date}/${item.journey.id}`) : undefined
      if (!run || item.journey.trainRun || item.journey.userCorrected) return item
      changed++
      return { kind: 'journey', journey: { ...item.journey, trainRun: run } }
    }),
  }))
  return { days: next, changed }
}

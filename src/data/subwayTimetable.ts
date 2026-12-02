import { tagoRows, textOf } from './openData'

export interface SubwayDeparture {
  time: string
  towards: string
}

export interface SubwayTimetable {
  stationName: string
  lineName: string
  dayLabel: string
  departures: SubwayDeparture[]
  exits: { exitNo: string; place: string }[]
}

/** How far from the recorded start a departure is still listed, in minutes. */
const WINDOW_MINUTES = 12
const MAX_DEPARTURES = 8
const MAX_EXITS = 12

/** The timetable of a weekday, a Saturday or a Sunday. Public holidays are not known and use the weekday table. */
export function dayType(date: string): { code: string; label: string } {
  const [year, month, day] = date.split('-').map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  if (weekday === 6) return { code: '02', label: '토요일 시간표' }
  if (weekday === 0) return { code: '03', label: '일요일 시간표' }
  return { code: '01', label: '평일 시간표' }
}

/** The portal writes a time as "052000". */
function clockOf(portalTime: string): string {
  const padded = portalTime.padStart(6, '0')
  return `${padded.slice(0, 2)}:${padded.slice(2, 4)}`
}

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))

/**
 * The trains that left the boarding station around the recorded start, with the end of each line, and the exits of the station.
 * The station is found by name and by the line the ride was matched to.
 */
export async function fetchSubwayTimetable(stationName: string, lineName: string, date: string, startTime: string): Promise<SubwayTimetable | null> {
  const wanted = stationName.replace(/역$/, '')
  const stations = await tagoRows('SubwayInfo', 'GetKwrdFndSubwaySttnList', { subwayStationName: wanted, numOfRows: 30 })
  const sameName = stations.filter((row) => textOf(row, 'subwayStationName').replace(/\(.*\)/, '') === wanted)
  const station = sameName.find((row) => lineName.includes(textOf(row, 'subwayRouteName'))) ?? (sameName.length === 1 ? sameName[0] : undefined)
  if (!station) return null

  const subwayStationId = textOf(station, 'subwayStationId')
  const { code, label } = dayType(date)
  const [up, down, exitRows] = await Promise.all([
    tagoRows('SubwayInfo', 'GetSubwaySttnAcctoSchdulList', { subwayStationId, dailyTypeCode: code, upDownTypeCode: 'U', numOfRows: 600 }),
    tagoRows('SubwayInfo', 'GetSubwaySttnAcctoSchdulList', { subwayStationId, dailyTypeCode: code, upDownTypeCode: 'D', numOfRows: 600 }),
    tagoRows('SubwayInfo', 'GetSubwaySttnExitAcctoCfrFcltyList', { subwayStationId, numOfRows: 60 }),
  ])
  const start = minutesOf(startTime)
  const departures = [...up, ...down]
    .map((row): SubwayDeparture => ({ time: clockOf(textOf(row, 'depTime')), towards: textOf(row, 'endSubwayStationNm') }))
    .filter((entry) => Math.abs(minutesOf(entry.time) - start) <= WINDOW_MINUTES)
    .sort((a, b) => a.time.localeCompare(b.time))
    .slice(0, MAX_DEPARTURES)
  const exits = exitRows.slice(0, MAX_EXITS).map((row) => ({ exitNo: textOf(row, 'exitNo'), place: textOf(row, 'dirDesc') }))
  return { stationName: textOf(station, 'subwayStationName'), lineName: textOf(station, 'subwayRouteName'), dayLabel: label, departures, exits }
}

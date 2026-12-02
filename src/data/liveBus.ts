import type { BusDetails, Coordinate } from '../types/waytrace'
import { cityCodeOf } from './tagoCities'
import { numberOf, tagoRows, textOf, type OpenDataRow } from './openData'

export interface LiveBus {
  vehicleNo: string
  coordinate: Coordinate
  stopName: string
  stopOrder: number
}

export interface LiveArrival {
  routeNo: string
  minutes: number
  stopsAway: number
}

export interface LiveRoute {
  buses: LiveBus[]
  /** Buses about to reach the stop the ride began at. Null when that stop could not be found on the route. */
  arrivals: LiveArrival[] | null
  boardingStop: string
  fetchedAt: Date
}

export class LiveBusError extends Error {}

const ROUTE_SERVICE = 'BusRouteInfoInqireService'
const MAX_ROUTE_VARIANTS = 3

/** "543(덕하 출발)" and "543" are the same route number run in two directions. */
const baseRouteNumber = (routeNo: string) => routeNo.replace(/\(.*\)/, '').trim()

async function routeIdsOf(cityCode: string, routeNumber: string): Promise<string[]> {
  const rows = await tagoRows(ROUTE_SERVICE, 'getRouteNoList', { cityCode, routeNo: routeNumber, numOfRows: 20 })
  return rows.filter((row) => baseRouteNumber(textOf(row, 'routeno')) === routeNumber).slice(0, MAX_ROUTE_VARIANTS).map((row) => textOf(row, 'routeid'))
}

const toBus = (row: OpenDataRow): LiveBus => ({
  vehicleNo: textOf(row, 'vehicleno'),
  coordinate: [numberOf(row, 'gpslong'), numberOf(row, 'gpslati')],
  stopName: textOf(row, 'nodenm'),
  stopOrder: numberOf(row, 'nodeord'),
})

/**
 * The buses running on the route of a ride right now, and the buses about to reach the stop the ride began at.
 * This is the situation at this moment and says nothing about the day of the ride.
 */
export async function fetchLiveRoute(bus: BusDetails): Promise<LiveRoute> {
  const cityCode = cityCodeOf(bus.region)
  if (!cityCode) throw new LiveBusError('이 지역은 실시간 정보를 지원하지 않습니다.')
  const routeIds = await routeIdsOf(cityCode, bus.routeNumber)
  if (routeIds.length === 0) throw new LiveBusError(`${bus.region} ${bus.routeNumber}번 노선을 찾지 못했습니다.`)

  const [positions, stopLists] = await Promise.all([
    Promise.all(routeIds.map((routeId) => tagoRows('BusLcInfoInqireService', 'getRouteAcctoBusLcList', { cityCode, routeId, numOfRows: 100 }))),
    Promise.all(routeIds.map((routeId) => tagoRows(ROUTE_SERVICE, 'getRouteAcctoThrghSttnList', { cityCode, routeId, numOfRows: 300 }))),
  ])
  const buses = positions.flat().map(toBus).filter((entry) => Number.isFinite(entry.coordinate[0]) && Number.isFinite(entry.coordinate[1]))

  const boardingRow = stopLists.flat().find((row) => textOf(row, 'nodenm') === bus.boardingStop)
  const arrivals = boardingRow === undefined
    ? null
    : (await tagoRows('ArvlInfoInqireService', 'getSttnAcctoArvlPrearngeInfoList', { cityCode, nodeId: textOf(boardingRow, 'nodeid'), numOfRows: 30 }))
        .filter((row) => baseRouteNumber(textOf(row, 'routeno')) === bus.routeNumber)
        .map((row): LiveArrival => ({ routeNo: textOf(row, 'routeno'), minutes: Math.round(numberOf(row, 'arrtime') / 60), stopsAway: numberOf(row, 'arrprevstationcnt') }))
        .sort((a, b) => a.minutes - b.minutes)
  return { buses, arrivals, boardingStop: bus.boardingStop, fetchedAt: new Date() }
}

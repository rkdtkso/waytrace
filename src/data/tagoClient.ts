import type { Coordinate } from '../types/waytrace'

const TAGO_BASE_URL = 'https://apis.data.go.kr/1613000'
const MAX_PARALLEL_REQUESTS = 4
const ROUTE_STOP_PAGE_SIZE = 300
const CITY_ROUTE_PAGE_SIZE = 1000

export type TagoErrorKind = 'auth' | 'quota' | 'network' | 'api'

export class TagoError extends Error {
  constructor(message: string, readonly kind: TagoErrorKind) {
    super(message)
  }
}

export interface RouteSummary {
  routeId: string
  routeNo: string
  routeType: string
  startName: string
  endName: string
  cityCode: string
  /** First and last departure from the starting stop, in minutes after midnight. Null when the API does not give them. */
  firstDepartureMinutes: number | null
  lastDepartureMinutes: number | null
}

export interface RouteStop {
  nodeId: string
  name: string
  coordinate: Coordinate
  order: number
}

export interface IndexedRoute {
  route: RouteSummary
  stops: RouteStop[]
}

/** The two lookups the bus route estimate needs, both from the bus route information service. */
export interface TagoApi {
  cityRoutes(cityCode: string): Promise<RouteSummary[]>
  routeStops(route: RouteSummary): Promise<RouteStop[]>
}

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string {
  return value === undefined || value === null ? '' : String(value).trim()
}

function number(value: unknown): number {
  return Number(value)
}

/** "0540", 540 and "5:40" style values become minutes after midnight. */
function minutesAfterMidnight(value: unknown): number | null {
  const raw = text(value).replace(/\D/g, '')
  if (raw === '' || raw.length > 4) return null
  const digits = raw.padStart(4, '0')
  const hours = Number(digits.slice(0, 2))
  const minutes = Number(digits.slice(2))
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null
}

/** A key copied from the portal in its "Encoding" form holds percent escapes and is decoded first. */
export function normalizeServiceKey(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed.includes('%')) return trimmed
  try {
    return decodeURIComponent(trimmed)
  } catch {
    return trimmed
  }
}

const AUTH_CODES = new Set(['30', '31', '32', '33'])
const QUOTA_CODE = '22'

function errorForCode(code: string, message: string): TagoError {
  if (code === QUOTA_CODE) return new TagoError('하루 호출 한도를 넘었습니다. 내일 다시 시도해 주세요.', 'quota')
  if (AUTH_CODES.has(code)) return new TagoError('인증키가 올바르지 않거나 이 API의 활용신청이 아직 반영되지 않았습니다.', 'auth')
  return new TagoError(`${message || '공공데이터 API 오류'} (코드 ${code})`, 'api')
}

/** Reads the items of a data.go.kr JSON response and throws a TagoError for the error shapes the gateway returns. */
export function parseItems(payload: unknown): { items: JsonObject[]; totalCount: number } {
  if (!isObject(payload)) throw new TagoError('응답 형식을 읽을 수 없습니다.', 'api')

  const gatewayError = payload.OpenAPI_ServiceResponse
  if (isObject(gatewayError) && isObject(gatewayError.cmmMsgHeader)) {
    const header = gatewayError.cmmMsgHeader
    throw errorForCode(text(header.returnReasonCode), text(header.returnAuthMsg) || text(header.errMsg))
  }

  const response = payload.response
  if (!isObject(response)) throw new TagoError('응답 본문이 없습니다.', 'api')
  const header = isObject(response.header) ? response.header : {}
  const resultCode = text(header.resultCode)
  if (resultCode !== '' && resultCode !== '00' && resultCode !== '0') throw errorForCode(resultCode, text(header.resultMsg))

  const body = isObject(response.body) ? response.body : {}
  const totalCount = number(body.totalCount) || 0
  const container = body.items
  if (!isObject(container)) return { items: [], totalCount }
  const item = container.item
  if (Array.isArray(item)) return { items: item.filter(isObject), totalCount }
  return { items: isObject(item) ? [item] : [], totalCount }
}

/** Limits how many requests run at the same time. */
function createLimiter(maxParallel: number) {
  let running = 0
  const waiting: (() => void)[] = []
  const release = () => {
    running--
    waiting.shift()?.()
  }
  return async function limit<T>(task: () => Promise<T>): Promise<T> {
    if (running >= maxParallel) await new Promise<void>((resolve) => waiting.push(resolve))
    running++
    try {
      return await task()
    } finally {
      release()
    }
  }
}

export interface TagoClientOptions {
  serviceKey?: string
  serverProxy?: boolean
  fetchImpl?: typeof fetch
}

/** The website uses the authenticated proxy. Direct keys remain supported for offline tools. */
export function createTagoClient({ serviceKey = '', serverProxy = false, fetchImpl = fetch }: TagoClientOptions): TagoApi & { testConnection(): Promise<string> } {
  const key = normalizeServiceKey(serviceKey)
  const limit = createLimiter(MAX_PARALLEL_REQUESTS)
  const cache = new Map<string, Promise<unknown>>()

  const cached = <T>(cacheKey: string, load: () => Promise<T>): Promise<T> => {
    const existing = cache.get(cacheKey)
    if (existing) return existing as Promise<T>
    const pending = load()
    cache.set(cacheKey, pending)
    // A failed lookup is not kept, so a retry asks the API again.
    pending.catch(() => cache.delete(cacheKey))
    return pending
  }

  const request = (service: string, operation: string, params: Record<string, string | number>) =>
    limit(async () => {
      const query = new URLSearchParams({ ...(serverProxy ? {} : { serviceKey: key }), _type: 'json', pageNo: '1', ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) })
      let response: Response
      try {
        response = await fetchImpl(`${serverProxy ? '/api/tago' : TAGO_BASE_URL}/${service}/${operation}?${query}`)
      } catch {
        throw new TagoError('공공데이터포털에 연결하지 못했습니다. 네트워크를 확인해 주세요.', 'network')
      }
      const body = await response.text()
      let payload: unknown
      try {
        payload = JSON.parse(body)
      } catch {
        const code = /<returnReasonCode>(\d+)<\/returnReasonCode>/.exec(body)?.[1]
        if (code) throw errorForCode(code, '')
        throw new TagoError(`응답을 읽을 수 없습니다 (HTTP ${response.status}).`, response.status === 401 || response.status === 403 ? 'auth' : 'api')
      }
      if (!response.ok && isObject(payload) && typeof payload.error === 'string') throw new TagoError(payload.error, response.status === 401 ? 'auth' : 'network')
      if (!response.ok && !isObject(payload)) throw new TagoError(`HTTP ${response.status} 오류`, 'api')
      return parseItems(payload)
    })

  return {
    cityRoutes(cityCode) {
      return cached(`city:${cityCode}`, async () => {
        const routes: RouteSummary[] = []
        for (let page = 1; page <= 10; page++) {
          const { items, totalCount } = await request('BusRouteInfoInqireService', 'getRouteNoList', {
            cityCode,
            numOfRows: CITY_ROUTE_PAGE_SIZE,
            pageNo: page,
          })
          for (const item of items) {
            const routeId = text(item.routeid)
            if (!routeId) continue
            routes.push({
              routeId,
              routeNo: text(item.routeno),
              routeType: text(item.routetp),
              startName: text(item.startnodenm),
              endName: text(item.endnodenm),
              cityCode,
              firstDepartureMinutes: minutesAfterMidnight(item.startvehicletime),
              lastDepartureMinutes: minutesAfterMidnight(item.endvehicletime),
            })
          }
          if (items.length === 0 || routes.length >= totalCount) break
        }
        return routes
      })
    },

    routeStops(route) {
      return cached(`route:${route.cityCode}:${route.routeId}`, async () => {
        const stops: RouteStop[] = []
        for (let page = 1; page <= 10; page++) {
          const { items, totalCount } = await request('BusRouteInfoInqireService', 'getRouteAcctoThrghSttnList', {
            cityCode: route.cityCode,
            routeId: route.routeId,
            numOfRows: ROUTE_STOP_PAGE_SIZE,
            pageNo: page,
          })
          for (const item of items) {
            const coordinate: Coordinate = [number(item.gpslong), number(item.gpslati)]
            if (!Number.isFinite(coordinate[0]) || !Number.isFinite(coordinate[1])) continue
            stops.push({ nodeId: text(item.nodeid), name: text(item.nodenm), coordinate, order: number(item.nodeord) || stops.length + 1 })
          }
          if (items.length === 0 || stops.length >= totalCount) break
        }
        return stops.sort((a, b) => a.order - b.order)
      })
    },

    async testConnection() {
      const { items } = await request('BusRouteInfoInqireService', 'getRouteNoList', { cityCode: 26, routeNo: 5004, numOfRows: 5 })
      return `정상 · 울산 5004번 노선 ${items.length}건 응답`
    },
  }
}

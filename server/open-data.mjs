import { HttpError } from './store-errors.mjs'

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
const LIVE_TTL = 15 * 1000
const LIST_TTL = 30 * DAY
const SCHEDULE_TTL = 6 * 60 * MINUTE

const PARAMETER_PATTERNS = {
  count: /^\d{1,4}$/,
  id: /^[\w-]{1,40}$/,
  date: /^\d{8}$/,
  dateTime: /^\d{12}$/,
  /** Place and station names, such as "울산(통도사)" or "서울역". */
  name: /^[\p{L}\p{N}][\p{L}\p{N} ().·\-]{0,39}$/u,
}
const PAGING = { pageNo: 'count', numOfRows: 'count' }
/** The server decides the reply format, so a request that names one is not refused and the name is dropped. */
const FORMAT_NAMES = new Set(['_type', 'dataType', 'returnType'])
const MAX_ROWS = 1000

const BUS_STOP_PARAMS = { opr_ymd: 'date', ctpv_cd: 'id', sgg_cd: 'id', rte_id: 'id', sttn_id: 'id' }
const KORAIL_CONDITION = /^cond\[(run_ymd|dptre_stn_nm|dptre_stn_cd|arvl_stn_nm|arvl_stn_cd|stn_cd|stn_nm|trn_no|mrnt_cd|mrnt_nm|code)::(EQ|GTE|LTE)\]$/

/** Where each provider answers, how it is asked to reply in JSON and how a good reply is told from an error. */
const PROVIDERS = {
  tago: { base: 'https://apis.data.go.kr/1613000', format: ['_type', 'json'], succeeded: body => body?.response?.header?.resultCode === '00' },
  tagoDated: { base: 'https://apis.data.go.kr/1613000', format: ['dataType', 'JSON'], succeeded: body => body?.Response?.header?.resultCode === '200' },
  korail: { base: 'https://apis.data.go.kr/B551457/run/v2', format: ['returnType', 'JSON'], succeeded: body => body?.response?.header?.resultCode === '0' },
}

/** Every operation the app may ask for. Anything else is refused, so the key only ever reaches these services. */
const OPERATIONS = {
  tago: {
    'BusRouteInfoInqireService/getCtyCodeList': { params: {}, ttl: LIST_TTL },
    'BusRouteInfoInqireService/getRouteNoList': { params: { cityCode: 'id', routeNo: 'name' }, ttl: LIST_TTL },
    'BusRouteInfoInqireService/getRouteInfoIem': { params: { cityCode: 'id', routeId: 'id' }, ttl: LIST_TTL },
    'BusRouteInfoInqireService/getRouteAcctoThrghSttnList': { params: { cityCode: 'id', routeId: 'id' }, ttl: LIST_TTL },
    'BusLcInfoInqireService/getRouteAcctoBusLcList': { params: { cityCode: 'id', routeId: 'id' }, ttl: LIVE_TTL },
    'BusLcInfoInqireService/getRouteAcctoSpcifySttnAccesBusLcInfo': { params: { cityCode: 'id', routeId: 'id', nodeId: 'id' }, ttl: LIVE_TTL },
    'ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList': { params: { cityCode: 'id', nodeId: 'id' }, ttl: LIVE_TTL },
    'ArvlInfoInqireService/getSttnAcctoSpcifyRouteBusArvlPrearngeInfoList': { params: { cityCode: 'id', nodeId: 'id', routeId: 'id' }, ttl: LIVE_TTL },
    'TrainInfo/GetCtyCodeList': { params: {}, ttl: LIST_TTL },
    'TrainInfo/GetVhcleKndList': { params: {}, ttl: LIST_TTL },
    'TrainInfo/GetCtyAcctoTrainSttnList': { params: { cityCode: 'id' }, ttl: LIST_TTL },
    'TrainInfo/GetStrtpntAlocFndTrainInfo': { params: { depPlaceId: 'id', arrPlaceId: 'id', depPlandTime: 'date', trainGradeCode: 'id' }, ttl: SCHEDULE_TTL },
    'SubwayInfo/GetKwrdFndSubwaySttnList': { params: { subwayStationName: 'name' }, ttl: LIST_TTL },
    'SubwayInfo/GetSubwaySttnExitAcctoBusRouteList': { params: { subwayStationId: 'id' }, ttl: LIST_TTL },
    'SubwayInfo/GetSubwaySttnExitAcctoCfrFcltyList': { params: { subwayStationId: 'id' }, ttl: LIST_TTL },
    'SubwayInfo/GetSubwaySttnAcctoSchdulList': { params: { subwayStationId: 'id', dailyTypeCode: 'id', upDownTypeCode: 'id' }, ttl: LIST_TTL },
    'DmstcFlightNvgInfo/GetArprtList': { params: {}, ttl: LIST_TTL },
    'DmstcFlightNvgInfo/GetAirmanList': { params: {}, ttl: LIST_TTL },
    'DmstcFlightNvgInfo/GetFlightOpratInfoList': { params: { depAirportId: 'id', arrAirportId: 'id', depPlandTime: 'date', airlineId: 'id' }, ttl: SCHEDULE_TTL },
    'ExpBusInfo/GetCtyCodeList': { params: {}, ttl: LIST_TTL },
    'ExpBusInfo/GetExpBusGradList': { params: {}, ttl: LIST_TTL },
    'ExpBusInfo/GetExpBusTrminlList': { params: { terminalNm: 'name' }, ttl: LIST_TTL },
    'ExpBusInfo/GetStrtpntAlocFndExpbusInfo': { params: { depTerminalId: 'id', arrTerminalId: 'id', depPlandTime: 'date', busGradeId: 'id' }, ttl: SCHEDULE_TTL },
  },
  tagoDated: {
    'BusRoute/getBusRoute': { params: { opr_ymd: 'date', ctpv_cd: 'id', rte_id: 'id' }, ttl: LIST_TTL },
    'BusStop/getBusStop': { params: BUS_STOP_PARAMS, ttl: LIST_TTL },
    'BusRoutespecificStopInformation/getBusRoutespecificStopInformation': { params: BUS_STOP_PARAMS, ttl: LIST_TTL },
  },
  korail: {
    travelerTrainRunPlan2: { conditions: true, ttl: SCHEDULE_TTL },
    travelerTrainRunInfo2: { conditions: true, ttl: SCHEDULE_TTL },
  },
}

/** The reply carried an error from the portal. These are the ones that mean the service is not available to this key. */
const NOT_AVAILABLE_CODES = new Set(['12', '20', '22', '30', '31', '32'])

function checkedParameters(operation, input) {
  const accepted = new URLSearchParams()
  for (const [name, value] of Object.entries(input)) {
    if (FORMAT_NAMES.has(name)) continue
    const text = String(value)
    if (name in PAGING) {
      if (!PARAMETER_PATTERNS.count.test(text) || Number(text) > MAX_ROWS) throw new HttpError(400, '조회 범위를 확인해 주세요.')
    } else if (operation.conditions) {
      if (!KORAIL_CONDITION.test(name) || !PARAMETER_PATTERNS.name.test(text)) throw new HttpError(400, '조회 조건을 확인해 주세요.')
    } else {
      const pattern = PARAMETER_PATTERNS[operation.params[name]]
      if (!pattern || !pattern.test(text)) throw new HttpError(400, '조회 조건을 확인해 주세요.')
    }
    accepted.set(name, text)
  }
  return accepted
}

/**
 * One door to the public data portal for every service the owner applied for. It keeps the key on the server,
 * refuses anything outside the list above, shares one answer between identical questions and keeps good answers
 * for as long as they stay true. Live bus positions are kept for seconds and station or route lists for a month.
 */
export function createOpenDataGateway({ store, fetchImpl = fetch, key }) {
  const inFlight = new Map()

  async function ask(provider, operationName, input) {
    const definition = PROVIDERS[provider]
    const operation = OPERATIONS[provider]?.[operationName]
    if (!definition || !operation) throw new HttpError(404, '지원하지 않는 교통 조회입니다.')
    if (!key) throw new HttpError(503, '공공데이터 API가 설정되지 않았습니다.')
    const query = checkedParameters(operation, input)
    query.set(...definition.format)
    const cacheKey = `${provider}:${operationName}?${new URLSearchParams([...query.entries()].sort())}`
    const cached = store.db.prepare('SELECT payload FROM api_cache WHERE key=? AND expires_at>?').get(cacheKey, Date.now())
    if (cached) return JSON.parse(cached.payload)

    let pending = inFlight.get(cacheKey)
    if (!pending) {
      pending = (async () => {
        query.set('serviceKey', key)
        const upstream = await fetchImpl(`${definition.base}/${operationName}?${query}`, { signal: AbortSignal.timeout(25000) })
        if (!upstream.ok) throw new HttpError(502, '공공데이터포털에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.')
        let body
        try { body = JSON.parse(await upstream.text()) } catch { throw new HttpError(502, '공공데이터포털의 응답을 읽을 수 없습니다.') }
        const portalError = body?.OpenAPI_ServiceResponse?.cmmMsgHeader
        if (portalError) {
          const unavailable = NOT_AVAILABLE_CODES.has(String(portalError.returnReasonCode))
          throw new HttpError(502, unavailable ? '이 서비스는 공공데이터포털 활용신청이 승인되어야 사용할 수 있습니다.' : '공공데이터포털이 요청을 처리하지 못했습니다.')
        }
        if (definition.succeeded(body)) {
          store.db.prepare('INSERT OR REPLACE INTO api_cache VALUES (?, ?, ?)').run(cacheKey, JSON.stringify(body), Date.now() + operation.ttl)
        }
        return body
      })().finally(() => inFlight.delete(cacheKey))
      inFlight.set(cacheKey, pending)
    }
    return pending
  }

  return { ask, has: (provider, operationName) => Boolean(OPERATIONS[provider]?.[operationName]) }
}

/** The rows of a reply from any of the services, whatever the shape of its wrapper. An empty answer gives no rows. */
export function rowsOf(body) {
  const items = body?.response?.body?.items ?? body?.Response?.body?.items
  const item = items?.item
  if (!item) return []
  return Array.isArray(item) ? item : [item]
}
